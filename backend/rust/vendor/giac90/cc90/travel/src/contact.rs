use crate::parts::V;
use i_float::int::point::IntPoint as P;
use i_overlay::core::{
    fill_rule::FillRule,
    overlay::{Overlay, ShapeType},
    overlay_rule::OverlayRule,
};
pub static SPENT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
pub static MADE: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
const UNITS: f64 = 10000.;
pub const GAP: f64 = 0.012;
#[derive(Debug, Clone, Copy)]
struct Segment {
    a: V,
    b: V,
    dx: f64,
    dy: f64,
    inv: f64,
}
pub struct Contact {
    segs: Vec<Segment>,
}
fn cross(a: P, b: P, c: P) -> i64 {
    (b.x - a.x) as i64 * (c.y - a.y) as i64 - (b.y - a.y) as i64 * (c.x - a.x) as i64
}
fn hull(p: &mut Vec<P>, h: &mut Vec<P>) {
    p.sort_unstable_by_key(|r| (r.x, r.y));
    p.dedup();
    h.clear();
    for &r in p.iter() {
        while h.len() > 1 && cross(h[h.len() - 2], h[h.len() - 1], r) <= 0 {
            h.pop();
        }
        h.push(r);
    }
    let n = h.len();
    for &r in p.iter().rev().skip(1) {
        while h.len() > n && cross(h[h.len() - 2], h[h.len() - 1], r) <= 0 {
            h.pop();
        }
        h.push(r);
    }
    h.pop();
}
impl Contact {
    pub fn make(a: &[Vec<V>], b: &[Vec<V>], s: f64) -> Self {
        let t = std::time::Instant::now();
        let c = Self::build(a, b, s);
        SPENT.fetch_add(t.elapsed().as_micros() as u64, std::sync::atomic::Ordering::Relaxed);
        MADE.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        c
    }
    fn build(a: &[Vec<V>], b: &[Vec<V>], s: f64) -> Self {
        let mut leaves = vec![];
        let mut pts = vec![];
        let mut poly = vec![];
        for x in a {
            for y in b {
                pts.clear();
                for p in x {
                    for q in y {
                        pts.push(P::new(
                            ((p[0] - s * q[0]) * UNITS).round() as i32,
                            ((p[1] - s * q[1]) * UNITS).round() as i32,
                        ));
                    }
                }
                hull(&mut pts, &mut poly);
                if poly.len() >= 3 {
                    leaves.push(poly.clone());
                }
            }
        }
        fn merge(a: &[Vec<P>]) -> Vec<Vec<Vec<P>>> {
            if a.len() <= 6 {
                let mut all = Overlay::new(16 * a.len());
                all.add_contours(a, ShapeType::Subject);
                all.overlay(OverlayRule::Subject, FillRule::NonZero)
            } else {
                let (p, q) = a.split_at(a.len() / 2);
                Overlay::with_shapes(&merge(p), &merge(q))
                    .overlay(OverlayRule::Union, FillRule::NonZero)
            }
        }
        let shape = merge(&leaves);
        let mut segs = vec![];
        let unpack = |r: P| [r.x as f64 / UNITS, r.y as f64 / UNITS];
        for ring in shape.iter().flatten() {
            let mut a = unpack(*ring.last().unwrap());
            for &p in ring {
                let b = unpack(p);
                let dx = b[0] - a[0];
                let dy = b[1] - a[1];
                if dx * dx + dy * dy > 0. {
                    segs.push(Segment {
                        a,
                        b,
                        dx,
                        dy,
                        inv: 1. / (dx * dx + dy * dy),
                    });
                }
                a = b;
            }
        }
        assert!(!segs.is_empty());
        Self { segs }
    }
    /// End points of all edges, for the file of `Job::prepare`.
    pub fn dump(&self) -> Vec<f64> {
        self.segs.iter().flat_map(|s| [s.a[0], s.a[1], s.b[0], s.b[1]]).collect()
    }
    pub fn restore(v: &[f64]) -> Self {
        let edge = |q: &[f64]| {
            let (dx, dy) = (q[2] - q[0], q[3] - q[1]);
            Segment { a: [q[0], q[1]], b: [q[2], q[3]], dx, dy, inv: 1. / (dx * dx + dy * dy) }
        };
        Self { segs: v.chunks_exact(4).map(edge).collect() }
    }
    pub fn penalty(&self, x: f64, y: f64) -> (f64, V) {
        Self::distance(&self.segs, x, y)
    }

