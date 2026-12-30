use super::*;

fn states(snapshot: &Snapshot) -> Value {
    serde_json::to_value(snapshot).unwrap()["serviceStates"].clone()
}

fn pause(revision: String, id: &str, paused: bool) -> Change {
    Change::Pause(PauseInput {
        revision,
        service_id: id.into(),
        paused,
    })
}

#[test]
fn pause_is_visible_and_reversible_without_a_compatible_agent() {
    let f = Fixture::new();
    let revision = f.selection(AGENT_A, "X").revision.unwrap();
    for agent in [AGENT_A, AGENT_B, "pi"] {
        assert!(f.store.remove_agent(agent).unwrap());
    }
    suspend(&f.store, "X", &revision).unwrap();
    let snapshot = f.all();
    assert!(snapshot.paths.is_empty());
    let state = |paused: bool| json!({"serviceId":"X","serviceRevision":revision,"paused":paused});
    assert_eq!(states(&snapshot)[0], state(true));
    let restored = f.apply(pause(snapshot.revision, "X", false)).unwrap();
    assert!(restored.paths.is_empty());
    assert_eq!(states(&restored)[0], state(false));
    assert_eq!(states(&restored), states(&f.all()));
}

#[test]
fn incomplete_keys_have_an_edit_revision_but_never_acquire_a_path_or_a_grant() {
    let f = Fixture::new();
    f.saved(|pool| pool[0]["models"] = json!([]));
    let before = f.all();
    assert!(before.paths.iter().all(|path| path.service_id != "X"));
    assert!(!before.services.contains_key("X"));
    let paused = f.apply(pause(before.revision.clone(), "X", true)).unwrap();
    assert_eq!(states(&paused)[0]["paused"], true);
    assert!(f.apply(pause(before.revision, "X", false)).is_err());

    f.saved(|pool| pool[0]["secretRef"] = json!("replacement"));
    let rotated = f.all();
    assert_eq!(paused.services, rotated.services);
    assert_ne!(
        states(&paused)[0]["serviceRevision"],
        states(&rotated)[0]["serviceRevision"]
    );
    assert_ne!(paused.revision, rotated.revision);
    assert!(f.apply(pause(paused.revision, "X", false)).is_err());
    assert_eq!(states(&f.all())[0]["paused"], true);
    let credentials = f.store.get_setting(SETTING).unwrap();
    let restored = f.apply(pause(rotated.revision, "X", false)).unwrap();
    assert_eq!(states(&restored)[0]["paused"], false);
    assert_eq!(f.store.get_setting(SETTING).unwrap(), credentials);
    assert!(!restored.services.contains_key("X"));
    assert!(restored.paths.iter().all(|path| path.service_id != "X"));
    f.saved(|pool| pool[0]["models"] = json!([MODEL]));
    assert_eq!(f.get(AGENT_A, "X").access, Access::Unconfirmed);
}

#[test]
fn state_uses_the_credential_revision_even_when_launch_normalizes_the_model_list() {
    let f = Fixture::new();
    let launch = f.selection(AGENT_A, "X").revision.unwrap();
    f.saved(|pool| {
        pool[0]["models"] = json!([MODEL, format!(" {MODEL} ")]);
        pool[0]["grants"] = json!([{"agentId":AGENT_A,"envName":"TOKEN","overrideExisting":true}]);
    });
    let mut grants =
        resource::environment_grants(f.store.get_setting(SETTING).unwrap(), AGENT_A).unwrap();
    let original = grants.pop().unwrap().revision;
    assert_ne!(launch, original);
    suspend(&f.store, "X", &launch).unwrap();
    let snapshot = f.all();
    assert_eq!(
        states(&snapshot)[0],
        json!({"serviceId":"X","serviceRevision":original,"normalizedRevision":launch,"paused":true})
    );
    assert_eq!(snapshot.services["X"], launch);
    assert!(f.get(AGENT_A, "X").paused);
    let resumed = f.apply(pause(snapshot.revision, "X", false)).unwrap();
    assert_eq!(states(&resumed)[0]["paused"], false);
    assert!(!f.get(AGENT_A, "X").paused);
}

#[test]
fn authentication_and_deleting_entries_cannot_be_managed_as_saved_apis() {
    let f = Fixture::new();
    f.saved(|pool| {
        pool[0]["deleting"] = json!(true);
        pool[1]["purpose"] = json!("authentication");
        pool[1]["endpoint"] = json!("");
        pool[1]["apiType"] = json!("");
        pool[1]["models"] = json!([]);
    });
    let snapshot = f.all();
    assert_eq!(states(&snapshot), json!([]));
    assert!(snapshot.paths.is_empty() && snapshot.services.is_empty());
    for id in ["X", "Y"] {
        assert!(f.apply(pause(snapshot.revision.clone(), id, true)).is_err());
    }
    assert_eq!(f.all().revision, snapshot.revision);
}
