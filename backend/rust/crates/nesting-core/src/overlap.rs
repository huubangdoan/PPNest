//! Overlap Minimization engine: Shrink-and-Relax compaction, MTV/1D/Angle GLS, and Local Ruin-and-Recreate.

use std::collections::HashSet;
use std::time::{Duration, Instant};

use rand::Rng;
use rand_chacha::ChaCha8Rng;

use crate::collision::{CollisionEngine, PairWeights, QueryScratch, G_SAFE};
use crate::geom::{Aabb, Pt};
use crate::model::{AnglePolicy, Instance, Placement};
use crate::raster::repack_cavity_raster;

fn refresh_piece_cache(
    eng: &CollisionEngine,
    weights: &PairWeights,
    idx: usize,
    w_pens: &mut [f64],
    u_pens: &mut [f64],
    mtvs: &mut [Pt],
    in_pen: &mut [bool],
    penalized: &mut Vec<usize>,
    tot_u: &mut f64,
    sc: &mut QueryScratch,
    pairs_buf: &mut Vec<(usize, f64)>,
) {
    let old_u = u_pens[idx];
    let (wp, up, mtv) = eng.collect_piece_state(idx, weights, sc, pairs_buf);
    w_pens[idx] = wp;
    u_pens[idx] = up;
    mtvs[idx] = mtv;
    *tot_u = (*tot_u - old_u + up).max(0.0);
    if up > 0.0 && eng.pieces[idx].active {
        if !in_pen[idx] {
            in_pen[idx] = true;
            penalized.push(idx);
        }
    } else if in_pen[idx] {
        in_pen[idx] = false;
        if let Some(pos) = penalized.iter().position(|&x| x == idx) {
            penalized.swap_remove(pos);
        }
    }
}

fn rebuild_all_penalties(
    eng: &CollisionEngine,
    weights: &PairWeights,
    w_pens: &mut Vec<f64>,
    u_pens: &mut Vec<f64>,
    mtvs: &mut Vec<Pt>,
    in_pen: &mut Vec<bool>,
    penalized: &mut Vec<usize>,
    sc: &mut QueryScratch,
    pairs_buf: &mut Vec<(usize, f64)>,
) -> f64 {
    let n = eng.pieces.len();
    w_pens.resize(n, 0.0);
    u_pens.resize(n, 0.0);
    mtvs.resize(n, Pt::default());
    in_pen.resize(n, false);
    penalized.clear();
    let mut tot = 0.0;
    for i in 0..n {
        if eng.pieces[i].active {
            let (wp, up, mtv) = eng.collect_piece_state(i, weights, sc, pairs_buf);
            w_pens[i] = wp;
            u_pens[i] = up;
            mtvs[i] = mtv;
            tot += up;
            if up > 0.0 {
                in_pen[i] = true;
                penalized.push(i);
            } else {
                in_pen[i] = false;
            }
        } else {
            w_pens[i] = 0.0;
            u_pens[i] = 0.0;
            mtvs[i] = Pt::default();
            in_pen[i] = false;
        }
    }
    tot
}

#[inline]
fn clamp_pose_x(eng: &CollisionEngine, x: f64) -> f64 {
    if let Some(p) = eng.periodic_x {
        x.rem_euclid(p)
    } else {
        x.clamp(0.0, eng.l_eff)
    }
}

struct OccGrid {
    cell: f64,
    cols: usize,
    rows: usize,
    periodic: bool,
    counts: Vec<u16>,
}

impl OccGrid {
    fn new(l_eff: f64, w: f64, periodic: bool) -> Self {
        let cell = 50.0_f64;
        let cols = ((l_eff / cell).ceil() as usize).clamp(1, 300);
        let rows = ((w / cell).ceil() as usize).clamp(1, 64);
        Self {
            cell,
            cols,
            rows,
            periodic,
            counts: vec![0u16; cols * rows],
        }
    }

    fn rebuild(&mut self, eng: &CollisionEngine) {
        self.counts.fill(0);
        for p in &eng.pieces {
            if p.active {
                self.update_aabb(p.aabb, 1);
            }
        }
    }

    fn update_aabb(&mut self, aabb: Aabb, delta: i32) {
        let iy0 = ((aabb.min_y / self.cell).floor() as isize).clamp(0, self.rows as isize - 1)
            as usize;
        let iy1 = ((aabb.max_y / self.cell).floor() as isize).clamp(0, self.rows as isize - 1)
            as usize;
        let ix0 = (aabb.min_x / self.cell).floor() as isize;
        let ix1 = (aabb.max_x / self.cell).floor() as isize;
        let (c0, c1) = if self.periodic {
            let span = (ix1 - ix0 + 1).min(self.cols as isize).max(1);
            (ix0, ix0 + span - 1)
        } else {
            (
                ix0.clamp(0, self.cols as isize - 1),
                ix1.clamp(0, self.cols as isize - 1),
            )
        };
        for iy in iy0..=iy1 {
            for ix in c0..=c1 {
                let cx = if self.periodic {
                    ix.rem_euclid(self.cols as isize) as usize
                } else {
                    ix as usize
                };
                let idx = cx * self.rows + iy;
                if delta > 0 {
                    self.counts[idx] = self.counts[idx].saturating_add(delta as u16);
                } else {
                    self.counts[idx] = self.counts[idx].saturating_sub((-delta) as u16);
                }
            }
        }
    }

