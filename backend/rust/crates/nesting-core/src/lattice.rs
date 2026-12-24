//! Lever 1: Proxy-Accelerated Per-Type Double-Lattice Strip-Block Seeder + Spill-to-Filler + Progressive Shrink Repair.

use std::f64::consts::{FRAC_PI_2, PI, TAU};
use std::time::{Duration, Instant};

use crate::collision::{CollisionEngine, QueryScratch, G_SAFE};
use crate::geom::{compute_aabb, transform_points, Aabb, Pt};
use crate::model::{AnglePolicy, Instance, PieceType, Placement};
use crate::overlap::slide_compact_left;
use crate::raster::{place_partial_with_masks, select_angles, PlaceScoreMode, RasterMasks};
use crate::verify::{compute_used_x, VerifiedLayout};

const EDGE_PAD: f64 = 1e-4;
const SLIDE_SLACK: f64 = 0.02;

#[derive(Clone, Debug)]
pub struct TypeLattice {
    pub type_idx: usize,
    /// `(angle, dx_from_col_min_x, cy)` for even columns (`col % 2 == 0`), inside `[0, W]`.
    pub even_col: Vec<(f64, f64, f64)>,
    /// `(angle, dx_from_col_min_x, cy)` for odd columns (`col % 2 == 1`), inside `[0, W]`.
    pub odd_col: Vec<(f64, f64, f64)>,
    /// X offset of `odd_col` relative to `even_col` (strictly collision-free at `G_SAFE`).
    pub dx_even_to_odd: f64,
    /// X period from `even_col` #0 to `even_col` #2 (strictly collision-free against cols 0 & 1).
    pub dx_period2: f64,
    pub col_width_even: f64,
    pub col_width_odd: f64,
    /// `((even_col.len() + odd_col.len()) * pt.area) / (dx_period2 * sheet.w)`.
    pub strip_density: f64,
}

#[inline]
fn angle_dist(a: f64, b: f64) -> f64 {
    let d = (a - b).abs().rem_euclid(TAU);
    d.min(TAU - d)
}

#[inline]
fn angle_dist_mod_pi(a: f64, b: f64) -> f64 {
    let d = (a - b).abs().rem_euclid(PI);
    d.min(PI - d)
}

fn angle_allowed(pt: &PieceType, ang: f64) -> Option<f64> {
    let norm = ang.rem_euclid(TAU);
    match &pt.angle_policy {
        AnglePolicy::Free => Some(norm),
        AnglePolicy::Discrete(v) => v.iter().copied().find(|&a| angle_dist(a, norm) < 1e-4),
    }
}

fn make_engine<'a>(
    inst: &'a Instance,
    cap: usize,
    l_eff: f64,
    use_proxy: bool,
) -> CollisionEngine<'a> {
    if use_proxy {
        CollisionEngine::new_proxy(inst, cap, l_eff, None)
    } else {
        CollisionEngine::new(inst, cap, l_eff, None)
    }
}

fn pose_aabb(pt: &PieceType, ang: f64, cx: f64, cy: f64, buf: &mut Vec<Pt>) -> Aabb {
    if let Some(r) = pt.circle_radius() {
        Aabb {
            min_x: cx - r,
            min_y: cy - r,
            max_x: cx + r,
            max_y: cy + r,
        }
    } else {
        transform_points(&pt.clean_local, ang, cx, cy, buf);
        compute_aabb(buf)
    }
}

fn column_aabb(pt: &PieceType, members: &[(f64, f64, f64)], buf: &mut Vec<Pt>) -> Option<Aabb> {
    let mut acc = Aabb {
        min_x: f64::INFINITY,
        min_y: f64::INFINITY,
        max_x: f64::NEG_INFINITY,
        max_y: f64::NEG_INFINITY,
    };
    for &(ang, dx, cy) in members {
        let b = pose_aabb(pt, ang, dx, cy, buf);
        acc.min_x = acc.min_x.min(b.min_x);
        acc.min_y = acc.min_y.min(b.min_y);
        acc.max_x = acc.max_x.max(b.max_x);
        acc.max_y = acc.max_y.max(b.max_y);
    }
    if acc.min_x.is_finite() {
        Some(acc)
    } else {
        None
    }
}

fn normalize_col(
    pt: &PieceType,
    w: f64,
    raw: &[(f64, f64, f64)],
    buf: &mut Vec<Pt>,
) -> Option<(Vec<(f64, f64, f64)>, f64)> {
    let bb = column_aabb(pt, raw, buf)?;
    if bb.min_y < -1e-7 || bb.max_y > w + 1e-7 {
        return None;
    }
    let y_bump = if bb.min_y < 0.0 {
        -bb.min_y + 1e-5
    } else if bb.max_y > w {
        w - bb.max_y - 1e-5
    } else {
        0.0
    };
    let shift_x = -bb.min_x;
    let out: Vec<(f64, f64, f64)> = raw
        .iter()
        .map(|&(ang, x, cy)| (ang, x + shift_x, cy + y_bump))
        .collect();
    let norm_bb = column_aabb(pt, &out, buf)?;
    if norm_bb.min_y < 0.0 || norm_bb.max_y > w {
        return None;
    }
    Some((out, norm_bb.width()))
}

fn col_feasible_against(
    eng: &CollisionEngine,
    sc: &mut QueryScratch,
    type_idx: usize,
    members: &[(f64, f64, f64)],
    x_shift: f64,
) -> bool {
    members.iter().all(|&(ang, dx, cy)| {
        eng.is_feasible_pose(None, type_idx, ang, x_shift + dx, cy, sc, G_SAFE)
    })
}

fn verify_col_self(
    inst_disc: &Instance,
    type_idx: usize,
    members: &[(f64, f64, f64)],
    x_shift: f64,
    col_w: f64,
    use_proxy: bool,
) -> bool {
    let l_eff = (x_shift + col_w + 50.0).max(inst_disc.sheet.l);
    let mut eng = make_engine(inst_disc, members.len() + 2, l_eff, use_proxy);
    let mut sc = QueryScratch::new(members.len() + 2);
    for (idx, &(ang, dx, cy)) in members.iter().enumerate() {
        let cx = x_shift + dx;
        if !eng.is_feasible_pose(None, type_idx, ang, cx, cy, &mut sc, G_SAFE) {
            return false;
        }
        eng.add_piece(Placement {
            set_id: idx + 1,
            type_idx,
            angle: ang,
            cx,
            cy,
        });
    }
    true
}

#[allow(clippy::too_many_arguments)]
fn find_tight_x_shift_steps(
    inst_disc: &Instance,
    existing: &[Placement],
    type_idx: usize,
    members: &[(f64, f64, f64)],
    members_w: f64,
    hi_x_init: f64,
    lo_x: f64,
    steps: usize,
    iters: usize,
    use_proxy: bool,
) -> Option<f64> {
    let lo = lo_x.max(EDGE_PAD);
    let mut hi = hi_x_init.max(lo + 1.0);
    let l_eff = (hi + members_w + 100.0).max(inst_disc.sheet.l * 2.0);
    let mut eng = make_engine(inst_disc, existing.len() + members.len() + 4, l_eff, use_proxy);
    let mut sc = QueryScratch::new(existing.len() + members.len() + 4);
    for &pl in existing {
        eng.add_piece(pl);
    }

    let mut found_hi = false;
    for _ in 0..4 {
        if hi + members_w + 10.0 <= eng.l_eff
            && col_feasible_against(&eng, &mut sc, type_idx, members, hi)
        {
            found_hi = true;
            break;
        }
        hi += members_w.max(20.0) + G_SAFE;
        if hi + members_w + 10.0 > eng.l_eff {
            eng.set_l_eff(hi + members_w + 100.0);
        }
    }
    if !found_hi {
        return None;
    }

    let mut best_ok = hi;
    let mut bracket_fail: Option<f64> = None;
    for k in 1..=steps {
        let x = hi - (hi - lo) * (k as f64) / (steps as f64);
        if col_feasible_against(&eng, &mut sc, type_idx, members, x) {
            best_ok = x;
            bracket_fail = None;
        } else {
            bracket_fail = Some(x);
        }
    }

    let mut l_b = bracket_fail.unwrap_or(lo);
    let mut r_b = best_ok;
    if bracket_fail.is_some() {
        for _ in 0..iters {
            let mid = 0.5 * (l_b + r_b);
            if col_feasible_against(&eng, &mut sc, type_idx, members, mid) {
                r_b = mid;
            } else {
                l_b = mid;
            }
        }
    }
    let final_x = r_b + SLIDE_SLACK;
    if col_feasible_against(&eng, &mut sc, type_idx, members, final_x) {
        Some(final_x)
    } else if col_feasible_against(&eng, &mut sc, type_idx, members, r_b) {
        Some(r_b)
    } else {
        Some(hi)
    }
}

#[allow(clippy::too_many_arguments)]
fn find_tight_x_shift(
    inst_disc: &Instance,
    existing: &[Placement],
    type_idx: usize,
    members: &[(f64, f64, f64)],
    members_w: f64,
    hi_x_init: f64,
    lo_x: f64,
    use_proxy: bool,
) -> Option<f64> {
    find_tight_x_shift_steps(
        inst_disc, existing, type_idx, members, members_w, hi_x_init, lo_x, 10, 14, use_proxy,
    )
}

#[allow(clippy::too_many_arguments)]
fn find_tight_x_shift_fast(
    inst_disc: &Instance,
    existing: &[Placement],
    type_idx: usize,
    members: &[(f64, f64, f64)],
    members_w: f64,
    hi_x_init: f64,
    lo_x: f64,
    use_proxy: bool,
) -> Option<f64> {
    find_tight_x_shift_steps(
        inst_disc, existing, type_idx, members, members_w, hi_x_init, lo_x, 6, 10, use_proxy,
    )
}

fn fast_self_col_sd(
    inst_disc: &Instance,
    type_idx: usize,
    raw_col: &[(f64, f64, f64)],
    use_proxy: bool,
    buf: &mut Vec<Pt>,
) -> Option<f64> {
    if raw_col.is_empty() {
        return None;
    }
    let pt = &inst_disc.pieces[type_idx];
    let (col_norm, col_w) = normalize_col(pt, inst_disc.sheet.w, raw_col, buf)?;
    let x0 = EDGE_PAD;
    let col0 = col_to_placements(type_idx, &col_norm, x0, 1);
    let x1 = find_tight_x_shift_fast(
        inst_disc,
        &col0,
        type_idx,
        &col_norm,
        col_w,
        x0 + col_w + G_SAFE + 1.0,
        x0,
        use_proxy,
    )?;
    let dx = x1 - x0;
    if dx <= 1e-4 {
        return None;
    }
    Some((col_norm.len() as f64 * pt.area) / (dx * inst_disc.sheet.w))
}

fn col_to_placements(
    type_idx: usize,
    members: &[(f64, f64, f64)],
    x_shift: f64,
    start_sid: usize,
) -> Vec<Placement> {
    members
        .iter()
        .enumerate()
        .map(|(k, &(ang, dx, cy))| Placement {
            set_id: start_sid + k,
            type_idx,
            angle: ang,
            cx: x_shift + dx,
            cy,
        })
        .collect()
}

fn eval_two_col_lattice(
    inst_disc: &Instance,
    type_idx: usize,
    even_raw: &[(f64, f64, f64)],
    odd_raw: &[(f64, f64, f64)],
    use_proxy: bool,
    buf: &mut Vec<Pt>,
) -> Option<TypeLattice> {
    if even_raw.is_empty() || odd_raw.is_empty() {
        return None;
    }
    let pt = &inst_disc.pieces[type_idx];
    let (even_col, col_width_even) = normalize_col(pt, inst_disc.sheet.w, even_raw, buf)?;
    let (odd_col, col_width_odd) = normalize_col(pt, inst_disc.sheet.w, odd_raw, buf)?;

    if !verify_col_self(inst_disc, type_idx, &even_col, EDGE_PAD, col_width_even, use_proxy) {
        return None;
    }
    if !verify_col_self(inst_disc, type_idx, &odd_col, EDGE_PAD, col_width_odd, use_proxy) {
        return None;
    }

    let x0 = EDGE_PAD;
    let col0 = col_to_placements(type_idx, &even_col, x0, 1);
    let x1 = find_tight_x_shift(
        inst_disc,
        &col0,
        type_idx,
        &odd_col,
        col_width_odd,
        x0 + col_width_even + G_SAFE + 1.0,
        x0,
        use_proxy,
    )?;
    let dx_even_to_odd = x1 - x0;

    let mut cols01 = col0;
    cols01.extend(col_to_placements(type_idx, &odd_col, x1, 10_000));
    let x2 = find_tight_x_shift(
        inst_disc,
        &cols01,
        type_idx,
        &even_col,
        col_width_even,
        x1 + col_width_odd + G_SAFE + 1.0,
        x1,
        use_proxy,
    )?;
    let mut dx_period2 = x2 - x0;
    if dx_period2 <= 1e-4 {
        return None;
    }

    // Verify col 3 clears cols 1 & 2 (catch deep right overhangs)
    let x2_eff = x0 + dx_period2;
    let mut cols12 = col_to_placements(type_idx, &odd_col, x1, 20_000);
    cols12.extend(col_to_placements(type_idx, &even_col, x2_eff, 30_000));
    let x3_min = find_tight_x_shift(
        inst_disc,
        &cols12,
        type_idx,
        &odd_col,
        col_width_odd,
        x2_eff + dx_even_to_odd + col_width_even + G_SAFE + 1.0,
        x2_eff,
        use_proxy,
    )?;
    let dx_needed = x3_min - x0 - dx_even_to_odd;
    if dx_needed > dx_period2 {
        dx_period2 = dx_needed;
    }

    let max_span_col = x0 + dx_period2 + dx_even_to_odd + col_width_odd;
    if col_width_even > inst_disc.sheet.l || col_width_odd > inst_disc.sheet.l || max_span_col <= 0.0
    {
        return None;
    }

    let strip_density =
        ((even_col.len() + odd_col.len()) as f64 * pt.area) / (dx_period2 * inst_disc.sheet.w);

    Some(TypeLattice {
        type_idx,
        even_col,
        odd_col,
        dx_even_to_odd,
        dx_period2,
        col_width_even,
        col_width_odd,
        strip_density,
    })
}

/// Binary-search smallest `cy` >= `lo_cy` where `(type_idx, ang, cx, cy)` clears all `existing`.
#[allow(clippy::too_many_arguments)]
fn find_tight_cy_above(
    inst_disc: &Instance,
    existing: &[Placement],
    type_idx: usize,
    ang: f64,
    cx: f64,
    lo_cy: f64,
    hi_cy: f64,
    max_w_hint: f64,
    use_proxy: bool,
) -> Option<f64> {
    if lo_cy > hi_cy {
        return None;
    }
    let mut eng = make_engine(
        inst_disc,
        existing.len() + 2,
        inst_disc.sheet.l.max(max_w_hint + 100.0),
        use_proxy,
    );
    let mut sc = QueryScratch::new(existing.len() + 2);
    for &pl in existing {
        eng.add_piece(pl);
    }
    if !eng.is_feasible_pose(None, type_idx, ang, cx, hi_cy, &mut sc, G_SAFE) {
        return None;
    }
    let mut l_b = lo_cy;
    let mut r_b = hi_cy;
    for _ in 0..14 {
        let mid = 0.5 * (l_b + r_b);
        if eng.is_feasible_pose(None, type_idx, ang, cx, mid, &mut sc, G_SAFE) {
            r_b = mid;
        } else {
            l_b = mid;
        }
    }
    let y = (r_b + SLIDE_SLACK).min(hi_cy);
    if eng.is_feasible_pose(None, type_idx, ang, cx, y, &mut sc, G_SAFE) {
        Some(y)
    } else {
        Some(r_b)
    }
}

