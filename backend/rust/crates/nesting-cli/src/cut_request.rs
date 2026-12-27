use std::time::{Duration, Instant};

use cutplan::model::{Layout, Mode, Order};
use cutplan::pack::pack_best;
use cutplan::plan::Plan;
use cutplan::run::{fabric, pack_plans, solve, Cache, Opts};
use nesting_core::plan::solve_request;
use nesting_core::plan_choice::{size_ladder, split_layers, staircase_steps};
use serde_json::{json, Map, Value};

const MAX_LAYERS_LIMIT: usize = 80;
const MAX_TABLE_LENGTH_MM: f64 = 8000.0;
const DEFAULT_SECONDS: f64 = 60.0;
const DEFAULT_THREADS: usize = 4;
const MAX_MARKER_SETS: usize = 24;
const MIN_PLAN_COUNT: usize = 3;
const PIECES_PER_MARKER: usize = 130;
const SCREEN_SHARE: f64 = 0.2;
const BEST_PLAN_SHARE: f64 = 0.8;
const COMPARISON_BEST_SHARE: f64 = 0.2;
const EXPECTED_DENSITY: f64 = 0.7;
const MOST_MIXED_SETS: usize = 4;
const MOST_SINGLE_SIZE_SETS: usize = 6;
const FEWEST_WHOLE_SETS: usize = 3;
const SEED: u64 = 1;
const WORKERS_PER_RUN: usize = 4;
const LENGTH_TOLERANCE_MM: f64 = 0.01;

struct Limits {
    mode: Mode,
    seconds: f64,
    threads: usize,
    max_layers: usize,
    max_sets: Option<usize>,
    max_length: Option<f64>,
    min_gap: f64,
    comparison_only: bool,
}

