//! Multi-target SOTA Portfolio Orchestrator:
//! Pair Pre-Interlocking -> Periodic Tiling v2 (Proxy + Optimal Seam) -> Strip-Shrink Overlap Minimization.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Condvar, Mutex};
use std::time::{Duration, Instant};

use rand::{Rng, SeedableRng};
use rand_chacha::ChaCha8Rng;

use crate::collision::G_SAFE;
use crate::lattice::{
    build_lattice_seeds_for_target, certify_and_compact, discover_type_lattices,
    lattice_phase1_and_seeds, try_lattice_jump, TypeLattice,
};
use crate::ml_solver::MlModelWeights;
use crate::model::{Instance, Placement};
use crate::pairs::{discover_interlocking_pairs_with_ml, PiecePair};
use crate::periodic::periodic_warm_start_v2;
use crate::raster::{
    build_filler_masks_with_extra_angles, place_partial_with_masks, warm_start_paired_raster_mode,
    warm_start_raster_mode, PlaceScoreMode, RasterMasks,
};
use crate::sep::{
    build_shapes_with_extra_angles, layout::Shape, separate_placements_with_shapes,
    sparrow_compress_to_sheet, tail_separate_placements_with_shapes,
};
use crate::sparrow_block::{
    resolve_sparrow_bin, run_sparrow_block, should_run_sparrow_block, SparrowMode,
};
use crate::verify::{compute_used_x, VerifiedLayout, VerifyReport};

#[derive(Clone, Debug)]
pub struct SolveConfig {
    pub time_limit_s: f64,
    /// `None` = auto (`min(available_parallelism, 12)`).
    pub threads: Option<usize>,
    pub seed: u64,
    /// Seconds without a new best before the search may stop early. It stops only when the best
    /// seed for the next set count is longer than `STALL_MIN_UX` times the sheet length, i.e. in
    /// the range where compression has not succeeded. `None` always uses the full budget.
    pub stall_s: Option<f64>,
    pub sparrow_bin: Option<PathBuf>,
    pub sparrow_mode: SparrowMode,
}

/// Seed length over sheet length above which an idle search is treated as out of reach.
const STALL_MIN_UX: f64 = 1.025;

impl Default for SolveConfig {
    fn default() -> Self {
        Self {
            time_limit_s: 98.0,
            threads: Some(1),
            seed: 0,
            stall_s: None,
            sparrow_bin: None,
            sparrow_mode: SparrowMode::Auto,
        }
    }
}

impl SolveConfig {
    pub fn effective_threads(&self) -> usize {
        self.threads
            .unwrap_or_else(|| {
                std::thread::available_parallelism()
                    .map(|p| p.get())
                    .unwrap_or(1)
                    .min(12)
            })
            .max(1)
    }
}

#[derive(Clone, Debug)]
pub struct SolveResult {
    pub placements: Vec<Placement>,
    pub report: VerifyReport,
    pub ub: usize,
    pub elapsed_s: f64,
    pub winning_strategy: String,
}

struct SharedBest {
    layout: VerifiedLayout,
    strategy: String,
    /// When the best set count last increased.
    improved_at: Instant,
}

/// Seed counters for the `NESTING_LOG` line, summed over all climb workers.
#[derive(Default)]
struct SeedStats {
    lattice: AtomicUsize,
    periodic: AtomicUsize,
    append1: AtomicUsize,
    paired_raster: AtomicUsize,
    /// Seeds with `used_x > 1.25 L`, dropped before picking.
    too_long: AtomicUsize,
    /// Eligible seeds dropped by dedup or `truncate(3)`.
    filtered: AtomicUsize,
    /// A climb worker stopped because it had no seed to compress.
    no_seeds: AtomicBool,
    /// Raw seeds by `used_x / L`: <=1.0, <=1.015, <=1.05, <=1.15, <=1.25, longer.
    ux_buckets: [AtomicUsize; 6],
    /// Smallest `used_x / L` over all seeds, stored as `u64::MAX - millionths` so 0 means none.
    ux_min_inv: AtomicU64,
}

impl SeedStats {
    fn add(&self, kind: &str) {
        let c = match kind {
            "lattice" => &self.lattice,
            "periodic" => &self.periodic,
            "append1" => &self.append1,
            _ => &self.paired_raster,
        };
        c.fetch_add(1, Ordering::Relaxed);
    }
}

struct PortfolioState {
    phase_log: bool,
    phases: Mutex<Vec<serde_json::Value>>,
    stall: Option<Duration>,
    best_n: AtomicUsize,
    best: Mutex<Option<SharedBest>>,
    cv: Condvar,
    stats: SeedStats,
    /// Every increase of the best set count: (when, n, strategy).
    events: Mutex<Vec<(Instant, usize, String)>>,
    /// Learned early stop (`stop_model`): first time P < each threshold, for `NLOG`.
    model_log: Mutex<Vec<serde_json::Value>>,
    model_stopped: AtomicBool,
}

impl PortfolioState {
    fn new(stall_s: Option<f64>) -> Self {
        Self {
            phase_log: std::env::var_os("NESTING_LOG").is_some_and(|v| v == "1"),
            phases: Mutex::new(Vec::new()),
            stall: stall_s.filter(|s| *s > 0.0).map(Duration::from_secs_f64),
            best_n: AtomicUsize::new(0),
            best: Mutex::new(None),
            cv: Condvar::new(),
            stats: SeedStats::default(),
            events: Mutex::new(Vec::new()),
            model_log: Mutex::new(Vec::new()),
            model_stopped: AtomicBool::new(false),
        }
    }

    fn record_phase(&self, name: &str, start: Instant) {
        if self.phase_log {
            let elapsed_s = start.elapsed().as_secs_f64();
            self.phases
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .push(serde_json::json!({
                    "phase": name,
                    "seconds": elapsed_s,
                    "n": self.best_n.load(Ordering::Relaxed),
                }));
        }
    }

    fn submit(&self, layout: VerifiedLayout, strategy: &str) {
        let n = layout.n();
        if n == 0 {
            return;
        }
        let cur = self.best_n.load(Ordering::Relaxed);
        if n < cur {
            return;
        }
        let used_x = layout.used_x();
        let mut guard = self.best.lock().unwrap_or_else(|e| e.into_inner());
        let (replace, count_inc) = match &*guard {
            None => (true, true),
            Some(prev) => {
                let pn = prev.layout.n();
                (n > pn || (n == pn && used_x < prev.layout.used_x() - 1e-6), n > pn)
            }
        };
        if replace {
            let now = Instant::now();
            let improved_at = match &*guard {
                Some(prev) if prev.layout.n() == n => prev.improved_at,
                _ => now,
            };
            self.best_n.store(n, Ordering::Relaxed);
            *guard = Some(SharedBest {
                layout,
                strategy: strategy.to_string(),
                improved_at,
            });
            drop(guard);
            if count_inc {
                self.events
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .push((now, n, strategy.to_string()));
            }
            self.cv.notify_all();
        }
    }

    /// Time since the best set count last improved, or `None` before the first layout.
    fn idle_for(&self) -> Option<Duration> {
        let guard = self.best.lock().unwrap_or_else(|e| e.into_inner());
        guard.as_ref().map(|b| b.improved_at.elapsed())
    }