    fn sample_low_density_point(&self, l_eff: f64, w: f64, rng: &mut ChaCha8Rng) -> (f64, f64) {
        let mut best_c = rng.gen_range(0..self.cols);
        let mut best_r = rng.gen_range(0..self.rows);
        let mut best_v = self.counts[best_c * self.rows + best_r];
        for _ in 0..4 {
            let c = rng.gen_range(0..self.cols);
            let r = rng.gen_range(0..self.rows);
            let v = self.counts[c * self.rows + r];
            if v < best_v {
                best_v = v;
                best_c = c;
                best_r = r;
                if best_v == 0 {
                    break;
                }
            }
        }
        let x = ((best_c as f64 + rng.gen::<f64>()) * self.cell).clamp(0.0, l_eff.max(1.0));
        let y = ((best_r as f64 + rng.gen::<f64>()) * self.cell).clamp(0.0, w.max(1.0));
        (x, y)
    }
}

/// Adaptive coordinate/angle pattern search with branch-and-bound pruning.
#[allow(clippy::too_many_arguments)]
fn refine_pose(
    eng: &CollisionEngine,
    weights: &PairWeights,
    piece_idx: usize,
    ti: usize,
    is_free_rot: bool,
    enc_r: f64,
    mut best: (f64, f64, f64, f64, f64, Pt),
    sc: &mut QueryScratch,
) -> (f64, f64, f64, f64, f64) {
    if best.1 == 0.0 {
        return (best.0, best.1, best.2, best.3, best.4);
    }
    let mut s_xy = if best.1 > 10.0 {
        (0.25 * enc_r).clamp(6.0, 32.0)
    } else {
        8.0
    };
    let mut s_a = 0.16_f64;

    let mut try_refine =
        |a: f64, tx: f64, ty: f64, cur: &mut (f64, f64, f64, f64, f64, Pt)| -> bool {
            let cx = clamp_pose_x(eng, tx);
            let cy = ty.clamp(0.0, eng.w);
            if let Some((wp, up, mtv)) =
                eng.eval_pose_pen_bounded(Some(piece_idx), ti, a, cx, cy, Some(weights), cur.0, sc)
            {
                if wp < cur.0 - 1e-12 || ((wp - cur.0).abs() <= 1e-12 && up < cur.1 - 1e-12) {
                    *cur = (wp, up, a, cx, cy, mtv);
                    return true;
                }
            }
            false
        };

    while best.1 > 0.0 {
        let min_step = if best.1 > 10.0 { 2.0 } else { 0.25 };
        if s_xy < min_step {
            break;
        }
        let bx = best.3;
        let by = best.4;
        let ba = best.2;
        let mut improved_xy = false;

        for &(dx, dy) in &[(s_xy, 0.0), (-s_xy, 0.0), (0.0, s_xy), (0.0, -s_xy)] {
            if try_refine(ba, bx + dx, by + dy, &mut best) {
                improved_xy = true;
                if best.1 == 0.0 {
                    return (best.0, best.1, best.2, best.3, best.4);
                }
            }
        }
        if improved_xy {
            let mdx = best.3 - bx;
            let mdy = best.4 - by;
            if try_refine(best.2, best.3 + mdx, best.4 + mdy, &mut best) && best.1 == 0.0 {
                return (best.0, best.1, best.2, best.3, best.4);
            }
        }

        if is_free_rot && best.1 > 0.0 {
            let rx = best.3;
            let ry = best.4;
            let ra = best.2;
            for &da in &[-s_a, s_a] {
                let na = (ra + da).rem_euclid(std::f64::consts::TAU);
                if try_refine(na, rx, ry, &mut best) && best.1 == 0.0 {
                    return (best.0, best.1, best.2, best.3, best.4);
                }
            }
        }

        s_xy *= 0.5;
        s_a = (s_a * 0.5).max(0.004);
    }

    (best.0, best.1, best.2, best.3, best.4)
}

