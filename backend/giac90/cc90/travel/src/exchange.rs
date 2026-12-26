//! Move the most compressed parts out of the load path. Candidate replacements
//! include pieces of other types. A swap preserves kit membership and quantity.
use super::*;

impl Job {
    pub(super) fn pair_options(&self, allow_same_kind: bool) -> Vec<Vec<usize>> {
        let mut groups = Vec::new();
        for (i, &k) in self.kind.iter().enumerate() {
            let a = &self.shapes[k];
            let mut list = Vec::new();
            for (j, &l) in self.kind.iter().enumerate() {
                if i == j || (!allow_same_kind && k == l) {
                    continue;
                }
                let b = &self.shapes[l];
                let dx = (a.r[0] / b.r[0]).ln();
                let dy = (a.r[1] / b.r[1]).ln();
                let cost = dx * dx + dy * dy;
                if cost < 0.44 || a.id == b.id {
                    list.push((cost, j));
                }
            }
            list.sort_by(|a, b| a.0.total_cmp(&b.0));
            groups.push(list.into_iter().map(|(_, j)| j).collect());
        }
        groups
    }
    pub(super) fn swap_slots(&mut self, s: &mut State, i: usize, j: usize, lock_sign: bool) {
        s.xy.swap(2 * i, 2 * j);
        s.xy.swap(2 * i + 1, 2 * j + 1);
        if lock_sign {
            return;
        }
        s.sign.swap(i, j);
        if self.shapes[self.kind[i]].id == self.shapes[self.kind[j]].id {
            return;
        }
        let old = [s.sign[i], s.sign[j]];
        let mut chosen = old;
        let mut cost = f64::INFINITY;
        for p in [
            old,
            [old[0], -old[1]],
            [-old[0], old[1]],
            [-old[0], -old[1]],
        ] {
            s.sign[i] = p[0];
            s.sign[j] = p[1];
            let e = self.price_one(s, i, self.kind[i], s.xy[2 * i], s.xy[2 * i + 1]);
            if e >= cost {
                continue;
            }
            let e = e + self.price_one(s, j, self.kind[j], s.xy[2 * j], s.xy[2 * j + 1]);
            if e < cost {
                cost = e;
                chosen = p;
            }
        }
        s.sign[i] = chosen[0];
        s.sign[j] = chosen[1];
    }
    pub fn exchange(
        &mut self,
        rng: &mut StdRng,
        best: &mut State,
        seconds: f64,
    ) -> (usize, usize, f64) {
        let start = Instant::now();
        let n = self.kind.len();
        let choices = self.pair_options(false);
        let mut a = best.clone();
        let mut heat = vec![0.; n];
        let mut force = 1.8;
        let mut merit = self.relax(&mut a, force, 260, &mut heat);
        self.finish(a.clone(), best);
        let first = best.xy[2 * n];
        let mut record = merit;
        let mut anchor = a.clone();
        let mut used = vec![0.; n];
        let (mut tr, mut tk, mut stall) = (0, 0, 0);
        while start.elapsed().as_secs_f64() < seconds {
            if stall >= 32 {
                a = if rng.gen_bool(0.65) {
                    best.clone()
                } else {
                    anchor.clone()
                };
                force = [0.7, 1.35, 2.5, 4.5, 7.0][rng.gen_range(0..5)];
                merit = self.relax(&mut a, force, 185, &mut heat);
                record = merit;
                anchor = a.clone();
                stall = 0;
                for v in &mut used {
                    *v *= 0.4
                }
            }
            let mut b = a.clone();
            let chain = if rng.gen_bool(0.22) {
                rng.gen_range(2..=4)
            } else {
                1
            };
            for _ in 0..chain {
                let i = if rng.gen_bool(0.86) {
                    let mut highest = -1.;
                    let mut pick = 0;
                    for k in 0..n {
                        let priority =
                            (heat[k].sqrt() + 0.0002) * rng.gen_range(0.03..1.) / (1. + used[k]);
                        if priority > highest {
                            highest = priority;
                            pick = k
                        }
                    }
                    pick
                } else {
                    rng.gen_range(0..n)
                };
                used[i] += 4.;
                let v = &choices[i];
                if !v.is_empty() && rng.gen_bool(0.74) {
                    let j = v[rng.gen_range(0..v.len())];
                    self.swap_slots(&mut b, i, j, false);
                } else if rng.gen_bool(0.35) {
                    b.sign[i] *= -1.;
                } else {
                    let amp = rng.gen_range(12.0..105.0);
                    for t in 0..2 {
                        b.xy[2 * i + t] += rng.gen_range(-amp..amp)
                    }
                }
            }
            tr += 1;
            stall += 1;
            let mut h = vec![0.; n];
            let mut v = self.relax(&mut b, force, 75, &mut h);
            if v < merit + force * 12. || rng.gen_bool(0.12) {
                v = self.relax(&mut b, force, 125, &mut h);
            }
            let temp = force * rng.gen_range(0.0..2.1);
            if v < merit + temp && v < record + 4.0 * force {
                a = b;
                merit = v;
                heat = h;
                tk += 1;
                if v < record {
                    let gain = (record - v) / force;
                    anchor = a.clone();
                    record = v;
                    if gain > 0.2 {
                        stall = 0
                    }
                    if gain > 0.8 || tk % 5 == 0 {
                        self.finish(a.clone(), best);
                    }
                }
            }
        }
        self.finish(anchor, best);
        (tr, tk, first)
    }
}
