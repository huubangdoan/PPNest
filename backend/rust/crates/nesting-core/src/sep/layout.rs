//! Fast Sparrow-style Continuous Overlap Separator (`HazardIndex` flat f32 X-sweep +
//! sparse GLS weights + zero-alloc narrow-phase + Circle/Discrete/Obstacle support).

use std::time::Instant;

use rand::Rng;
use rand_chacha::ChaCha8Rng;

use super::geo::{
    convex_hull_area, ensure_ccw, point_in_poly, poles, pt_seg_dist_sq, seg_intersect, signed_area,
    BB, P,
};
use crate::geom::Pt;
use crate::model::{AnglePolicy, PieceType, Sheet};

const M_U: f32 = 2.0;
const M_L: f32 = 1.2;
const M_D: f32 = 0.95;
const R_EPS: f64 = 0.01;
const BLOCK_SZ: usize = 32;
const DYN_ROT_SLOTS: usize = 4;

#[inline]
fn angle_bits(ang: f64) -> u64 {
    if ang == 0.0 {
        0.0_f64.to_bits()
    } else {
        ang.to_bits()
    }
}

#[inline]
fn shift_bb(bb: BB, c: P) -> BB {
    BB {
        x0: bb.x0 + c.x,
        y0: bb.y0 + c.y,
        x1: bb.x1 + c.x,
        y1: bb.y1 + c.y,
    }
}

#[inline]
fn lo32(v: f64) -> f32 {
    (v - 1e-3) as f32
}

#[inline]
fn hi32(v: f64) -> f32 {
    (v + 1e-3) as f32
}

#[derive(Clone)]
pub struct RotShape {
    pub poly: Vec<P>,
    pub poles: Vec<(P, f64)>,
    pub poles_x: Vec<f32>,
    pub poles_y: Vec<f32>,
    pub poles_r: Vec<f32>,
    pub ex0: Vec<f32>,
    pub ex1: Vec<f32>,
    pub ey0: Vec<f32>,
    pub ey1: Vec<f32>,
    pub poly_bb: BB,
    pub raw_bb: BB,
}

impl Default for RotShape {
    fn default() -> Self {
        let zero_bb = BB {
            x0: 0.0,
            y0: 0.0,
            x1: 0.0,
            y1: 0.0,
        };
        Self {
            poly: Vec::new(),
            poles: Vec::new(),
            poles_x: Vec::new(),
            poles_y: Vec::new(),
            poles_r: Vec::new(),
            ex0: Vec::new(),
            ex1: Vec::new(),
            ey0: Vec::new(),
            ey1: Vec::new(),
            poly_bb: zero_bb,
            raw_bb: zero_bb,
        }
    }
}

fn fill_rot_shape(sh: &Shape, ang: f64, half_gap: f64, out: &mut RotShape) {
    let (s, c) = ang.sin_cos();
    out.poly.clear();
    let mut pb = BB {
        x0: f64::INFINITY,
        y0: f64::INFINITY,
        x1: f64::NEG_INFINITY,
        y1: f64::NEG_INFINITY,
    };
    for p in &sh.poly {
        let x = c * p.x - s * p.y;
        let y = s * p.x + c * p.y;
        out.poly.push(P::new(x, y));
        pb.x0 = pb.x0.min(x);
        pb.y0 = pb.y0.min(y);
        pb.x1 = pb.x1.max(x);
        pb.y1 = pb.y1.max(y);
    }
    pb.x0 -= half_gap;
    pb.y0 -= half_gap;
    pb.x1 += half_gap;
    pb.y1 += half_gap;
    out.poly_bb = pb;

    let mut rb = BB {
        x0: f64::INFINITY,
        y0: f64::INFINITY,
        x1: f64::NEG_INFINITY,
        y1: f64::NEG_INFINITY,
    };
    for p in &sh.rawl {
        let x = c * p.x - s * p.y;
        let y = s * p.x + c * p.y;
        rb.x0 = rb.x0.min(x);
        rb.y0 = rb.y0.min(y);
        rb.x1 = rb.x1.max(x);
        rb.y1 = rb.y1.max(y);
    }
    out.raw_bb = rb;

    out.poles.clear();
    out.poles_x.clear();
    out.poles_y.clear();
    out.poles_r.clear();
    for &(p, r) in &sh.poles {
        let px = c * p.x - s * p.y;
        let py = s * p.x + c * p.y;
        out.poles.push((P::new(px, py), r));
        out.poles_x.push(px as f32);
        out.poles_y.push(py as f32);
        out.poles_r.push(r as f32);
    }

    fill_edge_bbs(
        &out.poly,
        half_gap,
        &mut out.ex0,
        &mut out.ex1,
        &mut out.ey0,
        &mut out.ey1,
    );
}

/// Solidity below this marks a polygon as concave enough for the larger base grid.
const CONCAVE_SOLIDITY: f64 = 0.85;
/// From this many piece types on, concave polygons drop to the 16-angle base grid.
const MANY_TYPES: usize = 12;

/// Base angle grid size for a free-rotation polygon. Lattice extras are added on top.
pub(crate) fn base_angle_limit(n_types: usize, solidity: f64) -> usize {
    if solidity < CONCAVE_SOLIDITY && n_types < MANY_TYPES {
        24
    } else {
        16
    }
}

pub struct Shape {
    pub is_circle: bool,
    pub r_raw: f64,
    pub poly: Vec<P>,
    pub rawl: Vec<P>,
    pub poles: Vec<(P, f64)>,
    pub ff: usize,
    pub diam: f64,
    pub lam: f64,
    pub short: f64,
    pub is_free_angle: bool,
    pub allowed_angles: Vec<f64>,
    pub allowed_angle_bits: Vec<u64>,
    pub rot_bb: Vec<BB>,
    pub rot_shapes: Vec<RotShape>,
}

impl Shape {
    pub fn from_piece_type_with_extra_angles(
        pt: &PieceType,
        half_gap: f64,
        extra_angles: &[f64],
        n_types: usize,
    ) -> Self {
        if let Some(r_raw) = pt.circle_radius() {
            let r_infl = r_raw + half_gap;
            let bb_raw = BB {
                x0: -r_raw,
                y0: -r_raw,
                x1: r_raw,
                y1: r_raw,
            };
            return Self {
                is_circle: true,
                r_raw,
                poly: Vec::new(),
                rawl: Vec::new(),
                poles: vec![(P::new(0.0, 0.0), r_raw)],
                ff: 1,
                diam: 2.0 * r_infl,
                lam: std::f64::consts::PI.sqrt() * r_infl,
                short: 2.0 * r_infl,
                is_free_angle: false,
                allowed_angles: vec![0.0],
                allowed_angle_bits: vec![angle_bits(0.0)],
                rot_bb: vec![bb_raw],
                rot_shapes: Vec::new(),
            };
        }

        let rawl: Vec<P> = pt.raw_local.iter().map(|&q| P::new(q.x, q.y)).collect();
        let clean: Vec<P> = ensure_ccw(
            &pt.clean_local
                .iter()
                .map(|&q| P::new(q.x, q.y))
                .collect::<Vec<_>>(),
        );
        let hull_area = convex_hull_area(&clean);
        let solidity = if hull_area > 1e-9 {
            pt.area / hull_area
        } else {
            1.0
        };
        let max_ang = base_angle_limit(n_types, solidity);
        let free_angles = matches!(pt.angle_policy, AnglePolicy::Free).then(|| {
            let mut angs = crate::raster::select_angles(pt, max_ang, true);
            let tau = std::f64::consts::TAU;
            let mut added = 0usize;
            for &raw_a in extra_angles {
                if added >= 2 {
                    break;
                }
                let norm = raw_a.rem_euclid(tau);
                let distinct = angs.iter().all(|&ex| {
                    let d = (ex - norm).abs().rem_euclid(tau);
                    d.min(tau - d) > 0.05
                });
                if distinct {
                    angs.push(norm);
                    added += 1;
                }
            }
            angs
        });
        Self::finish_polygon(rawl, clean, half_gap, &pt.angle_policy, free_angles)
    }

    pub fn from_obstacle(pts: &[Pt], half_gap: f64) -> Self {
        let ccw = ensure_ccw(
            &pts.iter()
                .map(|&q| P::new(q.x, q.y))
                .collect::<Vec<_>>(),
        );
        Self::finish_polygon(
            ccw.clone(),
            ccw,
            half_gap,
            &AnglePolicy::Discrete(vec![0.0]),
            None,
        )
    }

