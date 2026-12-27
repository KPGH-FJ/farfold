//! Process-only COM callback for clicks after the live banner has faded.
//! The installer associates this CLSID with our AUMID, without a command line.
use super::{native, windows_payload::ClickId};
use std::{cell::RefCell, ffi::c_void};
use windows::Win32::{
    Foundation::{CLASS_E_NOAGGREGATION, E_INVALIDARG, E_POINTER},
    System::Com::{
        CLSCTX_LOCAL_SERVER, CoRegisterClassObject, CoRevokeClassObject, IClassFactory,
        IClassFactory_Impl, REGCLS_MULTIPLEUSE,
    },
    UI::Notifications::{
        INotificationActivationCallback, INotificationActivationCallback_Impl,
        NOTIFICATION_USER_INPUT_DATA,
    },
};
use windows_core::{BOOL, GUID, IUnknown, Interface, PCWSTR, Ref, Result, implement};

const CLASS: GUID = GUID::from_u128(0x4bc92b83_3686_4474_9550_8e8aad978e6d);

#[implement(INotificationActivationCallback)]
struct Callback;

// COM owns the terminated strings for this call. Reject overlong values
// without scanning or allocating beyond the fixed application fields.
unsafe fn read_ascii(value: &PCWSTR, length: usize) -> Result<String> {
    let mut text = String::with_capacity(length);
    for index in 0..=length {
        let unit = unsafe { *value.as_ptr().add(index) };
        if unit == 0 && index == length {
            return Ok(text);
        }
        if !(1..=127).contains(&unit) || index == length {
            break;
        }
        text.push(unit as u8 as char);
    }
    Err(E_INVALIDARG.into())
}

impl INotificationActivationCallback_Impl for Callback_Impl {
    fn Activate(
        &self,
        app: &PCWSTR,
        argument: &PCWSTR,
        _data: *const NOTIFICATION_USER_INPUT_DATA,
        count: u32,
    ) -> Result<()> {
        if count != 0 || app.is_null() || argument.is_null() {
            return Err(E_INVALIDARG.into());
        }
        // COM supplies two null-terminated strings valid for this call only.
        let app = unsafe { read_ascii(app, super::windows_payload::APP_ID.len()) }?;
        let argument = unsafe { read_ascii(argument, 32) }?;
        let click = ClickId::parse(&app, &argument).ok_or(E_INVALIDARG)?;
        native::clicked(click);
        Ok(())
    }
}

#[implement(IClassFactory)]
struct Factory;

impl IClassFactory_Impl for Factory_Impl {
    fn CreateInstance(
        &self,
        outer: Ref<'_, IUnknown>,
        iid: *const GUID,
        object: *mut *mut c_void,
    ) -> Result<()> {
        if object.is_null() {
            return Err(E_POINTER.into());
        }
        // COM owns the out pointer and the reference returned by QueryInterface.
        unsafe { object.write(std::ptr::null_mut()) };
        if iid.is_null() {
            return Err(E_POINTER.into());
        }
        if !outer.is_null() {
            return Err(CLASS_E_NOAGGREGATION.into());
        }
        let callback: INotificationActivationCallback = Callback.into();
        unsafe { callback.query(iid, object).ok() }
    }

    fn LockServer(&self, _lock: BOOL) -> Result<()> {
        // Desktop lifetime is controlled by the user, never by a notification.
        Ok(())
    }
}

struct Registration {
    cookie: u32,
    _apartment: native::Apartment,
}
impl Drop for Registration {
    fn drop(&mut self) {
        // Revoke on the registering thread before releasing its apartment.
        let _ = unsafe { CoRevokeClassObject(self.cookie) };
    }
}

thread_local! {
    static ACTIVE: RefCell<Option<Registration>> = const { RefCell::new(None) };
}

