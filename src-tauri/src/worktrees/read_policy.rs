//! Complete vectors, never subcommand/prefix authorization.
use super::{
    git,
    types::{Result, error},
};

pub(super) const LAYOUT: &[&str] = &[
    "rev-parse",
    "--is-bare-repository",
    "--show-toplevel",
    "--absolute-git-dir",
    "--git-common-dir",
];

// Private to opening a Windows read context. General callers cannot request
// the raw settings or supply a pattern.
pub(super) const LAYOUT_SETTINGS: &[&str] = &[
    "config",
    "--null",
    "--get-regexp",
    "^core[.](worktree|bare)$",
];

pub(super) fn validate_layout(
    output: Option<git::Output>,
    mut get: impl FnMut(&str, bool) -> Result<Option<String>>,
) -> Result<()> {
    if let Some(output) = output {
        match (output.code, output.bytes.as_slice()) {
            (Some(1), b"") | (Some(0), b"core.bare\nfalse\0") => return Ok(()),
            (Some(0), b"core.bare\ntrue\0") => return Err(error("bare")),
            // Any worktree key, even empty, takes precedence over bare.
            // Git delimits records with NUL, not newlines inside values.
            (Some(0), bytes)
                if bytes.strip_suffix(&[0]).is_some_and(|rows| {
                    rows.split(|&byte| byte == 0)
                        .all(|row| row == b"core.bare" || row.starts_with(b"core.bare\n"))
                }) => {}
            _ => return Err(error("unsupportedGit")),
        }
    } else if get("core.worktree", false)?.is_some() {
        // Only a verified stdout overflow permits the original separate reads.
        return Err(error("unsupportedGit"));
    }
    // Git resolves aliases, valueless keys and precedence across config layers.
    match get("core.bare", true)?.as_deref() {
        Some("false") => Ok(()),
        Some("true") => Err(error("bare")),
        None => Err(error("changed")),
        _ => Err(error("unsupportedGit")),
    }
}

