//! Independent exact output verifier.
//! Must NOT depend on `collision.rs` (or `geom.rs` distance logic) so verification stays orthogonal.

use std::collections::{BTreeSet, HashMap};

use serde::Serialize;
use serde_json::Value;

use crate::model::{to_json_text, Instance, Placement};

pub const CONTEST_EPS: f64 = 1e-6;
pub const ROUND_SLACK: f64 = 1e-9;

#[derive(Clone, Debug, Serialize)]
pub struct VerifyReport {
    pub valid: bool,
    pub n: usize,
    pub bad_sets: Vec<usize>,
    pub errors: Vec<String>,
    pub wa: f64,
    pub utilization: f64,
}

#[derive(Clone, Copy)]
struct VPt {
    x: f64,
    y: f64,
}

#[inline]
fn v_pt_seg_dist_sq(p: VPt, a: VPt, b: VPt) -> f64 {
    let abx = b.x - a.x;
    let aby = b.y - a.y;
    let apx = p.x - a.x;
    let apy = p.y - a.y;
    let denom = abx * abx + aby * aby;
    let t = if denom <= 1e-300 {
        0.0
    } else {
        ((apx * abx + apy * aby) / denom).clamp(0.0, 1.0)
    };
    let dx = apx - t * abx;
    let dy = apy - t * aby;
    dx * dx + dy * dy
}

fn v_min_pts_segs_dist(pts: &[VPt], poly: &[VPt]) -> f64 {
    let m = poly.len();
    let mut min_sq = f64::INFINITY;
    for &p in pts {
        let mut prev = poly[m - 1];
        for &cur in poly {
            let d = v_pt_seg_dist_sq(p, prev, cur);
            if d < min_sq {
                min_sq = d;
            }
            prev = cur;
        }
    }
    min_sq.sqrt()
}

fn v_inside(p: VPt, poly: &[VPt]) -> bool {
    let m = poly.len();
    let mut inside = false;
    let mut prev = poly[m - 1];
    for &cur in poly {
        if (prev.y > p.y) != (cur.y > p.y) {
            let xc = prev.x + (p.y - prev.y) * (cur.x - prev.x) / (cur.y - prev.y);
            if p.x < xc {
                inside = !inside;
            }
        }
        prev = cur;
    }
    inside
}

#[inline]
fn v_orient(p: VPt, q: VPt, r: VPt) -> f64 {
    (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)
}

fn v_cross(a: &[VPt], b: &[VPt]) -> bool {
    let na = a.len();
    let nb = b.len();
    for i in 0..na {
        let a0 = a[(i + na - 1) % na];
        let a1 = a[i];
        let ax0 = a0.x.min(a1.x);
        let ax1 = a0.x.max(a1.x);
        let ay0 = a0.y.min(a1.y);
        let ay1 = a0.y.max(a1.y);
        for j in 0..nb {
            let b0 = b[(j + nb - 1) % nb];
            let b1 = b[j];
            if ax1 < b0.x.min(b1.x)
                || b0.x.max(b1.x) < ax0
                || ay1 < b0.y.min(b1.y)
                || b0.y.max(b1.y) < ay0
            {
                continue;
            }
            if v_orient(a0, a1, b0) * v_orient(a0, a1, b1) < 0.0
                && v_orient(b0, b1, a0) * v_orient(b0, b1, a1) < 0.0
            {
                return true;
            }
        }
    }
    false
}

/// Complex rigid fit of `src` onto `sub`, checking Euclidean L2 vertex deviation <= tol.
fn rigid_fit(sub: &[VPt], src: &[VPt], tol: f64) -> Option<Vec<VPt>> {
    let m = sub.len() as f64;
    let mut csx = 0.0;
    let mut csy = 0.0;
    let mut cpx = 0.0;
    let mut cpy = 0.0;
    for (s, p) in sub.iter().zip(src.iter()) {
        csx += s.x;
        csy += s.y;
        cpx += p.x;
        cpy += p.y;
    }
    csx /= m;
    csy /= m;
    cpx /= m;
    cpy /= m;

    let mut wr = 0.0;
    let mut wi = 0.0;
    for (s, p) in sub.iter().zip(src.iter()) {
        let sx = s.x - csx;
        let sy = s.y - csy;
        let px = p.x - cpx;
        let py = p.y - cpy;
        // conj(zp) * zs
        wr += px * sx + py * sy;
        wi += px * sy - py * sx;
    }
    let norm = (wr * wr + wi * wi).sqrt();
    let (cr, ci) = if norm > 1e-12 {
        (wr / norm, wi / norm)
    } else {
        (1.0, 0.0)
    };

    let mut fitted = Vec::with_capacity(sub.len());
    let tol_sq = tol * tol;
    for (s, p) in sub.iter().zip(src.iter()) {
        let px = p.x - cpx;
        let py = p.y - cpy;
        let fx = cr * px - ci * py + csx;
        let fy = ci * px + cr * py + csy;
        let dx = fx - s.x;
        let dy = fy - s.y;
        if dx * dx + dy * dy > tol_sq {
            return None;
        }
        fitted.push(VPt { x: fx, y: fy });
    }
    Some(fitted)
}

