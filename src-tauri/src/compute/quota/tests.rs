use super::*;

fn limit(name: &str, amount: u64) -> Limit {
    Limit {
        pool: "verified-pool".into(),
        window: name.into(),
        unit: "request".into(),
        revision: 1,
        observed_at_ms: 1,
        expires_at_ms: 100,
        reset_at_ms: 120,
        remaining: None,
        limit: Some(100),
        used: Some(60),
        reserve: 20,
        bound: Some(amount),
        enforced: true,
        reconciled: true,
    }
}

#[test]
fn authoritative_remaining_and_limit_used_are_equivalent_and_never_deducted_twice() {
    for remaining in [None, Some(40)] {
        let mut q = Quota::default();
        let mut entry = limit("orig", 10);
        entry.remaining = remaining;
        let held = [entry.clone()];
        let intent = crate::credentials::digest(&"intent");
        q.observe("a", &held, &[], 2).unwrap();
        q.offer("a", &held, &intent, 2, || Ok::<_, ()>(()))
            .unwrap()
            .unwrap();
        assert_eq!(q.available("a", &entry, 2), Some(10));
        assert!(
            q.offer("a", &held, &intent, 2, || -> Result<(), ()> { panic!() })
                .is_err()
        );
        for _ in 0..2 {
            q.observe("a", &held, &[receipt(&entry, "intent", 6, false)], 2)
                .unwrap();
        }
        assert_eq!(q.available("a", &entry, 2), Some(14));
        let updated = Limit {
            revision: 2,
            observed_at_ms: 3,
            remaining: Some(34),
            ..entry.clone()
        };
        q.observe(
            "a",
            std::slice::from_ref(&updated),
            &[Receipt {
                window: &entry,
                intent_id: "intent",
                amount: 6,
                included: true,
            }],
            4,
        )
        .unwrap();
        assert_eq!(q.available("a", &updated, 4), Some(14));
        assert_eq!(q.available("a", &entry, 4), None);
        assert!(q.observe("a", &held, &[], 5).is_err());
    }
}

#[test]
fn all_windows_or_none_and_external_deductions_and_cycles_are_separate() {
    let mut q = Quota::default();
    let first = limit("day-1", 8);
    let second = Limit {
        unit: "USD-minor".into(),
        remaining: Some(23),
        ..limit("month-1", 8)
    };
    let both = [first.clone(), second.clone()];
    q.observe("a", &both, &[], 3).unwrap();
    assert!(
        q.offer("a", &both, "none", 3, || -> Result<(), ()> { panic!() })
            .is_err()
    );
    assert_eq!(q.available("a", &first, 3), Some(20));
    assert_eq!(q.available("a", &second, 3), Some(3));
    let other = Limit {
        unit: "CNY-minor".into(),
        ..second.clone()
    };
    q.observe("a", std::slice::from_ref(&other), &[], 3)
        .unwrap();
    reserve(&mut q, std::slice::from_ref(&first), "once", 4);
    assert_eq!(q.available("a", &first, 4), Some(12));
    let after = Limit {
        revision: 2,
        observed_at_ms: 4,
        remaining: Some(30),
        ..first.clone()
    };
    q.observe("a", std::slice::from_ref(&after), &[], 5)
        .unwrap();
    assert_eq!(q.available("a", &after, 5), Some(2));
    assert_eq!(q.available("a", &after, 101), None);
    assert_eq!(q.available("b", &after, 5), None);
    let next = Limit {
        observed_at_ms: 121,
        expires_at_ms: 150,
        reset_at_ms: 200,
        ..limit("day-2", 8)
    };
    q.observe("a", std::slice::from_ref(&next), &[], 121)
        .unwrap();
    assert!(
        q.observe(
            "a",
            std::slice::from_ref(&next),
            &[receipt(&first, "once", 1, false)],
            122
        )
        .is_err()
    );
    assert_eq!(q.available("a", &next, 122), Some(20));
}

#[test]
fn unknown_upper_bound_unreconciled_restart_and_expired_usage_block_admission() {
    let ordinary = limit("day", 8);
    for sample in [
        Limit {
            bound: None,
            ..ordinary.clone()
        },
        Limit {
            limit: None,
            ..ordinary.clone()
        },
        Limit {
            enforced: false,
            ..ordinary.clone()
        },
        Limit {
            reconciled: false,
            ..ordinary.clone()
        },
        Limit {
            reserve: u64::MAX,
            ..ordinary.clone()
        },
    ] {
        let mut q = Quota::default();
        let input = [sample];
        q.observe("a", &input, &[], 2).unwrap();
        assert!(
            q.offer("a", &input, "unknown", 2, || -> Result<(), ()> { panic!() })
                .is_err()
        );
    }
    let mut q = Quota::default();
    assert!(
        q.observe("a", std::slice::from_ref(&ordinary), &[], 120)
            .is_err()
    );
    assert!(
        q.observe("a", &[ordinary.clone(), ordinary.clone()], &[], 2)
            .is_err()
    );
    assert_eq!(q.available("a", &ordinary, 2), None);
}

