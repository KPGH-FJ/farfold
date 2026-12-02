//! One opening's optional official history read. No persisted history or Agent loop.
mod events;
mod launch;
pub(super) mod message_images;
mod parser;
mod runner;
mod source;
mod strict_json;
mod types;
pub(super) use events::{event, reserved_kind};
pub(super) use parser::parse;
pub(super) use runner::read;
use source::Source;
pub(super) use types::*;

#[derive(Clone)]
pub(super) enum OpeningSource {
    FastAgent(Source),
    Qoder(super::qoder_history::Source),
}

impl OpeningSource {
    pub(super) fn capture(
        agent: &crate::meta_store::AgentRow,
        data_dir: &std::path::Path,
        resource_dir: Option<&std::path::Path>,
    ) -> Option<Self> {
        Source::capture(agent).map(Self::FastAgent).or_else(|| {
            super::qoder_history::Source::capture(agent, data_dir, resource_dir?).map(Self::Qoder)
        })
    }
}
#[cfg(test)]
mod launch_tests;
#[cfg(test)]
mod tests;

#[cfg(all(test, target_os = "macos"))]
mod runner_tests;
#[cfg(all(test, target_os = "macos"))]
mod wire_tests;
