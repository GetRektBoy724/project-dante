//! wasm32 C ABI over the library. No wasm-bindgen: the host copies bytes in
//! through `dante_alloc` + `memory.set`, calls a decode, and reads the
//! result from linear memory (`ptr`, length via `dante_last_len`).
//!
//! Each result call frees the previous result's buffer, so a long session
//! that decodes many files does not accumulate output memory.

use std::alloc::{alloc, dealloc, Layout};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;

use crate::source::MemSource;
use crate::{decode_publics_with, decode_types_with, identify};
use serde_json::json;

#[link(wasm_import_module = "env")]
extern "C" {
    fn dante_progress(stage: u32, count: u32);
}

/// Payload of the last result call; dropped (freed) by the next one.
static LAST: Mutex<Option<Vec<u8>>> = Mutex::new(None);
static LAST_LEN: AtomicU32 = AtomicU32::new(0);

fn progress(stage: u32, count: u32) {
    unsafe { dante_progress(stage, count) };
}

/// # Safety
/// `len` must fit the allocation the caller will write into.
#[no_mangle]
pub unsafe extern "C" fn dante_alloc(len: usize) -> *mut u8 {
    if len == 0 {
        return std::ptr::null_mut();
    }
    let layout = Layout::from_size_align(len, 1).expect("len fits a layout");
    alloc(layout)
}

/// # Safety
/// `ptr` must be a pointer returned by `dante_alloc(len)` and not yet freed.
#[no_mangle]
pub unsafe extern "C" fn dante_free(ptr: *mut u8, len: usize) {
    if ptr.is_null() {
        return;
    }
    let layout = Layout::from_size_align(len, 1).expect("len fits a layout");
    dealloc(ptr, layout);
}

/// Moves `bytes` into the result slot and returns its pointer; the host
/// reads `LAST_LEN` bytes from it.
fn publish(mut bytes: Vec<u8>) -> *mut u8 {
    bytes.shrink_to_fit();
    let ptr = bytes.as_mut_ptr();
    LAST_LEN.store(bytes.len() as u32, Ordering::SeqCst);
    *LAST.lock().expect("result slot lock") = Some(bytes);
    ptr
}

/// # Safety
/// `ptr[0..len]` must be initialized for the duration of the call.
#[no_mangle]
pub unsafe extern "C" fn dante_identify(ptr: *const u8, len: usize) -> *mut u8 {
    let bytes = slice_from(ptr, len);
    let Ok(id) = identify(MemSource { bytes }) else {
        return std::ptr::null_mut();
    };
    let out = serde_json::to_vec(&json!({
        "pdbGuid": id.guid,
        "pdbAge": id.age,
        "machine": id.machine,
        "declaredTypeCount": id.declared_types,
    }))
    .expect("identity serializes");
    publish(out)
}

/// # Safety
/// `ptr[0..len]` must be initialized for the duration of the call.
#[no_mangle]
pub unsafe extern "C" fn dante_decode_types(ptr: *const u8, len: usize) -> *mut u8 {
    let bytes = slice_from(ptr, len);
    let Ok(decoded) = decode_types_with(MemSource { bytes }, progress) else {
        return std::ptr::null_mut();
    };
    let out = serde_json::to_vec(&json!({
        "schemaVersion": 1,
        "pdbGuid": decoded.pdb_guid,
        "pdbAge": decoded.pdb_age,
        "declaredTypeCount": decoded.declared,
        "records": decoded.records,
    }))
    .expect("types serialize");
    publish(out)
}

/// Packed little-endian publics:
/// `[u32 count][u32 namesLen][names UTF-8][u32 nameOffsets[count+1]]
/// [u32 rva[count]][u16 section[count]][u8 isFunction[count]]`.
///
/// # Safety
/// `ptr[0..len]` must be initialized for the duration of the call.
#[no_mangle]
pub unsafe extern "C" fn dante_decode_publics(ptr: *const u8, len: usize) -> *mut u8 {
    let bytes = slice_from(ptr, len);
    let Ok(decoded) = decode_publics_with(MemSource { bytes }, progress) else {
        return std::ptr::null_mut();
    };
    let count = decoded.publics.len();
    let mut names: Vec<u8> = Vec::new();
    let mut offsets: Vec<u32> = Vec::with_capacity(count + 1);
    offsets.push(0);
    let mut rvas = Vec::with_capacity(count);
    let mut sections = Vec::with_capacity(count);
    let mut functions = Vec::with_capacity(count);
    for p in &decoded.publics {
        names.extend_from_slice(p.name.as_bytes());
        offsets.push(names.len() as u32);
        rvas.push(p.rva);
        sections.push(p.section);
        functions.push(u8::from(p.is_function));
    }

    let mut out: Vec<u8> = Vec::with_capacity(8 + names.len() + 10 * count + 4);
    out.extend_from_slice(&(count as u32).to_le_bytes());
    out.extend_from_slice(&(names.len() as u32).to_le_bytes());
    out.extend_from_slice(&names);
    for o in offsets {
        out.extend_from_slice(&o.to_le_bytes());
    }
    for r in rvas {
        out.extend_from_slice(&r.to_le_bytes());
    }
    for s in sections {
        out.extend_from_slice(&s.to_le_bytes());
    }
    out.extend_from_slice(&functions);
    publish(out)
}

#[no_mangle]
pub extern "C" fn dante_last_len() -> u32 {
    LAST_LEN.load(Ordering::SeqCst)
}

/// Running total of bytes copied by non-contiguous views so far.
#[no_mangle]
pub extern "C" fn dante_copy_bytes() -> u64 {
    crate::source::COPY_BYTES.load(Ordering::Relaxed)
}

/// # Safety
/// Caller guarantees `ptr[0..len]` is initialized and unaliased-mutably
/// borrowed for the duration of the returned slice's use within the call.
unsafe fn slice_from<'a>(ptr: *const u8, len: usize) -> &'a [u8] {
    if ptr.is_null() || len == 0 {
        return &[];
    }
    std::slice::from_raw_parts(ptr, len)
}