fn reserve(q: &mut Quota, limits: &[Limit], id: &str, now: u64) {
    let intent = crate::credentials::digest(&id);
    q.offer("a", limits, &intent, now, || Ok::<_, ()>(()))
        .unwrap()
        .unwrap();
}

fn receipt<'a>(window: &'a Limit, id: &'a str, amount: u64, included: bool) -> Receipt<'a> {
    Receipt {
        window,
        intent_id: id,
        amount,
        included,
    }
}

#[test]
fn invalid_receipt_rolls_back_the_entire_observation() {
    let pair = [limit("daily", 8), limit("monthly", 10)];
    let next = pair.clone().map(|window| Limit {
        revision: 2,
        observed_at_ms: 4,
        ..window
    });
    for invalid in [
        receipt(&pair[1], "other", 1, false),
        receipt(&pair[0], "submitted", 3, true),
        receipt(&pair[0], "submitted", 2, false),
    ] {
        let mut q = Quota::default();
        q.observe("a", &pair, &[], 2).unwrap();
        reserve(&mut q, &pair, "submitted", 3);
        let receipts = [receipt(&pair[0], "submitted", 2, true), invalid];
        assert!(q.observe("a", &next, &receipts, 5).is_err());
        assert_eq!(q.available("a", &pair[0], 5), Some(12));
        assert_eq!(q.available("a", &pair[1], 5), Some(10));
        assert_eq!(q.available("a", &next[0], 5), None);
        assert_eq!(q.available("a", &next[1], 5), None);
    }
}

#[test]
fn conflicting_actual_charge_pauses_only_its_window_until_a_fresh_reading() {
    let pair = [limit("daily", 8), limit("monthly", 10)];
    let fresh = pair.clone().map(|window| Limit {
        revision: 2,
        observed_at_ms: 5,
        ..window
    });
    for (settled, reported) in [(None, 11), (Some(6), 5), (Some(6), 7)] {
        let mut q = Quota::default();
        q.observe("a", &pair, &[], 2).unwrap();
        reserve(&mut q, &pair, "submitted", 3);
        if let Some(amount) = settled {
            q.observe(
                "a",
                &pair,
                &[receipt(&pair[1], "submitted", amount, false)],
                4,
            )
            .unwrap();
        }
        // Even a malformed earlier item must not mask a trusted overrun.
        let batch = [
            receipt(&pair[0], "submitted", 2, true),
            receipt(&pair[0], "unknown", 1, false),
            receipt(&pair[1], "submitted", reported, true),
        ];
        assert!(q.observe("a", &fresh, &batch, 5).is_err());
        assert_eq!(q.available("a", &pair[0], 5), Some(12));
        assert_eq!(q.available("a", &pair[1], 5), None);
        assert!(q.check("a", &pair[..1], 5).is_ok());
        assert!(
            q.offer("a", &pair, "blocked", 5, || -> Result<(), ()> { panic!() })
                .is_err()
        );
        assert!(q.observe("a", &pair, &[], 5).is_err());
        q.observe("a", &fresh, &[], 6).unwrap();
        assert_eq!(q.available("a", &fresh[0], 6), Some(12));
        assert_eq!(
            q.available("a", &fresh[1], 6),
            Some(20 - settled.unwrap_or(10))
        );
        reserve(&mut q, &fresh, "after-review", 6);
    }
}

#[test]
fn a_repeated_window_cannot_reduce_the_bound_during_offer() {
    let mut q = Quota::default();
    let normal = limit("daily", 9);
    let cheaper = Limit {
        bound: Some(1),
        ..normal.clone()
    };
    q.observe("a", std::slice::from_ref(&normal), &[], 2)
        .unwrap();
    let duplicated = [normal.clone(), cheaper.clone()];
    assert!(q.check("a", &duplicated, 2).is_err());
    assert!(
        q.offer("a", &duplicated, "one", 2, || Ok::<_, ()>(()))
            .is_err()
    );
    assert_eq!(q.available("a", &normal, 2), Some(20));
    reserve(&mut q, &[cheaper], "independent", 3);
    assert_eq!(q.available("a", &normal, 3), Some(19));
}

