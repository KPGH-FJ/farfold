use super::*;
use crate::worktrees::tests::{Repo, git};

#[test]
fn only_four_complete_fields_can_describe_the_layout() {
    let bytes = "false\nC:/材料 一\nC:/repo/git\n.git\n".as_bytes();
    assert_eq!(
        layout_fields(bytes).unwrap(),
        ["C:/材料 一", "C:/repo/git", ".git"]
    );
    assert_eq!(layout_fields(b"true\n").unwrap_err().code, "bare");
    for end in 0..bytes.len() {
        assert!(layout_fields(&bytes[..end]).is_err());
    }
    for malformed in [
        &b"0\na\nb\nc\n"[..],
        b"false\n\nb\nc\n",
        b"false\na\n\nc\n",
        b"false\na\nb\n\n",
        b"false\na\nb\nc\n\n",
        b"false\na\nb\nc\nd\n",
        b"false\na\rb\nc\nd\n",
        b"false\na\nb\0\nc\n",
        b"false\na\nb\nc\xff\n",
    ] {
        assert_eq!(layout_fields(malformed).unwrap_err().code, "unsupportedGit");
    }
}

fn compare(path: &Path) {
    let selected = canonical(path).unwrap();
    let selected = Path::new(&selected);
    let reader = Reader::open(selected).unwrap();
    let old = separate_layout(selected, &reader).unwrap();
    let single = windows_layout(selected, &reader).unwrap();
    assert_eq!(single, old);
    let current = observe_with_reader(selected, &reader).unwrap();
    assert_eq!(
        single,
        (
            current.root,
            current.root_stamp,
            current.git_dir,
            current.common_dir
        )
    );
}

#[test]
fn same_layout_for_real_main_and_linked_worktrees() {
    let repo = Repo::new();
    let linked = repo._dir.path().join("阅读 资料");
    git(
        &repo.root,
        &[
            "worktree",
            "add",
            "-qb",
            "reading",
            linked.to_str().unwrap(),
        ],
    );
    for root in [&repo.root, &linked] {
        compare(root);
        #[cfg(windows)]
        {
            let child = root.join("选择 子目录");
            fs::create_dir(&child).unwrap();
            compare(&child);
        }
    }
    for root in [&repo.root, &linked] {
        assert_eq!(fs::read(root.join("a.txt")).unwrap(), b"fixture");
    }
}

#[test]
fn empty_repository_keeps_its_unborn_head_and_layout() {
    let fixture = crate::test_support::tempdir().unwrap();
    let root = fixture.path().join("new project");
    fs::create_dir(&root).unwrap();
    git(&root, &["init", "-q"]);
    compare(&root);
    assert!(
        snapshot(&root)
            .unwrap()
            .blockers
            .iter()
            .any(|b| b == "unborn")
    );
}
