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
        q.settle("a", &entry, &intent, 6).unwrap();
        q.settle("a", &entry, &intent, 6).unwrap();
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
    q.offer("a", std::slice::from_ref(&first), "once", 4, || {
        Ok::<_, ()>(())
    })
    .unwrap()
    .unwrap();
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
    assert!(q.settle("a", &first, "once", 1).is_err());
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
