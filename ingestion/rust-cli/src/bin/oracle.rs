use std::collections::HashMap;

use fallible_iterator::FallibleIterator;
use pdb::{FallibleIterator as _, PDB, TypeData, TypeIndex};

/// G3 oracle: dumps the crate's OWN view of the named structs — name, size,
/// every member's name/offset/field-type-index — straight from the pdb
/// crate, independent of dante-pdb's JSON mapping. Output is consumed by
/// the G3 gate to differentially verify vergilize+flatten.
///
/// usage: dante-oracle <file.pdb> <TypeName> [<TypeName>...]

fn main() -> std::process::ExitCode {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 3 {
        eprintln!("usage: dante-oracle <file.pdb> <TypeName>...");
        return std::process::ExitCode::from(2);
    }
    let path = &args[1];
    let wanted: Vec<String> = args[2..].to_vec();

    let file = match std::fs::File::open(path) {
        Ok(f) => f,
        Err(e) => {
            eprintln!("oracle: cannot open {path}: {e}");
            return std::process::ExitCode::from(2);
        }
    };
    let mut file = std::io::BufReader::new(file);
    let mut pdb = match PDB::open(&mut file) {
        Ok(p) => p,
        Err(e) => {
            eprintln!("oracle: open failed: {e:?}");
            return std::process::ExitCode::FAILURE;
        }
    };

    let type_info = match pdb.type_information() {
        Ok(t) => t,
        Err(e) => {
            eprintln!("oracle: type_information failed: {e:?}");
            return std::process::ExitCode::FAILURE;
        }
    };

    // iterate with finder updates so find() works
    let mut finder = type_info.finder();
    let mut iter = type_info.iter();
    // name -> definition type index (last def wins)
    let mut defs: HashMap<String, TypeIndex> = HashMap::new();
    let mut sizes: HashMap<TypeIndex, u64> = HashMap::new();

    loop {
        finder.update(&iter);
        match iter.next() {
            Ok(Some(item)) => {
                let ti = item.index();
                if let Ok(td) = item.parse() {
                    let (name, size, fwd) = match &td {
                        TypeData::Class(c) => (
                            Some(c.name.to_string().to_string()),
                            Some(c.size),
                            c.properties.forward_reference(),
                        ),
                        TypeData::Union(u) => (
                            Some(u.name.to_string().to_string()),
                            Some(u.size),
                            u.properties.forward_reference(),
                        ),
                        _ => (None, None, false),
                    };
                    if let Some(sz) = size {
                        sizes.insert(ti, sz);
                    }
                    if let (Some(n), false) = (name, fwd) {
                        defs.insert(n, ti);
                    }
                    // bitfield sizes: from underlying
                    if let TypeData::Bitfield(b) = &td {
                        if let Some(under) = sizes.get(&b.underlying_type) {
                            sizes.insert(ti, *under);
                        }
                    }
                }
            }
            Ok(None) => break,
            Err(_) => continue,
        }
    }

    let mut out = String::from("[");
    let mut first = true;
    for want in &wanted {
        let ti = match defs.get(want) {
            Some(t) => *t,
            None => {
                eprintln!("oracle: {want} not found");
                continue;
            }
        };
        // parse the definition and its fieldlist
        let item = match finder.find(ti) {
            Ok(i) => i,
            Err(e) => {
                eprintln!("oracle: find {want} failed: {e:?}");
                continue;
            }
        };
        let (kind, size, fields_ti) = match item.parse() {
            Ok(TypeData::Class(c)) => ("struct", c.size, c.fields),
            Ok(TypeData::Union(u)) => ("union", u.size, Some(u.fields)),
            Ok(_) => {
                eprintln!("oracle: {want} is not an aggregate");
                continue;
            }
            Err(e) => {
                eprintln!("oracle: parse {want} failed: {e:?}");
                continue;
            }
        };
        let mut members: Vec<String> = Vec::new();
        if let Some(fields_ti) = fields_ti {
            if let Ok(fields_item) = finder.find(fields_ti) {
                if let Ok(TypeData::FieldList(fl)) = fields_item.parse() {
                    for f in fl.fields {
                        if let TypeData::Member(m) = f {
                            let msize = sizes.get(&m.field_type).copied().unwrap_or(0);
                            members.push(format!(
                                "{{\"name\":\"{}\",\"offset\":{},\"typeIndex\":{},\"sizeof\":{}}}",
                                m.name.to_string().escape_default(),
                                m.offset,
                                m.field_type.0,
                                msize
                            ));
                        }
                    }
                }
            }
        }
        if !first {
            out.push(',');
        }
        first = false;
        out.push_str(&format!(
            "{{\"name\":\"{}\",\"kind\":\"{}\",\"sizeof\":{},\"members\":[{}]}}",
            want.escape_default(),
            kind,
            size,
            members.join(",")
        ));
    }
    out.push(']');
    println!("{out}");
    std::process::ExitCode::SUCCESS
}
