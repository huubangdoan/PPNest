mod model;
mod pack;
mod plan;
mod run;

use std::time::{Duration, Instant};

use anyhow::{Context, Result, bail};
use model::{Mode, Order};

const USAGE: &str = "cutplan plan IN.json OUT.json [--report R.json] [--time S] [--threads N] [--mode one|set|free] [--max-plies N] [--max-sets N] [--table MM] [--seed N]
cutplan marker IN.json OUT.json --ratio 2,2,1,1 [--time S] [--threads N] [--mode ...]";

fn main() -> Result<()> {
    let t0 = Instant::now();
    let args: Vec<String> = std::env::args().skip(1).collect();
    let opt = |n: &str| args.iter().position(|a| a == n).and_then(|i| args.get(i + 1)).cloned();
    let num = |n: &str, d: f64| opt(n).map_or(Ok(d), |v| v.parse::<f64>().with_context(|| format!("{n} phải là số")));
    let int = |n: &str| -> Result<Option<usize>> { let v = opt(n).map(|v| v.parse::<usize>().with_context(|| format!("{n} phải là số nguyên dương"))).transpose()?; if v == Some(0) { bail!("{n} phải lớn hơn 0") } Ok(v) };
    if args.len() < 3 { bail!(USAGE); }
    let order = Order::load(&args[1])?;
    let mode = match opt("--mode").as_deref() { Some("one") => Mode::One, Some("set") => Mode::Set, None | Some("free") => Mode::Free, Some(m) => bail!("chế độ lạ: {m}") };
    let threads = int("--threads")?.unwrap_or_else(|| std::thread::available_parallelism().map_or(4, |n| n.get()));
    let (time, seed, workers) = (num("--time", 120.0)?, num("--seed", 1.0)? as u64, int("--workers")?.unwrap_or(4));
    let (out, report) = match args[0].as_str() {
        "plan" => run::solve(&order, &run::Opts { mode, time, threads, seed, workers, max_plies: int("--max-plies")?, max_sets: int("--max-sets")?,
            table: opt("--table").map(|v| v.parse()).transpose()?, pieces: int("--pieces")?.unwrap_or(130), screen: num("--screen", 0.2)? }, t0)?,
        "marker" => {
            let ratio: Vec<usize> = opt("--ratio").context("thiếu --ratio")?.split(',').map(|v| v.trim().parse()).collect::<Result<_, _>>()?;
            if ratio.len() != order.sizes.len() || ratio.iter().sum::<usize>() == 0 { bail!("--ratio cần {} số, theo thứ tự {:?}", order.sizes.len(), order.sizes); }
            let runs = (threads / workers).max(1);
            let l = pack::pack_best(&order, &ratio, mode, t0 + Duration::from_secs_f64(time), runs, (threads / runs).max(1), seed, None)?.layout;
            (serde_json::json!({"markers": [{"marker_id": 1, "spreads": [1]}], "placements": l.placements(&order, 1, mode)}),
             serde_json::json!({"length_m": l.len / 1000.0, "efficiency_pct": 100.0 * l.eff(&order), "pieces": l.poses.len()}))
        }
        "improve" => {
            let from = model::Layout::load(&order, &opt("--from").context("thiếu --from")?)?;
            let l = pack::improve(&order, &from, t0 + Duration::from_secs_f64(time), workers, seed, opt("--log").is_some())?;
            (serde_json::json!({"markers": [{"marker_id": 1, "spreads": [1]}], "placements": l.placements(&order, 1, mode)}),
             serde_json::json!({"from_mm": from.len, "len_mm": l.len, "eff0": 100.0 * from.eff(&order), "eff": 100.0 * l.eff(&order)}))
        }
        _ => bail!(USAGE),
    };
    std::fs::write(&args[2], serde_json::to_string(&out)?)?;
    let text = serde_json::to_string_pretty(&report)?;
    match opt("--report") { Some(p) => std::fs::write(p, text)?, None => println!("{text}") }
    Ok(())
}
