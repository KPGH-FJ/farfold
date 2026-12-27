//! One bounded read of the fixed checkout settings. Interpret aliases and
//! precedence with the same Git program, never with a local config parser.
use super::types::{Result, error};

#[derive(Clone, Copy)]
pub(super) struct Setting(&'static str, Kind);

#[derive(Clone, Copy)]
enum Kind {
    Autocrlf,
    Eol,
    Safecrlf,
    Boolean,
}

impl Setting {
    pub(super) fn name(self) -> &'static str {
        self.0
    }

    fn literals(self) -> &'static [&'static str] {
        match self.1 {
            Kind::Autocrlf => &["true", "false", "input"],
            Kind::Eol => &["lf", "crlf", "native"],
            Kind::Safecrlf => &["true", "false", "warn"],
            Kind::Boolean => &["true", "false"],
        }
    }

    fn read(
        self,
        single: &mut impl FnMut(Self, bool) -> Result<Option<String>>,
    ) -> Result<Option<String>> {
        let Some(mut value) = single(self, matches!(self.1, Kind::Boolean))? else {
            return Ok(None);
        };
        // Only autocrlf and safecrlf accept both a special literal and Git
        // boolean spellings. Always ask Git for the effective raw value first.
        if matches!(self.1, Kind::Autocrlf | Kind::Safecrlf)
            && !self.literals().contains(&value.as_str())
        {
            value = single(self, true)?.ok_or(error("changed"))?;
        }
        if !self.literals().contains(&value.as_str()) {
            return Err(error("unsupportedGit"));
        }
        Ok(Some(value))
    }
}

const SETTINGS: [Setting; 9] = [
    Setting("core.autocrlf", Kind::Autocrlf),
    Setting("core.eol", Kind::Eol),
    Setting("core.safecrlf", Kind::Safecrlf),
    Setting("core.symlinks", Kind::Boolean),
    Setting("core.filemode", Kind::Boolean),
    Setting("core.ignorecase", Kind::Boolean),
    Setting("core.precomposeunicode", Kind::Boolean),
    Setting("core.protecthfs", Kind::Boolean),
    Setting("core.protectntfs", Kind::Boolean),
];

pub(super) const QUERY: [&str; 3] = [
    "--null",
    "--get-regexp",
    "^core[.](autocrlf|eol|safecrlf|symlinks|filemode|ignorecase|precomposeunicode|protecthfs|protectntfs)$",
];