pub(super) fn allowed(args: &[&str]) -> bool {
    if args == LAYOUT {
        return true;
    }
    if let ["check-ref-format", full] = args {
        // Create always supplies one complete heads ref, never a mode/option.
        // Git remains the authority for the actual reference grammar.
        return full.starts_with("refs/heads/")
            && full.len() > "refs/heads/".len()
            && full.len() <= 211
            && !full.contains('\0');
    }
    matches!(
        args,
        ["rev-parse", "--is-bare-repository"]
            | ["rev-parse", "--show-toplevel"]
            | ["rev-parse", "--absolute-git-dir"]
            | ["rev-parse", "--git-common-dir"]
            | ["rev-parse", "--verify", "HEAD"]
            | ["symbolic-ref", "-q", "HEAD"]
            | ["worktree", "list", "--porcelain", "-z"]
            | ["ls-files", "--stage", "-z"]
            | [
                "for-each-ref",
                "--count=4097",
                "--format=%(refname)%00%(objectname)%00",
                "refs/heads/"
            ]
            | [
                "config",
                "--null",
                "--get-regexp",
                r"^(extensions\.partialclone|remote\..*\.promisor)$"
            ]
            | ["config", "--type=bool", "--get", "core.sparseCheckout"]
            | ["config", "--type=bool", "--get", "core.bare"]
            | ["config", "--get", "core.worktree"]
    )
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn layout_settings_match_the_separate_git_queries() {
        use std::process::{Command, Stdio};

        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("sample.config");
        std::fs::write(dir.path().join("more.config"), "[core]\nbare=true\n").unwrap();
        let read = |args: &[&str]| {
            let out = Command::new("git")
                .current_dir(dir.path())
                .args(["config", "--file", "sample.config", "--includes"])
                .args(args)
                .stdin(Stdio::null())
                .output()
                .unwrap();
            git::Output {
                code: out.status.code(),
                success: out.status.success(),
                bytes: out.stdout,
            }
        };
        let get = |name: &str, boolean: bool| -> Result<Option<String>> {
            let out = if boolean {
                read(&["--type=bool", "--get", name])
            } else {
                read(&["--get", name])
            };
            match out.code {
                Some(1) if out.bytes.is_empty() => Ok(None),
                Some(0) => String::from_utf8(out.bytes)
                    .map(|s| Some(s.strip_suffix('\n').unwrap_or(&s).to_owned()))
                    .map_err(|_| error("unsupportedGit")),
                _ => Err(error("unsupportedGit")),
            }
        };
        assert_eq!(
            LAYOUT_SETTINGS,
            [
                "config",
                "--null",
                "--get-regexp",
                "^core[.](worktree|bare)$"
            ]
        );
        assert!(!allowed(LAYOUT_SETTINGS));
        for (body, extra) in [
            ("bareSuffix=true\n[core \"scope\"]\nworktree=.", 0),
            ("bare=false", 0),
            ("BARE=true", 0),
            ("bare=true\nworktree=", 0),
            ("worktree=\"other\\ncore.bare\"\nbare=false", 0),
            ("bare", 1),
            ("bare=", 1),
            ("bare=off", 1),
            ("bare=12", 1),
            ("bare=false\nbare=yes", 1),
            ("[include]\npath=more.config\n[core]\nbare=false", 1),
        ] {
            let config = format!("[core]\n{body}\n");
            std::fs::write(&file, &config).unwrap();
            // Independent original decision order, including worktree before bare.
            let expected = if get("core.worktree", false).unwrap().is_some() {
                Err(error("unsupportedGit"))
            } else if get("core.bare", true).unwrap().as_deref() == Some("true") {
                Err(error("bare"))
            } else {
                Ok(())
            };
            let mut calls = 0;
            let actual = validate_layout(Some(read(&LAYOUT_SETTINGS[1..])), |name, boolean| {
                assert_eq!((name, boolean), ("core.bare", true));
                calls += 1;
                get(name, boolean)
            });
            assert_eq!(actual, expected, "{body}");
            assert_eq!(calls, extra, "{body}");
            assert_eq!(std::fs::read(&file).unwrap(), config.as_bytes());
        }
    }

    #[test]
    fn layout_settings_fail_closed_and_only_split_on_bounded_overflow() {
        let output = |code, raw: &[u8]| {
            Some(git::Output {
                code,
                success: code == Some(0),
                bytes: raw.to_vec(),
            })
        };
        for (code, bytes) in [
            (Some(0), b"".as_slice()),
            (Some(0), b"core.bare\nfalse"),
            (Some(0), b"core.bare\nfalse\0\0"),
            (Some(0), b"core.worktree\0core.bare\nfalse\0"),
            (Some(0), b"core.bare\nfalse\0other.key\nfalse\0"),
            (Some(1), b"core.bare\nfalse\0"),
            (Some(128), b""),
            (None, b""),
        ] {
            assert_eq!(
                validate_layout(output(code, bytes), |_, _| panic!()),
                Err(error("unsupportedGit"))
            );
        }
        let alias = || output(Some(0), b"core.bare\noff\0");
        assert_eq!(
            validate_layout(alias(), |_, _| Ok(None)),
            Err(error("changed"))
        );
        assert_eq!(
            validate_layout(alias(), |_, _| Err(error("cancelled"))),
            Err(error("cancelled"))
        );
        let mut keys = Vec::new();
        validate_layout(None, |name, boolean| {
            keys.push((name.to_owned(), boolean));
            Ok(boolean.then(|| "false".into()))
        })
        .unwrap();
        assert_eq!(
            keys,
            [("core.worktree".into(), false), ("core.bare".into(), true)]
        );
        assert_eq!(
            validate_layout(None, |name, _| {
                assert_eq!(name, "core.worktree");
                Ok(Some(String::new()))
            }),
            Err(error("unsupportedGit"))
        );
    }

    #[test]
    fn layout_is_one_exact_read_without_new_individual_options() {
        let layout = [
            "rev-parse",
            "--is-bare-repository",
            "--show-toplevel",
            "--absolute-git-dir",
            "--git-common-dir",
        ];
        assert!(allowed(&layout));
        for i in 1..layout.len() {
            let mut omitted = layout.to_vec();
            omitted.remove(i);
            assert!(!allowed(&omitted));
            let mut changed = layout;
            changed[i] = "HEAD";
            assert!(!allowed(&changed));
        }
        let mut reordered = layout;
        reordered.swap(2, 3);
        assert!(!allowed(&reordered));
        let mut extra = layout.to_vec();
        extra.push("--verify");
        assert!(!allowed(&extra));
    }

    #[test]
    fn complete_vectors_authorize_only_existing_bounded_reads() {
        for args in [
            vec!["rev-parse", "--verify", "HEAD"],
            vec!["worktree", "list", "--porcelain", "-z"],
            vec!["ls-files", "--stage", "-z"],
            vec!["check-ref-format", "refs/heads/owned-create-control"],
            vec!["config", "--type=bool", "--get", "core.sparseCheckout"],
        ] {
            assert!(allowed(&args));
            let mut extended = args.clone();
            extended.push("--exec=untrusted");
            assert!(!allowed(&extended));
        }
        for args in [
            vec!["worktree", "add", "path"],
            vec!["config", "core.fsmonitor", "command"],
            vec!["rev-parse", "--verify", "HEAD^{commit}"],
            vec!["check-ref-format", "--branch"],
            vec!["check-ref-format", "refs/tags/other"],
            vec!["ls-files", "--stage", "-z", "--", "other"],
            vec![
                "for-each-ref",
                "--count=4098",
                "--format=%(refname)%00%(objectname)%00",
                "refs/heads/",
            ],
        ] {
            assert!(!allowed(&args));
        }
    }
}
