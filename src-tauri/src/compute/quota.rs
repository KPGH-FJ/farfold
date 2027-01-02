//! Only live official windows and their unsettled holds. No request history.
//! Callers own one short resource lock across every window and escrow.
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

const UNKNOWN: &str = "请先核实服务额度和可用时间。";
const FULL: &str = "这份服务的可用额度不足，请稍后再试。";

/// An adapter must account for other clients, pending usage from an earlier
/// process, tools and any surcharge before claiming a hard bound.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub(crate) struct Limit {
    pub pool: String,
    pub window: String,
    pub unit: String,
    pub revision: u64,
    pub observed_at_ms: u64,
    pub expires_at_ms: u64,
    pub reset_at_ms: u64,
    pub remaining: Option<u64>,
    pub limit: Option<u64>,
    pub used: Option<u64>,
    pub reserve: u64,
    pub bound: Option<u64>,
    pub enforced: bool,
    pub reconciled: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Balance {
    pub unit: String,
    pub remaining: Option<u64>,
    pub observed_at_ms: u64,
    pub reset_at_ms: u64,
}

#[derive(PartialEq, Eq, Ord, PartialOrd, Clone)]
struct Key {
    billing: String,
    pool: String,
    window: String,
    unit: String,
}

impl Limit {
    fn key(&self, billing: &str) -> Key {
        Key {
            billing: billing.into(),
            pool: self.pool.clone(),
            window: self.window.clone(),
            unit: self.unit.clone(),
        }
    }

    fn allowance(&self, now: u64) -> Option<u64> {
        if !self.enforced
            || !self.reconciled
            || self.observed_at_ms > now
            || self.expires_at_ms <= now
            || self.reset_at_ms <= now
            || self.revision == 0
        {
            return None;
        }
        // A remaining reading already includes confirmed usage.
        let remaining = self
            .remaining
            .or_else(|| self.limit?.checked_sub(self.used?))?;
        Some(remaining.saturating_sub(self.reserve))
    }

    fn same_reading(&self, other: &Self) -> bool {
        // Different paths can have different enforceable costs on one pool.
        let mut comparison = self.clone();
        comparison.bound = other.bound;
        comparison == *other
    }
}

/// A transient trusted observation for the exact original request and
/// window. Never serialized or stored alongside the balance.
pub(crate) struct Receipt<'a> {
    pub window: &'a Limit,
    pub intent_id: &'a str,
    pub amount: u64,
    pub included: bool,
}

#[derive(Clone)]
struct Hold {
    amount: u64,
    settled: bool,
}

#[derive(Clone)]
struct Window {
    reading: Limit,
    holds: BTreeMap<String, Hold>,
}

#[derive(Clone, Default)]
pub(super) struct Quota {
    windows: BTreeMap<Key, Window>,
}

