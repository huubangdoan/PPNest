//! Periodic Interlocking Tiling v2: pairs + proxy cylinder shrink + exact polish + optimal seam unroll + overhang seed.

use std::time::{Duration, Instant};

use rand::Rng;
use rand_chacha::ChaCha8Rng;

use crate::collision::{CollisionEngine, PairWeights, G_SAFE};
use crate::geom::{compute_aabb, transform_points};
use crate::model::{AnglePolicy, Instance, Placement};
use crate::overlap::separate;
use crate::pairs::PiecePair;
use crate::raster::{
    fill_tail_raster, global_big_first_order, per_set_order, raster_blf_with_mode, select_angles,
    warm_start_paired_raster_mode, PlaceScoreMode, RasterMasks, RASTER_CELL,
};
use crate::verify::clean_placements;

#[derive(Clone, Debug)]
pub struct PeriodicResult {
    pub tiled: Vec<Placement>,
    pub overhang_seed: Vec<Placement>,
}

/// Choose cut position `x_cut ∈ [0, period)` minimizing unrolled unit span `[0, unit_span]`.
pub fn optimal_seam_unroll(inst: &Instance, block: &[Placement], period: f64) -> (Vec<Placement>, f64) {
    if block.is_empty() || period <= 1e-6 {
        return (block.to_vec(), 0.0);
    }

    // Precompute local X extents [lx_min, lx_max] around each piece's base `cx0 = cx mod period`
    struct SpanItem {
        cx0: f64,
        lx_min: f64,
        lx_max: f64,
    }
    let mut v = Vec::new();
    let mut items = Vec::with_capacity(block.len());
    let mut cuts: Vec<f64> = (0..96).map(|k| (k as f64) * period / 96.0).collect();

    for p in block {
        let cx0 = p.cx.rem_euclid(period);
        let pt = &inst.pieces[p.type_idx];
        let (b0, b1) = if let Some(r) = pt.circle_radius() {
            (-r, r)
        } else {
            transform_points(&pt.clean_local, p.angle, 0.0, 0.0, &mut v);
            let b = compute_aabb(&v);
            (b.min_x, b.max_x)
        };
        cuts.push((cx0 + b0).rem_euclid(period));
        cuts.push(((cx0 + b0) - 1e-3).rem_euclid(period));
        cuts.push((cx0 + b1 + 1e-3).rem_euclid(period));
        items.push(SpanItem {
            cx0,
            lx_min: b0,
            lx_max: b1,
        });
    }

    let mut best_cut = 0.0_f64;
    let mut best_span = f64::INFINITY;
    let mut best_min_x = 0.0_f64;

    for &cut in &cuts {
        let mut min_x = f64::INFINITY;
        let mut max_x = f64::NEG_INFINITY;
        for it in &items {
            let cx_s = cut + (it.cx0 - cut).rem_euclid(period);
            min_x = min_x.min(cx_s + it.lx_min);
            max_x = max_x.max(cx_s + it.lx_max);
        }
        let span = max_x - min_x;
        if span < best_span - 1e-9 {
            best_span = span;
            best_cut = cut;
            best_min_x = min_x;
        }
    }

    let mut out = Vec::with_capacity(block.len());
    for (p, it) in block.iter().zip(items.iter()) {
        let cx_s = best_cut + (it.cx0 - best_cut).rem_euclid(period) - best_min_x;
        out.push(Placement { cx: cx_s, ..*p });
    }
    (out, best_span.max(0.0))
}