    fn finish_polygon(
        rawl: Vec<P>,
        poly: Vec<P>,
        half_gap: f64,
        policy: &AnglePolicy,
        free_angles: Option<Vec<f64>>,
    ) -> Self {
        let mut pl = poles(&poly);
        pl.sort_by(|a, b| b.1.total_cmp(&a.1));
        let area = signed_area(&poly).abs();
        let mut acc = 0.0;
        let mut ff = 0usize;
        for (i, &(_, r)) in pl.iter().enumerate() {
            acc += std::f64::consts::PI * r * r;
            ff = i + 1;
            if area > 0.0 && acc >= 0.5 * area {
                break;
            }
        }
        ff = ff.max(1).min(pl.len());
        let bb = BB::of(&poly);
        let diam = bb.w().hypot(bb.h()).max(1e-6);
        let lam = convex_hull_area(&poly).sqrt().max(1e-3);
        let short = bb.w().min(bb.h()).max(1e-3);

        let (is_free_angle, allowed_angles) = match policy {
            AnglePolicy::Free => {
                let angs = free_angles.filter(|v| !v.is_empty()).unwrap_or_else(|| {
                    (0..16)
                        .map(|k| (k as f64) * std::f64::consts::TAU / 16.0)
                        .collect()
                });
                (true, angs)
            }
            AnglePolicy::Discrete(v) => (
                false,
                if v.is_empty() { vec![0.0] } else { v.clone() },
            ),
        };
        let allowed_angle_bits: Vec<u64> = allowed_angles.iter().map(|&a| angle_bits(a)).collect();

        let mut sh = Self {
            is_circle: false,
            r_raw: 0.0,
            poly,
            rawl,
            poles: pl,
            ff,
            diam,
            lam,
            short,
            is_free_angle,
            allowed_angles,
            allowed_angle_bits,
            rot_bb: Vec::new(),
            rot_shapes: Vec::new(),
        };
        sh.rot_bb.reserve(sh.allowed_angles.len());
        sh.rot_shapes.reserve(sh.allowed_angles.len());
        for &a in &sh.allowed_angles {
            let mut r = RotShape::default();
            fill_rot_shape(&sh, a, half_gap, &mut r);
            sh.rot_bb.push(r.raw_bb);
            sh.rot_shapes.push(r);
        }
        sh
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Pose {
    pub ang: f64,
    pub c: P,
}

#[derive(Clone)]
pub struct Item {
    pub t: usize,
    pub set: usize,
    pub pose: Pose,
    pub world: Vec<P>,
    pub ex0: Vec<f32>,
    pub ex1: Vec<f32>,
    pub ey0: Vec<f32>,
    pub ey1: Vec<f32>,
    pub wpoles: Vec<(P, f64)>,
    pub wpoles_x: Vec<f32>,
    pub wpoles_y: Vec<f32>,
    pub wpoles_r: Vec<f32>,
    pub bb: BB,
    pub rbb: BB,
}

pub fn raw_bb(sh: &Shape, pose: Pose) -> BB {
    if sh.is_circle {
        return BB {
            x0: pose.c.x - sh.r_raw,
            y0: pose.c.y - sh.r_raw,
            x1: pose.c.x + sh.r_raw,
            y1: pose.c.y + sh.r_raw,
        };
    }
    let (s, c) = pose.ang.sin_cos();
    let mut b = BB {
        x0: f64::INFINITY,
        y0: f64::INFINITY,
        x1: f64::NEG_INFINITY,
        y1: f64::NEG_INFINITY,
    };
    for p in &sh.rawl {
        let x = c * p.x - s * p.y + pose.c.x;
        let y = s * p.x + c * p.y + pose.c.y;
        b.x0 = b.x0.min(x);
        b.y0 = b.y0.min(y);
        b.x1 = b.x1.max(x);
        b.y1 = b.y1.max(y);
    }
    b
}

#[inline]
fn fill_edge_bbs(
    world: &[P],
    half_gap: f64,
    ex0: &mut Vec<f32>,
    ex1: &mut Vec<f32>,
    ey0: &mut Vec<f32>,
    ey1: &mut Vec<f32>,
) {
    ex0.clear();
    ex1.clear();
    ey0.clear();
    ey1.clear();
    let n = world.len();
    if n < 2 {
        return;
    }
    let mut pv = world[n - 1];
    for &cv in world {
        ex0.push(lo32(pv.x.min(cv.x) - half_gap));
        ex1.push(hi32(pv.x.max(cv.x) + half_gap));
        ey0.push(lo32(pv.y.min(cv.y) - half_gap));
        ey1.push(hi32(pv.y.max(cv.y) + half_gap));
        pv = cv;
    }
}

#[allow(clippy::too_many_arguments)]
fn place(
    sh: &Shape,
    pose: Pose,
    half_gap: f64,
    world: &mut Vec<P>,
    wpoles: &mut Vec<(P, f64)>,
    wpoles_x: &mut Vec<f32>,
    wpoles_y: &mut Vec<f32>,
    wpoles_r: &mut Vec<f32>,
    ex0: &mut Vec<f32>,
    ex1: &mut Vec<f32>,
    ey0: &mut Vec<f32>,
    ey1: &mut Vec<f32>,
) -> (BB, BB) {
    if sh.is_circle {
        world.clear();
        ex0.clear();
        ex1.clear();
        ey0.clear();
        ey1.clear();
        wpoles.clear();
        wpoles.push((pose.c, sh.r_raw));
        wpoles_x.clear();
        wpoles_y.clear();
        wpoles_r.clear();
        wpoles_x.push(pose.c.x as f32);
        wpoles_y.push(pose.c.y as f32);
        wpoles_r.push(sh.r_raw as f32);
        let rbb = BB {
            x0: pose.c.x - sh.r_raw,
            y0: pose.c.y - sh.r_raw,
            x1: pose.c.x + sh.r_raw,
            y1: pose.c.y + sh.r_raw,
        };
        let r_bb = sh.r_raw + half_gap;
        let bb = BB {
            x0: pose.c.x - r_bb,
            y0: pose.c.y - r_bb,
            x1: pose.c.x + r_bb,
            y1: pose.c.y + r_bb,
        };
        return (bb, rbb);
    }
    let (s, c) = pose.ang.sin_cos();
    world.clear();
    let mut b = BB {
        x0: f64::INFINITY,
        y0: f64::INFINITY,
        x1: f64::NEG_INFINITY,
        y1: f64::NEG_INFINITY,
    };
    for p in &sh.poly {
        let wx = c * p.x - s * p.y + pose.c.x;
        let wy = s * p.x + c * p.y + pose.c.y;
        world.push(P::new(wx, wy));
        b.x0 = b.x0.min(wx);
        b.y0 = b.y0.min(wy);
        b.x1 = b.x1.max(wx);
        b.y1 = b.y1.max(wy);
    }
    b.x0 -= half_gap;
    b.y0 -= half_gap;
    b.x1 += half_gap;
    b.y1 += half_gap;

    let mut rbb = BB {
        x0: f64::INFINITY,
        y0: f64::INFINITY,
        x1: f64::NEG_INFINITY,
        y1: f64::NEG_INFINITY,
    };
    for p in &sh.rawl {
        let wx = c * p.x - s * p.y + pose.c.x;
        let wy = s * p.x + c * p.y + pose.c.y;
        rbb.x0 = rbb.x0.min(wx);
        rbb.y0 = rbb.y0.min(wy);
        rbb.x1 = rbb.x1.max(wx);
        rbb.y1 = rbb.y1.max(wy);
    }

    wpoles.clear();
    wpoles_x.clear();
    wpoles_y.clear();
    wpoles_r.clear();
    for &(p, r) in &sh.poles {
        let wx = c * p.x - s * p.y + pose.c.x;
        let wy = s * p.x + c * p.y + pose.c.y;
        wpoles.push((P::new(wx, wy), r));
        wpoles_x.push(wx as f32);
        wpoles_y.push(wy as f32);
        wpoles_r.push(r as f32);
    }
    fill_edge_bbs(world, half_gap, ex0, ex1, ey0, ey1);
    (b, rbb)
}

#[inline]
fn seg_seg_close(a0: P, a1: P, b0: P, b1: P, gap_sq: f64) -> bool {
    seg_intersect(a0, a1, b0, b1)
        || pt_seg_dist_sq(a0, b0, b1) < gap_sq
        || pt_seg_dist_sq(a1, b0, b1) < gap_sq
        || pt_seg_dist_sq(b0, a0, a1) < gap_sq
        || pt_seg_dist_sq(b1, a0, a1) < gap_sq
}

#[allow(clippy::too_many_arguments)]
#[inline]
fn circle_hits_poly(
    cc: P,
    rc_raw: f64,
    poly: &[P],
    p_poles: &[(P, f64)],
    p_ex0: &[f32],
    p_ex1: &[f32],
    p_ey0: &[f32],
    p_ey1: &[f32],
    half_gap: f64,
    gap: f64,
    gap_sq: f64,
) -> bool {
    let rc_gap = rc_raw + gap;
    let rc_gap_sq = rc_gap * rc_gap;
    let rc_bb = rc_raw + half_gap;
    for &(cp, rp) in p_poles {
        let rr = rc_gap + rp;
        if (cc.x - cp.x).powi(2) + (cc.y - cp.y).powi(2) < rr * rr {
            return true;
        }
    }
    let cx0 = lo32(cc.x - rc_bb);
    let cx1 = hi32(cc.x + rc_bb);
    let cy0 = lo32(cc.y - rc_bb);
    let cy1 = hi32(cc.y + rc_bb);
    let pn = poly.len();
    if pn >= 2 {
        let mut pv = poly[pn - 1];
        for (k, &cv) in poly.iter().enumerate() {
            if p_ex1[k] >= cx0
                && p_ex0[k] <= cx1
                && p_ey1[k] >= cy0
                && p_ey0[k] <= cy1
                && pt_seg_dist_sq(cc, pv, cv) < rc_gap_sq
            {
                return true;
            }
            pv = cv;
        }
    }
    if point_in_poly(cc, poly) {
        return true;
    }
    let _ = gap_sq;
    poly.first()
        .is_some_and(|&v| (v.x - cc.x).powi(2) + (v.y - cc.y).powi(2) < rc_gap_sq)
}

#[allow(clippy::too_many_arguments)]
fn collide_buf(
    sa: &Shape,
    wa: &[P],
    a_ex0: &[f32],
    a_ex1: &[f32],
    a_ey0: &[f32],
    a_ey1: &[f32],
    pa: &[(P, f64)],
    ba: &BB,
    sb: &Shape,
    wb: &[P],
    b_ex0: &[f32],
    b_ex1: &[f32],
    b_ey0: &[f32],
    b_ey1: &[f32],
    pb: &[(P, f64)],
    bbb: &BB,
    half_gap: f64,
    gap: f64,
    gap_sq: f64,
    eb: &mut Vec<(P, P, f32, f32, f32, f32)>,
) -> bool {
    if sa.is_circle && sb.is_circle {
        let ca = pa[0].0;
        let cb = pb[0].0;
        let rr = pa[0].1 + pb[0].1 + gap;
        return (ca.x - cb.x).powi(2) + (ca.y - cb.y).powi(2) < rr * rr;
    }

    if sa.is_circle || sb.is_circle {
        let (cc, rc_raw, poly, p_poles, p_ex0, p_ex1, p_ey0, p_ey1) = if sa.is_circle {
            (pa[0].0, pa[0].1, wb, pb, b_ex0, b_ex1, b_ey0, b_ey1)
        } else {
            (pb[0].0, pb[0].1, wa, pa, a_ex0, a_ex1, a_ey0, a_ey1)
        };
        return circle_hits_poly(
            cc, rc_raw, poly, p_poles, p_ex0, p_ex1, p_ey0, p_ey1, half_gap, gap, gap_sq,
        );
    }

    // Fail-fast on poles (surrogate covers >= 50% area)
    for &(ca, ra) in &pa[..sa.ff.min(pa.len())] {
        for &(cb, rb) in &pb[..sb.ff.min(pb.len())] {
            let rr = ra + rb + gap;
            if (ca.x - cb.x).powi(2) + (ca.y - cb.y).powi(2) < rr * rr {
                return true;
            }
        }
    }

    let ix0 = lo32(ba.x0.max(bbb.x0));
    let ix1 = hi32(ba.x1.min(bbb.x1));
    let iy0 = lo32(ba.y0.max(bbb.y0));
    let iy1 = hi32(ba.y1.min(bbb.y1));

    let nb = wb.len();
    eb.clear();
    if nb >= 2 {
        let mut pv = wb[nb - 1];
        for (k, &cv) in wb.iter().enumerate() {
            let ex0 = b_ex0[k];
            let ex1 = b_ex1[k];
            let ey0 = b_ey0[k];
            let ey1 = b_ey1[k];
            if ex1 >= ix0 && ex0 <= ix1 && ey1 >= iy0 && ey0 <= iy1 {
                eb.push((pv, cv, ex0, ex1, ey0, ey1));
            }
            pv = cv;
        }
    }

    if !eb.is_empty() && wa.len() >= 2 {
        let mut pv = wa[wa.len() - 1];
        for (k, &cv) in wa.iter().enumerate() {
            let x0 = a_ex0[k];
            let x1 = a_ex1[k];
            let y0 = a_ey0[k];
            let y1 = a_ey1[k];
            if x1 >= ix0 && x0 <= ix1 && y1 >= iy0 && y0 <= iy1 {
                for &(q0, q1, bx0, bx1, by0, by1) in eb.iter() {
                    if x1 < bx0 || bx1 < x0 || y1 < by0 || by1 < y0 {
                        continue;
                    }
                    if seg_seg_close(pv, cv, q0, q1, gap_sq) {
                        return true;
                    }
                }
            }
            pv = cv;
        }
    }

    let pt_a = pa.first().map(|x| x.0).unwrap_or_else(|| wa[0]);
    let pt_b = pb.first().map(|x| x.0).unwrap_or_else(|| wb[0]);
    point_in_poly(pt_a, wb) || point_in_poly(pt_b, wa)
}

/// Zero-copy narrow-phase comparing origin-centered rotated candidate `a` shifted by `c_a`
/// against world-space placed item/obstacle `b`.
#[allow(clippy::too_many_arguments)]
fn collide_rot(
    sa: &Shape,
    rot_a: Option<&RotShape>,
    c_a: P,
    ba: &BB,
    sb: &Shape,
    wb: &[P],
    b_ex0: &[f32],
    b_ex1: &[f32],
    b_ey0: &[f32],
    b_ey1: &[f32],
    pb: &[(P, f64)],
    bbb: &BB,
    half_gap: f64,
    gap: f64,
    gap_sq: f64,
    eb: &mut Vec<(P, P, f32, f32, f32, f32)>,
) -> bool {
    if sa.is_circle && sb.is_circle {
        let cb = pb[0].0;
        let rr = sa.r_raw + pb[0].1 + gap;
        return (c_a.x - cb.x).powi(2) + (c_a.y - cb.y).powi(2) < rr * rr;
    }

    if sa.is_circle {
        return circle_hits_poly(
            c_a, sa.r_raw, wb, pb, b_ex0, b_ex1, b_ey0, b_ey1, half_gap, gap, gap_sq,
        );
    }

    let ra = rot_a.expect("non-circle shape requires RotShape");
    if sb.is_circle {
        let cc_rel = P::new(pb[0].0.x - c_a.x, pb[0].0.y - c_a.y);
        return circle_hits_poly(
            cc_rel, pb[0].1, &ra.poly, &ra.poles, &ra.ex0, &ra.ex1, &ra.ey0, &ra.ey1, half_gap,
            gap, gap_sq,
        );
    }

    // Fail-fast on poles (surrogate covers >= 50% area)
    for &(pa_rel, r_a) in &ra.poles[..sa.ff.min(ra.poles.len())] {
        let cax = pa_rel.x + c_a.x;
        let cay = pa_rel.y + c_a.y;
        for &(cb, r_b) in &pb[..sb.ff.min(pb.len())] {
            let rr = r_a + r_b + gap;
            if (cax - cb.x).powi(2) + (cay - cb.y).powi(2) < rr * rr {
                return true;
            }
        }
    }

    let ix0 = lo32(ba.x0.max(bbb.x0));
    let ix1 = hi32(ba.x1.min(bbb.x1));
    let iy0 = lo32(ba.y0.max(bbb.y0));
    let iy1 = hi32(ba.y1.min(bbb.y1));

    let nb = wb.len();
    eb.clear();
    if nb >= 2 {
        let mut pv = wb[nb - 1];
        for (k, &cv) in wb.iter().enumerate() {
            let ex0 = b_ex0[k];
            let ex1 = b_ex1[k];
            let ey0 = b_ey0[k];
            let ey1 = b_ey1[k];
            if ex1 >= ix0 && ex0 <= ix1 && ey1 >= iy0 && ey0 <= iy1 {
                eb.push((pv, cv, ex0, ex1, ey0, ey1));
            }
            pv = cv;
        }
    }

    if !eb.is_empty() && ra.poly.len() >= 2 {
        let cx32 = c_a.x as f32;
        let cy32 = c_a.y as f32;
        let rix0 = ix0 - cx32 - 1e-3;
        let rix1 = ix1 - cx32 + 1e-3;
        let riy0 = iy0 - cy32 - 1e-3;
        let riy1 = iy1 - cy32 + 1e-3;
        let mut pv = ra.poly[ra.poly.len() - 1];
        for (k, &cv) in ra.poly.iter().enumerate() {
            let rex0 = ra.ex0[k];
            let rex1 = ra.ex1[k];
            let rey0 = ra.ey0[k];
            let rey1 = ra.ey1[k];
            if rex1 >= rix0 && rex0 <= rix1 && rey1 >= riy0 && rey0 <= riy1 {
                let ax0 = rex0 + cx32 - 1e-3;
                let ax1 = rex1 + cx32 + 1e-3;
                let ay0 = rey0 + cy32 - 1e-3;
                let ay1 = rey1 + cy32 + 1e-3;
                let p0 = P::new(pv.x + c_a.x, pv.y + c_a.y);
                let p1 = P::new(cv.x + c_a.x, cv.y + c_a.y);
                for &(q0, q1, bx0, bx1, by0, by1) in eb.iter() {
                    if ax1 < bx0 || bx1 < ax0 || ay1 < by0 || by1 < ay0 {
                        continue;
                    }
                    if seg_seg_close(p0, p1, q0, q1, gap_sq) {
                        return true;
                    }
                }
            }
            pv = cv;
        }
    }

    let pt_a = ra
        .poles
        .first()
        .map(|x| P::new(x.0.x + c_a.x, x.0.y + c_a.y))
        .unwrap_or_else(|| P::new(ra.poly[0].x + c_a.x, ra.poly[0].y + c_a.y));
    let pt_b = pb.first().map(|x| x.0).unwrap_or_else(|| wb[0]);
    let pt_b_rel = P::new(pt_b.x - c_a.x, pt_b.y - c_a.y);
    point_in_poly(pt_a, wb) || point_in_poly(pt_b_rel, &ra.poly)
}

#[allow(clippy::too_many_arguments)]
#[inline]
fn quantify_soa_bounded_f32(
    sa: &Shape,
    apx: &[f32],
    apy: &[f32],
    apr: &[f32],
    acx: f32,
    acy: f32,
    ba: &BB,
    sb: &Shape,
    bpx: &[f32],
    bpy: &[f32],
    bpr: &[f32],
    bbb: &BB,
    gap: f64,
    rem_unweighted: f64,
) -> Option<f64> {
    if rem_unweighted <= 0.0 {
        return None;
    }
    let eps_f64 = R_EPS * sa.diam.max(sb.diam);
    let eps = eps_f64 as f32;
    let eps_sq = eps * eps;
    let two_eps = 2.0 * eps;
    let gap32 = gap as f32;
    let lam_prod = (sa.lam * sb.lam).sqrt();

    let max_alpha = if rem_unweighted.is_finite() {
        let tr = rem_unweighted / lam_prod;
        let ma = (tr * tr - eps_f64 * eps_f64) / std::f64::consts::PI;
        if ma < -1e-6 {
            return None;
        }
        (ma.max(0.0) as f32) * 1.0005 + 1e-3
    } else {
        f32::INFINITY
    };

    let na = apx.len().min(apy.len()).min(apr.len());
    let nb = bpx.len().min(bpy.len()).min(bpr.len());
    let apx = &apx[..na];
    let apy = &apy[..na];
    let apr = &apr[..na];
    let bpx = &bpx[..nb];
    let bpy = &bpy[..nb];
    let bpr = &bpr[..nb];

    let mut alpha = 0.0_f32;
    let mut max_pd = f32::NEG_INFINITY;
    let bx_chunks = bpx.chunks_exact(8);
    let by_chunks = bpy.chunks_exact(8);
    let br_chunks = bpr.chunks_exact(8);
    let bx_rem = bx_chunks.remainder();
    let by_rem = by_chunks.remainder();
    let br_rem = br_chunks.remainder();

    for m in 0..na {
        let ax = apx[m] + acx;
        let ay = apy[m] + acy;
        let ra = apr[m];
        let ar_gap = ra + gap32;
        let mut acc = [0.0_f32; 8];
        let mut mpd = [f32::NEG_INFINITY; 8];

        for ((bx, by), br) in bx_chunks.clone().zip(by_chunks.clone()).zip(br_chunks.clone()) {
            for k in 0..8 {
                let dx = ax - bx[k];
                let dy = ay - by[k];
                let d = (dx * dx + dy * dy).sqrt();
                let rb = br[k];
                let pd = ar_gap + rb - d;
                mpd[k] = if pd > mpd[k] { pd } else { mpd[k] };
                let pdd = if pd >= eps {
                    pd
                } else {
                    eps_sq / (two_eps - pd)
                };
                let r_min = if ra < rb { ra } else { rb };
                acc[k] += pdd * r_min;
            }
        }

        let mut row_alpha = (acc[0] + acc[1]) + (acc[2] + acc[3]) + (acc[4] + acc[5]) + (acc[6] + acc[7]);
        let mut row_max_pd = mpd[0];
        for &v in &mpd[1..] {
            if v > row_max_pd {
                row_max_pd = v;
            }
        }

        for n in 0..bx_rem.len() {
            let dx = ax - bx_rem[n];
            let dy = ay - by_rem[n];
            let d = (dx * dx + dy * dy).sqrt();
            let rb = br_rem[n];
            let pd = ar_gap + rb - d;
            if pd > row_max_pd {
                row_max_pd = pd;
            }
            let pdd = if pd >= eps {
                pd
            } else {
                eps_sq / (two_eps - pd)
            };
            let r_min = if ra < rb { ra } else { rb };
            row_alpha += pdd * r_min;
        }

        alpha += row_alpha;
        if row_max_pd > max_pd {
            max_pd = row_max_pd;
        }
        if alpha > max_alpha {
            return None;
        }
    }

    let mut alpha_f64 = alpha as f64;
    if max_pd < eps {
        let ov_x = (ba.x1.min(bbb.x1) - ba.x0.max(bbb.x0)).max(0.0);
        let ov_y = (ba.y1.min(bbb.y1) - ba.y0.max(bbb.y0)).max(0.0);
        alpha_f64 += 0.08 * ov_x.min(ov_y) * sa.short.min(sb.short);
    }
    Some((std::f64::consts::PI * alpha_f64 + eps_f64 * eps_f64).sqrt() * lam_prod)
}

#[inline]
fn quantify_container(sh: &Shape, rbb: &BB, sheet: &BB) -> f64 {
    let ox0 = (sheet.x0 - rbb.x0).max(0.0);
    let ox1 = (rbb.x1 - sheet.x1).max(0.0);
    let oy0 = (sheet.y0 - rbb.y0).max(0.0);
    let oy1 = (rbb.y1 - sheet.y1).max(0.0);
    if ox0 + ox1 + oy0 + oy1 <= 1e-6 {
        return 0.0;
    }
    let w = rbb.w();
    let h = rbb.h();
    let inside_w = (w - ox0 - ox1).max(0.0);
    let inside_h = (h - oy0 - oy1).max(0.0);
    let out = w * h - inside_w * inside_h + 0.0001 * w * h;
    2.0 * out.sqrt() * sh.lam
}

/// Flat `f32` X-sorted hazard index (jagua-rs 2.0 pattern) with 32-item block `max_x1` skipping.
struct HazardIndex {
    sorted: Vec<u32>,
    hx0: Vec<f32>,
    hx1: Vec<f32>,
    hy0: Vec<f32>,
    hy1: Vec<f32>,
    h_id: Vec<u32>,
    blk_max_x1: Vec<f32>,
}

impl HazardIndex {
    fn build(items: &[Item]) -> Self {
        let n = items.len();
        let mut sorted: Vec<u32> = (0..n as u32).collect();
        sorted.sort_by(|&a, &b| items[a as usize].bb.x0.total_cmp(&items[b as usize].bb.x0));
        let mut hi = Self {
            sorted,
            hx0: Vec::with_capacity(n),
            hx1: Vec::with_capacity(n),
            hy0: Vec::with_capacity(n),
            hy1: Vec::with_capacity(n),
            h_id: Vec::with_capacity(n),
            blk_max_x1: Vec::with_capacity(n / BLOCK_SZ + 1),
        };
        hi.rebuild_flat(items);
        hi
    }

    fn rebuild_all(&mut self, items: &[Item]) {
        self.sorted
            .sort_by(|&a, &b| items[a as usize].bb.x0.total_cmp(&items[b as usize].bb.x0));
        self.rebuild_flat(items);
    }

    fn update_one(&mut self, id: usize, items: &[Item]) {
        let target = id as u32;
        if let Some(mut pos) = self.sorted.iter().position(|&x| x == target) {
            let x0 = items[id].bb.x0;
            while pos > 0 && items[self.sorted[pos - 1] as usize].bb.x0 > x0 {
                self.sorted.swap(pos, pos - 1);
                pos -= 1;
            }
            while pos + 1 < self.sorted.len() && items[self.sorted[pos + 1] as usize].bb.x0 < x0 {
                self.sorted.swap(pos, pos + 1);
                pos += 1;
            }
        }
        self.rebuild_flat(items);
    }

    fn rebuild_flat(&mut self, items: &[Item]) {
        self.hx0.clear();
        self.hx1.clear();
        self.hy0.clear();
        self.hy1.clear();
        self.h_id.clear();
        self.blk_max_x1.clear();

        let mut bmax = f32::NEG_INFINITY;
        for (idx, &id_u) in self.sorted.iter().enumerate() {
            let b = &items[id_u as usize].bb;
            let x0 = lo32(b.x0);
            let x1 = hi32(b.x1);
            let y0 = lo32(b.y0);
            let y1 = hi32(b.y1);
            self.hx0.push(x0);
            self.hx1.push(x1);
            self.hy0.push(y0);
            self.hy1.push(y1);
            self.h_id.push(id_u);
            if x1 > bmax {
                bmax = x1;
            }
            if (idx + 1) % BLOCK_SZ == 0 {
                self.blk_max_x1.push(bmax);
                bmax = f32::NEG_INFINITY;
            }
        }
        if self.sorted.len() % BLOCK_SZ != 0 {
            self.blk_max_x1.push(bmax);
        }
    }

    #[inline]
    fn collect_candidates(&self, bb: &BB, skip: usize, out: &mut Vec<usize>) {
        out.clear();
        let n = self.h_id.len();
        let qx0 = lo32(bb.x0);
        let qx1 = hi32(bb.x1);
        let qy0 = lo32(bb.y0);
        let qy1 = hi32(bb.y1);

        for (bi, &blk_x1) in self.blk_max_x1.iter().enumerate() {
            let start = bi * BLOCK_SZ;
            if self.hx0[start] > qx1 {
                break;
            }
            if blk_x1 < qx0 {
                continue;
            }
            let end = (start + BLOCK_SZ).min(n);
            for k in start..end {
                let x0 = self.hx0[k];
                if x0 > qx1 {
                    return;
                }
                if self.hx1[k] >= qx0 && self.hy0[k] <= qy1 && self.hy1[k] >= qy0 {
                    let id = self.h_id[k] as usize;
                    if id != skip {
                        out.push(id);
                    }
                }
            }
        }
    }
}

#[derive(Clone, Copy)]
struct Sample {
    pose: Pose,
    loss: f64,
}

#[inline]
fn sparse_get(list: &[(u32, f32)], j: u32, default: f32) -> f32 {
    for &(k, v) in list {
        if k == j {
            return v;
        }
    }
    default
}

#[inline]
fn sparse_has(list: &[(u32, f32)], j: u32) -> bool {
    list.iter().any(|&(k, _)| k == j)
}

#[inline]
fn sparse_set(list: &mut Vec<(u32, f32)>, j: u32, val: f32) {
    for e in list.iter_mut() {
        if e.0 == j {
            e.1 = val;
            return;
        }
    }
    list.push((j, val));
}

pub struct Obstacle {
    pub sh: Shape,
    pub bb: BB,
    pub ex0: Vec<f32>,
    pub ex1: Vec<f32>,
    pub ey0: Vec<f32>,
    pub ey1: Vec<f32>,
    pub px: Vec<f32>,
    pub py: Vec<f32>,
    pub pr: Vec<f32>,
}

#[derive(Clone, Default)]
struct DynRotSlot {
    t: usize,
    ang_bits: u64,
    rot: RotShape,
}

#[derive(Clone, Copy)]
enum RotSlot {
    Static(usize),
    Dyn(usize),
}

pub struct Layout<'a> {
    pub shapes: &'a [Shape],
    pub obstacles: Vec<Obstacle>,
    pub items: Vec<Item>,
    pub sheet: BB,
    half_gap: f64,
    gap: f64,
    gap_sq: f64,
    hazard: HazardIndex,
    n: usize,
    adj_loss: Vec<Vec<(u32, f32)>>,
    adj_weight: Vec<Vec<(u32, f32)>>,
    item_pair_loss: Vec<f64>,
    closs: Vec<f32>,
    cweight: Vec<f32>,
    parked: Vec<bool>,
    pub evals: u64,
    dyn_rot: Vec<DynRotSlot>,
    dyn_rot_next: usize,
    cbuf: Vec<usize>,
    eb: Vec<(P, P, f32, f32, f32, f32)>,
}

impl<'a> Layout<'a> {
    pub fn new(
        shapes: &'a [Shape],
        sheet_cfg: &Sheet,
        items_in: Vec<(usize, usize, Pose)>,
        half_gap: f64,
    ) -> Self {
        let gap = 2.0 * half_gap;
        let gap_sq = gap * gap;
        let sheet = BB {
            x0: 0.0,
            y0: 0.0,
            x1: sheet_cfg.l,
            y1: sheet_cfg.w,
        };
        let obstacles = sheet_cfg
            .obstacles
            .iter()
            .filter(|o| o.len() >= 3)
            .map(|o| {
                let sh = Shape::from_obstacle(o, half_gap);
                let mut bb = BB::of(&sh.poly);
                bb.x0 -= half_gap;
                bb.y0 -= half_gap;
                bb.x1 += half_gap;
                bb.y1 += half_gap;
                let mut ex0 = Vec::new();
                let mut ex1 = Vec::new();
                let mut ey0 = Vec::new();
                let mut ey1 = Vec::new();
                fill_edge_bbs(&sh.poly, half_gap, &mut ex0, &mut ex1, &mut ey0, &mut ey1);
                let px: Vec<f32> = sh.poles.iter().map(|&(p, _)| p.x as f32).collect();
                let py: Vec<f32> = sh.poles.iter().map(|&(p, _)| p.y as f32).collect();
                let pr: Vec<f32> = sh.poles.iter().map(|&(_, r)| r as f32).collect();
                Obstacle {
                    sh,
                    bb,
                    ex0,
                    ex1,
                    ey0,
                    ey1,
                    px,
                    py,
                    pr,
                }
            })
            .collect();

        let n = items_in.len();
        let mut items = Vec::with_capacity(n);
        for &(t, set, pose) in &items_in {
            let mut w = Vec::new();
            let mut wp = Vec::new();
            let mut wpx = Vec::new();
            let mut wpy = Vec::new();
            let mut wpr = Vec::new();
            let mut ex0 = Vec::new();
            let mut ex1 = Vec::new();
            let mut ey0 = Vec::new();
            let mut ey1 = Vec::new();
            let (bb, rbb) = place(
                &shapes[t],
                pose,
                half_gap,
                &mut w,
                &mut wp,
                &mut wpx,
                &mut wpy,
                &mut wpr,
                &mut ex0,
                &mut ex1,
                &mut ey0,
                &mut ey1,
            );
            items.push(Item {
                t,
                set,
                pose,
                world: w,
                ex0,
                ex1,
                ey0,
                ey1,
                wpoles: wp,
                wpoles_x: wpx,
                wpoles_y: wpy,
                wpoles_r: wpr,
                bb,
                rbb,
            });
        }
        let hazard = HazardIndex::build(&items);
        let dyn_rot = (0..DYN_ROT_SLOTS)
            .map(|_| DynRotSlot {
                t: usize::MAX,
                ang_bits: 0,
                rot: RotShape::default(),
            })
            .collect();
        let mut lay = Self {
            shapes,
            obstacles,
            items,
            sheet,
            half_gap,
            gap,
            gap_sq,
            hazard,
            n,
            adj_loss: vec![Vec::new(); n],
            adj_weight: vec![Vec::new(); n],
            item_pair_loss: vec![0.0; n],
            closs: vec![0.0; n],
            cweight: vec![1.0; n],
            parked: vec![false; n],
            evals: 0,
            dyn_rot,
            dyn_rot_next: 0,
            cbuf: Vec::with_capacity(32),
            eb: Vec::with_capacity(64),
        };
        for i in 0..n {
            lay.recompute_item(i);
        }
        lay
    }