impl Quota {
    /// Check the whole batch, including entries after an unrelated failure.
    /// A trusted charge that contradicts a live hold invalidates that reading
    /// even if the batch cannot settle. Never apply a charge in this pass.
    fn checked_receipts<'a>(
        &mut self,
        billing: &str,
        receipts: &'a [Receipt<'a>],
        now: u64,
    ) -> Result<BTreeMap<(Key, String), &'a Receipt<'a>>, String> {
        let mut settlements = BTreeMap::new();
        let mut invalid = false;
        for receipt in receipts {
            let key = receipt.window.key(billing);
            let intent = crate::credentials::digest(&receipt.intent_id);
            let Some(window) = self.windows.get_mut(&key).filter(|window| {
                window.reading.reset_at_ms == receipt.window.reset_at_ms
                    && window.reading.reset_at_ms > now
            }) else {
                invalid = true;
                continue;
            };
            let Some(hold) = window.holds.get(&intent) else {
                invalid = true;
                continue;
            };
            if receipt.amount > hold.amount || (hold.settled && hold.amount != receipt.amount) {
                window.reading.reconciled = false;
                invalid = true;
            }
            if let Some(prior) = settlements.insert((key, intent), receipt)
                && (prior.amount != receipt.amount || prior.included != receipt.included)
            {
                invalid = true;
            }
        }
        if invalid {
            return Err(UNKNOWN.into());
        }
        Ok(settlements)
    }

    /// All observations refer to the same billing scope. A fresh reading
    /// supersedes older versions for every path using that pool. Explicitly
    /// included holds are retired only by a newer authoritative reading.
    pub fn observe(
        &mut self,
        billing: &str,
        limits: &[Limit],
        receipts: &[Receipt<'_>],
        now: u64,
    ) -> Result<(), String> {
        let settlements = self.checked_receipts(billing, receipts, now)?;
        let mut readings = BTreeMap::new();
        for limit in limits {
            let key = limit.key(billing);
            if billing.is_empty()
                || limit.pool.trim().is_empty()
                || limit.window.trim().is_empty()
                || limit.unit.trim().is_empty()
                || limit.observed_at_ms > now
                || limit.expires_at_ms <= now
                || limit.reset_at_ms <= now
                || readings.insert(key.clone(), limit).is_some()
            {
                return Err(UNKNOWN.into());
            }
            if let Some(current) = self.windows.get(&key) {
                let old = &current.reading;
                // A provider may reuse a label (e.g. "daily") next cycle.
                // The new observation must itself postdate the old reset.
                if old.reset_at_ms <= now {
                    if limit.observed_at_ms < old.reset_at_ms {
                        return Err(UNKNOWN.into());
                    }
                    continue;
                }
                if old.revision > limit.revision
                    || old.observed_at_ms > limit.observed_at_ms
                    || old.reset_at_ms != limit.reset_at_ms
                    || (old.revision == limit.revision && !old.same_reading(limit))
                {
                    return Err(UNKNOWN.into());
                }
            }
        }
        // Validate against the unchanged holds. A rejected batch cannot
        // release even part of an earlier hold or publish a new reading.
        for ((key, _), receipt) in &settlements {
            let next = readings.get(key).ok_or(UNKNOWN)?;
            if receipt.window.reset_at_ms != next.reset_at_ms
                || (receipt.included && self.windows[key].reading.revision >= next.revision)
            {
                return Err(UNKNOWN.into());
            }
        }
        for ((key, intent), receipt) in settlements {
            let window = self.windows.get_mut(&key).expect("checked receipt");
            if receipt.included {
                window.holds.remove(&intent);
            } else {
                let hold = window.holds.get_mut(&intent).expect("checked hold");
                hold.amount = receipt.amount;
                hold.settled = true;
            }
        }
        self.windows
            .retain(|_, window| window.reading.reset_at_ms > now);
        for (key, limit) in readings {
            self.windows
                .entry(key)
                .and_modify(|window| window.reading.clone_from(limit))
                .or_insert_with(|| Window {
                    reading: limit.clone(),
                    holds: BTreeMap::new(),
                });
        }
        Ok(())
    }

    fn available(&self, billing: &str, limit: &Limit, now: u64) -> Option<u64> {
        let window = self.windows.get(&limit.key(billing))?;
        if !limit.same_reading(&window.reading) {
            return None;
        }
        let mut remaining = limit.allowance(now)?;
        for hold in window.holds.values() {
            remaining = remaining.saturating_sub(hold.amount);
        }
        Some(remaining)
    }

    pub fn balances(&self, billing: &str, limits: &[Limit], now: u64) -> Vec<Balance> {
        limits
            .iter()
            .map(|limit| Balance {
                unit: limit.unit.clone(),
                remaining: self.available(billing, limit, now),
                observed_at_ms: limit.observed_at_ms,
                reset_at_ms: limit.reset_at_ms,
            })
            .collect()
    }

    // A second check of an already offered intent must not charge it twice.
    // A settled, replaced or expired reading cannot authorize further work.
    pub fn held(&self, billing: &str, limits: &[Limit], intent: &str, now: u64) -> bool {
        limits.iter().all(|limit| {
            limit.allowance(now).is_some()
                && self
                    .windows
                    .get(&limit.key(billing))
                    .filter(|window| limit.same_reading(&window.reading))
                    .and_then(|window| window.holds.get(intent))
                    .is_some_and(|hold| !hold.settled && Some(hold.amount) == limit.bound)
        })
    }

    pub fn check(&self, billing: &str, limits: &[Limit], now: u64) -> Result<(), String> {
        let mut seen = BTreeSet::new();
        for limit in limits {
            if !seen.insert(limit.key(billing)) {
                return Err(UNKNOWN.into());
            }
            let amount = limit.bound.ok_or(UNKNOWN)?;
            if self.available(billing, limit, now).ok_or(UNKNOWN)? < amount {
                return Err(FULL.into());
            }
        }
        Ok(())
    }

    /// The sole debit occurs after every check, directly at the final offer.
    /// Rechecking a queued plan is read-only, so there is never a second debit.
    pub fn offer<T, E>(
        &mut self,
        billing: &str,
        limits: &[Limit],
        intent: &str,
        now: u64,
        commit: impl FnOnce() -> Result<T, E>,
    ) -> Result<Result<T, E>, String> {
        self.check(billing, limits, now)?;
        if self
            .windows
            .values()
            .any(|window| window.holds.contains_key(intent))
        {
            return Err("请先核实原任务的结果。".into());
        }
        for limit in limits {
            let window = self
                .windows
                .get_mut(&limit.key(billing))
                .expect("checked window");
            window.holds.insert(
                intent.into(),
                Hold {
                    amount: limit.bound.expect("checked upper bound"),
                    settled: false,
                },
            );
        }
        let result = commit();
        if result.is_err() {
            // Only a refusal *before* transfer can prove no usage. A panic,
            // disconnect, stop, or missing settlement retains the entire hold.
            for limit in limits {
                if let Some(window) = self.windows.get_mut(&limit.key(billing)) {
                    window.holds.remove(intent);
                }
            }
        }
        Ok(result)
    }
}

#[cfg(test)]
mod tests;
