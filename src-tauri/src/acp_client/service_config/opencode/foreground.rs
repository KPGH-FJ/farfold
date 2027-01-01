//! One local OpenCode server plugin, scoped to the pinned process. No API
//! credential, user data or request is written into the directory.
use super::{UNAVAILABLE, Value, json, substitution};
use std::{fs, io::Write, path::Path};

pub(in crate::acp_client) const HEADER: &str = "x-farfold-foreground";

pub(in crate::acp_client) struct Foreground(tempfile::TempDir);

impl Foreground {
    pub(in crate::acp_client) fn new() -> Result<Self, &'static str> {
        let mut builder = tempfile::Builder::new();
        builder.prefix("ff-foreground-").rand_bytes(24);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            builder.permissions(fs::Permissions::from_mode(0o700));
        }
        let dir = builder.tempdir().map_err(|_| UNAVAILABLE)?;
        if !dir.path().is_absolute() || dir.path().to_str().is_none_or(substitution) {
            return Err(UNAVAILABLE);
        }
        fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(dir.path().join("server.js"))
            .and_then(|mut f| f.write_all(include_bytes!("foreground.mjs")))
            .map_err(|_| UNAVAILABLE)?;
        Ok(Self(dir))
    }

    pub(in crate::acp_client) fn directory(&self) -> &Path {
        self.0.path()
    }

    // This identifier only detects an absent or stale hook. The relay still
    // checks the credential, socket owner and live turn independently.
    pub(in crate::acp_client) fn marker(&self) -> &str {
        marker(self.directory()).expect("generated directory has a UTF-8 basename")
    }
}

fn marker(directory: &Path) -> Option<&str> {
    directory.file_name()?.to_str()
}

pub(in crate::acp_client) fn registration(
    directory: &Path,
    id: &str,
    base: &str,
    api: &str,
) -> Result<Value, &'static str> {
    let path = match api {
        "chat-completions" => "chat/completions",
        "responses" => "responses",
        _ => return Err(UNAVAILABLE),
    };
    Ok(json!({
        "package": directory.to_str().ok_or(UNAVAILABLE)?,
        "options": {
            "providerID": id,
            "url": format!("{base}/{path}"),
            "proof": marker(directory).ok_or(UNAVAILABLE)?,
        }
    }))
}
