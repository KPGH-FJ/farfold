//! Recover missing locations only for IDs from Qoder's own list page.
use super::{MetaStore, Operation, Paths, ReadControl, Reason, Source, run_worker, uuid};
use crate::file_access;
use serde::Deserialize;
use serde_json::json;
use std::{
    collections::{HashMap, HashSet},
    path::Path,
    sync::Arc,
    time::{Duration, Instant},
};

const WORKER: &str = include_str!("locations.mjs");
pub(in crate::acp_client) const MAX_LOCATIONS: usize = 32;
pub(in crate::acp_client) const MAX_DEFAULT_LOCATIONS: usize = 128;
const TIMEOUT: Duration = Duration::from_secs(8);
const MAX_CWD_BYTES: usize = 4096;
// JSON escapes can expand a path by a factor of six.
const OUTPUT_LIMIT: usize = MAX_DEFAULT_LOCATIONS * (6 * MAX_CWD_BYTES + 96) + 32;

struct CancelOnDrop(Operation);
impl Drop for CancelOnDrop {
    fn drop(&mut self) {
        self.0.abandon();
    }
}

impl Source {
    pub(in crate::acp_client) async fn confirm_locations(
        &self,
        store: &MetaStore,
        cwd: Option<&Path>,
        native_ids: &[String],
        life: &Arc<super::ConnectionLife>,
    ) -> HashMap<String, String> {
        let cwd = match cwd {
            Some(path) => match path.to_str().filter(|path| valid_cwd(path)) {
                Some(path) => Some(path.to_owned()),
                None => return HashMap::new(),
            },
            None => None,
        };
        let limit = if cwd.is_some() {
            MAX_LOCATIONS
        } else {
            MAX_DEFAULT_LOCATIONS
        };
        let mut ids = HashSet::new();
        if native_ids.is_empty()
            || native_ids.len() > limit
            || !native_ids
                .iter()
                .all(|id| uuid(id) && ids.insert(id.to_ascii_lowercase()))
        {
            return HashMap::new();
        }
        let Ok(lease) = life.operation("list:historyLocations".into()) else {
            return HashMap::new();
        };
        let scope = CancelOnDrop(Operation::new());
        let control = ReadControl {
            operation: scope.0.clone(),
            life: life.clone(),
            deadline: Instant::now() + TIMEOUT,
        };
        let Ok(guard) = tokio::time::timeout(
            TIMEOUT,
            crate::install_job::configuration_guard(super::source::AGENT_ID),
        )
        .await
        else {
            return HashMap::new();
        };
        let source = self.clone();
        let store = store.clone();
        let native_ids = native_ids.to_vec();
        // The blocking reader retains both permits for its real lifetime,
        // including cleanup after a discovery view drops its observer.
        tokio::task::spawn_blocking(move || {
            let _owners = (lease, guard);
            control.ensure_interested()?;
            let (row, items) = source.selected(&store)?;
            let ids = native_ids.iter().map(String::as_str);
            let (paths, directory) = if let Some(cwd) = &cwd {
                let directory =
                    file_access::open_directory(Path::new(cwd)).map_err(|_| Reason::Unavailable)?;
                (
                    Paths::resolve_locations(
                        &row,
                        &source.data,
                        &source.resource,
                        &items,
                        cwd,
                        ids,
                    )?,
                    Some((cwd, directory)),
                )
            } else {
                (
                    Paths::resolve_default_locations(
                        &row,
                        &source.data,
                        &source.resource,
                        &items,
                        ids,
                    )?,
                    None,
                )
            };
            let known: Vec<_> = paths.native_ids().collect();
            if known.is_empty() {
                return Ok(HashMap::new());
            }
            let pending = serde_json::to_vec(&json!({"cwd": cwd, "nativeIds": known}))
                .map_err(|_| Reason::Invalid)?;
            let mut bytes = run_worker(&paths, &control, WORKER, pending, OUTPUT_LIMIT)?;
            let result = match &cwd {
                Some(cwd) => confirmed(&bytes, cwd, &known),
                None => default_locations(&bytes, &known, |id, cwd| paths.cwd_matches(id, cwd)),
            };
            bytes.fill(0);
            source.verify_current(&store, &paths)?;
            if let Some((cwd, directory)) = directory {
                let fresh =
                    file_access::open_directory(Path::new(cwd)).map_err(|_| Reason::Changed)?;
                if !file_access::same_object(&directory, &fresh).map_err(|_| Reason::Changed)? {
                    return Err(Reason::Changed);
                }
            }
            control.ensure_interested()?;
            result
        })
        .await
        .ok()
        .and_then(Result::ok)
        .unwrap_or_default()
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Output {
    cwd: String,
    native_ids: Vec<String>,
}

fn confirmed(
    bytes: &[u8],
    cwd: &str,
    admitted: &[&str],
) -> Result<HashMap<String, String>, Reason> {
    let response: Output = serde_json::from_slice(bytes).map_err(|_| Reason::Invalid)?;
    if response.cwd != cwd || response.native_ids.len() > admitted.len() {
        return Err(Reason::Invalid);
    }
    let mut remaining: HashSet<_> = admitted.iter().copied().collect();
    if response
        .native_ids
        .iter()
        .any(|id| !remaining.remove(id.as_str()))
    {
        return Err(Reason::Invalid);
    }
    Ok(response
        .native_ids
        .into_iter()
        .map(|id| (id, cwd.to_owned()))
        .collect())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DefaultOutput {
    locations: Vec<Location>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Location {
    session_id: String,
    cwd: String,
}

fn valid_cwd(cwd: &str) -> bool {
    cwd.len() <= MAX_CWD_BYTES && Path::new(cwd).is_absolute() && !cwd.contains('\0')
}

fn default_locations(
    bytes: &[u8],
    admitted: &[&str],
    matches: impl Fn(&str, &str) -> bool,
) -> Result<HashMap<String, String>, Reason> {
    let response: DefaultOutput = serde_json::from_slice(bytes).map_err(|_| Reason::Invalid)?;
    let mut remaining: HashSet<_> = admitted.iter().copied().collect();
    let mut locations = HashMap::new();
    for Location { session_id, cwd } in response.locations {
        if !remaining.remove(session_id.as_str()) || !valid_cwd(&cwd) {
            return Err(Reason::Invalid);
        }
        if matches(&session_id, &cwd) {
            locations.insert(session_id, cwd);
        }
    }
    Ok(locations)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_unique_directory_matched_ids_already_admitted() {
        let cwd = "/known";
        let admitted = ["first", "second"];
        let parse = |value: serde_json::Value| {
            confirmed(&serde_json::to_vec(&value).unwrap(), cwd, &admitted)
        };
        assert_eq!(
            parse(json!({"cwd": cwd, "nativeIds": ["second"]})).unwrap(),
            HashMap::from([("second".into(), cwd.into())])
        );
        for response in [
            json!({"cwd": "/other", "nativeIds": ["first"]}),
            json!({"cwd": cwd, "nativeIds": ["foreign"]}),
            json!({"cwd": cwd, "nativeIds": ["first", "first"]}),
            json!({"cwd": cwd, "nativeIds": ["first"], "transcript": "private"}),
        ] {
            assert_eq!(parse(response), Err(Reason::Invalid));
        }
    }

    #[test]
    fn keeps_owned_locations_and_rejects_unadmitted_or_duplicate_worker_ids() {
        let admitted = ["first", "second", "third"];
        let first = json!({"sessionId":"first","cwd":"/one"});
        let second = json!({"sessionId":"second","cwd":"/two"});
        let unowned = json!({"sessionId":"third","cwd":"/another"});
        let parse = |locations: serde_json::Value| {
            default_locations(
                &serde_json::to_vec(&json!({"locations": locations})).unwrap(),
                &admitted,
                |id, cwd| matches!((id, cwd), ("first", "/one") | ("second", "/two")),
            )
        };
        assert_eq!(
            parse(json!([first, second, unowned])).unwrap(),
            HashMap::from([
                ("first".into(), "/one".into()),
                ("second".into(), "/two".into())
            ])
        );
        for locations in [
            json!([first, first]),
            json!([first, {"sessionId":"outside","cwd":"/other"}]),
            json!([{"sessionId":"first","cwd":"relative"}]),
            json!([{"sessionId":"first","cwd":"/one","transcript":"private"}]),
        ] {
            assert_eq!(parse(locations), Err(Reason::Invalid));
        }
    }
}
