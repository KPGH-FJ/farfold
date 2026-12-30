use super::*;
use crate::{
    compute::{
        policy::Access,
        resources::{Existing, existing, tests::Fixture, with_existing},
    },
    shell_env::EnvNames,
};

const A: &str = "opencode";
const B: &str = "codex";

fn launch(f: &Fixture, id: &str) -> Result<Existing, String> {
    existing(&f.store, &f.row(id), &f.cwd, true)
}

fn deliver(
    f: &Fixture,
    launch: &Existing,
    env: &mut HashMap<String, String>,
    vault: &dyn Vault,
) -> Result<(), String> {
    environment::apply(&f.store, A, env, launch, vault, EnvNames::current())
}

fn check(f: &Fixture, launch: &Existing) -> bool {
    with_existing(&f.store, A, &f.cwd, launch, || ()).is_ok()
}

#[test]
fn paused_legacy_service_blocks_before_any_lookup_and_old_connections_stay_stale() {
    let f = Fixture::new();
    legacy_grant(&f.store, "X", A, "TOKEN", true);
    legacy_grant(&f.store, "Y", A, "OTHER", true);
    let original = launch(&f, A).unwrap();
    let vault = Fake::default();
    vault.put("private-reference-X", "synthetic-a").unwrap();
    vault.put("private-reference-Y", "synthetic-b").unwrap();
    let inherited = HashMap::from([("TOKEN".into(), "inherited".into())]);
    let mut env = inherited.clone();
    f.pause("Y", true);
    assert!(apply_with(&f.store, A, &mut env, &vault).is_err());
    assert!(deliver(&f, &original, &mut env, &vault).is_err());
    assert_eq!(env, inherited);
    assert_eq!(vault.reads.get(), 0);
    assert!(!check(&f, &original));
    assert!(launch(&f, B).is_ok());
    f.pause("Y", false);
    assert!(!check(&f, &original));
    assert!(deliver(&f, &original, &mut env, &vault).is_err());
    assert_eq!(vault.reads.get(), 0);
    let reopened = launch(&f, A).unwrap();
    assert_ne!(original.revision(), reopened.revision());
    deliver(&f, &reopened, &mut env, &vault).unwrap();
    assert_eq!(env["TOKEN"], "synthetic-a");
    assert_eq!(env["OTHER"], "synthetic-b");
    assert_eq!(vault.reads.get(), 2);
    assert!(check(&f, &reopened));
}

struct DuringLookup<'a> {
    fixture: &'a Fixture,
    reads: Cell<usize>,
}

impl Vault for DuringLookup<'_> {
    fn get(&self, _: &str) -> Option<String> {
        self.reads.set(self.reads.get() + 1);
        // A vault prompt can outlive pause and explicit recovery.
        self.fixture.pause("X", true);
        self.fixture.pause("X", false);
        Some("transient-value".into())
    }
    fn delete(&self, _: &str) -> Result<(), String> {
        panic!("unexpected removal")
    }
    fn put(&self, _: &str, _: &str) -> Result<(), String> {
        panic!("unexpected save")
    }
}

#[test]
fn no_partial_key_delivery_or_later_lookup_after_policy_changes_while_waiting() {
    for second in [false, true] {
        let f = Fixture::new();
        legacy_grant(&f.store, "X", A, "TOKEN", true);
        if second {
            legacy_grant(&f.store, "Y", A, "OTHER", true);
        }
        let original = launch(&f, A).unwrap();
        let vault = DuringLookup {
            fixture: &f,
            reads: Cell::new(0),
        };
        let inherited = HashMap::from([("TOKEN".into(), "inherited".into())]);
        let mut env = inherited.clone();
        assert!(deliver(&f, &original, &mut env, &vault).is_err());
        assert_eq!(vault.reads.get(), 1);
        assert_eq!(env, inherited);
        assert!(!check(&f, &original));
    }
}

#[test]
fn legacy_connections_depend_only_on_their_own_bound_grants_and_credentials() {
    let f = Fixture::new();
    legacy_grant(&f.store, "X", A, "TOKEN", true);
    let initial = launch(&f, A).unwrap();
    f.pause("Y", true);
    legacy_grant(&f.store, "X", B, "OTHER", true);
    let mut pool = read(&f.store).unwrap();
    pool[0].label = "new label".into();
    pool[1].secret_ref = "other replacement".into();
    write(&f.store, &pool).unwrap();
    assert_eq!(initial.revision(), launch(&f, A).unwrap().revision());
    assert!(check(&f, &initial));
    pool[0].secret_ref = "same-endpoint-replacement".into();
    write(&f.store, &pool).unwrap();
    assert!(!check(&f, &initial));
    let replacement = launch(&f, A).unwrap();
    let b = launch(&f, B).unwrap();
    f.grant(A, "X", Access::Revoked);
    assert!(launch(&f, A).is_err());
    assert!(!check(&f, &replacement));
    assert!(with_existing(&f.store, B, &f.cwd, &b, || ()).is_ok());
    f.grant(A, "X", Access::Manual);
    assert!(!check(&f, &replacement));
    let restored = launch(&f, A).unwrap();
    pool[0].grants.retain(|grant| grant.agent_id != A);
    write(&f.store, &pool).unwrap();
    assert!(!check(&f, &restored));
    let vault = Fake::default();
    assert!(deliver(&f, &restored, &mut HashMap::new(), &vault).is_err());
    assert_eq!(vault.reads.get(), 0);
}
