//! Break up a cluster, settle it with its surroundings frozen, and pass on to the whole strip only
//! what already looks good there. A local relaxation costs a fraction of a full one, so many more
//! rearrangements are tried per second than in `exchange`.
use super::*;

const MOVES: usize = 7;
/// Pieces this close to a moved one may move along with it.
const REACH: f64 = 25.0;
/// Pairs within this distance are watched; a drift of half of it rebuilds the list.
const SKIN: f64 = 24.0;

/// Trial changes to the search, each switched on by an environment variable of the same name.
#[derive(Clone, Copy, Default)]
pub struct Trial {
    /// ANNEAL_FORCE: the pull falls from 2.2 to 0.4 over the first three quarters instead of staying at 1.8.
    pub anneal_force: bool,
    /// BATCH_TEST: a batch of LOCAL moves is undone when the whole strip got worse than the heat allows.
    pub batch_test: bool,
    /// FINISH_MORE: states up to 6 mm behind the best are separated too, at most every 1.5 s.
    pub finish_more: bool,
    /// BIG_MOVES: early rejection and the freed surroundings grow with the size of the moved pieces.
    pub big_moves: bool,
}
impl Trial {
    pub fn from_env() -> Self {
        let on = |k: &str| env::var(k).is_ok_and(|v| v == "1");
        Self { anneal_force: on("ANNEAL_FORCE"), batch_test: on("BATCH_TEST"), finish_more: on("FINISH_MORE"), big_moves: on("BIG_MOVES") }
    }
}
/// The pull at a given part of the run under ANNEAL_FORCE.
fn pull(part: f64) -> f64 {
    2.2 * (0.4f64 / 2.2).powf((part / 0.75).min(1.))
}

impl Job {
    fn boxed(&self, s: &State, i: usize) -> [f64; 4] {
        let r = self.shapes[self.kind[i]].r;
        let (x, y) = (s.xy[2 * i], s.xy[2 * i + 1]);
        [x - r[0], x + r[0], y - r[1], y + r[1]]
    }

    /// The moved pieces, then all within reach of where they were or are now.
    fn surroundings(&self, a: &State, b: &State, moved: &[usize], reach: f64) -> Vec<usize> {
        let mut boxes = vec![];
        for &i in moved {
            boxes.push(self.boxed(a, i));
            boxes.push(self.boxed(b, i));
        }
        let mut free = moved.to_vec();
        for j in 0..self.kind.len() {
            if moved.contains(&j) {
                continue;
            }
            let q = self.boxed(b, j);
            if boxes.iter().any(|p| {
                p[0] < q[1] + reach && q[0] < p[1] + reach && p[2] < q[3] + reach && q[2] < p[3] + reach
            }) {
                free.push(j);
            }
        }
        free
    }

    fn pairs_of(&self, x: &[f64], full: &[f64], slot: &[usize], free: &[usize], sign: &[f64]) -> Vec<(usize, usize, usize)> {
        let m = self.shapes.len();
        let at = |i: usize| if slot[i] == usize::MAX { [full[2 * i], full[2 * i + 1]] } else { [x[2 * slot[i]], x[2 * slot[i] + 1]] };
        let mut out = vec![];
        for &p in free {
            let (u, r) = (at(p), self.shapes[self.kind[p]].r);
            for q in 0..self.kind.len() {
                // A pair of two free pieces is met twice; keep it once.
                if q == p || (slot[q] != usize::MAX && q > p) {
                    continue;
                }
                let (v, z) = (at(q), self.shapes[self.kind[q]].r);
                if (u[0] - v[0]).abs() > r[0] + z[0] + SKIN + GAP || (u[1] - v[1]).abs() > r[1] + z[1] + SKIN + GAP {
                    continue;
                }
                let (i, j) = if p > q { (p, q) } else { (q, p) };
                let code = 2 * (self.kind[i] * m + self.kind[j]) + (sign[i] * sign[j] < 0.) as usize;
                out.push((i, j, code));
            }
        }
        out
    }