enum VShape {
    Circle(VPt, f64),
    Poly(Vec<VPt>),
}

impl VShape {
    fn bbox(&self, margin: f64) -> [f64; 4] {
        match self {
            VShape::Circle(c, r) => [
                c.x - r - margin,
                c.y - r - margin,
                c.x + r + margin,
                c.y + r + margin,
            ],
            VShape::Poly(pts) => {
                let mut b = [f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];
                for &p in pts {
                    b[0] = b[0].min(p.x);
                    b[1] = b[1].min(p.y);
                    b[2] = b[2].max(p.x);
                    b[3] = b[3].max(p.y);
                }
                [b[0] - margin, b[1] - margin, b[2] + margin, b[3] + margin]
            }
        }
    }
}

fn poly_dist(a: &[VPt], b: &[VPt], gap: f64) -> f64 {
    let mut ba = [f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];
    for &p in a {
        ba[0] = ba[0].min(p.x);
        ba[1] = ba[1].min(p.y);
        ba[2] = ba[2].max(p.x);
        ba[3] = ba[3].max(p.y);
    }
    let mut bb = [f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];
    for &p in b {
        bb[0] = bb[0].min(p.x);
        bb[1] = bb[1].min(p.y);
        bb[2] = bb[2].max(p.x);
        bb[3] = bb[3].max(p.y);
    }

    let mut d = f64::INFINITY;
    for (p, q, qb) in [(a, b, bb), (b, a, ba)] {
        let mut near_pts = Vec::new();
        for &pt in p {
            if pt.x >= qb[0] - gap
                && pt.x <= qb[2] + gap
                && pt.y >= qb[1] - gap
                && pt.y <= qb[3] + gap
            {
                near_pts.push(pt);
            }
        }
        if !near_pts.is_empty() {
            d = d.min(v_min_pts_segs_dist(&near_pts, q));
            if d < gap {
                return d;
            }
        }
    }
    if ba[0].max(bb[0]) <= ba[2].min(bb[2]) && ba[1].max(bb[1]) <= ba[3].min(bb[3]) && v_cross(a, b)
    {
        return 0.0;
    }
    if v_inside(a[0], b) || v_inside(b[0], a) {
        return 0.0;
    }
    d
}

fn shape_dist(a: &VShape, b: &VShape, gap: f64) -> f64 {
    match (a, b) {
        (VShape::Circle(ca, ra), VShape::Circle(cb, rb)) => {
            (((ca.x - cb.x).hypot(ca.y - cb.y)) - ra - rb).max(0.0)
        }
        (VShape::Circle(c, r), VShape::Poly(p)) | (VShape::Poly(p), VShape::Circle(c, r)) => {
            if v_inside(*c, p) {
                return 0.0;
            }
            (v_min_pts_segs_dist(&[*c], p) - r).max(0.0)
        }
        (VShape::Poly(pa), VShape::Poly(pb)) => poly_dist(pa, pb, gap),
    }
}

