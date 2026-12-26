use std::time::{Duration, Instant};

use cutplan::model::{Layout, Mode, Order};
use cutplan::pack::pack_best;
use cutplan::plan::Plan;
use cutplan::run::{solve, Cache, Opts};
use nesting_core::plan::solve_request;
use nesting_core::plan_choice::{size_ladder, split_layers};
use serde_json::{json, Map, Value};

const DEFAULT_MAX_LAYERS: usize = 100;
const DEFAULT_SECONDS: f64 = 60.0;
const DEFAULT_THREADS: usize = 4;
const MAX_MARKER_SETS: usize = 24;
const MIN_PLAN_COUNT: usize = 3;
const PIECES_PER_MARKER: usize = 130;
const SCREEN_SHARE: f64 = 0.2;
const SEED: u64 = 1;
const WORKERS_PER_RUN: usize = 4;

struct Limits {
    mode: Mode,
    seconds: f64,
    threads: usize,
    max_layers: usize,
    max_sets: Option<usize>,
    max_length: Option<f64>,
}

fn positive_integer(options: &Value, key: &str) -> Result<Option<usize>, String> {
    match &options[key] {
        Value::Null => Ok(None),
        value => value
            .as_u64()
            .filter(|&n| n > 0)
            .map(|n| Some(n as usize))
            .ok_or_else(|| format!("{key} phải là số nguyên dương")),
    }
}

fn read_limits(options: &Value) -> Result<Limits, String> {
    Ok(Limits {
        mode: match options["direction"].as_str() {
            Some("one-way") => Mode::One,
            Some("free") => Mode::Free,
            _ => Mode::Set,
        },
        seconds: options["timeLimitSec"].as_f64().unwrap_or(DEFAULT_SECONDS).max(1.0),
        threads: positive_integer(options, "threads")?.unwrap_or(DEFAULT_THREADS),
        max_layers: positive_integer(options, "maxLayers")?.unwrap_or(DEFAULT_MAX_LAYERS),
        max_sets: positive_integer(options, "maxSets")?,
        max_length: options["maxLength"].as_f64().filter(|length| *length > 0.0),
    })
}

fn report_progress(stage: &str, done: usize, total: usize) {
    println!("{}", json!({"stage": stage, "done": done, "total": total}));
}

fn marker_json(order: &Order, layout: &Layout, mode: Mode, spreads: Vec<usize>, id: usize) -> Value {
    let counts: Map<String, Value> =
        order.sizes.iter().cloned().zip(layout.ratio.iter().map(|&n| json!(n))).collect();
    let placements: Vec<Value> = layout
        .placed(order, mode)
        .into_iter()
        .map(|placed| {
            let piece = &order.pieces[placed.piece];
            json!({
                "set_id": placed.set_id,
                "size": order.sizes[piece.size],
                "piece_id": piece.id,
                "angle": if placed.turned { 180 } else { 0 },
                "vertices": placed.vertices,
            })
        })
        .collect();
    json!({"marker_id": id, "counts": counts, "spreads": spreads, "placements": placements})
}

fn plan_json(order: &Order, plan: &Plan, markers: &Cache, mode: Mode, max_layers: usize, name: &str) -> Value {
    let markers: Vec<Value> = plan
        .markers
        .iter()
        .enumerate()
        .map(|(rank, (ratio, layers))| {
            marker_json(order, &markers[ratio].layout, mode, split_layers(*layers, max_layers), rank + 1)
        })
        .collect();
    json!({"name": name, "markers": markers})
}

fn solve_order(order: &Order, limits: &Limits, started: Instant) -> Result<Value, String> {
    let options = Opts {
        mode: limits.mode,
        time: limits.seconds,
        threads: limits.threads,
        seed: SEED,
        max_sets: limits.max_sets,
        table: limits.max_length,
        pieces: PIECES_PER_MARKER,
        screen: SCREEN_SHARE,
        workers: WORKERS_PER_RUN,
    };
    let solved = solve(order, &options, started, &report_progress).map_err(|e| e.to_string())?;
    let write = |plan: &Plan, max_layers: usize, name: &str| {
        plan_json(order, plan, &solved.markers, limits.mode, max_layers, name)
    };
    let mut plans: Vec<Value> = solved
        .plans
        .iter()
        .enumerate()
        .map(|(rank, plan)| {
            let most_sets = plan.markers.iter().map(|(ratio, _)| ratio.iter().sum::<usize>()).max();
            let name = match rank {
                0 => "Ít vải nhất".to_string(),
                _ => format!(
                    "{} sơ đồ, tối đa {} bộ",
                    plan.markers.len(),
                    most_sets.unwrap_or_default()
                ),
            };
            write(plan, limits.max_layers, &name)
        })
        .collect();
    let mut lower = limits.max_layers;
    while plans.len() < MIN_PLAN_COUNT {
        lower = (lower * 3 / 4).max(1);
        plans.push(write(&solved.plans[0], lower, "Bàn trải thấp hơn"));
    }
    Ok(json!({"plans": plans}))
}

fn read_ratio(options: &Value, order: &Order, max_sets: Option<usize>) -> Option<Vec<usize>> {
    let entered: Vec<usize> = order
        .sizes
        .iter()
        .map(|size| options["ratio"][size].as_u64().unwrap_or(0) as usize)
        .collect();
    if entered.iter().any(|&n| n > 0) {
        return Some(entered);
    }
    if options["maxLength"].as_f64().is_some_and(|length| length > 0.0) {
        return None;
    }
    size_ladder(&order.want, max_sets?.min(MAX_MARKER_SETS)).pop()
}