fn build_same_angle_col(
    inst_disc: &Instance,
    type_idx: usize,
    ang: f64,
    use_proxy: bool,
    buf: &mut Vec<Pt>,
) -> Option<(Vec<(f64, f64, f64)>, f64)> {
    let pt = &inst_disc.pieces[type_idx];
    let w = inst_disc.sheet.w;
    let b0 = pose_aabb(pt, ang, 0.0, 0.0, buf);
    let pw = b0.width();
    let ph = b0.height();
    if ph > w + 1e-7 || pw > inst_disc.sheet.l + 1e-7 {
        return None;
    }
    let pad_y = if ph <= w - 2.0 * EDGE_PAD { EDGE_PAD } else { 0.0 };
    let cx0 = -b0.min_x + EDGE_PAD;
    let cy0 = -b0.min_y + pad_y;
    let max_cy = w - b0.max_y - pad_y;
    if cy0 > max_cy + 1e-9 {
        return None;
    }

    let p0 = Placement {
        set_id: 1,
        type_idx,
        angle: ang,
        cx: cx0,
        cy: cy0,
    };
    let hi_cy1 = (cy0 + ph + G_SAFE + 1.0).min(max_cy);
    let dy = if cy0 + ph + G_SAFE + SLIDE_SLACK <= w - pad_y {
        match find_tight_cy_above(
            inst_disc,
            &[p0],
            type_idx,
            ang,
            cx0,
            cy0,
            hi_cy1,
            pw + 20.0,
            use_proxy,
        ) {
            Some(cy1) => (cy1 - cy0).max(1.0),
            None => ph + G_SAFE + SLIDE_SLACK,
        }
    } else {
        ph + G_SAFE + SLIDE_SLACK
    };

    let mut col = Vec::new();
    let mut k = 0usize;
    loop {
        let cy = cy0 + (k as f64) * dy;
        if cy > max_cy + 1e-9 {
            break;
        }
        col.push((ang, cx0, cy));
        k += 1;
        if k > 256 {
            break;
        }
    }
    if col.is_empty() {
        return None;
    }
    Some((col, dy))
}

#[inline]
fn is_compact_lattice(lat: &TypeLattice) -> bool {
    let dx2 = (lat.dx_period2 - lat.dx_even_to_odd).max(1e-6);
    lat.col_width_even <= 1.07 * lat.dx_even_to_odd.max(1e-6)
        && lat.col_width_odd <= 1.07 * dx2
}

/// Maintain up to 5 distinct orientation/compactness buckets (mod PI) per piece type ranked by `strip_density`.
fn push_distinct_lattice(best: &mut Vec<TypeLattice>, cand: TypeLattice, primary_ang: f64) {
    if !cand.strip_density.is_finite() || cand.strip_density <= 0.0 {
        return;
    }
    let cand_pcs = cand.even_col.len() + cand.odd_col.len();
    let cand_compact = is_compact_lattice(&cand);
    for entry in best.iter_mut() {
        if angle_dist_mod_pi(entry.even_col[0].0, primary_ang) < 0.12
            && is_compact_lattice(entry) == cand_compact
        {
            let entry_pcs = entry.even_col.len() + entry.odd_col.len();
            if cand.strip_density > entry.strip_density + 1e-4
                || ((cand.strip_density - entry.strip_density).abs() <= 1e-4
                    && cand_pcs < entry_pcs)
            {
                *entry = cand;
                best.sort_by(|a, b| b.strip_density.total_cmp(&a.strip_density));
            }
            return;
        }
    }

    if best.len() < 5 {
        best.push(cand);
        best.sort_by(|a, b| b.strip_density.total_cmp(&a.strip_density));
    } else if cand.strip_density > best[4].strip_density {
        best[4] = cand;
        best.sort_by(|a, b| b.strip_density.total_cmp(&a.strip_density));
    }
}

fn discover_circle_lattices(inst_disc: &Instance, type_idx: usize, buf: &mut Vec<Pt>) -> Vec<TypeLattice> {
    let pt = &inst_disc.pieces[type_idx];
    let Some(r) = pt.circle_radius() else {
        return Vec::new();
    };
    let w = inst_disc.sheet.w;
    if 2.0 * r > w + 1e-7 || 2.0 * r > inst_disc.sheet.l + 1e-7 {
        return Vec::new();
    }
    let pad = if 2.0 * r <= w - 2.0 * EDGE_PAD { EDGE_PAD } else { 0.0 };
    let dy = 2.0 * r + G_SAFE + SLIDE_SLACK;
    let mut even = Vec::new();
    let mut y = r + pad;
    while y + r <= w - pad + 1e-7 {
        even.push((0.0, r, y));
        y += dy;
        if even.len() > 256 {
            break;
        }
    }
    if even.is_empty() {
        return Vec::new();
    }

    let mut out = Vec::new();
    // Staggered hexagonal circle lattice (exact mode)
    let mut odd_hex = Vec::new();
    let mut yh = r + pad + 0.5 * dy;
    while yh + r <= w - pad + 1e-7 {
        odd_hex.push((0.0, r, yh));
        yh += dy;
        if odd_hex.len() > 256 {
            break;
        }
    }
    if !odd_hex.is_empty() {
        if let Some(lat) = eval_two_col_lattice(inst_disc, type_idx, &even, &odd_hex, false, buf) {
            if lat.strip_density.is_finite() && lat.strip_density > 0.0 {
                out.push(lat);
            }
        }
    }
    // Rectangular lattice
    if let Some(lat) = eval_two_col_lattice(inst_disc, type_idx, &even, &even, false, buf) {
        if lat.strip_density.is_finite() && lat.strip_density > 0.0 {
            out.push(lat);
        }
    }
    out.sort_by(|a, b| b.strip_density.total_cmp(&a.strip_density));
    out
}

#[allow(clippy::too_many_arguments)]
fn build_family_b_pair_col(
    inst_disc: &Instance,
    type_idx: usize,
    theta: f64,
    theta_pi: f64,
    b0: &Aabb,
    bp: &Aabb,
    pad_y0: f64,
    pad_yp: f64,
    max_cy_0: f64,
    max_cy_p: f64,
    frac: f64,
    use_proxy: bool,
    buf: &mut Vec<Pt>,
) -> Option<(f64, Vec<(f64, f64, f64)>)> {
    let pt = &inst_disc.pieces[type_idx];
    let w = inst_disc.sheet.w;
    let max_w = b0.width().max(bp.width());
    let cx0 = -b0.min_x + max_w * 0.75 + 20.0;
    let cx1_align = cx0 + b0.min_x - bp.min_x;
    let cx1 = cx1_align + frac * b0.width();
    if cx1 + bp.min_x < EDGE_PAD {
        return None;
    }
    let cy0 = -b0.min_y + pad_y0;
    let p0 = Placement {
        set_id: 1,
        type_idx,
        angle: theta,
        cx: cx0,
        cy: cy0,
    };
    let w_hint = 3.0 * max_w + 100.0;
    let lo_cy1 = -bp.min_y + pad_yp;
    let hi_cy1 = (cy0 + b0.max_y - bp.min_y + G_SAFE + 2.0).min(max_cy_p);
    let cy1 = find_tight_cy_above(
        inst_disc,
        &[p0],
        type_idx,
        theta_pi,
        cx1,
        lo_cy1,
        hi_cy1,
        w_hint,
        use_proxy,
    )?;
    let p1 = Placement {
        set_id: 2,
        type_idx,
        angle: theta_pi,
        cx: cx1,
        cy: cy1,
    };
    let pair_top = (cy0 + b0.max_y).max(cy1 + bp.max_y);
    let hi_cy2 = (pair_top - b0.min_y + G_SAFE + 2.0).min(max_cy_0);
    let lo_cy2 = cy0 + 1.0;

    let mut pair_col = Vec::new();
    if lo_cy2 <= hi_cy2 {
        if let Some(cy2) = find_tight_cy_above(
            inst_disc,
            &[p0, p1],
            type_idx,
            theta,
            cx0,
            lo_cy2,
            hi_cy2,
            w_hint,
            use_proxy,
        ) {
            let dy_pair = cy2 - cy0;
            if dy_pair > 1.0 {
                let mut k = 0usize;
                loop {
                    let y_a = cy0 + (k as f64) * dy_pair;
                    let y_b = cy1 + (k as f64) * dy_pair;
                    if y_a <= max_cy_0 + 1e-9 && y_b <= max_cy_p + 1e-9 {
                        pair_col.push((theta, cx0, y_a));
                        pair_col.push((theta_pi, cx1, y_b));
                        k += 1;
                    } else {
                        if y_a <= max_cy_0 + 1e-9 {
                            pair_col.push((theta, cx0, y_a));
                        } else if y_b <= max_cy_p + 1e-9 {
                            pair_col.push((theta_pi, cx1, y_b));
                        }
                        break;
                    }
                    if k > 128 {
                        break;
                    }
                }
            }
        }
    }
    if pair_col.is_empty() && cy0 <= max_cy_0 + 1e-9 && cy1 <= max_cy_p + 1e-9 {
        pair_col.push((theta, cx0, cy0));
        pair_col.push((theta_pi, cx1, cy1));
    }
    if pair_col.is_empty() {
        return None;
    }

    let p0b = pose_aabb(pt, theta, cx0, cy0, buf);
    let p1b = pose_aabb(pt, theta_pi, cx1, cy1, buf);
    let pair_w = p0b.max_x.max(p1b.max_x) - p0b.min_x.min(p1b.min_x);
    let est_sd = (pair_col.len() as f64 * pt.area) / ((pair_w + G_SAFE) * w);
    Some((est_sd, pair_col))
}

/// True `p2` 3-copy horizontal row Family B builder: drops `p1` onto a 3-copy row
/// `[p0(cx0-dx_self), p0(cx0), p0(cx0+dx_self)]`, then drops `p2` onto `row0 U row1`.
#[allow(clippy::too_many_arguments)]
fn build_family_b_p2_row_col(
    inst_disc: &Instance,
    type_idx: usize,
    theta: f64,
    theta_pi: f64,
    b0: &Aabb,
    bp: &Aabb,
    pad_y0: f64,
    pad_yp: f64,
    max_cy_0: f64,
    max_cy_p: f64,
    dx_self: f64,
    frac: f64,
    use_proxy: bool,
    buf: &mut Vec<Pt>,
) -> Option<(f64, Vec<(f64, f64, f64)>)> {
    if dx_self <= 1e-4 {
        return None;
    }
    let pt = &inst_disc.pieces[type_idx];
    let w = inst_disc.sheet.w;
    let max_w = b0.width().max(bp.width());
    let cx0 = -b0.min_x + 1.65 * dx_self + EDGE_PAD + 10.0;
    if cx0 - dx_self + b0.min_x < EDGE_PAD {
        return None;
    }
    let cx1_align = cx0 + b0.min_x - bp.min_x;
    let cx1 = cx1_align + frac * dx_self;
    if cx1 + bp.min_x < EDGE_PAD || cx1 - dx_self + bp.min_x < EDGE_PAD {
        return None;
    }
    let cy0 = -b0.min_y + pad_y0;
    let row0 = [
        Placement {
            set_id: 1,
            type_idx,
            angle: theta,
            cx: cx0 - dx_self,
            cy: cy0,
        },
        Placement {
            set_id: 2,
            type_idx,
            angle: theta,
            cx: cx0,
            cy: cy0,
        },
        Placement {
            set_id: 3,
            type_idx,
            angle: theta,
            cx: cx0 + dx_self,
            cy: cy0,
        },
    ];
    let w_hint = 4.0 * dx_self + max_w + 100.0;
    let lo_cy1 = -bp.min_y + pad_yp;
    let hi_cy1 = (cy0 + b0.max_y - bp.min_y + G_SAFE + 2.0).min(max_cy_p);
    let cy1 = find_tight_cy_above(
        inst_disc, &row0, type_idx, theta_pi, cx1, lo_cy1, hi_cy1, w_hint, use_proxy,
    )?;

    let row01 = [
        row0[0],
        row0[1],
        row0[2],
        Placement {
            set_id: 4,
            type_idx,
            angle: theta_pi,
            cx: cx1 - dx_self,
            cy: cy1,
        },
        Placement {
            set_id: 5,
            type_idx,
            angle: theta_pi,
            cx: cx1,
            cy: cy1,
        },
        Placement {
            set_id: 6,
            type_idx,
            angle: theta_pi,
            cx: cx1 + dx_self,
            cy: cy1,
        },
    ];
    let pair_top = (cy0 + b0.max_y).max(cy1 + bp.max_y);
    let hi_cy2 = (pair_top - b0.min_y + G_SAFE + 2.0).min(max_cy_0);
    let lo_cy2 = cy0 + 1.0;

    let mut pair_col = Vec::new();
    if lo_cy2 <= hi_cy2 {
        if let Some(cy2) = find_tight_cy_above(
            inst_disc, &row01, type_idx, theta, cx0, lo_cy2, hi_cy2, w_hint, use_proxy,
        ) {
            let dy_pair = cy2 - cy0;
            if dy_pair > 1.0 {
                let mut k = 0usize;
                loop {
                    let y_a = cy0 + (k as f64) * dy_pair;
                    let y_b = cy1 + (k as f64) * dy_pair;
                    if y_a <= max_cy_0 + 1e-9 && y_b <= max_cy_p + 1e-9 {
                        pair_col.push((theta, cx0, y_a));
                        pair_col.push((theta_pi, cx1, y_b));
                        k += 1;
                    } else {
                        if y_a <= max_cy_0 + 1e-9 {
                            pair_col.push((theta, cx0, y_a));
                        } else if y_b <= max_cy_p + 1e-9 {
                            pair_col.push((theta_pi, cx1, y_b));
                        }
                        break;
                    }
                    if k > 128 {
                        break;
                    }
                }
            }
        }
    }
    if pair_col.is_empty() && cy0 <= max_cy_0 + 1e-9 && cy1 <= max_cy_p + 1e-9 {
        pair_col.push((theta, cx0, cy0));
        pair_col.push((theta_pi, cx1, cy1));
    }
    if pair_col.is_empty() {
        return None;
    }

    let _ = pose_aabb(pt, theta, cx0, cy0, buf);
    let est_sd = (pair_col.len() as f64 * pt.area) / (dx_self * w);
    Some((est_sd, pair_col))
}

#[allow(clippy::too_many_arguments)]
fn eval_family_b_col(
    inst_disc: &Instance,
    type_idx: usize,
    theta: f64,
    pad_y0: f64,
    pad_yp: f64,
    pair_col: &[(f64, f64, f64)],
    use_proxy: bool,
    buf: &mut Vec<Pt>,
    best: &mut Vec<TypeLattice>,
) {
    let pt = &inst_disc.pieces[type_idx];
    let w = inst_disc.sheet.w;
    if let Some(lat) = eval_two_col_lattice(inst_disc, type_idx, pair_col, pair_col, use_proxy, buf)
    {
        push_distinct_lattice(best, lat, theta);
    }

    if let Some((col_norm, col_w)) = normalize_col(pt, w, pair_col, buf) {
        let mut odd_flip = Vec::with_capacity(col_norm.len());
        let mut all_ok = true;
        for &(a, x, y) in &col_norm {
            if let Some(ap) = angle_allowed(pt, a + PI) {
                odd_flip.push((ap, col_w - x, w - y));
            } else {
                all_ok = false;
                break;
            }
        }
        if all_ok {
            if let Some(lat) =
                eval_two_col_lattice(inst_disc, type_idx, &col_norm, &odd_flip, use_proxy, buf)
            {
                push_distinct_lattice(best, lat, theta);
            }
        }

        if let Some(cb) = column_aabb(pt, &col_norm, buf) {
            let slack_h = (w - cb.height() - 2.0 * pad_y0.min(pad_yp)).max(0.0);
            if slack_h > 1.0 {
                let odd_top: Vec<(f64, f64, f64)> =
                    col_norm.iter().map(|&(a, x, y)| (a, x, y + slack_h)).collect();
                if let Some(lat) =
                    eval_two_col_lattice(inst_disc, type_idx, &col_norm, &odd_top, use_proxy, buf)
                {
                    push_distinct_lattice(best, lat, theta);
                }
            }
        }
    }
}

