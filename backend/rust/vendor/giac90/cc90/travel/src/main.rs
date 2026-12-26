mod cluster;
mod contact;
mod exchange;
mod grow;
mod jump;
mod lbfgs;
mod parts;
use contact::{Contact, GAP};
use parts::{V, convex_parts};
use rand::{Rng, SeedableRng, rngs::StdRng};
use serde_json::{Value, json};
use std::{env, fs, path::Path, time::Instant};

struct Shape {
    id: String,
    size: String,
    r: V,
    outline: Vec<V>,
    polygons: Vec<Vec<V>>,
}
/// Which way the pieces may lie: each on its own, each set as one, or all as drawn. In the last two a piece
/// keeps the turn it has in the start, so every set stays as valid as it was.
#[derive(Clone, Copy, PartialEq)]
enum Mode {
    Free,
    Set,
    One,
}
struct Job {
    w: f64,
    mode: Mode,
    shapes: Vec<Shape>,
    cache: Vec<Option<Contact>>,
    kind: Vec<usize>,
    /// Near edges of each pair of pieces with the shape pair they belong to, kept from try to try.
    near: Vec<(usize, contact::Local)>,
}
#[derive(Clone)]
struct State {
    xy: Vec<f64>,
    sign: Vec<f64>,
}
fn read(p: &str) -> Value {
    serde_json::from_str(&fs::read_to_string(p).unwrap()).unwrap()
}
fn bounds(p: &[V]) -> (V, V) {
    let mut lo = [f64::MAX; 2];
    let mut hi = [f64::MIN; 2];
    for a in p {
        for t in 0..2 {
            lo[t] = a[t].min(lo[t]);
            hi[t] = a[t].max(hi[t]);
        }
    }
    (
        [(lo[0] + hi[0]) * 0.5, (lo[1] + hi[1]) * 0.5],
        [(hi[0] - lo[0]) * 0.5, (hi[1] - lo[1]) * 0.5],
    )
}
fn points(z: &Value) -> Vec<V> {
    serde_json::from_value(z["vertices"].clone()).unwrap()
}