    #[inline]
    fn distance(segs: &[Segment], x: f64, y: f64) -> (f64, V) {
        // Eight at a time without branches, so that the compiler can use wide registers.
        const N: usize = 8;
        let mut best = [f64::MAX; N];
        let mut which = [0f64; N];
        let mut cross = [0u64; N];
        let (blocks, rest) = segs.as_chunks::<N>();
        for (b, block) in blocks.iter().enumerate() {
            let mut q = [0.; N];
            for k in 0..N {
                let s = &block[k];
                let (px, py) = (x - s.a[0], y - s.a[1]);
                cross[k] ^= ((s.a[1] > y) != (s.b[1] > y)) as u64 & ((s.dx * py > px * s.dy) == (s.dy > 0.)) as u64;
                let t = ((px * s.dx + py * s.dy) * s.inv).max(0.).min(1.);
                let (dx, dy) = (px - t * s.dx, py - t * s.dy);
                q[k] = dx * dx + dy * dy;
            }
            for k in 0..N {
                let less = q[k] < best[k];
                best[k] = if less { q[k] } else { best[k] };
                which[k] = if less { b as f64 } else { which[k] };
            }
        }
        let mut inside = cross.iter().fold(0, |a, b| a ^ b) == 1;
        let (mut d, mut at) = (f64::MAX, 0);
        for k in 0..N {
            if best[k] < d {
                (d, at) = (best[k], which[k] as usize * N + k);
            }
        }
        let foot = |s: &Segment| {
            let (px, py) = (x - s.a[0], y - s.a[1]);
            let t = ((px * s.dx + py * s.dy) * s.inv).clamp(0., 1.);
            (px - t * s.dx, py - t * s.dy)
        };
        for (k, s) in rest.iter().enumerate() {
            let (px, py) = (x - s.a[0], y - s.a[1]);
            inside ^= (s.a[1] > y) != (s.b[1] > y) && ((s.dx * py > px * s.dy) == (s.dy > 0.));
            let (dx, dy) = foot(s);
            if dx * dx + dy * dy < d {
                (d, at) = (dx * dx + dy * dy, blocks.len() * N + k);
            }
        }
        if !inside && d >= GAP * GAP {
            return (0., [0., 0.]);
        }
        if d < 1e-22 {
            return (0.5 * GAP * GAP, [GAP, 0.]);
        }
        let (u, v) = foot(&segs[at]);
        let r = d.sqrt();
        let h = if inside { r + GAP } else { r - GAP };
        let t = h / r;
        (0.5 * h * h, [t * u, t * v])
    }
}