fn discover_polygon_lattices(
    inst_disc: &Instance,
    type_idx: usize,
    area_share: f64,
    deadline: Instant,
    buf: &mut Vec<Pt>,
) -> Vec<TypeLattice> {
    let pt = &inst_disc.pieces[type_idx];
    let w = inst_disc.sheet.w;
    let is_free = matches!(pt.angle_policy, AnglePolicy::Free);
    let is_major = area_share >= 0.035;
    let deep_free = is_free && is_major;
    let mut best = Vec::new();
    let mut base_angles = Vec::new();
    if is_free {
        let cap = if is_major { 14 } else { 8 };
        let raw = select_angles(pt, if is_major { 20 } else { 12 }, false);
        for cand in [0.0, FRAC_PI_2] {
            base_angles.push(cand);
        }
        if let Some(&a_h) = raw.first() {
            for cand in [a_h, a_h + FRAC_PI_2] {
                let norm = cand.rem_euclid(TAU);
                if !base_angles.iter().any(|&ex| angle_dist_mod_pi(ex, norm) < 0.018) {
                    base_angles.push(norm);
                }
            }
        }
        for a in raw {
            let norm = a.rem_euclid(TAU);
            if !base_angles.iter().any(|&ex| angle_dist_mod_pi(ex, norm) < 0.018) {
                base_angles.push(norm);
                if base_angles.len() >= cap {
                    break;
                }
            }
        }
        base_angles.truncate(cap);
    } else {
        base_angles = select_angles(pt, if is_major { 12 } else { 8 }, false);
        if let Some(&a0) = base_angles.first() {
            if let Some(a0_pi) = angle_allowed(pt, a0 + PI) {
                if !base_angles.iter().any(|&a| angle_dist(a, a0_pi) < 0.025) {
                    base_angles.push(a0_pi);
                }
            }
        }
    }
    let use_proxy = false;
    let rem_t = deadline.saturating_duration_since(Instant::now());
    let cert_reserve = rem_t
        .mul_f64(0.18)
        .max(Duration::from_millis(45))
        .min(rem_t.mul_f64(0.35));
    let stage_a_dl = if deep_free {
        Instant::now() + rem_t.saturating_sub(cert_reserve).mul_f64(0.68)
    } else {
        deadline
    };
    let stage_a1_dl = if deep_free {
        Instant::now() + rem_t.saturating_sub(cert_reserve).mul_f64(0.40)
    } else {
        deadline
    };
    let stage_b_dl = deadline.checked_sub(cert_reserve).unwrap_or(deadline);
    let mut best_same_col_len = 0usize;

    // Stage A1: Families A1, A2, C, D over `base_angles` (plus Family B for non-free or non-major types)
    for &theta in &base_angles {
        if Instant::now() >= stage_a1_dl {
            break;
        }
        let Some((even_col, dy)) = build_same_angle_col(inst_disc, type_idx, theta, use_proxy, buf)
        else {
            continue;
        };
        best_same_col_len = best_same_col_len.max(even_col.len());

        // Family A1: same-angle unstaggered columns
        if let Some(lat) =
            eval_two_col_lattice(inst_disc, type_idx, &even_col, &even_col, use_proxy, buf)
        {
            push_distinct_lattice(&mut best, lat, theta);
        }

        // Family A2: same-angle staggered (+0.5 * dy and -0.5 * dy variants)
        if !even_col.is_empty() && dy > 1.0 {
            let b0 = pose_aabb(pt, theta, 0.0, 0.0, buf);
            let pad_y = if b0.height() <= w - 2.0 * EDGE_PAD { EDGE_PAD } else { 0.0 };
            for &shift in &[0.5 * dy, -0.5 * dy] {
                let mut odd_stag: Vec<(f64, f64, f64)> = even_col
                    .iter()
                    .copied()
                    .filter_map(|(a, x, y)| {
                        let ny = y + shift;
                        if ny + b0.min_y >= pad_y - 1e-7 && ny + b0.max_y <= w - pad_y + 1e-7 {
                            Some((a, x, ny))
                        } else {
                            None
                        }
                    })
                    .collect();
                if odd_stag.is_empty() && shift > 0.0 {
                    let cy_mid = 0.5 * w;
                    if cy_mid + b0.min_y >= pad_y && cy_mid + b0.max_y <= w - pad_y {
                        odd_stag.push((even_col[0].0, even_col[0].1, cy_mid));
                    }
                }
                if !odd_stag.is_empty() {
                    if let Some(lat) = eval_two_col_lattice(
                        inst_disc,
                        type_idx,
                        &even_col,
                        &odd_stag,
                        use_proxy,
                        buf,
                    ) {
                        push_distinct_lattice(&mut best, lat, theta);
                    }
                }
            }
        }

        // Families B, C, D require theta + PI to be allowed
        let Some(theta_pi) = angle_allowed(pt, theta + PI) else {
            continue;
        };
        let b0 = pose_aabb(pt, theta, 0.0, 0.0, buf);
        let bp = pose_aabb(pt, theta_pi, 0.0, 0.0, buf);
        let pad_y0 = if b0.height() <= w - 2.0 * EDGE_PAD { EDGE_PAD } else { 0.0 };
        let pad_yp = if bp.height() <= w - 2.0 * EDGE_PAD { EDGE_PAD } else { 0.0 };
        let max_cy_0 = w - b0.max_y - pad_y0;
        let max_cy_p = w - bp.max_y - pad_yp;

        // Family C: Head-to-Toe Alternating Columns (`even_col` at theta, `odd_col` at theta + PI)
        if let Some((stack_pi, dy_pi)) =
            build_same_angle_col(inst_disc, type_idx, theta_pi, use_proxy, buf)
        {
            if let Some(sb) = column_aabb(pt, &stack_pi, buf) {
                let slack_h = (w - sb.height() - 2.0 * pad_yp).max(0.0);
                let mut y_shifts = vec![0.0];
                if slack_h > 0.5 {
                    y_shifts.push(slack_h);
                    y_shifts.push(0.5 * slack_h);
                }
                if slack_h > 1.0 && stack_pi.len() >= 2 {
                    y_shifts.push((0.5 * dy_pi).min(slack_h));
                }
                for ys in y_shifts {
                    let aligned: Vec<(f64, f64, f64)> =
                        stack_pi.iter().map(|&(a, x, y)| (a, x, y + ys)).collect();
                    if let Some(lat) = eval_two_col_lattice(
                        inst_disc,
                        type_idx,
                        &even_col,
                        &aligned,
                        use_proxy,
                        buf,
                    ) {
                        push_distinct_lattice(&mut best, lat, theta);
                    }
                }
                if stack_pi.len() >= 2 && dy_pi > 1.0 {
                    for &shift in &[0.5 * dy_pi, -0.5 * dy_pi] {
                        let stag_pi: Vec<(f64, f64, f64)> = stack_pi
                            .iter()
                            .copied()
                            .filter_map(|(a, x, y)| {
                                let ny = y + shift;
                                if ny + bp.min_y >= pad_yp - 1e-7
                                    && ny + bp.max_y <= w - pad_yp + 1e-7
                                {
                                    Some((a, x, ny))
                                } else {
                                    None
                                }
                            })
                            .collect();
                        if !stag_pi.is_empty() {
                            if let Some(lat) = eval_two_col_lattice(
                                inst_disc,
                                type_idx,
                                &even_col,
                                &stag_pi,
                                use_proxy,
                                buf,
                            ) {
                                push_distinct_lattice(&mut best, lat, theta);
                            }
                        }
                    }
                }
            }
        }

        // For non-free or non-major types: Family B inline ranked by TRUE `fast_self_col_sd`
        if !deep_free && b0.height() <= w - 1e-6 && bp.height() <= w - 1e-6 {
            let mut pair_cands: Vec<(f64, bool, Vec<(f64, f64, f64)>)> = Vec::new();
            for &frac in &[-0.25, 0.0, 0.25] {
                if let Some((est_sd, pair_col)) = build_family_b_pair_col(
                    inst_disc, type_idx, theta, theta_pi, &b0, &bp, pad_y0, pad_yp, max_cy_0,
                    max_cy_p, frac, use_proxy, buf,
                ) {
                    let true_sd = fast_self_col_sd(inst_disc, type_idx, &pair_col, use_proxy, buf)
                        .unwrap_or(est_sd * 0.5);
                    pair_cands.push((true_sd, frac.abs() < 1e-9, pair_col));
                }
            }
            pair_cands.sort_by(|a, b| b.0.total_cmp(&a.0));
            let mut chosen_pairs: Vec<Vec<(f64, f64, f64)>> = Vec::with_capacity(3);
            let mut zero_frac_col: Option<Vec<(f64, f64, f64)>> = None;
            for (_, is_zero, pcol) in &pair_cands {
                if *is_zero && zero_frac_col.is_none() {
                    zero_frac_col = Some(pcol.clone());
                } else if chosen_pairs.len() < 2 {
                    chosen_pairs.push(pcol.clone());
                }
            }
            if let Some(zcol) = zero_frac_col {
                chosen_pairs.push(zcol);
            }
            for pair_col in chosen_pairs {
                eval_family_b_col(
                    inst_disc, type_idx, theta, pad_y0, pad_yp, &pair_col, use_proxy, buf,
                    &mut best,
                );
            }
        }

        // Family D: 180° Horizontal Twin Column
        if b0.width() + bp.width() <= inst_disc.sheet.l && b0.height() <= w - 1e-6 && bp.height() <= w - 1e-6
        {
            let cx0 = -b0.min_x + EDGE_PAD;
            let cy0 = -b0.min_y + pad_y0;
            let p0 = Placement {
                set_id: 1,
                type_idx,
                angle: theta,
                cx: cx0,
                cy: cy0,
            };
            let mut best_twin: Option<(f64, f64, f64)> = None;
            for &yfrac in &[-0.25, 0.0, 0.25] {
                let cy1 = (cy0 + yfrac * b0.height()).clamp(-bp.min_y + pad_yp, max_cy_p);
                let hi_x1 = cx0 + b0.width() + (-bp.min_x) + G_SAFE + 2.0;
                let lo_x1 = cx0;
                let Some(x1) = find_tight_x_shift(
                    inst_disc,
                    &[p0],
                    type_idx,
                    &[(theta_pi, 0.0, cy1)],
                    bp.width(),
                    hi_x1,
                    lo_x1,
                    use_proxy,
                ) else {
                    continue;
                };
                let p0b = pose_aabb(pt, theta, cx0, cy0, buf);
                let p1b = pose_aabb(pt, theta_pi, x1, cy1, buf);
                let twin_w = p0b.max_x.max(p1b.max_x) - p0b.min_x.min(p1b.min_x);
                if best_twin.is_none_or(|prev| twin_w < prev.0 - 1e-4) {
                    best_twin = Some((twin_w, x1, cy1));
                }
            }

            if let Some((twin_w, cx1, cy1)) = best_twin {
                let b_twin_1 = pose_aabb(pt, theta_pi, cx1, cy1, buf);
                let y_shift = if b_twin_1.min_y < pad_yp {
                    pad_yp - b_twin_1.min_y
                } else {
                    0.0
                };
                let cy0_adj = cy0 + y_shift;
                let cy1_adj = cy1 + y_shift;
                let top_y = (cy0_adj + b0.max_y).max(cy1_adj + bp.max_y);
                let bot_y = (cy0_adj + b0.min_y).min(cy1_adj + bp.min_y);
                let twin_h = top_y - bot_y;
                if top_y <= w - pad_y0 + 1e-7 && bot_y >= -1e-7 {
                    let tp0 = Placement {
                        set_id: 1,
                        type_idx,
                        angle: theta,
                        cx: cx0,
                        cy: cy0_adj,
                    };
                    let tp1 = Placement {
                        set_id: 2,
                        type_idx,
                        angle: theta_pi,
                        cx: cx1,
                        cy: cy1_adj,
                    };
                    let max_shift_y = w - top_y - pad_y0.min(pad_yp);
                    let mut dy_twin = twin_h + G_SAFE + SLIDE_SLACK;
                    if max_shift_y > 1.0 {
                        let l_eff = (twin_w + 100.0).max(inst_disc.sheet.l);
                        let mut eng = make_engine(inst_disc, 6, l_eff, use_proxy);
                        let mut sc = QueryScratch::new(6);
                        eng.add_piece(tp0);
                        eng.add_piece(tp1);
                        let twin_ok = |dy_cand: f64, eng: &CollisionEngine, sc: &mut QueryScratch| {
                            eng.is_feasible_pose(None, type_idx, theta, cx0, cy0_adj + dy_cand, sc, G_SAFE)
                                && eng.is_feasible_pose(
                                    None,
                                    type_idx,
                                    theta_pi,
                                    cx1,
                                    cy1_adj + dy_cand,
                                    sc,
                                    G_SAFE,
                                )
                        };
                        let hi_dy = (twin_h + G_SAFE + 1.0).min(max_shift_y);
                        if hi_dy > 1.0 && twin_ok(hi_dy, &eng, &mut sc) {
                            let mut l_b = 1.0_f64;
                            let mut r_b = hi_dy;
                            for _ in 0..14 {
                                let mid = 0.5 * (l_b + r_b);
                                if twin_ok(mid, &eng, &mut sc) {
                                    r_b = mid;
                                } else {
                                    l_b = mid;
                                }
                            }
                            if r_b + SLIDE_SLACK <= max_shift_y
                                && twin_ok(r_b + SLIDE_SLACK, &eng, &mut sc)
                            {
                                dy_twin = r_b + SLIDE_SLACK;
                            } else {
                                dy_twin = r_b;
                            }
                        }
                    }

                    let mut twin_col = Vec::new();
                    let mut k = 0usize;
                    loop {
                        let shift = (k as f64) * dy_twin;
                        let ya = cy0_adj + shift;
                        let yb = cy1_adj + shift;
                        if ya <= max_cy_0 + 1e-9 && yb <= max_cy_p + 1e-9 {
                            twin_col.push((theta, cx0, ya));
                            twin_col.push((theta_pi, cx1, yb));
                            k += 1;
                        } else {
                            break;
                        }
                        if k > 128 {
                            break;
                        }
                    }
                    if !twin_col.is_empty() {
                        if let Some(lat) = eval_two_col_lattice(
                            inst_disc,
                            type_idx,
                            &twin_col,
                            &twin_col,
                            use_proxy,
                            buf,
                        ) {
                            push_distinct_lattice(&mut best, lat, theta);
                        }
                    }
                }
            }
        }
    }

    // Stage A2 + Stage B + Stage C: TRUE-dx Family B Sweep, Fine-Angle/Frac Polish, Top-6 Exact Certification
    if deep_free && Instant::now() < deadline {
        let mut b_angles: Vec<f64> = Vec::with_capacity(26);
        b_angles.push(0.0);
        b_angles.push(FRAC_PI_2);
        for &a in &base_angles {
            let norm = a.rem_euclid(TAU);
            if !b_angles.iter().any(|&ex| angle_dist_mod_pi(ex, norm) < 0.025) {
                b_angles.push(norm);
            }
        }
        for k in 0..18usize {
            let a = ((k as f64) * 10.0).to_radians().rem_euclid(TAU);
            if !b_angles.iter().any(|&ex| angle_dist_mod_pi(ex, a) < 0.025) {
                b_angles.push(a);
            }
        }

        let fracs_coarse: &[f64] = &[-0.25, 0.0, 0.25];
        let mut all_b_cands: Vec<(f64, f64, f64, f64, f64, Vec<(f64, f64, f64)>)> = Vec::new();
        let mut compact_b_cands: Vec<(f64, f64, f64, f64, f64, Vec<(f64, f64, f64)>)> = Vec::new();

        for &theta in &b_angles {
            if Instant::now() >= stage_a_dl {
                break;
            }
            let theta_pi = (theta + PI).rem_euclid(TAU);
            let b0 = pose_aabb(pt, theta, 0.0, 0.0, buf);
            let bp = pose_aabb(pt, theta_pi, 0.0, 0.0, buf);
            if b0.height() > w - 1e-6 || bp.height() > w - 1e-6 {
                continue;
            }
            let pad_y0 = if b0.height() <= w - 2.0 * EDGE_PAD { EDGE_PAD } else { 0.0 };
            let pad_yp = if bp.height() <= w - 2.0 * EDGE_PAD { EDGE_PAD } else { 0.0 };
            let max_cy_0 = w - b0.max_y - pad_y0;
            let max_cy_p = w - bp.max_y - pad_yp;

            let mut best_for_theta: Option<(f64, f64, Vec<(f64, f64, f64)>)> = None;
            let mut best_compact_for_theta: Option<(f64, f64, Vec<(f64, f64, f64)>)> = None;
            let b0_area = b0.width() * b0.height();
            let frac_list: &[f64] = if b0_area > 0.0 && pt.area / b0_area >= 0.90 {
                &[0.0]
            } else {
                fracs_coarse
            };
            for &frac in frac_list {
                if Instant::now() >= stage_a_dl {
                    break;
                }
                if let Some((_, pair_col)) = build_family_b_pair_col(
                    inst_disc, type_idx, theta, theta_pi, &b0, &bp, pad_y0, pad_yp, max_cy_0,
                    max_cy_p, frac, use_proxy, buf,
                ) {
                    if let Some(true_sd) =
                        fast_self_col_sd(inst_disc, type_idx, &pair_col, use_proxy, buf)
                    {
                        if best_for_theta.as_ref().is_none_or(|prev| true_sd > prev.0) {
                            best_for_theta = Some((true_sd, frac, pair_col.clone()));
                        }
                        if frac.abs() <= 0.13 {
                            let replace_compact = match &best_compact_for_theta {
                                None => true,
                                Some(prev) => {
                                    true_sd > prev.0 + 1e-6
                                        || (frac.abs() < 1e-9
                                            && prev.1.abs() > 1e-9
                                            && true_sd >= prev.0 - 0.005)
                                }
                            };
                            if replace_compact {
                                best_compact_for_theta = Some((true_sd, frac, pair_col));
                            }
                        }
                    }
                }
            }
            if let Some((tsd, fr, pcol)) = best_for_theta {
                all_b_cands.push((tsd, theta, fr, pad_y0, pad_yp, pcol));
            }
            if let Some((tsd, fr, pcol)) = best_compact_for_theta {
                compact_b_cands.push((tsd, theta, fr, pad_y0, pad_yp, pcol));
            }
        }

        // Stage B: 2-Stage Fine-Angle + Fine-Frac Polish + p2 3-Copy Row Family B ranked by TRUE `fast_self_col_sd`
        if Instant::now() < stage_b_dl {
            all_b_cands.sort_by(|a, b| b.0.total_cmp(&a.0));
            let mut polish_seeds: Vec<(f64, f64)> = Vec::with_capacity(4);
            for &(_, th, fr, _, _, _) in &all_b_cands {
                if !polish_seeds.iter().any(|&(s, _)| angle_dist_mod_pi(s, th) < 0.08) {
                    polish_seeds.push((th, fr));
                    if polish_seeds.len() >= 2 {
                        break;
                    }
                }
            }
            if !best.is_empty() {
                let a_top = best[0].even_col[0].0;
                if !polish_seeds
                    .iter()
                    .any(|&(s, _)| angle_dist_mod_pi(s, a_top) < 0.08)
                {
                    polish_seeds.push((a_top, 0.0));
                }
            }

            let mut polish1_hits: Vec<(f64, f64, f64, f64, f64, Vec<(f64, f64, f64)>)> = Vec::new();
            for &(th_seed, fr_seed) in &polish_seeds {
                if Instant::now() >= stage_b_dl {
                    break;
                }
                for &d_deg in &[-6.0_f64, -3.0, -1.5, 0.0, 1.5, 3.0, 6.0] {
                    if Instant::now() >= stage_b_dl {
                        break;
                    }
                    let theta = (th_seed + d_deg.to_radians()).rem_euclid(TAU);
                    let theta_pi = (theta + PI).rem_euclid(TAU);

                    if d_deg.abs() > 1e-9 {
                        if let Some((even_col, _)) =
                            build_same_angle_col(inst_disc, type_idx, theta, use_proxy, buf)
                        {
                            if even_col.len() > best_same_col_len {
                                best_same_col_len = even_col.len();
                                if let Some(lat) = eval_two_col_lattice(
                                    inst_disc, type_idx, &even_col, &even_col, use_proxy, buf,
                                ) {
                                    push_distinct_lattice(&mut best, lat, theta);
                                }
                                if let Some((stack_pi, _)) = build_same_angle_col(
                                    inst_disc, type_idx, theta_pi, use_proxy, buf,
                                ) {
                                    if let Some(lat) = eval_two_col_lattice(
                                        inst_disc, type_idx, &even_col, &stack_pi, use_proxy, buf,
                                    ) {
                                        push_distinct_lattice(&mut best, lat, theta);
                                    }
                                }
                            }
                        }
                    }

                    let b0 = pose_aabb(pt, theta, 0.0, 0.0, buf);
                    let bp = pose_aabb(pt, theta_pi, 0.0, 0.0, buf);
                    if b0.height() > w - 1e-6 || bp.height() > w - 1e-6 {
                        continue;
                    }
                    let pad_y0 = if b0.height() <= w - 2.0 * EDGE_PAD { EDGE_PAD } else { 0.0 };
                    let pad_yp = if bp.height() <= w - 2.0 * EDGE_PAD { EDGE_PAD } else { 0.0 };
                    let max_cy_0 = w - b0.max_y - pad_y0;
                    let max_cy_p = w - bp.max_y - pad_yp;

                    let mut best_th_b: Option<(f64, f64, Vec<(f64, f64, f64)>)> = None;
                    for &df in &[-0.08_f64, -0.04, 0.0, 0.04, 0.08] {
                        if Instant::now() >= stage_b_dl {
                            break;
                        }
                        let frac = (fr_seed + df).clamp(-0.55, 0.55);
                        if let Some((_, pcol)) = build_family_b_pair_col(
                            inst_disc, type_idx, theta, theta_pi, &b0, &bp, pad_y0, pad_yp,
                            max_cy_0, max_cy_p, frac, use_proxy, buf,
                        ) {
                            if let Some(tsd) =
                                fast_self_col_sd(inst_disc, type_idx, &pcol, use_proxy, buf)
                            {
                                if best_th_b.as_ref().is_none_or(|prev| tsd > prev.0) {
                                    best_th_b = Some((tsd, frac, pcol));
                                }
                            }
                        }
                    }
                    if let Some((tsd, bfr, pcol)) = best_th_b {
                        polish1_hits.push((tsd, theta, bfr, pad_y0, pad_yp, pcol));
                    }
                }
            }
            all_b_cands.extend(polish1_hits);

            // True p2 3-copy horizontal row sweep for top 3 distinct angles
            let mut p2_angles: Vec<f64> = Vec::with_capacity(3);
            for &(th, _) in &polish_seeds {
                if !p2_angles.iter().any(|&ex| angle_dist_mod_pi(ex, th) < 0.06) {
                    p2_angles.push(th);
                    if p2_angles.len() >= 3 {
                        break;
                    }
                }
            }
            for &th in base_angles.iter().take(2) {
                if p2_angles.len() >= 3 {
                    break;
                }
                if !p2_angles.iter().any(|&ex| angle_dist_mod_pi(ex, th) < 0.06) {
                    p2_angles.push(th);
                }
            }
            for theta in p2_angles {
                if Instant::now() >= stage_b_dl {
                    break;
                }
                let theta_pi = (theta + PI).rem_euclid(TAU);
                let b0 = pose_aabb(pt, theta, 0.0, 0.0, buf);
                let bp = pose_aabb(pt, theta_pi, 0.0, 0.0, buf);
                if b0.height() > w - 1e-6 || bp.height() > w - 1e-6 {
                    continue;
                }
                let pad_y0 = if b0.height() <= w - 2.0 * EDGE_PAD { EDGE_PAD } else { 0.0 };
                let pad_yp = if bp.height() <= w - 2.0 * EDGE_PAD { EDGE_PAD } else { 0.0 };
                let max_cy_0 = w - b0.max_y - pad_y0;
                let max_cy_p = w - bp.max_y - pad_yp;
                let p0_mem = [(theta, -b0.min_x, -b0.min_y + pad_y0)];
                let col0_self = col_to_placements(type_idx, &p0_mem, EDGE_PAD, 1);
                let Some(x1_self) = find_tight_x_shift_fast(
                    inst_disc,
                    &col0_self,
                    type_idx,
                    &p0_mem,
                    b0.width(),
                    EDGE_PAD + b0.width() + G_SAFE + 1.0,
                    EDGE_PAD,
                    use_proxy,
                ) else {
                    continue;
                };
                let dx_self = x1_self - EDGE_PAD;
                for &frac in &[-0.45_f64, -0.35, -0.25, 0.25, 0.35, 0.45] {
                    if Instant::now() >= stage_b_dl {
                        break;
                    }
                    if let Some((_, pcol)) = build_family_b_p2_row_col(
                        inst_disc, type_idx, theta, theta_pi, &b0, &bp, pad_y0, pad_yp,
                        max_cy_0, max_cy_p, dx_self, frac, use_proxy, buf,
                    ) {
                        if let Some(tsd) =
                            fast_self_col_sd(inst_disc, type_idx, &pcol, use_proxy, buf)
                        {
                            all_b_cands.push((tsd, theta, frac, pad_y0, pad_yp, pcol));
                        }
                    }
                }
            }

            // Polish 2: Micro-polish around #1 (best_th, best_fr)
            all_b_cands.sort_by(|a, b| b.0.total_cmp(&a.0));
            if let Some(&(_, best_th, best_fr, _, _, _)) = all_b_cands.first() {
                if Instant::now() < stage_b_dl {
                    let mut best_micro: Option<(f64, f64, f64, f64, f64, Vec<(f64, f64, f64)>)> =
                        None;
                    for &d_deg in &[-1.0_f64, -0.5, 0.5, 1.0] {
                        if Instant::now() >= stage_b_dl {
                            break;
                        }
                        let theta = (best_th + d_deg.to_radians()).rem_euclid(TAU);
                        let theta_pi = (theta + PI).rem_euclid(TAU);
                        let b0 = pose_aabb(pt, theta, 0.0, 0.0, buf);
                        let bp = pose_aabb(pt, theta_pi, 0.0, 0.0, buf);
                        if b0.height() > w - 1e-6 || bp.height() > w - 1e-6 {
                            continue;
                        }
                        let pad_y0 = if b0.height() <= w - 2.0 * EDGE_PAD { EDGE_PAD } else { 0.0 };
                        let pad_yp = if bp.height() <= w - 2.0 * EDGE_PAD { EDGE_PAD } else { 0.0 };
                        let max_cy_0 = w - b0.max_y - pad_y0;
                        let max_cy_p = w - bp.max_y - pad_yp;
                        for &df in &[-0.02_f64, 0.0, 0.02] {
                            if Instant::now() >= stage_b_dl {
                                break;
                            }
                            let frac = (best_fr + df).clamp(-0.55, 0.55);
                            if let Some((_, pcol)) = build_family_b_pair_col(
                                inst_disc, type_idx, theta, theta_pi, &b0, &bp, pad_y0, pad_yp,
                                max_cy_0, max_cy_p, frac, use_proxy, buf,
                            ) {
                                if let Some(tsd) =
                                    fast_self_col_sd(inst_disc, type_idx, &pcol, use_proxy, buf)
                                {
                                    if best_micro.as_ref().is_none_or(|prev| tsd > prev.0) {
                                        best_micro = Some((tsd, theta, frac, pad_y0, pad_yp, pcol));
                                    }
                                }
                            }
                        }
                    }
                    if let Some(m) = best_micro {
                        all_b_cands.push(m);
                    }
                }
            }
        }

        // Stage C: Full exact `eval_family_b_col` certification on top-5 diverse TRUE-dx winners + up to 2 compact winners
        all_b_cands.sort_by(|a, b| b.0.total_cmp(&a.0));
        let mut chosen_c: Vec<(f64, f64, f64, f64, Vec<(f64, f64, f64)>)> = Vec::with_capacity(7);
        for &(_, th, fr, py0, pyp, ref pcol) in &all_b_cands {
            let duplicate_point = chosen_c
                .iter()
                .any(|&(eth, efr, _, _, _)| angle_dist_mod_pi(eth, th) < 0.004 && (efr - fr).abs() < 0.015);
            if duplicate_point {
                continue;
            }
            let bucket_cnt = chosen_c
                .iter()
                .filter(|&&(eth, _, _, _, _)| angle_dist_mod_pi(eth, th) < 0.08)
                .count();
            if chosen_c.is_empty() || bucket_cnt < 2 {
                chosen_c.push((th, fr, py0, pyp, pcol.clone()));
                if chosen_c.len() >= 5 {
                    break;
                }
            }
        }
        compact_b_cands.sort_by(|a, b| b.0.total_cmp(&a.0));
        let mut compact_added = 0usize;
        for &(_, th, fr, py0, pyp, ref pcol) in &compact_b_cands {
            if compact_added >= 2 || chosen_c.len() >= 7 {
                break;
            }
            let dup_compact = chosen_c.iter().any(|&(eth, efr, _, _, _)| {
                angle_dist_mod_pi(eth, th) < 0.06 && (efr - fr).abs() < 0.04
            });
            if dup_compact {
                continue;
            }
            chosen_c.push((th, fr, py0, pyp, pcol.clone()));
            compact_added += 1;
        }
        for (th, _, py0, pyp, pcol) in chosen_c {
            if Instant::now() >= deadline {
                break;
            }
            eval_family_b_col(
                inst_disc, type_idx, th, py0, pyp, &pcol, use_proxy, buf, &mut best,
            );
        }
    }

    if use_proxy {
        let mut exact_best = Vec::with_capacity(best.len());
        for lat in best {
            if let Some(exact_lat) =
                eval_two_col_lattice(inst_disc, type_idx, &lat.even_col, &lat.odd_col, false, buf)
            {
                exact_best.push(exact_lat);
            } else if let Some(exact_fallback) = eval_two_col_lattice(
                inst_disc,
                type_idx,
                &lat.even_col,
                &lat.even_col,
                false,
                buf,
            ) {
                exact_best.push(exact_fallback);
            }
        }
        exact_best.sort_by(|a, b| b.strip_density.total_cmp(&a.strip_density));
        exact_best
    } else {
        best.sort_by(|a, b| b.strip_density.total_cmp(&a.strip_density));
        best
    }
}