    /// Energy of all contacts of the free pieces, minimised over their positions at a fixed length.
    pub(super) fn settle(&mut self, s: &mut State, free: &[usize], steps: usize) -> f64 {
        let n = self.kind.len();
        let l = s.xy[2 * n];
        let mut slot = vec![usize::MAX; n];
        for (k, &i) in free.iter().enumerate() {
            slot[i] = k;
        }
        let mut x: Vec<f64> = free.iter().flat_map(|&i| [s.xy[2 * i], s.xy[2 * i + 1]]).collect();
        let mut seen: Vec<f64> = vec![];
        let mut pairs = vec![];
        let (full, sign) = (s.xy.clone(), s.sign.clone());
        let mut near = std::mem::take(&mut self.near);
        near.resize_with(n * n, Default::default);
        let mut f = |x: &[f64], g: &mut [f64]| {
            g.fill(0.);
            let mut e = 0.;
            for (k, &i) in free.iter().enumerate() {
                let r = self.shapes[self.kind[i]].r;
                for t in 0..2 {
                    let h = 2 * k + t;
                    let d = (r[t] + 0.006 - x[h]).max(0.);
                    let u = (x[h] + r[t] + 0.006 - if t == 0 { l } else { self.w }).max(0.);
                    e += 0.5 * (d * d + u * u);
                    g[h] += u - d;
                }
            }
            if seen.is_empty() || x.iter().zip(&seen).any(|(p, q)| (p - q).abs() > SKIN * 0.5) {
                seen = x.to_vec();
                pairs = self.pairs_of(x, &full, &slot, free, &sign);
            }
            for &(i, j, code) in &pairs {
                let (a, b) = (self.kind[i], self.kind[j]);
                let (r, z) = (self.shapes[a].r, self.shapes[b].r);
                let (si, sj) = (slot[i], slot[j]);
                let at = |i: usize, k: usize| if k == usize::MAX { [full[2 * i], full[2 * i + 1]] } else { [x[2 * k], x[2 * k + 1]] };
                let (p, q) = (at(i, si), at(j, sj));
                let (dx, dy) = (q[0] - p[0], q[1] - p[1]);
                if dx.abs() > r[0] + z[0] + GAP || dy.abs() > r[1] + z[1] + GAP {
                    continue;
                }
                let shapes = &self.shapes;
                let c = self.cache[code]
                    .get_or_insert_with(|| Contact::make(&shapes[a].polygons, &shapes[b].polygons, sign[i] * sign[j]));
                let local = &mut near[i * n + j];
                if local.0 != code {
                    *local = (code, Default::default());
                }
                let (v, d) = local.1.penalty(c, sign[i] * dx, sign[i] * dy);
                if v == 0. {
                    continue;
                }
                e += v;
                for t in 0..2 {
                    if sj != usize::MAX {
                        g[2 * sj + t] += sign[i] * d[t];
                    }
                    if si != usize::MAX {
                        g[2 * si + t] -= sign[i] * d[t];
                    }
                }
            }
            Some(e)
        };
        let e = if steps == 0 {
            let mut g = vec![0.; x.len()];
            f(&x, &mut g).unwrap()
        } else {
            lbfgs::minimize(&mut f, &mut x, steps).0
        };
        self.near = near;
        for (k, &i) in free.iter().enumerate() {
            s.xy[2 * i] = x[2 * k];
            s.xy[2 * i + 1] = x[2 * k + 1];
        }
        e
    }