/// Guided Local Search + Streamlined Sample/Refine + 2-Piece Swaps + Local Ruin-and-Recreate.
pub fn separate(
    eng: &mut CollisionEngine,
    weights: &mut PairWeights,
    deadline: Instant,
    rng: &mut ChaCha8Rng,
) -> bool {
    let n = eng.pieces.len();
    weights.resize(n);
    let mut sc = QueryScratch::new(n + 8);
    let mut pairs_buf = Vec::with_capacity(32);
    let mut w_pens = Vec::with_capacity(n);
    let mut u_pens = Vec::with_capacity(n);
    let mut mtvs = Vec::with_capacity(n);
    let mut in_pen = Vec::with_capacity(n);
    let mut penalized = Vec::with_capacity(64);
    let mut dirty = Vec::with_capacity(64);
    let mut occ = OccGrid::new(eng.l_eff, eng.w, eng.periodic_x.is_some());
    occ.rebuild(eng);

    let mut tot_u = rebuild_all_penalties(
        eng,
        weights,
        &mut w_pens,
        &mut u_pens,
        &mut mtvs,
        &mut in_pen,
        &mut penalized,
        &mut sc,
        &mut pairs_buf,
    );
    if penalized.is_empty() {
        return true;
    }

    let mut best_tot_u = tot_u;
    let mut best_snap: (f64, Vec<(f64, f64, f64)>) = (
        tot_u,
        eng.pieces
            .iter()
            .map(|p| (p.angle, p.cx, p.cy))
            .collect(),
    );
    let mut stall_steps = 0usize;
    let mut gls_bumps = 0usize;
    let mut steps = 0usize;
    let mut cluster_buf: Vec<usize> = Vec::with_capacity(12);

    while Instant::now() < deadline {
        if penalized.is_empty() {
            return true;
        }
        steps += 1;

        // 1. Pick penalized piece via tournament of up to 4
        let i = if rng.gen::<f64>() < 0.15 {
            penalized[rng.gen_range(0..penalized.len())]
        } else {
            let k = penalized.len().min(4);
            let mut best_i = penalized[rng.gen_range(0..penalized.len())];
            let mut best_w = w_pens[best_i];
            for _ in 1..k {
                let cand = penalized[rng.gen_range(0..penalized.len())];
                if w_pens[cand] > best_w {
                    best_i = cand;
                    best_w = w_pens[cand];
                }
            }
            best_i
        };

        let ti = eng.pieces[i].type_idx;
        let cur_a = eng.pieces[i].angle;
        let cur_cx = eng.pieces[i].cx;
        let cur_cy = eng.pieces[i].cy;
        let cur_w = w_pens[i];
        let cur_u = u_pens[i];
        let cur_mtv = mtvs[i];
        let pt = &eng.inst.pieces[ti];
        let is_free_rot = !pt.is_circle() && matches!(pt.angle_policy, AnglePolicy::Free);
        let allowed_angs = pt.allowed_angles();

        let mut best_pool = (cur_w, cur_u, cur_a, cur_cx, cur_cy, cur_mtv);
        let mut hit_zero = false;

        let try_cand = |a: f64,
                        tx: f64,
                        ty: f64,
                        best: &mut (f64, f64, f64, f64, f64, Pt),
                        sc_in: &mut QueryScratch|
         -> bool {
            let cx = clamp_pose_x(eng, tx);
            let cy = ty.clamp(0.0, eng.w);
            if let Some((wp, up, mtv)) =
                eng.eval_pose_pen_bounded(Some(i), ti, a, cx, cy, Some(weights), best.0, sc_in)
            {
                if wp < best.0 - 1e-12 || ((wp - best.0).abs() <= 1e-12 && up < best.1 - 1e-12) {
                    *best = (wp, up, a, cx, cy, mtv);
                    return up == 0.0;
                }
            }
            false
        };

        // 2a. Streamlined Local + Flip + 90-deg escape (~8 probes)
        let mtv_len = (cur_mtv.x * cur_mtv.x + cur_mtv.y * cur_mtv.y).sqrt();
        if mtv_len > 1e-6 {
            for &scale in &[0.8_f64, 1.15] {
                if try_cand(
                    cur_a,
                    cur_cx + cur_mtv.x * scale,
                    cur_cy + cur_mtv.y * scale,
                    &mut best_pool,
                    &mut sc,
                ) {
                    hit_zero = true;
                    break;
                }
            }
        }
        if !hit_zero && is_free_rot {
            if try_cand(
                (cur_a + std::f64::consts::PI).rem_euclid(std::f64::consts::TAU),
                cur_cx + cur_mtv.x * 0.5,
                cur_cy + cur_mtv.y * 0.5,
                &mut best_pool,
                &mut sc,
            ) {
                hit_zero = true;
            }
            if !hit_zero && stall_steps >= 8 {
                for &rot90 in &[std::f64::consts::FRAC_PI_2, -std::f64::consts::FRAC_PI_2] {
                    if try_cand(
                        (cur_a + rot90).rem_euclid(std::f64::consts::TAU),
                        cur_cx + cur_mtv.x * 0.5,
                        cur_cy + cur_mtv.y * 0.5,
                        &mut best_pool,
                        &mut sc,
                    ) {
                        hit_zero = true;
                        break;
                    }
                }
            }
        }
        if !hit_zero {
            let delta = pt.enclosing_radius.clamp(15.0, 90.0);
            for _ in 0..4 {
                let a = if allowed_angs.is_empty() {
                    cur_a
                } else {
                    allowed_angs[rng.gen_range(0..allowed_angs.len())]
                };
                if try_cand(
                    a,
                    cur_cx + rng.gen_range(-delta..delta),
                    cur_cy + rng.gen_range(-delta..delta),
                    &mut best_pool,
                    &mut sc,
                ) {
                    hit_zero = true;
                    break;
                }
            }
        }

        // 2b. Compact Void-Guided Global Sampling (~8 probes total)
        if !hit_zero {
            for ok_i in 0..6 {
                let (gx, gy) = occ.sample_low_density_point(eng.l_eff, eng.w, rng);
                let a = match ok_i {
                    0 => cur_a,
                    1 if is_free_rot => (cur_a + std::f64::consts::PI).rem_euclid(std::f64::consts::TAU),
                    _ => {
                        if allowed_angs.is_empty() {
                            cur_a
                        } else {
                            allowed_angs[rng.gen_range(0..allowed_angs.len())]
                        }
                    }
                };
                if try_cand(a, gx, gy, &mut best_pool, &mut sc) {
                    hit_zero = true;
                    break;
                }
            }
            if !hit_zero {
                let margin = pt.enclosing_radius.min(0.45 * eng.w);
                for _ in 0..2 {
                    let a = if allowed_angs.is_empty() {
                        cur_a
                    } else {
                        allowed_angs[rng.gen_range(0..allowed_angs.len())]
                    };
                    let rx = rng.gen_range(0.0..eng.l_eff.max(1.0));
                    let ry = if eng.w > 2.0 * margin {
                        rng.gen_range(margin..(eng.w - margin))
                    } else {
                        rng.gen_range(0.0..eng.w.max(1.0))
                    };
                    if try_cand(a, rx, ry, &mut best_pool, &mut sc) {
                        hit_zero = true;
                        break;
                    }
                }
            }
        }

        // 2c. Adaptive continuous refinement on single winning candidate
        let best_cand = if hit_zero {
            (best_pool.0, best_pool.1, best_pool.2, best_pool.3, best_pool.4)
        } else {
            refine_pose(
                eng,
                weights,
                i,
                ti,
                is_free_rot,
                pt.enclosing_radius,
                best_pool,
                &mut sc,
            )
        };

        let improved = best_cand.0 < cur_w - 1e-12
            || ((best_cand.0 - cur_w).abs() <= 1e-12 && best_cand.1 < cur_u - 1e-12);

        if improved {
            let old_aabb = eng.pieces[i].aabb;
            occ.update_aabb(old_aabb, -1);
            eng.update_piece(i, best_cand.2, best_cand.3, best_cand.4);
            let new_aabb = eng.pieces[i].aabb;
            occ.update_aabb(new_aabb, 1);

            dirty.clear();
            dirty.push(i);
            eng.query_aabb_indices(old_aabb, G_SAFE + 1.0, &mut sc);
            dirty.extend_from_slice(&sc.neighbors);
            eng.query_aabb_indices(new_aabb, G_SAFE + 1.0, &mut sc);
            dirty.extend_from_slice(&sc.neighbors);
            dirty.sort_unstable();
            dirty.dedup();

            for &j in &dirty {
                if eng.pieces[j].active {
                    refresh_piece_cache(
                        eng,
                        weights,
                        j,
                        &mut w_pens,
                        &mut u_pens,
                        &mut mtvs,
                        &mut in_pen,
                        &mut penalized,
                        &mut tot_u,
                        &mut sc,
                        &mut pairs_buf,
                    );
                }
            }
        }

        if steps & 255 == 0 {
            tot_u = u_pens.iter().sum();
        }

        if penalized.is_empty() || tot_u == 0.0 {
            return true;
        }
        if tot_u < best_snap.0 {
            best_snap.0 = tot_u;
            for (idx, p) in eng.pieces.iter().enumerate() {
                if idx < best_snap.1.len() {
                    best_snap.1[idx] = (p.angle, p.cx, p.cy);
                }
            }
        }

        if tot_u < best_tot_u * 0.995 {
            best_tot_u = tot_u;
            stall_steps = 0;
        } else {
            stall_steps += 1;
        }

        // Upgraded 2-piece swap move every 8 stall steps
        if stall_steps >= 8 && stall_steps % 8 == 0 && !penalized.is_empty() && Instant::now() < deadline
        {
            let si = penalized[rng.gen_range(0..penalized.len())];
            let area_i = eng.inst.pieces[eng.pieces[si].type_idx].area;
            let query_b = eng.pieces[si].aabb.expand(2.5 * eng.pieces[si].enc_r + 80.0);
            eng.query_aabb_indices(query_b, 0.0, &mut sc);
            let mut cands_j = Vec::new();
            for &j in &sc.neighbors {
                if j != si
                    && eng.pieces[j].active
                    && eng.pieces[j].type_idx != eng.pieces[si].type_idx
                {
                    let area_j = eng.inst.pieces[eng.pieces[j].type_idx].area;
                    if area_j >= 0.30 * area_i && area_j <= 3.3 * area_i {
                        cands_j.push(j);
                    }
                }
            }
            if !cands_j.is_empty() {
                let sj = cands_j[rng.gen_range(0..cands_j.len())];
                let (ai, x_i, y_i) = (eng.pieces[si].angle, eng.pieces[si].cx, eng.pieces[si].cy);
                let (aj, x_j, y_j) = (eng.pieces[sj].angle, eng.pieces[sj].cx, eng.pieces[sj].cy);
                let ti_s = eng.pieces[si].type_idx;
                let tj_s = eng.pieces[sj].type_idx;
                let free_i = !eng.inst.pieces[ti_s].is_circle()
                    && matches!(eng.inst.pieces[ti_s].angle_policy, AnglePolicy::Free);
                let free_j = !eng.inst.pieces[tj_s].is_circle()
                    && matches!(eng.inst.pieces[tj_s].angle_policy, AnglePolicy::Free);
                let cur_sum_w = w_pens[si] + w_pens[sj];

                // Place both at swapped locations using best of 0/180 flip + 2 MTV nudges
                let (bi_a, mut bi_x, mut bi_y) = {
                    let mut best_p = (f64::INFINITY, ai, clamp_pose_x(eng, x_j), y_j.clamp(0.0, eng.w), Pt::default());
                    let cands_a = if free_i {
                        [ai, (ai + std::f64::consts::PI).rem_euclid(std::f64::consts::TAU)]
                    } else {
                        [ai, ai]
                    };
                    for &ca in &cands_a[..if free_i { 2 } else { 1 }] {
                        let (wp, _, mv) = eng.eval_pose_pen(Some(si), ti_s, ca, best_p.2, best_p.3, Some(weights), &mut sc);
                        if wp < best_p.0 {
                            best_p = (wp, ca, best_p.2, best_p.3, mv);
                        }
                    }
                    (best_p.1, best_p.2, best_p.3)
                };
                eng.update_piece(si, bi_a, bi_x, bi_y);

                let (bj_a, mut bj_x, mut bj_y) = {
                    let mut best_p = (f64::INFINITY, aj, clamp_pose_x(eng, x_i), y_i.clamp(0.0, eng.w), Pt::default());
                    let cands_a = if free_j {
                        [aj, (aj + std::f64::consts::PI).rem_euclid(std::f64::consts::TAU)]
                    } else {
                        [aj, aj]
                    };
                    for &ca in &cands_a[..if free_j { 2 } else { 1 }] {
                        let (wp, _, mv) = eng.eval_pose_pen(Some(sj), tj_s, ca, best_p.2, best_p.3, Some(weights), &mut sc);
                        if wp < best_p.0 {
                            best_p = (wp, ca, best_p.2, best_p.3, mv);
                        }
                    }
                    (best_p.1, best_p.2, best_p.3)
                };
                eng.update_piece(sj, bj_a, bj_x, bj_y);

                // Quick 2 MTV nudges each
                for &k_nudge in &[0.6_f64, 1.0] {
                    let (cur_w1, _, m1) = eng.collect_piece_state(si, weights, &mut sc, &mut pairs_buf);
                    if m1.x.abs() + m1.y.abs() > 1e-6 {
                        let nx = clamp_pose_x(eng, bi_x + k_nudge * m1.x);
                        let ny = (bi_y + k_nudge * m1.y).clamp(0.0, eng.w);
                        if eng.eval_pose_pen_bounded(Some(si), ti_s, bi_a, nx, ny, Some(weights), cur_w1, &mut sc).is_some() {
                            bi_x = nx;
                            bi_y = ny;
                            eng.update_piece(si, bi_a, bi_x, bi_y);
                        }
                    }
                    let (cur_w2, _, m2) = eng.collect_piece_state(sj, weights, &mut sc, &mut pairs_buf);
                    if m2.x.abs() + m2.y.abs() > 1e-6 {
                        let nx = clamp_pose_x(eng, bj_x + k_nudge * m2.x);
                        let ny = (bj_y + k_nudge * m2.y).clamp(0.0, eng.w);
                        if eng.eval_pose_pen_bounded(Some(sj), tj_s, bj_a, nx, ny, Some(weights), cur_w2, &mut sc).is_some() {
                            bj_x = nx;
                            bj_y = ny;
                            eng.update_piece(sj, bj_a, bj_x, bj_y);
                        }
                    }
                }

                let (nw_i, _, _) = eng.collect_piece_state(si, weights, &mut sc, &mut pairs_buf);
                let (nw_j, _, _) = eng.collect_piece_state(sj, weights, &mut sc, &mut pairs_buf);
                if nw_i + nw_j < cur_sum_w - 1e-6 {
                    occ.rebuild(eng);
                    tot_u = rebuild_all_penalties(
                        eng,
                        weights,
                        &mut w_pens,
                        &mut u_pens,
                        &mut mtvs,
                        &mut in_pen,
                        &mut penalized,
                        &mut sc,
                        &mut pairs_buf,
                    );
                    if penalized.is_empty() || tot_u == 0.0 {
                        return true;
                    }
                } else {
                    eng.update_piece(si, ai, x_i, y_i);
                    eng.update_piece(sj, aj, x_j, y_j);
                }
            }
        }

        if stall_steps >= 24 {
            stall_steps = 0;
            gls_bumps += 1;

            // Collect colliding pairs (a < b) sorted by GLS utility u_ab / (1 + w_ab)
            let mut colliding_pairs: Vec<(f64, usize, usize)> = Vec::new();
            for &a in &penalized {
                eng.collect_piece_state(a, weights, &mut sc, &mut pairs_buf);
                let ab = eng.pieces[a].aabb;
                let hits_wall = ab.min_y < 0.0
                    || ab.max_y > eng.w
                    || (eng.periodic_x.is_none() && (ab.min_x < 0.0 || ab.max_x > eng.l_eff));
                for &(b, loss) in &pairs_buf {
                    if hits_wall {
                        weights.add_pair(a, b, 1.5);
                    }
                    if a < b {
                        let w = weights.get(a, b);
                        colliding_pairs.push((loss / (1.0 + w), a, b));
                    }
                }
            }
            colliding_pairs.sort_by(|x, y| y.0.total_cmp(&x.0));
            let bump_n = (colliding_pairs.len() / 2).max(1).min(colliding_pairs.len());
            for &(_, a, b) in &colliding_pairs[..bump_n] {
                weights.add_pair(a, b, 1.0);
            }
            if gls_bumps % 5 == 0 {
                weights.decay_all(0.88);
            }

            // Local Ruin-and-Recreate every 5 GLS bumps (uses 3mm Cavity Raster on strip sheets!)
            if gls_bumps % 5 == 0 && !penalized.is_empty() && Instant::now() < deadline {
                let seed_p = *penalized
                    .iter()
                    .max_by(|&&a, &&b| u_pens[a].total_cmp(&u_pens[b]))
                    .unwrap();
                let sx = eng.pieces[seed_p].cx;
                let sy = eng.pieces[seed_p].cy;
                let take_n = if eng.periodic_x.is_none() { 10 } else { 6 };
                let mut dists: Vec<(f64, usize)> = eng
                    .pieces
                    .iter()
                    .enumerate()
                    .filter(|(_, p)| p.active)
                    .map(|(idx, p)| ((p.cx - sx).powi(2) + (p.cy - sy).powi(2), idx))
                    .collect();
                dists.sort_by(|a, b| a.0.total_cmp(&b.0));
                cluster_buf.clear();
                for &(_, idx) in dists.iter().take(take_n) {
                    cluster_buf.push(idx);
                }
                let saved: Vec<(usize, f64, f64, f64)> = cluster_buf
                    .iter()
                    .map(|&idx| (idx, eng.pieces[idx].angle, eng.pieces[idx].cx, eng.pieces[idx].cy))
                    .collect();

                let mut used_cavity_raster = false;
                if eng.periodic_x.is_none() && cluster_buf.len() >= 2 {
                    let mut cav = Aabb {
                        min_x: f64::INFINITY,
                        min_y: f64::INFINITY,
                        max_x: f64::NEG_INFINITY,
                        max_y: f64::NEG_INFINITY,
                    };
                    let mut cluster_set = HashSet::with_capacity(cluster_buf.len() * 2);
                    for &idx in &cluster_buf {
                        cluster_set.insert(idx);
                        let b = eng.pieces[idx].aabb;
                        cav.min_x = cav.min_x.min(b.min_x);
                        cav.min_y = cav.min_y.min(b.min_y);
                        cav.max_x = cav.max_x.max(b.max_x);
                        cav.max_y = cav.max_y.max(b.max_y);
                    }
                    let mut fixed = Vec::with_capacity(eng.pieces.len());
                    for (idx, p) in eng.pieces.iter().enumerate() {
                        if p.active && !cluster_set.contains(&idx) {
                            fixed.push(Placement {
                                set_id: p.set_id,
                                type_idx: p.type_idx,
                                angle: p.angle,
                                cx: p.cx,
                                cy: p.cy,
                            });
                        }
                    }
                    let ruined_items: Vec<(usize, usize)> = cluster_buf
                        .iter()
                        .map(|&idx| (eng.pieces[idx].set_id, eng.pieces[idx].type_idx))
                        .collect();
                    let cav_dl = deadline.min(Instant::now() + Duration::from_millis(45));
                    let (repacked, _) = repack_cavity_raster(
                        eng.inst,
                        &fixed,
                        &ruined_items,
                        cav.expand(20.0),
                        eng.l_eff,
                        rng,
                        cav_dl,
                    );
                    if repacked.len() == fixed.len() + cluster_buf.len() {
                        let new_tail = &repacked[fixed.len()..];
                        let mut used_new = vec![false; new_tail.len()];
                        for &idx in &cluster_buf {
                            let ti = eng.pieces[idx].type_idx;
                            if let Some((pos, pl)) = new_tail
                                .iter()
                                .enumerate()
                                .find(|(k, np)| !used_new[*k] && np.type_idx == ti)
                            {
                                used_new[pos] = true;
                                eng.update_piece(idx, pl.angle, pl.cx, pl.cy);
                            }
                        }
                        used_cavity_raster = true;
                    }
                }

                if !used_cavity_raster {
                    for &idx in &cluster_buf {
                        eng.set_active(idx, false);
                    }
                    occ.rebuild(eng);
                    cluster_buf.sort_by(|&a, &b| {
                        eng.inst.pieces[eng.pieces[b].type_idx]
                            .area
                            .total_cmp(&eng.inst.pieces[eng.pieces[a].type_idx].area)
                    });
                    for &idx in &cluster_buf {
                        let ti = eng.pieces[idx].type_idx;
                        let pt_c = &eng.inst.pieces[ti];
                        let free_c = !pt_c.is_circle()
                            && matches!(pt_c.angle_policy, AnglePolicy::Free);
                        let allowed = pt_c.allowed_angles();
                        let cur_a = eng.pieces[idx].angle;
                        let mut best_ins = (f64::INFINITY, f64::INFINITY, cur_a, sx, sy, Pt::default());
                        for k in 0..16 {
                            let (tx, ty) = if k < 10 {
                                (
                                    clamp_pose_x(eng, sx + rng.gen_range(-250.0..250.0)),
                                    (sy + rng.gen_range(-250.0..250.0)).clamp(0.0, eng.w),
                                )
                            } else {
                                occ.sample_low_density_point(eng.l_eff, eng.w, rng)
                            };
                            for a_idx in 0..3 {
                                let a = if a_idx == 0 {
                                    cur_a
                                } else if !allowed.is_empty() {
                                    allowed[rng.gen_range(0..allowed.len())]
                                } else {
                                    cur_a
                                };
                                if let Some((wp, up, mv)) = eng.eval_pose_pen_bounded(
                                    Some(idx),
                                    ti,
                                    a,
                                    tx,
                                    ty,
                                    Some(weights),
                                    best_ins.0,
                                    &mut sc,
                                ) {
                                    if wp < best_ins.0 - 1e-12
                                        || ((wp - best_ins.0).abs() <= 1e-12 && up < best_ins.1)
                                    {
                                        best_ins = (wp, up, a, tx, ty, mv);
                                        if up == 0.0 {
                                            break;
                                        }
                                    }
                                }
                            }
                            if best_ins.1 == 0.0 {
                                break;
                            }
                        }
                        let refined = if best_ins.1 > 0.0 && best_ins.1 < f64::INFINITY {
                            refine_pose(
                                eng,
                                weights,
                                idx,
                                ti,
                                free_c,
                                pt_c.enclosing_radius,
                                best_ins,
                                &mut sc,
                            )
                        } else {
                            (best_ins.0, best_ins.1, best_ins.2, best_ins.3, best_ins.4)
                        };
                        eng.update_piece(idx, refined.2, refined.3, refined.4);
                        eng.set_active(idx, true);
                        occ.update_aabb(eng.pieces[idx].aabb, 1);
                    }
                }

                let new_tot = rebuild_all_penalties(
                    eng,
                    weights,
                    &mut w_pens,
                    &mut u_pens,
                    &mut mtvs,
                    &mut in_pen,
                    &mut penalized,
                    &mut sc,
                    &mut pairs_buf,
                );
                if new_tot > tot_u * 1.8 + 120.0 {
                    for &(idx, a, cx, cy) in &saved {
                        eng.update_piece(idx, a, cx, cy);
                    }
                    occ.rebuild(eng);
                    tot_u = rebuild_all_penalties(
                        eng,
                        weights,
                        &mut w_pens,
                        &mut u_pens,
                        &mut mtvs,
                        &mut in_pen,
                        &mut penalized,
                        &mut sc,
                        &mut pairs_buf,
                    );
                } else {
                    occ.rebuild(eng);
                    tot_u = new_tot;
                    best_tot_u = best_tot_u.min(tot_u);
                }
            } else {
                tot_u = rebuild_all_penalties(
                    eng,
                    weights,
                    &mut w_pens,
                    &mut u_pens,
                    &mut mtvs,
                    &mut in_pen,
                    &mut penalized,
                    &mut sc,
                    &mut pairs_buf,
                );
            }
        }
    }

    if !(penalized.is_empty() || tot_u == 0.0) && best_snap.0 < tot_u {
        for (idx, &(a, cx, cy)) in best_snap.1.iter().enumerate() {
            if idx < eng.pieces.len() {
                eng.update_piece(idx, a, cx, cy);
            }
        }
        return false;
    }
    penalized.is_empty() || tot_u == 0.0
}

