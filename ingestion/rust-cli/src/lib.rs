//! Dante PDB decoder library. The record/public decoding was lifted verbatim
//! from the former `dante-pdb` binary (whose stdout is byte-pinned by
//! `ingestion/test/cli-bytes.test.ts`); do not change decode semantics here
//! without regenerating those pins deliberately.
//!
//! Every entry point is generic over [`pdb::Source`], so the same decode runs
//! over the CLI's `BufReader<File>` (the crate's copy-on-every-view blanket
//! impl) or over the zero-copy [`source::MemSource`] used by the wasm build.

pub mod source;

#[cfg(target_arch = "wasm32")]
mod wasm;

use pdb::FallibleIterator;
use pdb::{AddressMap, PDB, SymbolData, TypeData};
use serde_json::json;

/// Fieldlist continuation stitching: FieldList members split across
/// continuation records surface as separate items; the CLI attaches every
/// member/enumerate/bitfield row to the fieldlist record it arrives with,
/// and vergilize joins them by the struct/union/enum's `fields` index.
/// Asserted by unit tests and the record-count band in CI.

#[derive(serde::Serialize)]
pub struct Record {
    #[serde(rename = "typeIndex")]
    pub type_index: u32,
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(rename = "forwardDecl", skip_serializing_if = "Option::is_none")]
    pub forward_decl: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sizeof: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub underlying_type: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fields: Option<u32>,
    #[serde(rename = "isConst", skip_serializing_if = "Option::is_none")]
    pub is_const: Option<bool>,
    #[serde(rename = "isVolatile", skip_serializing_if = "Option::is_none")]
    pub is_volatile: Option<bool>,
    /// Member rows (fieldlists of struct/union/enum).
    #[serde(skip_serializing_if = "Vec::is_empty", default)]
    pub data: Vec<serde_json::Value>,
}

#[derive(serde::Serialize)]
pub struct PublicRow {
    pub name: String,
    pub rva: u32,
    pub section: u16,
    #[serde(rename = "isFunction")]
    pub is_function: bool,
}

/// Result of a decode. `unknown_count` counts parse/iterator failures (the
/// CLI reports it on stderr; it is not part of the JSON envelope).
#[derive(serde::Serialize)]
pub struct Decoded {
    #[serde(rename = "pdbGuid")]
    pub pdb_guid: String,
    #[serde(rename = "pdbAge")]
    pub pdb_age: u32,
    #[serde(rename = "declaredTypeCount")]
    pub declared: usize,
    #[serde(skip)]
    pub unknown_count: u64,
    pub records: Vec<Record>,
    pub publics: Vec<PublicRow>,
}

/// Identity facts that need no record iteration (`identify`).
#[derive(serde::Serialize)]
pub struct Identity {
    pub guid: String,
    pub age: u32,
    pub machine: u16,
    pub declared_types: usize,
}

/// Which stream step failed, so callers can report the stage by name.
#[derive(Debug)]
pub enum DecodeError {
    Open(pdb::Error),
    Information(pdb::Error),
    TypeInformation(pdb::Error),
}

impl std::fmt::Display for DecodeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            DecodeError::Open(e) => write!(f, "open failed: {e:?}"),
            DecodeError::Information(e) => write!(f, "pdb_information failed: {e:?}"),
            DecodeError::TypeInformation(e) => write!(f, "type_information failed: {e:?}"),
        }
    }
}

/// The CLI's envelope, with its keys in the original insertion order.
pub fn envelope(decoded: &Decoded) -> serde_json::Value {
    json!({
        "schemaVersion": 1,
        "pdbGuid": decoded.pdb_guid,
        "pdbAge": decoded.pdb_age,
        "declaredTypeCount": decoded.declared,
        "records": decoded.records,
        "publics": decoded.publics,
    })
}

/// Opens the PDB and reads the identity every decode needs. `PDB::open` is
/// lazy: this touches only the headers.
fn open<'s, S: pdb::Source<'s> + 's>(source: S) -> Result<(PDB<'s, S>, String, u32), DecodeError> {
    let mut pdb = PDB::open(source).map_err(DecodeError::Open)?;
    let pdb_info = pdb.pdb_information().map_err(DecodeError::Information)?;
    let guid = pdb_info.guid.to_string();
    Ok((pdb, guid, pdb_info.age))
}

