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
        let mut seen = BTreeSet::new();
        for limit in limits {
            let key = limit.key(billing);
            if billing.is_empty()
                || limit.pool.trim().is_empty()
                || limit.window.trim().is_empty()
                || limit.unit.trim().is_empty()
                || limit.observed_at_ms > now
                || limit.expires_at_ms <= now
                || limit.reset_at_ms <= now
                || !seen.insert(key.clone())
            {
                return Err(UNKNOWN.into());
            }
            if let Some(current) = self.windows.get(&key) {
                let old = &current.reading;
                if old.revision > limit.revision
                    || old.observed_at_ms > limit.observed_at_ms
                    || old.reset_at_ms != limit.reset_at_ms
                    || (old.revision == limit.revision && !old.same_reading(limit))
                {
                    return Err(UNKNOWN.into());
                }
            }
        }
        for receipt in receipts {
            let key = receipt.window.key(billing);
            let next = limits
                .iter()
                .find(|limit| limit.key(billing) == key)
                .ok_or(UNKNOWN)?;
            let current = self.windows.get(&key).ok_or(UNKNOWN)?;
            let intent = crate::credentials::digest(&receipt.intent_id);
            if !current.holds.contains_key(&intent)
                || (receipt.included && current.reading.revision >= next.revision)
            {
                return Err(UNKNOWN.into());
            }
            self.settle(billing, receipt.window, &intent, receipt.amount)?;
        }
        self.windows
            .retain(|_, window| window.reading.reset_at_ms > now);
        for limit in limits {
            let window = self
                .windows
                .entry(limit.key(billing))
                .or_insert_with(|| Window {
                    reading: limit.clone(),
                    holds: BTreeMap::new(),
                });
            window.reading = limit.clone();
            for receipt in receipts
                .iter()
                .filter(|r| r.included && r.window.key(billing) == limit.key(billing))
            {
                window
                    .holds
                    .remove(&crate::credentials::digest(&receipt.intent_id));
            }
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

    pub fn check(&self, billing: &str, limits: &[Limit], now: u64) -> Result<(), String> {
        for limit in limits {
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

    /// An exact provider receipt replaces the upper bound once. A later
    /// balance that already includes this charge removes the hold altogether.
    pub fn settle(
        &mut self,
        billing: &str,
        limit: &Limit,
        intent: &str,
        amount: u64,
    ) -> Result<(), String> {
        let window = self.windows.get_mut(&limit.key(billing)).ok_or(UNKNOWN)?;
        let hold = window.holds.get_mut(intent).ok_or(UNKNOWN)?;
        if amount > hold.amount || (hold.settled && hold.amount != amount) {
            window.reading.reconciled = false;
            return Err(UNKNOWN.into());
        }
        hold.amount = amount;
        hold.settled = true;
        Ok(())
    }
}

#[cfg(test)]
mod tests;