fn registration_value(name: PCWSTR) -> Option<String> {
    use windows::Win32::System::Registry::{
        HKEY_CURRENT_USER, RRF_RT_REG_SZ, RRF_SUBKEY_WOW6464KEY, RegGetValueW,
    };
    let mut buffer = [0u16; 1024];
    let mut size = std::mem::size_of_val(&buffer) as u32;
    // Read only the per-user values installed by Farfold, including the NUL.
    unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            windows_core::w!("Software\\Classes\\AppUserModelId\\ai.farfold.desktop"),
            name,
            RRF_RT_REG_SZ | RRF_SUBKEY_WOW6464KEY,
            None,
            Some(buffer.as_mut_ptr().cast()),
            Some(&mut size),
        )
        .ok()
        .ok()?;
    }
    let units = buffer.get(..(size as usize / 2))?.strip_suffix(&[0])?;
    String::from_utf16(units).ok()
}

fn owns_registration() -> bool {
    use windows::Win32::{
        Foundation::ERROR_FILE_NOT_FOUND,
        System::Registry::{
            HKEY, HKEY_CLASSES_ROOT, KEY_READ, KEY_WOW64_64KEY, RegCloseKey, RegOpenKeyExW,
        },
    };
    let Ok(path) = std::env::current_exe() else {
        return false;
    };
    let Some(path) = path.to_str() else {
        return false;
    };
    let path = path.strip_prefix(r"\\?\").unwrap_or(path);
    if !registration_value(windows_core::w!("FarfoldNotificationOwner"))
        .is_some_and(|owner| owner.eq_ignore_ascii_case(path))
        || registration_value(windows_core::w!("CustomActivator")).as_deref()
            != Some("{4BC92B83-3686-4474-9550-8E8AAD978E6D}")
    {
        return false;
    }
    // Never compete with a persistent COM server in either registry hive.
    let mut key = HKEY::default();
    let status = unsafe {
        RegOpenKeyExW(
            HKEY_CLASSES_ROOT,
            windows_core::w!("CLSID\\{4BC92B83-3686-4474-9550-8E8AAD978E6D}"),
            None,
            KEY_READ | KEY_WOW64_64KEY,
            &mut key,
        )
    };
    if status.is_ok() {
        let _ = unsafe { RegCloseKey(key) };
    }
    status == ERROR_FILE_NOT_FOUND
}

pub(super) fn register() {
    if !owns_registration() {
        return;
    }
    ACTIVE.with(|entry| {
        if entry.borrow().is_some() {
            return;
        }
        let Ok(apartment) = native::Apartment::enter() else {
            return;
        };
        let factory: IClassFactory = Factory.into();
        // System registration failure must not break existing banner handling.
        if let Ok(cookie) = unsafe {
            CoRegisterClassObject(&CLASS, &factory, CLSCTX_LOCAL_SERVER, REGCLS_MULTIPLEUSE)
        } {
            entry.replace(Some(Registration {
                cookie,
                _apartment: apartment,
            }));
        }
    });
}

pub(super) fn revoke() {
    ACTIVE.with(|entry| drop(entry.take()));
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows_core::w;

    #[test]
    fn callback_rejects_unaddressed_and_wrongly_addressed_clicks() {
        let factory: IClassFactory = Factory.into();
        // Call through the real COM vtable, without changing system registration.
        let callback: INotificationActivationCallback =
            unsafe { factory.CreateInstance(None) }.unwrap();
        let app = w!("ai.farfold.desktop");
        let token = w!("0123456789abcdef0123456789abcdef");
        for (id, args) in [
            (app, PCWSTR::null()),
            (PCWSTR::null(), token),
            (w!("other"), token),
            (app, w!("invalid")),
        ] {
            let err = unsafe { callback.Activate(id, args, &[]) }.unwrap_err();
            assert_eq!(err.code(), E_INVALIDARG);
        }
        // Well-formed but unknown, with no pending notice to activate.
        unsafe { callback.Activate(app, token, &[]) }.unwrap();
    }
}