    /// Exchange the order of two boxes along the axis on which they lie apart, inside their common span.
    fn trade_places(&self, s: &mut State, i: usize, j: usize) {
        let (p, q) = (self.boxed(s, i), self.boxed(s, j));
        let apart = |t: usize| (p[2 * t].max(q[2 * t]) - p[2 * t + 1].min(q[2 * t + 1])) / 1.0;
        let t = if apart(0) > apart(1) { 0 } else { 1 };
        let (i, j, p, q) = if p[2 * t] <= q[2 * t] { (i, j, p, q) } else { (j, i, q, p) };
        let (r, z) = (self.shapes[self.kind[i]].r, self.shapes[self.kind[j]].r);
        s.xy[2 * j + t] = p[2 * t] + z[t];
        s.xy[2 * i + t] = q[2 * t + 1] - r[t];
        s.xy.swap(2 * i + 1 - t, 2 * j + 1 - t);
    }

    fn neighbours(&self, s: &State, i: usize, reach: f64) -> Vec<usize> {
        let p = self.boxed(s, i);
        (0..self.kind.len())
            .filter(|&j| {
                let q = self.boxed(s, j);
                j != i && p[0] < q[1] + reach && q[0] < p[1] + reach && p[2] < q[3] + reach && q[2] < p[3] + reach
            })
            .collect()
    }

    /// Turn everything whose centre lies in a rectangle by 180 degrees about its middle: the block keeps
    /// its inner packing and only its rim has to fit again.
    fn turn_block(&self, s: &mut State, rng: &mut StdRng) -> Vec<usize> {
        let l = *s.xy.last().unwrap();
        let w = rng.gen_range(0.15..0.9) * self.w;
        let h = if rng.gen_bool(0.35) { self.w } else { rng.gen_range(0.25..0.8) * self.w };
        let x = rng.gen_range(-0.2 * w..(l - 0.8 * w).max(1.0));
        let y = if h == self.w { 0. } else { rng.gen_range(-0.1 * h..(self.w - 0.9 * h).max(1.0)) };
        let list: Vec<usize> = (0..self.kind.len())
            .filter(|&i| s.xy[2 * i] > x && s.xy[2 * i] < x + w && s.xy[2 * i + 1] > y && s.xy[2 * i + 1] < y + h)
            .collect();
        if list.len() < 2 || list.len() > 40 {
            return vec![];
        }
        let mut b = [f64::MAX, f64::MIN, f64::MAX, f64::MIN];
        for &i in &list {
            let p = self.boxed(s, i);
            b = [b[0].min(p[0]), b[1].max(p[1]), b[2].min(p[2]), b[3].max(p[3])];
        }
        for &i in &list {
            s.xy[2 * i] = b[0] + b[1] - s.xy[2 * i];
            s.xy[2 * i + 1] = b[2] + b[3] - s.xy[2 * i + 1];
            s.sign[i] *= -1.;
        }
        list
    }

    pub fn cluster(&mut self, rng: &mut StdRng, best: &mut State, seconds: f64) -> (usize, usize, f64) {
        let env = |k: &str, d: f64| env::var(k).ok().and_then(|v| v.parse().ok()).unwrap_or(d);
        let mode = env::var("MODE").unwrap_or_else(|_| "free".into());
        self.cluster_with(rng, best, seconds, [env("T0", 0.), env("T1", 0.15)], env("LOCAL", 0.) as usize, Trial::from_env(), &mode)
    }