fn records_of<'s, S: pdb::Source<'s> + 's>(
    pdb: &mut PDB<'s, S>,
    on_progress: &mut dyn FnMut(u32, u32),
) -> Result<(Vec<Record>, u64, usize), DecodeError> {
    let type_info = pdb.type_information().map_err(DecodeError::TypeInformation)?;
    let declared = type_info.len();

    let mut records: Vec<Record> = Vec::new();
    let mut unknown_count: u64 = 0;

    {
        let mut iter = type_info.iter();
        loop {
            let item = match iter.next() {
                Ok(Some(i)) => i,
                Ok(None) => break,
                Err(e) => {
                    unknown_count += 1;
                    records.push(Record {
                        type_index: records.last().map(|r| r.type_index + 1).unwrap_or(0),
                        kind: "unknown".into(),
                        name: None,
                        forward_decl: None,
                        sizeof: None,
                        underlying_type: None,
                        fields: None,
                        data: vec![json!({
                            "kind": "unknown",
                            "leafId": 0,
                            "raw": format!("iterator error: {e:?}"),
                        })],
                        is_const: None,
                        is_volatile: None,
                    });
                    continue;
                }
            };
            let ti = item.index().0;
            match item.parse() {
                Ok(td) => push_record(&mut records, ti, td),
                Err(e) => {
                    unknown_count += 1;
                    records.push(Record {
                        type_index: ti,
                        kind: "unknown".into(),
                        name: None,
                        forward_decl: None,
                        sizeof: None,
                        underlying_type: None,
                        fields: None,
                        data: vec![json!({
                            "kind": "unknown",
                            "leafId": item.raw_kind(),
                            "raw": format!("parse error: {e:?}"),
                        })],
                        is_const: None,
                        is_volatile: None,
                    });
                }
            }
            if records.len() % 256 == 0 {
                on_progress(0, records.len() as u32);
            }
        }
    }

    normalize_array_dimensions(&mut records);
    Ok((records, unknown_count, declared))
}

fn publics_of<'s, S: pdb::Source<'s> + 's>(
    pdb: &mut PDB<'s, S>,
    on_progress: &mut dyn FnMut(u32, u32),
) -> Vec<PublicRow> {
    let mut publics: Vec<PublicRow> = Vec::new();
    if let Ok(symbol_table) = pdb.global_symbols() {
        if let Ok(address_map) = pdb.address_map() {
            let mut iter = symbol_table.iter();
            loop {
                let sym = match iter.next() {
                    Ok(Some(s)) => s,
                    Ok(None) => break,
                    Err(_) => continue,
                };
                if let Ok(SymbolData::Public(p)) = sym.parse() {
                    let (rva, section) = symbol_offset(&p, &address_map);
                    publics.push(PublicRow {
                        name: p.name.to_string().to_string(),
                        rva,
                        section,
                        is_function: p.function,
                    });
                    if publics.len() % 1024 == 0 {
                        on_progress(1, publics.len() as u32);
                    }
                }
            }
        }
    }
    publics
}

fn noop_progress(_: u32, _: u32) {}

/// Full decode: every TPI record (normalized) plus every public symbol.
pub fn decode<'s, S: pdb::Source<'s> + 's>(source: S) -> Result<Decoded, DecodeError> {
    decode_with(source, noop_progress)
}

/// [`decode`] with a progress callback: `(stage, count)` where stage 0 is
/// records and stage 1 is publics, called every 256 records / 1024 publics.
pub fn decode_with<'s, S: pdb::Source<'s> + 's>(
    source: S,
    mut on_progress: impl FnMut(u32, u32),
) -> Result<Decoded, DecodeError> {
    let (mut pdb, pdb_guid, pdb_age) = open(source)?;
    let (records, unknown_count, declared) = records_of(&mut pdb, &mut on_progress)?;
    let publics = publics_of(&mut pdb, &mut on_progress);
    Ok(Decoded {
        pdb_guid,
        pdb_age,
        declared,
        unknown_count,
        records,
        publics,
    })
}

/// Types only: the browser's first payload.
pub fn decode_types<'s, S: pdb::Source<'s> + 's>(source: S) -> Result<Decoded, DecodeError> {
    decode_types_with(source, noop_progress)
}

