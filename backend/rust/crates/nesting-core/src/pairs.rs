//! Pair Pre-Interlocking discovery: finds tight 2-piece interlocking twin and cross templates
//! as decomposable warm-start hints for Periodic Tiling and Strip-Shrink Overlap Minimization.

use std::f64::consts::{PI, TAU};
use std::time::{Duration, Instant};

use crate::collision::{CollisionEngine, QueryScratch, G_SAFE};
use crate::geom::{compute_aabb, transform_points, Aabb};
use crate::model::{AnglePolicy, Instance, PieceType, Placement, Sheet};
use crate::raster::select_angles;

#[derive(Clone, Copy, Debug)]
pub struct PairMember {
    pub type_idx: usize,
    pub angle: f64,
    pub dx: f64,
    pub dy: f64,
}

#[derive(Clone, Debug)]
pub struct PiecePair {
    pub a: PairMember,
    pub b: PairMember,
    pub pair_aabb: Aabb,
    pub fill_gain: f64,
    pub is_twin: bool,
}

impl PiecePair {
    /// Materialize the pair as two independent `Placement`s centered at `(cx, cy)`.
    pub fn materialize(&self, set_a: usize, set_b: usize, cx: f64, cy: f64) -> [Placement; 2] {
        [
            Placement {
                set_id: set_a,
                type_idx: self.a.type_idx,
                angle: self.a.angle,
                cx: cx + self.a.dx,
                cy: cy + self.a.dy,
            },
            Placement {
                set_id: set_b,
                type_idx: self.b.type_idx,
                angle: self.b.angle,
                cx: cx + self.b.dx,
                cy: cy + self.b.dy,
            },
        ]
    }

    /// Rigidly rotate the entire pair by `rot` radians around `(0, 0)` and re-center `pair_aabb` around `(0, 0)`.
    pub fn rotated(&self, inst: &Instance, rot: f64) -> Option<Self> {
        let pt_a = &inst.pieces[self.a.type_idx];
        let pt_b = &inst.pieces[self.b.type_idx];
        if rot.abs() > 1e-6
            && (!matches!(pt_a.angle_policy, AnglePolicy::Free)
                || !matches!(pt_b.angle_policy, AnglePolicy::Free))
        {
            return None;
        }
        let (s, c) = rot.sin_cos();
        let rot_pt = |x: f64, y: f64| (c * x - s * y, s * x + c * y);
        let (ax0, ay0) = rot_pt(self.a.dx, self.a.dy);
        let (bx0, by0) = rot_pt(self.b.dx, self.b.dy);
        let ang_a = (self.a.angle + rot).rem_euclid(TAU);
        let ang_b = (self.b.angle + rot).rem_euclid(TAU);

        let mut va = Vec::with_capacity(pt_a.clean_local.len());
        let mut vb = Vec::with_capacity(pt_b.clean_local.len());
        transform_points(&pt_a.clean_local, ang_a, ax0, ay0, &mut va);
        transform_points(&pt_b.clean_local, ang_b, bx0, by0, &mut vb);
        let ab_a = compute_aabb(&va);
        let ab_b = compute_aabb(&vb);
        let min_x = ab_a.min_x.min(ab_b.min_x);
        let max_x = ab_a.max_x.max(ab_b.max_x);
        let min_y = ab_a.min_y.min(ab_b.min_y);
        let max_y = ab_a.max_y.max(ab_b.max_y);
        let mx = 0.5 * (min_x + max_x);
        let my = 0.5 * (min_y + max_y);

        Some(Self {
            a: PairMember {
                type_idx: self.a.type_idx,
                angle: ang_a,
                dx: ax0 - mx,
                dy: ay0 - my,
            },
            b: PairMember {
                type_idx: self.b.type_idx,
                angle: ang_b,
                dx: bx0 - mx,
                dy: by0 - my,
            },
            pair_aabb: Aabb {
                min_x: min_x - mx,
                min_y: min_y - my,
                max_x: max_x - mx,
                max_y: max_y - my,
            },
            fill_gain: self.fill_gain,
            is_twin: self.is_twin,
        })
    }
}