pub fn discover_type_lattices(inst: &Instance, budget: Duration) -> Vec<Vec<TypeLattice>> {
    let n_types = inst.pieces.len();
    let mut out = vec![Vec::new(); n_types];
    if n_types == 0 || budget.is_zero() {
        return out;
    }

    let inst_disc = if inst.sheet.obstacles.is_empty() {
        inst.clone()
    } else {
        let mut c = inst.clone();
        c.sheet.obstacles.clear();
        c
    };

    let t_start = Instant::now();
    let total_deadline = t_start + budget;

    let shares: Vec<f64> = (0..n_types)
        .map(|i| {
            if inst.set_area > 0.0 {
                (inst.pieces[i].quantity as f64 * inst.pieces[i].area) / inst.set_area
            } else {
                1.0 / (n_types as f64)
            }
        })
        .collect();

    let mut order: Vec<usize> = (0..n_types).collect();
    order.sort_by(|&a, &b| {
        let wa = (inst.pieces[a].quantity as f64) * inst.pieces[a].area;
        let wb = (inst.pieces[b].quantity as f64) * inst.pieces[b].area;
        wb.total_cmp(&wa).then_with(|| a.cmp(&b))
    });

    let mut buf = Vec::with_capacity(64);
    for (pos, &ti) in order.iter().enumerate() {
        if Instant::now() >= total_deadline {
            break;
        }
        let rem_dur = total_deadline.saturating_duration_since(Instant::now());
        let share_i = shares[ti];
        let is_major = share_i >= 0.035 || pos == 0;
        let is_medium = !is_major && share_i >= 0.015;
        let rem_med_cnt = order[pos + 1..]
            .iter()
            .filter(|&&j| shares[j] >= 0.015 && shares[j] < 0.035)
            .count();
        let rem_tiny_cnt = order[pos + 1..]
            .iter()
            .filter(|&&j| shares[j] < 0.015)
            .count();
        let rem_major_weight: f64 = order[pos..]
            .iter()
            .filter(|&&j| shares[j] >= 0.035 || j == order[0])
            .map(|&j| shares[j].max(0.01))
            .sum();

        let type_dur = if is_major {
            let reserve = Duration::from_millis((45 * rem_med_cnt + 20 * rem_tiny_cnt) as u64)
                .min(rem_dur.mul_f64(0.15));
            let major_pool = rem_dur.saturating_sub(reserve);
            let frac = (share_i.max(0.01) / rem_major_weight.max(1e-9)).clamp(0.0, 1.0);
            major_pool
                .mul_f64(frac)
                .max(Duration::from_millis(120))
                .min(rem_dur)
        } else if is_medium {
            Duration::from_millis(45).min(rem_dur)
        } else {
            Duration::from_millis(20).min(rem_dur)
        };
        let type_dl = total_deadline.min(Instant::now() + type_dur);

        out[ti] = if inst_disc.pieces[ti].is_circle() {
            discover_circle_lattices(&inst_disc, ti, &mut buf)
        } else {
            discover_polygon_lattices(&inst_disc, ti, share_i, type_dl, &mut buf)
        };
    }

    out
}

/// Exact X span when emitting `need` pieces along `lat`.
pub fn actual_span(lat: &TypeLattice, need: usize) -> f64 {
    if need == 0 {
        return 0.0;
    }
    let mut emitted = 0usize;
    let mut col = 0usize;
    let mut max_x = 0.0_f64;
    while emitted < need {
        let (c_len, c_w) = if col % 2 == 0 {
            (lat.even_col.len(), lat.col_width_even)
        } else {
            (lat.odd_col.len(), lat.col_width_odd)
        };
        if c_len == 0 {
            break;
        }
        let x_col = ((col / 2) as f64) * lat.dx_period2 + ((col % 2) as f64) * lat.dx_even_to_odd;
        max_x = max_x.max(x_col + c_w);
        emitted += c_len;
        col += 1;
    }
    max_x
}

