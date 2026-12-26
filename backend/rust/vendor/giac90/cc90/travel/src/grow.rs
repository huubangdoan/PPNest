//! Each occurrence may change slot independently. Rebuild entire kit IDs after a substitution.
use super::*;
use std::collections::{BTreeMap, BTreeSet};
impl Job {
    pub(super) fn price_one(&mut self, state: &State, i: usize, b: usize, x: f64, y: f64) -> f64 {
        let s = &state.sign;
        let m = self.shapes.len();
        let r = self.shapes[b].r;
        let l = *state.xy.last().unwrap();
        let mut e = 0.;
        for (u, r, h) in [(x, r[0], l), (y, r[1], self.w)] {
            e += (r - u).max(0.).powi(2) + (u + r - h).max(0.).powi(2);
        }
        for (j, &a) in self.kind.iter().enumerate() {
            if i == j {
                continue;
            }
            let dx = x - state.xy[2 * j];
            let dy = y - state.xy[2 * j + 1];
            let z = self.shapes[a].r;
            if dx.abs() > r[0] + z[0] + GAP || dy.abs() > r[1] + z[1] + GAP {
                continue;
            }
            let (u, v, sig) = if j < i { (b, a, -s[i]) } else { (a, b, s[j]) };
            let o = s[i] * s[j];
            let code = 2 * (u * m + v) + (o < 0.) as usize;
            let c = self.cache[code].get_or_insert_with(|| {
                Contact::make(&self.shapes[u].polygons, &self.shapes[v].polygons, o)
            });
            e += 2. * c.penalty(sig * dx, sig * dy).0;
        }
        e
    }
    fn trade(
        &mut self,
        s: &mut State,
        src: &str,
        dst: &str,
        q: &BTreeMap<(String, String), usize>,
        larger: bool,
    ) -> bool {
        let n = s.sign.len();
        let mut p = vec![0.; n];
        let mut stressed = s.clone();
        self.relax(&mut stressed, 1.6, 80, &mut p);
        let mut kinds: Vec<_> = self
            .kind
            .iter()
            .copied()
            .filter(|&k| self.shapes[k].size == src)
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect();
        kinds.sort_by(|&a, &b| {
            let w = |i: usize| self.shapes[i].r.iter().product::<f64>();
            w(b).total_cmp(&w(a))
        });
        if kinds.len() != self.shapes.iter().filter(|sh| sh.size == dst).count() {
            return false;
        }
        for a in kinds {
            let Some(b) = self
                .shapes
                .iter()
                .position(|sh| sh.id == self.shapes[a].id && sh.size == dst)
            else {
                return false;
            };
            let count = q[&(src.to_owned(), self.shapes[a].id.clone())];
            if count != q[&(dst.to_owned(), self.shapes[b].id.clone())] {
                return false;
            }
            for _ in 0..count {
                let mut min = f64::INFINITY;
                let mut picked = None;
                for i in 0..n {
                    if self.kind[i] != a {
                        continue;
                    }
                    let step = |t: usize| {
                        (self.shapes[b].r[t] - self.shapes[a].r[t])
                            .abs()
                            .clamp(1., 40.)
                    };
                    let (u, v) = (step(0), step(1));
                    for dx in [-u, 0., u] {
                        for dy in [-v, 0., v] {
                            let x = s.xy[2 * i] + dx;
                            let y = s.xy[2 * i + 1] + dy;
                            let cost = self.price_one(s, i, b, x, y)
                                + 0.002 * (dx * dx + dy * dy)
                                + if larger { p[i] } else { -p[i] };
                            if cost < min {
                                min = cost;
                                picked = Some((i, x, y));
                            }
                        }
                    }
                }
                let Some((i, x, y)) = picked else {
                    return false;
                };
                self.kind[i] = b;
                s.xy[2 * i] = x;
                s.xy[2 * i + 1] = y;
            }
        }
        true
    }
    fn label(&self, data: &mut Value, q: &BTreeMap<(String, String), usize>) {
        let mut seen = BTreeMap::new();
        let mut ids = BTreeMap::new();
        for (p, &k) in data["placements"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .zip(&self.kind)
        {
            let sh = &self.shapes[k];
            let tag = (sh.size.clone(), sh.id.clone());
            let qty = q[&tag];
            let v = seen.entry(tag).or_insert(0usize);
            let nxt = ids.len() + 1;
            let id = ids.entry((&sh.size, *v / qty)).or_insert(nxt);
            *v += 1;
            p["size"] = json!(sh.size);
            p["set_id"] = json!(*id);
        }
    }
    pub fn mutants(&mut self, d: &Value, path: &str, output: &Path, seconds: f64) {
        let seed = read(path);
        let base = self.load(&seed);
        let old = *base.xy.last().unwrap();
        let seed_kind = self.kind.clone();
        let mut q = BTreeMap::new();
        let mut areas = BTreeMap::new();
        for (z, sh) in d["pieces"].as_array().unwrap().iter().zip(&self.shapes) {
            let g = z["quantity"].as_u64().unwrap() as usize;
            q.insert((sh.size.clone(), sh.id.clone()), g);
            let v = &sh.outline;
            let area = v
                .iter()
                .zip(v.iter().cycle().skip(1))
                .map(|(a, b)| a[0] * b[1] - a[1] * b[0])
                .sum::<f64>()
                .abs()
                / 2.;
            *areas.entry(sh.size.clone()).or_insert(0.) += area * g as f64;
        }
        let mut sizes: Vec<_> = areas.keys().cloned().collect();
        sizes.sort_by(|a, b| areas[a].total_cmp(&areas[b]));
        let name = Path::new(path).file_stem().unwrap().to_str().unwrap();
        for (i, src) in sizes.iter().enumerate() {
            if !seed_kind.iter().any(|&k| self.shapes[k].size == *src) {
                continue;
            }
            for (j, dst) in sizes.iter().enumerate() {
                if i.abs_diff(j) != 1 {
                    continue;
                }
                let t = Instant::now();
                self.kind = seed_kind.clone();
                let mut s = base.clone();
                if !self.trade(&mut s, src, dst, &q, j > i) {
                    continue;
                }
                let mut data = seed.clone();
                self.label(&mut data, &q);
                let limit = old + (areas[dst] - areas[src]) / (0.80 * self.w) + 0.045 * old;
                let mut h = vec![0.; s.sign.len()];
                let mut best = s.clone();
                *best.xy.last_mut().unwrap() = limit;
                self.relax(&mut s, 0.8, 320, &mut h);
                if !self.finish(s.clone(), &mut best) {
                    let mut trial = s.clone();
                    for x in trial.xy.iter_mut().step_by(2) {
                        *x *= 1.012;
                    }
                    self.relax(&mut trial, 0.03, 540, &mut h);
                    if !self.finish(trial, &mut best) {
                        println!(
                            "{name} {src}>{dst} infeasible {:.2}",
                            t.elapsed().as_secs_f64()
                        );
                        continue;
                    }
                }
                if seconds > 0. {
                    self.search(&mut StdRng::seed_from_u64(818), &mut best, seconds);
                }
                let new = self.save(&mut data, &best);
                fs::write(
                    output.join(format!("{name}-{src}-{dst}.json")),
                    data.to_string(),
                )
                .unwrap();
                println!(
                    "{name} {src}>{dst} {old:.3} {new:.3} {:.2}",
                    t.elapsed().as_secs_f64()
                );
            }
        }
    }
}
