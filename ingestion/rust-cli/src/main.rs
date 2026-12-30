use std::io::{self, BufWriter, Write};
use std::process::ExitCode;

use dante_pdb::{decode, envelope};

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().collect();
    if args.len() != 2 {
        eprintln!("usage: dante-pdb <file.pdb>");
        return ExitCode::from(2);
    }
    let path = &args[1];
    let file = match std::fs::File::open(path) {
        Ok(f) => f,
        Err(e) => {
            eprintln!("dante-pdb: cannot open {path}: {e}");
            return ExitCode::from(2);
        }
    };
    let mut file = io::BufReader::new(file);

    let decoded = match decode(&mut file) {
        Ok(d) => d,
        Err(e) => {
            eprintln!("dante-pdb: {e}");
            return ExitCode::FAILURE;
        }
    };

    let stdout = io::stdout();
    let mut out = BufWriter::new(stdout.lock());
    let env = envelope(&decoded);
    if serde_json::to_writer_pretty(&mut out, &env).is_err() {
        return ExitCode::FAILURE;
    }
    let _ = out.flush();

    eprintln!(
        "dante-pdb: {} records (declared {}), {} unknown, {} publics",
        decoded.records.len(),
        decoded.declared,
        decoded.unknown_count,
        decoded.publics.len(),
    );
    ExitCode::SUCCESS
}