/// [`decode_types`] with the same progress contract as [`decode_with`].
pub fn decode_types_with<'s, S: pdb::Source<'s> + 's>(
    source: S,
    mut on_progress: impl FnMut(u32, u32),
) -> Result<Decoded, DecodeError> {
    let (mut pdb, pdb_guid, pdb_age) = open(source)?;
    let (records, unknown_count, declared) = records_of(&mut pdb, &mut on_progress)?;
    Ok(Decoded {
        pdb_guid,
        pdb_age,
        declared,
        unknown_count,
        records,
        publics: Vec::new(),
    })
}

/// Publics only: the browser's second payload.
pub fn decode_publics<'s, S: pdb::Source<'s> + 's>(source: S) -> Result<Decoded, DecodeError> {
    decode_publics_with(source, noop_progress)
}

/// [`decode_publics`] with the same progress contract as [`decode_with`].
pub fn decode_publics_with<'s, S: pdb::Source<'s> + 's>(
    source: S,
    mut on_progress: impl FnMut(u32, u32),
) -> Result<Decoded, DecodeError> {
    let (mut pdb, pdb_guid, pdb_age) = open(source)?;
    let publics = publics_of(&mut pdb, &mut on_progress);
    Ok(Decoded {
        pdb_guid,
        pdb_age,
        declared: 0,
        unknown_count: 0,
        records: Vec::new(),
        publics,
    })
}

/// Identity only; iterates nothing.
pub fn identify<'s, S: pdb::Source<'s> + 's>(source: S) -> Result<Identity, DecodeError> {
    let (mut pdb, guid, age) = open(source)?;
    let declared_types = pdb
        .type_information()
        .map_err(DecodeError::TypeInformation)?
        .len();
    let machine = pdb
        .debug_information()
        .and_then(|d| d.machine_type())
        .map(|m| m as u16)
        .unwrap_or(0);
    Ok(Identity {
        guid,
        age,
        machine,
        declared_types,
    })
}

pub fn variant_to_string(v: &pdb::Variant) -> String {
    match v {
        pdb::Variant::U8(x) => x.to_string(),
        pdb::Variant::U16(x) => x.to_string(),
        pdb::Variant::U32(x) => x.to_string(),
        pdb::Variant::U64(x) => x.to_string(),
        pdb::Variant::I8(x) => x.to_string(),
        pdb::Variant::I16(x) => x.to_string(),
        pdb::Variant::I32(x) => x.to_string(),
        pdb::Variant::I64(x) => x.to_string(),
    }
}

/// CodeView primitive indexes: bits 0-7 kind, bits 8-11 indirection.
/// Mirrors shared/src/primitives.ts (x64: any indirection is 8 bytes).
pub fn primitive_index_size(ti: u32) -> u32 {
    if ti & 0xf00 != 0 {
        return 8;
    }
    match ti & 0xff {
        0x03 => 0,
        0x08 => 4,
        0x10 | 0x20 | 0x70 | 0x68 | 0x69 | 0x30 => 1,
        0x71 | 0x7a | 0x11 | 0x21 | 0x72 | 0x73 | 0x46 | 0x31 => 2,
        0x12 | 0x22 | 0x74 | 0x75 | 0x7b | 0x40 | 0x45 | 0x32 => 4,
        0x13 | 0x23 | 0x76 | 0x77 | 0x41 | 0x50 | 0x33 => 8,
        0x14 | 0x24 | 0x78 | 0x79 | 0x43 | 0x51 | 0x53 => 16,
        0x42 => 10,
        0x44 => 6,
        0x52 => 20,
        _ => 0,
    }
}

