use std::fs;
use std::path::{Path, PathBuf};
use std::process;
use std::time::Instant;

use nesting_core::collision::G_SAFE;
use nesting_core::plan::solve_request;
use nesting_core::ml_solver::MlModelWeights;
use nesting_core::model::{load_instance_with_default_sheet, to_json_text};
use nesting_core::solver::{solve_with_options_from, SolveConfig};
use nesting_core::sparrow_block::SparrowMode;
use nesting_core::verify::{verify_json, CONTEST_EPS};

struct BatchRow {
    file: String,
    n: usize,
    ub: usize,
    wa: i64,
    u: f64,
    time_s: f64,
    valid: bool,
    bad_sets: String,
    strategy: String,
}

fn solve_one(
    src: &Path,
    dst: &Path,
    cfg: &SolveConfig,
    ml_weights: Option<&MlModelWeights>,
    default_sheet: (f64, f64),
) -> BatchRow {
    let t0 = Instant::now();
    let fname = src
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("unknown")
        .to_string();

    let src_str = src.to_string_lossy();
    let phase_log = std::env::var_os("NESTING_LOG").is_some_and(|v| v == "1");
    match load_instance_with_default_sheet(&src_str, Some(default_sheet)) {
        Ok(inst) => {
            let read_s = t0.elapsed().as_secs_f64();
            let res = match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                solve_with_options_from(&inst, cfg, ml_weights, t0)
            })) {
                Ok(r) => r,
                Err(_) => {
                    eprintln!("warning: solve panicked on {}; writing an empty output", fname);
                    if let Some(parent) = dst.parent() {
                        let _ = fs::create_dir_all(parent);
                    }
                    let _ = fs::write(dst, "{\"placements\": []}\n");
                    return BatchRow {
                        file: fname,
                        n: 0,
                        ub: inst.ub,
                        wa: (inst.sheet.l * inst.sheet.w).round() as i64,
                        u: 0.0,
                        time_s: t0.elapsed().as_secs_f64(),
                        valid: false,
                        bad_sets: String::new(),
                        strategy: "panic".to_string(),
                    };
                }
            };
            if res.report.n == 0 && inst.ub > 0 {
                eprintln!(
                    "WARNING: {} produced n=0 with ub={} (strategy={})",
                    fname, inst.ub, res.winning_strategy
                );
            }
            let write_start = Instant::now();
            let json_out = to_json_text(&inst, &res.placements);
            if let Some(parent) = dst.parent() {
                let _ = fs::create_dir_all(parent);
            }
            if let Err(e) = fs::write(dst, json_out) {
                eprintln!("warning: failed writing {}: {e}", dst.display());
            }
            if phase_log {
                let line = serde_json::json!({
                    "file": fname,
                    "read_s": read_s,
                    "solver_s": res.elapsed_s,
                    "serialize_write_s": write_start.elapsed().as_secs_f64(),
                    "n": res.report.n,
                });
                eprintln!("NCLI {line}");
            }
            let valid = res.report.valid && res.report.bad_sets.is_empty();
            let bad_sets = res
                .report
                .bad_sets
                .iter()
                .map(|s| s.to_string())
                .collect::<Vec<_>>()
                .join(" ");
            let wa = (inst.sheet.l * inst.sheet.w - (res.report.n as f64) * inst.set_area).round()
                as i64;
            BatchRow {
                file: fname,
                n: res.report.n,
                ub: inst.ub,
                wa,
                u: res.report.utilization,
                time_s: t0.elapsed().as_secs_f64(),
                valid,
                bad_sets,
                strategy: res.winning_strategy,
            }
        }
        Err(e) => {
            eprintln!("warning: failed loading {}: {e}", src.display());
            if let Some(parent) = dst.parent() {
                let _ = fs::create_dir_all(parent);
            }
            let _ = fs::write(dst, "{\"placements\": []}\n");
            BatchRow {
                file: fname,
                n: 0,
                ub: 0,
                wa: 0,
                u: 0.0,
                time_s: t0.elapsed().as_secs_f64(),
                valid: false,
                bad_sets: String::new(),
                strategy: "error".to_string(),
            }
        }
    }
}