fn build_block_candidates(
    inst: &Instance,
    lat: &TypeLattice,
    emit_count: usize,
    reverse_partial: bool,
    buf: &mut Vec<Pt>,
) -> Vec<(Vec<(f64, f64, f64)>, f64)> {
    if emit_count == 0 {
        return Vec::new();
    }
    let pt = &inst.pieces[lat.type_idx];
    let mut raw = Vec::with_capacity(emit_count);
    let mut col = 0usize;
    while raw.len() < emit_count {
        let src = if col % 2 == 0 {
            &lat.even_col
        } else {
            &lat.odd_col
        };
        let x_col = ((col / 2) as f64) * lat.dx_period2 + ((col % 2) as f64) * lat.dx_even_to_odd;
        let rem_need = emit_count - raw.len();
        if rem_need >= src.len() {
            for &(ang, dx, cy) in src {
                raw.push((ang, x_col + dx, cy));
            }
        } else if reverse_partial {
            for &(ang, dx, cy) in src.iter().rev().take(rem_need) {
                raw.push((ang, x_col + dx, cy));
            }
        } else {
            for &(ang, dx, cy) in src.iter().take(rem_need) {
                raw.push((ang, x_col + dx, cy));
            }
        }
        col += 1;
    }

    let Some((norm0, w0)) = normalize_col(pt, inst.sheet.w, &raw, buf) else {
        return Vec::new();
    };
    let mut cands = vec![(norm0.clone(), w0)];

    if let Some(norm0_bb) = column_aabb(pt, &norm0, buf) {
        let slack_h = inst.sheet.w - norm0_bb.max_y;
        if slack_h > 8.0 {
            let y_bump = (slack_h - EDGE_PAD).max(0.0);
            let shifted: Vec<(f64, f64, f64)> = norm0
                .iter()
                .map(|&(ang, x, cy)| (ang, x, cy + y_bump))
                .collect();
            if let Some((norm_top, w_top)) = normalize_col(pt, inst.sheet.w, &shifted, buf) {
                cands.push((norm_top, w_top));
            }
        }
    }

    // Rigid 180° block flip (never reflection!): (ang + PI, w0 - x, W - y)
    let mut flipped_raw = Vec::with_capacity(norm0.len());
    let mut all_ok = true;
    for &(ang, x, cy) in &norm0 {
        if let Some(ang_pi) = angle_allowed(pt, ang + PI) {
            flipped_raw.push((ang_pi, w0 - x, inst.sheet.w - cy));
        } else {
            all_ok = false;
            break;
        }
    }
    if all_ok {
        if let Some((norm1, w1)) = normalize_col(pt, inst.sheet.w, &flipped_raw, buf) {
            cands.push((norm1, w1));
        }
    }
    cands
}

fn block_fits_at(
    eng: &CollisionEngine,
    sc: &mut QueryScratch,
    inst: &Instance,
    type_idx: usize,
    cand: &[(f64, f64, f64)],
    x_shift: f64,
    prev_max_x: f64,
    buf: &mut Vec<Pt>,
) -> bool {
    let has_obs = !inst.sheet.obstacles.is_empty();
    let pt = &inst.pieces[type_idx];
    for &(ang, dx, cy) in cand {
        let cx = x_shift + dx;
        if !has_obs {
            let b = pose_aabb(pt, ang, cx, cy, buf);
            if b.min_x > prev_max_x + G_SAFE + 0.5 && b.max_x <= eng.l_eff {
                continue;
            }
        }
        if !eng.is_feasible_pose(None, type_idx, ang, cx, cy, sc, G_SAFE) {
            return false;
        }
    }
    true
}

