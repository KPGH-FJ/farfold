//! A WebView2 controller exposes its parent, not its own child HWND. Give
//! each page an owned child of Wry's main container, so raising a visible
//! page never depends on identifying or reordering Chromium's private windows.
use std::{cell::RefCell, collections::HashMap, sync::OnceLock};
use windows::{
    Win32::{
        Foundation::{HINSTANCE, HWND, LPARAM, LRESULT, RECT, WPARAM},
        System::LibraryLoader::GetModuleHandleW,
        UI::WindowsAndMessaging::{
            CreateWindowExW, DefWindowProcW, DestroyWindow, HWND_BOTTOM, HWND_TOP, RegisterClassW,
            SWP_HIDEWINDOW, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SWP_SHOWWINDOW,
            SetWindowPos, WM_NCDESTROY, WNDCLASSW, WS_CHILD, WS_CLIPCHILDREN, WS_CLIPSIBLINGS,
        },
    },
    core::{PCWSTR, w},
};

const CLASS: PCWSTR = w!("FarfoldBrowserPageHost");
const UNAVAILABLE: &str = "网页显示区域已关闭，请重新打开内容栏";
static REGISTERED: OnceLock<bool> = OnceLock::new();

thread_local! {
    // The controller can arrive after a close request. Keep the host until
    // controller close succeeds, even if creation or initial navigation failed.
    static HOSTS: RefCell<HashMap<u64, HWND>> = RefCell::new(HashMap::new());
}

unsafe extern "system" fn window_proc(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    if message == WM_NCDESTROY {
        // Parent teardown also destroys child windows. Never reuse a retired
        // handle during a late completion or a retried close.
        let _ = HOSTS.try_with(|hosts| hosts.borrow_mut().retain(|_, owned| *owned != hwnd));
    }
    unsafe { DefWindowProcW(hwnd, message, wparam, lparam) }
}

fn current(id: u64) -> Option<HWND> {
    HOSTS.with(|hosts| hosts.borrow().get(&id).copied())
}

pub(super) fn create(id: u64, parent: HWND) -> Result<HWND, &'static str> {
    if current(id).is_some() || parent.is_invalid() {
        return Err(UNAVAILABLE);
    }
    let instance = HINSTANCE(
        unsafe { GetModuleHandleW(None) }
            .map_err(|_| UNAVAILABLE)?
            .0,
    );
    if !REGISTERED.get_or_init(|| {
        let class = WNDCLASSW {
            lpfnWndProc: Some(window_proc),
            hInstance: instance,
            lpszClassName: CLASS,
            ..Default::default()
        };
        unsafe { RegisterClassW(&class) != 0 }
    }) {
        return Err(UNAVAILABLE);
    }
    let hwnd = unsafe {
        CreateWindowExW(
            Default::default(),
            CLASS,
            PCWSTR::null(),
            WS_CHILD | WS_CLIPCHILDREN | WS_CLIPSIBLINGS,
            0,
            0,
            0,
            0,
            Some(parent),
            None,
            Some(instance),
            None,
        )
    }
    .map_err(|_| UNAVAILABLE)?;
    HOSTS.with(|hosts| hosts.borrow_mut().insert(id, hwnd));
    Ok(hwnd)
}

// Resize is not permission to show a page or change which one takes input.
pub(super) fn resize(id: u64, rect: RECT) -> Result<RECT, &'static str> {
    let hwnd = current(id).ok_or(UNAVAILABLE)?;
    let width = rect.right - rect.left;
    let height = rect.bottom - rect.top;
    unsafe {
        SetWindowPos(
            hwnd,
            None,
            rect.left,
            rect.top,
            width,
            height,
            SWP_NOACTIVATE | SWP_NOZORDER,
        )
    }
    .map_err(|_| "无法调整网页位置")?;
    Ok(RECT {
        left: 0,
        top: 0,
        right: width,
        bottom: height,
    })
}

pub(super) fn present(id: u64, visible: bool) -> Result<(), &'static str> {
    let hwnd = current(id).ok_or(UNAVAILABLE)?;
    let (order, visibility) = if visible {
        (HWND_TOP, SWP_SHOWWINDOW)
    } else {
        // Wry directs focus to the first child. Leave hidden hosts behind it.
        (HWND_BOTTOM, SWP_HIDEWINDOW)
    };
    unsafe {
        SetWindowPos(
            hwnd,
            Some(order),
            0,
            0,
            0,
            0,
            SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | visibility,
        )
    }
    .map_err(|_| UNAVAILABLE)
}

pub(super) fn close(id: u64) -> bool {
    let Some(hwnd) = current(id) else { return true };
    // No map borrow across calls into user32, including WM_NCDESTROY.
    unsafe { DestroyWindow(hwnd) }.is_ok() && current(id).is_none()
}

pub(super) fn ids() -> Vec<u64> {
    HOSTS.with(|hosts| hosts.borrow().keys().copied().collect())
}

#[cfg(test)]
mod tests;
