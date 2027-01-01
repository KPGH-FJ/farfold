use super::*;
use std::cell::RefCell;

#[test]
fn local_scan_publishes_paths_before_version_probes_and_network_refresh() {
    let root = tempfile::tempdir().unwrap();
    let catalog = AgentCatalog::new(root.path().into());
    let calls = RefCell::new(vec![]);
    let local = DiscoveredBinary {
        agent_id: "opencode".into(),
        path: "/fixture/bin/opencode".into(),
        version: None,
    };
    let result = catalog.scan_with(
        vec![local.clone()],
        |entries| {
            calls.borrow_mut().push("probe");
            entries[0].version = Some("1.2.3".into());
        },
        || {
            calls.borrow_mut().push("network");
            Err("offline".into())
        },
        |phase, count| {
            calls.borrow_mut().push(phase);
            assert_eq!(count, 1);
            let snapshot = catalog.discovered_cached().unwrap();
            assert_eq!(snapshot[0].path, local.path);
            if phase == "local" {
                assert_eq!(snapshot[0].version, None);
            }
        },
    );
    assert_eq!(result, DirectoryRefresh::Unavailable);
    assert_eq!(
        calls.into_inner(),
        ["local", "probe", "network", "complete"]
    );
    assert_eq!(
        catalog.discovered_cached().unwrap()[0].version.as_deref(),
        Some("1.2.3")
    );
}

fn candidate(agent_id: &str, path: &str) -> DiscoveredBinary {
    DiscoveredBinary {
        agent_id: agent_id.into(),
        path: path.into(),
        version: None,
    }
}

#[test]
fn local_scan_marks_stale_paths_before_dispatch_and_rejects_overlapping_refreshes() {
    let root = tempfile::tempdir().unwrap();
    let catalog = AgentCatalog::new(root.path().into());
    let registry = [RegistryAgent {
        id: "opencode".into(),
        distribution: RegistryDistribution {
            binary: Some(std::collections::BTreeMap::from([(
                registry_platform().into(),
                RegistryBinary {
                    archive: "https://example.test/agent.zip".into(),
                    cmd: "./opencode".into(),
                    ..Default::default()
                },
            )])),
            ..Default::default()
        },
        ..Default::default()
    }];
    let direct_card = || {
        let entries = current_catalog_entries(&[], &catalog.discovery(), &registry);
        let card = entries
            .into_iter()
            .find(|item| item.agent_id == "opencode")
            .unwrap();
        assert!(card.installable);
        serde_json::to_value(card).unwrap()
    };
    assert_eq!(direct_card()["localScanComplete"], false);
    assert!(catalog.discovered_cached().is_none());
    let first = catalog.begin_scan().unwrap();
    assert!(catalog.begin_scan().is_err());
    let local = candidate("opencode", "/fixture/previous/opencode");
    catalog.scan_with(
        vec![local.clone()],
        |_| assert_eq!(direct_card()["localScanComplete"], true),
        || {
            assert!(catalog.begin_scan().is_err());
            assert_eq!(direct_card()["localScanComplete"], true);
            Err("offline".into())
        },
        |_, _| {},
    );
    drop(first);
    assert_eq!(direct_card()["discovered"]["path"], local.path);
    assert!(direct_card().get("discoveredAlternatives").is_none());

    // A failed dispatch must allow retry, without treating stale paths as fresh.
    let check = catalog.local_check();
    assert!(check("opencode", Some(&local.path)).is_ok());
    assert!(check("other", Some(&local.path)).is_err());
    assert!(check("opencode", Some("/missing")).is_err());
    assert!(check("opencode", None).is_err());
    let interrupted = catalog.begin_scan().unwrap();
    assert!(check("opencode", None).is_err());
    assert!(check("opencode", Some(&local.path)).is_err());
    assert_eq!(direct_card()["localScanComplete"], false);
    assert_eq!(catalog.discovered_cached(), Some(vec![local.clone()]));
    drop(interrupted);
    assert_eq!(direct_card()["localScanComplete"], false);
    let _retry = catalog.begin_scan().unwrap();
    catalog.scan_with(
        vec![],
        |_| {},
        || Err("offline".into()),
        |_, count| {
            assert_eq!(count, 0);
            assert!(check("opencode", None).is_ok());
            assert!(check("opencode", Some(&local.path)).is_err());
            let card = direct_card();
            assert_eq!(card["localScanComplete"], true);
            assert!(card["discovered"].is_null());
        },
    );
    assert_eq!(catalog.discovered_cached(), Some(vec![]));
}

#[test]
fn local_scan_offers_direct_and_bundled_alternatives_and_keeps_existing_choice() {
    let paths = DiscoverySnapshot {
        programs: Some(vec![
            candidate("opencode", "/fixture/first/opencode"),
            candidate("codex", "/fixture/first/codex"),
            candidate("opencode", "/fixture/second/opencode"),
            candidate("codex", "/fixture/second/codex"),
            candidate("opencode", "/fixture/third/opencode"),
        ]),
        locating: false,
    };
    let selected = AgentRow {
        id: "opencode".into(),
        name: "OpenCode".into(),
        source: "discovered".into(),
        command: "/fixture/third/opencode".into(),
        args: vec!["acp".into()],
        env: vec![],
        version: Some("1.2.3".into()),
        handshake: None,
        created_at: 1,
        updated_at: 2,
    };
    let registry = [RegistryAgent {
        id: "cline".into(),
        ..Default::default()
    }];
    let cards = current_catalog_entries(std::slice::from_ref(&selected), &paths, &registry);
    assert!(cards.iter().any(|entry| entry.registry_id == "cline"));
    let direct = cards
        .iter()
        .find(|card| card.agent_id == "opencode")
        .unwrap();
    assert_eq!(direct.registered.as_ref(), Some(&selected));
    let card = serde_json::to_value(direct).unwrap();
    assert_eq!(card["discovered"]["path"], "/fixture/first/opencode");
    let alternates = card["discoveredAlternatives"].as_array().unwrap();
    assert_eq!(alternates.len(), 2);
    assert_eq!(alternates[0]["path"], "/fixture/second/opencode");
    assert_eq!(alternates[1]["path"], "/fixture/third/opencode");
    for entry in cards
        .into_iter()
        .filter(|entry| entry.agent_id != "opencode")
    {
        let companion = entry.agent_id == "pi";
        let bundled = entry.agent_id == "codex";
        let card = serde_json::to_value(entry).unwrap();
        if bundled {
            assert_eq!(card["localScanComplete"], true);
            assert_eq!(card["discovered"]["path"], "/fixture/first/codex");
            assert_eq!(
                card["discoveredAlternatives"][0]["path"],
                "/fixture/second/codex"
            );
            continue;
        }
        if companion {
            assert_eq!(card["localScanComplete"], true);
        } else {
            assert!(card.get("localScanComplete").is_none());
        }
        assert!(card.get("discoveredAlternatives").is_none());
    }
}

#[test]
fn companion_display_follows_the_reviewed_program_or_no_choice() {
    let program = std::env::current_exe().unwrap().canonicalize().unwrap();
    let mut paths = vec![
        candidate("pi", "/other/pi"),
        candidate("opencode", "/other/direct"),
    ];
    prioritize_companion(&mut paths, "pi", Some(&program));
    assert_eq!(paths[0].path, program.to_str().unwrap());
    assert_eq!(paths[1].path, "/other/pi");
    prioritize_companion(&mut paths, "pi", Some(std::path::Path::new("./pi")));
    assert_eq!(paths, [candidate("opencode", "/other/direct")]);
}