/// The pdb crate reports LF_ARRAY dimensions as cumulative BYTE sizes
/// (`float[4][4]` -> [16, 64]). Convert them to element counts so every
/// consumer (renderer, site, API) reads plain `[4][4]`.
pub fn normalize_array_dimensions(records: &mut [Record]) {
    // element types are frequently FORWARD declarations (sizeof 0); resolve
    // those through the definition with the same name
    let by_name: std::collections::HashMap<String, u32> = records
        .iter()
        .filter(|r| !r.forward_decl.unwrap_or(false) && r.sizeof.unwrap_or(0) > 0)
        .filter_map(|r| r.name.clone().map(|n| (n, r.sizeof.unwrap_or(0) as u32)))
        .collect();

    let sizes: std::collections::HashMap<u32, u32> = records
        .iter()
        .map(|r| {
            let direct = record_size(records, r);
            if direct > 0 {
                (r.type_index, direct)
            } else {
                let via_name = r
                    .name
                    .as_ref()
                    .and_then(|n| by_name.get(n).copied())
                    .unwrap_or(0);
                (r.type_index, via_name)
            }
        })
        .collect();

    for r in records.iter_mut() {
        if r.kind != "array" {
            continue;
        }
        let el = r.underlying_type.unwrap_or(0);
        let el_size = if el > 0 && el < 0x1000 {
            primitive_index_size(el)
        } else {
            *sizes.get(&el).unwrap_or(&0)
        };
        if el_size == 0 {
            continue;
        }
        let bytes: Vec<u64> = r.data.iter().filter_map(|d| d.as_u64()).collect();
        if bytes.is_empty() {
            continue;
        }
        let mut counts: Vec<u64> = Vec::with_capacity(bytes.len());
        let mut prev = el_size as u64;
        for b in bytes.iter() {
            counts.push(b / prev);
            prev = *b;
        }
        r.data = counts.into_iter().map(|c| json!(c)).collect();
    }
}

pub fn record_size(records: &[Record], r: &Record) -> u32 {
    match r.kind.as_str() {
        "pointer" => 8,
        "array" => r
            .underlying_type
            .and_then(|el| records.iter().find(|x| x.type_index == el))
            .map(|el| record_size(records, el))
            .unwrap_or(0),
        "base" => r.sizeof.unwrap_or(0) as u32,
        "modifier" => r
            .underlying_type
            .and_then(|u| records.iter().find(|x| x.type_index == u))
            .map(|u| record_size(records, u))
            .unwrap_or(0),
        _ => r.sizeof.unwrap_or(0) as u32,
    }
}

pub fn symbol_offset(p: &pdb::PublicSymbol, address_map: &AddressMap) -> (u32, u16) {
    if let Some(rva) = p.offset.to_rva(address_map) {
        return (rva.0, p.offset.section);
    }
    (p.offset.offset, p.offset.section)
}