fn slide_binary_toward<F>(pos: f64, target: f64, step: f64, mut fea: F) -> f64
where
    F: FnMut(f64) -> bool,
{
    let diff = target - pos;
    if diff.abs() <= step || !fea(pos + diff.signum() * step) {
        return pos;
    }
    if fea(target) {
        return target;
    }
    let mut ok_p = pos;
    let mut bad_p = target;
    while (ok_p - bad_p).abs() > step {
        let mid = 0.5 * (ok_p + bad_p);
        if fea(mid) {
            ok_p = mid;
        } else {
            bad_p = mid;
        }
    }
    ok_p
}

/// Deterministic zero-overlap compaction up to `l_lim` (proxy or exact): slide left, bi-dir Y, and diagonal.
pub fn slide_compact_left_lim(
    inst: &Instance,
    placements: &[Placement],
    l_lim: f64,
    use_proxy: bool,
) -> (Vec<Placement>, f64) {
    if placements.is_empty() {
        return (Vec::new(), 0.0);
    }
    let mut eng = if use_proxy {
        CollisionEngine::new_proxy(inst, placements.len() + 4, l_lim, None)
    } else {
        CollisionEngine::new(inst, placements.len() + 4, l_lim, None)
    };
    for &p in placements {
        eng.add_piece(p);
    }
    let mut sc = QueryScratch::new(eng.pieces.len() + 4);
    let step = 0.1_f64;

    let mut indices: Vec<usize> = (0..eng.pieces.len()).collect();
    indices.sort_by(|&a, &b| eng.pieces[a].aabb.min_x.total_cmp(&eng.pieces[b].aabb.min_x));

    for _pass in 0..2 {
        let mut any_moved = false;
        for &idx in &indices {
            let ti = eng.pieces[idx].type_idx;
            let a = eng.pieces[idx].angle;
            let orig_cx = eng.pieces[idx].cx;
            let orig_cy = eng.pieces[idx].cy;
            let aabb = eng.pieces[idx].aabb;
            let min_cx = orig_cx - aabb.min_x;
            let min_cy = orig_cy - aabb.min_y;
            let max_cy = eng.w - (aabb.max_y - orig_cy);
            let slide_up = orig_cy > 0.55 * eng.w;
            let target_cy = if slide_up { max_cy } else { min_cy };
            let y_sign = if slide_up { 1.0 } else { -1.0 };

            let nx = slide_binary_toward(orig_cx, min_cx, step, |x| {
                eng.is_feasible_pose(Some(idx), ti, a, x, orig_cy, &mut sc, G_SAFE)
            });
            let ny = slide_binary_toward(orig_cy, target_cy, step, |y| {
                eng.is_feasible_pose(Some(idx), ti, a, nx, y, &mut sc, G_SAFE)
            });

            // Diagonal slide (-1, y_sign)
            let dy_avail = if slide_up { max_cy - ny } else { ny - min_cy };
            let max_d = (nx - min_cx).min(dy_avail);
            let mut fcx = nx;
            let mut fcy = ny;
            if max_d > step
                && eng.is_feasible_pose(
                    Some(idx),
                    ti,
                    a,
                    nx - step,
                    ny + y_sign * step,
                    &mut sc,
                    G_SAFE,
                )
            {
                let d = slide_binary_toward(0.0, max_d, step, |d| {
                    eng.is_feasible_pose(Some(idx), ti, a, nx - d, ny + y_sign * d, &mut sc, G_SAFE)
                });
                fcx = nx - d;
                fcy = ny + y_sign * d;
            }

            if (orig_cx - fcx).abs() > step || (orig_cy - fcy).abs() > step {
                eng.update_piece(idx, a, fcx, fcy);
                any_moved = true;
            }
        }
        if !any_moved {
            break;
        }
    }

    let out = eng.placements();
    let used = eng.used_length();
    (out, used)
}

