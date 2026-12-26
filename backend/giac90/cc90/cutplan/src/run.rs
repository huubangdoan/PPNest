//! Từ đơn hàng đến kế hoạch cắt: chọn vài phương án, giác thử, dồn thời gian còn lại cho phương án tốt nhất.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use anyhow::{Result, ensure};
use serde_json::{Value, json};

use crate::model::{Mode, Order};
use crate::pack::{Packed, pack_best};
use crate::plan::{Plan, Ratio, plans};

pub struct Opts {
    pub mode: Mode,
    pub time: f64,
    pub threads: usize,
    pub seed: u64,
    /// Giới hạn người dùng nhập; None là phần mềm tự đề xuất.
    pub max_plies: Option<usize>,
    pub max_sets: Option<usize>,
    pub table: Option<f64>,
    /// Số mảnh nhắm tới trên một sơ đồ khi tự đề xuất.
    pub pieces: usize,
    /// Phần thời gian để giác thử, và số luồng của một lượt giác.
    pub screen: f64,
    pub workers: usize,
}

type Cache = HashMap<Ratio, Packed>;

fn fabric(p: &Plan, c: &Cache) -> f64 {
    p.markers.iter().map(|(r, n)| c.get(r).map_or(f64::INFINITY, |l| l.layout.len * *n as f64)).sum()
}

/// Giác các tỷ lệ cùng lúc đến `end`; luồng chia theo lượng vải của từng sơ đồ.
fn pack_all(order: &Order, o: &Opts, jobs: &[(Ratio, f64)], end: Instant, seed: u64, cache: &mut Cache) {
    // Nhiều sơ đồ hơn số luồng thì chia thành nhiều lượt.
    let group = o.threads.max(1);
    let rounds = jobs.len().div_ceil(group);
    for (k, part) in jobs.chunks(group).enumerate() {
        let now = Instant::now();
        let stop = now + end.saturating_duration_since(now) / (rounds - k) as u32;
        let sum: f64 = part.iter().map(|j| j.1.sqrt()).sum();
        let spare = o.threads.saturating_sub(part.len()) as f64;
        let out = Mutex::new(Vec::new());
        std::thread::scope(|s| {
            for (i, (r, w)) in part.iter().enumerate() {
                let threads = 1 + (spare * w.sqrt() / sum) as usize;
                let runs = (threads as f64 / o.workers as f64).round().max(1.0) as usize;
                let (warm, out) = (cache.get(r), &out);
                s.spawn(move || {
                    if let Ok(p) = pack_best(order, r, o.mode, stop, runs, (threads / runs).max(1), seed * 100 + i as u64, warm) {
                        out.lock().unwrap().push((r.clone(), p));
                    }
                });
            }
        });
        for (r, p) in out.into_inner().unwrap() {
            if cache.get(&r).is_none_or(|b| p.layout.len < b.layout.len) {
                cache.insert(r, p);
            }
        }
    }
}

fn jobs(order: &Order, list: &[Plan]) -> Vec<(Ratio, f64)> {
    let mut j: Vec<(Ratio, f64)> = Vec::new();
    for (r, n) in list.iter().flat_map(|p| &p.markers) {
        let w = order.sets_area(r) * *n as f64;
        match j.iter_mut().find(|x| x.0 == *r) {
            Some(x) => x.1 = x.1.max(w),
            None => j.push((r.clone(), w)),
        }
    }
    j.sort_by(|a, b| b.1.total_cmp(&a.1));
    j
}

