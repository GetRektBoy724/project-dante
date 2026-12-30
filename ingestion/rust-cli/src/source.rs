//! In-memory `pdb::Source`. Every view owns its bytes: `Source::view`
//! returns `Box<dyn SourceView<'s>>`, whose implied object bound is
//! `'static`, so a view borrowing `&'s [u8]` cannot be returned through
//! the trait without unsafe pointer tricks. Copying is the sound option,
//! and at the corpus's sizes (median 6 MB, max 13 MB) it costs a few
//! milliseconds of `memcpy` against a multi-second budget. [`COPY_BYTES`]
//! records how much was materialized.

use std::io;
use std::sync::atomic::{AtomicU64, Ordering};

use pdb::{Source, SourceSlice, SourceView};

/// Bytes copied into views across all `MemSource`s so far.
pub static COPY_BYTES: AtomicU64 = AtomicU64::new(0);

pub struct MemSource<'s> {
    pub bytes: &'s [u8],
}

impl std::fmt::Debug for MemSource<'_> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "MemSource({} bytes)", self.bytes.len())
    }
}

struct Copied {
    bytes: Vec<u8>,
}

impl std::fmt::Debug for Copied {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Copied({} bytes)", self.bytes.len())
    }
}

impl SourceView<'_> for Copied {
    fn as_slice(&self) -> &[u8] {
        &self.bytes
    }
}

fn beyond_end() -> io::Error {
    io::Error::new(io::ErrorKind::UnexpectedEof, "view beyond end of source")
}

impl<'s> Source<'s> for MemSource<'s> {
    fn view(&mut self, slices: &[SourceSlice]) -> Result<Box<dyn SourceView<'s>>, io::Error> {
        self.view_counting(slices, &COPY_BYTES)
    }
}

impl<'s> MemSource<'s> {
    /// [`Source::view`] with the copied bytes added to `copied` instead of
    /// the process-wide counter, so tests can assert on a private one.
    fn view_counting(
        &mut self,
        slices: &[SourceSlice],
        copied: &AtomicU64,
    ) -> Result<Box<dyn SourceView<'s>>, io::Error> {
        let total: usize = slices.iter().fold(0, |acc, s| acc + s.size);
        let mut out: Vec<u8> = Vec::with_capacity(total);
        for slice in slices {
            let s = slice.offset as usize;
            let part = self.bytes.get(s..s + slice.size).ok_or_else(beyond_end)?;
            out.extend_from_slice(part);
        }
        copied.fetch_add(out.len() as u64, Ordering::Relaxed);
        Ok(Box::new(Copied { bytes: out }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sl(offset: u64, size: usize) -> SourceSlice {
        SourceSlice { offset, size }
    }

    fn local_counter() -> AtomicU64 {
        AtomicU64::new(0)
    }

    #[test]
    fn contiguous_view_returns_the_requested_bytes() {
        let data = b"hello, dante";
        let mut src = MemSource { bytes: data };
        let view = src.view(&[sl(1, 4), sl(5, 3)]).unwrap();
        assert_eq!(view.as_slice(), b"ello, d");
    }

    #[test]
    fn non_contiguous_view_copies_only_that_view_and_counts_it() {
        let copied = local_counter();
        let data = b"hello, dante";
        let mut src = MemSource { bytes: data };
        let view = src
            .view_counting(&[sl(7, 5), sl(0, 5)], &copied)
            .expect("non-contiguous view");
        assert_eq!(view.as_slice(), b"dantehello");
        assert_eq!(copied.load(Ordering::Relaxed), 10);
    }

    #[test]
    fn view_beyond_the_end_is_an_error_not_a_copy() {
        let copied = local_counter();
        let mut src = MemSource { bytes: b"abc" };
        let err = src.view_counting(&[sl(2, 4)], &copied).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::UnexpectedEof);
        assert_eq!(copied.load(Ordering::Relaxed), 0);
    }

    #[test]
    fn empty_view_is_empty() {
        let mut src = MemSource { bytes: b"abc" };
        assert!(src.view(&[]).unwrap().as_slice().is_empty());
    }

    /// Real-file parity between the zero-copy source and the CLI's reader.
    /// Needs DANTE_PDB_CACHE to point at a directory of .pdb files.
    #[test]
    fn mem_source_decodes_real_pdbs_identically_to_the_reader() {
        let Ok(dir) = std::env::var("DANTE_PDB_CACHE") else {
            return;
        };
        let mut any = false;
        for entry in std::fs::read_dir(&dir).expect("cache dir") {
            let path = entry.expect("entry").path();
            if path.extension().is_none_or(|e| e != "pdb") {
                continue;
            }
            any = true;
            let bytes = std::fs::read(&path).expect("read pdb");
            let mut file = std::io::BufReader::new(std::fs::File::open(&path).expect("open"));
            let via_reader = crate::decode(&mut file).expect("reader decode");
            let via_mem = crate::decode(MemSource { bytes: &bytes }).expect("mem decode");
            assert_eq!(
                serde_json::to_string(&crate::envelope(&via_reader)).expect("json"),
                serde_json::to_string(&crate::envelope(&via_mem)).expect("json"),
                "{}",
                path.display()
            );
            break;
        }
        assert!(any, "no .pdb files in {dir}");
    }
}