pub fn verify_json(inst: &Instance, out_json: &str, min_gap: f64, tol: f64) -> VerifyReport {
    let l = inst.sheet.l;
    let w = inst.sheet.w;
    let mut errors = Vec::new();
    let fail = |msg: String, mut errs: Vec<String>| -> VerifyReport {
        errs.push(msg);
        VerifyReport {
            valid: false,
            n: 0,
            bad_sets: Vec::new(),
            errors: errs,
            wa: l * w,
            utilization: 0.0,
        }
    };

    let root: Value = match serde_json::from_str(out_json) {
        Ok(v) => v,
        Err(e) => return fail(format!("invalid output JSON: {e}"), errors),
    };
    let items = match root.get("placements").and_then(|v| v.as_array()) {
        Some(arr) => arr,
        None => return fail("no placements list".to_string(), errors),
    };

    let types: HashMap<&str, usize> = inst
        .pieces
        .iter()
        .enumerate()
        .map(|(i, p)| (p.id.as_str(), i))
        .collect();

    let mut bad = BTreeSet::<usize>::new();
    let mut shapes: Vec<(usize, usize, String, VShape)> = Vec::with_capacity(items.len());
    let mut have: HashMap<usize, HashMap<String, usize>> = HashMap::new();

    for (i, it) in items.iter().enumerate() {
        let obj = match it.as_object() {
            Some(o) => o,
            None => return fail(format!("placement {i}: not an object"), errors),
        };
        let sid_i64 = match obj.get("set_id").and_then(|v| v.as_i64()) {
            Some(v) if v >= 0 => v as usize,
            _ => return fail(format!("placement {i}: bad set_id"), errors),
        };
        let pid = match obj.get("piece_id").and_then(|v| v.as_str()) {
            Some(s) => s,
            None => return fail(format!("placement {i}: bad piece_id"), errors),
        };

        *have
            .entry(sid_i64)
            .or_default()
            .entry(pid.to_string())
            .or_insert(0) += 1;

        let Some(&tidx) = types.get(pid) else {
            bad.insert(sid_i64);
            errors.push(format!("placement {i} ({pid}, set {sid_i64}): unknown piece_id"));
            continue;
        };
        let pt = &inst.pieces[tidx];
        let m = tol + ROUND_SLACK;

        if let Some(r) = pt.circle_radius() {
            if obj.contains_key("vertices") {
                bad.insert(sid_i64);
                errors.push(format!("placement {i} ({pid}, set {sid_i64}): circle has vertices"));
                continue;
            }
            let c_arr = obj.get("center").and_then(|v| v.as_array());
            let coords = c_arr.and_then(|a| {
                if a.len() == 2 {
                    Some((a[0].as_f64()?, a[1].as_f64()?))
                } else {
                    None
                }
            });
            match coords {
                Some((cx, cy)) if cx.is_finite() && cy.is_finite() => {
                    if cx - r < -m || cx + r > l + m || cy - r < -m || cy + r > w + m {
                        bad.insert(sid_i64);
                        errors.push(format!(
                            "placement {i} ({pid}, set {sid_i64}): circle outside sheet"
                        ));
                    } else {
                        shapes.push((i, sid_i64, pid.to_string(), VShape::Circle(VPt { x: cx, y: cy }, r)));
                    }
                }
                _ => {
                    bad.insert(sid_i64);
                    errors.push(format!("placement {i} ({pid}, set {sid_i64}): invalid center"));
                }
            }
        } else {
            if obj.contains_key("center") {
                bad.insert(sid_i64);
                errors.push(format!("placement {i} ({pid}, set {sid_i64}): polygon has center"));
                continue;
            }
            let v_arr = match obj.get("vertices").and_then(|v| v.as_array()) {
                Some(a) if a.len() == pt.raw_local.len() => a,
                _ => {
                    bad.insert(sid_i64);
                    errors.push(format!(
                        "placement {i} ({pid}, set {sid_i64}): wrong vertex count"
                    ));
                    continue;
                }
            };
            let mut sub = Vec::with_capacity(v_arr.len());
            let mut parse_ok = true;
            for pt_v in v_arr {
                if let Some(a) = pt_v.as_array() {
                    if a.len() == 2 {
                        if let (Some(x), Some(y)) = (a[0].as_f64(), a[1].as_f64()) {
                            if x.is_finite() && y.is_finite() {
                                sub.push(VPt { x, y });
                                continue;
                            }
                        }
                    }
                }
                parse_ok = false;
                break;
            }
            if !parse_ok {
                bad.insert(sid_i64);
                errors.push(format!("placement {i} ({pid}, set {sid_i64}): invalid vertex coords"));
                continue;
            }
            let src: Vec<VPt> = pt
                .raw_local
                .iter()
                .map(|p| VPt { x: p.x, y: p.y })
                .collect();
            let Some(fitted) = rigid_fit(&sub, &src, CONTEST_EPS) else {
                bad.insert(sid_i64);
                errors.push(format!(
                    "placement {i} ({pid}, set {sid_i64}): shape differs from input"
                ));
                continue;
            };
            let out_of_bounds = fitted
                .iter()
                .any(|p| p.x < -m || p.x > l + m || p.y < -m || p.y > w + m);
            if out_of_bounds {
                bad.insert(sid_i64);
                errors.push(format!(
                    "placement {i} ({pid}, set {sid_i64}): polygon outside sheet"
                ));
                continue;
            }
            shapes.push((i, sid_i64, pid.to_string(), VShape::Poly(fitted)));
        }
    }

    // X-sorted sweep for pairwise clearance
    let boxes: Vec<[f64; 4]> = shapes.iter().map(|s| s.3.bbox(min_gap)).collect();
    let mut order: Vec<usize> = (0..shapes.len()).collect();
    order.sort_by(|&a, &b| boxes[a][0].total_cmp(&boxes[b][0]));

    for pos in 0..order.len() {
        let a = order[pos];
        let ba = boxes[a];
        for &b in &order[(pos + 1)..] {
            let bb = boxes[b];
            if bb[0] > ba[2] {
                break;
            }
            if bb[1] <= ba[3] && bb[3] >= ba[1] {
                let d = shape_dist(&shapes[a].3, &shapes[b].3, min_gap);
                if d < min_gap - tol {
                    bad.insert(shapes[a].1);
                    bad.insert(shapes[b].1);
                    errors.push(format!(
                        "gap {d:.6} < {min_gap} between placement {} ({}, set {}) and {} ({}, set {})",
                        shapes[a].0, shapes[a].2, shapes[a].1, shapes[b].0, shapes[b].2, shapes[b].1
                    ));
                }
            }
        }
    }

    // Check completeness of every set_id
    let mut complete = BTreeSet::new();
    for (&sid, counts) in &have {
        let ok = counts.len() == inst.pieces.len()
            && inst
                .pieces
                .iter()
                .all(|pt| counts.get(pt.id.as_str()).copied().unwrap_or(0) == pt.quantity);
        if ok {
            complete.insert(sid);
        } else if !bad.contains(&sid) {
            bad.insert(sid);
            errors.push(format!("set {sid} does not contain exactly the required pieces"));
        }
    }

    let n = complete.difference(&bad).count();
    let wa = l * w - (n as f64) * inst.set_area;
    let util = (n as f64) * inst.set_area / (l * w);

    VerifyReport {
        valid: true,
        n,
        bad_sets: bad.into_iter().collect(),
        errors,
        wa,
        utilization: util,
    }
}

