//! The launch argument identifies one live notice, never its conversation.
use std::collections::VecDeque;

pub(super) const APP_ID: &str = "ai.farfold.desktop";

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) struct ClickId(pub [u8; 16]);

impl ClickId {
    fn encode(self) -> String {
        format!("{:032x}", u128::from_be_bytes(self.0))
    }

    pub(super) fn parse(app: &str, argument: &str) -> Option<Self> {
        if app != APP_ID || argument.len() != 32 || !argument.bytes().all(|b| b.is_ascii_hexdigit())
        {
            return None;
        }
        let id = Self(u128::from_str_radix(argument, 16).ok()?.to_be_bytes());
        (id.encode() == argument).then_some(id)
    }

    // Both banner and notification center consume the same live entry.
    pub(super) fn claim<T>(self, notices: &mut VecDeque<T>, id: impl Fn(&T) -> Self) -> Option<T> {
        let index = notices.iter().position(|item| id(item) == self)?;
        notices.remove(index)
    }
}

pub(super) fn toast_xml(body: &str, sound: bool, click: ClickId) -> String {
    let body = body
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    let audio = if sound {
        "<audio src=\"ms-winsoundevent:Notification.Default\"/>"
    } else {
        "<audio silent=\"true\"/>"
    };
    let argument = click.encode();
    format!(
        "<toast launch=\"{argument}\"><visual><binding template=\"ToastText02\"><text id=\"1\">Farfold</text><text id=\"2\">{body}</text></binding></visual>{audio}</toast>"
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    const FIRST: ClickId = ClickId([0xab; 16]);
    const SECOND: ClickId = ClickId([0; 16]);

    #[test]
    fn markup_cannot_add_actions_and_silent_really_sets_the_native_flag() {
        let xml = toast_xml("notice </text><actions>&", false, FIRST);
        assert!(xml.contains("notice &lt;/text&gt;&lt;actions&gt;&amp;"));
        assert!(xml.contains("<audio silent=\"true\"/>"));
        assert!(xml.starts_with(&format!("<toast launch=\"{}\">", "ab".repeat(16))));
        assert!(!xml.contains("<actions>"));
        let audible = toast_xml("notice", true, SECOND);
        assert!(!audible.contains("silent="));
        assert!(audible.contains("ms-winsoundevent:Notification.Default"));
    }

    #[test]
    fn notification_center_needs_an_opaque_activation_argument() {
        let arg = FIRST.encode();
        assert!(ClickId::parse("other", &arg).is_none());
        for invalid in [
            "",
            &arg[1..],
            &arg.to_uppercase(),
            &format!("{arg}0"),
            &"g".repeat(32),
            "file:///test",
        ] {
            assert!(ClickId::parse(APP_ID, invalid).is_none());
        }
        for original in [FIRST, SECOND] {
            assert!(ClickId::parse(APP_ID, &original.encode()) == Some(original));
        }
    }

    #[test]
    fn one_click_per_live_notification_even_when_both_callbacks_arrive() {
        let mut live = VecDeque::from([(FIRST, "A"), (SECOND, "B")]);
        let claim = |items: &mut VecDeque<_>, id: ClickId| {
            id.claim(items, |(token, _)| *token)
                .map(|(_, target)| target)
        };
        assert_eq!(claim(&mut live, ClickId([1; 16])), None);
        assert_eq!(claim(&mut live, SECOND), Some("B"));
        assert_eq!(claim(&mut live, SECOND), None);
        assert_eq!(claim(&mut live, FIRST), Some("A"));
        assert_eq!(claim(&mut live, FIRST), None);
    }
}