fn run_verify(args: &[String], default_sheet: (f64, f64)) -> i32 {
    let mut gap_override: Option<(f64, f64)> = None;
    let mut paths = Vec::new();
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--strict" => gap_override = Some((G_SAFE, 0.0)),
            "--strict-105" => gap_override = Some((1.05, 0.0)),
            "--min-gap" => {
                i += 1;
                let mm = args
                    .get(i)
                    .and_then(|s| s.parse::<f64>().ok())
                    .filter(|v| v.is_finite() && *v >= 0.0);
                match mm {
                    Some(v) => gap_override = Some((v, 0.0)),
                    None => {
                        eprintln!("--min-gap requires a non-negative number in mm");
                        return 2;
                    }
                }
            }
            other => paths.push(other),
        }
        i += 1;
    }
    if paths.len() != 2 {
        eprintln!("Usage: nesting-cli verify <in.json> <out.json> [--strict|--strict-105|--min-gap MM]");
        return 2;
    }
    let inst = match load_instance_with_default_sheet(paths[0], Some(default_sheet)) {
        Ok(i) => i,
        Err(e) => {
            eprintln!("error loading input: {e}");
            return 2;
        }
    };
    let out_str = match fs::read_to_string(paths[1]) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("error reading output: {e}");
            return 2;
        }
    };
    let (min_gap, tol) = gap_override.unwrap_or((1.0, CONTEST_EPS));
    let rep = verify_json(&inst, &out_str, min_gap, tol);
    println!("{}", serde_json::to_string(&rep).unwrap());
    if rep.valid && rep.bad_sets.is_empty() {
        0
    } else {
        1
    }
}

fn run_plan(args: &[String]) -> i32 {
    let [input, output] = args else {
        eprintln!("Usage: nesting-cli plan <request.json> <result.json>");
        return 2;
    };
    let solved = fs::read_to_string(input)
        .map_err(|e| format!("{input}: {e}"))
        .and_then(|text| solve_request(&text));
    let result = match solved {
        Ok(result) => result,
        Err(message) => {
            eprintln!("{message}");
            return 1;
        }
    };
    if let Err(e) = fs::write(output, result.to_string()) {
        eprintln!("{output}: {e}");
        return 1;
    }
    0
}