    #[inline]
    fn ensure_rot(&mut self, t: usize, ang: f64) -> RotSlot {
        let bits = angle_bits(ang);
        if let Some(k) = self.shapes[t]
            .allowed_angle_bits
            .iter()
            .position(|&b| b == bits)
        {
            return RotSlot::Static(k);
        }
        if let Some(idx) = self
            .dyn_rot
            .iter()
            .position(|s| s.t == t && s.ang_bits == bits)
        {
            return RotSlot::Dyn(idx);
        }
        let slot = self.dyn_rot_next;
        self.dyn_rot_next = (slot + 1) % DYN_ROT_SLOTS;
        self.dyn_rot[slot].t = t;
        self.dyn_rot[slot].ang_bits = bits;
        fill_rot_shape(
            &self.shapes[t],
            ang,
            self.half_gap,
            &mut self.dyn_rot[slot].rot,
        );
        RotSlot::Dyn(slot)
    }

    #[allow(clippy::too_many_arguments)]
    fn obstacle_loss_item(
        obstacles: &[Obstacle],
        it: &Item,
        sh: &Shape,
        half_gap: f64,
        gap: f64,
        gap_sq: f64,
        eb: &mut Vec<(P, P, f32, f32, f32, f32)>,
    ) -> f64 {
        if obstacles.is_empty() {
            return 0.0;
        }
        let mut sum = 0.0;
        for obs in obstacles {
            if it.bb.overlaps(&obs.bb)
                && collide_buf(
                    sh,
                    &it.world,
                    &it.ex0,
                    &it.ex1,
                    &it.ey0,
                    &it.ey1,
                    &it.wpoles,
                    &it.bb,
                    &obs.sh,
                    &obs.sh.poly,
                    &obs.ex0,
                    &obs.ex1,
                    &obs.ey0,
                    &obs.ey1,
                    &obs.sh.poles,
                    &obs.bb,
                    half_gap,
                    gap,
                    gap_sq,
                    eb,
                )
            {
                let q = quantify_soa_bounded_f32(
                    sh,
                    &it.wpoles_x,
                    &it.wpoles_y,
                    &it.wpoles_r,
                    0.0,
                    0.0,
                    &it.bb,
                    &obs.sh,
                    &obs.px,
                    &obs.py,
                    &obs.pr,
                    &obs.bb,
                    gap,
                    f64::INFINITY,
                )
                .unwrap_or(0.0);
                sum += 2.0 * q;
            }
        }
        sum
    }