pub fn verify_placements(
    inst: &Instance,
    placements: &[Placement],
    min_gap: f64,
    tol: f64,
) -> VerifyReport {
    let text = to_json_text(inst, placements);
    verify_json(inst, &text, min_gap, tol)
}

/// Drops any sets rejected by the strict/official verifier and renumbers surviving sets `1..=n`.
pub fn clean_placements(
    inst: &Instance,
    placements: &[Placement],
    min_gap: f64,
) -> (Vec<Placement>, VerifyReport) {
    let rep = verify_placements(inst, placements, min_gap, 0.0);
    if !rep.valid {
        return (Vec::new(), rep);
    }
    if rep.bad_sets.is_empty() {
        // Still normalize set_ids 1..=n cleanly if needed
        let mut unique_ids: Vec<usize> = placements.iter().map(|p| p.set_id).collect();
        unique_ids.sort_unstable();
        unique_ids.dedup();
        let already_seq = unique_ids.iter().enumerate().all(|(i, &id)| id == i + 1);
        if already_seq {
            return (placements.to_vec(), rep);
        }
    }
    let bad: BTreeSet<usize> = rep.bad_sets.iter().copied().collect();
    let mut keep_ids: Vec<usize> = placements
        .iter()
        .map(|p| p.set_id)
        .filter(|id| !bad.contains(id))
        .collect();
    keep_ids.sort_unstable();
    keep_ids.dedup();
    let remap: HashMap<usize, usize> = keep_ids
        .into_iter()
        .enumerate()
        .map(|(i, old)| (old, i + 1))
        .collect();
    let cleaned: Vec<Placement> = placements
        .iter()
        .filter_map(|p| {
            remap.get(&p.set_id).map(|&new_sid| Placement {
                set_id: new_sid,
                ..*p
            })
        })
        .collect();
    let final_rep = verify_placements(inst, &cleaned, min_gap, 0.0);
    (cleaned, final_rep)
}