/// Pair-aware Periodic Interlocking Tiling v2 with Proxy compression, Exact polish,
/// Optimal Seam Cut, and Overhang Seed handoff into Strip-Shrink.
pub fn periodic_warm_start_v2(
    inst: &Instance,
    pairs: &[PiecePair],
    m: usize,
    budget: Duration,
    rng: &mut ChaCha8Rng,
) -> Option<PeriodicResult> {
    if !inst.sheet.obstacles.is_empty()
        || m == 0
        || inst.ub < 2 * m
        || m * inst.pieces_per_set > 130
        || budget.is_zero()
    {
        return None;
    }

    let deadline = Instant::now() + budget;
    let max_min_dim = (m as f64 * inst.set_area / inst.sheet.w).max(1.0);
    let seed_budget = budget.mul_f64(0.22).min(Duration::from_secs_f64(2.4));
    let seed_end = Instant::now() + seed_budget;
    let l_wide = inst.sheet.l.max(max_min_dim * 2.5);
    let expected_cnt = m * inst.pieces_per_set;

    // Phase 0: 4 diverse seeds (MinLeftHoriz paired & unpaired, MinLeftFree paired, MinRight paired), pick smallest span s0
    let mut best_seed: Option<(Vec<Placement>, f64)> = None;
    let record_seed = |best: &mut Option<(Vec<Placement>, f64)>, cand: (Vec<Placement>, f64, bool)| {
        if cand.2 && cand.0.len() == expected_cnt && cand.1 > 0.0 && best.as_ref().is_none_or(|b| cand.1 < b.1) {
            *best = Some((cand.0, cand.1));
        }
    };
    let angs_horiz: Vec<Vec<f64>> = inst
        .pieces
        .iter()
        .map(|pt| select_angles(pt, 16, true))
        .collect();
    let masks_horiz = RasterMasks::build_with_cell(inst, &angs_horiz, RASTER_CELL);

    if !pairs.is_empty() && Instant::now() < seed_end {
        let s_dl = seed_end.min(Instant::now() + Duration::from_millis(650));
        let c = warm_start_paired_raster_mode(
            inst,
            pairs,
            m,
            l_wide,
            0,
            PlaceScoreMode::MinLeftHoriz,
            rng,
            s_dl,
        );
        record_seed(&mut best_seed, c);
    }
    if Instant::now() < seed_end {
        let rem_s = seed_end.saturating_duration_since(Instant::now());
        if rem_s >= Duration::from_millis(60) {
            let s_dl = seed_end.min(Instant::now() + rem_s.min(Duration::from_millis(650)));
            let c = raster_blf_with_mode(
                inst,
                &global_big_first_order(inst, m),
                &masks_horiz,
                l_wide,
                &[],
                PlaceScoreMode::MinLeftHoriz,
                None,
                s_dl,
            );
            record_seed(&mut best_seed, c);
        }
    }
    if !pairs.is_empty() {
        for &(v, mode) in &[(2usize, PlaceScoreMode::MinLeftFree), (0usize, PlaceScoreMode::MinRight)] {
            let rem_s = seed_end.saturating_duration_since(Instant::now());
            if rem_s < Duration::from_millis(60) {
                break;
            }
            let s_dl = seed_end.min(Instant::now() + rem_s.min(Duration::from_millis(650)));
            let c = warm_start_paired_raster_mode(inst, pairs, m, l_wide, v, mode, rng, s_dl);
            record_seed(&mut best_seed, c);
        }
    }
    if best_seed.is_none() && Instant::now() < deadline {
        let s_dl = deadline.min(Instant::now() + Duration::from_millis(850));
        let c = raster_blf_with_mode(
            inst,
            &per_set_order(inst, m),
            &masks_horiz,
            l_wide,
            &[],
            PlaceScoreMode::MinLeftHoriz,
            None,
            s_dl,
        );
        record_seed(&mut best_seed, c);
    }
    let (block0, s0) = best_seed?;

    let exact_p = s0 + G_SAFE + 0.5;
    let mut exact_block = block0;
    let mut weights = PairWeights::new(exact_block.len());
    {
        let mut eng0 = CollisionEngine::new(inst, exact_block.len() + 4, exact_p, Some(exact_p));
        for &p in &exact_block {
            eng0.add_piece(p);
        }
        if !separate(
            &mut eng0,
            &mut weights,
            deadline.min(Instant::now() + Duration::from_millis(400)),
            rng,
        ) {
            return None;
        }
        exact_block = eng0.placements();
        weights.decay_all(0.55);
    }

    let mut best_p = exact_p;
    let mut best_block = exact_block.clone();
    let mut lo_fail = max_min_dim * 0.94;
    let tail_reserve = budget.mul_f64(0.14).min(Duration::from_secs_f64(1.6));
    let compress_deadline = deadline
        .checked_sub(tail_reserve)
        .unwrap_or(deadline);

    let try_period = |use_proxy: bool,
                      block: &[Placement],
                      cur_p: f64,
                      p_try: f64,
                      step_dur: Duration,
                      perturb: bool,
                      weights_in: &mut PairWeights,
                      rng: &mut ChaCha8Rng|
     -> Option<Vec<Placement>> {
        let scale = p_try / cur_p;
        let mut eng = if use_proxy {
            CollisionEngine::new_proxy(inst, block.len() + 4, p_try, Some(p_try))
        } else {
            CollisionEngine::new(inst, block.len() + 4, p_try, Some(p_try))
        };
        for &p in block {
            let mut a = p.angle;
            let mut cx = (p.cx * scale).rem_euclid(p_try);
            let mut cy = p.cy;
            if perturb && rng.gen::<f64>() < 0.25 {
                let pt = &inst.pieces[p.type_idx];
                if !pt.is_circle() && matches!(pt.angle_policy, AnglePolicy::Free) && rng.gen_bool(0.55) {
                    a = (a + std::f64::consts::PI).rem_euclid(std::f64::consts::TAU);
                } else {
                    let allowed = pt.allowed_angles();
                    if !allowed.is_empty() {
                        a = allowed[rng.gen_range(0..allowed.len())];
                    }
                }
                cx = (cx + rng.gen_range(-12.0..12.0)).rem_euclid(p_try);
                cy = (cy + rng.gen_range(-12.0..12.0)).clamp(0.0, inst.sheet.w);
            }
            eng.add_piece(Placement {
                angle: a,
                cx,
                cy,
                ..p
            });
        }
        if perturb && eng.pieces.len() >= 2 && rng.gen_bool(0.5) {
            let ia = rng.gen_range(0..eng.pieces.len());
            if let Some(ib) = (0..eng.pieces.len()).find(|&j| {
                j != ia
                    && eng.pieces[j].type_idx != eng.pieces[ia].type_idx
                    && (inst.pieces[eng.pieces[j].type_idx].area / inst.pieces[eng.pieces[ia].type_idx].area.max(1.0)) <= 2.5
                    && (inst.pieces[eng.pieces[ia].type_idx].area / inst.pieces[eng.pieces[j].type_idx].area.max(1.0)) <= 2.5
            }) {
                let (aa, ax, ay) = (eng.pieces[ia].angle, eng.pieces[ia].cx, eng.pieces[ia].cy);
                let (ab, bx, by) = (eng.pieces[ib].angle, eng.pieces[ib].cx, eng.pieces[ib].cy);
                eng.update_piece(ia, aa, bx, by);
                eng.update_piece(ib, ab, ax, ay);
            }
        }
        if separate(&mut eng, weights_in, Instant::now() + step_dur, rng) {
            Some(eng.placements())
        } else {
            None
        }
    };

    // Phase 1: smooth adaptive Proxy compression with cylinder bounce
    let mut step = 0.020_f64;
    let mut bounce_left = 3usize;
    while Instant::now() < compress_deadline {
        let p_try = best_p * (1.0 - step);
        if p_try <= lo_fail {
            step *= 0.5;
            if step < 0.0025 {
                break;
            }
            continue;
        }
        let rem = compress_deadline.saturating_duration_since(Instant::now());
        let cap_ms = if step <= 0.008 { 2400 } else { 1800 };
        let step_dur = rem.mul_f64(0.32).min(Duration::from_millis(cap_ms));
        if let Some(pl) = try_period(true, &best_block, best_p, p_try, step_dur, false, &mut weights, rng) {
            best_p = p_try;
            best_block = pl;
            weights.decay_all(0.55);
        } else {
            // Try cylinder bounce + perturbation before halving step
            let mut recovered = false;
            if bounce_left > 0 && Instant::now() < compress_deadline {
                bounce_left -= 1;
                let rem_b = compress_deadline.saturating_duration_since(Instant::now());
                let p_bounce = best_p * 1.008;
                let b_dur = rem_b.mul_f64(0.25).min(Duration::from_millis(900));
                if let Some(b_pl) = try_period(
                    true,
                    &best_block,
                    best_p,
                    p_bounce,
                    b_dur,
                    true,
                    &mut weights,
                    rng,
                ) {
                    let rem_r = compress_deadline.saturating_duration_since(Instant::now());
                    let r_dur = rem_r.mul_f64(0.32).min(Duration::from_millis(cap_ms));
                    if r_dur >= Duration::from_millis(120) {
                        if let Some(pl2) = try_period(
                            true,
                            &b_pl,
                            p_bounce,
                            p_try,
                            r_dur,
                            false,
                            &mut weights,
                            rng,
                        ) {
                            best_p = p_try;
                            best_block = pl2;
                            weights.decay_all(0.55);
                            recovered = true;
                        }
                    }
                }
            }
            if recovered {
                continue;
            }
            if step > 0.0035 {
                step *= 0.5;
            } else {
                lo_fail = p_try;
                break;
            }
        }
    }

    // Phase 2: bisection down to 1.0mm in Proxy mode
    for _ in 0..5 {
        if Instant::now() >= compress_deadline || best_p - lo_fail < 1.0 {
            break;
        }
        let p_try = 0.5 * (lo_fail + best_p);
        let rem = compress_deadline.saturating_duration_since(Instant::now());
        let step_dur = rem.mul_f64(0.45).min(Duration::from_millis(1800));
        if let Some(pl) = try_period(true, &best_block, best_p, p_try, step_dur, false, &mut weights, rng) {
            best_p = p_try;
            best_block = pl;
            weights.decay_all(0.55);
        } else {
            lo_fail = p_try;
        }
    }

    // Phase 3: Exact certification on cylinder
    let mut certified = false;
    for &pad in &[0.0_f64, 0.4, 1.0, 2.2, 4.5] {
        let p_cert = best_p + pad;
        let dur = deadline
            .saturating_duration_since(Instant::now())
            .mul_f64(0.38)
            .min(Duration::from_millis(1200));
        if dur < Duration::from_millis(40) {
            break;
        }
        if let Some(pl) = try_period(false, &best_block, best_p, p_cert, dur, false, &mut weights, rng) {
            best_p = p_cert;
            best_block = pl;
            certified = true;
            break;
        }
    }
    if !certified {
        best_p = exact_p;
        best_block = exact_block;
    }

    // Phase 4: optimal seam cut & unroll
    let (unit, unit_span) = optimal_seam_unroll(inst, &best_block, best_p);
    let max_reps = inst.ub / m;
    let fit_reps = if unit_span <= inst.sheet.l && best_p > 1e-6 {
        (((inst.sheet.l - unit_span) / best_p).floor() as usize + 1).min(max_reps)
    } else {
        0
    };

    let unroll_reps = |n_reps: usize| -> Vec<Placement> {
        let mut out = Vec::with_capacity(n_reps * unit.len());
        for rep_idx in 0..n_reps {
            let dx = (rep_idx as f64) * best_p;
            for p in &unit {
                out.push(Placement {
                    set_id: rep_idx * m + p.set_id,
                    cx: p.cx + dx,
                    ..*p
                });
            }
        }
        out
    };

    let mut tiled = Vec::new();
    let mut tiled_n = 0usize;
    if fit_reps > 0 {
        let raw_tiled = unroll_reps(fit_reps);
        let placed_sets = fit_reps * m;
        let extra = inst.ub.saturating_sub(placed_sets).min(m + 3);
        let (with_tail, _) = fill_tail_raster(inst, &raw_tiled, placed_sets + 1, extra, deadline);
        let (clean, rep) = clean_placements(inst, &with_tail, G_SAFE);
        if rep.n > 0 {
            tiled_n = rep.n;
            tiled = clean;
        }
    }

    // Phase 5: construct legal wide overhang_seed for boundary relaxation (+1 copy clamped <= inst.ub)
    let over_reps = (fit_reps + 1).min(max_reps).max(if tiled_n < inst.ub { 1 } else { 0 });
    let overhang_seed = if over_reps * m > tiled_n && over_reps > 0 {
        unroll_reps(over_reps)
    } else {
        tiled.clone()
    };

    if tiled_n == 0 && overhang_seed.is_empty() {
        return None;
    }

    Some(PeriodicResult {
        tiled,
        overhang_seed,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::parse_instance;
    use crate::verify::verify_placements;
    use rand::SeedableRng;

    #[test]
    fn test_periodic_interlocking_l_shapes_beats_rect_tiling() {
        let mut rng = ChaCha8Rng::seed_from_u64(0);
        let inst = parse_instance(
            r#"{"L":6000,"W":202,"pieces":[
                {"id":"E","quantity":2,"vertices":[[0,0],[200,0],[200,80],[80,80],[80,200],[0,200]]}
            ]}"#,
        )
        .unwrap();
        let pairs = crate::pairs::discover_interlocking_pairs(&inst, Duration::from_millis(200));
        let res = periodic_warm_start_v2(&inst, &pairs, 1, Duration::from_secs(3), &mut rng);
        assert!(res.is_some());
        let pl = res.unwrap().tiled;
        let rep = verify_placements(&inst, &pl, crate::collision::G_SAFE, 0.0);
        assert!(rep.valid && rep.bad_sets.is_empty());
        assert!(rep.n >= 19, "expected interlocking >= 19 sets, got {}", rep.n);
    }

    #[test]
    fn test_optimal_seam_cut_reduces_span_and_overhang_seed() {
        let inst = parse_instance(
            r#"{"L":650,"W":210,"pieces":[{"id":"B","quantity":2,"vertices":[[0,0],[80,0],[80,90],[0,90]]}]}"#,
        )
        .unwrap();
        let block = vec![
            Placement { set_id: 1, type_idx: 0, angle: 0.0, cx: 195.0, cy: 50.0 },
            Placement { set_id: 1, type_idx: 0, angle: 0.0, cx: 5.0, cy: 150.0 },
        ];
        let (unit, span) = optimal_seam_unroll(&inst, &block, 200.0);
        assert_eq!(unit.len(), 2);
        assert!(span <= 95.0, "expected optimal seam span <= 95, got {span}");

        let mut rng = ChaCha8Rng::seed_from_u64(0);
        let pairs = crate::pairs::discover_interlocking_pairs(&inst, Duration::from_millis(50));
        let res = periodic_warm_start_v2(&inst, &pairs, 1, Duration::from_secs(2), &mut rng).unwrap();
        assert!(res.tiled.len() >= 3);
        assert!(res.overhang_seed.len() >= res.tiled.len());
    }
}