    fn cluster_with(&mut self, rng: &mut StdRng, best: &mut State, seconds: f64, [t0, t1]: [f64; 2], lazy: usize, trial: Trial, mode: &str) -> (usize, usize, f64) {
        let start = Instant::now();
        let env = |k: &str, d: f64| env::var(k).ok().and_then(|v| v.parse().ok()).unwrap_or(d);
        let (screen, hot, patience) = (env("SCREEN", 0.6), env("HOT", 0.8), env("PATIENCE", 500.) as usize);
        let lock_sign = mode == "one" || mode == "set";
        let is_set = mode == "set";
        let n = self.kind.len();
        let choices = self.pair_options(is_set);
        let mut heat = vec![0.; n];
        let mut a = best.clone();
        if env::var_os("FRESH").is_some() {
            // Room for the larger sizes; the force closes it again.
            *a.xy.last_mut().unwrap() /= 1.25;
        }
        // With T0 set, one chain cools from T0 to T1 millimetres of strip over the whole time.
        let falling = trial.anneal_force && t0 > 0.;
        let mut force = if falling { pull(0.) } else { env("FORCE", 1.8) };
        let area = |k: usize| 4. * self.shapes[k].r[0] * self.shapes[k].r[1];
        let boxes: Vec<f64> = self.kind.iter().map(|&k| area(k)).collect();
        let usual = 2. * boxes.iter().sum::<f64>() / n as f64;
        let mut finished = Instant::now();
        // The state before the first move of the running batch.
        let mut before_batch = None;
        let mut merit = self.relax(&mut a, force, 260, &mut heat);
        self.finish(a.clone(), best);
        let first = best.xy[2 * n];
        let (mut anchor, mut record, mut stall) = (a.clone(), merit, 0);
        let mut pending = 0;
        let (mut clock, mut sizes, mut deep) = ([0f64; 5], 0, 0);
        let mut stats = [[0usize; 4]; MOVES];
        let (mut tries, mut takes, mut batches) = (0, 0, [0usize; 2]);
        while start.elapsed().as_secs_f64() < seconds {
            let part = start.elapsed().as_secs_f64() / seconds;
            let temp = if t0 > 0. && part > 0.9 { t1 * (0.15 / t1).powf(part * 10. - 9.) } else if t0 > 0. { t0 * (t1 / t0).powf(part / 0.9) } else { 0.5 * hot };
            if falling && pull(part) < 0.93 * force {
                // Lengths under different pulls do not compare, so keep the best of this one and start a new record.
                self.finish(anchor.clone(), best);
                force = pull(part);
                merit = self.relax(&mut a, force, 90, &mut heat);
                (record, anchor, pending, before_batch) = (merit, a.clone(), 0, None);
            }
            let room = -force * temp * rng.gen_range(1e-9..1.0f64).ln();
            if t0 == 0. && stall >= patience {
                a = if rng.gen_bool(0.6) { best.clone() } else { anchor.clone() };
                force = [0.7, 1.2, 1.8, 2.8, 4.5][rng.gen_range(0..5)];
                merit = self.relax(&mut a, force, 200, &mut heat);
                (record, anchor, stall, before_batch) = (merit, a.clone(), 0, None);
            }
            let t_move = Instant::now();
            let total = (merit - force * a.xy[2 * n]).max(0.);
            let mut b = a.clone();
            let i = if rng.gen_bool(0.75) {
                (0..n)
                    .map(|k| ((heat[k].sqrt() + 0.002) * rng.gen_range(0.02..1.0), k))
                    .max_by(|p, q| p.0.total_cmp(&q.0))
                    .unwrap()
                    .1
            } else {
                rng.gen_range(0..n)
            };
            let kind = if lock_sign {
                [0, 0, 0, 2, 2, 3, 3, 4, 4, 4, 5, 5][rng.gen_range(0..12)]
            } else {
                [0, 0, 0, 1, 2, 3, 3, 4, 4, 4, 5, 5, 6, 6][rng.gen_range(0..14)]
            };
            let moved = match kind {
                0 => {
                    let v = &choices[i];
                    if v.is_empty() {
                        continue;
                    }
                    let j = v[rng.gen_range(0..v.len())];
                    self.swap_slots(&mut b, i, j, lock_sign);
                    vec![i, j]
                }
                1 => {
                    b.sign[i] *= -1.;
                    vec![i]
                }
                2 => {
                    let amp = rng.gen_range(10.0..120.0);
                    for t in 0..2 {
                        b.xy[2 * i + t] += rng.gen_range(-amp..amp);
                    }
                    vec![i]
                }
                3 => {
                    let r = self.shapes[self.kind[i]].r;
                    if 4. * r[0] * r[1] * n as f64 > 2.0 * a.xy[2 * n] * self.w || !self.relocate(&mut b, i, rng, lock_sign) {
                        continue;
                    }
                    vec![i]
                }
                4 | 5 => {
                    let near = self.neighbours(&b, i, 4.);
                    if near.is_empty() {
                        continue;
                    }
                    let mut list = vec![i];
                    for _ in 0..if kind == 4 { 1 } else { rng.gen_range(2..5) } {
                        let j = near[rng.gen_range(0..near.len())];
                        if !list.contains(&j) {
                            list.push(j);
                        }
                    }
                    for k in 1..list.len() {
                        let j = rng.gen_range(0..k);
                        self.trade_places(&mut b, list[k], list[j]);
                    }
                    if !lock_sign {
                        for &j in &list {
                            if rng.gen_bool(0.3) {
                                b.sign[j] *= -1.;
                            }
                        }
                    }
                    list
                }
                _ => {
                    let list = self.turn_block(&mut b, rng);
                    if list.is_empty() {
                        continue;
                    }
                    list
                }
            };
            tries += 1;
            stall += 1;
            stats[kind][0] += 1;
            clock[if kind == 3 { 1 } else { 0 }] += t_move.elapsed().as_secs_f64();
            let t_move = Instant::now();
            let (scale, reach) = if trial.big_moves {
                let r = moved.iter().map(|&i| self.shapes[self.kind[i]].r).fold(0., |m: f64, r| m.max(r[0]).max(r[1]));
                ((moved.iter().map(|&i| boxes[i]).sum::<f64>() / usual).max(1.), REACH.max(0.35 * r))
            } else {
                (1., REACH)
            };
            let free = self.surroundings(&a, &b, &moved, reach);
            sizes += free.len();
            clock[2] += t_move.elapsed().as_secs_f64();
            let t_move = Instant::now();
            // Of the moves that end well, one in twenty is above these marks; of all moves, three in four are.
            // `total` stands in for the energy there before the move, which costs a call of its own.
            if self.settle(&mut b, &free, 0) > total + 12000. * scale || self.settle(&mut b, &free, 6) > total + 150. * scale + 4. * room {
                clock[3] += t_move.elapsed().as_secs_f64();
                continue;
            }
            let before = self.settle(&mut a.clone(), &free, 0);
            let mut e = self.settle(&mut b, &free, 20);
            clock[3] += t_move.elapsed().as_secs_f64();
            let t_move = Instant::now();
            // Half of the way tells enough about the hopeless ones.
            if e > before * 4. + 60. * force + 4. * room {
                continue;
            }
            deep += 1;
            e = self.settle(&mut b, &free, 70);
            clock[4] += t_move.elapsed().as_secs_f64();
            if e > before + if t0 > 0. { screen * force + 1.5 * room } else { screen * force * (1. + force) } {
                continue;
            }
            stats[kind][1] += 1;
            // LOCAL=n: take a move on the energy of its surroundings alone and settle the whole strip
            // only after every n of them.
            if lazy > 0 {
                if e > before + room {
                    continue;
                }
                stats[kind][2] += 1;
                takes += 1;
                if trial.batch_test && pending == 0 {
                    before_batch = Some((a.clone(), merit, heat.clone()));
                }
                pending += 1;
                a = b;
                if pending < lazy {
                    continue;
                }
                pending = 0;
                merit = self.relax(&mut a, force, 90, &mut heat);
                if let Some(old) = before_batch.take() {
                    batches[0] += 1;
                    if merit > old.1 - force * temp * rng.gen_range(1e-9..1.0f64).ln() {
                        (a, merit, heat) = old;
                        batches[1] += 1;
                        continue;
                    }
                }
                if trial.finish_more && merit >= record - 1e-6 && merit / force < best.xy[2 * n] + 6. && finished.elapsed().as_secs_f64() > 1.5 {
                    self.finish(a.clone(), best);
                    finished = Instant::now();
                }
                if merit < record - 1e-6 {
                    stats[kind][3] += 1;
                    (record, anchor) = (merit, a.clone());
                    if merit / force < best.xy[2 * n] + 1.5 {
                        self.finish(a.clone(), best);
                    }
                }
                continue;
            }
            let mut h = vec![0.; n];
            let v = self.relax(&mut b, force, 70, &mut h);
            if v < merit + room && (t0 > 0. || v < record + 4. * force * hot) && (v - merit).abs() > 1e-7 {
                (a, merit, heat) = (b, v, h);
                takes += 1;
                stats[kind][2] += 1;
                if v < record - 1e-6 {
                    let gain = (record - v) / force;
                    stats[kind][3] += 1;
                    (record, anchor) = (v, a.clone());
                    if gain > 0.1 {
                        stall = 0;
                    }
                    if v / force < best.xy[2 * n] + 1.5 {
                        self.finish(a.clone(), best);
                    }
                }
            }
        }
        self.finish(anchor, best);
        eprintln!("clock move {:.1} relocate {:.1} before {:.1} settle25 {:.1} settle70 {:.1}; free {:.1}, deep {deep}", clock[0], clock[1], clock[2], clock[3], clock[4], sizes as f64 / tries.max(1) as f64);
        eprintln!("contacts made {} in {:.2} s", contact::MADE.load(std::sync::atomic::Ordering::Relaxed), contact::SPENT.load(std::sync::atomic::Ordering::Relaxed) as f64 / 1e6);
        eprintln!("batches [tested, undone] {batches:?}");
        eprintln!("moves [tried, passed, taken, record] {stats:?}");
        (tries, takes, first)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Six 40 x 30 and six 20 x 15 rectangles and an L, in a loose row on a strip 100 wide.
    fn strip() -> (Job, State) {
        let rect = |id: &str, a: f64, b: f64| json!({"id": id, "size": "S", "quantity": 1, "vertices": [[0., 0.], [a, 0.], [a, b], [0., b]]});
        let ell = json!({"id": "l", "size": "S", "quantity": 1, "vertices": [[0., 0.], [50., 0.], [50., 10.], [10., 10.], [10., 40.], [0., 40.]]});
        let mut j = Job::new(json!({"W": 100., "pieces": [rect("a", 40., 30.), rect("b", 20., 15.), ell]}));
        let mut xy = vec![];
        for i in 0..13 {
            j.kind.push(if i < 6 { 0 } else if i < 12 { 1 } else { 2 });
            xy.extend([30. + 60. * i as f64, 50.]);
        }
        xy.push(60. * 13.);
        (j, State { xy, sign: vec![1.; 13] })
    }
    fn overlap(j: &mut Job, s: &State) -> f64 {
        let n = s.sign.len();
        let (mut g, mut p) = (vec![0.; 2 * n + 1], vec![0.; n]);
        j.energy(&s.xy, &s.sign, &mut g, 0., &mut p, &mut Neighbors::default())
    }

    #[test]
    fn the_result_is_shorter_and_valid() {
        let (mut j, s) = strip();
        assert_eq!(overlap(&mut j, &s), 0.);
        let mut best = s.clone();
        j.cluster(&mut StdRng::seed_from_u64(3), &mut best, 1.);
        assert!(best.xy[26] < 0.4 * s.xy[26], "{}", best.xy[26]);
        assert!(overlap(&mut j, &best) < 1e-5);
    }

    #[test]
    fn every_trial_gives_a_shorter_valid_strip() {
        // Cooling in batches, as fresh.py runs it. The strip has 13 pieces, so batches are short.
        let on = |k: usize| Trial { anneal_force: k == 0, batch_test: k == 1, finish_more: k == 2, big_moves: k == 3 };
        for k in 0..4 {
            let (mut j, s) = strip();
            let mut best = s.clone();
            j.cluster_with(&mut StdRng::seed_from_u64(3), &mut best, 0.5, [20., 2.], 3, on(k), "free");
            assert!(best.xy[26] < 0.45 * s.xy[26], "{k} {}", best.xy[26]);
            assert!(overlap(&mut j, &best) < 1e-5);
        }
    }

    #[test]
    fn mode_one_and_set_preserve_signs() {
        for mode in ["one", "set"] {
            let (mut j, mut s) = strip();
            if mode == "set" {
                for i in (0..s.sign.len()).step_by(2) {
                    s.sign[i] = -1.;
                }
            }
            let init_sign = s.sign.clone();
            let mut best = s.clone();
            j.cluster_with(&mut StdRng::seed_from_u64(7), &mut best, 0.6, [20., 2.], 3, Trial::default(), mode);
            assert_eq!(best.sign, init_sign, "{mode} mutated signs");
            assert!(best.xy[26] < 0.45 * s.xy[26], "{mode} {}", best.xy[26]);
            assert!(overlap(&mut j, &best) < 1e-5, "{mode} overlap");
        }
    }

    #[test]
    fn the_pull_falls_to_its_floor() {
        assert!((pull(0.) - 2.2).abs() < 1e-12 && (pull(0.75) - 0.4).abs() < 1e-12 && pull(1.) == pull(0.8));
        assert!(pull(0.3) > pull(0.4));
    }

    #[test]
    fn a_failed_finish_keeps_the_best() {
        let (mut j, s) = strip();
        // Everything on one spot of a strip far too short cannot be separated.
        let mut bad = s.clone();
        bad.xy.iter_mut().for_each(|v| *v = 20.);
        let mut best = s.clone();
        best.xy[26] = 21.;
        let kept = best.clone();
        assert!(!j.finish(bad, &mut best));
        assert_eq!((best.xy, best.sign), (kept.xy, kept.sign));
    }

    #[test]
    fn frozen_pieces_stay() {
        let (mut j, a) = strip();
        let mut b = a.clone();
        b.xy[2] = b.xy[0] + 5.;
        let free = j.surroundings(&a, &b, &[1], REACH);
        assert!(free.contains(&0) && free.contains(&2) && !free.contains(&7));
        assert!(j.settle(&mut b, &free, 80) < 1e-6);
        for i in (0..13).filter(|i| !free.contains(i)) {
            assert_eq!(a.xy[2 * i..2 * i + 2], b.xy[2 * i..2 * i + 2]);
        }
        assert!(overlap(&mut j, &b) < 1e-5);
    }

    #[test]
    fn trading_places_keeps_the_common_span() {
        let (j, mut s) = strip();
        s.xy[24] = s.xy[0] + 46.;
        let span = |s: &State| {
            let (p, q) = (j.boxed(s, 0), j.boxed(s, 12));
            [p[0].min(q[0]), p[1].max(q[1])]
        };
        let before = span(&s);
        j.trade_places(&mut s, 0, 12);
        assert!(s.xy[24] < s.xy[0]);
        assert_eq!(before, span(&s));
    }

    #[test]
    fn a_turned_block_keeps_its_inner_packing() {
        let (mut j, mut s) = strip();
        // Close enough together for a window to hold several.
        for i in 0..13 {
            s.xy[2 * i] = 30. + 51. * i as f64;
        }
        let mut rng = StdRng::seed_from_u64(1);
        let mut turned = 0;
        for _ in 0..200 {
            let mut b = s.clone();
            let list = j.turn_block(&mut b, &mut rng);
            turned += (list.len() > 1) as usize;
            assert!(list.iter().all(|&i| b.sign[i] == -1.));
            assert!(overlap(&mut j, &b) < 1e-9);
        }
        assert!(turned > 5);
    }
}