/// Deterministic zero-overlap exact compaction on sheet `[0, L]`.
pub fn slide_compact_left(inst: &Instance, placements: &[Placement]) -> (Vec<Placement>, f64) {
    slide_compact_left_lim(inst, placements, inst.sheet.l, false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::parse_instance;
    use crate::verify::verify_placements;
    use rand::SeedableRng;

    #[test]
    fn test_separate_four_stacked_squares_and_circles_and_boundary() {
        let mut rng = ChaCha8Rng::seed_from_u64(0);

        // 4 squares stacked at center in 1000x1000
        let inst = parse_instance(
            r#"{"L":1000,"W":1000,"pieces":[{"id":"S","quantity":4,"vertices":[[0,0],[100,0],[100,100],[0,100]]}]}"#,
        )
        .unwrap();
        let mut eng = CollisionEngine::new(&inst, 4, 1000.0, None);
        for _ in 0..4 {
            eng.add_piece(Placement { set_id: 1, type_idx: 0, angle: 0.0, cx: 500.0, cy: 500.0 });
        }
        let mut w = PairWeights::new(4);
        assert!(separate(&mut eng, &mut w, Instant::now() + Duration::from_secs(2), &mut rng));
        let rep = verify_placements(&inst, &eng.placements(), crate::collision::G_SAFE, 0.0);
        assert!(rep.valid && rep.bad_sets.is_empty() && rep.n == 1);

        // 2 circles stacked at same center
        let inst_c = parse_instance(
            r#"{"L":1000,"W":1000,"pieces":[{"id":"C","quantity":2,"radius":100}]}"#,
        )
        .unwrap();
        let mut eng_c = CollisionEngine::new(&inst_c, 2, 1000.0, None);
        for _ in 0..2 {
            eng_c.add_piece(Placement { set_id: 1, type_idx: 0, angle: 0.0, cx: 500.0, cy: 500.0 });
        }
        let mut wc = PairWeights::new(2);
        assert!(separate(&mut eng_c, &mut wc, Instant::now() + Duration::from_secs(2), &mut rng));
        assert_eq!(verify_placements(&inst_c, &eng_c.placements(), crate::collision::G_SAFE, 0.0).n, 1);

        // Piece overlapping left edge by 10 mm
        let inst_b = parse_instance(
            r#"{"L":500,"W":500,"pieces":[{"id":"S","quantity":1,"vertices":[[0,0],[100,0],[100,100],[0,100]]}]}"#,
        )
        .unwrap();
        let mut eng_b = CollisionEngine::new(&inst_b, 1, 500.0, None);
        eng_b.add_piece(Placement { set_id: 1, type_idx: 0, angle: 0.0, cx: 40.0, cy: 200.0 });
        let mut wb = PairWeights::new(1);
        assert!(separate(&mut eng_b, &mut wb, Instant::now() + Duration::from_secs(1), &mut rng));
        assert_eq!(verify_placements(&inst_b, &eng_b.placements(), crate::collision::G_SAFE, 0.0).n, 1);
    }

    #[test]
    fn test_impossible_five_squares_returns_false_cleanly() {
        let mut rng = ChaCha8Rng::seed_from_u64(0);
        let inst = parse_instance(
            r#"{"L":201,"W":201,"pieces":[{"id":"S","quantity":5,"vertices":[[0,0],[100,0],[100,100],[0,100]]}]}"#,
        )
        .unwrap();
        let mut eng = CollisionEngine::new(&inst, 5, 201.0, None);
        for k in 0..5 {
            eng.add_piece(Placement {
                set_id: 1,
                type_idx: 0,
                angle: 0.0,
                cx: 50.0 + (k as f64) * 20.0,
                cy: 100.0,
            });
        }
        let mut w = PairWeights::new(5);
        assert!(!separate(
            &mut eng,
            &mut w,
            Instant::now() + Duration::from_millis(80),
            &mut rng
        ));
    }
}
