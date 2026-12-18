//! Complete, version-checked source bytes for explicitly selected local searches.
use super::{DeliveryError, MAX_TEXT_BYTES, OpenedFile, VerifiedFile};

pub(super) fn read(file: &VerifiedFile) -> Result<Vec<u8>, DeliveryError> {
    capture(file, open(file)?)
}

pub(super) fn open(file: &VerifiedFile) -> Result<OpenedFile, DeliveryError> {
    super::open_expected(file, MAX_TEXT_BYTES)
}

pub(super) fn capture(
    expected: &VerifiedFile,
    opened: OpenedFile,
) -> Result<Vec<u8>, DeliveryError> {
    let (current, bytes) = super::capture_opened(opened, MAX_TEXT_BYTES)?;
    if current != *expected {
        return Err(DeliveryError::Changed);
    }
    Ok(bytes)
}