/// Exact right-most X extent (`used_x`) of verified placements on `[0, L]`.
pub fn compute_used_x(inst: &Instance, placements: &[Placement]) -> f64 {
    placements
        .iter()
        .map(|p| {
            let pt = &inst.pieces[p.type_idx];
            if let Some(r) = pt.circle_radius() {
                p.cx + r
            } else {
                let (s, c) = p.angle.sin_cos();
                pt.clean_local
                    .iter()
                    .map(|q| c * q.x - s * q.y + p.cx)
                    .fold(0.0_f64, f64::max)
            }
        })
        .fold(0.0_f64, f64::max)
}

/// Compile-time witness that placements were strictly cleaned and verified against `min_gap`.
#[derive(Clone, Debug)]
pub struct VerifiedLayout {
    placements: Vec<Placement>,
    report: VerifyReport,
    used_x: f64,
}

impl VerifiedLayout {
    pub fn clean_strict(inst: &Instance, raw: &[Placement], min_gap: f64) -> Self {
        let (placements, report) = clean_placements(inst, raw, min_gap);
        let used_x = compute_used_x(inst, &placements);
        Self {
            placements,
            report,
            used_x,
        }
    }

    #[inline]
    pub fn placements(&self) -> &[Placement] {
        &self.placements
    }

    #[inline]
    pub fn n(&self) -> usize {
        self.report.n
    }

    #[inline]
    pub fn used_x(&self) -> f64 {
        self.used_x
    }

    pub fn into_parts(self) -> (Vec<Placement>, VerifyReport, f64) {
        (self.placements, self.report, self.used_x)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::parse_instance;
    use std::f64::consts::FRAC_PI_2;

    fn sq_json(x: f64, y: f64, s: f64) -> Value {
        serde_json::json!([[x, y], [x + s, y], [x + s, y + s], [x, y + s]])
    }

    fn put_v(set_id: usize, pid: &str, v: Value) -> Value {
        serde_json::json!({"set_id": set_id, "piece_id": pid, "vertices": v})
    }

    fn put_c(set_id: usize, pid: &str, cx: f64, cy: f64) -> Value {
        serde_json::json!({"set_id": set_id, "piece_id": pid, "center": [cx, cy]})
    }

    #[test]
    fn test_gap_thresholds_and_boundaries() {
        let inst = parse_instance(
            r#"{"L":6000,"W":1500,"pieces":[{"id":"S","quantity":2,"vertices":[[0,0],[10,0],[10,10],[0,10]]}]}"#,
        )
        .unwrap();

        let bad = serde_json::json!({"placements": [put_v(1, "S", sq_json(0.0, 0.0, 10.0)), put_v(1, "S", sq_json(10.9, 0.0, 10.0))]});
        let r_bad = verify_json(&inst, &bad.to_string(), 1.0, 1e-6);
        assert!(r_bad.valid && r_bad.n == 0 && r_bad.bad_sets == vec![1]);

        let exact_one = serde_json::json!({"placements": [put_v(1, "S", sq_json(0.0, 0.0, 10.0)), put_v(1, "S", sq_json(11.0, 0.0, 10.0))]});
        assert_eq!(verify_json(&inst, &exact_one.to_string(), 1.0, 1e-6).n, 1);
        assert_eq!(
            verify_json(&inst, &exact_one.to_string(), 1.05, 0.0).bad_sets,
            vec![1]
        );

        let exact_105 = serde_json::json!({"placements": [put_v(1, "S", sq_json(0.0, 0.0, 10.0)), put_v(1, "S", sq_json(11.05, 0.0, 10.0))]});
        assert_eq!(verify_json(&inst, &exact_105.to_string(), 1.05, 0.0).n, 1);
    }

    #[test]
    fn test_circle_and_notch_and_rigid_fit() {
        let inst = parse_instance(
            r#"{"L":6000,"W":1500,"pieces":[
                {"id":"C","quantity":1,"radius":50},
                {"id":"S","quantity":1,"vertices":[[0,0],[10,0],[10,10],[0,10]]}
            ]}"#,
        )
        .unwrap();
        let bad = serde_json::json!({"placements":[put_c(1,"C",50.0,50.0), put_v(1,"S",sq_json(100.9,40.0,10.0))]});
        assert_eq!(verify_json(&inst, &bad.to_string(), 1.0, 1e-6).bad_sets, vec![1]);
        let ok = serde_json::json!({"placements":[put_c(1,"C",50.0,50.0), put_v(1,"S",sq_json(101.0,40.0,10.0))]});
        assert_eq!(verify_json(&inst, &ok.to_string(), 1.0, 1e-6).n, 1);