    #[allow(clippy::too_many_arguments)]
    fn obstacle_loss_rot(
        obstacles: &[Obstacle],
        sh: &Shape,
        rot_a: Option<&RotShape>,
        c_a: P,
        apx: &[f32],
        apy: &[f32],
        apr: &[f32],
        ba: &BB,
        half_gap: f64,
        gap: f64,
        gap_sq: f64,
        eb: &mut Vec<(P, P, f32, f32, f32, f32)>,
        rem_unweighted: f64,
    ) -> Option<f64> {
        if obstacles.is_empty() {
            return Some(0.0);
        }
        let mut sum = 0.0;
        for obs in obstacles {
            if ba.overlaps(&obs.bb)
                && collide_rot(
                    sh,
                    rot_a,
                    c_a,
                    ba,
                    &obs.sh,
                    &obs.sh.poly,
                    &obs.ex0,
                    &obs.ex1,
                    &obs.ey0,
                    &obs.ey1,
                    &obs.sh.poles,
                    &obs.bb,
                    half_gap,
                    gap,
                    gap_sq,
                    eb,
                )
            {
                let rem_pair = if rem_unweighted.is_finite() {
                    0.5 * (rem_unweighted - sum)
                } else {
                    f64::INFINITY
                };
                let q = quantify_soa_bounded_f32(
                    sh,
                    apx,
                    apy,
                    apr,
                    c_a.x as f32,
                    c_a.y as f32,
                    ba,
                    &obs.sh,
                    &obs.px,
                    &obs.py,
                    &obs.pr,
                    &obs.bb,
                    gap,
                    rem_pair,
                )?;
                sum += 2.0 * q;
                if sum > rem_unweighted {
                    return None;
                }
            }
        }
        Some(sum)
    }

