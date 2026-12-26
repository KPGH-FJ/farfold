//! One bounded read of the fixed checkout flags. Interpret aliases and
//! precedence with the same Git program, never with a local config parser.
use super::types::{Result, error};

#[derive(Clone, Copy)]
pub(super) struct Flag(&'static str);

impl Flag {
    pub(super) fn name(self) -> &'static str {
        self.0
    }
}

const FLAGS: [Flag; 6] = [
    Flag("core.symlinks"),
    Flag("core.filemode"),
    Flag("core.ignorecase"),
    Flag("core.precomposeunicode"),
    Flag("core.protecthfs"),
    Flag("core.protectntfs"),
];

pub(super) const QUERY: [&str; 3] = [
    "--null",
    "--get-regexp",
    "^core[.](symlinks|filemode|ignorecase|precomposeunicode|protecthfs|protectntfs)$",
];

#[derive(Clone, Copy)]
enum Reading {
    Absent,
    Literal(bool),
    AskGit,
}

pub(super) fn separate(
    mut single: impl FnMut(Flag) -> Result<Option<String>>,
) -> Result<Vec<String>> {
    let mut selected = Vec::new();
    for flag in FLAGS {
        match single(flag)?.as_deref() {
            None => {}
            Some(value @ ("true" | "false")) => selected.push(format!("{}={value}", flag.name())),
            _ => return Err(error("unsupportedGit")),
        }
    }
    Ok(selected)
}

pub(super) fn values(
    bytes: Option<&[u8]>,
    mut single: impl FnMut(Flag) -> Result<Option<String>>,
) -> Result<Vec<String>> {
    let Some(bytes) = bytes else {
        return Ok(Vec::new());
    };
    // Git separates key and value with LF, records with NUL. A bare key
    // can lack the LF. Newlines in values never introduce another key.
    let rows = bytes.strip_suffix(&[0]).ok_or(error("unsupportedGit"))?;
    let mut readings = [Reading::Absent; FLAGS.len()];
    for row in rows.split(|b| *b == 0) {
        let mut fields = row.splitn(2, |b| *b == b'\n');
        let name = fields.next().ok_or(error("unsupportedGit"))?;
        let index = FLAGS
            .iter()
            .position(|key| key.name().as_bytes() == name)
            .ok_or(error("unsupportedGit"))?;
        readings[index] = match (readings[index], fields.next()) {
            (Reading::Absent, Some(b"true")) => Reading::Literal(true),
            (Reading::Absent, Some(b"false")) => Reading::Literal(false),
            _ => Reading::AskGit,
        };
    }
    let mut selected = Vec::new();
    for (key, reading) in FLAGS.into_iter().zip(readings) {
        let value = match reading {
            Reading::Absent => continue,
            Reading::Literal(value) => value,
            Reading::AskGit => match single(key)?.as_deref() {
                Some("true") => true,
                Some("false") => false,
                None => return Err(error("changed")),
                _ => return Err(error("unsupportedGit")),
            },
        };
        selected.push(format!("{}={value}", key.name()));
    }
    Ok(selected)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::{Command, Stdio};

    #[test]
    fn real_git_matches_separate_bool_queries_without_reading_other_keys() {
        let dir = tempfile::tempdir().unwrap();
        let read = |args: &[&str]| {
            let out = Command::new("git")
                .current_dir(dir.path())
                .args(["config", "--file", "sample.config"])
                .args(args)
                .stdin(Stdio::null())
                .output()
                .unwrap();
            match out.status.code() {
                Some(0) => Ok(Some(out.stdout)),
                Some(1) if out.stdout.is_empty() => Ok(None),
                _ => Err(error("unavailable")),
            }
        };
        let single = |key: Flag| -> Result<Option<String>> {
            Ok(read(&["--type=bool", "--get", key.name()])?
                .map(|v| String::from_utf8(v).unwrap().trim_end().to_owned()))
        };
        for (body, expected_extra) in [
            ("fileModeSuffix=true\n[core \"sub\"]\nfilemode=true", 0),
            (
                "filemode=true\nignoreCase=false\nprotectNTFS=true\nsymlinks=false\nprotecthfs=true\nprecomposeunicode=false",
                0,
            ),
            (
                "symlinks=yes\nfilemode=0\nignorecase=OFF\nprecomposeunicode\nprotectHFS=\nprotectntfs=1",
                6,
            ),
            (
                "ignorecase=true\nsymlinks=no\nfilemode=true\nfilemode=false\nfilemode=true",
                2,
            ),
            ("ignorecase=invalid", 1),
            ("precomposeunicode=\"true\\ncore.symlinks=false\"", 1),
        ] {
            let config = format!("[core]\n{body}\n");
            let file = dir.path().join("sample.config");
            std::fs::write(&file, &config).unwrap();
            let previous: Result<Vec<_>> = FLAGS
                .iter()
                .filter_map(|key| {
                    single(*key)
                        .transpose()
                        .map(|value| value.map(|v| format!("{}={v}", key.name())))
                })
                .collect();
            assert_eq!(separate(single), previous, "{body}");
            let raw = read(&QUERY).unwrap();
            let mut extra = 0;
            let actual = values(raw.as_deref(), |key| {
                extra += 1;
                single(key)
            });
            assert_eq!(actual, previous, "{body}");
            assert_eq!(extra, expected_extra, "{body}");
            assert_eq!(std::fs::read(&file).unwrap(), config.as_bytes());
        }
    }

    #[test]
    fn rejects_incomplete_output_and_disappearing_settings() {
        assert_eq!(
            separate(|_| Err(error("cancelled"))).unwrap_err().code,
            "cancelled"
        );
        assert_eq!(
            separate(|_| Ok(Some("unclear".into()))).unwrap_err().code,
            "unsupportedGit"
        );
        for bad in [
            b"".as_slice(),
            b"core.filemode\ntrue",
            b"core.extra\ntrue\0",
            b"core.filemode\ntrue\0\0",
        ] {
            assert_eq!(
                values(Some(bad), |_| panic!()).unwrap_err().code,
                "unsupportedGit"
            );
        }
        let alias = Some(b"core.ignorecase\nyes\0".as_slice());
        assert_eq!(values(alias, |_| Ok(None)).unwrap_err().code, "changed");
        assert_eq!(
            values(alias, |_| Err(error("cancelled"))).unwrap_err().code,
            "cancelled"
        );
        assert_eq!(
            values(alias, |_| Ok(Some("bad".into()))).unwrap_err().code,
            "unsupportedGit"
        );
    }
}
