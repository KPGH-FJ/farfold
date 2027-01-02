//! A read-only vault for the compute fixture. Resolve the saved selection
//! through the production reader, and count only actual credential reads.
use super::super::{
    MetaStore, ServiceIdentity, ServiceSelection, ServiceSnapshot, Vault, snapshot_with,
};
use std::cell::RefCell;

#[derive(Default)]
pub(crate) struct TestVault {
    pub(crate) reads: RefCell<Vec<&'static str>>,
}

impl Vault for TestVault {
    fn get(&self, id: &str) -> Option<String> {
        let service = match id {
            "private-reference-X" => "X",
            "private-reference-Y" => "Y",
            _ => panic!("unexpected credential lookup"),
        };
        self.reads.borrow_mut().push(service);
        Some(format!("synthetic-{service}"))
    }

    fn put(&self, _: &str, _: &str) -> Result<(), String> {
        panic!("unexpected credential write")
    }

    fn delete(&self, _: &str) -> Result<(), String> {
        panic!("unexpected credential removal")
    }
}

impl TestVault {
    pub(crate) fn edit(&self, store: &MetaStore, input: super::super::SaveInput) {
        super::super::save(store, self, input).unwrap();
    }

    pub(crate) fn snapshot(
        &self,
        store: &MetaStore,
        selection: &ServiceSelection,
        expected: Option<&ServiceIdentity>,
    ) -> ServiceSnapshot {
        snapshot_with(store, selection, expected, self).unwrap()
    }
}