    fn recompute_item(&mut self, i: usize) {
        let iu = i as u32;
        let old = std::mem::take(&mut self.adj_loss[i]);
        for (ju, val) in old {
            let j = ju as usize;
            let list = &mut self.adj_loss[j];
            if let Some(pos) = list.iter().position(|&(x, _)| x == iu) {
                list.swap_remove(pos);
            }
            self.item_pair_loss[j] = (self.item_pair_loss[j] - val as f64).max(0.0);
        }
        self.item_pair_loss[i] = 0.0;
        if self.parked[i] {
            self.closs[i] = 0.0;
            return;
        }

        let sh_i = &self.shapes[self.items[i].t];
        let mut cl = quantify_container(sh_i, &self.items[i].rbb, &self.sheet);
        if !self.obstacles.is_empty() {
            let it = &self.items[i];
            cl += Self::obstacle_loss_item(
                &self.obstacles,
                it,
                sh_i,
                self.half_gap,
                self.gap,
                self.gap_sq,
                &mut self.eb,
            );
        }
        self.closs[i] = cl as f32;

        let bb_i = self.items[i].bb;
        self.hazard.collect_candidates(&bb_i, i, &mut self.cbuf);

        let a = &self.items[i];
        let sa = &self.shapes[a.t];
        for k in 0..self.cbuf.len() {
            let j = self.cbuf[k];
            let b = &self.items[j];
            if !a.bb.overlaps(&b.bb) || self.parked[j] {
                continue;
            }
            let sb = &self.shapes[b.t];
            if collide_buf(
                sa,
                &a.world,
                &a.ex0,
                &a.ex1,
                &a.ey0,
                &a.ey1,
                &a.wpoles,
                &a.bb,
                sb,
                &b.world,
                &b.ex0,
                &b.ex1,
                &b.ey0,
                &b.ey1,
                &b.wpoles,
                &b.bb,
                self.half_gap,
                self.gap,
                self.gap_sq,
                &mut self.eb,
            ) {
                let q = quantify_soa_bounded_f32(
                    sa,
                    &a.wpoles_x,
                    &a.wpoles_y,
                    &a.wpoles_r,
                    0.0,
                    0.0,
                    &a.bb,
                    sb,
                    &b.wpoles_x,
                    &b.wpoles_y,
                    &b.wpoles_r,
                    &b.bb,
                    self.gap,
                    f64::INFINITY,
                )
                .unwrap_or(0.0);
                let qf = q as f32;
                let ju = j as u32;
                self.adj_loss[i].push((ju, qf));
                self.adj_loss[j].push((iu, qf));
                self.item_pair_loss[i] += qf as f64;
                self.item_pair_loss[j] += qf as f64;
            }
        }
    }

    #[inline]
    pub fn item_loss(&self, i: usize) -> f64 {
        self.closs[i] as f64 + self.item_pair_loss[i]
    }

    pub fn total_loss(&self) -> f64 {
        let mut s: f64 = self.closs.iter().map(|&v| v as f64).sum();
        for (i, list) in self.adj_loss.iter().enumerate() {
            let iu = i as u32;
            for &(ju, v) in list {
                if iu < ju {
                    s += v as f64;
                }
            }
        }
        s
    }

    /// Evaluate candidate `pose` for item `i`; returns weighted loss or `None` once exceeding `bound`.
    pub fn eval(&mut self, i: usize, pose: Pose, bound: f64) -> Option<f64> {
        self.evals += 1;
        let t = self.items[i].t;
        let slot_opt = (!self.shapes[t].is_circle).then(|| self.ensure_rot(t, pose.ang));
        let sh = &self.shapes[t];
        let rot_ref = slot_opt.map(|slot| match slot {
            RotSlot::Static(k) => &sh.rot_shapes[k],
            RotSlot::Dyn(s) => &self.dyn_rot[s].rot,
        });
        let (bb, rbb) = match rot_ref {
            Some(rot) => (shift_bb(rot.poly_bb, pose.c), shift_bb(rot.raw_bb, pose.c)),
            None => {
                let r = sh.r_raw;
                let r_bb = r + self.half_gap;
                (
                    BB {
                        x0: pose.c.x - r_bb,
                        y0: pose.c.y - r_bb,
                        x1: pose.c.x + r_bb,
                        y1: pose.c.y + r_bb,
                    },
                    BB {
                        x0: pose.c.x - r,
                        y0: pose.c.y - r,
                        x1: pose.c.x + r,
                        y1: pose.c.y + r,
                    },
                )
            }
        };

        let cw = self.cweight[i] as f64;
        let mut l = quantify_container(sh, &rbb, &self.sheet) * cw;
        if l > bound {
            return None;
        }

        let circ_zero = [0.0_f32];
        let circ_r = [sh.r_raw as f32];
        let (apx, apy, apr): (&[f32], &[f32], &[f32]) = match rot_ref {
            Some(rot) => (&rot.poles_x, &rot.poles_y, &rot.poles_r),
            None => (&circ_zero[..], &circ_zero[..], &circ_r[..]),
        };

        if !self.obstacles.is_empty() {
            let rem_obs = if bound.is_finite() {
                (bound - l) / cw
            } else {
                f64::INFINITY
            };
            let obs_l = Self::obstacle_loss_rot(
                &self.obstacles,
                sh,
                rot_ref,
                pose.c,
                apx,
                apy,
                apr,
                &bb,
                self.half_gap,
                self.gap,
                self.gap_sq,
                &mut self.eb,
                rem_obs,
            )?;
            l += obs_l * cw;
            if l > bound {
                return None;
            }
        }

        self.hazard.collect_candidates(&bb, i, &mut self.cbuf);
        if self.cbuf.is_empty() {
            return Some(l);
        }
        let aw = &self.adj_weight[i];
        let cx32 = pose.c.x as f32;
        let cy32 = pose.c.y as f32;
        for k in 0..self.cbuf.len() {
            let j = self.cbuf[k];
            let b = &self.items[j];
            if !bb.overlaps(&b.bb) || self.parked[j] {
                continue;
            }
            let sb = &self.shapes[b.t];
            if collide_rot(
                sh,
                rot_ref,
                pose.c,
                &bb,
                sb,
                &b.world,
                &b.ex0,
                &b.ex1,
                &b.ey0,
                &b.ey1,
                &b.wpoles,
                &b.bb,
                self.half_gap,
                self.gap,
                self.gap_sq,
                &mut self.eb,
            ) {
                if bound <= 0.0 {
                    return None;
                }
                let w_ij = sparse_get(aw, j as u32, 1.0) as f64;
                let rem_unw = if bound.is_finite() {
                    (bound - l) / w_ij
                } else {
                    f64::INFINITY
                };
                let q = quantify_soa_bounded_f32(
                    sh,
                    apx,
                    apy,
                    apr,
                    cx32,
                    cy32,
                    &bb,
                    sb,
                    &b.wpoles_x,
                    &b.wpoles_y,
                    &b.wpoles_r,
                    &b.bb,
                    self.gap,
                    rem_unw,
                )?;
                l += q * w_ij;
                if l > bound {
                    return None;
                }
            }
        }
        Some(l)
    }

    fn park_item(&mut self, i: usize) {
        self.parked[i] = true;
        self.recompute_item(i);
    }

    pub fn move_item(&mut self, i: usize, pose: Pose) {
        self.parked[i] = false;
        let t = self.items[i].t;
        let it = &mut self.items[i];
        it.pose = pose;
        let (bb, rbb) = place(
            &self.shapes[t],
            pose,
            self.half_gap,
            &mut it.world,
            &mut it.wpoles,
            &mut it.wpoles_x,
            &mut it.wpoles_y,
            &mut it.wpoles_r,
            &mut it.ex0,
            &mut it.ex1,
            &mut it.ey0,
            &mut it.ey1,
        );
        it.bb = bb;
        it.rbb = rbb;
        self.hazard.update_one(i, &self.items);
        self.recompute_item(i);
    }

    pub fn rand_pose_global(&self, t: usize, rng: &mut ChaCha8Rng) -> Pose {
        let sh = &self.shapes[t];
        let k = rng.gen_range(0..sh.allowed_angles.len());
        let rb = sh.rot_bb[k];
        let s = &self.sheet;
        let lo_x = s.x0 - rb.x0;
        let hi_x = (s.x1 - rb.x1).max(lo_x);
        let lo_y = s.y0 - rb.y0;
        let hi_y = (s.y1 - rb.y1).max(lo_y);
        Pose {
            ang: sh.allowed_angles[k],
            c: P::new(rng.gen_range(lo_x..=hi_x), rng.gen_range(lo_y..=hi_y)),
        }
    }

