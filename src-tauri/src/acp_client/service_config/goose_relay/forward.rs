//! Only the selected upstream can confirm an offered model request.
use super::*;
// Some peers retry by issuing a fresh POST, even if our HTTP client never
// retries. An interrupted upstream exchange must not authorize such a retry.
// Keep the result on this connection only, without retaining the request.
// Only inputs currently being forwarded on this connection. An independent
// title or tool continuation may run alongside the main response.
pub(super) type ActiveInputs = Arc<std::sync::Mutex<HashSet<String>>>;

pub(super) struct Forward {
    pub(super) failed: Arc<AtomicBool>,
    active: ActiveInputs,
    input: String,
    pub(super) issued: Arc<access::Issued>,
    receipt: Option<(receipt::Receipt, crate::meta_store::MetaStore)>,
    mimo: bool,
    openrouter: bool,
    pub(super) complete: bool,
}

impl Forward {
    pub(super) fn begin(route: &Route, body: &Value, issued: Arc<access::Issued>) -> Option<Self> {
        // Changing a transport flag does not change the input being sent.
        let input =
            crate::credentials::digest(&(&body["messages"], &body["input"], &body["instructions"]));
        let receipt = if crate::compute::source::grok_inference(&route.upstream) {
            Some((
                receipt::Receipt::default(),
                route.denial.get()?.store.clone(),
            ))
        } else {
            None
        };
        let mut active = route.active.lock().ok()?;
        if route.failed.load(Ordering::Acquire) || !active.insert(input.clone()) {
            return None;
        }
        issued.pending.fetch_add(1, Ordering::AcqRel);
        Some(Self {
            failed: route.failed.clone(),
            active: route.active.clone(),
            input,
            mimo: route.upstream.as_str() == "https://api.xiaomimimo.com/v1/chat/completions",
            openrouter: crate::compute::source::openrouter_inference(&route.upstream),
            receipt,
            issued,
            complete: false,
        })
    }

    pub(super) fn verify(&mut self, data: &[u8], wire: WireApi, event: bool) -> Option<()> {
        if self.openrouter {
            receipt::openrouter_model(data, wire, &self.issued.permit.model, event)?;
        }
        if self.mimo {
            receipt::mimo_model(data, &self.issued.permit.model)?;
        }
        if let Some((receipt, _)) = &mut self.receipt {
            receipt.verify(data, wire, &self.issued.permit.model, event)?;
        }
        Some(())
    }

    pub(super) fn close_input(&mut self) {
        if !self.complete {
            self.complete = true;
            self.issued.pending.fetch_sub(1, Ordering::AcqRel);
        }
    }

    pub(super) fn confirm(&mut self) {
        if let Some((receipt, store)) = &mut self.receipt {
            if !receipt.matched() {
                // A previous successful tool step cannot attest the model of
                // this result. Never authorize another POST on this connection.
                self.failed.store(true, Ordering::Release);
                return;
            }
            if let Some(ticks) = receipt.charge() {
                crate::compute::resources::inference_charge(store, &self.issued.permit, ticks);
            }
        }
        self.issued.completed.store(true, Ordering::Release);
        self.close_input();
    }
}

impl Drop for Forward {
    fn drop(&mut self) {
        if !self.complete {
            self.failed.store(true, Ordering::Release);
            self.close_input();
        }
        if let Ok(mut active) = self.active.lock() {
            active.remove(&self.input);
        }
    }
}