fn find_block_x_shift(
    eng: &CollisionEngine,
    sc: &mut QueryScratch,
    inst: &Instance,
    lat: &TypeLattice,
    cand: &[(f64, f64, f64)],
    cand_w: f64,
    buf: &mut Vec<Pt>,
) -> f64 {
    let prev_max_x = eng.used_length();
    if prev_max_x <= 1e-6 && inst.sheet.obstacles.is_empty() {
        return EDGE_PAD;
    }
    let lo = (prev_max_x - 2.0 * lat.dx_period2.max(lat.col_width_even.max(lat.col_width_odd)))
        .max(EDGE_PAD);
    let mut hi = (prev_max_x + G_SAFE + 0.5).max(lo + 1.0);
    while hi + cand_w + 5.0 <= eng.l_eff
        && !block_fits_at(eng, sc, inst, lat.type_idx, cand, hi, prev_max_x, buf)
    {
        hi += lat.col_width_even.max(lat.col_width_odd).max(20.0);
    }

    let steps = 8usize;
    let mut best_ok = hi;
    let mut bracket_fail: Option<f64> = None;
    for k in 1..=steps {
        let x = hi - (hi - lo) * (k as f64) / (steps as f64);
        if block_fits_at(eng, sc, inst, lat.type_idx, cand, x, prev_max_x, buf) {
            best_ok = x;
            bracket_fail = None;
        } else {
            bracket_fail = Some(x);
        }
    }

    let mut l_b = bracket_fail.unwrap_or(lo);
    let mut r_b = best_ok;
    if bracket_fail.is_some() {
        for _ in 0..12 {
            let mid = 0.5 * (l_b + r_b);
            if block_fits_at(eng, sc, inst, lat.type_idx, cand, mid, prev_max_x, buf) {
                r_b = mid;
            } else {
                l_b = mid;
            }
        }
    }
    let final_x = r_b + SLIDE_SLACK;
    if final_x + cand_w <= eng.l_eff
        && block_fits_at(eng, sc, inst, lat.type_idx, cand, final_x, prev_max_x, buf)
    {
        final_x
    } else {
        r_b
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct LatticePlanKey {
    eligible: Vec<usize>,
    spill_bits: u64,
    try_alt: bool,
    use_actual_span: bool,
    reverse_partial: bool,
    stack_mode: u8,
    fill_mode_id: u8,
}

struct LatticeVariantPlan {
    eligible: Vec<usize>,
    spill_thresh: f64,
    try_alt: bool,
    use_actual_span: bool,
    reverse_partial: bool,
    /// 0 = no mixed stacking, 1 = block types only, 2 = blocks + medium top-fill.
    stack_mode: u8,
    fill_mode: PlaceScoreMode,
}

impl LatticeVariantPlan {
    fn key(&self) -> LatticePlanKey {
        let fill_mode_id = match self.fill_mode {
            PlaceScoreMode::MinLeftHoriz => 0,
            PlaceScoreMode::MinLeftFree => 1,
            PlaceScoreMode::MinRight => 2,
        };
        LatticePlanKey {
            eligible: self.eligible.clone(),
            spill_bits: self.spill_thresh.to_bits(),
            try_alt: self.try_alt,
            use_actual_span: self.use_actual_span,
            reverse_partial: self.reverse_partial,
            stack_mode: self.stack_mode,
            fill_mode_id,
        }
    }
}

fn lattice_variant_plan(
    inst: &Instance,
    lattices: &[Vec<TypeLattice>],
    target_n: usize,
    variant: usize,
) -> Option<LatticeVariantPlan> {
    if target_n == 0 || target_n > inst.ub || inst.pieces_per_set == 0 || inst.set_area <= 0.0 {
        return None;
    }

    let v = variant % 16;
    let mut eligible: Vec<usize> = (0..inst.pieces.len())
        .filter(|&ti| {
            let pt = &inst.pieces[ti];
            let need = target_n * pt.quantity;
            let share = (pt.quantity as f64 * pt.area) / inst.set_area;
            !lattices[ti].is_empty() && need >= 2 && share >= 0.04
        })
        .collect();

    if eligible.is_empty() {
        if let Some((ti, _)) = inst
            .pieces
            .iter()
            .enumerate()
            .filter(|(i, _)| !lattices[*i].is_empty())
            .max_by(|(i, a), (j, b)| {
                (a.quantity as f64 * a.area)
                    .total_cmp(&(b.quantity as f64 * b.area))
                    .then_with(|| j.cmp(i))
            })
        {
            eligible.push(ti);
        } else {
            return None;
        }
    }

    let sort_by_share = |vec_e: &mut Vec<usize>| {
        vec_e.sort_by(|&a, &b| {
            let wa = (inst.pieces[a].quantity as f64) * inst.pieces[a].area;
            let wb = (inst.pieces[b].quantity as f64) * inst.pieces[b].area;
            wb.total_cmp(&wa).then_with(|| a.cmp(&b))
        });
    };
    let sort_compact_first = |vec_e: &mut Vec<usize>| {
        vec_e.sort_by(|&a, &b| {
            let ca = !is_compact_lattice(&lattices[a][0]);
            let cb = !is_compact_lattice(&lattices[b][0]);
            let wa = (inst.pieces[a].quantity as f64) * inst.pieces[a].area;
            let wb = (inst.pieces[b].quantity as f64) * inst.pieces[b].area;
            ca.cmp(&cb)
                .then_with(|| wb.total_cmp(&wa))
                .then_with(|| a.cmp(&b))
        });
    };

    let total_need = target_n * inst.pieces_per_set;
    let (spill_thresh, try_alt, use_actual_span, reverse_partial, stack_mode, fill_mode) =
        match v {
            0 => {
                sort_by_share(&mut eligible);
                (0.0, false, false, false, 0, PlaceScoreMode::MinLeftHoriz)
            }
            1 => {
                sort_by_share(&mut eligible);
                (0.99, true, false, false, 0, PlaceScoreMode::MinLeftHoriz)
            }
            2 => {
                sort_by_share(&mut eligible);
                (0.55, true, false, false, 0, PlaceScoreMode::MinLeftHoriz)
            }
            3 => {
                sort_by_share(&mut eligible);
                (0.99, true, true, false, 0, PlaceScoreMode::MinRight)
            }
            4 => {
                sort_by_share(&mut eligible);
                let mut keep = Vec::new();
                let mut acc_share = 0.0;
                let mut block_pcs = 0usize;
                for ti in eligible {
                    keep.push(ti);
                    acc_share +=
                        (inst.pieces[ti].quantity as f64 * inst.pieces[ti].area) / inst.set_area;
                    block_pcs += target_n * inst.pieces[ti].quantity;
                    if acc_share >= 0.72 && total_need.saturating_sub(block_pcs) <= 100 {
                        break;
                    }
                }
                eligible = keep;
                (0.0, true, false, false, 0, PlaceScoreMode::MinLeftHoriz)
            }
            5 => {
                eligible.sort_by(|&a, &b| {
                    lattices[b][0]
                        .strip_density
                        .total_cmp(&lattices[a][0].strip_density)
                        .then_with(|| a.cmp(&b))
                });
                (0.45, true, true, true, 0, PlaceScoreMode::MinRight)
            }
            6 => {
                sort_by_share(&mut eligible);
                let dense: Vec<usize> = eligible
                    .iter()
                    .copied()
                    .filter(|&ti| lattices[ti][0].strip_density >= 0.80)
                    .collect();
                eligible = if dense.is_empty() {
                    eligible.into_iter().take(2).collect()
                } else {
                    dense
                };
                (0.99, true, true, false, 0, PlaceScoreMode::MinRight)
            }
            7 => {
                sort_by_share(&mut eligible);
                let dense: Vec<usize> = eligible
                    .iter()
                    .copied()
                    .filter(|&ti| lattices[ti][0].strip_density >= 0.77)
                    .collect();
                eligible = if dense.is_empty() {
                    eligible.into_iter().take(2).collect()
                } else {
                    dense
                };
                (0.99, true, true, false, 0, PlaceScoreMode::MinRight)
            }
            8 => {
                sort_by_share(&mut eligible);
                eligible.truncate(2);
                (0.99, true, true, false, 0, PlaceScoreMode::MinRight)
            }
            9 => {
                sort_by_share(&mut eligible);
                let mut keep = Vec::new();
                let mut acc_share = 0.0;
                let mut block_pcs = 0usize;
                for ti in eligible {
                    keep.push(ti);
                    acc_share +=
                        (inst.pieces[ti].quantity as f64 * inst.pieces[ti].area) / inst.set_area;
                    block_pcs += target_n * inst.pieces[ti].quantity;
                    if acc_share >= 0.72 && total_need.saturating_sub(block_pcs) <= 100 {
                        break;
                    }
                }
                eligible = keep;
                (0.99, true, true, false, 0, PlaceScoreMode::MinRight)
            }
            10 => {
                sort_by_share(&mut eligible);
                let min_dim = |ti: usize| -> f64 {
                    let pt = &inst.pieces[ti];
                    if let Some(r) = pt.circle_radius() {
                        2.0 * r
                    } else {
                        let bb = compute_aabb(&pt.clean_local);
                        bb.width().min(bb.height())
                    }
                };
                let mut keep = Vec::new();
                let mut acc_share = 0.0;
                for (idx, &ti) in eligible.iter().enumerate() {
                    let sh =
                        (inst.pieces[ti].quantity as f64 * inst.pieces[ti].area) / inst.set_area;
                    if idx == 0 {
                        keep.push(ti);
                        acc_share += sh;
                    } else if min_dim(ti) > 135.0
                        && lattices[ti][0].strip_density >= 0.76
                        && acc_share + sh <= 0.85
                    {
                        keep.push(ti);
                        acc_share += sh;
                    }
                }
                eligible = keep;
                (0.99, true, true, false, 0, PlaceScoreMode::MinLeftHoriz)
            }
            11 => {
                sort_compact_first(&mut eligible);
                (0.99, true, true, false, 0, PlaceScoreMode::MinRight)
            }
            12 => {
                sort_by_share(&mut eligible);
                (0.99, true, true, false, 2, PlaceScoreMode::MinRight)
            }
            13 => {
                sort_compact_first(&mut eligible);
                (0.99, true, true, false, 2, PlaceScoreMode::MinRight)
            }
            14 => {
                sort_by_share(&mut eligible);
                let dense: Vec<usize> = eligible
                    .iter()
                    .copied()
                    .filter(|&ti| lattices[ti][0].strip_density >= 0.80)
                    .collect();
                eligible = if dense.is_empty() {
                    eligible.into_iter().take(2).collect()
                } else {
                    dense
                };
                (0.99, true, true, false, 1, PlaceScoreMode::MinLeftHoriz)
            }
            _ => {
                sort_by_share(&mut eligible);
                (0.99, true, true, false, 1, PlaceScoreMode::MinLeftHoriz)
            }
        };

    Some(LatticeVariantPlan {
        eligible,
        spill_thresh,
        try_alt,
        use_actual_span,
        reverse_partial,
        stack_mode,
        fill_mode,
    })
}

fn pick_subcol_lattice(lattices_ti: &[TypeLattice]) -> Option<&TypeLattice> {
    let top = lattices_ti.first()?;
    let best_compact = lattices_ti
        .iter()
        .filter(|l| {
            !l.even_col.is_empty()
                && is_compact_lattice(l)
                && l.strip_density >= 0.94 * top.strip_density
        })
        .max_by(|a, b| a.strip_density.total_cmp(&b.strip_density));
    let chosen = best_compact.or_else(|| lattices_ti.iter().find(|l| !l.even_col.is_empty()))?;
    if chosen.strip_density >= 0.68 && !chosen.even_col.is_empty() {
        Some(chosen)
    } else {
        None
    }
}

fn subcol_slice_normalized(
    pt: &PieceType,
    w: f64,
    lat: &TypeLattice,
    k: usize,
    buf: &mut Vec<Pt>,
) -> Option<(Vec<(f64, f64, f64)>, f64, f64)> {
    if k == 0 || k > lat.even_col.len() {
        return None;
    }
    let slice = &lat.even_col[..k];
    let bb = column_aabb(pt, slice, buf)?;
    if bb.height() > w + 1e-7 {
        return None;
    }
    let out = slice
        .iter()
        .map(|&(ang, dx, cy)| (ang, dx - bb.min_x, cy - bb.min_y))
        .collect();
    Some((out, bb.width(), bb.height()))
}

#[allow(clippy::too_many_arguments)]
fn find_tight_subcol_y_above(
    col_eng: &CollisionEngine,
    col_sc: &mut QueryScratch,
    ti: usize,
    members: &[(f64, f64, f64)],
    x_off: f64,
    lo_y: f64,
    hi_y: f64,
) -> Option<f64> {
    if lo_y > hi_y {
        return None;
    }
    let all_ok = |y_shift: f64, sc: &mut QueryScratch| {
        members.iter().all(|&(ang, dx, dy)| {
            col_eng.is_feasible_pose(None, ti, ang, EDGE_PAD + x_off + dx, y_shift + dy, sc, G_SAFE)
        })
    };
    if !all_ok(hi_y, col_sc) {
        return None;
    }
    let mut l_b = lo_y;
    let mut r_b = hi_y;
    for _ in 0..12 {
        let mid = 0.5 * (l_b + r_b);
        if all_ok(mid, col_sc) {
            r_b = mid;
        } else {
            l_b = mid;
        }
    }
    let y = (r_b + SLIDE_SLACK).min(hi_y);
    if all_ok(y, col_sc) {
        Some(y)
    } else {
        Some(r_b)
    }
}

fn mixed_column_aabb(
    inst: &Instance,
    items: &[(usize, f64, f64, f64)],
    buf: &mut Vec<Pt>,
) -> Option<Aabb> {
    let mut acc = Aabb {
        min_x: f64::INFINITY,
        min_y: f64::INFINITY,
        max_x: f64::NEG_INFINITY,
        max_y: f64::NEG_INFINITY,
    };
    for &(ti, ang, x, y) in items {
        let b = pose_aabb(&inst.pieces[ti], ang, x, y, buf);
        acc.min_x = acc.min_x.min(b.min_x);
        acc.min_y = acc.min_y.min(b.min_y);
        acc.max_x = acc.max_x.max(b.max_x);
        acc.max_y = acc.max_y.max(b.max_y);
    }
    if acc.min_x.is_finite() {
        Some(acc)
    } else {
        None
    }
}

fn normalize_mixed_col(
    inst: &Instance,
    items: &[(usize, f64, f64, f64)],
    buf: &mut Vec<Pt>,
) -> Option<(Vec<(usize, f64, f64, f64)>, f64, f64)> {
    let bb = mixed_column_aabb(inst, items, buf)?;
    let w = inst.sheet.w;
    if bb.height() > w + 1e-7 {
        return None;
    }
    let y_bump = if bb.min_y < 0.0 {
        -bb.min_y + EDGE_PAD
    } else if bb.max_y > w {
        w - bb.max_y - EDGE_PAD
    } else {
        0.0
    };
    let shift_x = -bb.min_x;
    let out: Vec<(usize, f64, f64, f64)> = items
        .iter()
        .map(|&(ti, ang, x, y)| (ti, ang, x + shift_x, y + y_bump))
        .collect();
    let norm_bb = mixed_column_aabb(inst, &out, buf)?;
    if norm_bb.min_y < -1e-9 || norm_bb.max_y > w + 1e-9 {
        return None;
    }
    Some((out, norm_bb.width(), norm_bb.max_y))
}

fn mixed_block_fits_at(
    eng: &CollisionEngine,
    sc: &mut QueryScratch,
    inst: &Instance,
    cand: &[(usize, f64, f64, f64)],
    x_shift: f64,
    prev_max_x: f64,
    buf: &mut Vec<Pt>,
) -> bool {
    let has_obs = !inst.sheet.obstacles.is_empty();
    for &(ti, ang, dx, cy) in cand {
        let cx = x_shift + dx;
        if !has_obs {
            let b = pose_aabb(&inst.pieces[ti], ang, cx, cy, buf);
            if b.min_x > prev_max_x + G_SAFE + 0.5 && b.max_x <= eng.l_eff {
                continue;
            }
        }
        if !eng.is_feasible_pose(None, ti, ang, cx, cy, sc, G_SAFE) {
            return false;
        }
    }
    true
}

fn find_mixed_block_x_shift(
    eng: &CollisionEngine,
    sc: &mut QueryScratch,
    inst: &Instance,
    cand: &[(usize, f64, f64, f64)],
    cand_w: f64,
    buf: &mut Vec<Pt>,
) -> f64 {
    let prev_max_x = eng.used_length();
    if prev_max_x <= 1e-6 && inst.sheet.obstacles.is_empty() {
        return EDGE_PAD;
    }
    let lo = (prev_max_x - 2.0 * cand_w).max(EDGE_PAD);
    let mut hi = (prev_max_x + G_SAFE + 0.5).max(lo + 1.0);
    while hi + cand_w + 5.0 <= eng.l_eff
        && !mixed_block_fits_at(eng, sc, inst, cand, hi, prev_max_x, buf)
    {
        hi += cand_w.max(20.0);
    }

    let steps = 8usize;
    let mut best_ok = hi;
    let mut bracket_fail: Option<f64> = None;
    for k in 1..=steps {
        let x = hi - (hi - lo) * (k as f64) / (steps as f64);
        if mixed_block_fits_at(eng, sc, inst, cand, x, prev_max_x, buf) {
            best_ok = x;
            bracket_fail = None;
        } else {
            bracket_fail = Some(x);
        }
    }

    let mut l_b = bracket_fail.unwrap_or(lo);
    let mut r_b = best_ok;
    if bracket_fail.is_some() {
        for _ in 0..12 {
            let mid = 0.5 * (l_b + r_b);
            if mixed_block_fits_at(eng, sc, inst, cand, mid, prev_max_x, buf) {
                r_b = mid;
            } else {
                l_b = mid;
            }
        }
    }
    let final_x = r_b + SLIDE_SLACK;
    if final_x + cand_w <= eng.l_eff
        && mixed_block_fits_at(eng, sc, inst, cand, final_x, prev_max_x, buf)
    {
        final_x
    } else {
        r_b
    }
}

#[allow(clippy::too_many_arguments)]
fn pack_mixed_partial_columns(
    inst: &Instance,
    lattices: &[Vec<TypeLattice>],
    eng: &mut CollisionEngine,
    sc: &mut QueryScratch,
    placed: &mut Vec<Placement>,
    pending_sids: &mut [Vec<usize>],
    fillers: &mut Vec<(usize, usize)>,
    is_block: &[bool],
    include_med_topfill: bool,
    deadline: Instant,
    buf: &mut Vec<Pt>,
) {
    let n_types = inst.pieces.len();
    if n_types == 0 || Instant::now() >= deadline {
        return;
    }
    let shares: Vec<f64> = (0..n_types)
        .map(|ti| {
            if inst.set_area > 0.0 {
                (inst.pieces[ti].quantity as f64 * inst.pieces[ti].area) / inst.set_area
            } else {
                1.0 / (n_types as f64)
            }
        })
        .collect();
    let picked_lats: Vec<Option<&TypeLattice>> = (0..n_types)
        .map(|ti| pick_subcol_lattice(&lattices[ti]))
        .collect();

    let mut inst_col = inst.clone();
    inst_col.sheet.obstacles.clear();
    let mut skip_seed = vec![false; n_types];

    for _col_idx in 0..24 {
        if Instant::now() >= deadline {
            break;
        }
        let mut best_seed: Option<(f64, usize, usize, Vec<(f64, f64, f64)>, f64, f64)> = None;
        for ti in 0..n_types {
            if skip_seed[ti] {
                continue;
            }
            let rem = pending_sids[ti].len();
            if rem == 0 {
                continue;
            }
            // Only block types seed columns; non-block pieces stay free for raster pocket fill.
            if !is_block[ti] {
                continue;
            }
            if !(rem >= 2 || (rem == 1 && shares[ti] >= 0.03)) {
                continue;
            }
            let Some(lat) = picked_lats[ti] else {
                continue;
            };
            let k0 = rem.min(lat.even_col.len());
            if let Some((sub0, sw, sh)) =
                subcol_slice_normalized(&inst.pieces[ti], inst.sheet.w, lat, k0, buf)
            {
                if sw <= inst.sheet.l
                    && best_seed
                        .as_ref()
                        .is_none_or(|prev| sw > prev.0 + 1e-6)
                {
                    best_seed = Some((sw, ti, k0, sub0, sw, sh));
                }
            }
        }
        let Some((_, ti0, k0, sub0, sub_w0, sub_h0)) = best_seed else {
            break;
        };

        inst_col.sheet.l = (sub_w0 * 3.0).max(inst.sheet.l);
        let mut col_eng = CollisionEngine::new(&inst_col, 96, inst_col.sheet.l, None);
        let mut col_sc = QueryScratch::new(96);
        let mut col_items: Vec<(usize, f64, f64, f64)> = Vec::with_capacity(64);
        let mut used_counts = vec![0usize; n_types];
        let y0 = if sub_h0 <= inst.sheet.w - 2.0 * EDGE_PAD {
            EDGE_PAD
        } else {
            0.0
        };
        let mut sid_tmp = 1usize;
        for &(ang, dx, dy) in &sub0 {
            let cx = EDGE_PAD + dx;
            let cy = y0 + dy;
            col_eng.add_piece(Placement {
                set_id: sid_tmp,
                type_idx: ti0,
                angle: ang,
                cx,
                cy,
            });
            sid_tmp += 1;
            col_items.push((ti0, ang, cx, cy));
        }
        used_counts[ti0] = k0;
        let mut cur_top_y = y0 + sub_h0;
        let mut cur_max_w = sub_w0;
        let mut col_area = (k0 as f64) * inst.pieces[ti0].area;
        let mut chunks = 1usize;

        while chunks < 16 && Instant::now() < deadline {
            let rem_h = inst.sheet.w - cur_top_y;
            let mut best_next: Option<(f64, usize, usize, Vec<(f64, f64, f64)>, f64, f64, f64, f64)> =
                None;

            for tj in 0..n_types {
                let rem_j = pending_sids[tj].len().saturating_sub(used_counts[tj]);
                if rem_j == 0 {
                    continue;
                }
                if !(is_block[tj] || (include_med_topfill && shares[tj] >= 0.015)) {
                    continue;
                }
                let Some(lat_j) = picked_lats[tj] else {
                    continue;
                };
                if lat_j.col_width_even > cur_max_w * 1.18 {
                    continue;
                }
                let min_k = if shares[tj] < 0.025 { 2 } else { 1 };
                let max_k = rem_j.min(lat_j.even_col.len());
                if max_k < min_k {
                    continue;
                }

                // 1) Normal vertical shelf on `[0 .. cur_max_w]` (`rem_h >= 28.0`)
                if rem_h >= 28.0 {
                    let mut best_k: Option<(usize, Vec<(f64, f64, f64)>, f64, f64)> = None;
                    for k in (min_k..=max_k).rev() {
                        if let Some((sj, sw, sh)) =
                            subcol_slice_normalized(&inst.pieces[tj], inst.sheet.w, lat_j, k, buf)
                        {
                            if sh <= rem_h + 70.0 {
                                best_k = Some((k, sj, sw, sh));
                                break;
                            }
                        }
                    }
                    if let Some((k1, sj1, sw1, sh1)) = best_k {
                        let try_ks: Vec<(usize, Vec<(f64, f64, f64)>, f64, f64)> = if k1 > min_k {
                            if let Some((sj2, sw2, sh2)) = subcol_slice_normalized(
                                &inst.pieces[tj],
                                inst.sheet.w,
                                lat_j,
                                k1 - 1,
                                buf,
                            ) {
                                vec![(k1, sj1, sw1, sh1), (k1 - 1, sj2, sw2, sh2)]
                            } else {
                                vec![(k1, sj1, sw1, sh1)]
                            }
                        } else {
                            vec![(k1, sj1, sw1, sh1)]
                        };

                        for (kj, sj, sw, sh) in try_ks {
                            let hi_y = inst.sheet.w - sh - EDGE_PAD;
                            let mut best_xy: Option<(f64, f64)> = None;
                            let lo_y0 = (cur_top_y - 120.0).max(EDGE_PAD);
                            if let Some(ys0) =
                                find_tight_subcol_y_above(&col_eng, &mut col_sc, tj, &sj, 0.0, lo_y0, hi_y)
                            {
                                best_xy = Some((0.0, ys0));
                            }
                            if sw < cur_max_w - 30.0 {
                                let x_right = (cur_max_w - sw).max(0.0);
                                if let Some(ys_r) = find_tight_subcol_y_above(
                                    &col_eng,
                                    &mut col_sc,
                                    tj,
                                    &sj,
                                    x_right,
                                    EDGE_PAD,
                                    hi_y,
                                ) {
                                    if best_xy.is_none_or(|(_, py)| ys_r < py - 1e-4) {
                                        best_xy = Some((x_right, ys_r));
                                    }
                                }
                            }
                            if let Some((x_off, y_shift)) = best_xy {
                                let extra_w = (x_off + sw - cur_max_w).max(0.0);
                                let score = (kj as f64) * inst.pieces[tj].area
                                    - 0.15 * extra_w * rem_h.max(0.0)
                                    - (y_shift + sh);
                                if best_next.as_ref().is_none_or(|prev| score > prev.0) {
                                    best_next = Some((score, tj, kj, sj, sw, sh, x_off, y_shift));
                                }
                                break;
                            }
                        }
                    }
                } else if lat_j.col_width_even < cur_max_w - 30.0 {
                    // 2) Right-side open pocket check when left shelf already reached near W
                    for k in (min_k..=max_k).rev() {
                        if let Some((sj, sw, sh)) =
                            subcol_slice_normalized(&inst.pieces[tj], inst.sheet.w, lat_j, k, buf)
                        {
                            if sw < cur_max_w - 30.0 && sh <= inst.sheet.w - 2.0 * EDGE_PAD {
                                let x_right = (cur_max_w - sw).max(0.0);
                                let hi_y = inst.sheet.w - sh - EDGE_PAD;
                                if let Some(y_shift) = find_tight_subcol_y_above(
                                    &col_eng,
                                    &mut col_sc,
                                    tj,
                                    &sj,
                                    x_right,
                                    EDGE_PAD,
                                    hi_y,
                                ) {
                                    let score = (k as f64) * inst.pieces[tj].area - (y_shift + sh);
                                    if best_next.as_ref().is_none_or(|prev| score > prev.0) {
                                        best_next =
                                            Some((score, tj, k, sj, sw, sh, x_right, y_shift));
                                    }
                                    break;
                                }
                            }
                        }
                    }
                }
            }

            let Some((_, tj, kj, sj, sw, sh, x_off, y_shift)) = best_next else {
                break;
            };
            if col_items.len() + kj >= 94 {
                break;
            }
            for &(ang, dx, dy) in &sj {
                let cx = EDGE_PAD + x_off + dx;
                let cy = y_shift + dy;
                col_eng.add_piece(Placement {
                    set_id: sid_tmp,
                    type_idx: tj,
                    angle: ang,
                    cx,
                    cy,
                });
                sid_tmp += 1;
                col_items.push((tj, ang, cx, cy));
            }
            used_counts[tj] += kj;
            cur_top_y = cur_top_y.max(y_shift + sh);
            cur_max_w = cur_max_w.max(x_off + sw);
            col_area += (kj as f64) * inst.pieces[tj].area;
            chunks += 1;
        }

        let col_dens = col_area / (cur_max_w.max(1.0) * inst.sheet.w);
        if !(col_dens >= 0.62 || (chunks >= 2 && col_dens >= 0.56)) {
            skip_seed[ti0] = true;
            continue;
        }

        let Some((norm0, cw0, max_y0)) = normalize_mixed_col(inst, &col_items, buf) else {
            skip_seed[ti0] = true;
            continue;
        };
        if cw0 > inst.sheet.l {
            skip_seed[ti0] = true;
            continue;
        }

        let mut col_cands: Vec<(Vec<(usize, f64, f64, f64)>, f64)> = Vec::with_capacity(3);
        col_cands.push((norm0.clone(), cw0));

        let slack_h = inst.sheet.w - max_y0;
        if slack_h > 8.0 {
            let y_bump = (slack_h - EDGE_PAD).max(0.0);
            let shifted: Vec<(usize, f64, f64, f64)> = norm0
                .iter()
                .map(|&(ti, ang, x, y)| (ti, ang, x, y + y_bump))
                .collect();
            if let Some((nt, cwt, _)) = normalize_mixed_col(inst, &shifted, buf) {
                col_cands.push((nt, cwt));
            }
        }

        let mut flipped_raw = Vec::with_capacity(norm0.len());
        let mut all_flip_ok = true;
        for &(ti, ang, x, y) in &norm0 {
            if let Some(ang_pi) = angle_allowed(&inst.pieces[ti], ang + PI) {
                flipped_raw.push((ti, ang_pi, cw0 - x, inst.sheet.w - y));
            } else {
                all_flip_ok = false;
                break;
            }
        }
        if all_flip_ok {
            if let Some((nf, cwf, _)) = normalize_mixed_col(inst, &flipped_raw, buf) {
                col_cands.push((nf, cwf));
            }
        }

        let mut best_slide: Option<(f64, f64, Vec<(usize, f64, f64, f64)>)> = None;
        for (cand, cw) in col_cands {
            let x_shift = find_mixed_block_x_shift(eng, sc, inst, &cand, cw, buf);
            let end_x = x_shift + cw;
            if best_slide
                .as_ref()
                .is_none_or(|prev| end_x < prev.0 - 1e-6)
            {
                best_slide = Some((end_x, x_shift, cand));
            }
        }
        let Some((_, x_shift, win_cand)) = best_slide else {
            skip_seed[ti0] = true;
            continue;
        };

        let has_obs = !inst.sheet.obstacles.is_empty();
        for &(ti, ang, dx, cy) in &win_cand {
            let sid = pending_sids[ti]
                .pop()
                .expect("pending_sids underflow in mixed column commit");
            let cx = x_shift + dx;
            if !has_obs || eng.is_feasible_pose(None, ti, ang, cx, cy, sc, G_SAFE) {
                let pl = Placement {
                    set_id: sid,
                    type_idx: ti,
                    angle: ang,
                    cx,
                    cy,
                };
                eng.add_piece(pl);
                placed.push(pl);
            } else {
                fillers.push((sid, ti));
            }
        }
    }

    for (ti, sids) in pending_sids.iter_mut().enumerate() {
        for sid in sids.drain(..) {
            fillers.push((sid, ti));
        }
    }
}

pub fn build_lattice_layout_with_masks(
    inst: &Instance,
    lattices: &[Vec<TypeLattice>],
    masks: &RasterMasks,
    target_n: usize,
    variant: usize,
    deadline: Instant,
) -> Option<(Vec<Placement>, f64)> {
    if Instant::now() >= deadline {
        return None;
    }
    let LatticeVariantPlan {
        eligible,
        spill_thresh,
        try_alt,
        use_actual_span,
        reverse_partial,
        stack_mode,
        fill_mode,
    } = lattice_variant_plan(inst, lattices, target_n, variant)?;
    let stack_partials = stack_mode != 0;

    let total_need = target_n * inst.pieces_per_set;
    let mut is_block = vec![false; inst.pieces.len()];
    for &ti in &eligible {
        is_block[ti] = true;
    }

    let l_wide = (inst.sheet.l * 2.5).max(inst.sheet.l + 500.0);
    let mut eng = CollisionEngine::new(inst, total_need + 4, l_wide, None);
    let mut sc = QueryScratch::new(total_need + 4);
    let mut placed = Vec::with_capacity(total_need);
    let mut fillers: Vec<(usize, usize)> = Vec::new();
    let mut pending_sids: Vec<Vec<usize>> = vec![Vec::new(); inst.pieces.len()];
    let mut buf = Vec::with_capacity(64);
    let mut spilled_so_far = 0usize;

    for &ti in &eligible {
        if Instant::now() >= deadline {
            return None;
        }
        let need = target_n * inst.pieces[ti].quantity;
        let cand_lats: Vec<&TypeLattice> = if !try_alt {
            vec![&lattices[ti][0]]
        } else {
            let mut v_lats: Vec<&TypeLattice> = Vec::with_capacity(lattices[ti].len());
            if use_actual_span {
                if let Some(best_sp) = lattices[ti]
                    .iter()
                    .min_by(|la, lb| actual_span(la, need).total_cmp(&actual_span(lb, need)))
                {
                    v_lats.push(best_sp);
                }
            }
            for l in &lattices[ti] {
                if !v_lats.iter().any(|&p| std::ptr::eq(p, l)) {
                    v_lats.push(l);
                }
            }
            v_lats
        };

        struct BlockPick<'a> {
            lat: &'a TypeLattice,
            block_count: usize,
            cand: Vec<(f64, f64, f64)>,
            x_shift: f64,
            eff_end_x: f64,
        }

        let mut best_pick: Option<BlockPick<'_>> = None;
        let mut all_spilled_fallback: Option<usize> = None;

        for &lat in &cand_lats {
            let mut full_count = 0usize;
            let mut next_col = 0usize;
            loop {
                let clen = if next_col % 2 == 0 {
                    lat.even_col.len()
                } else {
                    lat.odd_col.len()
                };
                if clen == 0 || full_count + clen > need {
                    break;
                }
                full_count += clen;
                next_col += 1;
            }
            let rem = need - full_count;
            let next_cap = if next_col % 2 == 0 {
                lat.even_col.len()
            } else {
                lat.odd_col.len()
            }
            .max(1);
            let can_spill = spill_thresh > 0.0
                && rem > 0
                && (rem as f64) / (next_cap as f64) <= spill_thresh
                && if stack_partials {
                    spilled_so_far + rem <= 256
                } else if spill_thresh >= 0.95 {
                    spilled_so_far + rem <= 64
                } else {
                    rem <= 16 && spilled_so_far + rem <= 42
                };
            let block_count = if can_spill { full_count } else { need };
            if block_count == 0 {
                all_spilled_fallback = Some(need);
                continue;
            }
            let cands = build_block_candidates(inst, lat, block_count, reverse_partial, &mut buf);
            if cands.is_empty() {
                all_spilled_fallback = Some(need);
                continue;
            }
            let spill_est_w = if block_count < need {
                ((need - block_count) as f64 * inst.pieces[ti].area) / (inst.sheet.w * 0.85)
            } else {
                0.0
            };
            for (cand, cw) in cands {
                let x_shift = find_block_x_shift(&eng, &mut sc, inst, lat, &cand, cw, &mut buf);
                let eff_end_x = x_shift + cw + spill_est_w;
                if best_pick
                    .as_ref()
                    .is_none_or(|prev| eff_end_x < prev.eff_end_x - 1e-6)
                {
                    best_pick = Some(BlockPick {
                        lat,
                        block_count,
                        cand,
                        x_shift,
                        eff_end_x,
                    });
                }
            }
        }

        let Some(pick) = best_pick else {
            if all_spilled_fallback.is_some() {
                for k in 0..need {
                    let sid = (k % target_n) + 1;
                    if stack_partials {
                        pending_sids[ti].push(sid);
                    } else {
                        fillers.push((sid, ti));
                    }
                }
                spilled_so_far += need;
                continue;
            }
            return None;
        };
        let _ = pick.lat;
        for (k, &(ang, dx, cy)) in pick.cand.iter().enumerate() {
            let sid = (k % target_n) + 1;
            let cx = pick.x_shift + dx;
            if inst.sheet.obstacles.is_empty()
                || eng.is_feasible_pose(None, ti, ang, cx, cy, &mut sc, G_SAFE)
            {
                let pl = Placement {
                    set_id: sid,
                    type_idx: ti,
                    angle: ang,
                    cx,
                    cy,
                };
                eng.add_piece(pl);
                placed.push(pl);
            } else {
                fillers.push((sid, ti));
                spilled_so_far += 1;
            }
        }
        for k in pick.block_count..need {
            let sid = (k % target_n) + 1;
            if stack_partials {
                pending_sids[ti].push(sid);
            } else {
                fillers.push((sid, ti));
            }
            spilled_so_far += 1;
        }
    }

    for (ti, pt) in inst.pieces.iter().enumerate() {
        if !is_block[ti] {
            let need = target_n * pt.quantity;
            for k in 0..need {
                let sid = (k % target_n) + 1;
                if stack_partials {
                    pending_sids[ti].push(sid);
                } else {
                    fillers.push((sid, ti));
                }
            }
        }
    }

    if stack_partials {
        pack_mixed_partial_columns(
            inst,
            lattices,
            &mut eng,
            &mut sc,
            &mut placed,
            &mut pending_sids,
            &mut fillers,
            &is_block,
            stack_mode == 2,
            deadline,
            &mut buf,
        );
    }

    if !fillers.is_empty() {
        // Largest pieces claim pockets first, small remainders plug tight corners
        fillers.sort_by(|&(sid_a, ti_a), &(sid_b, ti_b)| {
            inst.pieces[ti_b]
                .area
                .total_cmp(&inst.pieces[ti_a].area)
                .then_with(|| ti_a.cmp(&ti_b))
                .then_with(|| sid_a.cmp(&sid_b))
        });

        let block_used_x = compute_used_x(inst, &placed);
        let l_filler = (block_used_x.max(inst.sheet.l) * 1.08).min(inst.sheet.l * 1.24);
        let (p1, unp1) = place_partial_with_masks(
            inst,
            &placed,
            &fillers,
            l_filler,
            fill_mode,
            masks,
            deadline,
        );
        placed = p1;
        if !unp1.is_empty() {
            if Instant::now() >= deadline {
                return None;
            }
            let l_wide_fill = (block_used_x.max(inst.sheet.l) * 1.55).min(inst.sheet.l * 2.5);
            let (p2, unp2) = place_partial_with_masks(
                inst,
                &placed,
                &unp1,
                l_wide_fill,
                fill_mode,
                masks,
                deadline,
            );
            placed = p2;
            if !unp2.is_empty() {
                return None;
            }
        }
    }

    if placed.len() != total_need {
        return None;
    }
    let used_x = compute_used_x(inst, &placed);
    Some((placed, used_x))
}

pub(crate) fn certify_and_compact(inst: &Instance, pl: &[Placement]) -> VerifiedLayout {
    let phase_log = std::env::var_os("NESTING_LOG").is_some_and(|v| v == "1");
    let start = Instant::now();
    let pre = VerifiedLayout::clean_strict(inst, pl, G_SAFE);
    let pre_verified = Instant::now();
    if pre.n() == 0 {
        if phase_log {
            eprintln!("NLAYOUT validate_s={} compact_s=0 n=0", (pre_verified - start).as_secs_f64());
        }
        return pre;
    }
    let (slid, _) = slide_compact_left(inst, pre.placements());
    let compacted = Instant::now();
    let post = VerifiedLayout::clean_strict(inst, &slid, G_SAFE);
    if phase_log {
        let validate_s = (pre_verified - start + compacted.elapsed()).as_secs_f64();
        let compact_s = (compacted - pre_verified).as_secs_f64();
        eprintln!("NLAYOUT validate_s={validate_s:.6} compact_s={compact_s:.6} n={}", post.n().max(pre.n()));
    }
    if post.n() > pre.n() || (post.n() == pre.n() && post.used_x() < pre.used_x() - 1e-6) {
        post
    } else {
        pre
    }
}

pub fn build_lattice_seeds_for_target(
    inst: &Instance,
    lattices: &[Vec<TypeLattice>],
    masks: &RasterMasks,
    target: usize,
    deadline: Instant,
) -> Vec<(Vec<Placement>, f64)> {
    if inst.ub == 0 || Instant::now() >= deadline || lattices.iter().all(|v| v.is_empty()) {
        return Vec::new();
    }
    best_lattice_seeds_for_target(inst, lattices, masks, target, deadline)
}

fn certify_jump(
    inst: &Instance,
    placements: &[Placement],
    used_x: f64,
) -> Option<VerifiedLayout> {
    if used_x <= inst.sheet.l + 1e-6 {
        return Some(VerifiedLayout::clean_strict(inst, placements, G_SAFE));
    }

    // Set IDs in an overhanging block are assigned by column order. Recombine in-bounds
    // pieces before verification so a clipped column does not discard unrelated pieces.
    let mut by_type = vec![Vec::new(); inst.pieces.len()];
    let mut buf = Vec::new();
    for &p in placements {
        let bounds = pose_aabb(&inst.pieces[p.type_idx], p.angle, p.cx, p.cy, &mut buf);
        if bounds.min_x >= -1e-6 && bounds.max_x <= inst.sheet.l + 1e-6
            && bounds.min_y >= -1e-6 && bounds.max_y <= inst.sheet.w + 1e-6
        {
            by_type[p.type_idx].push(p);
        }
    }
    let sets = by_type.iter().zip(&inst.pieces)
        .map(|(pieces, ty)| pieces.len() / ty.quantity)
        .min()
        .filter(|&n| n > 0)?;
    let mut recombined = Vec::with_capacity(sets * inst.pieces_per_set);
    for (pieces, ty) in by_type.into_iter().zip(&inst.pieces) {
        for (index, mut p) in pieces.into_iter().take(sets * ty.quantity).enumerate() {
            p.set_id = index % sets + 1;
            recombined.push(p);
        }
    }
    Some(VerifiedLayout::clean_strict(inst, &recombined, G_SAFE))
}

/// Try a larger constructive step while leaving time for the regular variant search.
pub(crate) fn try_lattice_jump(
    inst: &Instance,
    lattices: &[Vec<TypeLattice>],
    masks: &RasterMasks,
    cur_best_n: usize,
    deadline: Instant,
    mut on_win: impl FnMut(VerifiedLayout, &'static str),
) {
    let target = inst.ub.saturating_mul(3) / 4;
    let start = Instant::now();
    let remaining = deadline.saturating_duration_since(start);
    if target <= cur_best_n.saturating_add(1) || remaining < Duration::from_millis(600) {
        return;
    }

    let first_limit = start + remaining.div_f64(3.0).min(Duration::from_millis(950));
    let Some((placements, used_x)) =
        build_lattice_layout_with_masks(inst, lattices, masks, target, 0, first_limit)
    else {
        return;
    };
    let Some(layout) = certify_jump(inst, &placements, used_x) else {
        return;
    };
    let n = layout.n();
    if n > cur_best_n {
        on_win(layout, "lattice_jump");
    }

    if n != target || used_x <= 0.0 {
        return;
    }
    let estimate = ((target as f64 * inst.sheet.l * 0.98 / used_x).floor() as usize).min(inst.ub);
    if estimate <= target.saturating_add(1) {
        return;
    }
    let now = Instant::now();
    let remaining = deadline.saturating_duration_since(now);
    if remaining < Duration::from_millis(600) {
        return;
    }
    let second_limit = now + remaining.div_f64(3.0).min(Duration::from_millis(700));
    if let Some((placements, used_x)) =
        build_lattice_layout_with_masks(inst, lattices, masks, estimate, 0, second_limit)
    {
        if let Some(layout) = certify_jump(inst, &placements, used_x) {
            if layout.n() > n {
                on_win(layout, "lattice_jump");
            }
        }
    }
}

/// Run fast zero-overlap (`used_x <= L`) lattice Phase-1 jumps up from `cur_best_n`,
/// returning `(next_target, overhang_seeds)` for Sparrow continuous compression.
pub fn lattice_phase1_and_seeds<F>(
    inst: &Instance,
    lattices: &[Vec<TypeLattice>],
    masks: &RasterMasks,
    cur_best_n: usize,
    deadline: Instant,
    phase_ctx: Option<(&crate::stop_model::PhaseConfig, f64, usize)>,
    mut on_win: F,
) -> Option<(usize, Vec<(Vec<Placement>, f64)>)>
where
    F: FnMut(VerifiedLayout, &'static str),
{
    let start_t = Instant::now();
    let mut best_n = cur_best_n;
    let mut last_ux_ratio = 1.0_f64;
    if inst.ub == 0 || start_t >= deadline || lattices.iter().all(|v| v.is_empty()) {
        return None;
    }
    while best_n < inst.ub && Instant::now() < deadline {
        if let Some((pcfg, time_limit_s, raster_n)) = phase_ctx {
            if start_t.elapsed() >= Duration::from_millis(2500) {
                let rem_s = deadline.saturating_duration_since(Instant::now()).as_secs_f64();
                let area_m2 = (inst.sheet.l * inst.sheet.w) * 1e-6;
                let feats = crate::stop_model::phase_features(
                    rem_s,
                    time_limit_s,
                    raster_n,
                    best_n,
                    inst.ub,
                    inst.pieces.len(),
                    inst.pieces_per_set,
                    area_m2,
                    last_ux_ratio,
                );
                if pcfg.model.prob(&feats) >= pcfg.threshold {
                    break;
                }
            }
        }
        let target = best_n + 1;
        let rem = deadline.saturating_duration_since(Instant::now());
        let phase_dl = deadline.min(Instant::now() + rem.min(Duration::from_secs(10)));
        let seeds = best_lattice_seeds_for_target(inst, lattices, masks, target, phase_dl);
        let Some((pl0, ux0)) = seeds.first() else {
            break;
        };
        last_ux_ratio = *ux0 / inst.sheet.l.max(1e-6);
        if *ux0 <= inst.sheet.l + 1e-6 {
            let vl = certify_and_compact(inst, pl0);
            if vl.n() > best_n {
                best_n = vl.n();
                on_win(vl, "lattice_block");
                continue;
            }
        }
        return Some((target, seeds));
    }
    None
}

fn best_lattice_seeds_for_target(
    inst: &Instance,
    lattices: &[Vec<TypeLattice>],
    masks: &RasterMasks,
    target: usize,
    deadline: Instant,
) -> Vec<(Vec<Placement>, f64)> {
    const ORDER: [usize; 16] = [0, 12, 13, 3, 15, 5, 11, 14, 7, 6, 10, 9, 1, 4, 2, 8];
    let mut seen_plans: Vec<LatticePlanKey> = Vec::with_capacity(ORDER.len());
    let mut unique_variants: Vec<usize> = Vec::with_capacity(ORDER.len());
    for &variant in &ORDER {
        if let Some(plan) = lattice_variant_plan(inst, lattices, target, variant) {
            let key = plan.key();
            if !seen_plans.contains(&key) {
                seen_plans.push(key);
                unique_variants.push(variant);
            }
        }
    }

    let mut seeds: Vec<(Vec<Placement>, f64)> = Vec::new();
    for (step_idx, &variant) in unique_variants.iter().enumerate() {
        let rem = deadline.saturating_duration_since(Instant::now());
        if rem < Duration::from_millis(20) {
            break;
        }
        let rem_steps = (unique_variants.len() - step_idx) as f64;
        let step_dur = rem
            .div_f64(rem_steps)
            .max(Duration::from_millis(750))
            .min(Duration::from_millis(2400));
        let step_dl = deadline.min(Instant::now() + step_dur);
        if let Some((pl, used_x)) =
            build_lattice_layout_with_masks(inst, lattices, masks, target, variant, step_dl)
        {
            if !seeds.iter().any(|(_, ux)| (*ux - used_x).abs() < 2.0) {
                seeds.push((pl, used_x));
                seeds.sort_by(|a, b| a.1.total_cmp(&b.1));
                seeds.truncate(4);
            }
            if used_x <= inst.sheet.l - 5.0 {
                break;
            }
        }
    }
    seeds
}

#[cfg(test)]
mod tests {
    /// Diagnostic only: wall time of each variant build at `NESTING_TARGET`.
    #[test]
    #[ignore]
    fn variant_timing() {
        let path = std::env::var("NESTING_FILE").expect("NESTING_FILE");
        let target: usize = std::env::var("NESTING_TARGET").unwrap().parse().unwrap();
        let inst = parse_instance(&std::fs::read_to_string(path).unwrap()).unwrap();
        let lats = discover_type_lattices(&inst, Duration::from_millis(5500));
        let masks = build_filler_masks(&inst);
        let mut tot = 0.0;
        let mut rows = Vec::new();
        for v in 0..16 {
            let t = Instant::now();
            let r = build_lattice_layout_with_masks(
                &inst,
                &lats,
                &masks,
                target,
                v,
                Instant::now() + Duration::from_secs(30),
            );
            let dt = t.elapsed().as_secs_f64();
            tot += dt;
            rows.push(format!(
                "v{}={:.2}s/{}",
                v,
                dt,
                r.map(|(_, ux)| format!("{:.3}", ux / inst.sheet.l)).unwrap_or("none".into())
            ));
        }
        println!("TIMING total={:.1}s {}", tot, rows.join(" "));
    }

    /// Diagnostic only. `NESTING_FILE=<in.json> NESTING_TARGET=<n> cargo test --release span_report -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn span_report() {
        let path = std::env::var("NESTING_FILE").expect("NESTING_FILE");
        let target: usize = std::env::var("NESTING_TARGET").unwrap().parse().unwrap();
        let inst = parse_instance(&std::fs::read_to_string(path).unwrap()).unwrap();
        let lats = discover_type_lattices(&inst, Duration::from_millis(5500));
        let plan = lattice_variant_plan(&inst, &lats, target, 0).expect("plan");
        let (mut first, mut best) = (0.0, 0.0);
        for &ti in &plan.eligible {
            let need = target * inst.pieces[ti].quantity;
            let f = actual_span(&lats[ti][0], need);
            let m = lats[ti]
                .iter()
                .map(|l| actual_span(l, need))
                .fold(f64::INFINITY, f64::min);
            first += f;
            best += m;
        }
        let pairs = crate::pairs::discover_interlocking_pairs(&inst, Duration::from_millis(250));
        for pr in &pairs {
            let aa = inst.pieces[pr.a.type_idx].area + inst.pieces[pr.b.type_idx].area;
            let bb = (pr.pair_aabb.max_x - pr.pair_aabb.min_x) * (pr.pair_aabb.max_y - pr.pair_aabb.min_y);
            let sd = |t: usize| lats[t].first().map(|l| l.strip_density).unwrap_or(0.0);
            println!(
                "PAIR {}-{} twin={} fill={:.3} strip_a={:.3} strip_b={:.3}",
                pr.a.type_idx, pr.b.type_idx, pr.is_twin, aa / bb, sd(pr.a.type_idx), sd(pr.b.type_idx)
            );
        }
        println!(
            "SPAN blocks={} types={} lats={} sum_first={:.1} sum_min={:.1} L={:.0}",
            plan.eligible.len(),
            inst.pieces.len(),
            lats.iter().map(|v| v.len()).sum::<usize>(),
            first,
            best,
            inst.sheet.l
        );
    }

    use super::*;
    use crate::model::parse_instance;
    use crate::verify::verify_placements;

    fn build_filler_masks(inst: &Instance) -> RasterMasks {
        crate::raster::build_filler_masks_with_extra_angles(inst, &[])
    }

    fn build_lattice_layout(
        inst: &Instance,
        lattices: &[Vec<TypeLattice>],
        target_n: usize,
        variant: usize,
        deadline: Instant,
    ) -> Option<(Vec<Placement>, f64)> {
        let masks = build_filler_masks(inst);
        build_lattice_layout_with_masks(inst, lattices, &masks, target_n, variant, deadline)
    }

    #[test]
    fn test_double_lattice_trapezoid_exceeds_85_pct() {
        let inst = parse_instance(
            r#"{"L":6000,"W":1500,"pieces":[
                {"id":"TRAP","quantity":1,"vertices":[[0,0],[410,0],[320,140],[35,140]]}
            ]}"#,
        )
        .unwrap();
        let lats = discover_type_lattices(&inst, Duration::from_millis(800));
        assert!(!lats[0].is_empty(), "expected discovered trapezoid lattice");
        assert!(
            lats[0][0].strip_density > 0.85,
            "expected strip density > 0.85, got {:.4}",
            lats[0][0].strip_density
        );

        let dl = Instant::now() + Duration::from_secs(3);
        let res = build_lattice_layout(&inst, &lats, 158, 0, dl)
            .map(|(pl, _)| VerifiedLayout::clean_strict(&inst, &pl, G_SAFE))
            .expect("trapezoid lattice should solve >= 158 sets");
        assert!(
            res.n() >= 158,
            "expected >= 158 sets (>= 85.4% U), got {}",
            res.n()
        );
        let rep = verify_placements(&inst, res.placements(), G_SAFE, 0.0);
        assert!(rep.valid && rep.bad_sets.is_empty() && rep.n == res.n());
    }

    #[test]
    fn test_hex_circle_lattice_and_mixed_filler() {
        let inst = parse_instance(
            r#"{"L":2000,"W":800,"pieces":[
                {"id":"C","quantity":2,"radius":95},
                {"id":"R","quantity":2,"vertices":[[0,0],[70,0],[70,45],[0,45]]}
            ]}"#,
        )
        .unwrap();
        let lats = discover_type_lattices(&inst, Duration::from_millis(600));
        assert!(
            lats[0].len() >= 2,
            "expected both hex and rect circle lattices, got {}",
            lats[0].len()
        );
        assert!(
            lats[0][0].even_col.len() != lats[0][0].odd_col.len()
                || lats[0][0].strip_density >= lats[0][1].strip_density - 1e-9
        );

        let (pl, _) = build_lattice_layout(
            &inst,
            &lats,
            15,
            0,
            Instant::now() + Duration::from_secs(4),
        )
        .expect("mixed circle + rect lattice should solve");
        let rep = verify_placements(&inst, &pl, G_SAFE, 0.0);
        assert!(rep.valid && rep.bad_sets.is_empty() && rep.n >= 15, "got n={}", rep.n);
    }

    #[test]
    fn test_asymmetric_tapered_sleeve_family_b_exceeds_82_pct() {
        // Asymmetric tapered garment sleeve whose centroid sits below the vertical midline
        let inst = parse_instance(
            r#"{"L":6000,"W":1500,"pieces":[
                {"id":"SLEEVE","quantity":4,"vertices":[[0,0],[384,0],[360,55],[110,135],[0,135]]}
            ]}"#,
        )
        .unwrap();
        let lats = discover_type_lattices(&inst, Duration::from_millis(900));
        assert!(!lats[0].is_empty());
        assert!(
            lats[0][0].strip_density >= 0.82,
            "expected asymmetric sleeve strip density >= 0.82, got {:.4}",
            lats[0][0].strip_density
        );

        let (pl, _) = build_lattice_layout(
            &inst,
            &lats,
            23,
            0,
            Instant::now() + Duration::from_secs(4),
        )
        .expect("asymmetric sleeve lattice should pack >= 23 sets");
        let rep = verify_placements(&inst, &pl, G_SAFE, 0.0);
        assert!(rep.valid && rep.bad_sets.is_empty() && rep.n >= 23, "got n={}", rep.n);
    }

    #[test]
    fn test_spill_partial_beats_partial_column_waste() {
        // At n=25 (50 pcs each): MED fills 5 complete columns (`[0..1005] x [0..1410]`), leaving an 89mm
        // top strip `[0..1005] x [1410..1500]`. STRIP (36x390) puts 40 in col 0 and spills 10 into that
        // top strip + tight vertical tail (`v3` MinRight), beating `v0`'s extra partial horizontal column (`1786.5`).
        let inst = parse_instance(
            r#"{"L":2000,"W":1500,"pieces":[
                {"id":"STRIP","quantity":2,"vertices":[[0,0],[36,0],[36,390],[0,390]]},
                {"id":"MED","quantity":2,"vertices":[[0,0],[200,0],[200,140],[0,140]]}
            ]}"#,
        )
        .unwrap();
        let lats = discover_type_lattices(&inst, Duration::from_millis(600));
        let masks = build_filler_masks(&inst);
        let dl = Instant::now() + Duration::from_secs(3);
        let (_pl0, ux0) = build_lattice_layout_with_masks(&inst, &lats, &masks, 25, 0, dl)
            .expect("v0 layout");
        let (pl3, ux3) = build_lattice_layout_with_masks(&inst, &lats, &masks, 25, 3, dl)
            .expect("v3 full-cols spill + MinRight layout");
        assert!(
            ux3 < ux0 - 100.0,
            "expected spill_partial ux3={ux3:.1} < ux0={ux0:.1} - 100"
        );
        let rep = verify_placements(&inst, &pl3, G_SAFE, 0.0);
        assert!(rep.valid && rep.bad_sets.is_empty() && rep.n == 25);
    }

    #[test]
    fn test_fine_angle_and_single_pair_lattice_discovery() {
        // 1. Asymmetric tapered trapezoid rotated 12° (off all 22.5° / 45° / 16-angle coarse grids)
        let tilt = 12.0_f64.to_radians();
        let (s, c) = tilt.sin_cos();
        let base_pts = [[0.0, 0.0], [410.0, 0.0], [320.0, 140.0], [35.0, 140.0]];
        let rot_pts: Vec<String> = base_pts
            .iter()
            .map(|&[x, y]| format!("[{:.3},{:.3}]", c * x - s * y, s * x + c * y))
            .collect();
        let tilted_json = format!(
            r#"{{"L":6000,"W":1500,"pieces":[{{"id":"TILT_TRAP","quantity":1,"vertices":[{}]}}]}}"#,
            rot_pts.join(",")
        );
        let inst_tilted = parse_instance(&tilted_json).unwrap();
        let lats_tilted = discover_type_lattices(&inst_tilted, Duration::from_millis(1200));
        assert!(!lats_tilted[0].is_empty());
        assert!(
            lats_tilted[0][0].strip_density >= 0.86,
            "expected fine-angle polish on 12°-tilted trapezoid to hit strip_density >= 0.86, got {:.4}",
            lats_tilted[0][0].strip_density
        );

        // 2. Tall interlocking L-step panel (~850mm tall on W=1500, restricted to [0, PI]):
        // only 1 head-to-toe pair fits vertically (`cy2` fails)
        let mut inst_tall = parse_instance(
            r#"{"L":3000,"W":1500,"pieces":[
                {"id":"TALL","quantity":2,"vertices":[[0,0],[240,0],[240,560],[110,560],[110,850],[0,850]]}
            ]}"#,
        )
        .unwrap();
        inst_tall.pieces[0].angle_policy = AnglePolicy::Discrete(vec![0.0, PI]);

        let mut buf = Vec::new();
        let pt_tall = &inst_tall.pieces[0];
        let b0 = pose_aabb(pt_tall, 0.0, 0.0, 0.0, &mut buf);
        let bp = pose_aabb(pt_tall, PI, 0.0, 0.0, &mut buf);
        let w = inst_tall.sheet.w;
        let pad_y0 = if b0.height() <= w - 2.0 * EDGE_PAD { EDGE_PAD } else { 0.0 };
        let pad_yp = if bp.height() <= w - 2.0 * EDGE_PAD { EDGE_PAD } else { 0.0 };
        let (est_sd, pair_col) = build_family_b_pair_col(
            &inst_tall,
            0,
            0.0,
            PI,
            &b0,
            &bp,
            pad_y0,
            pad_yp,
            w - b0.max_y - pad_y0,
            w - bp.max_y - pad_yp,
            0.0,
            false,
            &mut buf,
        )
        .expect("1-pair Family B fallback should emit 2-piece pair_col");
        assert!(
            pair_col.len() == 2 && est_sd >= 0.85,
            "expected 1-pair pair_col.len()==2 with est_sd >= 0.85, got len={} est_sd={est_sd:.4}",
            pair_col.len()
        );

        let lats_tall = discover_type_lattices(&inst_tall, Duration::from_millis(1200));
        assert!(!lats_tall[0].is_empty());
        assert!(
            lats_tall[0][0].strip_density >= 0.85,
            "expected strip_density >= 0.85, got {:.4}",
            lats_tall[0][0].strip_density
        );
        let (pl, ux) = build_lattice_layout(
            &inst_tall,
            &lats_tall,
            9,
            0,
            Instant::now() + Duration::from_secs(2),
        )
        .expect("tall 1-pair lattice layout should succeed");
        assert!(ux <= 3000.0, "expected ux <= 3000, got {ux:.1}");
        let rep = verify_placements(&inst_tall, &pl, G_SAFE, 0.0);
        assert!(rep.valid && rep.bad_sets.is_empty() && rep.n == 9);
    }

    #[test]
    fn test_mixed_vertical_partial_column_stacking_beats_raster_spill() {
        // Two large tapered panels leaving partial column remainders (~4 pcs each, ~420mm wide)
        // plus one medium discrete-angle strip (400x42, 14 pcs) that stacks tightly in mixed columns.
        let mut inst = parse_instance(
            r#"{"L":3000,"W":1500,"pieces":[
                {"id":"PAN_A","quantity":2,"vertices":[[0,0],[420,0],[395,195],[0,195]]},
                {"id":"PAN_B","quantity":2,"vertices":[[0,0],[418,0],[390,190],[0,190]]},
                {"id":"STRAP","quantity":2,"vertices":[[0,0],[400,0],[400,42],[0,42]]}
            ]}"#,
        )
        .unwrap();
        inst.pieces[2].angle_policy = AnglePolicy::Discrete(vec![0.0, PI]);

        let lats = discover_type_lattices(&inst, Duration::from_millis(900));
        let masks = build_filler_masks(&inst);
        let dl = Instant::now() + Duration::from_secs(3);

        let target_n = 7;
        let (_pl0, ux0) = build_lattice_layout_with_masks(&inst, &lats, &masks, target_n, 0, dl)
            .expect("v0 layout");
        let (pl12, ux12) =
            build_lattice_layout_with_masks(&inst, &lats, &masks, target_n, 12, dl)
                .expect("v12 mixed partial stacking layout");
        assert!(
            ux12 < ux0 - 80.0,
            "expected v12 mixed column stacking ux12={ux12:.1} < v0 ux0={ux0:.1} - 80"
        );
        let rep = verify_placements(&inst, &pl12, G_SAFE, 0.0);
        assert!(
            rep.valid && rep.bad_sets.is_empty() && rep.n == target_n,
            "expected valid n={target_n}, got valid={} bad={:?} n={}",
            rep.valid,
            rep.bad_sets,
            rep.n
        );
    }
}