    pub fn rand_pose_in_band(&self, t: usize, x_lo: f64, x_hi: f64, rng: &mut ChaCha8Rng) -> Pose {
        let sh = &self.shapes[t];
        let k = rng.gen_range(0..sh.allowed_angles.len());
        let rb = sh.rot_bb[k];
        let s = &self.sheet;
        let lo_x = s.x0 - rb.x0;
        let hi_x = (s.x1 - rb.x1).max(lo_x);
        let band_lo_x = (x_lo - rb.x0).max(lo_x).min(hi_x);
        let band_hi_x = (x_hi - rb.x1).min(hi_x).max(band_lo_x);
        let lo_y = s.y0 - rb.y0;
        let hi_y = (s.y1 - rb.y1).max(lo_y);
        Pose {
            ang: sh.allowed_angles[k],
            c: P::new(rng.gen_range(band_lo_x..=band_hi_x), rng.gen_range(lo_y..=hi_y)),
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn descend(
        &mut self,
        i: usize,
        start: Sample,
        step0: f64,
        step_min: f64,
        rot0: f64,
        rot_min: f64,
        max_guard: usize,
        deadline: Instant,
        rng: &mut ChaCha8Rng,
    ) -> Sample {
        let free_rot = self.shapes[self.items[i].t].is_free_angle;
        let mut cur = start;
        let mut st = step0;
        let mut rs = if free_rot { rot0 } else { 0.0 };
        let rmin = if free_rot { rot_min } else { 1.0 };
        let n_axes = if free_rot { 5usize } else { 4usize };
        let mut start_axis = rng.gen_range(0..n_axes);
        let mut guard = 0usize;
        while (st > step_min || (free_rot && rs > rmin)) && guard < max_guard {
            if cur.loss <= 0.0 || Instant::now() >= deadline {
                break;
            }
            let mut any_improved = false;
            for offset in 0..n_axes {
                let axis = (start_axis + offset) % n_axes;
                if axis == 4 && rs <= rmin {
                    continue;
                }
                if axis < 4 && st <= step_min {
                    continue;
                }
                guard += 1;
                if cur.loss <= 0.0 || ((guard & 15) == 0 && Instant::now() >= deadline) {
                    break;
                }
                let (dx, dy, da) = match axis {
                    0 => (st, 0.0, 0.0),
                    1 => (0.0, st, 0.0),
                    2 => (st * 0.7071, st * 0.7071, 0.0),
                    3 => (st * 0.7071, -st * 0.7071, 0.0),
                    _ => (0.0, 0.0, rs),
                };
                for sgn in [1.0, -1.0] {
                    let p = Pose {
                        ang: (cur.pose.ang + sgn * da).rem_euclid(std::f64::consts::TAU),
                        c: P::new(cur.pose.c.x + sgn * dx, cur.pose.c.y + sgn * dy),
                    };
                    if let Some(l) = self.eval(i, p, cur.loss) {
                        if l < cur.loss {
                            cur = Sample { pose: p, loss: l };
                            if axis == 4 {
                                rs *= 1.1;
                            } else {
                                st *= 1.1;
                            }
                            start_axis = axis;
                            any_improved = true;
                            break;
                        }
                    }
                }
                if any_improved || guard >= max_guard {
                    break;
                }
            }
            if !any_improved {
                st *= 0.5;
                if free_rot {
                    rs *= 0.5;
                }
                start_axis = (start_axis + 1) % n_axes;
            }
        }
        cur
    }

    pub fn search_placement(
        &mut self,
        i: usize,
        n_active: usize,
        deadline: Instant,
        rng: &mut ChaCha8Rng,
    ) -> Pose {
        let t = self.items[i].t;
        let cur_pose = self.items[i].pose;
        let sh = &self.shapes[t];
        let short = sh.short;
        let mut best: Vec<Sample> = Vec::with_capacity(4);
        let push = |best: &mut Vec<Sample>, s: Sample| {
            for b in best.iter_mut() {
                if (b.pose.c.x - s.pose.c.x).abs() < 0.05 * short
                    && (b.pose.c.y - s.pose.c.y).abs() < 0.05 * short
                    && (b.pose.ang - s.pose.ang).abs() < 1f64.to_radians()
                {
                    if s.loss < b.loss {
                        *b = s;
                    }
                    return;
                }
            }
            best.push(s);
            best.sort_by(|a, b| a.loss.total_cmp(&b.loss));
            best.truncate(3);
        };

        if let Some(l) = self.eval(i, cur_pose, f64::INFINITY) {
            push(&mut best, Sample { pose: cur_pose, loss: l });
        }
        let bb = self.items[i].bb;
        let n_ang = self.shapes[t].allowed_angles.len();
        let is_free = self.shapes[t].is_free_angle;
        let (n_local, n_total) = if n_active <= 12 {
            (36usize, 136usize)
        } else if n_active <= 35 {
            (28usize, 96usize)
        } else {
            (22usize, 64usize)
        };
        let hit_wall = self.closs[i] > 0.0;

        for k in 0..n_total {
            if (k & 15) == 15 && Instant::now() >= deadline {
                break;
            }
            let bound = if best.len() < 3 {
                f64::INFINITY
            } else {
                best[2].loss
            };
            let p = if k == 0 && is_free {
                self.clamp_pose_to_sheet(
                    t,
                    Pose {
                        ang: (cur_pose.ang + std::f64::consts::PI).rem_euclid(std::f64::consts::TAU),
                        c: cur_pose.c,
                    },
                )
            } else if k < n_local {
                let ang = if is_free && rng.gen_bool(0.15) {
                    (cur_pose.ang + rng.gen_range(-0.20..0.20)).rem_euclid(std::f64::consts::TAU)
                } else if is_free && rng.gen_bool(0.35) {
                    (cur_pose.ang + std::f64::consts::PI).rem_euclid(std::f64::consts::TAU)
                } else if rng.gen_bool(0.5) {
                    cur_pose.ang
                } else {
                    self.shapes[t].allowed_angles[rng.gen_range(0..n_ang)]
                };
                let raw_x = if hit_wall && k <= 10 {
                    cur_pose.c.x - rng.gen_range(0.0..1.25) * bb.w()
                } else if rng.gen_bool(0.20) {
                    cur_pose.c.x + rng.gen_range(-1.8..0.6) * bb.w()
                } else if cur_pose.c.x > 0.5 * self.sheet.x1 {
                    cur_pose.c.x + rng.gen_range(-0.65..0.35) * bb.w()
                } else {
                    cur_pose.c.x + rng.gen_range(-0.5..0.5) * bb.w()
                };
                let raw_y = cur_pose.c.y + rng.gen_range(-0.5..0.5) * bb.h();
                self.clamp_pose_to_sheet(
                    t,
                    Pose {
                        ang,
                        c: P::new(raw_x, raw_y),
                    },
                )
            } else {
                self.rand_pose_global(t, rng)
            };
            if let Some(l) = self.eval(i, p, bound) {
                if l <= 0.0 {
                    return p;
                }
                push(&mut best, Sample { pose: p, loss: l });
            }
        }
        if best.is_empty() {
            return cur_pose;
        }
        let mut refined = Vec::with_capacity(best.len());
        for s in best.iter().copied() {
            if Instant::now() >= deadline {
                break;
            }
            refined.push(self.descend(
                i,
                s,
                0.25 * short,
                0.02 * short,
                5f64.to_radians(),
                1f64.to_radians(),
                180,
                deadline,
                rng,
            ));
        }
        if refined.is_empty() {
            return best[0].pose;
        }
        refined.sort_by(|a, b| a.loss.total_cmp(&b.loss));
        if refined[0].loss <= 0.0 || Instant::now() >= deadline {
            return refined[0].pose;
        }
        let fin = self.descend(
            i,
            refined[0],
            0.01 * short,
            0.001 * short,
            0.5f64.to_radians(),
            0.05f64.to_radians(),
            100,
            deadline,
            rng,
        );
        fin.pose
    }

    fn update_weights(&mut self) {
        let mut emax = 0.0_f32;
        for &c in &self.closs {
            emax = emax.max(c);
        }
        for (i, list) in self.adj_loss.iter().enumerate() {
            let iu = i as u32;
            for &(ju, e) in list {
                if iu < ju && e > emax {
                    emax = e;
                }
            }
        }
        if emax <= 0.0 {
            return;
        }

        // Decay stale sparse weights (no longer colliding), then bump active colliding pairs
        for i in 0..self.n {
            let losses = &self.adj_loss[i];
            self.adj_weight[i].retain_mut(|&mut (ju, ref mut w)| {
                if !sparse_has(losses, ju) {
                    *w = (*w * M_D).max(1.0);
                    *w > 1.0001
                } else {
                    true
                }
            });
        }
        for i in 0..self.n {
            let iu = i as u32;
            for k in 0..self.adj_loss[i].len() {
                let (ju, e) = self.adj_loss[i][k];
                if iu >= ju {
                    continue;
                }
                let j = ju as usize;
                let factor = M_L + (M_U - M_L) * (e / emax);
                let cur_w = sparse_get(&self.adj_weight[i], ju, 1.0);
                let nw = (cur_w * factor).min(1e10);
                sparse_set(&mut self.adj_weight[i], ju, nw);
                sparse_set(&mut self.adj_weight[j], iu, nw);
            }
        }
        for i in 0..self.n {
            let e = self.closs[i];
            if e > 0.0 {
                self.cweight[i] = (self.cweight[i] * (M_L + (M_U - M_L) * e / emax)).min(1e10);
            } else if self.cweight[i] > 1.0 {
                self.cweight[i] = (self.cweight[i] * M_D).max(1.0);
            }
        }
    }

    fn move_items(&mut self, deadline: Instant, rng: &mut ChaCha8Rng) {
        let mut ids: Vec<usize> = (0..self.n).filter(|&i| self.item_loss(i) > 0.0).collect();
        let n_active = ids.len();
        for k in (1..ids.len()).rev() {
            let j = rng.gen_range(0..=k);
            ids.swap(k, j);
        }
        for i in ids {
            if Instant::now() >= deadline {
                break;
            }
            if self.item_loss(i) > 0.0 {
                let p = self.search_placement(i, n_active, deadline, rng);
                self.move_item(i, p);
            }
        }
    }

    fn clamp_pose_to_sheet(&mut self, t: usize, mut pose: Pose) -> Pose {
        let rb = if self.shapes[t].is_circle {
            let r = self.shapes[t].r_raw;
            BB {
                x0: pose.c.x - r,
                y0: pose.c.y - r,
                x1: pose.c.x + r,
                y1: pose.c.y + r,
            }
        } else {
            let slot = self.ensure_rot(t, pose.ang);
            let rot = match slot {
                RotSlot::Static(k) => &self.shapes[t].rot_shapes[k],
                RotSlot::Dyn(s) => &self.dyn_rot[s].rot,
            };
            shift_bb(rot.raw_bb, pose.c)
        };
        if rb.x0 < self.sheet.x0 {
            pose.c.x += self.sheet.x0 - rb.x0;
        }
        if rb.x1 > self.sheet.x1 {
            pose.c.x -= rb.x1 - self.sheet.x1;
        }
        if rb.y0 < self.sheet.y0 {
            pose.c.y += self.sheet.y0 - rb.y0;
        }
        if rb.y1 > self.sheet.y1 {
            pose.c.y -= rb.y1 - self.sheet.y1;
        }
        pose
    }

    fn try_swap_pair(&mut self, a: usize, b: usize) {
        let pa = self.items[a].pose;
        let pb = self.items[b].pose;

        let pick_swapped = |lay: &mut Self, idx: usize, dst_c: P, orig_ang: f64| -> Pose {
            let t = lay.items[idx].t;
            let p0 = lay.clamp_pose_to_sheet(t, Pose { ang: orig_ang, c: dst_c });
            if !lay.shapes[t].is_free_angle {
                return p0;
            }
            let p1 = lay.clamp_pose_to_sheet(
                t,
                Pose {
                    ang: (orig_ang + std::f64::consts::PI).rem_euclid(std::f64::consts::TAU),
                    c: dst_c,
                },
            );
            let l0 = lay.eval(idx, p0, f64::INFINITY).unwrap_or(f64::INFINITY);
            let l1 = lay.eval(idx, p1, l0).unwrap_or(f64::INFINITY);
            if l1 < l0 { p1 } else { p0 }
        };

        let na = pick_swapped(self, a, pb.c, pa.ang);
        let nb = pick_swapped(self, b, pa.c, pb.ang);
        self.move_item(a, na);
        self.move_item(b, nb);
    }

    pub fn swap_disrupt(&mut self, rng: &mut ChaCha8Rng) {
        self.swap_disrupt_forced(rng, false);
    }

    pub fn swap_disrupt_forced(&mut self, rng: &mut ChaCha8Rng, force_any: bool) {
        if self.n < 2 {
            return;
        }
        if force_any {
            let cur_l = self.used_x().max(1.0);
            let mut lams: Vec<f64> = (0..self.n).map(|i| self.shapes[self.items[i].t].lam).collect();
            lams.sort_by(f64::total_cmp);
            let median_lam = lams[lams.len() / 2];

            let mut pool_a: Vec<usize> = (0..self.n)
                .filter(|&i| {
                    self.items[i].rbb.x1 >= 0.35 * cur_l
                        && self.shapes[self.items[i].t].lam >= 0.85 * median_lam
                })
                .collect();
            if pool_a.is_empty() {
                pool_a = (0..self.n).collect();
            }

            let mut used = vec![false; self.n];
            let n_swaps = rng.gen_range(2..=4).min(self.n / 2);
            for _ in 0..n_swaps {
                pool_a.retain(|&i| !used[i]);
                if pool_a.is_empty() {
                    break;
                }
                let a = pool_a.swap_remove(rng.gen_range(0..pool_a.len()));
                let ta = self.items[a].t;
                let area_a = self.shapes[ta].lam.powi(2);
                let cax = self.items[a].pose.c.x;

                let mut cands: Vec<usize> = (0..self.n)
                    .filter(|&j| {
                        j != a
                            && !used[j]
                            && self.items[j].t != ta
                            && {
                                let area_j = self.shapes[self.items[j].t].lam.powi(2);
                                area_j >= 0.35 * area_a && area_j <= 2.8 * area_a
                            }
                            && (self.items[j].pose.c.x - cax).abs() <= 2600.0
                    })
                    .collect();
                if cands.is_empty() {
                    cands = (0..self.n)
                        .filter(|&j| {
                            j != a
                                && !used[j]
                                && {
                                    let area_j = self.shapes[self.items[j].t].lam.powi(2);
                                    area_j >= 0.25 * area_a && area_j <= 4.0 * area_a
                                }
                        })
                        .collect();
                }
                if cands.is_empty() {
                    cands = (0..self.n).filter(|&j| j != a && !used[j]).collect();
                }
                if cands.is_empty() {
                    break;
                }
                let b = cands[rng.gen_range(0..cands.len())];
                used[a] = true;
                used[b] = true;
                self.try_swap_pair(a, b);
            }
            return;
        }

        let mut active: Vec<usize> = (0..self.n).filter(|&i| self.item_loss(i) > 0.0).collect();
        if active.is_empty() {
            return;
        }
        let n_swaps = 1 + (active.len() / 8).min(3);
        for _ in 0..n_swaps {
            if active.is_empty() {
                break;
            }
            let a = active.swap_remove(rng.gen_range(0..active.len()));
            let ta = self.items[a].t;
            let area_a = self.shapes[ta].lam.powi(2);
            let mut cands: Vec<usize> = if rng.gen_bool(0.25) {
                Vec::new()
            } else {
                (0..self.n)
                    .filter(|&j| {
                        j != a
                            && self.items[j].t != ta
                            && self.shapes[self.items[j].t].lam.powi(2) >= 0.35 * area_a
                    })
                    .collect()
            };
            if cands.is_empty() {
                cands = (0..self.n)
                    .filter(|&j| {
                        if j == a {
                            return false;
                        }
                        let area_j = self.shapes[self.items[j].t].lam.powi(2);
                        area_j >= 0.25 * area_a && area_j <= 4.0 * area_a
                    })
                    .collect();
            }
            if cands.is_empty() {
                continue;
            }
            let b = cands[rng.gen_range(0..cands.len())];
            if let Some(pos) = active.iter().position(|&x| x == b) {
                active.swap_remove(pos);
            }
            self.try_swap_pair(a, b);
        }
    }

    pub fn ruin_and_recreate_band(
        &mut self,
        x_center: f64,
        band_w: f64,
        k_target: usize,
        deadline: Instant,
        rng: &mut ChaCha8Rng,
    ) {
        self.ruin_and_recreate_band_at(x_center, None, band_w, k_target, deadline, rng);
    }

    /// Pick a congestion hotspot `(cx, cy)` from items with active loss or elevated GLS weight.
    pub fn congestion_center(&self, rng: &mut ChaCha8Rng) -> Option<(f64, f64)> {
        if self.n == 0 {
            return None;
        }
        let mut scored: Vec<(f64, usize)> = (0..self.n)
            .filter_map(|i| {
                let loss = self.item_loss(i);
                let cw = self.cweight[i] as f64;
                let score = if loss > 0.0 {
                    loss * cw
                } else if cw > 1.0001 {
                    cw - 1.0
                } else {
                    0.0
                };
                (score > 0.0).then_some((score, i))
            })
            .collect();
        if scored.is_empty() {
            return None;
        }
        scored.sort_by(|a, b| b.0.total_cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
        let top = scored.len().min(4);
        let idx = scored[rng.gen_range(0..top)].1;
        let c = self.items[idx].pose.c;
        Some((c.x, c.y))
    }

    /// Locate an interior X-coordinate corresponding to a low-density seam/gap between clusters
    /// so localized ruin-and-recreate can bridge clusters and consolidate slack toward the tail.
    pub fn find_seam_x(&self, rng: &mut ChaCha8Rng) -> Option<f64> {
        const BINS: usize = 32;
        if self.n < 6 {
            return None;
        }
        let ux = self.used_x();
        if ux <= 1e-3 {
            return None;
        }
        let bin_w = ux / (BINS as f64);
        let mut density = [0.0_f64; BINS];
        for i in 0..self.n {
            let bb = self.items[i].rbb;
            let h = (bb.y1 - bb.y0).max(1.0);
            let b0 = ((bb.x0 / bin_w).floor() as isize).clamp(0, (BINS - 1) as isize) as usize;
            let b1 = ((bb.x1 / bin_w).floor() as isize).clamp(0, (BINS - 1) as isize) as usize;
            for b in b0..=b1 {
                let x0 = (b as f64) * bin_w;
                let x1 = x0 + bin_w;
                let overlap = (bb.x1.min(x1) - bb.x0.max(x0)).max(0.0);
                density[b] += h * overlap;
            }
        }
        let mut seams: Vec<(f64, usize)> = Vec::new();
        for b in 3..=(BINS - 4) {
            let nbr_avg = 0.5 * (density[b - 1] + density[b + 1]);
            let drop = nbr_avg - density[b];
            if drop > 0.0 {
                seams.push((drop, b));
            }
        }
        if seams.is_empty() {
            return None;
        }
        seams.sort_by(|a, b| b.0.total_cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
        let top = seams.len().min(3);
        let b = seams[rng.gen_range(0..top)].1;
        Some((b as f64 + 0.5) * bin_w)
    }

    pub fn ruin_and_recreate_band_at(
        &mut self,
        x_center: f64,
        y_center: Option<f64>,
        band_w: f64,
        k_target: usize,
        deadline: Instant,
        rng: &mut ChaCha8Rng,
    ) {
        if self.n < 2 || Instant::now() >= deadline {
            return;
        }
        let y_center = y_center
            .unwrap_or_else(|| rng.gen_range(self.sheet.y0..=self.sheet.y1))
            .clamp(self.sheet.y0, self.sheet.y1);
        let half_band = 0.55 * band_w;
        let mut candidates: Vec<(bool, f64, usize)> = (0..self.n)
            .map(|i| {
                let c = self.items[i].pose.c;
                let out_of_band = (c.x - x_center).abs() > half_band;
                let d2 = (c.x - x_center).powi(2) + (c.y - y_center).powi(2);
                (out_of_band, d2, i)
            })
            .collect();
        candidates.sort_by(|a, b| {
            a.0.cmp(&b.0)
                .then_with(|| a.1.total_cmp(&b.1))
                .then_with(|| a.2.cmp(&b.2))
        });
        let k = k_target.clamp(4, 120).min(self.n);
        candidates.truncate(k);

        let mut ruined: Vec<(usize, Pose)> = candidates
            .into_iter()
            .map(|(_, _, idx)| (idx, self.items[idx].pose))
            .collect();
        ruined.sort_by(|a, b| {
            self.shapes[self.items[b.0].t]
                .lam
                .total_cmp(&self.shapes[self.items[a.0].t].lam)
                .then_with(|| a.0.cmp(&b.0))
        });

        for &(idx, _) in &ruined {
            self.park_item(idx);
        }

        let x_lo = (x_center - 0.75 * band_w).max(self.sheet.x0);
        let x_hi = (x_center + 0.50 * band_w).min(self.sheet.x1);
        for &(idx, orig_pose) in &ruined {
            if Instant::now() >= deadline {
                self.move_item(idx, orig_pose);
                continue;
            }
            self.place_best_in_band(idx, 110, x_lo, x_hi, deadline, rng);
        }
        debug_assert!(self.parked.iter().all(|&p| !p));
    }

    /// Relocate a local neighborhood (`4..=8` nearest items around a colliding, right-tail,
    /// or `x_focus` seam anchor, largest first).
    pub fn cluster_disrupt_at(
        &mut self,
        x_focus: Option<f64>,
        deadline: Instant,
        rng: &mut ChaCha8Rng,
    ) {
        if self.n < 2 || Instant::now() >= deadline {
            return;
        }
        let anchor = if let Some(xf) = x_focus {
            let fy = rng.gen_range(self.sheet.y0..=self.sheet.y1);
            (0..self.n)
                .min_by(|&a, &b| {
                    let ca = self.items[a].pose.c;
                    let cb = self.items[b].pose.c;
                    let da = (ca.x - xf).powi(2) + (ca.y - fy).powi(2);
                    let db = (cb.x - xf).powi(2) + (cb.y - fy).powi(2);
                    da.total_cmp(&db).then_with(|| a.cmp(&b))
                })
                .unwrap_or(0)
        } else {
            let mut active: Vec<usize> = (0..self.n).filter(|&i| self.item_loss(i) > 0.0).collect();
            if active.is_empty() {
                let ux = self.used_x();
                let right: Vec<usize> = (0..self.n)
                    .filter(|&i| self.items[i].rbb.x1 > ux - 600.0)
                    .collect();
                if !right.is_empty() {
                    right[rng.gen_range(0..right.len())]
                } else {
                    rng.gen_range(0..self.n)
                }
            } else {
                active.sort_by(|&a, &b| self.item_loss(b).total_cmp(&self.item_loss(a)));
                if rng.gen_bool(0.6) {
                    let top = active.len().min(3);
                    active[rng.gen_range(0..top)]
                } else {
                    active[rng.gen_range(0..active.len())]
                }
            }
        };
        let ac = self.items[anchor].pose.c;
        let mut by_dist: Vec<(f64, usize)> = (0..self.n)
            .map(|i| {
                let c = self.items[i].pose.c;
                let d2 = (c.x - ac.x).powi(2) + (c.y - ac.y).powi(2);
                (d2, i)
            })
            .collect();
        let k_nbr = rng.gen_range(4..=8).min(self.n);
        by_dist.sort_by(|a, b| a.0.total_cmp(&b.0));
        by_dist.truncate(k_nbr);
        by_dist.sort_by(|a, b| {
            self.shapes[self.items[b.1].t]
                .lam
                .total_cmp(&self.shapes[self.items[a.1].t].lam)
        });
        for &(_, idx) in &by_dist {
            if Instant::now() >= deadline {
                break;
            }
            self.place_best(idx, 100, deadline, rng);
        }
    }

    /// Relocate a local neighborhood (`4..=8` nearest items around a colliding/tail anchor, largest first).
    pub fn cluster_disrupt(&mut self, deadline: Instant, rng: &mut ChaCha8Rng) {
        self.cluster_disrupt_at(None, deadline, rng);
    }

    /// Feasibility-preserving horizontal leftward slide sweep inside `[0, sheet.x1]`.
    pub fn compact_left_feasible(&mut self, deadline: Instant) -> f64 {
        if self.n == 0 || self.total_loss() > 0.0 {
            return 0.0;
        }
        let mut moved_total = 0.0_f64;
        for _ in 0..2 {
            if Instant::now() >= deadline {
                break;
            }
            let mut order: Vec<usize> = (0..self.n).collect();
            order.sort_by(|&a, &b| self.items[a].rbb.x0.total_cmp(&self.items[b].rbb.x0));
            let mut sweep_moved = 0.0_f64;
            for (idx, i) in order.into_iter().enumerate() {
                if (idx & 15) == 15 && Instant::now() >= deadline {
                    break;
                }
                let max_left = (self.items[i].rbb.x0 - self.sheet.x0 - 1e-6).max(0.0);
                if max_left <= 0.25 {
                    continue;
                }
                let orig = self.items[i].pose;
                let mut cur_x = orig.c.x;
                let min_cx = orig.c.x - max_left;
                let mut step = max_left.min(0.35 * self.shapes[self.items[i].t].short).max(1.0);
                while step >= 0.5 {
                    for _ in 0..6 {
                        if cur_x <= min_cx + 1e-6 {
                            break;
                        }
                        let nx = (cur_x - step).max(min_cx);
                        let cand = Pose {
                            ang: orig.ang,
                            c: P::new(nx, orig.c.y),
                        };
                        if matches!(self.eval(i, cand, 0.0), Some(l) if l <= 0.0) {
                            cur_x = nx;
                            if cur_x <= min_cx + 1e-6 {
                                break;
                            }
                        } else {
                            break;
                        }
                    }
                    step *= 0.5;
                }
                if cur_x < orig.c.x - 1e-4 {
                    self.move_item(
                        i,
                        Pose {
                            ang: orig.ang,
                            c: P::new(cur_x, orig.c.y),
                        },
                    );
                    let dx = orig.c.x - cur_x;
                    sweep_moved += dx;
                    moved_total += dx;
                }
            }
            if sweep_moved < 0.5 {
                break;
            }
        }
        moved_total
    }

    pub fn used_x(&self) -> f64 {
        self.items.iter().map(|it| it.rbb.x1).fold(0.0_f64, f64::max)
    }

    /// Wall-only right boundary move (`new_x1`) without scaling item centers.
    pub fn set_sheet_x1(&mut self, new_x1: f64) {
        let target_x1 = new_x1.max(1.0);
        self.sheet.x1 = target_x1;
        for i in 0..self.n {
            if self.closs[i] > 0.0 || self.items[i].rbb.x1 > target_x1 - 1e-6 {
                let sh_i = &self.shapes[self.items[i].t];
                let mut cl = quantify_container(sh_i, &self.items[i].rbb, &self.sheet);
                if !self.obstacles.is_empty() {
                    let it = &self.items[i];
                    cl += Self::obstacle_loss_item(
                        &self.obstacles,
                        it,
                        sh_i,
                        self.half_gap,
                        self.gap,
                        self.gap_sq,
                        &mut self.eb,
                    );
                }
                self.closs[i] = cl as f32;
            }
        }
    }

    /// Reset adaptive GLS weights (`adj_weight` and `cweight`) back to 1.0 between compression steps.
    pub fn reset_weights(&mut self) {
        for w in &mut self.adj_weight {
            w.clear();
        }
        self.cweight.fill(1.0);
    }

    /// Decay adaptive GLS weights while keeping interior collision memory.
    pub fn decay_weights(&mut self, factor: f32) {
        for list in &mut self.adj_weight {
            list.retain_mut(|&mut (_, ref mut w)| {
                *w = (*w * factor).max(1.0);
                *w > 1.0001
            });
        }
        for cw in &mut self.cweight {
            *cw = (*cw * factor).max(1.0);
        }
    }

    pub fn set_sheet_x1_and_scale(&mut self, new_x1: f64) {
        let target_x1 = new_x1.max(1.0);
        let old_x1 = self.sheet.x1.max(1e-6);
        let ratio = (target_x1 / old_x1).min(1.0);
        let mut scaled = Vec::with_capacity(self.n);
        for i in 0..self.n {
            let t = self.items[i].t;
            let mut pose = self.items[i].pose;
            pose.c.x *= ratio;
            let rb = raw_bb(&self.shapes[t], pose);
            let dx_lo = rb.x0 - pose.c.x;
            let dx_hi = rb.x1 - pose.c.x;
            let min_cx = -dx_lo;
            let max_cx = (target_x1 - dx_hi).max(min_cx);
            pose.c.x = pose.c.x.clamp(min_cx, max_cx);

            let dy_lo = rb.y0 - pose.c.y;
            let dy_hi = rb.y1 - pose.c.y;
            let min_cy = -dy_lo;
            let max_cy = (self.sheet.y1 - dy_hi).max(min_cy);
            pose.c.y = pose.c.y.clamp(min_cy, max_cy);
            scaled.push(pose);
        }
        self.sheet.x1 = target_x1;
        self.restore(&scaled);
    }

    pub fn snapshot(&self) -> Vec<Pose> {
        self.items.iter().map(|it| it.pose).collect()
    }

    pub fn restore(&mut self, poses: &[Pose]) {
        self.parked.fill(false);
        for i in 0..self.n {
            let t = self.items[i].t;
            let it = &mut self.items[i];
            it.pose = poses[i];
            let (bb, rbb) = place(
                &self.shapes[t],
                poses[i],
                self.half_gap,
                &mut it.world,
                &mut it.wpoles,
                &mut it.wpoles_x,
                &mut it.wpoles_y,
                &mut it.wpoles_r,
                &mut it.ex0,
                &mut it.ex1,
                &mut it.ey0,
                &mut it.ey1,
            );
            it.bb = bb;
            it.rbb = rbb;
        }
        self.hazard.rebuild_all(&self.items);
        for i in 0..self.n {
            self.adj_loss[i].clear();
            self.item_pair_loss[i] = 0.0;
        }
        for i in 0..self.n {
            self.recompute_item(i);
        }
    }

    /// Sparrow-style separator (`attempt / strike / rollback + swap disruption`), returning `true` iff loss == 0.
    pub fn separate(
        &mut self,
        deadline: Instant,
        n_iter: usize,
        strike_limit: usize,
        rng: &mut ChaCha8Rng,
    ) -> bool {
        if self.total_loss() <= 0.0 {
            return true;
        }
        let mut best_loss = self.total_loss();
        let mut best = self.snapshot();
        let mut strikes = 0usize;

        while strikes < strike_limit && Instant::now() < deadline {
            let attempt_start = best_loss;
            let mut no_imp = 0usize;
            while no_imp < n_iter && Instant::now() < deadline {
                self.move_items(deadline, rng);
                let l = self.total_loss();
                if l <= 0.0 {
                    return true;
                }
                if l < 0.98 * best_loss {
                    no_imp = 0;
                } else {
                    no_imp += 1;
                }
                if l < best_loss {
                    best_loss = l;
                    best = self.snapshot();
                }
                self.update_weights();
            }
            if best_loss < 0.98 * attempt_start {
                strikes = 0;
            } else {
                strikes += 1;
            }
            self.restore(&best);
            if strikes > 0 && strikes < strike_limit {
                if strikes % 2 == 1 {
                    self.swap_disrupt(rng);
                } else {
                    self.cluster_disrupt(deadline, rng);
                }
            }
        }
        self.total_loss() <= 0.0
    }

    fn place_best_in_range(
        &mut self,
        i: usize,
        samples: usize,
        x_lo: f64,
        x_hi: f64,
        use_band: bool,
        focus_pct: u32,
        deadline: Instant,
        rng: &mut ChaCha8Rng,
    ) {
        let t = self.items[i].t;
        let orig_pose = self.items[i].pose;
        let mut best: Option<Sample> = None;
        for k in 0..samples {
            if (k & 31) == 31 && Instant::now() >= deadline {
                break;
            }
            let p = if use_band && rng.gen_range(0..100) < focus_pct {
                self.rand_pose_in_band(t, x_lo, x_hi, rng)
            } else {
                self.rand_pose_global(t, rng)
            };
            let bound = best.map(|b| b.loss).unwrap_or(f64::INFINITY);
            if let Some(l) = self.eval(i, p, bound) {
                if best.is_none_or(|b| l < b.loss) {
                    best = Some(Sample { pose: p, loss: l });
                    if l <= 0.0 {
                        break;
                    }
                }
            }
        }
        if let Some(b) = best {
            if Instant::now() >= deadline {
                self.move_item(i, b.pose);
                return;
            }
            let short = self.shapes[t].short;
            let fin = self.descend(
                i,
                b,
                0.25 * short,
                0.02 * short,
                5f64.to_radians(),
                1f64.to_radians(),
                70,
                deadline,
                rng,
            );
            self.move_item(i, fin.pose);
        } else if self.parked[i] {
            self.move_item(i, orig_pose);
        }
    }

    pub fn place_best_in_band(
        &mut self,
        i: usize,
        samples: usize,
        x_lo: f64,
        x_hi: f64,
        deadline: Instant,
        rng: &mut ChaCha8Rng,
    ) {
        self.place_best_in_range(i, samples, x_lo, x_hi, true, 65, deadline, rng);
    }

    /// Place item `i` cleanly into best sample (biased toward `>= x_focus_min` when > 0) + coordinate descent.
    pub fn place_best_biased(
        &mut self,
        i: usize,
        samples: usize,
        x_focus_min: f64,
        deadline: Instant,
        rng: &mut ChaCha8Rng,
    ) {
        self.place_best_in_range(
            i,
            samples,
            x_focus_min,
            self.sheet.x1,
            x_focus_min > 0.0,
            60,
            deadline,
            rng,
        );
    }

    /// Place item `i` cleanly into best global sample + coordinate descent.
    pub fn place_best(
        &mut self,
        i: usize,
        samples: usize,
        deadline: Instant,
        rng: &mut ChaCha8Rng,
    ) {
        self.place_best_biased(i, samples, 0.0, deadline, rng);
    }

    pub fn poses(&self) -> Vec<(usize, usize, Pose)> {
        self.items.iter().map(|it| (it.t, it.set, it.pose)).collect()
    }
}