// The candidate list belongs to one relaxation. Piece ids and signs stay fixed within it.
#[derive(Default)]
struct Neighbors {
    ref_xy: Vec<f64>,
    pairs: Vec<(usize, usize, usize)>,
}
impl Job {
    fn new(d: Value) -> Self {
        let mut shapes = vec![];
        for z in d["pieces"].as_array().unwrap() {
            let mut outline = points(z);
            let (mid, r) = bounds(&outline);
            for p in &mut outline {
                p[0] -= mid[0];
                p[1] -= mid[1];
            }
            let mut ring = outline.clone();
            ring.dedup();
            if ring.first() == ring.last() {
                ring.pop();
            }
            if ring
                .iter()
                .zip(ring.iter().cycle().skip(1))
                .map(|(a, b)| a[0] * b[1] - a[1] * b[0])
                .sum::<f64>()
                < 0.
            {
                ring.reverse();
            }
            let polygons = convex_parts(&ring).expect("non-simple outline");
            shapes.push(Shape {
                id: z["id"].as_str().unwrap().into(),
                size: z["size"].as_str().unwrap().into(),
                r,
                outline,
                polygons,
            });
        }
        let cache = (0..2 * shapes.len() * shapes.len()).map(|_| None).collect();
        Self {
            w: d["W"].as_f64().unwrap(),
            mode: Mode::Free,
            shapes,
            cache,
            kind: vec![],
            near: vec![],
        }
    }
    /// Build every contact outline of the order once and keep them in a file.
    fn prepare(&self, file: &str) {
        let m = self.shapes.len();
        let next = std::sync::atomic::AtomicUsize::new(0);
        let out = std::sync::Mutex::new(vec![vec![]; 2 * m * m]);
        std::thread::scope(|t| {
            for _ in 0..std::thread::available_parallelism().map_or(4, |n| n.get()) {
                t.spawn(|| loop {
                    let c = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                    if c >= 2 * m * m {
                        break;
                    }
                    let (a, b) = (c / 2 / m, c / 2 % m);
                    if a > b {
                        continue;
                    }
                    let v = Contact::make(&self.shapes[a].polygons, &self.shapes[b].polygons, if c % 2 == 1 { -1. } else { 1. }).dump();
                    // The outline for (b, a) is this one, turned by 180 degrees when both have the same turn.
                    let mut out = out.lock().unwrap();
                    if a < b {
                        out[2 * (b * m + a) + c % 2] = if c % 2 == 1 { v.clone() } else { v.iter().map(|x| -x).collect() };
                    }
                    out[c] = v;
                });
            }
        });
        let mut raw = vec![];
        for v in out.into_inner().unwrap() {
            raw.extend((v.len() as u64).to_le_bytes());
            v.iter().for_each(|x| raw.extend(x.to_le_bytes()));
        }
        // Rename at the end, so a reader never sees half a file.
        fs::write(format!("{file}.tmp"), raw).unwrap();
        fs::rename(format!("{file}.tmp"), file).unwrap();
    }
    fn recall(&mut self, file: &str) {
        let raw = fs::read(file).unwrap();
        let mut words = raw.chunks_exact(8).map(|b| <[u8; 8]>::try_from(b).unwrap());
        for slot in &mut self.cache {
            let n = u64::from_le_bytes(words.next().expect("short contact file")) as usize;
            let v: Vec<f64> = words.by_ref().take(n).map(f64::from_le_bytes).collect();
            assert!(n > 0 && v.len() == n, "bad contact file");
            *slot = Some(Contact::restore(&v));
        }
        assert!(words.next().is_none(), "contact file of another order");
    }
    fn load(&mut self, data: &Value) -> State {
        self.kind.clear();
        self.near.clear();
        let mut xy = vec![];
        let mut sign = vec![];
        let mut len: f64 = 0.;
        for p in data["placements"].as_array().unwrap() {
            let k = self
                .shapes
                .iter()
                .position(|sh| p["piece_id"] == sh.id && p["size"] == sh.size)
                .unwrap();
            self.kind.push(k);
            let pts = points(p);
            let (mid, r) = bounds(&pts);
            let sh = &self.shapes[k];
            let dot: f64 = pts
                .iter()
                .zip(&sh.outline)
                .map(|(p, a)| (p[0] - mid[0]) * a[0] + (p[1] - mid[1]) * a[1])
                .sum();
            sign.push(dot.signum());
            xy.extend(mid);
            len = len.max(mid[0] + r[0]);
        }
        xy.push(len);
        State { xy, sign }
    }
    fn save(&self, data: &mut Value, s: &State) -> f64 {
        let left = self
            .kind
            .iter()
            .enumerate()
            .map(|(i, &k)| s.xy[2 * i] - self.shapes[k].r[0])
            .fold(f64::MAX, f64::min);
        let mut xmax: f64 = 0.;
        let round = |v: f64| (v * 1e6).round() / 1e6;
        for (i, p) in data["placements"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .enumerate()
        {
            let v: Vec<_> = self.shapes[self.kind[i]]
                .outline
                .iter()
                .map(|q| {
                    let x = round(s.xy[2 * i] - left + s.sign[i] * q[0]);
                    xmax = xmax.max(x);
                    [x, round(s.xy[2 * i + 1] + s.sign[i] * q[1])]
                })
                .collect();
            p["vertices"] = json!(v);
        }
        xmax
    }
    fn energy(
        &mut self,
        x: &[f64],
        s: &[f64],
        g: &mut [f64],
        f: f64,
        pressure: &mut [f64],
        active: &mut Neighbors,
    ) -> f64 {
        let n = s.len();
        let l = x[2 * n];
        let m = self.shapes.len();
        let mut e = f * l;
        g.fill(0.);
        g[2 * n] = f;
        pressure.fill(0.);
        for (i, &a) in self.kind.iter().enumerate() {
            let r = self.shapes[a].r;
            for t in 0..2 {
                let h = 2 * i + t;
                let d = (r[t] + 0.006 - x[h]).max(0.);
                let u = (x[h] + r[t] + 0.006 - if t == 0 { l } else { self.w }).max(0.);
                let q = 0.5 * (d * d + u * u);
                e += q;
                pressure[i] += q;
                g[h] += u - d;
                if t == 0 {
                    g[2 * n] -= u;
                }
            }
        }
        const SKIN: f64 = 22.;
        if active.ref_xy.is_empty()
            || x[..2 * n]
                .iter()
                .zip(&active.ref_xy)
                .any(|(p, q)| (p - q).abs() > SKIN * 0.5)
        {
            active.ref_xy = x[..2 * n].to_vec();
            active.pairs.clear();
            for (i, &a) in self.kind.iter().enumerate() {
                let r = self.shapes[a].r;
                for (j, &b) in self.kind[..i].iter().enumerate() {
                    let z = self.shapes[b].r;
                    if (x[2 * i] - x[2 * j]).abs() > r[0] + z[0] + SKIN + GAP
                        || (x[2 * i + 1] - x[2 * j + 1]).abs() > r[1] + z[1] + SKIN + GAP
                    {
                        continue;
                    }
                    let code = 2 * (a * m + b) + (s[i] * s[j] < 0.) as usize;
                    active.pairs.push((i, j, code));
                }
            }
        }
        let mut near = std::mem::take(&mut self.near);
        near.resize_with(n * n, Default::default);
        for &(i, j, code) in &active.pairs {
            let a = self.kind[i];
            let b = self.kind[j];
            let r = self.shapes[a].r;
            let z = self.shapes[b].r;
            let dx = x[2 * j] - x[2 * i];
            let dy = x[2 * j + 1] - x[2 * i + 1];
            if dx.abs() > r[0] + z[0] + GAP || dy.abs() > r[1] + z[1] + GAP {
                continue;
            }
            let c = self.cache[code].get_or_insert_with(|| {
                Contact::make(
                    &self.shapes[a].polygons,
                    &self.shapes[b].polygons,
                    s[i] * s[j],
                )
            });
            let local = &mut near[i * n + j];
            if local.0 != code {
                *local = (code, Default::default());
            }
            let (v, d) = local.1.penalty(c, s[i] * dx, s[i] * dy);
            if v == 0. {
                continue;
            }
            e += v;
            pressure[i] += v;
            pressure[j] += v;
            for t in 0..2 {
                g[2 * j + t] += s[i] * d[t];
                g[2 * i + t] -= s[i] * d[t];
            }
        }
        self.near = near;
        e
    }
    fn relax(&mut self, s: &mut State, f: f64, steps: usize, pressure: &mut [f64]) -> f64 {
        let mut active = Neighbors::default();
        let mut func =
            |x: &[f64], g: &mut [f64]| Some(self.energy(x, &s.sign, g, f, pressure, &mut active));
        let (v, _) = lbfgs::minimize(&mut func, &mut s.xy, steps);
        v
    }
    fn finish(&mut self, mut s: State, best: &mut State) -> bool {
        let mut p = vec![0.; s.sign.len()];
        self.relax(&mut s, 0.08, 115, &mut p);
        self.relax(&mut s, 0.003, 160, &mut p);
        let err = self.relax(&mut s, 0., 280, &mut p);
        if err < 0.00001 && s.xy.last() < best.xy.last() {
            *best = s;
            return true;
        }
        false
    }
    fn search(&mut self, rng: &mut StdRng, best: &mut State, seconds: f64) -> (usize, usize, f64) {
        let start = Instant::now();
        let n = self.kind.len();
        let mut a = best.clone();
        let mut heat = vec![0.; n];
        let force = 1.1;
        let mut merit = self.relax(&mut a, force, 220, &mut heat);
        self.finish(a.clone(), best);
        let first = best.xy[2 * n];
        let (mut tries, mut takes) = (0, 0);
        while start.elapsed().as_secs_f64() < seconds {
            let mut b = a.clone();
            let i = if rng.gen_bool(0.65) {
                let mut v = rng.gen_range(0.0..heat.iter().sum::<f64>().max(1e-12));
                heat.iter()
                    .position(|d| {
                        v -= d;
                        v <= 0.
                    })
                    .unwrap_or(0)
            } else {
                rng.gen_range(0..n)
            };
            let sh = &self.shapes[self.kind[i]];
            let js: Vec<_> = (0..n)
                .filter(|&j| self.kind[i] != self.kind[j] && self.shapes[self.kind[j]].id == sh.id)
                .collect();
            if !js.is_empty() && rng.gen_bool(0.7) {
                let j = js[rng.gen_range(0..js.len())];
                b.xy.swap(2 * i, 2 * j);
                b.xy.swap(2 * i + 1, 2 * j + 1);
                b.sign.swap(i, j);
            } else if rng.gen_bool(0.55) {
                b.sign[i] *= -1.;
            } else {
                let amp = rng.gen_range(5.0..80.);
                b.xy[2 * i] += rng.gen_range(-amp..amp);
                b.xy[2 * i + 1] += rng.gen_range(-amp..amp);
            }
            let mut h = vec![0.; n];
            let v = self.relax(&mut b, force, 100, &mut h);
            tries += 1;
            if v < merit {
                let delta = merit - v;
                merit = v;
                a = b;
                heat = h;
                takes += 1;
                if delta > 1.5 || takes % 4 == 0 {
                    self.finish(a.clone(), best);
                }
            }
        }
        if takes > 0 {
            self.finish(a, best);
        }
        (tries, takes, first)
    }
}
fn main() {
    let args: Vec<_> = env::args().collect();
    let d = read(&args[1]);
    let mut j = Job::new(d.clone());
    if args[2] == "prepare" {
        return j.prepare(&args[3]);
    }
    j.mode = match env::var("MODE").as_deref() {
        Ok("one") => Mode::One,
        Ok("set") => Mode::Set,
        Ok("free") | Err(_) => Mode::Free,
        Ok(m) => panic!("unknown mode {m}"),
    };
    assert!(j.mode == Mode::Free || (env::var_os("CLUSTER").is_some() && env::var_os("MUTATE").is_none()), "only the cluster search keeps the turns");
    if let Ok(file) = env::var("NFP") {
        j.recall(&file);
    }
    let secs: f64 = args[2].parse().unwrap();
    let output = Path::new(&args[3]);
    fs::create_dir_all(output).unwrap();
    for file in &args[4..] {
        if env::var_os("MUTATE").is_some() {
            j.mutants(&d, file, output, secs);
            continue;
        }
        let now = Instant::now();
        let mut d = read(file);
        assert_eq!(d["markers"].as_array().unwrap().len(), 1);
        let mut s = j.load(&d);
        // FRESH=1: the input may overlap, so any valid result counts, and none is written without one.
        if env::var_os("FRESH").is_some() {
            *s.xy.last_mut().unwrap() *= 1.3;
        }
        let old = *s.xy.last().unwrap();
        let seed = |k: &str, d: u64| env::var(k).ok().and_then(|v| v.parse().ok()).unwrap_or(d);
        let (tr, tk, first) = if env::var_os("CLUSTER").is_some() {
            j.cluster(&mut StdRng::seed_from_u64(seed("SEED", 1)), &mut s, secs)
        } else if env::var_os("EXCHANGE").is_some() {
            j.exchange(
                &mut StdRng::seed_from_u64(
                    env::var("EXCHANGE_SEED")
                        .ok()
                        .and_then(|s| s.parse().ok())
                        .unwrap_or(977),
                ),
                &mut s,
                secs,
            )
        } else if env::var_os("JUMP").is_some() {
            j.release(
                &mut StdRng::seed_from_u64(
                    env::var("JUMP_SEED")
                        .ok()
                        .and_then(|x| x.parse().ok())
                        .unwrap_or(321),
                ),
                &mut s,
                secs,
            )
        } else {
            j.search(&mut StdRng::seed_from_u64(123), &mut s, secs)
        };
        let new = j.save(&mut d, &s);
        let name = Path::new(file).file_name().unwrap();
        if s.xy.last().unwrap() < &old {
            fs::write(output.join(name), d.to_string()).unwrap();
        }
        println!(
            "{} {:.3} {:.3} {:.3} {:.3} {} {} {:.2}",
            name.to_string_lossy(),
            old,
            first,
            new,
            old - new,
            tr,
            tk,
            now.elapsed().as_secs_f64()
        );
    }
}