#[test]
fn a_late_receipt_for_an_elapsed_cycle_cannot_release_a_new_hold() {
    let mut q = Quota::default();
    let old = limit("daily", 8);
    let new = Limit {
        observed_at_ms: 121,
        expires_at_ms: 150,
        reset_at_ms: 200,
        ..old.clone()
    };
    q.observe("a", std::slice::from_ref(&old), &[], 2).unwrap();
    reserve(&mut q, std::slice::from_ref(&old), "same", 3);
    q.observe("a", std::slice::from_ref(&new), &[], 121)
        .unwrap();
    let limits = std::slice::from_ref(&new);
    reserve(&mut q, limits, "same", 122);
    assert!(
        q.observe("a", limits, &[receipt(&old, "same", 1, false)], 123)
            .is_err()
    );
    assert_eq!(q.available("a", &new, 123), Some(12));
    assert_eq!(q.available("a", &old, 123), None);
}

#[test]
fn a_changed_reset_requires_a_fresh_reading_after_the_previous_cycle() {
    let mut q = Quota::default();
    let old = limit("daily", 8);
    let current = std::slice::from_ref(&old);
    q.observe("a", current, &[], 2).unwrap();
    reserve(&mut q, current, "busy", 3);
    let changed = [Limit {
        revision: 2,
        observed_at_ms: 4,
        expires_at_ms: 150,
        reset_at_ms: 200,
        ..old.clone()
    }];
    assert!(q.observe("a", &changed, &[], 5).is_err());
    assert_eq!(q.available("a", &old, 5), Some(12));
    assert!(q.observe("a", &changed, &[], 121).is_err());
    assert_eq!(q.available("a", &changed[0], 121), None);
    let fresh = [Limit {
        observed_at_ms: 121,
        ..changed[0].clone()
    }];
    assert!(
        q.observe("a", &fresh, &[receipt(&old, "busy", 3, true)], 121)
            .is_err()
    );
    assert_eq!(q.available("a", &fresh[0], 121), None);
    q.observe("a", &fresh, &[], 121).unwrap();
    assert_eq!(q.available("a", &fresh[0], 122), Some(20));
}

#[test]
fn a_pending_charge_is_counted_once_until_its_own_balance_includes_it() {
    let mut q = Quota::default();
    let first = [limit("daily", 6), limit("monthly", 8)];
    q.observe("a", &first, &[], 2).unwrap();
    reserve(&mut q, &first, "submitted", 3);
    reserve(&mut q, &first, "other", 3);
    let updated = [
        Limit {
            revision: 2,
            observed_at_ms: 4,
            remaining: Some(36),
            ..first[0].clone()
        },
        first[1].clone(),
    ];
    assert!(
        q.observe("a", &first, &[receipt(&first[0], "submitted", 4, true)], 4)
            .is_err()
    );
    q.observe(
        "a",
        &updated,
        &[
            receipt(&first[0], "submitted", 4, true),
            receipt(&first[0], "submitted", 4, true),
            receipt(&first[1], "submitted", 3, false),
        ],
        4,
    )
    .unwrap();
    let balances = q.balances("a", &updated, 4);
    assert_eq!(balances[0].remaining, Some(10));
    assert_eq!(balances[1].remaining, Some(9));
    // A second path cannot offer the same intent even after one of its
    // windows is fully reconciled and another has the final amount.
    let intent = crate::credentials::digest(&"submitted");
    assert!(
        q.offer("a", &updated[..1], &intent, 5, || Ok::<_, ()>(()))
            .is_err()
    );
    let final_reading = [
        updated[0].clone(),
        Limit {
            revision: 2,
            observed_at_ms: 6,
            remaining: Some(37),
            ..first[1].clone()
        },
    ];
    assert!(
        q.observe(
            "a",
            &final_reading,
            &[receipt(&first[1], "submitted", 2, true)],
            6
        )
        .is_err()
    );
    assert_eq!(q.available("a", &updated[1], 6), None);
    let settled = [receipt(&first[1], "submitted", 3, true)];
    q.observe("a", &final_reading, &settled, 6).unwrap();
    assert!(q.observe("a", &final_reading, &settled, 7).is_err());
    assert_eq!(q.available("a", &final_reading[0], 7), Some(10));
    assert_eq!(q.available("a", &final_reading[1], 7), Some(9));
}

#[test]
fn refusing_escrow_releases_both_windows_and_leaves_other_work_held() {
    let mut q = Quota::default();
    let pair = [limit("daily", 8), limit("monthly", 10)];
    q.observe("a", &pair, &[], 2).unwrap();
    reserve(&mut q, &pair, "other", 3);
    let result = q.offer("a", &pair, "cancelled", 4, || Err::<(), _>("unsent"));
    assert_eq!(result, Ok(Err("unsent")));
    assert_eq!(q.available("a", &pair[0], 4), Some(12));
    assert_eq!(q.available("a", &pair[1], 4), Some(10));
    reserve(&mut q, &pair, "independent", 5);
    assert_eq!(q.available("a", &pair[0], 5), Some(4));
    assert_eq!(q.available("a", &pair[1], 5), Some(0));
}