fn solve_ratio(order: &Order, ratio: &[usize], limits: &Limits, started: Instant) -> Result<Value, String> {
    report_progress("refine", 0, 1);
    let end = started + Duration::from_secs_f64(limits.seconds);
    let runs = (limits.threads / WORKERS_PER_RUN).max(1);
    let workers = (limits.threads / runs).max(1);
    let packed = pack_best(order, ratio, limits.mode, end, runs, workers, SEED, None)
        .map_err(|e| e.to_string())?;
    let marker = marker_json(order, &packed.layout, limits.mode, vec![1], 1);
    Ok(json!({"plans": [{"name": "Một sơ đồ", "markers": [marker]}]}))
}

pub fn answer(text: &str) -> Result<Value, String> {
    let started = Instant::now();
    let root: Value = serde_json::from_str(text).map_err(|e| format!("JSON không hợp lệ: {e}"))?;
    let options = &root["options"];
    let mode = options["mode"].as_str().unwrap_or("plan");
    if mode == "relayout" {
        return solve_request(text);
    }
    let order = Order::read(&root["data"], &options["rotations"], &options["setDirections"])
        .map_err(|e| e.to_string())?;
    let limits = read_limits(options)?;
    let mut result = if mode == "marker" {
        let Some(ratio) = read_ratio(options, &order, limits.max_sets) else {
            return solve_request(text);
        };
        solve_ratio(&order, &ratio, &limits, started)?
    } else {
        solve_order(&order, &limits, started)?
    };
    result["elapsedSec"] = json!(started.elapsed().as_secs_f64());
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(options: Value) -> String {
        let square = json!([[0, 0], [300, 0], [300, 200], [0, 200]]);
        let wedge = json!([[0, 0], [400, 0], [100, 250]]);
        let pieces = json!([
            {"id": "A", "size": "S", "quantity": 2, "vertices": square},
            {"id": "B", "size": "M", "quantity": 1, "vertices": wedge},
        ]);
        let data = json!({"W": 1000, "order": {"S": 7, "M": 5, "L": 0}, "pieces": pieces});
        json!({"data": data, "options": options}).to_string()
    }

    fn produced(plan: &Value, size: &str) -> u64 {
        let markers = plan["markers"].as_array().unwrap();
        markers
            .iter()
            .map(|marker| {
                let layers: u64 =
                    marker["spreads"].as_array().unwrap().iter().map(|n| n.as_u64().unwrap()).sum();
                layers * marker["counts"][size].as_u64().unwrap()
            })
            .sum()
    }

    #[test]
    fn every_plan_makes_exactly_the_order_within_the_limits() {
        let options = json!({"mode": "plan", "timeLimitSec": 1, "threads": 2, "maxSets": 3, "maxLayers": 2});
        let result = answer(&request(options)).unwrap();
        let plans = result["plans"].as_array().unwrap();
        assert!(plans.len() >= MIN_PLAN_COUNT);
        for plan in plans {
            assert_eq!((produced(plan, "S"), produced(plan, "M")), (7, 5));
            for marker in plan["markers"].as_array().unwrap() {
                let counts = marker["counts"].as_object().unwrap();
                assert!(counts.values().map(|n| n.as_u64().unwrap()).sum::<u64>() <= 3);
                assert!(marker["spreads"].as_array().unwrap().iter().all(|n| n.as_u64().unwrap() <= 2));
            }
        }
    }

    #[test]
    fn a_marker_keeps_the_entered_ratio_and_fixed_angles() {
        let options = json!({
            "mode": "marker", "timeLimitSec": 1, "threads": 2, "direction": "free",
            "ratio": {"S": 2, "M": 1}, "rotations": {"B": 180},
        });
        let result = answer(&request(options)).unwrap();
        let marker = &result["plans"][0]["markers"][0];
        assert_eq!(marker["counts"], json!({"S": 2, "M": 1}));
        let placements = marker["placements"].as_array().unwrap();
        assert_eq!(placements.len(), 5);
        assert!(placements.iter().filter(|p| p["piece_id"] == "B").all(|p| p["angle"] == 180));
    }

    #[test]
    fn a_marker_respects_per_set_directions() {
        let options = json!({
            "mode": "marker", "timeLimitSec": 1, "threads": 2, "direction": "per-set",
            "ratio": {"S": 2, "M": 1},
            "setDirections": {"1": 180, "2": 0, "3": 180},
        });
        let result = answer(&request(options)).unwrap();
        let placements = result["plans"][0]["markers"][0]["placements"].as_array().unwrap();
        assert_eq!(placements.len(), 5);
        for placement in placements {
            let expected = match placement["set_id"].as_u64().unwrap() {
                1 => 180,
                2 => 0,
                3 => 180,
                other => panic!("unexpected set_id {other}"),
            };
            assert_eq!(placement["angle"], expected);
        }
    }

    #[test]
    fn a_plan_respects_per_set_directions() {
        let options = json!({
            "mode": "plan", "timeLimitSec": 1, "threads": 2, "direction": "per-set",
            "maxSets": 3, "maxLayers": 2,
            "setDirections": {"1": 180, "2": 180},
        });
        let result = answer(&request(options)).unwrap();
        for plan in result["plans"].as_array().unwrap() {
            for marker in plan["markers"].as_array().unwrap() {
                for placement in marker["placements"].as_array().unwrap() {
                    let set_id = placement["set_id"].as_u64().unwrap();
                    if set_id == 1 || set_id == 2 {
                        assert_eq!(placement["angle"], 180);
                    }
                }
            }
        }
    }
}
