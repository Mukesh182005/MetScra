//! Audio container probe & metadata engine foundation (expanded in Phase D).
//!
//! Uses `lofty` strictly in memory via `std::io::Cursor` (zero filesystem or
//! network I/O) and is verified on `wasm32-unknown-unknown` in Phase A.

use std::io::Cursor;

use lofty::file::FileType as LoftyFileType;
use lofty::probe::Probe;

/// Guess an audio container type strictly from its bytes in memory.
pub fn probe_audio_bytes(bytes: &[u8]) -> Option<LoftyFileType> {
    Probe::new(Cursor::new(bytes))
        .guess_file_type()
        .ok()
        .and_then(|p| p.file_type())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lofty_in_memory_probe_identifies_flac_signature() {
        // Minimal FLAC stream marker + header bytes are recognized without filesystem access.
        let flac_head = b"fLaC\x80\x00\x00\x22\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00";
        assert_eq!(probe_audio_bytes(flac_head), Some(LoftyFileType::Flac));
    }
}
