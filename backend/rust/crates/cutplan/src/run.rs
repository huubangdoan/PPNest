use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

use anyhow::{Result, ensure};

use crate::model::{Mode, Order};
use crate::pack::{Packed, pack_best};
use crate::plan::{Plan, Ratio, plans};

pub struct Opts {
    pub mode: Mode,
    pub min_gap: f64,
    pub time: f64,
    pub threads: usize,
    pub seed: u64,
    pub max_sets: Option<usize>,
    pub table: Option<f64>,
    pub pieces: usize,
    pub screen: f64,
    pub workers: usize,
}

pub type Cache = HashMap<Ratio, Packed>;

pub type Progress<'a> = &'a (dyn Fn(&str, usize, usize) + Sync);

pub struct Solved {
    pub plans: Vec<Plan>,
    pub markers: Cache,
}

pub fn fabric(p: &Plan, c: &Cache) -> f64 {
    p.markers
        .iter()
        .map(|(r, n)| c.get(r).map_or(f64::INFINITY, |l| l.layout.len * *n as f64))
        .sum()
}

fn pack_all(
    order: &Order,
    o: &Opts,
    jobs: &[(Ratio, f64)],
    end: Instant,
    hard_end: Instant,
    seed: u64,
    cache: &mut Cache,
    stage: &str,
    progress: Progress,
) {
    let done = AtomicUsize::new(0);
    let group = o.threads.max(1);
    let rounds = jobs.len().div_ceil(group);
    for (k, part) in jobs.chunks(group).enumerate() {
        let now = Instant::now();
        if k > 0 && now >= hard_end {
            break;
        }
        let stop = now + end.saturating_duration_since(now) / (rounds - k) as u32;
        let sum: f64 = part.iter().map(|j| j.1.sqrt()).sum();
        let spare = o.threads.saturating_sub(part.len()) as f64;
        let out = Mutex::new(Vec::new());
        std::thread::scope(|s| {
            for (i, (r, w)) in part.iter().enumerate() {
                let threads = 1 + (spare * w.sqrt() / sum) as usize;
                let runs = (threads as f64 / o.workers as f64).round().max(1.0) as usize;
                let (warm, out, done) = (cache.get(r), &out, &done);
                s.spawn(move || {
                    if let Ok(p) = pack_best(
                        order,
                        r,
                        o.mode,
                        o.min_gap,
                        stop,
                        runs,
                        (threads / runs).max(1),
                        seed * 100 + i as u64,
                        warm,
                    ) {
                        out.lock().unwrap().push((r.clone(), p));
                    }
                    progress(stage, done.fetch_add(1, Ordering::Relaxed) + 1, jobs.len());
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

pub fn solve(order: &Order, o: &Opts, t0: Instant, progress: Progress) -> Result<Solved> {
    let end = t0 + Duration::from_secs_f64(o.time);
    let total: usize = order.want.iter().sum();
    let per: f64 = order
        .pieces
        .iter()
        .map(|p| (p.qty * order.want[p.size]) as f64)
        .sum::<f64>()
        / total as f64;
    let cap = o
        .max_sets
        .unwrap_or(usize::MAX)
        .min(((o.pieces as f64 / per).round() as usize).clamp(4, 24))
        .max(1)
        .min(total);
    let mut cache = Cache::new();
    let mut banned: Vec<Ratio> = Vec::new();
    let mut guess = 0.89;
    let mut chosen: Vec<Plan>;
    let mut good: Vec<Plan> = Vec::new();
    let mut round = 0;
    loop {
        let now = Instant::now();
        let left = end.saturating_duration_since(now).as_secs_f64();
        if round > 0 && left <= 1.0 {
            if !good.is_empty() {
                chosen = good;
                break;
            }
            anyhow::bail!(
                "Chưa tìm được phương án vừa chiều dài bàn cắt. Hãy tăng thời gian hoặc chiều dài bàn cắt."
            );
        }
        let allowed = |r: &[usize]| {
            o.table.is_none_or(|t| {
                order.sets_area(r) / (order.w * guess)
                    + if r.iter().sum::<usize>() > 1 {
                        40.0
                    } else {
                        0.0
                    }
                    <= t
            }) && !banned.iter().any(|b| b == r)
        };
        chosen = Vec::new();
        for c in [cap, (cap * 3).div_ceil(4), cap.div_ceil(2), cap.div_ceil(3)] {
            let found = plans(&order.want, c, &allowed, Duration::from_millis(250));
            if let Some(p) = found
                .iter()
                .find(|p| chosen.iter().all(|q| q.markers[0] != p.markers[0]))
                .or_else(|| {
                    found
                        .iter()
                        .find(|p| !chosen.contains(p) && chosen.len() < 3)
                })
            {
                chosen.push(p.clone());
            }
            if chosen.len() == 1 && c == cap {
                chosen.extend(
                    found
                        .iter()
                        .filter(|p| p.markers[0] != chosen[0].markers[0])
                        .take(1)
                        .cloned()
                        .collect::<Vec<_>>(),
                );
            }
        }
        chosen.retain(|p| !good.contains(p));
        if chosen.is_empty() && !good.is_empty() {
            chosen = good;
            break;
        }
        ensure!(
            !chosen.is_empty(),
            "Bàn cắt quá ngắn, không xếp vừa một bộ. Hãy tăng chiều dài bàn cắt."
        );
        chosen.truncate(4);
        let now = Instant::now();
        let left = end.saturating_duration_since(now).as_secs_f64();
        let secs = if round == 0 {
            o.time * o.screen
        } else {
            left * 0.25
        };
        let todo: Vec<_> = jobs(order, &chosen)
            .into_iter()
            .filter(|j| !cache.contains_key(&j.0))
            .collect();
        pack_all(
            order,
            o,
            &todo,
            now + Duration::from_secs_f64(secs),
            end,
            o.seed + round,
            &mut cache,
            "survey",
            progress,
        );
        let Some(t) = o.table else { break };
        let long: Vec<Ratio> = cache
            .iter()
            .filter(|(_, p)| p.layout.len > t)
            .map(|(r, _)| r.clone())
            .collect();
        good.extend(
            chosen
                .iter()
                .filter(|p| {
                    p.markers
                        .iter()
                        .all(|m| cache.contains_key(&m.0) && !long.contains(&m.0))
                })
                .cloned(),
        );
        if good.len() >= 3
            || (!good.is_empty() && (round >= 4 || t0.elapsed().as_secs_f64() >= o.time * 0.5))
        {
            chosen = good;
            break;
        }
        banned.extend(
            good.iter()
                .filter(|p| p.markers.len() > 1)
                .map(|p| p.markers[0].0.clone()),
        );
        banned.extend(long);
        let seen = cache
            .values()
            .map(|p| p.layout.eff(order))
            .fold(0.0, f64::max);
        guess = (guess - 0.01_f64).min(seen + 0.005);
        if Instant::now() >= end {
            if !good.is_empty() {
                chosen = good;
                break;
            }
            anyhow::bail!(
                "Chưa tìm được phương án vừa chiều dài bàn cắt. Hãy tăng thời gian hoặc chiều dài bàn cắt."
            );
        }
        round += 1;
        ensure!(
            round < 12 && guess > 0.3,
            "Chưa tìm được phương án vừa chiều dài bàn cắt. Hãy tăng thời gian hoặc chiều dài bàn cắt."
        );
    }
    chosen.sort_by(|a, b| fabric(a, &cache).total_cmp(&fabric(b, &cache)));
    let best = chosen[0].clone();
    let now = Instant::now();
    if end > now + Duration::from_millis(300) {
        pack_all(
            order,
            o,
            &jobs(order, std::slice::from_ref(&best)),
            end - Duration::from_millis(100),
            end,
            o.seed + 50,
            &mut cache,
            "refine",
            progress,
        );
    }
    chosen.sort_by(|a, b| fabric(a, &cache).total_cmp(&fabric(b, &cache)));
    chosen.retain(|p| fabric(p, &cache).is_finite());
    ensure!(
        !chosen.is_empty(),
        "Chưa xếp được sơ đồ nào. Hãy tăng thời gian."
    );
    Ok(Solved {
        plans: chosen,
        markers: cache,
    })
}

pub fn pack_plans(
    order: &Order,
    o: &Opts,
    plans: &[Plan],
    end: Instant,
    cache: &mut Cache,
    progress: Progress,
) {
    if Instant::now() >= end {
        return;
    }
    pack_all(
        order,
        o,
        &jobs(order, plans),
        end,
        end,
        o.seed + 90,
        cache,
        "shortlist",
        progress,
    );
}