fn min_single_bbox_and_angles(pt: &PieceType) -> (f64, Vec<f64>) {
    let angs = select_angles(pt, 12, false);
    let mut scored: Vec<(f64, f64)> = Vec::with_capacity(angs.len());
    let mut buf = Vec::with_capacity(pt.clean_local.len());
    for &a in &angs {
        transform_points(&pt.clean_local, a, 0.0, 0.0, &mut buf);
        let b = compute_aabb(&buf);
        scored.push((b.width() * b.height(), a));
    }
    scored.sort_by(|x, y| x.0.total_cmp(&y.0).then_with(|| x.1.total_cmp(&y.1)));
    let min_area = scored.first().map(|x| x.0).unwrap_or(pt.area);
    let best_angs = scored.into_iter().take(4).map(|x| x.1).collect();
    (min_area, best_angs)
}

fn slide_along_axis<F>(mut pos: f64, target: f64, step: f64, mut fea: F) -> f64
where
    F: FnMut(f64) -> bool,
{
    let diff = target - pos;
    if diff.abs() <= step {
        return pos;
    }
    if fea(target) {
        return target;
    }
    let mut ok_p = pos;
    let mut bad_p = target;
    for _ in 0..14 {
        let mid = 0.5 * (ok_p + bad_p);
        if fea(mid) {
            ok_p = mid;
        } else {
            bad_p = mid;
        }
        if (ok_p - bad_p).abs() <= step {
            break;
        }
    }
    pos = ok_p;
    pos
}

#[allow(clippy::too_many_arguments)]
fn eval_contact_rotations(
    t1: usize,
    t2: usize,
    a1: f64,
    a2: f64,
    va: &[crate::geom::Pt],
    vb: &[crate::geom::Pt],
    dx_rel: f64,
    dy_rel: f64,
    area_sum: f64,
    single_fill: f64,
    min_gain: f64,
    sheet_l: f64,
    sheet_w: f64,
    both_free: bool,
) -> Option<PiecePair> {
    let mut best: Option<PiecePair> = None;
    let rot_steps = if both_free { 18usize } else { 1usize };
    for rk in 0..rot_steps {
        let rot = (rk as f64) * (PI / 18.0);
        let (s, c) = rot.sin_cos();
        let mut min_x = f64::INFINITY;
        let mut max_x = f64::NEG_INFINITY;
        let mut min_y = f64::INFINITY;
        let mut max_y = f64::NEG_INFINITY;
        for &p in va {
            let x = c * p.x - s * p.y;
            let y = s * p.x + c * p.y;
            min_x = min_x.min(x);
            max_x = max_x.max(x);
            min_y = min_y.min(y);
            max_y = max_y.max(y);
        }
        let rbx = c * dx_rel - s * dy_rel;
        let rby = s * dx_rel + c * dy_rel;
        for &p in vb {
            let x = c * p.x - s * p.y + rbx;
            let y = s * p.x + c * p.y + rby;
            min_x = min_x.min(x);
            max_x = max_x.max(x);
            min_y = min_y.min(y);
            max_y = max_y.max(y);
        }
        let pw = max_x - min_x;
        let ph = max_y - min_y;
        let fits_sheet = (pw <= sheet_l + 1e-6 && ph <= sheet_w + 1e-6)
            || (both_free && ph <= sheet_l + 1e-6 && pw <= sheet_w + 1e-6);
        if !fits_sheet || pw * ph <= 1e-6 {
            continue;
        }
        let pair_fill = area_sum / (pw * ph);
        let gain = pair_fill - single_fill;
        if gain >= min_gain && best.as_ref().is_none_or(|b| gain > b.fill_gain) {
            let mx = 0.5 * (min_x + max_x);
            let my = 0.5 * (min_y + max_y);
            let mut a_ang = (a1 + rot).rem_euclid(TAU);
            let mut b_ang = (a2 + rot).rem_euclid(TAU);
            let mut ax = -mx;
            let mut ay = -my;
            let mut bx = rbx - mx;
            let mut by = rby - my;
            let mut ab = Aabb {
                min_x: min_x - mx,
                min_y: min_y - my,
                max_x: max_x - mx,
                max_y: max_y - my,
            };
            if both_free && sheet_l >= sheet_w && ph > pw && ph <= sheet_l + 1e-6 && pw <= sheet_w + 1e-6
            {
                a_ang = (a_ang + std::f64::consts::FRAC_PI_2).rem_euclid(TAU);
                b_ang = (b_ang + std::f64::consts::FRAC_PI_2).rem_euclid(TAU);
                let (nax, nay) = (-ay, ax);
                let (nbx, nby) = (-by, bx);
                ax = nax;
                ay = nay;
                bx = nbx;
                by = nby;
                ab = Aabb {
                    min_x: -0.5 * ph,
                    min_y: -0.5 * pw,
                    max_x: 0.5 * ph,
                    max_y: 0.5 * pw,
                };
            }
            best = Some(PiecePair {
                a: PairMember {
                    type_idx: t1,
                    angle: a_ang,
                    dx: ax,
                    dy: ay,
                },
                b: PairMember {
                    type_idx: t2,
                    angle: b_ang,
                    dx: bx,
                    dy: by,
                },
                pair_aabb: ab,
                fill_gain: gain,
                is_twin: t1 == t2,
            });
        }
    }
    best
}