fn non_negative_number(options: &Value, key: &str) -> Result<f64, String> {
    match options.get(key) {
        None | Some(Value::Null) => Ok(0.0),
        Some(value) => value
            .as_f64()
            .filter(|&n| n.is_finite() && n >= 0.0)
            .ok_or_else(|| format!("Khoảng tối thiểu phải là số không âm")),
    }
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

fn read_max_layers(options: &Value) -> Result<usize, String> {
    let value = match options.get("maxLayers") {
        None | Some(Value::Null) => return Ok(MAX_LAYERS_LIMIT),
        Some(v) => v,
    };
    value
        .as_u64()
        .filter(|&n| n >= 1 && n as usize <= MAX_LAYERS_LIMIT)
        .map(|n| n as usize)
        .ok_or_else(|| "Số lớp tối đa mỗi bàn phải là số nguyên từ 1 đến 80".to_string())
}

fn read_max_length(options: &Value) -> Result<f64, String> {
    let value = match options.get("maxLength") {
        None | Some(Value::Null) => return Ok(MAX_TABLE_LENGTH_MM),
        Some(v) => v,
    };
    value
        .as_f64()
        .filter(|&n| n.is_finite() && n > 0.0 && n <= MAX_TABLE_LENGTH_MM)
        .ok_or_else(|| "Chiều dài bàn cắt phải lớn hơn 0 và không vượt quá 8000 mm (8 m)".to_string())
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
        max_layers: read_max_layers(options)?,
        max_sets: positive_integer(options, "maxSets")?,
        max_length: Some(read_max_length(options)?),
        min_gap: non_negative_number(options, "minGapMm")?,
        comparison_only: options["comparisonOnly"].as_bool().unwrap_or(false),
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

fn likely_fits(order: &Order, limits: &Limits, ratio: &[usize]) -> bool {
    let expected = order.sets_area(ratio) / (order.w * EXPECTED_DENSITY);
    ratio.iter().sum::<usize>() == 1 || limits.max_length.is_none_or(|length| expected <= length)
}

fn mixed_sizes_plan(order: &Order, limits: &Limits) -> Option<Plan> {
    let most_sets = limits.max_sets.unwrap_or(MOST_MIXED_SETS).min(MOST_MIXED_SETS);
    (1..=most_sets)
        .rev()
        .map(|sets| Plan { markers: staircase_steps(&order.want, sets) })
        .find(|plan| plan.markers.iter().all(|(ratio, _)| likely_fits(order, limits, ratio)))
}

fn single_size_plan(order: &Order, limits: &Limits) -> Plan {
    let mut markers = Vec::new();
    for (size, &wanted) in order.want.iter().enumerate() {
        let ratio = |sets: usize| -> Vec<usize> {
            (0..order.want.len()).map(|s| if s == size { sets } else { 0 }).collect()
        };
        let most_sets = limits.max_sets.unwrap_or(MOST_SINGLE_SIZE_SETS).min(MOST_SINGLE_SIZE_SETS);
        let most_sets = (1..=most_sets.min(wanted))
            .rev()
            .find(|&sets| likely_fits(order, limits, &ratio(sets)))
            .unwrap_or(1);
        let whole = (1..=most_sets).rev().find(|sets| wanted % sets == 0).unwrap_or(1);
        let sets = if whole < FEWEST_WHOLE_SETS { most_sets } else { whole };
        markers.push((ratio(sets), wanted / sets));
        if wanted % sets > 0 {
            markers.push((ratio(wanted % sets), 1));
        }
    }
    markers.sort_by_key(|(_, layers)| std::cmp::Reverse(*layers));
    Plan { markers }
}

fn familiar_plans(order: &Order, limits: &Limits) -> Vec<(&'static str, Plan)> {
    if order.sizes.len() == 1 {
        return vec![("Sơ đồ ngắn", single_size_plan(order, limits))];
    }
    let mixed = mixed_sizes_plan(order, limits).map(|plan| ("Phối nhiều cỡ", plan));
    std::iter::once(("Mỗi cỡ một sơ đồ", single_size_plan(order, limits))).chain(mixed).collect()
}

fn same_plan(first: &Plan, second: &Plan) -> bool {
    first.markers.len() == second.markers.len()
        && first.markers.iter().all(|marker| second.markers.contains(marker))
}

fn tallest_spread(plan: &Plan, max_layers: usize) -> usize {
    plan.markers
        .iter()
        .flat_map(|(_, layers)| split_layers(*layers, max_layers))
        .max()
        .unwrap_or(0)
}

fn lower_spread_limits(plan: &Plan, max_layers: usize) -> Vec<usize> {
    let mut limits = Vec::new();
    let mut tallest = tallest_spread(plan, max_layers);
    while tallest > 1 && limits.len() < MIN_PLAN_COUNT {
        let lower = tallest * 3 / 4;
        limits.push(lower);
        tallest = tallest_spread(plan, lower);
    }
    limits
}

fn solve_order(order: &Order, limits: &Limits, started: Instant) -> Result<Value, String> {
    let best_share = if limits.comparison_only { COMPARISON_BEST_SHARE } else { BEST_PLAN_SHARE };
    let options = Opts {
        mode: limits.mode,
        min_gap: limits.min_gap,
        time: limits.seconds * best_share,
        threads: limits.threads,
        seed: SEED,
        max_sets: limits.max_sets,
        table: limits.max_length,
        pieces: PIECES_PER_MARKER,
        screen: SCREEN_SHARE,
        workers: WORKERS_PER_RUN,
    };
    let solved = solve(order, &options, started, &report_progress).map_err(|e| e.to_string())?;
    let mut markers = solved.markers;
    let familiar = familiar_plans(order, limits);
    let wanted: Vec<Plan> = familiar.iter().map(|(_, plan)| plan.clone()).collect();
    let margin = (limits.seconds * 0.02).min(1.5);
    let end = started + Duration::from_secs_f64(limits.seconds - margin);
    if Instant::now() < end {
        pack_plans(order, &options, &wanted, end, &mut markers, &report_progress);
    }

    let fits = |plan: &Plan| {
        let limit = limits.max_length.unwrap_or(f64::INFINITY);
        plan.markers.iter().all(|(ratio, _)| markers.get(ratio).is_some_and(|m| m.layout.len <= limit))
    };
    let mut ranked: Vec<(&str, Plan)> = vec![("Nhiều bộ một sơ đồ", solved.plans[0].clone())];
    for (name, plan) in familiar {
        if fits(&plan) && ranked.iter().all(|(_, known)| !same_plan(known, &plan)) {
            ranked.push((name, plan));
        }
    }
    for plan in &solved.plans[1..] {
        if ranked.len() < MIN_PLAN_COUNT && ranked.iter().all(|(_, known)| !same_plan(known, plan)) {
            ranked.push(("Phối cỡ khác", plan.clone()));
        }
    }
    ranked.sort_by(|a, b| fabric(&a.1, &markers).total_cmp(&fabric(&b.1, &markers)));
    if !limits.comparison_only {
        ranked[0].0 = "Ít vải nhất";
    }

    let write = |plan: &Plan, max_layers: usize, name: &str| {
        plan_json(order, plan, &markers, limits.mode, max_layers, name)
    };
    let mut plans: Vec<Value> =
        ranked.iter().map(|(name, plan)| write(plan, limits.max_layers, name)).collect();
    let lower_versions = ranked.iter().flat_map(|(_, plan)| {
        lower_spread_limits(plan, limits.max_layers)
            .into_iter()
            .map(|lower| write(plan, lower, "Bàn trải thấp hơn"))
            .collect::<Vec<_>>()
    });
    plans.extend(lower_versions.take(MIN_PLAN_COUNT.saturating_sub(ranked.len())));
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
    let set_count: usize = ratio.iter().sum();
    let advice = "Hãy giảm số bộ hoặc tăng chiều dài bàn cắt.";
    let table = limits.max_length.unwrap_or(f64::INFINITY);
    let shortest = order.sets_area(ratio) / order.w;
    if shortest > table + LENGTH_TOLERANCE_MM {
        return Err(format!(
            "{set_count} bộ này cần ít nhất {shortest:.0} mm vải, bàn cắt chỉ dài {table:.0} mm. {advice}"
        ));
    }
    report_progress("refine", 0, 1);
    let end = started + Duration::from_secs_f64(limits.seconds);
    let runs = (limits.threads / WORKERS_PER_RUN).max(1);
    let workers = (limits.threads / runs).max(1);
    let packed = pack_best(order, ratio, limits.mode, limits.min_gap, end, runs, workers, SEED, None)
        .map_err(|e| e.to_string())?;
    let length = packed.layout.len;
    if length > table + LENGTH_TOLERANCE_MM {
        return Err(format!(
            "Sơ đồ {set_count} bộ ngắn nhất tìm được dài {:.0} mm, vượt bàn cắt {table:.0} mm. {advice} Tính lâu hơn cũng có thể ra sơ đồ ngắn hơn.",
            length.ceil()
        ));
    }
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

    fn shapes_of(plan: &Value) -> Vec<String> {
        let mut shapes: Vec<String> = plan["markers"]
            .as_array()
            .unwrap()
            .iter()
            .map(|marker| format!("{} {}", marker["counts"], marker["spreads"]))
            .collect();
        shapes.sort();
        shapes
    }

    fn plans_for(order: Value, options: Value) -> Vec<Value> {
        let mut root: Value = serde_json::from_str(&request(options)).unwrap();
        root["data"]["order"] = order;
        answer(&root.to_string()).unwrap()["plans"].as_array().unwrap().clone()
    }

    #[test]
    fn plans_are_never_repeated() {
        let options = |layers: usize| json!({"mode": "plan", "timeLimitSec": 1, "threads": 2, "maxLayers": layers});
        let cases = [
            (json!({"S": 1}), 80, 1),
            (json!({"S": 2}), 1, 2),
            (json!({"S": 10}), 80, 3),
            (json!({"S": 40, "M": 20}), 80, 3),
        ];
        for (order, layers, expected) in cases {
            let plans = plans_for(order.clone(), options(layers));
            let mut shapes: Vec<_> = plans.iter().map(shapes_of).collect();
            assert!(plans.len() >= expected, "{order}: {shapes:?}");
            shapes.sort();
            shapes.dedup();
            assert_eq!(shapes.len(), plans.len(), "{order}");
        }
        assert_eq!(plans_for(json!({"S": 1}), options(80)).len(), 1);
    }

    #[test]
    fn limits_above_80_layers_or_8m_are_rejected() {
        assert!(answer(&request(json!({"mode": "plan", "timeLimitSec": 1, "maxLayers": 81}))).is_err());
        assert!(answer(&request(json!({"mode": "plan", "timeLimitSec": 1, "maxLength": 8001}))).is_err());
        assert!(answer(&request(json!({"mode": "marker", "timeLimitSec": 1, "ratio": {"S": 1}, "maxLength": 8001}))).is_err());
        assert!(answer(&request(json!({"mode": "plan", "timeLimitSec": 1, "threads": 2, "maxLayers": 80, "maxLength": 8000}))).is_ok());

        let mut root: Value = serde_json::from_str(&request(json!({
            "mode": "plan", "timeLimitSec": 1, "threads": 2, "maxSets": 1
        }))).unwrap();
        root["data"]["order"] = json!({"S": 100});
        let result = answer(&root.to_string()).unwrap();
        for plan in result["plans"].as_array().unwrap() {
            for marker in plan["markers"].as_array().unwrap() {
                assert!(marker["spreads"].as_array().unwrap().iter().all(|n| n.as_u64().unwrap() <= 80));
            }
        }
    }

    #[test]
    fn a_marker_longer_than_the_table_is_refused() {
        let options = |length: f64| {
            json!({
                "mode": "marker", "timeLimitSec": 1, "threads": 2,
                "ratio": {"S": 2, "M": 1}, "maxLength": length,
            })
        };
        assert!(answer(&request(options(200.0))).unwrap_err().contains("cần ít nhất"));
        assert!(answer(&request(options(300.0))).unwrap_err().contains("vượt bàn cắt"));
        assert!(answer(&request(options(5000.0))).is_ok());
    }

    fn pt_seg_dist(p: [f64; 2], a: [f64; 2], b: [f64; 2]) -> f64 {
        let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
        let len_sq = dx * dx + dy * dy;
        let t = if len_sq == 0.0 {
            0.0
        } else {
            (((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len_sq).clamp(0.0, 1.0)
        };
        ((p[0] - a[0] - t * dx).powi(2) + (p[1] - a[1] - t * dy).powi(2)).sqrt()
    }

    fn poly_verts(placement: &Value) -> Vec<[f64; 2]> {
        placement["vertices"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| [v[0].as_f64().unwrap(), v[1].as_f64().unwrap()])
            .collect()
    }

    fn min_poly_distance(a: &[[f64; 2]], b: &[[f64; 2]]) -> f64 {
        let mut best = f64::INFINITY;
        for &p in a {
            for i in 0..b.len() {
                best = best.min(pt_seg_dist(p, b[i], b[(i + 1) % b.len()]));
            }
        }
        for &p in b {
            for i in 0..a.len() {
                best = best.min(pt_seg_dist(p, a[i], a[(i + 1) % a.len()]));
            }
        }
        best
    }

    fn assert_placements_respect_gap(placements: &[Value], width: f64, min_gap: f64) {
        let polys: Vec<Vec<[f64; 2]>> = placements.iter().map(poly_verts).collect();
        for poly in &polys {
            for &[x, y] in poly {
                assert!(x >= -0.01 && y >= -0.01 && y <= width + 0.01, "vertex out of bounds: ({x}, {y})");
            }
        }
        for i in 0..polys.len() {
            for j in (i + 1)..polys.len() {
                let d = min_poly_distance(&polys[i], &polys[j]);
                assert!(
                    d >= min_gap - 0.01,
                    "pair ({i}, {j}) distance {d:.4} < min_gap {min_gap}"
                );
            }
        }
    }

    #[test]
    fn min_gap_is_respected_in_plan_marker_and_relayout() {
        let gap = 10.0;
        let width = 1000.0;

        let plan_opts = json!({
            "mode": "plan", "timeLimitSec": 2, "threads": 2, "maxSets": 3, "maxLayers": 2, "minGapMm": gap
        });
        let plan_res = answer(&request(plan_opts)).unwrap();
        for plan in plan_res["plans"].as_array().unwrap() {
            for marker in plan["markers"].as_array().unwrap() {
                assert_placements_respect_gap(marker["placements"].as_array().unwrap(), width, gap);
            }
        }

        let marker_opts = json!({
            "mode": "marker", "timeLimitSec": 2, "threads": 2, "ratio": {"S": 2, "M": 1}, "minGapMm": gap
        });
        let marker_res = answer(&request(marker_opts)).unwrap();
        let marker_placements = marker_res["plans"][0]["markers"][0]["placements"].as_array().unwrap();
        assert_placements_respect_gap(marker_placements, width, gap);

        let fallback_opts = json!({
            "mode": "marker", "timeLimitSec": 2, "threads": 2, "ratio": null, "maxLength": 5000, "minGapMm": gap
        });
        let fallback_res = answer(&request(fallback_opts)).unwrap();
        let fallback_placements = fallback_res["plans"][0]["markers"][0]["placements"].as_array().unwrap();
        assert_placements_respect_gap(fallback_placements, width, gap);

        let mut relayout_items = marker_placements.clone();
        relayout_items[0]["locked"] = json!(true);
        let relayout_opts = json!({
            "mode": "relayout", "timeLimitSec": 2, "threads": 2, "minGapMm": gap, "placements": relayout_items
        });
        let relayout_res = answer(&request(relayout_opts)).unwrap();
        assert_placements_respect_gap(relayout_res["placements"].as_array().unwrap(), width, gap);

        let neg_opts = json!({"mode": "plan", "timeLimitSec": 1, "minGapMm": -1});
        assert!(answer(&request(neg_opts)).is_err());
    }

    #[test]
    fn plan_respects_time_limit_with_table_length() {
        let start = Instant::now();
        let opts = json!({
            "mode": "plan",
            "timeLimitSec": 2,
            "threads": 2,
            "maxSets": 3,
            "maxLayers": 2,
            "maxLength": 750
        });
        let _ = answer(&request(opts));
        assert!(
            start.elapsed() < Duration::from_secs(7),
            "solver overran time limit: {:?}",
            start.elapsed()
        );
    }
}