pub fn solve(order: &Order, o: &Opts, t0: Instant) -> Result<(Value, Value)> {
    let end = t0 + Duration::from_secs_f64(o.time);
    let total: usize = order.want.iter().sum();
    let per: f64 = order.pieces.iter().map(|p| (p.qty * order.want[p.size]) as f64).sum::<f64>() / total as f64;
    let cap = o.max_sets.unwrap_or(usize::MAX).min(((o.pieces as f64 / per).round() as usize).clamp(4, 24)).max(1).min(total);
    let mut cache = Cache::new();
    let mut banned: Vec<Ratio> = Vec::new();
    // Hiệu suất lạc quan: chỉ loại trước những tỷ lệ chắc khó vừa bàn, còn lại đo thật rồi loại.
    let mut guess = 0.89;
    let mut chosen: Vec<Plan>;
    // Phương án đã đo và vừa bàn, giữ qua các vòng.
    let mut good: Vec<Plan> = Vec::new();
    let mut round = 0;
    loop {
        let allowed = |r: &[usize]| o.table.is_none_or(|t| order.sets_area(r) / (order.w * guess) + if r.iter().sum::<usize>() > 1 { 40.0 } else { 0.0 } <= t) && !banned.iter().any(|b| b == r);
        chosen = Vec::new();
        for c in [cap, (cap * 3).div_ceil(4), cap.div_ceil(2), cap.div_ceil(3)] {
            // Mỗi mức lấy phương án tốt nhất có sơ đồ chính chưa dùng.
            let found = plans(&order.want, c, &allowed, Duration::from_millis(250));
            if let Some(p) = found.iter().find(|p| chosen.iter().all(|q| q.markers[0] != p.markers[0])).or_else(|| found.iter().find(|p| !chosen.contains(p) && chosen.len() < 3)) {
                chosen.push(p.clone());
            }
            if chosen.len() == 1 && c == cap {
                chosen.extend(found.iter().filter(|p| p.markers[0] != chosen[0].markers[0]).take(1).cloned().collect::<Vec<_>>());
            }
        }
        chosen.retain(|p| !good.contains(p));
        if chosen.is_empty() && !good.is_empty() {
            chosen = good;
            break;
        }
        ensure!(!chosen.is_empty(), "không phương án nào vừa giới hạn đã nhập (bàn cắt quá ngắn cho một bộ)");
        chosen.truncate(4);
        let now = Instant::now();
        let left = end.saturating_duration_since(now).as_secs_f64();
        let secs = if round == 0 { o.time * o.screen } else { left * 0.25 };
        let todo: Vec<_> = jobs(order, &chosen).into_iter().filter(|j| !cache.contains_key(&j.0)).collect();
        pack_all(order, o, &todo, now + Duration::from_secs_f64(secs), o.seed + round, &mut cache);
        let Some(t) = o.table else { break };
        let long: Vec<Ratio> = cache.iter().filter(|(_, p)| p.layout.len > t).map(|(r, _)| r.clone()).collect();
        good.extend(chosen.iter().filter(|p| p.markers.iter().all(|m| cache.contains_key(&m.0) && !long.contains(&m.0))).cloned());
        if good.len() >= 3 || (!good.is_empty() && round >= 4) {
            chosen = good;
            break;
        }
        // Tỷ lệ của phương án đã giữ làm sơ đồ chính thì không cần tìm lại.
        banned.extend(good.iter().filter(|p| p.markers.len() > 1).map(|p| p.markers[0].0.clone()));
        banned.extend(long);
        // Học hiệu suất thật của mã hàng này.
        let seen = cache.values().map(|p| p.layout.eff(order)).fold(0.0, f64::max);
        guess = (guess - 0.01_f64).min(seen + 0.005);
        round += 1;
        ensure!(round < 12 && guess > 0.3, "chưa tìm được phương án vừa chiều dài bàn cắt");
    }
    chosen.sort_by(|a, b| fabric(a, &cache).total_cmp(&fabric(b, &cache)));
    let screened: Vec<f64> = chosen.iter().map(|p| fabric(p, &cache)).collect();
    let best = chosen[0].clone();
    let now = Instant::now();
    if end > now + Duration::from_millis(300) {
        pack_all(order, o, &jobs(order, std::slice::from_ref(&best)), end - Duration::from_millis(100), o.seed + 50, &mut cache);
    }
    chosen.sort_by(|a, b| fabric(a, &cache).total_cmp(&fabric(b, &cache)));
    let best = &chosen[0];
    ensure!(fabric(best, &cache).is_finite(), "chưa giác được sơ đồ nào");
    let top = best.markers.iter().map(|m| m.1).max().unwrap();
    let plies = o.max_plies.unwrap_or(top).max(1);
    let spreads = |n: usize| -> Vec<usize> { let k = n.div_ceil(plies); (0..k).map(|i| n / k + usize::from(i < n % k)).collect() };
    let mut placements = Vec::new();
    for (k, (r, _)) in best.markers.iter().enumerate() {
        placements.extend(cache[r].layout.placements(order, k + 1, o.mode));
    }
    let markers: Vec<Value> = best.markers.iter().enumerate().map(|(k, m)| json!({"marker_id": k + 1, "spreads": spreads(m.1)})).collect();
    let area: f64 = order.sets_area(&order.want);
    let describe = |p: &Plan| {
        let mm = fabric(p, &cache);
        let mut by = vec![0.0; order.sizes.len()];
        let list: Vec<Value> = p.markers.iter().enumerate().map(|(k, (r, n))| {
            let l = &cache[r].layout;
            for s in 0..by.len() { by[s] += l.len * *n as f64 * r[s] as f64 * order.area[s] / order.sets_area(r); }
            json!({"marker_id": k + 1, "ratio": order.sizes.iter().zip(r).map(|(s, n)| (s.clone(), json!(n))).collect::<serde_json::Map<_, _>>(),
                "plies": n, "spreads": spreads(*n), "length_m": l.len / 1000.0, "efficiency_pct": 100.0 * l.eff(order)})
        }).collect();
        json!({"n_markers": p.markers.len(), "n_spreads": p.markers.iter().map(|m| spreads(m.1).len()).sum::<usize>(), "markers": list,
            "fabric_m": mm / 1000.0, "efficiency_pct": 100.0 * area / (mm * order.w), "waste_m": (mm - area / order.w) / 1000.0,
            "avg_m_per_product": mm / 1000.0 / total as f64,
            "m_per_product": order.sizes.iter().enumerate().map(|(s, n)| (n.clone(), json!(by[s] / 1000.0 / order.want[s] as f64))).collect::<serde_json::Map<_, _>>()})
    };
    let longest = best.markers.iter().map(|m| cache[&m.0].layout.len).fold(0.0, f64::max);
    let report = json!({
        "suggested": {"max_plies": o.max_plies.unwrap_or(top), "max_sets": o.max_sets.unwrap_or_else(|| best.markers.iter().map(|m| m.0.iter().sum()).max().unwrap()), "table_mm": o.table.unwrap_or(longest.ceil())},
        "options": chosen.iter().map(describe).collect::<Vec<_>>(), "screened_m": screened.iter().map(|v| v / 1000.0).collect::<Vec<_>>(),
        "minutes": t0.elapsed().as_secs_f64() / 60.0});
    Ok((json!({"markers": markers, "placements": placements}), report))
}