fn radial_inward_and_ortho_polish(
    eng: &CollisionEngine,
    sc: &mut QueryScratch,
    t2: usize,
    a2: f64,
    cx0: f64,
    cy0: f64,
    start_x: f64,
    start_y: f64,
) -> (f64, f64) {
    // Binary slide radially inward along vector from (start_x, start_y) toward (cx0, cy0)
    let mut bx = start_x;
    let mut by = start_y;
    let vx = cx0 - bx;
    let vy = cy0 - by;
    let vlen = (vx * vx + vy * vy).sqrt();
    if vlen > 0.1 {
        let frac = slide_along_axis(0.0, 1.0, 0.1 / vlen, |f| {
            eng.is_feasible_pose(None, t2, a2, bx + f * vx, by + f * vy, sc, G_SAFE)
        });
        bx += frac * vx;
        by += frac * vy;
    }
    bx = slide_along_axis(bx, cx0, 0.05, |x| {
        eng.is_feasible_pose(None, t2, a2, x, by, sc, G_SAFE)
    });
    by = slide_along_axis(by, cy0, 0.05, |y| {
        eng.is_feasible_pose(None, t2, a2, bx, y, sc, G_SAFE)
    });
    (bx, by)
}

#[allow(clippy::too_many_arguments)]
fn best_pair_pose(
    virt_inst: &Instance,
    t1: usize,
    t2: usize,
    a1: f64,
    a2: f64,
    bbox1: f64,
    bbox2: f64,
    sheet_l: f64,
    sheet_w: f64,
    deadline: Instant,
) -> Option<PiecePair> {
    let pt1 = &virt_inst.pieces[t1];
    let pt2 = &virt_inst.pieces[t2];
    let r_max = pt1.enclosing_radius + pt2.enclosing_radius + G_SAFE + 8.0;
    let side = virt_inst.sheet.l;
    let cx0 = 0.5 * side;
    let cy0 = 0.5 * side;

    let mut eng = CollisionEngine::new(virt_inst, 4, side, None);
    eng.add_piece(Placement {
        set_id: 1,
        type_idx: t1,
        angle: a1,
        cx: cx0,
        cy: cy0,
    });
    let mut sc = QueryScratch::new(4);

    let both_free = matches!(pt1.angle_policy, AnglePolicy::Free)
        && matches!(pt2.angle_policy, AnglePolicy::Free);
    let mut va = Vec::with_capacity(pt1.clean_local.len());
    let mut vb = Vec::with_capacity(pt2.clean_local.len());
    transform_points(&pt1.clean_local, a1, 0.0, 0.0, &mut va);
    transform_points(&pt2.clean_local, a2, 0.0, 0.0, &mut vb);

    let area_sum = pt1.area + pt2.area;
    let single_fill = area_sum / (bbox1 + bbox2).max(1e-6);
    let min_gain = if t1 == t2 { 0.025 } else { 0.045 };
    let mut best: Option<PiecePair> = None;
    let mut best_rel: Option<(f64, f64)> = None;

    for dir_k in 0..16 {
        if Instant::now() >= deadline {
            break;
        }
        let phi = (dir_k as f64) * (TAU / 16.0);
        let (uy, ux) = phi.sin_cos();
        let mut lo = 0.0_f64;
        let mut hi = r_max;
        if !eng.is_feasible_pose(None, t2, a2, cx0 + hi * ux, cy0 + hi * uy, &mut sc, G_SAFE) {
            continue;
        }
        for _ in 0..16 {
            let mid = 0.5 * (lo + hi);
            if eng.is_feasible_pose(None, t2, a2, cx0 + mid * ux, cy0 + mid * uy, &mut sc, G_SAFE)
            {
                hi = mid;
            } else {
                lo = mid;
            }
        }
        let bx0 = cx0 + hi * ux;
        let by0 = cy0 + hi * uy;
        let (tx, ty) = (-uy, ux);

        // Candidate contact slides: direct ortho, plus tangential + inward radial on both sides
        let mut contacts = [(0.0, 0.0); 3];
        contacts[0] = radial_inward_and_ortho_polish(&eng, &mut sc, t2, a2, cx0, cy0, bx0, by0);
        for (ci, sign) in [(1usize, 1.0_f64), (2usize, -1.0_f64)] {
            let td = slide_along_axis(0.0, sign * 0.5 * r_max, 0.25, |t| {
                eng.is_feasible_pose(None, t2, a2, bx0 + t * tx, by0 + t * ty, &mut sc, G_SAFE)
            });
            contacts[ci] = radial_inward_and_ortho_polish(
                &eng,
                &mut sc,
                t2,
                a2,
                cx0,
                cy0,
                bx0 + td * tx,
                by0 + td * ty,
            );
        }

        for &(bx, by) in &contacts {
            let dx_rel = bx - cx0;
            let dy_rel = by - cy0;
            if let Some(cand) = eval_contact_rotations(
                t1,
                t2,
                a1,
                a2,
                &va,
                &vb,
                dx_rel,
                dy_rel,
                area_sum,
                single_fill,
                min_gain,
                sheet_l,
                sheet_w,
                both_free,
            ) {
                if best.as_ref().is_none_or(|b| cand.fill_gain > b.fill_gain) {
                    best = Some(cand);
                    best_rel = Some((dx_rel, dy_rel));
                }
            }
        }
    }

    // Quick 1-pass relative angle micro-polish around best contact pose when rotation is free
    if both_free && Instant::now() < deadline {
        if let Some((dx_best, dy_best)) = best_rel {
            let r_dir = dx_best.hypot(dy_best).max(1e-6);
            let ux = dx_best / r_dir;
            let uy = dy_best / r_dir;
            let mut vb_alt = Vec::with_capacity(pt2.clean_local.len());
            for &da in &[-0.04_f64, 0.04, -0.10, 0.10] {
                if Instant::now() >= deadline {
                    break;
                }
                let na2 = (a2 + da).rem_euclid(TAU);
                let mut sx = cx0 + dx_best;
                let mut sy = cy0 + dy_best;
                if !eng.is_feasible_pose(None, t2, na2, sx, sy, &mut sc, G_SAFE) {
                    let push = slide_along_axis(40.0, 0.0, 0.25, |d| {
                        eng.is_feasible_pose(None, t2, na2, sx + d * ux, sy + d * uy, &mut sc, G_SAFE)
                    });
                    sx += push * ux;
                    sy += push * uy;
                }
                if !eng.is_feasible_pose(None, t2, na2, sx, sy, &mut sc, G_SAFE) {
                    continue;
                }
                let (bx, by) =
                    radial_inward_and_ortho_polish(&eng, &mut sc, t2, na2, cx0, cy0, sx, sy);
                transform_points(&pt2.clean_local, na2, 0.0, 0.0, &mut vb_alt);
                if let Some(cand) = eval_contact_rotations(
                    t1,
                    t2,
                    a1,
                    na2,
                    &va,
                    &vb_alt,
                    bx - cx0,
                    by - cy0,
                    area_sum,
                    single_fill,
                    min_gain,
                    sheet_l,
                    sheet_w,
                    both_free,
                ) {
                    if best.as_ref().is_none_or(|b| cand.fill_gain > b.fill_gain) {
                        best = Some(cand);
                    }
                }
            }
        }
    }

    best
}