    fn wait_for_baseline(&self, wait_end: Instant) {
        let mut guard = self.best.lock().unwrap_or_else(|e| e.into_inner());
        loop {
            if self.best_n.load(Ordering::Relaxed) > 0 {
                return;
            }
            let rem = wait_end.saturating_duration_since(Instant::now());
            if rem.is_zero() {
                return;
            }
            let (g, res) = self.cv.wait_timeout(guard, rem).unwrap();
            guard = g;
            if res.timed_out() {
                return;
            }
        }
    }

    #[cfg(test)]
    fn current_best(&self) -> Option<(usize, Vec<Placement>)> {
        let guard = self.best.lock().unwrap_or_else(|e| e.into_inner());
        guard
            .as_ref()
            .map(|b| (b.layout.n(), b.layout.placements().to_vec()))
    }

    fn current_best_verified(&self) -> Option<(VerifiedLayout, String)> {
        let guard = self.best.lock().unwrap_or_else(|e| e.into_inner());
        guard
            .as_ref()
            .map(|b| (b.layout.clone(), b.strategy.clone()))
    }
}

fn count_complete_sets(inst: &Instance, pl: &[Placement]) -> usize {
    if inst.pieces_per_set == 0 {
        return 0;
    }
    let mut counts = std::collections::HashMap::<usize, usize>::new();
    for p in pl {
        *counts.entry(p.set_id).or_insert(0) += 1;
    }
    counts
        .into_values()
        .filter(|&c| c == inst.pieces_per_set)
        .count()
}

fn fast_paired_baseline(
    inst: &Instance,
    pairs: &[PiecePair],
    variant: usize,
    mode: PlaceScoreMode,
    budget: Duration,
    rng: &mut ChaCha8Rng,
) -> Option<VerifiedLayout> {
    if pairs.is_empty() || inst.ub == 0 || budget.is_zero() {
        return None;
    }
    let deadline = Instant::now() + budget;
    let mut lo = 1usize;
    let mut hi = inst.ub;
    let mut best: Option<VerifiedLayout> = None;

    // Probe near 72% utilization first to bisect quickly in ~3-4 steps
    let first_guess = ((inst.ub as f64) * 0.72).round().clamp(1.0, inst.ub as f64) as usize;
    let mut probe = Some(first_guess);

    while lo <= hi && Instant::now() < deadline {
        let mid = probe.take().unwrap_or_else(|| (lo + hi) / 2);
        if mid < lo || mid > hi {
            continue;
        }
        let step_dl = deadline.min(Instant::now() + Duration::from_millis(550));
        let (pl, _u, ok) = warm_start_paired_raster_mode(
            inst,
            pairs,
            mid,
            inst.sheet.l,
            variant,
            mode,
            rng,
            step_dl,
        );
        if ok {
            let vl = VerifiedLayout::clean_strict(inst, &pl, G_SAFE);
            if vl.n() > 0 {
                let replace = best.as_ref().is_none_or(|b| {
                    vl.n() > b.n() || (vl.n() == b.n() && vl.used_x() < b.used_x() - 1e-6)
                });
                if replace {
                    best = Some(vl);
                }
            }
            lo = mid + 1;
        } else {
            hi = mid - 1;
        }
    }
    best
}

fn run_fast_baselines(
    inst: &Instance,
    pairs: &[PiecePair],
    deadline: Instant,
    shared: &PortfolioState,
    rng: &mut ChaCha8Rng,
) {
    let rem = deadline.saturating_duration_since(Instant::now());
    if rem.is_zero() || shared.best_n.load(Ordering::Relaxed) >= inst.ub {
        return;
    }
    // Run ALL 4 fast baselines quickly (<= 3.0s total)
    let step_cap = rem
        .mul_f64(0.24)
        .min(Duration::from_secs_f64(3.0))
        .div_f64(4.0);

    for &(mode, paired_lbl, raster_lbl) in &[
        (PlaceScoreMode::MinLeftHoriz, "paired_horiz", "raster_horiz"),
        (PlaceScoreMode::MinRight, "paired_raster", "raster_global_paired"),
    ] {
        if shared.best_n.load(Ordering::Relaxed) >= inst.ub || Instant::now() >= deadline {
            return;
        }
        let d_pair = step_cap.min(deadline.saturating_duration_since(Instant::now()));
        if !d_pair.is_zero() {
            if let Some(vl) = fast_paired_baseline(inst, pairs, 0, mode, d_pair, rng) {
                shared.submit(vl, paired_lbl);
            }
        }
        if shared.best_n.load(Ordering::Relaxed) >= inst.ub || Instant::now() >= deadline {
            return;
        }
        let d_rast = step_cap.min(deadline.saturating_duration_since(Instant::now()));
        if !d_rast.is_zero() {
            let (rpl, _ru) = warm_start_raster_mode(inst, 0, mode, rng, Instant::now() + d_rast);
            let vl = VerifiedLayout::clean_strict(inst, &rpl, G_SAFE);
            shared.submit(vl, raster_lbl);
        }
    }
}

fn build_append_one_set_seed(
    inst: &Instance,
    cur_vl: &VerifiedLayout,
    masks: &RasterMasks,
    mode: PlaceScoreMode,
    ml_weights: Option<&MlModelWeights>,
    deadline: Instant,
) -> Option<(Vec<Placement>, f64)> {
    if Instant::now() >= deadline || inst.pieces_per_set == 0 {
        return None;
    }
    let next_sid = cur_vl.n() + 1;
    let mut new_set: Vec<(usize, usize)> = Vec::with_capacity(inst.pieces_per_set);
    for (ti, pt) in inst.pieces.iter().enumerate() {
        for _ in 0..pt.quantity {
            new_set.push((next_sid, ti));
        }
    }
    let ap_mode = if let Some(ml) = ml_weights {
        let ranks = ml.rank_pieces(inst);
        let mut rank_pos = vec![0.0_f64; inst.pieces.len()];
        for (ti, score) in ranks {
            rank_pos[ti] = score;
        }
        new_set.sort_by(|&(_, a), &(_, b)| rank_pos[a].total_cmp(&rank_pos[b]).then_with(|| a.cmp(&b)));
        let grid = ml.score_anchor_grid(inst, cur_vl.placements());
        let top_k = (grid.len() / 5).max(1);
        let mean_gx = grid.iter().take(top_k).map(|c| c.0 as f64).sum::<f64>() / (top_k as f64);
        if mean_gx < 35.0 {
            PlaceScoreMode::MinLeftFree
        } else {
            PlaceScoreMode::MinLeftHoriz
        }
    } else {
        new_set.sort_by(|&(_, a), &(_, b)| {
            inst.pieces[b]
                .area
                .total_cmp(&inst.pieces[a].area)
                .then_with(|| a.cmp(&b))
        });
        mode
    };
    let (placed, unplaced) = place_partial_with_masks(
        inst,
        cur_vl.placements(),
        &new_set,
        inst.sheet.l * 1.45,
        ap_mode,
        masks,
        deadline,
    );
    if unplaced.is_empty() {
        let ux = compute_used_x(inst, &placed);
        Some((placed, ux))
    } else {
        None
    }
}

