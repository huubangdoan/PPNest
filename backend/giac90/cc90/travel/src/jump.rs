use super::*;
impl Job {
    // Only prefilter: polygon membership of a few probes does not certify feasibility.
    fn blocked(&self, s: &State, omit: usize, x: f64, y: f64) -> bool {
        for (i, &k) in self.kind.iter().enumerate() {
            if i == omit {
                continue;
            }
            let u = (x - s.xy[2 * i]) * s.sign[i];
            let v = (y - s.xy[2 * i + 1]) * s.sign[i];
            let sh = &self.shapes[k];
            if u.abs() > sh.r[0] || v.abs() > sh.r[1] {
                continue;
            }
            let mut a = *sh.outline.last().unwrap();
            let mut inside = false;
            for &b in &sh.outline {
                if (a[1] > v) != (b[1] > v) && (b[0] - a[0]) * (v - a[1]) / (b[1] - a[1]) + a[0] > u
                {
                    inside = !inside;
                }
                a = b;
            }
            if inside {
                return true;
            }
        }
        false
    }
    pub(super) fn relocate(&mut self, b: &mut State, i: usize, rng: &mut StdRng, lock_sign: bool) -> bool {
        let k = self.kind[i];
        let r = self.shapes[k].r;
        let d = *b.xy.last().unwrap();
        let old = b.sign[i];
        let [width, height] = [d - 2. * r[0], self.w - 2. * r[1]];
        if width < 0. || height < 0. {
            return false;
        }
        let mut cands = vec![];
        let pts = &self.shapes[k].outline;
        let samples: Vec<_> = (0..6).map(|i| pts[i * pts.len() / 6]).collect();
        let score = |u: f64| {
            if u < 0.15 {
                0.
            } else if u > 0.85 {
                1.
            } else {
                (u - 0.15) / 0.7
            }
        };
        for _ in 0..700 {
            let x = r[0] + width * rng.gen_range(0.0..1.0);
            let y = r[1] + height * score(rng.gen_range(0.0..1.0));
            if (x - b.xy[2 * i]).abs() + (y - b.xy[2 * i + 1]).abs() < r[0].max(r[1]) {
                continue;
            }
            if self.blocked(b, i, x, y) {
                continue;
            }
            let g = if lock_sign { old } else if rng.gen_bool(0.5) { 1. } else { -1. };
            let hits = samples
                .iter()
                .filter(|p| self.blocked(b, i, x + g * p[0] * 0.84, y + g * p[1] * 0.84))
                .count();
            cands.push((hits, x, y, g));
            if cands.len() == 60 {
                break;
            }
        }
        cands.sort_by_key(|v| v.0);
        let mut winner = None;
        let mut best = f64::INFINITY;
        for &(_, mut x, mut y, g) in cands.iter().take(8) {
            b.sign[i] = g;
            let mut val = self.price_one(b, i, k, x, y);
            if val > best * 4. + 400. {
                continue;
            }
            for t in [12., 5., 2., 0.7] {
                for (dx, dy) in [(-t, 0.), (t, 0.), (0., -t), (0., t)] {
                    let nv = self.price_one(b, i, k, x + dx, y + dy);
                    if nv < val {
                        x += dx;
                        y += dy;
                        val = nv;
                    }
                }
            }
            if val < best {
                best = val;
                winner = Some((x, y, g));
            }
            if val == 0. {
                break;
            }
        }
        if let Some((x, y, g)) = winner {
            b.xy[2 * i] = x;
            b.xy[2 * i + 1] = y;
            b.sign[i] = g;
            true
        } else {
            b.sign[i] = old;
            false
        }
    }
    pub fn release(
        &mut self,
        rng: &mut StdRng,
        best: &mut State,
        seconds: f64,
    ) -> (usize, usize, f64) {
        let start = Instant::now();
        let n = self.kind.len();
        let mut a = best.clone();
        let mut h = vec![0.; n];
        let force = env::var("JUMP_FORCE")
            .ok()
            .and_then(|x| x.parse::<f64>().ok())
            .unwrap_or(2.5);
        let mut merit = self.relax(&mut a, force, 310, &mut h);
        self.finish(a.clone(), best);
        let first = best.xy[2 * n];
        let (mut tries, mut takes) = (0, 0);
        let mut used = vec![0.; n];
        let mean = a.xy[2 * n] * self.w / n as f64;
        while start.elapsed().as_secs_f64() < seconds && tries < 120 {
            let mut rank = vec![];
            for i in 0..n {
                let r = self.shapes[self.kind[i]].r;
                let cost = 4. * r[0] * r[1] / mean;
                if cost > 1.8 {
                    continue;
                }
                let pressure = h[i] + 0.00001;
                rank.push((
                    pressure * rng.gen_range(0.2..1.0) / (cost + 0.1) / (1.0 + used[i]),
                    i,
                ));
            }
            let Some((_, i)) = rank.into_iter().max_by(|a, b| a.0.total_cmp(&b.0)) else {
                break;
            };
            used[i] = 20. + used[i] * 5.;
            let mut b = a.clone();
            tries += 1;
            if !self.relocate(&mut b, i, rng, false) {
                continue;
            }
            let mut heat = vec![0.; n];
            let v = self.relax(&mut b, force, 190, &mut heat);
            if v < merit {
                merit = v;
                a = b;
                h = heat;
                takes += 1;
                if v / force < best.xy[2 * n] {
                    self.finish(a.clone(), best);
                }
            }
        }
        (tries, takes, first)
    }
}
