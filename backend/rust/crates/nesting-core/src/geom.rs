use std::f64::consts::{PI, TAU};

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Pt {
    pub x: f64,
    pub y: f64,
}

impl Pt {
    #[inline]
    pub const fn new(x: f64, y: f64) -> Self {
        Self { x, y }
    }

    #[inline]
    pub fn dist_sq(self, other: Self) -> f64 {
        let dx = self.x - other.x;
        let dy = self.y - other.y;
        dx * dx + dy * dy
    }

    #[inline]
    pub fn dist(self, other: Self) -> f64 {
        self.dist_sq(other).sqrt()
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Aabb {
    pub min_x: f64,
    pub min_y: f64,
    pub max_x: f64,
    pub max_y: f64,
}

impl Aabb {
    #[inline]
    pub fn expand(self, margin: f64) -> Self {
        Self {
            min_x: self.min_x - margin,
            min_y: self.min_y - margin,
            max_x: self.max_x + margin,
            max_y: self.max_y + margin,
        }
    }

    #[inline]
    pub fn overlaps(self, other: Self) -> bool {
        self.min_x <= other.max_x
            && self.max_x >= other.min_x
            && self.min_y <= other.max_y
            && self.max_y >= other.min_y
    }

    #[inline]
    pub fn width(self) -> f64 {
        self.max_x - self.min_x
    }

    #[inline]
    pub fn height(self) -> f64 {
        self.max_y - self.min_y
    }
}

/// Signed shoelace area (positive for CCW polygons).
pub fn signed_area(pts: &[Pt]) -> f64 {
    let n = pts.len();
    if n < 3 {
        return 0.0;
    }
    let mut sum = 0.0;
    let mut prev = pts[n - 1];
    for &cur in pts {
        sum += prev.x * cur.y - cur.x * prev.y;
        prev = cur;
    }
    0.5 * sum
}

/// Polygon centroid via shoelace formula. Falls back to vertex mean if degenerate.
pub fn centroid(pts: &[Pt]) -> Pt {
    let n = pts.len();
    if n == 0 {
        return Pt::new(0.0, 0.0);
    }
    let mut cross_sum = 0.0;
    let mut cx = 0.0;
    let mut cy = 0.0;
    let mut prev = pts[n - 1];
    for &cur in pts {
        let c = prev.x * cur.y - cur.x * prev.y;
        cross_sum += c;
        cx += (prev.x + cur.x) * c;
        cy += (prev.y + cur.y) * c;
        prev = cur;
    }
    let a = 0.5 * cross_sum;
    if a.abs() < 1e-18 {
        let sx: f64 = pts.iter().map(|p| p.x).sum();
        let sy: f64 = pts.iter().map(|p| p.y).sum();
        return Pt::new(sx / n as f64, sy / n as f64);
    }
    Pt::new(cx / (6.0 * a), cy / (6.0 * a))
}

/// Rotate local points by `angle` and translate by `(cx, cy)` into reusable `out` buffer.
#[inline]
pub fn transform_points(local: &[Pt], angle: f64, cx: f64, cy: f64, out: &mut Vec<Pt>) {
    out.clear();
    out.reserve(local.len());
    let (s, c) = angle.sin_cos();
    for &p in local {
        out.push(Pt::new(c * p.x - s * p.y + cx, s * p.x + c * p.y + cy));
    }
}

#[inline]
pub fn compute_aabb(pts: &[Pt]) -> Aabb {
    if pts.is_empty() {
        return Aabb::default();
    }
    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;
    for &p in pts {
        if p.x < min_x {
            min_x = p.x;
        }
        if p.x > max_x {
            max_x = p.x;
        }
        if p.y < min_y {
            min_y = p.y;
        }
        if p.y > max_y {
            max_y = p.y;
        }
    }
    Aabb {
        min_x,
        min_y,
        max_x,
        max_y,
    }
}

/// Squared Euclidean distance from point `p` to segment `a -> b`, plus closest point on segment.
#[inline]
pub fn point_segment_dist_sq(p: Pt, a: Pt, b: Pt) -> (f64, Pt) {
    let abx = b.x - a.x;
    let aby = b.y - a.y;
    let apx = p.x - a.x;
    let apy = p.y - a.y;
    let denom = abx * abx + aby * aby;
    if denom <= 1e-24 {
        return (apx * apx + apy * apy, a);
    }
    let t = ((apx * abx + apy * aby) / denom).clamp(0.0, 1.0);
    let q = Pt::new(a.x + t * abx, a.y + t * aby);
    let dx = p.x - q.x;
    let dy = p.y - q.y;
    (dx * dx + dy * dy, q)
}

#[inline]
fn orient2d(p: Pt, q: Pt, r: Pt) -> f64 {
    (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)
}

#[inline]
fn on_segment(p: Pt, a: Pt, b: Pt, eps: f64) -> bool {
    p.x >= a.x.min(b.x) - eps
        && p.x <= a.x.max(b.x) + eps
        && p.y >= a.y.min(b.y) - eps
        && p.y <= a.y.max(b.y) + eps
}

/// True if closed segments `[a0, a1]` and `[b0, b1]` intersect (proper crossing, endpoint touch, or collinear overlap).
#[inline]
pub fn segments_intersect(a0: Pt, a1: Pt, b0: Pt, b1: Pt) -> bool {
    if a0.x.max(a1.x) < b0.x.min(b1.x)
        || b0.x.max(b1.x) < a0.x.min(a1.x)
        || a0.y.max(a1.y) < b0.y.min(b1.y)
        || b0.y.max(b1.y) < a0.y.min(a1.y)
    {
        return false;
    }
    let o1 = orient2d(a0, a1, b0);
    let o2 = orient2d(a0, a1, b1);
    let o3 = orient2d(b0, b1, a0);
    let o4 = orient2d(b0, b1, a1);

    if ((o1 > 0.0 && o2 < 0.0) || (o1 < 0.0 && o2 > 0.0))
        && ((o3 > 0.0 && o4 < 0.0) || (o3 < 0.0 && o4 > 0.0))
    {
        return true;
    }

    let la_sq = a0.dist_sq(a1).max(1e-12);
    let lb_sq = b0.dist_sq(b1).max(1e-12);
    let eps_sq = 1e-22 * la_sq * lb_sq;
    (o1 * o1 <= eps_sq && on_segment(b0, a0, a1, 1e-9))
        || (o2 * o2 <= eps_sq && on_segment(b1, a0, a1, 1e-9))
        || (o3 * o3 <= eps_sq && on_segment(a0, b0, b1, 1e-9))
        || (o4 * o4 <= eps_sq && on_segment(a1, b0, b1, 1e-9))
}

/// Ray casting point-in-polygon test along +x.
#[inline]
pub fn point_in_polygon(p: Pt, poly: &[Pt]) -> bool {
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

/// Remove redundant collinear interior vertices while preserving polygon shape and >= 3 vertices.
pub fn remove_collinear(pts: &[Pt]) -> Vec<Pt> {
    // Collapse repeated vertices first. The pass below treats a zero-length edge as removable
    // for both of its endpoints, so a doubled corner would otherwise disappear entirely.
    let mut cur: Vec<Pt> = Vec::with_capacity(pts.len());
    for &p in pts {
        if cur.last().is_none_or(|q| (q.x - p.x).hypot(q.y - p.y) > 1e-9) {
            cur.push(p);
        }
    }
    while cur.len() > 1 {
        let (f, l) = (cur[0], cur[cur.len() - 1]);
        if (f.x - l.x).hypot(f.y - l.y) > 1e-9 {
            break;
        }
        cur.pop();
    }
    if cur.len() < 3 {
        return pts.to_vec();
    }
    if cur.len() == 3 {
        return cur;
    }
    loop {
        if cur.len() <= 3 {
            break;
        }
        let n = cur.len();
        let mut next = Vec::with_capacity(n);
        let mut removed = false;
        for i in 0..n {
            let a = cur[(i + n - 1) % n];
            let b = cur[i];
            let c = cur[(i + 1) % n];
            let abx = b.x - a.x;
            let aby = b.y - a.y;
            let bcx = c.x - b.x;
            let bcy = c.y - b.y;
            let cross = abx * bcy - aby * bcx;
            let dot = abx * bcx + aby * bcy;
            let len_scale = (abx * abx + aby * aby).sqrt() * (bcx * bcx + bcy * bcy).sqrt();
            if len_scale < 1e-18 || (cross.abs() <= 1e-9 * len_scale && dot > 0.0) {
                removed = true;
            } else {
                next.push(b);
            }
        }
        if !removed || next.len() < 3 {
            if next.len() >= 3 {
                cur = next;
            }
            break;
        }
        cur = next;
    }
    cur
}

/// Convex hull using Andrew's monotone chain (CCW, without repeated endpoint).
pub fn convex_hull(pts: &[Pt]) -> Vec<Pt> {
    let mut sorted = pts.to_vec();
    sorted.sort_by(|a, b| {
        a.x.total_cmp(&b.x).then_with(|| a.y.total_cmp(&b.y))
    });
    sorted.dedup_by(|a, b| a.dist_sq(*b) < 1e-18);
    if sorted.len() <= 2 {
        return sorted;
    }
    let mut hull: Vec<Pt> = Vec::with_capacity(sorted.len() * 2);
    for &p in &sorted {
        while hull.len() >= 2 && orient2d(hull[hull.len() - 2], hull[hull.len() - 1], p) <= 0.0 {
            hull.pop();
        }
        hull.push(p);
    }
    let lower_len = hull.len();
    for &p in sorted.iter().rev().skip(1) {
        while hull.len() > lower_len
            && orient2d(hull[hull.len() - 2], hull[hull.len() - 1], p) <= 0.0
        {
            hull.pop();
        }
        hull.push(p);
    }
    hull.pop();
    hull
}

/// Candidate angles in `[0, 2π)`: hull-edge alignments + 5-degree grid, sorted & deduplicated.
pub fn candidate_angles(pts: &[Pt]) -> Vec<f64> {
    let mut angs: Vec<f64> = (0..72).map(|k| (k as f64) * 5.0_f64.to_radians()).collect();
    let hull = convex_hull(pts);
    if hull.len() >= 2 {
        let m = hull.len();
        for i in 0..m {
            let p0 = hull[i];
            let p1 = hull[(i + 1) % m];
            let dx = p1.x - p0.x;
            let dy = p1.y - p0.y;
            if dx * dx + dy * dy > 1e-12 {
                let a = -dy.atan2(dx);
                for q in 0..4 {
                    angs.push((a + (q as f64) * (PI * 0.5)).rem_euclid(TAU));
                }
            }
        }
    }
    angs.sort_by(f64::total_cmp);
    let mut out: Vec<f64> = Vec::with_capacity(angs.len());
    for a in angs {
        let norm = a.rem_euclid(TAU);
        if norm >= TAU - 1e-9 {
            continue;
        }
        if out.last().is_none_or(|&prev| norm - prev > 1e-7) {
            out.push(norm);
        }
    }
    if out.is_empty() {
        out.push(0.0);
    }
    out
}

/// Minimum distance from `p` to boundary of `poly`.
pub fn min_boundary_dist(p: Pt, poly: &[Pt]) -> f64 {
    let n = poly.len();
    if n < 2 {
        return 0.0;
    }
    let mut best_sq = f64::INFINITY;
    let mut prev = poly[n - 1];
    for &cur in poly {
        let (d_sq, _) = point_segment_dist_sq(p, prev, cur);
        if d_sq < best_sq {
            best_sq = d_sq;
        }
        prev = cur;
    }
    best_sq.sqrt()
}

fn rdp_open_chain_idx(chain: &[Pt], eps: f64) -> Vec<usize> {
    let n = chain.len();
    if n <= 2 {
        return (0..n).collect();
    }
    let eps_sq = eps * eps;
    let mut keep = vec![false; n];
    keep[0] = true;
    keep[n - 1] = true;
    let mut stack = Vec::with_capacity(32);
    stack.push((0usize, n - 1));
    while let Some((l, r)) = stack.pop() {
        if r <= l + 1 {
            continue;
        }
        let a = chain[l];
        let b = chain[r];
        let mut max_sq = -1.0_f64;
        let mut best_i = l;
        for (i, &p) in chain.iter().enumerate().take(r).skip(l + 1) {
            let (d_sq, _) = point_segment_dist_sq(p, a, b);
            if d_sq > max_sq {
                max_sq = d_sq;
                best_i = i;
            }
        }
        if max_sq > eps_sq && best_i > l && best_i < r {
            keep[best_i] = true;
            stack.push((l, best_i));
            stack.push((best_i, r));
        }
    }
    (0..n).filter(|&i| keep[i]).collect()
}

/// Closed-loop Ramer-Douglas-Peucker simplification keeping `3..=max_verts` vertices in CCW order.
/// Returns `(simplified_poly, conservative_chord_deviation_bound)`.
pub fn simplify_polygon_rdp(pts: &[Pt], max_verts: usize) -> (Vec<Pt>, f64) {
    let n = pts.len();
    let cap = max_verts.max(3);
    if n <= cap {
        return (pts.to_vec(), 0.0);
    }

    // Split loop cleanly across farthest antipodal vertex pair
    let mut best_d2 = -1.0_f64;
    let mut i0 = 0usize;
    let mut i1 = n / 2;
    for i in 0..n {
        for j in (i + 1)..n {
            let d2 = pts[i].dist_sq(pts[j]);
            if d2 > best_d2 {
                best_d2 = d2;
                i0 = i;
                i1 = j;
            }
        }
    }
    if best_d2 <= 1e-18 {
        return (pts.to_vec(), 0.0);
    }

    let c1: Vec<Pt> = pts[i0..=i1].to_vec();
    let mut c2: Vec<Pt> = Vec::with_capacity(n - i1 + i0 + 1);
    c2.extend_from_slice(&pts[i1..n]);
    c2.extend_from_slice(&pts[0..=i0]);

    let run_closed = |eps: f64| -> (Vec<Pt>, Vec<usize>) {
        let k1 = rdp_open_chain_idx(&c1, eps);
        let k2 = rdp_open_chain_idx(&c2, eps);
        let mut res = Vec::with_capacity(k1.len() + k2.len());
        let mut idxs = Vec::with_capacity(k1.len() + k2.len());
        for &li in &k1[..k1.len().saturating_sub(1)] {
            idxs.push(i0 + li);
            res.push(c1[li]);
        }
        for &li in &k2[..k2.len().saturating_sub(1)] {
            idxs.push((i1 + li) % n);
            res.push(c2[li]);
        }
        (res, idxs)
    };

    let mut lo = 0.0_f64;
    let mut hi = best_d2.sqrt() * 0.6;
    let mut best_poly: Option<(Vec<Pt>, Vec<usize>)> = None;
    for _ in 0..28 {
        let mid = 0.5 * (lo + hi);
        let cand = run_closed(mid);
        if cand.0.len() <= cap && cand.0.len() >= 3 && signed_area(&cand.0) > 1e-6 {
            best_poly = Some(cand);
            hi = mid;
        } else if cand.0.len() > cap {
            lo = mid;
        } else {
            hi = mid;
        }
    }

    let (mut proxy, mut kept_idxs) = match best_poly {
        Some(p) => p,
        None => {
            // Greedy distortion-minimizing fallback keeping valid CCW orientation
            let mut cur: Vec<(usize, Pt)> = pts.iter().copied().enumerate().collect();
            while cur.len() > cap {
                let m = cur.len();
                let mut rem_idx: Option<(f64, usize)> = None;
                for i in 0..m {
                    let prev = cur[(i + m - 1) % m].1;
                    let next = cur[(i + 1) % m].1;
                    let (d_sq, _) = point_segment_dist_sq(cur[i].1, prev, next);
                    if rem_idx.is_none_or(|(bd, _)| d_sq < bd) {
                        rem_idx = Some((d_sq, i));
                    }
                }
                let Some((_, idx)) = rem_idx else {
                    break;
                };
                let mut trial = cur.clone();
                trial.remove(idx);
                let trial_pts: Vec<Pt> = trial.iter().map(|x| x.1).collect();
                if trial_pts.len() < 3 || signed_area(&trial_pts) <= 1e-6 {
                    break;
                }
                cur = trial;
            }
            (
                cur.iter().map(|x| x.1).collect(),
                cur.iter().map(|x| x.0).collect(),
            )
        }
    };

    if proxy.len() < 3 || signed_area(&proxy) <= 1e-6 {
        proxy = pts.to_vec();
        kept_idxs = (0..n).collect();
    }
    let m = kept_idxs.len();
    let mut chord_err = 0.0_f64;
    if proxy.len() < pts.len() && m >= 3 {
        for k in 0..m {
            let a_i = kept_idxs[k];
            let b_i = kept_idxs[(k + 1) % m];
            let a = proxy[k];
            let b = proxy[(k + 1) % m];
            let mut cur = (a_i + 1) % n;
            while cur != b_i {
                let (d_sq, _) = point_segment_dist_sq(pts[cur], a, b);
                chord_err = chord_err.max(d_sq.sqrt());
                cur = (cur + 1) % n;
            }
        }
    }
    let err = if proxy.len() < pts.len() {
        chord_err + 0.05
    } else {
        0.0
    };
    (proxy, err)
}

/// Approximate Pole of Inaccessibility: `(center, max_inscribed_radius)` strictly inside polygon.
pub fn pole_of_inaccessibility(poly: &[Pt]) -> (Pt, f64) {
    let box_b = compute_aabb(poly);
    let w = box_b.width();
    let h = box_b.height();
    let mut best_p = centroid(poly);
    let mut best_d = if point_in_polygon(best_p, poly) {
        min_boundary_dist(best_p, poly)
    } else {
        -min_boundary_dist(best_p, poly)
    };

    if w <= 1e-9 || h <= 1e-9 {
        return (best_p, best_d.max(0.0));
    }

    let grid = 16usize;
    let mut cell_w = w / grid as f64;
    let mut cell_h = h / grid as f64;
    for ix in 0..grid {
        for iy in 0..grid {
            let p = Pt::new(
                box_b.min_x + (ix as f64 + 0.5) * cell_w,
                box_b.min_y + (iy as f64 + 0.5) * cell_h,
            );
            let inside = point_in_polygon(p, poly);
            let d = min_boundary_dist(p, poly);
            let signed = if inside { d } else { -d };
            if signed > best_d {
                best_d = signed;
                best_p = p;
            }
        }
    }

    // 3 refinement rounds around current best
    for _ in 0..3 {
        cell_w *= 0.5;
        cell_h *= 0.5;
        let center = best_p;
        for dx in -2..=2 {
            for dy in -2..=2 {
                let p = Pt::new(
                    center.x + (dx as f64) * 0.5 * cell_w,
                    center.y + (dy as f64) * 0.5 * cell_h,
                );
                let inside = point_in_polygon(p, poly);
                let d = min_boundary_dist(p, poly);
                let signed = if inside { d } else { -d };
                if signed > best_d {
                    best_d = signed;
                    best_p = p;
                }
            }
        }
    }

    if best_d <= 0.0 {
        // Fallback for very thin polygons: probe slightly inward from edge midpoints
        let n = poly.len();
        for i in 0..n {
            let a = poly[i];
            let b = poly[(i + 1) % n];
            let dx = b.x - a.x;
            let dy = b.y - a.y;
            let len = (dx * dx + dy * dy).sqrt();
            if len > 1e-9 {
                let nx = -dy / len;
                let ny = dx / len;
                for eps in [1e-3, 1e-2, 0.1, 0.5] {
                    let p = Pt::new(0.5 * (a.x + b.x) + nx * eps, 0.5 * (a.y + b.y) + ny * eps);
                    if point_in_polygon(p, poly) {
                        let d = min_boundary_dist(p, poly);
                        if d > best_d {
                            best_d = d;
                            best_p = p;
                        }
                    }
                }
            }
        }
    }

    (best_p, best_d.max(0.0))
}

#[cfg(test)]
mod tests {
    #[test]
    fn remove_collinear_keeps_corner_when_vertex_is_repeated() {
        let rect = [
            Pt::new(0.0, 0.0),
            Pt::new(100.0, 0.0),
            Pt::new(100.0, 0.0),
            Pt::new(100.0, 60.0),
            Pt::new(0.0, 60.0),
        ];
        let out = remove_collinear(&rect);
        assert_eq!(out.len(), 4);
        assert!((signed_area(&out).abs() - 6000.0).abs() < 1e-9);
        // Repeated first/last vertex as well.
        let closed = [
            Pt::new(0.0, 0.0),
            Pt::new(100.0, 0.0),
            Pt::new(100.0, 60.0),
            Pt::new(0.0, 60.0),
            Pt::new(0.0, 0.0),
        ];
        assert_eq!(remove_collinear(&closed).len(), 4);
    }

    use super::*;

    #[test]
    fn test_centroid_and_transform_rigid() {
        let rect = [
            Pt::new(10.0, 20.0),
            Pt::new(70.0, 20.0),
            Pt::new(70.0, 100.0),
            Pt::new(40.0, 100.0),
            Pt::new(10.0, 100.0),
        ];
        let g = centroid(&rect);
        assert!((g.x - 40.0).abs() < 1e-9);
        assert!((g.y - 60.0).abs() < 1e-9);

        let local: Vec<Pt> = rect.iter().map(|&p| Pt::new(p.x - g.x, p.y - g.y)).collect();
        let mut out = Vec::new();
        transform_points(&local, 1.37, 500.0, 300.0, &mut out);
        assert!((signed_area(&out) - signed_area(&rect)).abs() < 1e-9);
        let g2 = centroid(&out);
        assert!((g2.x - 500.0).abs() < 1e-9 && (g2.y - 300.0).abs() < 1e-9);
    }

    #[test]
    fn test_collinear_and_candidate_angles() {
        let rect = [
            Pt::new(0.0, 0.0),
            Pt::new(30.0, 0.0),
            Pt::new(60.0, 0.0),
            Pt::new(60.0, 80.0),
            Pt::new(0.0, 80.0),
        ];
        let clean = remove_collinear(&rect);
        assert_eq!(clean.len(), 4);
        let angs = candidate_angles(&clean);
        for target in [0.0, PI * 0.5, PI, 1.5 * PI] {
            assert!(angs.iter().any(|&a| (a - target).abs() < 1e-7));
        }
    }

    #[test]
    fn test_poi_inside_l_shape() {
        let ell = [
            Pt::new(0.0, 0.0),
            Pt::new(100.0, 0.0),
            Pt::new(100.0, 20.0),
            Pt::new(20.0, 20.0),
            Pt::new(20.0, 100.0),
            Pt::new(0.0, 100.0),
        ];
        let (p, r) = pole_of_inaccessibility(&ell);
        assert!(point_in_polygon(p, &ell));
        assert!(r >= 9.0);
    }

    #[test]
    fn test_simplify_polygon_rdp_preserves_shape_and_handles_small() {
        let mut curved = Vec::new();
        for k in 0..64 {
            let a = std::f64::consts::TAU * (k as f64) / 64.0;
            let r = if k % 32 < 16 { 100.0 } else { 65.0 };
            curved.push(Pt::new(r * a.cos(), r * a.sin()));
        }
        let (proxy, err) = simplify_polygon_rdp(&curved, 18);
        assert!(proxy.len() <= 18 && proxy.len() >= 3);
        assert!(signed_area(&proxy) > 0.0);
        assert!(err.is_finite() && err >= 0.0 && err < 40.0);

        let tri = [Pt::new(0.0, 0.0), Pt::new(100.0, 0.0), Pt::new(0.0, 100.0)];
        let (p_tri, e_tri) = simplify_polygon_rdp(&tri, 18);
        assert_eq!(p_tri.len(), 3);
        assert_eq!(e_tri, 0.0);
    }
}
