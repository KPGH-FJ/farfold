//! Check the process user and the actual security descriptor on one held file.
use super::*;
use crate::file_access::security_records::OwnerCheck;
use std::os::windows::io::OwnedHandle;
use windows_sys::Win32::{
    Security::{GetTokenInformation, TOKEN_QUERY, TOKEN_USER, TokenUser},
    System::Threading::{GetCurrentProcess, OpenProcessToken},
};

fn verify(file: &File, program: bool) -> io::Result<()> {
    let mut token = ptr::null_mut();
    // SAFETY: the call returns an owned handle to our own process token.
    if unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) } == 0 {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: ownership transferred on successful OpenProcessToken.
    let token = unsafe { OwnedHandle::from_raw_handle(token) };
    let mut storage = [0usize; 128];
    let mut used = 0;
    // SAFETY: aligned storage for TOKEN_USER and its SID, no pointer escapes.
    let ok = unsafe {
        GetTokenInformation(
            token.as_raw_handle(),
            TokenUser,
            storage.as_mut_ptr().cast(),
            size_of_val(&storage) as u32,
            &mut used,
        )
    };
    let used = used as usize;
    if ok == 0 || used < size_of::<TOKEN_USER>() || used > size_of_val(&storage) {
        return Err(denied());
    }
    // SAFETY: TokenUser was returned in full. Only use the numeric offset of
    // its embedded pointer, with both the offset and SID length checked below.
    let user = unsafe { &*storage.as_ptr().cast::<TOKEN_USER>() };
    let at = (user.User.Sid as usize)
        .checked_sub(storage.as_ptr() as usize)
        .ok_or_else(denied)?;
    // SAFETY: used is bounded by the allocated, initialized storage above.
    let bytes = unsafe { std::slice::from_raw_parts(storage.as_ptr().cast::<u8>(), used) };
    let sid = bytes.get(at..).ok_or_else(denied)?;
    if at < size_of::<TOKEN_USER>() || sid.len() < 8 || sid[0] != 1 || !(1..=15).contains(&sid[1]) {
        return Err(denied());
    }
    let current = sid.get(..8 + usize::from(sid[1]) * 4).ok_or_else(denied)?;
    security::owned(file, OwnerCheck { current, program })
}

pub(crate) fn private_owner(file: &File) -> io::Result<()> {
    verify(file, false)
}

pub(crate) fn protected_program(file: &File) -> io::Result<()> {
    verify(file, true)
}