#[allow(clippy::too_many_arguments)]
fn run_sparrow_climb(
    inst: &Instance,
    pairs: &[PiecePair],
    lattices: &[Vec<TypeLattice>],
    masks: &RasterMasks,
    shapes: &[Shape],
    shared: &PortfolioState,
    mut cached_lat_seeds: Option<(usize, Vec<(Vec<Placement>, f64)>)>,
    mut extra_hint: Option<(usize, Vec<Placement>)>,
    worker_id: usize,
    deadline: Instant,
    base_seed: u64,
    handoff_stall: Option<(Duration, f64)>,
    ml_weights: Option<&MlModelWeights>,
) {
    let mut rng = ChaCha8Rng::seed_from_u64(base_seed);
    let mut round = 0usize;
    let mut empty_rounds = 0usize;
    let mut prev_target = 0usize;
    // Only non-empty lattice seed lists are cached. `lat_exhausted` marks a target whose
    // (deterministic) lattice search finished before its deadline with no seed.
    let mut lat_cache_by_target: Option<(usize, Vec<(Vec<Placement>, f64)>)> = None;
    let mut lat_exhausted: Option<usize> = None;

    while Instant::now() < deadline
        && shared.best_n.load(Ordering::Relaxed) < inst.ub
        && !shared.model_stopped.load(Ordering::Relaxed)
    {
        if shared.best_n.load(Ordering::Relaxed) == 0 {
            shared.wait_for_baseline(deadline.min(Instant::now() + Duration::from_millis(400)));
        }
        let cur_best = shared.best_n.load(Ordering::Relaxed);
        if cur_best >= inst.ub {
            break;
        }
        let target = cur_best + 1;
        if target != prev_target {
            prev_target = target;
            empty_rounds = 0;
        }
        let iter_start = Instant::now();
        let rem = deadline.saturating_duration_since(iter_start);
        if rem < Duration::from_millis(120) {
            break;
        }
        // Round 0 keeps the default seed recipe; retries for the same target draw a new
        // placement mode and pairing variant so they do not rebuild the same seeds.
        let (mode, variant) = if round == 0 {
            (PlaceScoreMode::MinLeftHoriz, worker_id % 2)
        } else {
            let modes = [
                PlaceScoreMode::MinLeftHoriz,
                PlaceScoreMode::MinLeftFree,
                PlaceScoreMode::MinRight,
            ];
            (modes[rng.gen_range(0..modes.len())], rng.gen_range(0..2))
        };

        let mut raw_seeds: Vec<(&'static str, Vec<Placement>, f64)> = Vec::new();

        // 1. Cached or newly generated lattice overhang seeds for `target`
        let lat_seeds = if let Some((_, s)) = cached_lat_seeds
            .take()
            .filter(|(ct, s)| *ct == target && !s.is_empty())
        {
            lat_cache_by_target = Some((target, s.clone()));
            s
        } else if let Some((_, s)) = lat_cache_by_target.as_ref().filter(|(ct, _)| *ct == target)
        {
            s.clone()
        } else if lat_exhausted == Some(target) {
            Vec::new()
        } else {
            let s_dl = deadline.min(Instant::now() + Duration::from_secs(10).min(rem.mul_f64(0.25)));
            let s = build_lattice_seeds_for_target(inst, lattices, masks, target, s_dl);
            if !s.is_empty() {
                lat_cache_by_target = Some((target, s.clone()));
            } else if Instant::now() < s_dl {
                lat_exhausted = Some(target);
            }
            s
        };
        for (pl, ux) in lat_seeds {
            raw_seeds.push(("lattice", pl, ux));
        }
        let lat_n = raw_seeds.len();

        // 2. Periodic overhang hint if >= target
        if let Some((hn, mut hpl)) = extra_hint.take() {
            if hn >= target {
                if hn > target {
                    hpl.retain(|p| p.set_id <= target);
                }
                if hpl.len() == target * inst.pieces_per_set {
                    let ux = compute_used_x(inst, &hpl);
                    raw_seeds.push(("periodic", hpl, ux));
                }
            }
        }

        // 3. Append-1-Set zero-overlap raster seed onto current verified best
        if Instant::now() < deadline {
            if let Some((cur_vl, _)) = shared.current_best_verified() {
                if cur_vl.n() == cur_best {
                    let ap_dl = deadline.min(Instant::now() + Duration::from_millis(1500));
                    if let Some((apl, aux)) =
                        build_append_one_set_seed(inst, &cur_vl, masks, mode, ml_weights, ap_dl)
                    {
                        raw_seeds.push(("append1", apl, aux));
                    }
                }
            }
        }

        // 4. Fresh Mixed Paired Raster seed
        if Instant::now() < deadline {
            let rp_dl = deadline.min(Instant::now() + Duration::from_millis(2000));
            let (rpl, _ru, ok) = warm_start_paired_raster_mode(
                inst,
                pairs,
                target,
                inst.sheet.l * 1.45,
                variant,
                mode,
                &mut rng,
                rp_dl,
            );
            if ok {
                let ux = compute_used_x(inst, &rpl);
                raw_seeds.push(("paired_raster", rpl, ux));
            }
        }

        for (lbl, _, _) in &raw_seeds[lat_n..] {
            shared.stats.add(lbl);
        }
        shared
            .stats
            .lattice
            .fetch_add(lat_n, Ordering::Relaxed);

        // Check for immediate zero-overlap `used_x <= L` win
        let mut instant_win = false;
        for (lbl, pl, ux) in &raw_seeds {
            if *ux <= inst.sheet.l + 1e-6 {
                let vl = certify_and_compact(inst, pl);
                if vl.n() >= target {
                    let strat = if *lbl == "lattice" {
                        "lattice_block"
                    } else {
                        "sparrow_compress"
                    };
                    shared.submit(vl, strat);
                    instant_win = true;
                    break;
                }
            }
        }
        if instant_win {
            round = 0;
            continue;
        }

        // Select up to 3 best distinct seeds within `1.25 * L`, preserving shortest lattice & best non-lattice
        let raw_n = raw_seeds.len();
        for (_, _, ux) in &raw_seeds {
            let r = *ux / inst.sheet.l;
            let b = [1.0, 1.015, 1.05, 1.15, 1.25]
                .iter()
                .position(|t| r <= *t)
                .unwrap_or(5);
            shared.stats.ux_buckets[b].fetch_add(1, Ordering::Relaxed);
            shared
                .stats
                .ux_min_inv
                .fetch_max(u64::MAX - (r * 1e6) as u64, Ordering::Relaxed);
        }
        let mut eligible: Vec<(&'static str, Vec<Placement>, f64)> = raw_seeds
            .into_iter()
            .filter(|(_, _, ux)| *ux <= inst.sheet.l * 1.25)
            .collect();
        let eligible_n = eligible.len();
        eligible.sort_by(|a, b| a.2.total_cmp(&b.2));

        let mut picked: Vec<(&'static str, Vec<Placement>, f64)> = Vec::new();
        let push_unique =
            |picked: &mut Vec<(&'static str, Vec<Placement>, f64)>,
             cand: (&'static str, Vec<Placement>, f64)| {
                if !picked
                    .iter()
                    .any(|(l, _, ux)| *l == cand.0 && (*ux - cand.2).abs() < 0.5)
                {
                    picked.push(cand);
                }
            };
        if let Some(first) = eligible.first().cloned() {
            push_unique(&mut picked, first);
        }
        if let Some(best_lat) = eligible.iter().find(|(l, _, _)| *l == "lattice").cloned() {
            push_unique(&mut picked, best_lat);
        }
        if let Some(best_non_lat) = eligible
            .iter()
            .find(|(l, _, ux)| *l != "lattice" && *ux <= inst.sheet.l * 1.22)
            .cloned()
        {
            push_unique(&mut picked, best_non_lat);
        }
        for cand in eligible {
            if picked.len() >= 3 {
                break;
            }
            push_unique(&mut picked, cand);
        }
        picked.truncate(3);
        shared
            .stats
            .too_long
            .fetch_add(raw_n - eligible_n, Ordering::Relaxed);
        shared
            .stats
            .filtered
            .fetch_add(eligible_n - picked.len(), Ordering::Relaxed);

        if picked.is_empty() {
            // Every generator gave up or exceeded `1.25 * L`: stop after 3 consecutive empty rounds
            // (or immediately if all generators returned in < 20ms).
            empty_rounds += 1;
            if iter_start.elapsed() < Duration::from_millis(20) || empty_rounds >= 3 {
                shared.stats.no_seeds.store(true, Ordering::Relaxed);
                break;
            }
            round += 1;
            continue;
        }
        empty_rounds = 0;

        // Early stop: the best seed for this target is still too long to compress and nothing
        // has improved for `stall`. Otherwise cap the round so it cannot outlast the stall window.
        let round_ux_min = picked
            .iter()
            .map(|(_, _, ux)| *ux / inst.sheet.l)
            .fold(f64::INFINITY, f64::min);
        let mut round_dl = deadline;
        if let (Some(stall), Some(idle)) = (shared.stall, shared.idle_for()) {
            if round_ux_min > STALL_MIN_UX {
                if idle >= stall {
                    break;
                }
                round_dl = round_dl.min(Instant::now() + (stall - idle));
            }
        }
        if let (Some((h_stall, h_ux)), Some(idle)) = (handoff_stall, shared.idle_for()) {
            if round_ux_min > h_ux {
                if idle >= h_stall {
                    break;
                }
                round_dl = round_dl.min(Instant::now() + (h_stall - idle));
            }
        }
        let deadline = round_dl;

        let rot = (worker_id + round) % picked.len();
        picked.rotate_left(rot);

        let mut won = false;
        for (si, (lbl, seed_pl, seed_ux)) in picked.iter().enumerate() {
            if Instant::now() >= deadline
                || shared.best_n.load(Ordering::Relaxed) >= target
                || shared.model_stopped.load(Ordering::Relaxed)
            {
                break;
            }
            if *seed_ux <= inst.sheet.l * 1.015 {
                let s1_dl = deadline.min(Instant::now() + Duration::from_millis(2200));
                let s1_seed: u64 = rng.gen();
                if let Some(vl_raw) = separate_placements_with_shapes(
                    inst, shapes, seed_pl, target, s1_dl, 110, 4, s1_seed,
                ) {
                    let vl = certify_and_compact(inst, vl_raw.placements());
                    let win_vl = if vl.n() >= vl_raw.n() { vl } else { vl_raw };
                    if win_vl.n() >= target {
                        let win_lbl = if *lbl == "lattice" {
                            "lattice_sep"
                        } else {
                            "sparrow_compress"
                        };
                        shared.submit(win_vl, win_lbl);
                        won = true;
                        break;
                    }
                }
            }
            if Instant::now() >= deadline
                || shared.best_n.load(Ordering::Relaxed) >= target
                || shared.model_stopped.load(Ordering::Relaxed)
            {
                break;
            }
            if *seed_ux <= inst.sheet.l * 1.045 {
                let st_dl = deadline.min(Instant::now() + Duration::from_millis(2400));
                let st_seed: u64 = rng.gen();
                if let Some(vl_raw) = tail_separate_placements_with_shapes(
                    inst, shapes, seed_pl, target, st_dl, st_seed,
                ) {
                    let vl = certify_and_compact(inst, vl_raw.placements());
                    let win_vl = if vl.n() >= vl_raw.n() { vl } else { vl_raw };
                    if win_vl.n() >= target {
                        let win_lbl = if *lbl == "lattice" {
                            "lattice_sep"
                        } else {
                            "sparrow_compress"
                        };
                        shared.submit(win_vl, win_lbl);
                        won = true;
                        break;
                    }
                }
            }
            if Instant::now() >= deadline
                || shared.best_n.load(Ordering::Relaxed) >= target
                || shared.model_stopped.load(Ordering::Relaxed)
            {
                break;
            }
            let rem_s = deadline.saturating_duration_since(Instant::now());
            let cap_s = if si == 0 && *seed_ux <= inst.sheet.l * 1.045 {
                if picked.len() <= 1 {
                    rem_s
                } else {
                    rem_s.mul_f64(0.72).min(Duration::from_secs(60))
                }
            } else {
                match si {
                    0 => rem_s.mul_f64(0.55).min(Duration::from_secs(40)),
                    1 => rem_s.mul_f64(0.65).min(Duration::from_secs(30)),
                    _ => rem_s,
                }
            };
            let comp_dl = deadline.min(Instant::now() + cap_s);
            let comp_seed: u64 = rng.gen();
            if let Some(vl_raw) =
                sparrow_compress_to_sheet(inst, shapes, seed_pl, target, comp_dl, comp_seed)
            {
                let vl = certify_and_compact(inst, vl_raw.placements());
                let win_vl = if vl.n() >= vl_raw.n() { vl } else { vl_raw };
                if win_vl.n() >= target {
                    shared.submit(win_vl, "sparrow_compress");
                    won = true;
                    break;
                }
            }
        }

        if won || shared.best_n.load(Ordering::Relaxed) > cur_best {
            round = 0;
        } else {
            round += 1;
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn try_ml_n0_warm_start(
    inst: &Instance,
    pairs: &[PiecePair],
    sep_shapes: &[Shape],
    ml: &MlModelWeights,
    deadline: Instant,
    shared: &PortfolioState,
    rng: &mut ChaCha8Rng,
    seed: u64,
) {
    let n0 = ml.predict_n0(inst);
    if n0 == 0 || shared.best_n.load(Ordering::Relaxed) >= n0 || Instant::now() >= deadline {
        return;
    }
    let ranks = ml.rank_pieces(inst);
    let span = ranks.last().map(|x| x.1).unwrap_or(0.5) - ranks.first().map(|x| x.1).unwrap_or(0.0);
    let ml_mode = if span > 0.25 {
        PlaceScoreMode::MinLeftFree
    } else {
        PlaceScoreMode::MinLeftHoriz
    };
    let r_dl = deadline.min(Instant::now() + Duration::from_millis(900));
    let (rpl, _ru, ok) = warm_start_paired_raster_mode(
        inst,
        pairs,
        n0,
        inst.sheet.l * 1.15,
        0,
        ml_mode,
        rng,
        r_dl,
    );
    if ok && !rpl.is_empty() {
        let ux = compute_used_x(inst, &rpl);
        if ux <= inst.sheet.l + 1e-6 {
            shared.submit(VerifiedLayout::clean_strict(inst, &rpl, G_SAFE), "ml_n0_raster");
        } else if ux <= inst.sheet.l * 1.05 && Instant::now() < deadline {
            let s_dl = deadline.min(Instant::now() + Duration::from_millis(1200));
            if let Some(vl) =
                sparrow_compress_to_sheet(inst, sep_shapes, &rpl, n0, s_dl, seed ^ 0xA1B2)
            {
                shared.submit(vl, "ml_n0_sparrow");
            }
        }
    }
}

fn repair_short_lattice_seed(
    inst: &Instance,
    shapes: &[Shape],
    candidate: &(Vec<Placement>, f64),
    target: usize,
    deadline: Instant,
    rng: &mut ChaCha8Rng,
) -> Option<VerifiedLayout> {
    let (seed, used_x) = candidate;
    let ratio = used_x / inst.sheet.l;
    let now = Instant::now();
    let remaining = deadline.saturating_duration_since(now);
    if ratio > 1.045 || remaining < Duration::from_millis(120) {
        return None;
    }
    if ratio <= 1.015 {
        let until = now + remaining.mul_f64(0.45).min(Duration::from_millis(220));
        if let Some(layout) =
            separate_placements_with_shapes(inst, shapes, seed, target, until, 110, 4, rng.gen())
        {
            return Some(layout);
        }
    }
    let now = Instant::now();
    let remaining = deadline.saturating_duration_since(now);
    if remaining < Duration::from_millis(100) {
        return None;
    }
    let until = now + remaining.min(Duration::from_millis(320));
    tail_separate_placements_with_shapes(inst, shapes, seed, target, until, rng.gen())
}

#[allow(clippy::too_many_arguments)]
fn run_single_thread(
    inst: &Instance,
    pairs: &[PiecePair],
    lattices: &[Vec<TypeLattice>],
    filler_masks: &RasterMasks,
    sep_shapes: &[Shape],
    cfg: &SolveConfig,
    deadline: Instant,
    shared: &PortfolioState,
    handoff_stall: Option<(Duration, f64)>,
    ml_weights: Option<&MlModelWeights>,
) {
    let mut rng = ChaCha8Rng::seed_from_u64(cfg.seed);

    // 1. All 4 Fast Paired + Global Raster baselines (<= 3.0s total)
    let phase_start = Instant::now();
    run_fast_baselines(inst, pairs, deadline, shared, &mut rng);

    shared.record_phase("raster_baselines", phase_start);

    if let Some(ml) = ml_weights {
        try_ml_n0_warm_start(inst, pairs, sep_shapes, ml, deadline, shared, &mut rng, cfg.seed);
    }

    if shared.best_n.load(Ordering::Relaxed) >= inst.ub
        || Instant::now() >= deadline
        || shared.model_stopped.load(Ordering::Relaxed)
    {
        return;
    }

    // 2. Fast zero-overlap double-lattice jumps (`<= 14s`), keeping overhang seeds for Sparrow
    let phase_start = Instant::now();
    let rem_lat = deadline.saturating_duration_since(phase_start);
    let short_search = cfg.time_limit_s <= 10.0 && rem_lat >= Duration::from_millis(1500);
    let repair_reserve = if short_search {
        rem_lat.mul_f64(0.22).min(Duration::from_millis(650))
    } else {
        Duration::ZERO
    };
    let lat_cap_s = std::env::var("NESTING_LAT_CAP_S")
        .ok()
        .and_then(|s| s.trim().parse::<f64>().ok())
        .unwrap_or(14.0)
        .max(0.5);
    let lat_dl = phase_start + rem_lat.saturating_sub(repair_reserve).min(Duration::from_secs_f64(lat_cap_s));
    let phase_cfg = crate::stop_model::PhaseConfig::from_env();
    let raster_n = shared.best_n.load(Ordering::Relaxed);
    if cfg.time_limit_s <= 10.0 {
        let start = Instant::now();
        try_lattice_jump(
            inst,
            lattices,
            filler_masks,
            shared.best_n.load(Ordering::Relaxed),
            lat_dl,
            |vl, lbl| shared.submit(vl, lbl),
        );
        shared.record_phase("lattice_jump", start);
    }

    let phase_start = Instant::now();
    let mut cached_lat = lattice_phase1_and_seeds(
        inst,
        lattices,
        filler_masks,
        shared.best_n.load(Ordering::Relaxed),
        lat_dl,
        phase_cfg.as_ref().map(|pc| (pc, cfg.time_limit_s, raster_n)),
        |vl, lbl| shared.submit(vl, lbl),
    );
    shared.record_phase("lattice_blocks", phase_start);

    if short_search {
        let phase_start = Instant::now();
        if let Some((target, candidate)) = cached_lat
            .as_ref()
            .and_then(|(n, seeds)| seeds.first().map(|seed| (*n, seed)))
        {
            if let Some(layout) =
                repair_short_lattice_seed(inst, sep_shapes, candidate, target, deadline, &mut rng)
            {
                shared.submit(layout, "lattice_sep");
                cached_lat = None;
            }
        }
        shared.record_phase("lattice_repair", phase_start);
    }

    if shared.best_n.load(Ordering::Relaxed) >= inst.ub
        || Instant::now() >= deadline
        || shared.model_stopped.load(Ordering::Relaxed)
    {
        return;
    }

    // 3. Quick Periodic m=2 probe ONLY on moderate-type instances (`<= 8` types, `<= 3.5s`)
    let phase_start = Instant::now();
    let mut periodic_hint: Option<(usize, Vec<Placement>)> = None;
    if inst.pieces.len() <= 8 && 2 * inst.pieces_per_set <= 48 && inst.ub >= 4 {
        let rem2 = deadline.saturating_duration_since(Instant::now());
        let p2_dur = rem2.mul_f64(0.08).min(Duration::from_secs_f64(3.5));
        if let Some(pres) = periodic_warm_start_v2(inst, pairs, 2, p2_dur, &mut rng) {
            shared.submit(
                VerifiedLayout::clean_strict(inst, &pres.tiled, G_SAFE),
                "periodic_m2_v2",
            );
            let over = count_complete_sets(inst, &pres.overhang_seed);
            if over > shared.best_n.load(Ordering::Relaxed) {
                periodic_hint = Some((over, pres.overhang_seed));
            }
        }
    }

    shared.record_phase("periodic_probe", phase_start);

    if shared.best_n.load(Ordering::Relaxed) >= inst.ub
        || Instant::now() >= deadline
        || shared.model_stopped.load(Ordering::Relaxed)
    {
        return;
    }

    // 4. Multi-seed continuous Sparrow wall-only compression with all remaining budget (~75-80s)
    let phase_start = Instant::now();
    run_sparrow_climb(
        inst,
        pairs,
        lattices,
        filler_masks,
        sep_shapes,
        shared,
        cached_lat,
        periodic_hint,
        0,
        deadline,
        cfg.seed ^ 0x5EED_C11B,
        handoff_stall,
        ml_weights,
    );
    shared.record_phase("climb_and_compress", phase_start);
}

pub fn solve(inst: &Instance, cfg: &SolveConfig) -> SolveResult {
    solve_with_options(inst, cfg, None)
}

pub fn solve_with_options(
    inst: &Instance,
    cfg: &SolveConfig,
    ml_weights: Option<&MlModelWeights>,
) -> SolveResult {
    solve_with_options_from(inst, cfg, ml_weights, Instant::now())
}

/// Run with an outer start time so reading the input counts against short CLI budgets.
pub fn solve_with_options_from(
    inst: &Instance,
    cfg: &SolveConfig,
    ml_weights: Option<&MlModelWeights>,
    started_at: Instant,
) -> SolveResult {
    let t0 = Instant::now();
    let deadline = if cfg.time_limit_s <= 10.0 {
        // Reserve time for writing the result and for work outside deadline checks.
        started_at + Duration::from_secs_f64((cfg.time_limit_s - 0.30).max(0.0))
    } else {
        let usable = (cfg.time_limit_s - 2.0).max(cfg.time_limit_s * 0.6).max(0.15);
        t0 + Duration::from_secs_f64(usable)
    };
    if inst.ub == 0 || Instant::now() >= deadline {
        let (empty, rep, _) = VerifiedLayout::clean_strict(inst, &[], 1.0).into_parts();
        return SolveResult {
            placements: empty,
            report: rep,
            ub: 0,
            elapsed_s: t0.elapsed().as_secs_f64(),
            winning_strategy: "infeasible".to_string(),
        };
    }

    let total_dur = deadline.saturating_duration_since(Instant::now());
    let shared = PortfolioState::new(cfg.stall_s);
    let phase_start = Instant::now();
    let pairs =
        discover_interlocking_pairs_with_ml(inst, Duration::from_millis(250).min(total_dur), ml_weights);
    shared.record_phase("pair_discovery", phase_start);
    let phase_start = Instant::now();
    let lattice_budget = Duration::from_millis(5500)
        .min(total_dur.mul_f64(0.08))
        .min(deadline.saturating_duration_since(phase_start));
    let lattices = discover_type_lattices(inst, lattice_budget);
    shared.record_phase("lattice_discovery", phase_start);
    let phase_start = Instant::now();
    let extra_angles: Vec<Vec<f64>> = lattices
        .iter()
        .map(|tl| {
            if let Some(best_lat) = tl.first() {
                if let Some(&(a0, _, _)) = best_lat.even_col.first() {
                    return vec![
                        a0,
                        (a0 + std::f64::consts::PI).rem_euclid(std::f64::consts::TAU),
                    ];
                }
            }
            Vec::new()
        })
        .collect();
    let filler_masks = build_filler_masks_with_extra_angles(inst, &extra_angles);
    let sep_shapes = build_shapes_with_extra_angles(inst, &extra_angles);
    shared.record_phase("mask_and_shape_build", phase_start);
    let threads = cfg.effective_threads();
    let sparrow_bin = resolve_sparrow_bin(cfg.sparrow_bin.as_deref());
    let use_sparrow_block =
        should_run_sparrow_block(inst, cfg.sparrow_mode, sparrow_bin.as_deref());
    let stop_cfg = crate::stop_model::StopConfig::from_env();
    let stop_done = AtomicBool::new(false);

    // A panic in any search worker must not lose the best layout found so far: the shared
    // state is read after the search whether or not it unwound.
    let search = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
    std::thread::scope(|stop_scope| {
        let _monitor = stop_cfg.as_ref().map(|sc| {
            let done_ref = &stop_done;
            let shared_ref = &shared;
            stop_scope.spawn(move || {
                run_stop_monitor(inst, cfg, sc, t0, deadline, done_ref, shared_ref)
            })
        });
    if threads <= 1 {
        if let (true, Some(bin)) = (use_sparrow_block, sparrow_bin.as_deref()) {
            // Uninterrupted Stage 1: runs to completion on <= 1.055 L seeds, only handing off early
            // when stuck on > 1.055 L seeds for >= 22s.
            run_single_thread(
                inst,
                &pairs,
                &lattices,
                &filler_masks,
                &sep_shapes,
                cfg,
                deadline,
                &shared,
                Some((Duration::from_secs(22), 1.055)),
                ml_weights,
            );
            if shared.best_n.load(Ordering::Relaxed) < inst.ub && Instant::now() < deadline {
                run_sparrow_block(
                    inst,
                    &filler_masks,
                    &sep_shapes,
                    bin,
                    1,
                    cfg.seed,
                    deadline,
                    |vl, lbl| shared.submit(vl, lbl),
                    || shared.best_n.load(Ordering::Relaxed),
                );
            }
            if shared.best_n.load(Ordering::Relaxed) < inst.ub
                && deadline.saturating_duration_since(Instant::now()) >= Duration::from_secs(4)
            {
                run_sparrow_climb(
                    inst,
                    &pairs,
                    &lattices,
                    &filler_masks,
                    &sep_shapes,
                    &shared,
                    None,
                    None,
                    0,
                    deadline,
                    cfg.seed ^ 0x5EED_C123,
                    None,
                    ml_weights,
                );
            }
        } else {
            run_single_thread(
                inst,
                &pairs,
                &lattices,
                &filler_masks,
                &sep_shapes,
                cfg,
                deadline,
                &shared,
                None,
                ml_weights,
            );
        }
    } else if let Ok(pool) = rayon::ThreadPoolBuilder::new().num_threads(threads).build() {
        let pairs_ref = &pairs;
        let lat_ref = &lattices;
        let masks_ref = &filler_masks;
        let shapes_ref = &sep_shapes;
        let shared_ref = &shared;
        let sparrow_bin_ref = sparrow_bin.as_deref();
        pool.install(|| {
            rayon::scope(|s| {
                for wid in 0..threads {
                    s.spawn(move |_| {
                        let worker_seed = cfg
                            .seed
                            .wrapping_add((wid as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15));
                        let mut rng = ChaCha8Rng::seed_from_u64(worker_seed);
                        let rem = deadline.saturating_duration_since(Instant::now());
                        if rem.is_zero() {
                            return;
                        }

                        if use_sparrow_block && wid == threads - 1 {
                            if let Some(bin) = sparrow_bin_ref {
                                run_sparrow_block(
                                    inst,
                                    masks_ref,
                                    shapes_ref,
                                    bin,
                                    1,
                                    worker_seed,
                                    deadline,
                                    |vl, lbl| shared_ref.submit(vl, lbl),
                                    || shared_ref.best_n.load(Ordering::Relaxed),
                                );
                                if shared_ref.best_n.load(Ordering::Relaxed) < inst.ub
                                    && deadline.saturating_duration_since(Instant::now())
                                        >= Duration::from_secs(4)
                                {
                                    run_sparrow_climb(
                                        inst,
                                        pairs_ref,
                                        lat_ref,
                                        masks_ref,
                                        shapes_ref,
                                        shared_ref,
                                        None,
                                        None,
                                        wid,
                                        deadline,
                                        worker_seed ^ 0x5EED_C123,
                                        None,
                                        ml_weights,
                                    );
                                }
                            }
                            return;
                        }

                        match wid {
                            0 => {
                                // Worker 0: Fast Baselines -> Double-Lattice Phase 1 -> Sparrow Climb (priority 0: Lattice)
                                run_fast_baselines(inst, pairs_ref, deadline, shared_ref, &mut rng);
                                if let Some(ml) = ml_weights {
                                    try_ml_n0_warm_start(
                                        inst,
                                        pairs_ref,
                                        shapes_ref,
                                        ml,
                                        deadline,
                                        shared_ref,
                                        &mut rng,
                                        worker_seed,
                                    );
                                }
                                let rem0 = deadline.saturating_duration_since(Instant::now());
                                let lat_dl =
                                    deadline.min(Instant::now() + rem0.min(Duration::from_secs(14)));
                                let cached_lat = lattice_phase1_and_seeds(
                                    inst,
                                    lat_ref,
                                    masks_ref,
                                    shared_ref.best_n.load(Ordering::Relaxed),
                                    lat_dl,
                                    None,
                                    |vl, lbl| shared_ref.submit(vl, lbl),
                                );
                                run_sparrow_climb(
                                    inst,
                                    pairs_ref,
                                    lat_ref,
                                    masks_ref,
                                    shapes_ref,
                                    shared_ref,
                                    cached_lat,
                                    None,
                                    0,
                                    deadline,
                                    worker_seed ^ 0x5EED_C11B,
                                    None,
                                    ml_weights,
                                );
                            }
                            1 => {
                                // Worker 1: Periodic m=2 (<= 7s) -> Sparrow Climb (priority 1: Periodic/Append-1)
                                let mut hint: Option<(usize, Vec<Placement>)> = None;
                                let p2_dur = rem.mul_f64(0.18).min(Duration::from_secs(7));
                                if let Some(pres2) =
                                    periodic_warm_start_v2(inst, pairs_ref, 2, p2_dur, &mut rng)
                                {
                                    shared_ref.submit(
                                        VerifiedLayout::clean_strict(inst, &pres2.tiled, G_SAFE),
                                        "periodic_m2_v3",
                                    );
                                    let over2 = count_complete_sets(inst, &pres2.overhang_seed);
                                    if over2 > shared_ref.best_n.load(Ordering::Relaxed) {
                                        hint = Some((over2, pres2.overhang_seed));
                                    }
                                }
                                run_sparrow_climb(
                                    inst,
                                    pairs_ref,
                                    lat_ref,
                                    masks_ref,
                                    shapes_ref,
                                    shared_ref,
                                    None,
                                    hint,
                                    1,
                                    deadline,
                                    worker_seed ^ 0x5EED_C11B,
                                    None,
                                    ml_weights,
                                );
                            }
                            2 => {
                                // Worker 2: Wait for baseline -> Sparrow Climb (priority 2: Mixed Paired Raster)
                                let wait_end =
                                    deadline.min(Instant::now() + Duration::from_millis(1000));
                                shared_ref.wait_for_baseline(wait_end);
                                run_sparrow_climb(
                                    inst,
                                    pairs_ref,
                                    lat_ref,
                                    masks_ref,
                                    shapes_ref,
                                    shared_ref,
                                    None,
                                    None,
                                    2,
                                    deadline,
                                    worker_seed ^ 0x5EED_C11B,
                                    None,
                                    ml_weights,
                                );
                            }
                            w => {
                                // Worker 3+: Periodic m=1/m=3 (<= 6s) -> Sparrow Climb (priority wid)
                                let mut hint: Option<(usize, Vec<Placement>)> = None;
                                let p_dur = rem.mul_f64(0.16).min(Duration::from_secs(6));
                                let m = if w == 3 && 3 * inst.pieces_per_set <= 120 {
                                    3
                                } else {
                                    1
                                };
                                if let Some(pres) =
                                    periodic_warm_start_v2(inst, pairs_ref, m, p_dur, &mut rng)
                                {
                                    shared_ref.submit(
                                        VerifiedLayout::clean_strict(inst, &pres.tiled, G_SAFE),
                                        if m == 3 {
                                            "periodic_m3_v3"
                                        } else {
                                            "periodic_m1_v3"
                                        },
                                    );
                                    let over = count_complete_sets(inst, &pres.overhang_seed);
                                    if over > shared_ref.best_n.load(Ordering::Relaxed) {
                                        hint = Some((over, pres.overhang_seed));
                                    }
                                }
                                run_sparrow_climb(
                                    inst,
                                    pairs_ref,
                                    lat_ref,
                                    masks_ref,
                                    shapes_ref,
                                    shared_ref,
                                    None,
                                    hint,
                                    w,
                                    deadline,
                                    worker_seed ^ 0x5EED_C11B,
                                    None,
                                    ml_weights,
                                );
                            }
                        }
                    });
                }
            });
        });
    } else {
        run_single_thread(
            inst,
            &pairs,
            &lattices,
            &filler_masks,
            &sep_shapes,
            cfg,
            deadline,
            &shared,
            None,
            ml_weights,
        );
    }
    stop_done.store(true, Ordering::Relaxed);
    });
    }));
    if search.is_err() {
        eprintln!("warning: search panicked, returning the best layout found before the panic");
    }

    if shared.phase_log {
        log_stop(inst, cfg, t0, deadline, &shared);
    }

    let winner = shared.best.into_inner().unwrap_or_else(|e| e.into_inner());
    let ((placements, report, _used_x), winning_strategy) = match winner {
        Some(b) => (b.layout.into_parts(), b.strategy),
        None => (
            VerifiedLayout::clean_strict(inst, &[], 1.0).into_parts(),
            "infeasible".to_string(),
        ),
    };

    SolveResult {
        placements,
        report,
        ub: inst.ub,
        elapsed_s: t0.elapsed().as_secs_f64(),
        winning_strategy,
    }
}

/// Evaluates the learned stop model every 0.5 s (t = 1.0, 1.5, ...) until the search ends.
fn run_stop_monitor(
    inst: &Instance,
    cfg: &SolveConfig,
    sc: &crate::stop_model::StopConfig,
    t0: Instant,
    deadline: Instant,
    done: &AtomicBool,
    shared: &PortfolioState,
) {
    let area_m2 = inst.set_area / 1e6;
    let mut crossed: Vec<Option<(f64, usize, f64)>> = vec![None; sc.thresholds.len()];
    let mut next = 1.0f64;
    while !done.load(Ordering::Relaxed) {
        let el = t0.elapsed().as_secs_f64();
        if el < next {
            std::thread::sleep(Duration::from_secs_f64((next - el).min(0.05)));
            continue;
        }
        let t = next;
        next += 0.5;
        if shared.best_n.load(Ordering::Relaxed) >= inst.ub {
            continue;
        }
        let ev: Vec<(f64, usize)> = shared
            .events
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .map(|(i, n, _)| (i.saturating_duration_since(t0).as_secs_f64(), *n))
            .collect();
        let x = crate::stop_model::features(
            t,
            &ev,
            inst.ub,
            inst.pieces.len(),
            inst.pieces_per_set,
            area_m2,
        );
        let p = sc.model.prob(&x);
        let mut changed = false;
        for (j, &thr) in sc.thresholds.iter().enumerate() {
            if crossed[j].is_none() && p < thr {
                crossed[j] = Some((t, x[1] as usize, el));
                changed = true;
            }
        }
        if changed {
            *shared.model_log.lock().unwrap_or_else(|e| e.into_inner()) = sc
                .thresholds
                .iter()
                .zip(&crossed)
                .map(|(thr, c)| match c {
                    Some((t, n, wall)) => {
                        serde_json::json!([thr, t, n, (wall * 1000.0).round() / 1000.0])
                    }
                    None => serde_json::json!([thr, null, null, null]),
                })
                .collect();
        }
        if crossed[0].is_some() {
            if sc.exit {
                shared.model_stopped.store(true, Ordering::Relaxed);
                let text = {
                    let guard = shared.best.lock().unwrap_or_else(|e| e.into_inner());
                    guard
                        .as_ref()
                        .map(|b| crate::model::to_json_text(inst, b.layout.placements()))
                };
                if let (Some(text), Some(out)) = (text, sc.out.as_ref()) {
                    if let Some(parent) = std::path::Path::new(out).parent() {
                        let _ = std::fs::create_dir_all(parent);
                    }
                    if let Err(e) = std::fs::write(out, text) {
                        eprintln!("warning: early stop could not write {out}: {e}");
                        shared.model_stopped.store(false, Ordering::Relaxed);
                        continue;
                    }
                    if std::env::var_os("NESTING_LOG").is_some_and(|v| v == "1") {
                        log_stop(inst, cfg, t0, deadline, shared);
                    }
                    std::process::exit(0);
                }
                shared.model_stopped.store(false, Ordering::Relaxed);
            } else if sc.stop {
                shared.model_stopped.store(true, Ordering::Relaxed);
                break;
            }
        }
    }
}

/// Print one `NLOG {json}` line to stderr describing why the search ended.
fn log_stop(
    inst: &Instance,
    cfg: &SolveConfig,
    t0: Instant,
    deadline: Instant,
    shared: &PortfolioState,
) {
    let now = Instant::now();
    let n = shared.best_n.load(Ordering::Relaxed);
    let st = &shared.stats;
    let stop_reason = if shared.model_stopped.load(Ordering::Relaxed) {
        "model"
    } else if n >= inst.ub {
        "reached_n_max"
    } else if st.no_seeds.load(Ordering::Relaxed) {
        "no_seeds"
    } else if deadline.saturating_duration_since(now) < Duration::from_millis(500) {
        "deadline"
    } else {
        "stall"
    };
    let (strategy, last_improve_s) = match &*shared.best.lock().unwrap_or_else(|e| e.into_inner()) {
        Some(b) => (
            b.strategy.clone(),
            b.improved_at.saturating_duration_since(t0).as_secs_f64(),
        ),
        None => ("infeasible".to_string(), 0.0),
    };
    let ld = |c: &AtomicUsize| c.load(Ordering::Relaxed);
    let ux_min = match st.ux_min_inv.load(Ordering::Relaxed) {
        0 => serde_json::Value::Null,
        m => serde_json::json!((u64::MAX - m) as f64 / 1e6),
    };
    let first_layout_s = shared
        .events
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .iter()
        .map(|(when, _, _)| when.saturating_duration_since(t0).as_secs_f64())
        .min_by(f64::total_cmp);
    let line = serde_json::json!({
        "n": n,
        "first_layout_s": first_layout_s,
        "phases": *shared.phases.lock().unwrap_or_else(|e| e.into_inner()),
        "n_max": inst.ub,
        "ub_area": (inst.sheet.l * inst.sheet.w / inst.set_area).floor() as usize,
        "missing": inst.ub.saturating_sub(n),
        "strategy": strategy,
        "stop_reason": stop_reason,
        "time_left_s": (cfg.time_limit_s - now.duration_since(t0).as_secs_f64()),
        "last_improve_s": last_improve_s,
        "seeds": {
            "lattice": ld(&st.lattice),
            "periodic": ld(&st.periodic),
            "append1": ld(&st.append1),
            "paired_raster": ld(&st.paired_raster),
            "too_long": ld(&st.too_long),
            "filtered": ld(&st.filtered),
        },
        "ux_buckets": st.ux_buckets.iter().map(ld).collect::<Vec<_>>(),
        "ux_min": ux_min,
        "model_stop": *shared.model_log.lock().unwrap_or_else(|e| e.into_inner()),
    });
    eprintln!("NLOG {line}");
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::parse_instance;
    use crate::verify::verify_placements;

    #[test]
    fn test_repeated_single_thread_solves_reach_upper_bound_with_valid_layouts() {
        let inst = parse_instance(
            r#"{"L":6000,"W":1500,"pieces":[{"id":"P","quantity":1,"vertices":[[0,0],[2900,0],[2900,1500],[0,1500]]}]}"#,
        )
        .unwrap();
        let cfg = SolveConfig {
            time_limit_s: 5.0,
            threads: Some(1),
            seed: 0,
            stall_s: None,
            ..SolveConfig::default()
        };
        for _ in 0..2 {
            let result = solve(&inst, &cfg);
            assert_eq!(result.ub, 2);
            assert_eq!(result.report.n, 2);
            assert!(result.report.valid && result.report.bad_sets.is_empty());

            let verified = verify_placements(&inst, &result.placements, G_SAFE, 0.0);
            assert_eq!(verified.n, 2);
            assert!(verified.valid && verified.bad_sets.is_empty());
        }
    }

    #[test]
    fn test_solve_multithread_portfolio_produces_strict_valid() {
        let inst = parse_instance(
            r#"{"L":6000,"W":1500,"pieces":[
                {"id":"C1","quantity":2,"radius":350},
                {"id":"R","quantity":2,"vertices":[[0,0],[300,0],[300,120],[0,120]]}
            ]}"#,
        )
        .unwrap();
        let cfg = SolveConfig {
            time_limit_s: 3.0,
            threads: Some(2),
            seed: 42,
            stall_s: None,
            ..SolveConfig::default()
        };
        let res = solve(&inst, &cfg);
        let rep = verify_placements(&inst, &res.placements, G_SAFE, 0.0);
        assert!(rep.valid && rep.bad_sets.is_empty() && rep.n >= 2);
    }

    #[test]
    fn test_v2_portfolio_beats_naive_blf_and_stays_strict_valid() {
        let inst = parse_instance(
            r#"{"L":600,"W":204,"pieces":[{"id":"T","quantity":2,"vertices":[[0,0],[150,0],[0,130]]}]}"#,
        )
        .unwrap();
        let cfg = SolveConfig {
            time_limit_s: 6.0,
            threads: Some(2),
            seed: 7,
            stall_s: None,
            ..SolveConfig::default()
        };
        let res = solve(&inst, &cfg);
        assert!(res.report.valid && res.report.bad_sets.is_empty());
        assert!(
            res.report.n >= 3,
            "expected >= 3 interlocking sets, got {}",
            res.report.n
        );
    }

    #[test]
    fn test_portfolio_rejects_unverified_overlapping_and_preserves_best() {
        let inst = parse_instance(
            r#"{"L":250,"W":105,"pieces":[{"id":"S","quantity":1,"vertices":[[0,0],[100,0],[100,100],[0,100]]}]}"#,
        )
        .unwrap();
        let valid_2 = vec![
            Placement { set_id: 1, type_idx: 0, angle: 0.0, cx: 50.0, cy: 52.5 },
            Placement { set_id: 2, type_idx: 0, angle: 0.0, cx: 152.0, cy: 52.5 },
        ];
        let overlapping_3 = vec![
            Placement { set_id: 1, type_idx: 0, angle: 0.0, cx: 50.0, cy: 52.5 },
            Placement { set_id: 2, type_idx: 0, angle: 0.0, cx: 60.0, cy: 52.5 },
            Placement { set_id: 3, type_idx: 0, angle: 0.0, cx: 70.0, cy: 52.5 },
        ];

        let shared = PortfolioState::new(None);
        shared.submit(VerifiedLayout::clean_strict(&inst, &valid_2, G_SAFE), "valid_seed");
        assert_eq!(shared.best_n.load(Ordering::Relaxed), 2);

        // Attempt to submit overlapping 3-set raw layout via VerifiedLayout::clean_strict
        shared.submit(
            VerifiedLayout::clean_strict(&inst, &overlapping_3, G_SAFE),
            "bad_proxy",
        );
        assert_eq!(shared.best_n.load(Ordering::Relaxed), 2);
        let cur = shared.current_best().unwrap();
        assert_eq!(cur.0, 2);
        assert_eq!(verify_placements(&inst, &cur.1, G_SAFE, 0.0).n, 2);
    }
}