pub fn push_record(records: &mut Vec<Record>, ti: u32, td: TypeData) {
    match td {
        TypeData::Class(c) => records.push(Record {
            type_index: ti,
            kind: "struct".into(),
            name: Some(c.name.to_string().to_string()),
            forward_decl: Some(c.properties.forward_reference()),
            sizeof: Some(c.size),
            underlying_type: None,
            fields: c.fields.map(|f| f.0),
            is_const: None,
            is_volatile: None,
            data: vec![],
        }),
        TypeData::Union(u) => records.push(Record {
            type_index: ti,
            kind: "union".into(),
            name: Some(u.name.to_string().to_string()),
            forward_decl: Some(u.properties.forward_reference()),
            sizeof: Some(u.size),
            underlying_type: None,
            fields: Some(u.fields.0),
            is_const: None,
            is_volatile: None,
            data: vec![],
        }),
        TypeData::Enumeration(e) => records.push(Record {
            type_index: ti,
            kind: "enum".into(),
            name: Some(e.name.to_string().to_string()),
            forward_decl: Some(e.properties.forward_reference()),
            sizeof: None,
            underlying_type: Some(e.underlying_type.0),
            fields: Some(e.fields.0),
            is_const: None,
            is_volatile: None,
            data: vec![],
        }),
        TypeData::FieldList(fl) => {
            // The crate nests a FieldList's members inside the item and
            // stitches continuation chains internally (fl.continuation is
            // the link; fl.fields is already complete). Standalone Bitfield
            // and Member records are TYPES, not continuations.
            let mut data: Vec<serde_json::Value> = Vec::new();
            for f in fl.fields {
                match f {
                    TypeData::Member(m) => data.push(json!({
                        "name": m.name.to_string().to_string(),
                        "typeIndex": m.field_type.0,
                        "offset": m.offset,
                        "ordinal": data.len(),
                    })),
                    TypeData::Enumerate(e) => data.push(json!({
                        "name": e.name.to_string().to_string(),
                        "value": variant_to_string(&e.value),
                        "ordinal": data.len(),
                    })),
                    TypeData::Bitfield(b) => data.push(json!({
                        "kind": "bitfield",
                        "typeIndex": b.underlying_type.0,
                        "length": b.length,
                        "position": b.position,
                    })),
                    TypeData::Nested(n) => data.push(json!({
                        "kind": "nested",
                        "name": n.name.to_string().to_string(),
                        "typeIndex": n.nested_type.0,
                        "ordinal": data.len(),
                    })),
                    other => data.push(json!({
                        "kind": "unhandled-member",
                        "variant": discriminant_name(&other),
                    })),
                }
            }
            records.push(Record {
                type_index: ti,
                kind: "fieldlist".into(),
                name: None,
                forward_decl: None,
                sizeof: None,
                underlying_type: None,
                fields: None,
                data,
                is_const: None,
                is_volatile: None,
            });
        }
        TypeData::Bitfield(b) => records.push(Record {
            type_index: ti,
            kind: "bitfield".into(),
            name: None,
            forward_decl: None,
            sizeof: None,
            underlying_type: Some(b.underlying_type.0),
            fields: None,
            is_const: None,
            is_volatile: None,
            data: vec![json!(b.length), json!(b.position)],
        }),
        TypeData::ArgumentList(a) => records.push(Record {
            type_index: ti,
            kind: "arglist".into(),
            name: None,
            forward_decl: None,
            sizeof: None,
            underlying_type: None,
            fields: None,
            is_const: None,
            is_volatile: None,
            data: a.arguments.iter().map(|arg| json!(arg.0)).collect(),
        }),
        TypeData::Member(m) => records.push(Record {
            type_index: ti,
            kind: "member".into(),
            name: Some(m.name.to_string().to_string()),
            forward_decl: None,
            sizeof: None,
            underlying_type: Some(m.field_type.0),
            fields: None,
            is_const: None,
            is_volatile: None,
            data: vec![json!(m.offset)],
        }),
        TypeData::Enumerate(e) => records.push(Record {
            type_index: ti,
            kind: "enumerate".into(),
            name: Some(e.name.to_string().to_string()),
            forward_decl: None,
            sizeof: None,
            underlying_type: None,
            fields: None,
            is_const: None,
            is_volatile: None,
            data: vec![json!(variant_to_string(&e.value))],
        }),
        TypeData::Pointer(p) => records.push(Record {
            type_index: ti,
            kind: "pointer".into(),
            name: None,
            forward_decl: None,
            sizeof: None,
            underlying_type: Some(p.underlying_type.0),
            fields: None,
            is_const: None,
            is_volatile: None,
            data: vec![],
        }),
        TypeData::Array(a) => records.push(Record {
            type_index: ti,
            kind: "array".into(),
            name: None,
            forward_decl: None,
            sizeof: None,
            underlying_type: Some(a.element_type.0),
            fields: None,
            is_const: None,
            is_volatile: None,
            data: a.dimensions.iter().map(|d| json!(d)).collect(),
        }),
        TypeData::Modifier(m) => records.push(Record {
            type_index: ti,
            kind: "modifier".into(),
            name: None,
            forward_decl: None,
            sizeof: None,
            underlying_type: Some(m.underlying_type.0),
            fields: None,
            data: vec![],
            is_const: Some(m.constant),
            is_volatile: Some(m.volatile),
        }),
        TypeData::Procedure(p) => records.push(Record {
            type_index: ti,
            kind: "procedure".into(),
            name: None,
            forward_decl: None,
            sizeof: None,
            underlying_type: p.return_type.map(|r| r.0),
            fields: None,
            is_const: None,
            is_volatile: None,
            data: vec![json!(p.argument_list.0), json!(p.parameter_count)],
        }),
        TypeData::Primitive(p) => records.push(Record {
            type_index: ti,
            kind: "base".into(),
            name: Some(format!("{:?}", p.kind).to_lowercase()),
            forward_decl: None,
            sizeof: Some(primitive_size(&p.kind)),
            underlying_type: None,
            fields: None,
            is_const: None,
            is_volatile: None,
            data: vec![],
        }),
        other => records.push(Record {
            type_index: ti,
            // parsed but unmodeled: the discriminant is the honest kind.
            // "unknown" is reserved for parse failures, which the
            // invariants treat as a standing alarm — conflating the two
            // would mute it (win32k PDBs carry C++ machinery the kernel
            // never emits: member functions, method lists)
            kind: discriminant_name(&other).into(),
            name: None,
            forward_decl: None,
            sizeof: None,
            underlying_type: None,
            fields: None,
            is_const: None,
            is_volatile: None,
            data: vec![],
        }),
    }
}