fn parse_threads(s: &str) -> Result<Option<usize>, String> {
    if s == "auto" {
        Ok(None)
    } else {
        let n: usize = s
            .parse()
            .map_err(|_| format!("invalid --threads value: {s}"))?;
        if n < 1 {
            return Err("--threads must be >= 1".to_string());
        }
        Ok(Some(n))
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.is_empty() || args.iter().any(|a| a == "-h" || a == "--help") {
        eprintln!(
            "Usage:\n  nesting-cli <in.json> <out.json> [--time-limit 98] [--stall 25] [--threads 1|auto|N] [--seed 0] [--default-sheet L W] [--sparrow-bin PATH] [--sparrow-mode auto|always|off]\n  nesting-cli --batch <dir_in> <dir_out> [--jobs 4] [--threads 1|auto|N] [--time-limit 98] [--stall 25] [--csv out.csv] [--limit N] [--default-sheet L W] [--sparrow-bin PATH] [--sparrow-mode auto|always|off]\n  nesting-cli verify <in.json> <out.json> [--strict|--strict-105|--min-gap MM]\n  nesting-cli plan <request.json> <result.json>\n\n--stall S stops a file early once nothing improved for S seconds and the best seed for the next set is more than 2.5% longer than the sheet."
        );
        process::exit(if args.is_empty() { 2 } else { 0 });
    }

    let mut default_sheet: (f64, f64) = (6000.0, 1500.0);
    if args[0] == "plan" {
        process::exit(run_plan(&args[1..]));
    }
    if args[0] == "verify" {
        process::exit(run_verify(&args[1..], default_sheet));
    }

    let mut batch_dirs: Option<(PathBuf, PathBuf)> = None;
    let mut jobs: usize = 4;
    let mut csv_path: Option<PathBuf> = None;
    let mut limit: Option<usize> = None;
    let mut use_ml = false;
    let mut weights_path: Option<PathBuf> = None;
    let mut cfg = SolveConfig::default();
    let mut positional: Vec<String> = Vec::new();

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--batch" => {
                if i + 2 >= args.len() {
                    eprintln!("--batch requires DIR_IN DIR_OUT");
                    process::exit(2);
                }
                batch_dirs = Some((PathBuf::from(&args[i + 1]), PathBuf::from(&args[i + 2])));
                i += 3;
            }
            "--jobs" => {
                i += 1;
                jobs = args.get(i).and_then(|s| s.parse().ok()).unwrap_or(4).max(1);
                i += 1;
            }
            "--threads" => {
                i += 1;
                let s = args.get(i).map(|x| x.as_str()).unwrap_or("1");
                cfg.threads = match parse_threads(s) {
                    Ok(v) => v,
                    Err(e) => {
                        eprintln!("{e}");
                        process::exit(2);
                    }
                };
                i += 1;
            }
            "--time-limit" => {
                i += 1;
                cfg.time_limit_s = args
                    .get(i)
                    .and_then(|s| s.parse().ok())
                    .unwrap_or(98.0);
                i += 1;
            }
            "--stall" => {
                i += 1;
                cfg.stall_s = args.get(i).and_then(|s| s.parse().ok());
                i += 1;
            }
            "--seed" => {
                i += 1;
                cfg.seed = args.get(i).and_then(|s| s.parse().ok()).unwrap_or(0);
                i += 1;
            }
            "--default-sheet" => {
                if i + 2 >= args.len() {
                    eprintln!("--default-sheet requires L W");
                    process::exit(2);
                }
                let l = args[i + 1].parse::<f64>().ok().filter(|v| v.is_finite() && *v > 0.0);
                let w = args[i + 2].parse::<f64>().ok().filter(|v| v.is_finite() && *v > 0.0);
                match (l, w) {
                    (Some(lv), Some(wv)) => default_sheet = (lv, wv),
                    _ => {
                        eprintln!("invalid --default-sheet values");
                        process::exit(2);
                    }
                }
                i += 3;
            }
            "--csv" => {
                i += 1;
                csv_path = args.get(i).map(PathBuf::from);
                i += 1;
            }
            "--sparrow-bin" => {
                i += 1;
                match args.get(i) {
                    Some(p) => cfg.sparrow_bin = Some(PathBuf::from(p)),
                    None => {
                        eprintln!("--sparrow-bin requires PATH");
                        process::exit(2);
                    }
                }
                i += 1;
            }
            "--sparrow-mode" => {
                i += 1;
                let s = args.get(i).map(|x| x.as_str()).unwrap_or("");
                cfg.sparrow_mode = match SparrowMode::parse(s) {
                    Ok(m) => m,
                    Err(e) => {
                        eprintln!("{e}");
                        process::exit(2);
                    }
                };
                i += 1;
            }
            "--limit" => {
                i += 1;
                limit = args.get(i).and_then(|s| s.parse().ok());
                i += 1;
            }
            "--ml" => {
                use_ml = true;
                i += 1;
            }
            "--weights" => {
                i += 1;
                use_ml = true;
                weights_path = args.get(i).map(PathBuf::from);
                i += 1;
            }
            other => {
                positional.push(other.to_string());
                i += 1;
            }
        }
    }

    let ml_weights: Option<MlModelWeights> = if use_ml {
        let res = match &weights_path {
            Some(p) => MlModelWeights::from_file(p),
            None => MlModelWeights::embedded(),
        };
        Some(res.unwrap_or_else(|e| {
            eprintln!("failed loading ML weights: {e}");
            process::exit(2);
        }))
    } else {
        None
    };

    if let Some((dir_in, dir_out)) = batch_dirs {
        if let Err(e) = fs::create_dir_all(&dir_out) {
            eprintln!("failed creating {}: {e}", dir_out.display());
            process::exit(1);
        }
        let mut names: Vec<String> = fs::read_dir(&dir_in)
            .unwrap_or_else(|e| {
                eprintln!("failed reading {}: {e}", dir_in.display());
                process::exit(1);
            })
            .filter_map(|ent| {
                let ent = ent.ok()?;
                let name = ent.file_name().to_str()?.to_string();
                if name.ends_with(".json") {
                    Some(name)
                } else {
                    None
                }
            })
            .collect();
        names.sort();
        if let Some(lim) = limit {
            names.truncate(lim);
        }

        // Default to 1 internal thread per batch item when jobs > 1 unless user passed --threads
        if cfg.threads.is_none() && jobs > 1 {
            cfg.threads = Some(1);
        }

        let rows: Vec<BatchRow> = if jobs <= 1 || names.len() <= 1 {
            names
                .iter()
                .map(|name| {
                    solve_one(
                        &dir_in.join(name),
                        &dir_out.join(name),
                        &cfg,
                        ml_weights.as_ref(),
                        default_sheet,
                    )
                })
                .collect()
        } else {
            use std::sync::atomic::{AtomicUsize, Ordering};
            use std::sync::Mutex;

            let next_idx = AtomicUsize::new(0);
            let slots: Mutex<Vec<Option<BatchRow>>> =
                Mutex::new((0..names.len()).map(|_| None).collect());
            let n_workers = jobs.min(names.len());
            let ml_ref = ml_weights.as_ref();
            std::thread::scope(|s| {
                for _ in 0..n_workers {
                    s.spawn(|| loop {
                        let idx = next_idx.fetch_add(1, Ordering::Relaxed);
                        if idx >= names.len() {
                            break;
                        }
                        let name = &names[idx];
                        let row = solve_one(
                            &dir_in.join(name),
                            &dir_out.join(name),
                            &cfg,
                            ml_ref,
                            default_sheet,
                        );
                        slots.lock().unwrap()[idx] = Some(row);
                    });
                }
            });
            slots
                .into_inner()
                .unwrap()
                .into_iter()
                .map(|opt| opt.expect("batch worker missing slot"))
                .collect()
        };

        if let Some(csv_p) = &csv_path {
            if let Some(parent) = csv_p.parent() {
                let _ = fs::create_dir_all(parent);
            }
            let mut csv_buf = String::from("file,n,ub,WA,U,time_s,valid,bad_sets,strategy\n");
            for r in &rows {
                csv_buf.push_str(&format!(
                    "{},{},{},{},{:.4},{:.1},{},{},{}\n",
                    r.file,
                    r.n,
                    r.ub,
                    r.wa,
                    r.u,
                    r.time_s,
                    if r.valid { "True" } else { "False" },
                    r.bad_sets,
                    r.strategy
                ));
            }
            fs::write(csv_p, csv_buf).expect("failed writing CSV");
        }

        let total = rows.len().max(1) as f64;
        let valid_cnt = rows.iter().filter(|r| r.valid).count();
        let feas_cnt = rows.iter().filter(|r| r.ub > 0).count();
        let zero_cnt = rows.iter().filter(|r| r.ub > 0 && r.n == 0).count();
        let mean_n = rows.iter().map(|r| r.n as f64).sum::<f64>() / total;
        let mean_u = rows.iter().map(|r| r.u).sum::<f64>() / total;
        let max_t = rows.iter().map(|r| r.time_s).fold(0.0_f64, f64::max);
        println!(
            "valid {}/{}  zero_n {}/{}  mean n {:.2}  mean U {:.4}  max time {:.1}s",
            valid_cnt,
            rows.len(),
            zero_cnt,
            feas_cnt,
            mean_n,
            mean_u,
            max_t
        );
    } else {
        if positional.len() != 2 {
            eprintln!("Usage: nesting-cli <in.json> <out.json> [options]");
            process::exit(2);
        }
        let r = solve_one(
            Path::new(&positional[0]),
            Path::new(&positional[1]),
            &cfg,
            ml_weights.as_ref(),
            default_sheet,
        );
        println!(
            "{} {}/{} {} {:.4} {:.1} {} [{}] {}",
            r.file, r.n, r.ub, r.wa, r.u, r.time_s, r.valid, r.bad_sets, r.strategy
        );
    }
}
