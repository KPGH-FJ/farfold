use super::*;
use windows::Win32::{
    Foundation::POINT,
    UI::WindowsAndMessaging::{
        CWP_ALL, ChildWindowFromPointEx, GWL_STYLE, GetWindowLongW, IsWindow, WS_POPUP, WS_VISIBLE,
    },
};

struct HiddenParent(HWND);
impl Drop for HiddenParent {
    fn drop(&mut self) {
        // Also release all children if an assertion unwinds the test.
        let _ = unsafe { DestroyWindow(self.0) };
    }
}

fn fixture_window(parent: Option<HWND>) -> HWND {
    let style = if parent.is_some() {
        WS_CHILD | WS_VISIBLE
    } else {
        WS_POPUP | WS_CLIPCHILDREN
    };
    unsafe {
        CreateWindowExW(
            Default::default(),
            w!("STATIC"),
            PCWSTR::null(),
            style,
            0,
            0,
            320,
            200,
            parent,
            None,
            None,
            None,
        )
    }
    .expect("owned fixture window")
}

// The entire hierarchy is off screen. Check each child's own visibility
// separately from sibling order, including hidden children that could take focus.
fn shown(window: HWND) -> bool {
    (unsafe { GetWindowLongW(window, GWL_STYLE) } as u32 & WS_VISIBLE.0) != 0
}

#[test]
fn only_the_presented_page_covers_its_rectangle_and_teardown_retires_the_host() {
    let owner = HiddenParent(fixture_window(None));
    let parent = owner.0;
    let main = fixture_window(Some(parent));
    let hit = |x| unsafe { ChildWindowFromPointEx(parent, POINT { x, y: 100 }, CWP_ALL) };
    assert!(!shown(parent) && shown(main));
    assert_eq!(hit(220), main);
    let rect = RECT {
        left: 160,
        top: 40,
        right: 280,
        bottom: 160,
    };
    let a = create(1, parent).unwrap();
    assert!(create(1, parent).is_err());
    assert_eq!(
        resize(1, rect).unwrap(),
        RECT {
            left: 0,
            top: 0,
            right: 120,
            bottom: 120
        }
    );
    assert!(!shown(a));
    present(1, true).unwrap();
    // Recreate the failure: the page has the right size and is shown, but
    // the full-size main sibling receives both points.
    unsafe {
        SetWindowPos(
            main,
            Some(HWND_TOP),
            0,
            0,
            0,
            0,
            SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE,
        )
    }
    .unwrap();
    assert!(shown(a));
    assert_eq!((hit(220), hit(80)), (main, main));
    present(1, true).unwrap();
    assert_eq!((hit(220), hit(80)), (a, main));
    assert_eq!((hit(159), hit(160), hit(279), hit(280)), (main, a, a, main));
    present(1, false).unwrap();
    assert!(!shown(a));
    assert_eq!(hit(220), main);

    let b = create(2, parent).unwrap();
    resize(2, rect).unwrap();
    present(2, true).unwrap();
    assert!(shown(b));
    // A delayed resize of page A overlaps B and the uncovered main page.
    resize(
        1,
        RECT {
            left: 40,
            right: 240,
            ..rect
        },
    )
    .unwrap();
    assert!(!shown(a));
    assert_eq!((hit(220), hit(80)), (b, main));
    present(2, false).unwrap();
    present(1, true).unwrap();
    assert!(shown(a) && !shown(b));
    assert_eq!((hit(80), hit(260)), (a, main));
    assert!(close(1));
    assert!(!unsafe { IsWindow(Some(a)) }.as_bool());
    assert_eq!(hit(80), main);
    assert!(close(1));

    present(2, true).unwrap();
    assert_eq!(hit(220), b);
    drop(owner);
    assert!(!unsafe { IsWindow(Some(b)) }.as_bool());
    assert!(ids().is_empty());
    assert!(resize(2, rect).is_err());
    assert!(present(2, true).is_err());
    assert!(close(2));
}