/// Discover top 2-piece interlocking twin & cross-type templates in `< budget`.
pub fn discover_interlocking_pairs(inst: &Instance, budget: Duration) -> Vec<PiecePair> {
    discover_interlocking_pairs_with_ml(inst, budget, None)
}

/// Discover interlocking pairs, optionally pruning and prioritizing candidate pairs with ML `pair_scorer`.
pub fn discover_interlocking_pairs_with_ml(
    inst: &Instance,
    budget: Duration,
    ml: Option<&crate::ml_solver::MlModelWeights>,
) -> Vec<PiecePair> {
    if inst.ub == 0 || inst.pieces.is_empty() || budget.is_zero() {
        return Vec::new();
    }
    let deadline = Instant::now() + budget;

    let max_area = inst
        .pieces
        .iter()
        .filter(|p| !p.is_circle())
        .map(|p| p.area)
        .fold(0.0_f64, f64::max);
    if max_area <= 0.0 {
        return Vec::new();
    }

    let mut poly_types: Vec<usize> = inst
        .pieces
        .iter()
        .enumerate()
        .filter(|(_, p)| !p.is_circle() && p.area >= 0.08 * max_area)
        .map(|(ti, _)| ti)
        .collect();
    if poly_types.is_empty() {
        return Vec::new();
    }
    poly_types.sort_by(|&a, &b| inst.pieces[b].area.total_cmp(&inst.pieces[a].area));
    poly_types.truncate(8);

    let max_r = poly_types
        .iter()
        .map(|&ti| inst.pieces[ti].enclosing_radius)
        .fold(10.0_f64, f64::max);
    let virt_side = (4.5 * max_r + 120.0).max(500.0);
    let virt_inst = Instance {
        sheet: Sheet {
            l: virt_side,
            w: virt_side,
            obstacles: Vec::new(),
        },
        pieces: inst.pieces.clone(),
        set_area: inst.set_area,
        pieces_per_set: inst.pieces_per_set,
        ub: inst.ub,
    };

    let mut single_info: Vec<(f64, Vec<f64>)> = vec![(1.0, Vec::new()); inst.pieces.len()];
    for &ti in &poly_types {
        single_info[ti] = min_single_bbox_and_angles(&inst.pieces[ti]);
    }

    let mut out: Vec<PiecePair> = Vec::new();

    // 1. Same-type twins (180-deg flip + same/offset orientation)
    for &ti in &poly_types {
        if Instant::now() >= deadline {
            break;
        }
        let pt = &inst.pieces[ti];
        if pt.quantity * inst.ub < 2 {
            continue;
        }
        let (bbox1, ref top_a) = single_info[ti];
        let mut best_twin: Option<PiecePair> = None;

        for &a1 in top_a.iter().take(2) {
            let cand_a2: Vec<f64> = match &pt.angle_policy {
                AnglePolicy::Free => vec![
                    (a1 + PI).rem_euclid(TAU),
                    a1,
                ],
                AnglePolicy::Discrete(v) => v.iter().copied().take(6).collect(),
            };
            for a2 in cand_a2 {
                if Instant::now() >= deadline {
                    break;
                }
                if let Some(p) = best_pair_pose(
                    &virt_inst,
                    ti,
                    ti,
                    a1,
                    a2,
                    bbox1,
                    bbox1,
                    inst.sheet.l,
                    inst.sheet.w,
                    deadline,
                ) {
                    if best_twin.as_ref().is_none_or(|b| p.fill_gain > b.fill_gain) {
                        best_twin = Some(p);
                    }
                }
            }
        }
        if let Some(p) = best_twin {
            out.push(p);
        }
    }

    let try_cross_pair = |t1: usize, t2: usize, out: &mut Vec<PiecePair>| {
        let (bbox1, ref angs1) = single_info[t1];
        let (bbox2, ref angs2) = single_info[t2];
        let mut best_cross: Option<PiecePair> = None;
        for &a1 in angs1.iter().take(2) {
            for &a2 in angs2.iter().take(4) {
                if Instant::now() >= deadline {
                    break;
                }
                if let Some(p) = best_pair_pose(
                    &virt_inst,
                    t1,
                    t2,
                    a1,
                    a2,
                    bbox1,
                    bbox2,
                    inst.sheet.l,
                    inst.sheet.w,
                    deadline,
                ) {
                    if best_cross
                        .as_ref()
                        .is_none_or(|b| p.fill_gain > b.fill_gain)
                    {
                        best_cross = Some(p);
                    }
                }
            }
        }
        if let Some(p) = best_cross {
            out.push(p);
        }
    };

    // 2. Cross-type large complements (top-4 x top-4) + 3. Concave bay complements
    let mut cross_cands: Vec<(usize, usize, f64)> = Vec::new();
    let top4_len = poly_types.len().min(4);
    for idx_i in 0..top4_len {
        for idx_j in (idx_i + 1)..top4_len {
            let (t1, t2) = (poly_types[idx_i], poly_types[idx_j]);
            let s = ml.map(|w| w.score_pair(inst, t1, t2)).unwrap_or(1.0);
            cross_cands.push((t1, t2, s));
        }
    }

    // 3. Concave bay complements (concave top-3 x smaller filler types)
    if poly_types.len() > top4_len {
        for &t1 in poly_types.iter().take(top4_len.min(3)) {
            let pt1 = &inst.pieces[t1];
            let hull_area =
                crate::geom::signed_area(&crate::geom::convex_hull(&pt1.clean_local)).abs();
            if hull_area <= 1e-9 || pt1.area / hull_area >= 0.82 {
                continue;
            }
            for &t2 in &poly_types[top4_len..] {
                if !cross_cands
                    .iter()
                    .any(|&(a, b, _)| (a == t1 && b == t2) || (a == t2 && b == t1))
                {
                    let s = ml.map(|w| w.score_pair(inst, t1, t2)).unwrap_or(1.0);
                    cross_cands.push((t1, t2, s));
                }
            }
        }
    }

    if ml.is_some() {
        cross_cands.sort_by(|a, b| b.2.total_cmp(&a.2));
        // Keep top-2 as fallback if all ML scores are low, otherwise prune < 0.35 and cap at 6.
        let mut kept = 0usize;
        cross_cands.retain(|c| {
            let keep = kept < 2 || c.2 >= 0.35;
            if keep {
                kept += 1;
            }
            keep
        });
        cross_cands.truncate(6);
    }
    for (t1, t2, _) in cross_cands {
        if Instant::now() >= deadline {
            break;
        }
        try_cross_pair(t1, t2, &mut out);
    }

    out.sort_by(|a, b| {
        let sa = a.fill_gain
            + ml.map(|w| 0.5 * w.score_pair(inst, a.a.type_idx, a.b.type_idx))
                .unwrap_or(0.0);
        let sb = b.fill_gain
            + ml.map(|w| 0.5 * w.score_pair(inst, b.a.type_idx, b.b.type_idx))
                .unwrap_or(0.0);
        sb.total_cmp(&sa)
    });
    out.truncate(12);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::parse_instance;

    #[test]
    fn test_discover_tapered_twin_and_discrete_policy() {
        let mut inst = parse_instance(
            r#"{"L":2000,"W":500,"pieces":[
                {"id":"T","quantity":2,"vertices":[[0,0],[100,0],[0,40]]},
                {"id":"C","quantity":2,"radius":30}
            ]}"#,
        )
        .unwrap();
        let pairs = discover_interlocking_pairs(&inst, Duration::from_millis(120));
        assert!(!pairs.is_empty());
        let top = &pairs[0];
        assert_eq!(top.a.type_idx, 0);
        assert_eq!(top.b.type_idx, 0);
        assert!(top.fill_gain >= 0.25);

        let twin = top.materialize(1, 1, 500.0, 250.0);
        let full_set = vec![
            twin[0],
            twin[1],
            Placement { set_id: 1, type_idx: 1, angle: 0.0, cx: 100.0, cy: 100.0 },
            Placement { set_id: 1, type_idx: 1, angle: 0.0, cx: 300.0, cy: 100.0 },
        ];
        let rep = crate::verify::verify_placements(&inst, &full_set, G_SAFE, 0.0);
        assert!(rep.valid && rep.errors.is_empty(), "errors: {:?}", rep.errors);

        inst.pieces[0].angle_policy = AnglePolicy::Discrete(vec![0.0]);
        let restricted = discover_interlocking_pairs(&inst, Duration::from_millis(80));
        for p in &restricted {
            assert!((p.a.angle - 0.0).abs() < 1e-6 && (p.b.angle - 0.0).abs() < 1e-6);
        }

        // Slanted/tapered trapezoid pair: tangential slide should interlock cleanly
        let trap = parse_instance(
            r#"{"L":2000,"W":500,"pieces":[{"id":"Z","quantity":2,"vertices":[[0,0],[120,0],[90,80],[20,80]]}]}"#,
        )
        .unwrap();
        let tp = discover_interlocking_pairs(&trap, Duration::from_millis(120));
        assert!(!tp.is_empty() && tp[0].fill_gain >= 0.05);
        let placed = tp[0].materialize(1, 1, 500.0, 250.0);
        let trep = crate::verify::verify_placements(&trap, &placed, G_SAFE, 0.0);
        assert!(trep.valid && trep.errors.is_empty() && trep.n == 1);
    }

    #[test]
    fn test_discover_concave_bay_and_fifth_filler_cross_pair() {
        // Piece 0: concave U-bay (area = 12400, hull_area = 19600, solidity ~0.63)
        // Pieces 1..3: mid-sized convex decoys filling ranks 1..3 (area = 9000, 8550, 8100)
        // Piece 4: 5th-ranked filler (area = 5600 >= 0.08 * 12400) fitting inside U-bay
        let inst = parse_instance(
            r#"{"L":600,"W":400,"pieces":[
                {"id":"UBAY","quantity":1,"vertices":[[0,0],[140,0],[140,30],[50,30],[50,110],[140,110],[140,140],[0,140]]},
                {"id":"D1","quantity":1,"vertices":[[0,0],[100,0],[100,90],[0,90]]},
                {"id":"D2","quantity":1,"vertices":[[0,0],[95,0],[95,90],[0,90]]},
                {"id":"D3","quantity":1,"vertices":[[0,0],[90,0],[90,90],[0,90]]},
                {"id":"FILL","quantity":1,"vertices":[[0,0],[80,0],[80,70],[0,70]]}
            ]}"#,
        )
        .unwrap();
        let pairs = discover_interlocking_pairs(&inst, Duration::from_millis(400));
        assert!(
            pairs.iter().any(|p| {
                (p.a.type_idx == 0 && p.b.type_idx == 4)
                    || (p.a.type_idx == 4 && p.b.type_idx == 0)
            }),
            "expected cross-pair between concave rank-0 and filler rank-4; got {:?}",
            pairs
                .iter()
                .map(|p| (p.a.type_idx, p.b.type_idx, p.fill_gain))
                .collect::<Vec<_>>()
        );
    }
}