// A displacement of at most R changes the distance to any segment by at most R.
// Keep all possible nearest edges and every edge that can cross a ray to the right.
#[derive(Default)]
pub struct Local {
    center: V,
    edges: Vec<Segment>,
}
impl Local {
    #[inline]
    pub fn penalty(&mut self, contact: &Contact, x: f64, y: f64) -> (f64, V) {
        const R: f64 = 9.0;
        if contact.segs.len() <= 12 {
            return contact.penalty(x, y);
        }
        if self.edges.is_empty()
            || (self.center[0] - x).powi(2) + (self.center[1] - y).powi(2) > R * R
        {
            self.center = [x, y];
            self.edges.clear();
            let mut limit = f64::INFINITY;
            for s in &contact.segs {
                let u = x - s.a[0];
                let v = y - s.a[1];
                let t = ((u * s.dx + v * s.dy) * s.inv).clamp(0., 1.);
                limit = limit.min((u - t * s.dx).powi(2) + (v - t * s.dy).powi(2));
            }
            let near = (limit.sqrt() + 2. * R + 1e-8).powi(2);
            for s in &contact.segs {
                let dx = (s.a[0].min(s.b[0]) - x).max(x - s.a[0].max(s.b[0])).max(0.);
                let dy = (s.a[1].min(s.b[1]) - y).max(y - s.a[1].max(s.b[1])).max(0.);
                if dx * dx + dy * dy <= near || (dy <= R && s.a[0].max(s.b[0]) >= x - R) {
                    self.edges.push(*s)
                }
            }
        }
        Contact::distance(&self.edges, x, y)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rect_contact_and_gradient() {
        let r = vec![vec![[-2., -1.], [2., -1.], [2., 1.], [-2., 1.]]];
        for z in [-1., 1.] {
            let c = Contact::make(&r, &r, z);
            assert_eq!(c.penalty(4.1, 0.).0, 0.);
            let (e, g) = c.penalty(3.8, 0.2);
            assert!((e - 0.5 * (0.2 + GAP).powi(2)).abs() < 1e-9);
            assert!((g[0] + 0.2 + GAP).abs() < 1e-8 && g[1].abs() < 1e-9);
        }
    }
    #[test]
    fn swapped_pair_is_the_same_outline() {
        let a = crate::parts::convex_parts(&[[0., 0.], [5., 0.], [5., 1.], [1., 1.], [1., 5.], [0., 5.]]).unwrap();
        let b = crate::parts::convex_parts(&[[-2., 0.], [3., -1.], [2., 4.]]).unwrap();
        for s in [1., -1.] {
            let c = Contact::make(&b, &a, s);
            let d = Contact::restore(&Contact::make(&a, &b, s).dump().iter().map(|x| -s * x).collect::<Vec<_>>());
            for i in 0..900 {
                let (x, y) = ((i % 30) as f64 * 0.51 - 8., (i / 30) as f64 * 0.47 - 7.);
                assert!((c.penalty(x, y).0 - d.penalty(x, y).0).abs() < 1e-9, "{s} {x} {y}");
            }
        }
    }
    #[test]
    fn concave_notch_is_open() {
        let a = crate::parts::convex_parts(&[
            [0., 0.],
            [5., 0.],
            [5., 1.],
            [1., 1.],
            [1., 5.],
            [0., 5.],
        ])
        .unwrap();
        let r = vec![vec![[0., 0.], [1., 0.], [1., 1.], [0., 1.]]];
        let c = Contact::make(&a, &r, 1.);
        assert_eq!(c.penalty(1.1, 1.1).0, 0.);
        assert!(c.penalty(0.9, 1.1).0 > 0.);
        let c = Contact::make(&a, &r, -1.);
        assert!(c.penalty(1.1, 1.1).0 > 0.);
        assert_eq!(c.penalty(2.1, 2.1).0, 0.);
    }
}

#[test]
fn local_matches_all_segments() {
    use rand::{Rng, SeedableRng};
    let ring = |n: usize| {
        (0..n)
            .map(|i| {
                let a = std::f64::consts::TAU * i as f64 / n as f64;
                [92. * a.cos(), 45. * a.sin()]
            })
            .collect::<Vec<_>>()
    };
    let a = crate::parts::convex_parts(&[
        [0., 0.],
        [130., 0.],
        [130., 15.],
        [30., 15.],
        [30., 130.],
        [0., 130.],
    ])
    .unwrap();
    let b = vec![ring(53)];
    let mut rng = rand::rngs::StdRng::seed_from_u64(27);
    for sign in [-1., 1.] {
        let c = Contact::make(&a, &b, sign);
        let mut local = Local::default();
        for _ in 0..600 {
            let x = rng.gen_range(-100.0..240.0);
            let y = rng.gen_range(-50.0..200.0);
            for _ in 0..40 {
                let x = x + rng.gen_range(-7.0..7.0);
                let y = y + rng.gen_range(-7.0..7.0);
                assert_eq!(c.penalty(x, y), local.penalty(&c, x, y));
            }
        }
    }
}
