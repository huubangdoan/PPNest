//! Fast 2D computational geometry primitives for Sparrow-style separation:
//! strict outward-only simplification, conservative polygon inflation, and polylabel poles.

use crate::geom::convex_hull;

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct P {
    pub x: f64,
    pub y: f64,
}

impl P {
    #[inline]
    pub fn new(x: f64, y: f64) -> Self {
        Self { x, y }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct BB {
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
}

impl BB {
    #[inline]
    pub fn of(pts: &[P]) -> Self {
        let mut b = Self {
            x0: f64::INFINITY,
            y0: f64::INFINITY,
            x1: f64::NEG_INFINITY,
            y1: f64::NEG_INFINITY,
        };
        for p in pts {
            b.x0 = b.x0.min(p.x);
            b.y0 = b.y0.min(p.y);
            b.x1 = b.x1.max(p.x);
            b.y1 = b.y1.max(p.y);
        }
        b
    }

    #[inline]
    pub fn overlaps(&self, o: &Self) -> bool {
        self.x0 <= o.x1 && o.x0 <= self.x1 && self.y0 <= o.y1 && o.y0 <= self.y1
    }

    #[inline]
    pub fn w(&self) -> f64 {
        self.x1 - self.x0
    }

    #[inline]
    pub fn h(&self) -> f64 {
        self.y1 - self.y0
    }
}

#[inline]
pub fn signed_area(p: &[P]) -> f64 {
    let n = p.len();
    if n < 3 {
        return 0.0;
    }
    let mut s = 0.0;
    for i in 0..n {
        let a = p[i];
        let b = p[(i + 1) % n];
        s += a.x * b.y - b.x * a.y;
    }
    s * 0.5
}

pub fn ensure_ccw(poly: &[P]) -> Vec<P> {
    let mut v = poly.to_vec();
    if signed_area(&v) < 0.0 {
        v.reverse();
    }
    v
}

pub fn centroid(p: &[P]) -> P {
    let n = p.len();
    if n == 0 {
        return P::default();
    }
    let (mut cx, mut cy, mut a2) = (0.0, 0.0, 0.0);
    for i in 0..n {
        let a = p[i];
        let b = p[(i + 1) % n];
        let c = a.x * b.y - b.x * a.y;
        a2 += c;
        cx += (a.x + b.x) * c;
        cy += (a.y + b.y) * c;
    }
    if a2.abs() < 1e-18 {
        let inv = 1.0 / (n as f64);
        let sx: f64 = p.iter().map(|q| q.x).sum();
        let sy: f64 = p.iter().map(|q| q.y).sum();
        return P::new(sx * inv, sy * inv);
    }
    P::new(cx / (3.0 * a2), cy / (3.0 * a2))
}

pub fn convex_hull_ccw(pts: &[P]) -> Vec<P> {
    let gpts: Vec<crate::geom::Pt> = pts.iter().map(|p| crate::geom::Pt::new(p.x, p.y)).collect();
    let mut h: Vec<P> = convex_hull(&gpts)
        .into_iter()
        .map(|q| P::new(q.x, q.y))
        .collect();
    if signed_area(&h) < 0.0 {
        h.reverse();
    }
    h
}

pub fn convex_hull_area(pts: &[P]) -> f64 {
    signed_area(&convex_hull_ccw(pts)).abs()
}

#[inline]
pub fn pt_seg_dist_sq(p: P, a: P, b: P) -> f64 {
    let (abx, aby) = (b.x - a.x, b.y - a.y);
    let (apx, apy) = (p.x - a.x, p.y - a.y);
    let den = abx * abx + aby * aby;
    let t = if den <= 1e-300 {
        0.0
    } else {
        ((apx * abx + apy * aby) / den).clamp(0.0, 1.0)
    };
    let (dx, dy) = (apx - t * abx, apy - t * aby);
    dx * dx + dy * dy
}

#[inline]
pub fn pt_seg_dist(p: P, a: P, b: P) -> f64 {
    pt_seg_dist_sq(p, a, b).sqrt()
}

#[inline]
pub fn point_in_poly(p: P, poly: &[P]) -> bool {
    let n = poly.len();
    if n < 3 {
        return false;
    }
    let mut inside = false;
    let mut prev = poly[n - 1];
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
pub fn point_in_poly_or_edge(p: P, poly: &[P], tol: f64) -> bool {
    if poly.len() < 3 {
        return false;
    }
    if point_in_poly(p, poly) {
        return true;
    }
    let tol_sq = tol * tol;
    let n = poly.len();
    let mut prev = poly[n - 1];
    for &cur in poly {
        if pt_seg_dist_sq(p, prev, cur) <= tol_sq {
            return true;
        }
        prev = cur;
    }
    false
}

#[inline]
pub fn seg_intersect(a: P, b: P, c: P, d: P) -> bool {
    if a.x.max(b.x) < c.x.min(d.x)
        || c.x.max(d.x) < a.x.min(b.x)
        || a.y.max(b.y) < c.y.min(d.y)
        || c.y.max(d.y) < a.y.min(b.y)
    {
        return false;
    }
    let o = |p: P, q: P, r: P| (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
    let d1 = o(a, b, c);
    let d2 = o(a, b, d);
    let d3 = o(c, d, a);
    let d4 = o(c, d, b);
    if ((d1 > 0.0 && d2 < 0.0) || (d1 < 0.0 && d2 > 0.0))
        && ((d3 > 0.0 && d4 < 0.0) || (d3 < 0.0 && d4 > 0.0))
    {
        return true;
    }
    let on_seg = |p: P, q: P, r: P| {
        r.x >= p.x.min(q.x) - 1e-11
            && r.x <= p.x.max(q.x) + 1e-11
            && r.y >= p.y.min(q.y) - 1e-11
            && r.y <= p.y.max(q.y) + 1e-11
    };
    (d1.abs() <= 1e-11 && on_seg(a, b, c))
        || (d2.abs() <= 1e-11 && on_seg(a, b, d))
        || (d3.abs() <= 1e-11 && on_seg(c, d, a))
        || (d4.abs() <= 1e-11 && on_seg(c, d, b))
}

#[inline]
fn cross(o: P, a: P, b: P) -> f64 {
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
}

fn any_other_vertex_in_tri(v: &[P], tri: [P; 3], skip: &[usize]) -> bool {
    let bx0 = tri[0].x.min(tri[1].x).min(tri[2].x) - 1e-9;
    let bx1 = tri[0].x.max(tri[1].x).max(tri[2].x) + 1e-9;
    let by0 = tri[0].y.min(tri[1].y).min(tri[2].y) - 1e-9;
    let by1 = tri[0].y.max(tri[1].y).max(tri[2].y) + 1e-9;
    for (j, &q) in v.iter().enumerate() {
        if skip.contains(&j) {
            continue;
        }
        if q.x < bx0 || q.x > bx1 || q.y < by0 || q.y > by1 {
            continue;
        }
        if point_in_poly_or_edge(q, &tri, 1e-9) {
            return true;
        }
    }
    false
}

/// Strict outward-only polygon simplification (`P_exact subseteq P_outward`):
/// removes concave/collinear vertices and merges consecutive convex edges greedily
/// until added area would exceed `frac * area`.
pub fn simplify_outward(poly: &[P], frac: f64) -> Vec<P> {
    let mut v = ensure_ccw(poly);
    let orig_area = signed_area(&v);
    if v.len() <= 4 || orig_area <= 1e-9 || frac <= 0.0 {
        return v;
    }
    let orig_bb = BB::of(&v);
    let budget = orig_area * frac;
    let mut used = 0.0_f64;

    #[derive(Clone, Copy)]
    enum Move {
        RemoveConcave { i: usize, add: f64 },
        MergeConvex { i1: usize, i2: usize, q: P, add: f64 },
    }

    loop {
        let n = v.len();
        if n <= 4 {
            break;
        }
        let mut best: Option<(f64, Move)> = None;

        // Op A: remove concave or collinear vertex i -> triangle (a, c, b) lies strictly outside
        for i in 0..n {
            let ia = (i + n - 1) % n;
            let ib = (i + 1) % n;
            let a = v[ia];
            let c = v[i];
            let b = v[ib];
            let cr = cross(a, c, b);
            if cr > 1e-9 {
                continue;
            }
            let add = (-cr * 0.5).max(0.0);
            if used + add > budget {
                continue;
            }
            if best.is_some_and(|(ba, _)| add >= ba) {
                continue;
            }
            if a.x == b.x && a.y == b.y {
                continue;
            }
            if any_other_vertex_in_tri(&v, [a, c, b], &[ia, i, ib]) {
                continue;
            }
            let skip_edges = [(ia + n - 1) % n, ia, i, ib];
            let mut ok = true;
            for j in 0..n {
                if skip_edges.contains(&j) {
                    continue;
                }
                if seg_intersect(a, b, v[j], v[(j + 1) % n]) {
                    ok = false;
                    break;
                }
            }
            if ok {
                best = Some((add, Move::RemoveConcave { i, add }));
            }
        }

        // Op B: extend rays p0->p1 and p3->p2 across consecutive convex vertices p1, p2
        if n >= 5 {
            for i1 in 0..n {
                let i0 = (i1 + n - 1) % n;
                let i2 = (i1 + 1) % n;
                let i3 = (i1 + 2) % n;
                if i3 == i0 {
                    continue;
                }
                let (p0, p1, p2, p3) = (v[i0], v[i1], v[i2], v[i3]);
                if cross(p0, p1, p2) <= 1e-9 || cross(p1, p2, p3) <= 1e-9 {
                    continue;
                }
                let d1 = P::new(p1.x - p0.x, p1.y - p0.y);
                let d2 = P::new(p2.x - p3.x, p2.y - p3.y);
                let det = -d1.x * d2.y + d1.y * d2.x;
                if det.abs() <= 1e-9 {
                    continue;
                }
                let rx = p2.x - p1.x;
                let ry = p2.y - p1.y;
                let t = (-rx * d2.y + ry * d2.x) / det;
                let s = (d1.x * ry - d1.y * rx) / det;
                if t <= 1e-6 || s <= 1e-6 || t > 12.0 || s > 12.0 {
                    continue;
                }
                let q = P::new(p1.x + t * d1.x, p1.y + t * d1.y);
                if q.x < orig_bb.x0 - 1e-6
                    || q.x > orig_bb.x1 + 1e-6
                    || q.y < orig_bb.y0 - 1e-6
                    || q.y > orig_bb.y1 + 1e-6
                {
                    continue;
                }
                let tri_cr = cross(p1, q, p2);
                if tri_cr <= 1e-9 {
                    continue;
                }
                let add = tri_cr * 0.5;
                if used + add > budget {
                    continue;
                }
                if best.is_some_and(|(ba, _)| add >= ba) {
                    continue;
                }
                if any_other_vertex_in_tri(&v, [p1, q, p2], &[i1, i2]) {
                    continue;
                }
                let skip_edges = [i0, i1, i2];
                let mut ok = true;
                for j in 0..n {
                    if skip_edges.contains(&j) {
                        continue;
                    }
                    let e0 = v[j];
                    let e1 = v[(j + 1) % n];
                    // Non-adjacent edges (p0-q includes p1-q, q-p3 includes q-p2); skip touching p0/p3
                    if j == (i0 + n - 1) % n {
                        if seg_intersect(p1, q, e0, e1) || seg_intersect(q, p2, e0, e1) {
                            ok = false;
                            break;
                        }
                    } else if j == i3 {
                        if seg_intersect(p1, q, e0, e1) || seg_intersect(q, p2, e0, e1) {
                            ok = false;
                            break;
                        }
                    } else if seg_intersect(p0, q, e0, e1) || seg_intersect(q, p3, e0, e1) {
                        ok = false;
                        break;
                    }
                }
                if ok {
                    best = Some((add, Move::MergeConvex { i1, i2, q, add }));
                }
            }
        }

        match best {
            Some((_, Move::RemoveConcave { i, add })) => {
                used += add;
                v.remove(i);
            }
            Some((_, Move::MergeConvex { i1, i2, q, add })) => {
                used += add;
                v[i1] = q;
                v.remove(i2);
            }
            None => break,
        }
    }
    v
}

fn dist_boundary(p: P, poly: &[P]) -> f64 {
    let n = poly.len();
    let mut m = f64::INFINITY;
    for i in 0..n {
        m = m.min(pt_seg_dist(p, poly[i], poly[(i + 1) % n]));
    }
    m
}

/// Generate inscribed poles (`<= 64`, `>= 16 && > 80%`, `>= 8 && > 90%`).
/// Guarantees non-empty output even for thin `< 1 mm` strips so `poles[0]` never panics.
pub fn poles(poly: &[P]) -> Vec<(P, f64)> {
    let n = poly.len();
    if n < 3 {
        return Vec::new();
    }
    let bb = BB::of(poly);
    let area = signed_area(poly).abs();
    let g = 70usize;
    let mut cand: Vec<(P, f64)> = Vec::new();
    for iy in 0..g {
        for ix in 0..g {
            let p = P::new(
                bb.x0 + ((ix as f64 + 0.5) / g as f64) * bb.w(),
                bb.y0 + ((iy as f64 + 0.5) / g as f64) * bb.h(),
            );
            if point_in_poly(p, poly) {
                cand.push((p, dist_boundary(p, poly)));
            }
        }
    }

    // Thin-strip fallback: probe slightly inward from edge midpoints
    if cand.is_empty() {
        for i in 0..n {
            let a = poly[i];
            let b = poly[(i + 1) % n];
            let (dx, dy) = (b.x - a.x, b.y - a.y);
            let len = dx.hypot(dy);
            if len > 1e-9 {
                let (nx, ny) = (-dy / len, dx / len);
                for &eps in &[1e-3, 1e-2, 0.08, 0.25] {
                    for sgn in [1.0, -1.0] {
                        let p = P::new(0.5 * (a.x + b.x) + sgn * eps * nx, 0.5 * (a.y + b.y) + sgn * eps * ny);
                        if point_in_poly(p, poly) {
                            cand.push((p, dist_boundary(p, poly)));
                        }
                    }
                }
            }
        }
    }

    let mut out: Vec<(P, f64)> = Vec::new();
    let mut covered = 0.0;
    let score = |p: P, db: f64, out: &[(P, f64)]| -> f64 {
        let mut r = db;
        for &(c, rc) in out {
            r = r.min(((p.x - c.x).powi(2) + (p.y - c.y).powi(2)).sqrt() - rc);
        }
        r
    };

    loop {
        let count = out.len();
        if count >= 64
            || (area > 0.0 && count >= 16 && covered / area > 0.8)
            || (area > 0.0 && count >= 8 && covered / area > 0.9)
        {
            break;
        }
        let mut best = (P::default(), 0.0);
        for &(p, db) in &cand {
            let r = score(p, db, &out);
            if r > best.1 {
                best = (p, r);
            }
        }
        let min_r = if out.is_empty() { 1e-4 } else { 0.5 };
        if best.1 <= min_r {
            break;
        }
        let mut step = (bb.w().max(bb.h()) / g as f64) * 0.5;
        let (mut p, mut r) = best;
        while step > 0.01 {
            let mut moved = false;
            for (dx, dy) in [(step, 0.0), (-step, 0.0), (0.0, step), (0.0, -step)] {
                let q = P::new(p.x + dx, p.y + dy);
                if point_in_poly(q, poly) {
                    let rq = score(q, dist_boundary(q, poly), &out);
                    if rq > r {
                        p = q;
                        r = rq;
                        moved = true;
                    }
                }
            }
            if !moved {
                step *= 0.5;
            }
        }
        covered += std::f64::consts::PI * r * r;
        out.push((p, r));
    }

    if out.is_empty() {
        let c = centroid(poly);
        out.push((c, dist_boundary(c, poly).max(1e-6)));
    }
    out
}