pub fn discriminant_name(td: &TypeData) -> &'static str {
    match td {
        TypeData::MemberFunction(_) => "member_function",
        TypeData::OverloadedMethod(_) => "overloaded_method",
        TypeData::Method(_) => "method",
        TypeData::StaticMember(_) => "static_member",
        TypeData::Nested(_) => "nested",
        TypeData::BaseClass(_) => "base_class",
        TypeData::VirtualBaseClass(_) => "virtual_base_class",
        TypeData::VirtualFunctionTablePointer(_) => "vftable_ptr",
        TypeData::MethodList(_) => "methodlist",
        _ => "unhandled",
    }
}

pub fn primitive_size(kind: &pdb::PrimitiveKind) -> u64 {
    use pdb::PrimitiveKind::*;
    match kind {
        Char | UChar | RChar | Bool8 | I8 | U8 => 1,
        RChar16 | Bool16 | WChar | Short | UShort | I16 | U16 => 2,
        RChar32 | Bool32 | Long | ULong | I32 | U32 | F32 | F32PP | HRESULT => 4,
        Quad | UQuad | Bool64 | I64 | U64 | F64 => 8,
        I128 | U128 | F128 | Complex128 | Octa | UOcta => 16,
        _ => 0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pdb::TypeIndex;

    #[test]
    fn variant_to_string_mapping() {
        assert_eq!(variant_to_string(&pdb::Variant::U32(7)), "7");
        assert_eq!(variant_to_string(&pdb::Variant::I8(-1)), "-1");
    }

    #[test]
    fn fieldlist_and_continuation_survive() {
        // a FieldList record is emitted (the head vergilize joins members by)
        let mut records: Vec<Record> = Vec::new();
        push_record(
            &mut records,
            100,
            TypeData::FieldList(pdb::FieldList {
                fields: vec![],
                continuation: Some(TypeIndex(120)),
            }),
        );
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].kind, "fieldlist");
    }

    // Class/Union/Member shapes carry privately-constructed properties
    // (TypeProperties/FieldAttributes), so their record shapes are verified
    // by the real-PDB integration gate (G2) rather than unit tests here.

    #[test]
    fn primitive_record_shape() {
        let mut records: Vec<Record> = Vec::new();
        push_record(
            &mut records,
            74,
            TypeData::Primitive(pdb::PrimitiveType {
                kind: pdb::PrimitiveKind::ULong,
                indirection: None,
            }),
        );
        let r = &records[0];
        assert_eq!(r.kind, "base");
        assert_eq!(r.name.as_deref(), Some("ulong"));
        assert_eq!(r.sizeof, Some(4));
    }

    #[test]
    fn array_record_carries_dimensions() {
        let mut records: Vec<Record> = Vec::new();
        push_record(
            &mut records,
            80,
            TypeData::Array(pdb::ArrayType {
                element_type: TypeIndex(74),
                indexing_type: TypeIndex(60),
                stride: None,
                dimensions: vec![128],
            }),
        );
        assert_eq!(records[0].kind, "array");
        assert_eq!(records[0].underlying_type, Some(74));
        assert_eq!(records[0].data[0], json!(128));
    }

    #[test]
    fn arglist_and_unhandled_never_drop() {
        let mut records: Vec<Record> = Vec::new();
        // ArgumentList is a first-class record now (procedures reference them)
        push_record(
            &mut records,
            200,
            TypeData::ArgumentList(pdb::ArgumentList {
                arguments: vec![TypeIndex(74)],
            }),
        );
        assert_eq!(records[0].kind, "arglist");
        assert_eq!(records[0].data[0], json!(74));

        // Bitfield is a standalone TYPE record (members reference them)
        push_record(
            &mut records,
            201,
            TypeData::Bitfield(pdb::BitfieldType {
                underlying_type: TypeIndex(34),
                length: 1,
                position: 0,
            }),
        );
        assert_eq!(records[1].kind, "bitfield");
        assert_eq!(records[1].underlying_type, Some(34));

        // genuinely unhandled variants become records carrying their
        // discriminant as the kind — never dropped, and never mislabeled
        // "unknown" (that word is reserved for parse failures)
        push_record(
            &mut records,
            202,
            TypeData::MethodList(pdb::MethodList { methods: vec![] }),
        );
        assert_eq!(records[2].kind, "methodlist");
    }
}