        // L-notch containment vs clear
        let ell = r#"{"L":6000,"W":1500,"pieces":[
            {"id":"E","quantity":1,"vertices":[[0,0],[100,0],[100,20],[20,20],[20,100],[0,100]]},
            {"id":"S","quantity":1,"vertices":[[0,0],[10,0],[10,10],[0,10]]}
        ]}"#;
        let inst_l = parse_instance(ell).unwrap();
        let ell_placed = serde_json::json!([[200,200],[300,200],[300,220],[220,220],[220,300],[200,300]]);
        let in_hollow = serde_json::json!({"placements":[put_v(1,"E",ell_placed), put_v(1,"S",sq_json(240.0,240.0,10.0))]});
        assert_eq!(verify_json(&inst_l, &in_hollow.to_string(), 1.0, 1e-6).n, 1);

        // Flipped triangle rejected
        let tri = parse_instance(
            r#"{"L":6000,"W":1500,"pieces":[{"id":"T","quantity":1,"vertices":[[0,0],[30,0],[0,20]]}]}"#,
        )
        .unwrap();
        let flipped = serde_json::json!({"placements":[put_v(1,"T",serde_json::json!([[100,100],[70,100],[100,120]]))]});
        assert_eq!(verify_json(&tri, &flipped.to_string(), 1.0, 1e-6).bad_sets, vec![1]);

        // Radial vertex perturbation 5e-6 rejected, 5e-7 accepted
        let s1 = parse_instance(
            r#"{"L":6000,"W":1500,"pieces":[{"id":"S","quantity":1,"vertices":[[0,0],[10,0],[10,10],[0,10]]}]}"#,
        )
        .unwrap();
        let d_bad = 5e-6 / 2.0_f64.sqrt();
        let pert_bad = serde_json::json!({"placements":[put_v(1,"S",serde_json::json!([[100.0,100.0],[110.0,100.0],[110.0+d_bad,110.0+d_bad],[100.0,110.0]]))]});
        assert_eq!(verify_json(&s1, &pert_bad.to_string(), 1.0, 1e-6).bad_sets, vec![1]);

        let d_ok = 5e-7 / 2.0_f64.sqrt();
        let pert_ok = serde_json::json!({"placements":[put_v(1,"S",serde_json::json!([[100.0,100.0],[110.0,100.0],[110.0+d_ok,110.0+d_ok],[100.0,110.0]]))]});
        assert_eq!(verify_json(&s1, &pert_ok.to_string(), 1.0, 1e-6).n, 1);

        // Placement serialization round-trip at 90 deg
        let rep = verify_placements(
            &tri,
            &[Placement { set_id: 1, type_idx: 0, angle: FRAC_PI_2, cx: 100.0, cy: 100.0 }],
            1.05,
            0.0,
        );
        assert!(rep.valid && rep.bad_sets.is_empty() && rep.n == 1);
    }

    #[test]
    fn test_clean_placements_drops_bad_and_renumbers() {
        let inst = parse_instance(
            r#"{"L":6000,"W":1500,"pieces":[{"id":"S","quantity":1,"vertices":[[0,0],[10,0],[10,10],[0,10]]}]}"#,
        )
        .unwrap();
        let pl = vec![
            Placement { set_id: 1, type_idx: 0, angle: 0.0, cx: 100.0, cy: 100.0 },
            Placement { set_id: 2, type_idx: 0, angle: 0.0, cx: 105.0, cy: 100.0 },
            Placement { set_id: 5, type_idx: 0, angle: 0.0, cx: 500.0, cy: 100.0 },
        ];
        let (clean, rep) = clean_placements(&inst, &pl, 1.05);
        assert_eq!(rep.n, 1);
        assert_eq!(clean.len(), 1);
        assert_eq!(clean[0].set_id, 1);
        assert!((clean[0].cx - 500.0).abs() < 1e-9);
    }
}