#[derive(Clone, Copy)]
enum Reading {
    Absent,
    Literal(&'static str),
    AskGit,
}

pub(super) fn separate(
    mut single: impl FnMut(Setting, bool) -> Result<Option<String>>,
) -> Result<Vec<String>> {
    let mut selected = Vec::new();
    for key in SETTINGS {
        if let Some(value) = key.read(&mut single)? {
            selected.push(format!("{}={value}", key.name()));
        }
    }
    Ok(selected)
}

pub(super) fn values(
    bytes: Option<&[u8]>,
    mut single: impl FnMut(Setting, bool) -> Result<Option<String>>,
) -> Result<Vec<String>> {
    let Some(bytes) = bytes else {
        return Ok(Vec::new());
    };
    // Git separates key and value with LF, records with NUL. A bare key
    // can lack the LF. Newlines in values never introduce another key.
    let rows = bytes.strip_suffix(&[0]).ok_or(error("unsupportedGit"))?;
    let mut readings = [Reading::Absent; SETTINGS.len()];
    for row in rows.split(|b| *b == 0) {
        let mut fields = row.splitn(2, |b| *b == b'\n');
        let name = fields.next().ok_or(error("unsupportedGit"))?;
        let index = SETTINGS
            .iter()
            .position(|key| key.name().as_bytes() == name)
            .ok_or(error("unsupportedGit"))?;
        readings[index] = match (readings[index], fields.next()) {
            (Reading::Absent, Some(raw)) => SETTINGS[index]
                .literals()
                .iter()
                .copied()
                .find(|value| value.as_bytes() == raw)
                .map_or(Reading::AskGit, Reading::Literal),
            _ => Reading::AskGit,
        };
    }
    let mut selected = Vec::new();
    for (key, reading) in SETTINGS.into_iter().zip(readings) {
        let value = match reading {
            Reading::Absent => continue,
            Reading::Literal(value) => value.to_owned(),
            Reading::AskGit => key.read(&mut single)?.ok_or(error("changed"))?,
        };
        selected.push(format!("{}={value}", key.name()));
    }
    Ok(selected)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::{Command, Stdio};

    // Independent pre-batch reference. In particular, don't obtain either
    // the key order or the accepted spellings from the implementation.
    fn previous(mut read: impl FnMut(&str, bool) -> Result<Option<String>>) -> Result<Vec<String>> {
        let mut result = Vec::new();
        for (key, allowed) in [
            ("core.autocrlf", ["true", "false", "input"]),
            ("core.eol", ["lf", "crlf", "native"]),
            ("core.safecrlf", ["true", "false", "warn"]),
        ] {
            if let Some(mut value) = read(key, false)? {
                if !allowed.contains(&value.as_str()) && key != "core.eol" {
                    value = read(key, true)?.ok_or(error("changed"))?;
                }
                if !allowed.contains(&value.as_str()) {
                    return Err(error("unsupportedGit"));
                }
                result.push(format!("{key}={value}"));
            }
        }
        for key in [
            "core.symlinks",
            "core.filemode",
            "core.ignorecase",
            "core.precomposeunicode",
            "core.protecthfs",
            "core.protectntfs",
        ] {
            if let Some(value) = read(key, true)? {
                result.push(format!("{key}={value}"));
            }
        }
        Ok(result)
    }

    #[test]
    fn real_git_matches_separate_checkout_queries_without_reading_other_keys() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join("sample.include"),
            "[core]\nautocrlf=input\neol=crlf\nsafecrlf=warn\n",
        )
        .unwrap();
        let read = |args: &[&str]| {
            let out = Command::new("git")
                .current_dir(dir.path())
                .args(["config", "--file", "sample.config", "--includes"])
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
        let get = |name: &str, boolean: bool| -> Result<Option<String>> {
            let bytes = if boolean {
                read(&["--type=bool", "--get", name])?
            } else {
                read(&["--get", name])?
            };
            bytes
                .map(|bytes| {
                    let value = String::from_utf8(bytes).map_err(|_| error("unsupportedGit"))?;
                    Ok(value.strip_suffix('\n').unwrap_or(&value).to_owned())
                })
                .transpose()
        };
        for (body, expected_extra) in [
            (
                "fileModeSuffix=true\neolSuffix=lf\nattributesFile=ignored\n[core \"sub\"]\nfilemode=true\nautocrlf=input\n[filter \"unset\"]\nrequired=true",
                0,
            ),
            (
                "filemode=true\nsafeCRLF=warn\nignoreCase=false\nprotectNTFS=true\nsymlinks=false\neol=native\nprotecthfs=true\nprecomposeunicode=false\nautoCRLF=input",
                0,
            ),
            ("autocrlf=false\neol=crlf\nsafecrlf=true", 0),
            ("autocrlf=yes\neol=lf\nsafecrlf=OFF", 4),
            (
                "[include]\npath=sample.include\n[core]\nautocrlf=false\neol=lf\nsafecrlf=warn",
                3,
            ),
            ("eol=true", 1),
            ("autocrlf=warn", 2),
            ("safecrlf=\"warn\\ncore.symlinks=false\"", 2),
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
            // Also check the exact ordered probes used after a verified
            // stdout overflow, without launching Git twice for each one.
            let mut probes = Vec::new();
            let expected = previous(|name, boolean| {
                let result = get(name, boolean);
                probes.push((name.to_owned(), boolean, result.clone()));
                result
            });
            let mut probes = probes.into_iter();
            let split = separate(|key, boolean| {
                let (name, typed, result) = probes.next().unwrap();
                assert_eq!((key.name(), boolean), (name.as_str(), typed), "{body}");
                result
            });
            assert!(probes.next().is_none(), "{body}");
            assert_eq!(split, expected, "{body}");
            let raw = read(&QUERY).unwrap();
            let mut extra = 0;
            let actual = values(raw.as_deref(), |key, boolean| {
                extra += 1;
                get(key.name(), boolean)
            });
            assert_eq!(actual, expected, "{body}");
            assert_eq!(extra, expected_extra, "{body}");
            assert_eq!(std::fs::read(&file).unwrap(), config.as_bytes());
        }
    }

    #[test]
    fn rejects_incomplete_output_and_disappearing_settings() {
        assert_eq!(
            separate(|_, _| Err(error("cancelled"))).unwrap_err().code,
            "cancelled"
        );
        assert_eq!(
            separate(|_, _| Ok(Some("unclear".into())))
                .unwrap_err()
                .code,
            "unsupportedGit"
        );
        for bad in [
            b"".as_slice(),
            b"core.filemode\ntrue",
            b"core.extra\ntrue\0",
            b"core.filemode\ntrue\0\0",
        ] {
            assert_eq!(
                values(Some(bad), |_, _| panic!()).unwrap_err().code,
                "unsupportedGit"
            );
        }
        for raw in [
            b"core.ignorecase\nyes\0".as_slice(),
            b"core.eol\nlf\0core.eol\ncrlf\0",
            b"core.autocrlf\0",
            b"core.safecrlf\n\0",
        ] {
            let alias = Some(raw);
            assert_eq!(values(alias, |_, _| Ok(None)).unwrap_err().code, "changed");
            for code in ["cancelled", "tooLarge", "unavailable"] {
                assert_eq!(
                    values(alias, |_, _| Err(error(code))).unwrap_err().code,
                    code
                );
            }
            assert_eq!(
                values(alias, |_, _| Ok(Some("bad".into())))
                    .unwrap_err()
                    .code,
                "unsupportedGit"
            );
        }
        let raw = Some(b"core.safecrlf\nyes\0".as_slice());
        let missing = values(raw, |_, boolean| Ok((!boolean).then(|| "yes".to_owned())));
        assert_eq!(missing.unwrap_err().code, "changed");
    }
}
