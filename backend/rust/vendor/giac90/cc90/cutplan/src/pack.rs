//! Giác một sơ đồ: xếp hết các mảnh lên dải vải ngắn nhất, bằng Sparrow với góc 0° và 180°.

use std::time::{Duration, Instant};

use anyhow::Result;
use jagua_rs::geometry::DTransformation;
use jagua_rs::io::export::int_to_ext_transformation;
use jagua_rs::io::import::ext_to_int_transformation;
use jagua_rs::io::ext_repr::{ExtItem, ExtOrientation, ExtRotation, ExtSPolygon, ExtShape};
use jagua_rs::io::import::Importer;
use jagua_rs::probs::spp::entities::{SPInstance, SPPlacement, SPSolution};
use jagua_rs::probs::spp::io::ext_repr as spp;
use rand::rngs::Xoshiro256PlusPlus;
use rand::{Rng, SeedableRng};
use sparrow::config::DEFAULT_SPARROW_CONFIG;
use sparrow::consts::LBF_SAMPLE_CONFIG;
use sparrow::optimizer::compress::compression_phase;
use sparrow::optimizer::explore::exploration_phase;
use sparrow::optimizer::lbf::LBFBuilder;
use sparrow::optimizer::separator::Separator;
use sparrow::util::listener::DummySolListener;
use sparrow::util::terminator::Terminator;

use crate::model::{Layout, Mode, Order, Pose, signed_area};

/// Nới khổ vải cho sai số f32; `Layout::settle` đẩy mảnh về, nhỏ hơn nhiều so với 0,01 mm đề cho phép.
const SLACK: f64 = 0.001;

pub struct Until(pub Instant);

impl Terminator for Until {
    fn kill(&self) -> bool {
        Instant::now() >= self.0
    }
    fn new_timeout(&mut self, t: Duration) {
        self.0 = Instant::now() + t;
    }
    fn timeout_at(&self) -> Option<Instant> {
        Some(self.0)
    }
}

/// Bài toán của Sparrow, và với mỗi loại mảnh của nó: mảnh trong rập và hướng cố định nếu có.
struct Problem {
    inst: SPInstance,
    kinds: Vec<(usize, bool)>,
}

fn problem(order: &Order, ratio: &[usize], mode: Mode) -> Result<Problem> {
    let cfg = DEFAULT_SPARROW_CONFIG;
    let exact = std::env::var_os("EXACT").is_some();
    let importer = Importer::new(cfg.cde_config, if exact { None } else { cfg.poly_simpl_tolerance }, if exact { None } else { cfg.narrow_concavity_cutoff_ratio });
    // Số bộ xoay 180° của mỗi cỡ, chia đôi; phần lẻ luân phiên giữa các cỡ.
    let mut odd = 0;
    let turned: Vec<usize> = ratio.iter().map(|n| { let up = n % 2 * (odd % 2); odd += n % 2; n / 2 + up }).collect();
    let (mut items, mut kinds) = (Vec::new(), Vec::new());
    for (k, p) in order.pieces.iter().enumerate() {
        let n = ratio[p.size];
        let split = if mode == Mode::Set { vec![(false, n - turned[p.size]), (true, turned[p.size])] } else { vec![(false, n)] };
        for (flip, sets) in split {
            if sets == 0 {
                continue;
            }
            let mut v: Vec<(f32, f32)> = p.verts.iter().map(|v| (v[0] as f32, v[1] as f32)).collect();
            if signed_area(&p.verts) < 0.0 {
                v.reverse();
            }
            v.dedup();
            if v.first() == v.last() {
                v.pop();
            }
            let angles = match (mode, flip) {
                (Mode::Free, _) => vec![0.0, 180.0],
                (_, false) => vec![0.0],
                (_, true) => vec![180.0],
            };
            items.push(spp::ExtItem {
                base: ExtItem {
                    id: kinds.len() as u64,
                    orientation: ExtOrientation { rotation: ExtRotation::Discrete { angles }, reflection_axes: vec![] },
                    shape: ExtShape::SimplePolygon(ExtSPolygon(v)),
                    min_quality: None,
                },
                demand: (sets * p.qty) as u64,
            });
            kinds.push((k, flip));
        }
    }
    let ext = spp::ExtSPInstance { name: String::new(), min_item_separation: 0.0, items, strip_height: (order.w + 2.0 * SLACK) as f32 };
    Ok(Problem { inst: jagua_rs::probs::spp::io::import_instance(&importer, &ext)?, kinds })
}

fn layout(order: &Order, ratio: &[usize], kinds: &[(usize, bool)], inst: &SPInstance, sol: &SPSolution) -> Result<Layout> {
    let mut prob = jagua_rs::probs::spp::entities::SPProblem::new(inst.clone())?;
    prob.restore(sol);
    let poses = prob.layout().placed_items().values().map(|pi| {
        let t = int_to_ext_transformation(&pi.d_transf(), &pi.item().shape_orig().pre_transform);
        let (x, y) = t.translation();
        Pose { piece: kinds[pi.item().idx()].0, flip: t.rotation().cos() < 0.0, x: f64::from(x), y: f64::from(y) - SLACK }
    }).collect();
    Ok(Layout::settle(order, ratio, poses))
}

/// Một sơ đồ đã giác, kèm lời giải của Sparrow để lần sau giác tiếp từ đó.
#[derive(Clone)]
pub struct Packed {
    pub layout: Layout,
    sol: SPSolution,
}

/// Một lượt chạy. `workers` luồng cùng gỡ chồng lấn trên một lời giải.
pub fn pack(order: &Order, ratio: &[usize], mode: Mode, end: Instant, workers: usize, seed: u64, warm: Option<&Packed>) -> Result<Packed> {
    let p = problem(order, ratio, mode)?;
    let mut rng = Xoshiro256PlusPlus::seed_from_u64(seed);
    let start = Instant::now();
    let budget = end.saturating_duration_since(start);
    let prob = match warm {
        Some(w) => {
            let mut prob = jagua_rs::probs::spp::entities::SPProblem::new(p.inst.clone())?;
            prob.restore(&w.sol);
            prob
        }
        None => LBFBuilder::new(p.inst.clone(), Xoshiro256PlusPlus::seed_from_u64(rng.next_u64()), LBF_SAMPLE_CONFIG)?.construct()?.prob,
    };
    let mut best = prob.save();
    let mut cfg = DEFAULT_SPARROW_CONFIG;
    cfg.expl_cfg.separator_config.n_workers = workers;
    cfg.cmpr_cfg.separator_config.n_workers = workers;
    let mut sep = Separator::new(prob, Xoshiro256PlusPlus::seed_from_u64(rng.next_u64()), cfg.expl_cfg.separator_config);
    // Bước co lớn trước để qua nhanh đoạn dễ, rồi nhỏ dần.
    let steps = [(0.02, Some(1)), (0.005, Some(2)), (0.001, None)];
    for &(step, fails) in &steps[if warm.is_some() { 2 } else { 0 }..] {
        let until = Until(start + budget.mul_f64(0.8));
        if until.kill() {
            break;
        }
        if sep.change_strip_width(best.strip_width(), None).is_err() {
            break;
        }
        sep.rollback(&best, None);
        let mut e = cfg.expl_cfg;
        (e.shrink_step, e.max_conseq_failed_attempts) = (step, fails);
        let found = exploration_phase(&mut sep, &mut DummySolListener, &until, &e);
        if let Some(s) = found.into_iter().last().filter(|s| s.strip_width() <= best.strip_width()) {
            best = s;
        }
    }
    let mut c = cfg.cmpr_cfg;
    c.time_limit = end.saturating_duration_since(Instant::now());
    if c.time_limit > Duration::from_millis(50) {
        let mut sep = Separator::new(sep.prob, Xoshiro256PlusPlus::seed_from_u64(rng.next_u64()), c.separator_config);
        best = compression_phase(&mut sep, &best, &mut DummySolListener, &Until(end), &c);
    }
    Ok(Packed { layout: layout(order, ratio, &p.kinds, &p.inst, &best)?, sol: best })
}

/// `runs` lượt độc lập cùng lúc, lấy sơ đồ ngắn nhất.
pub fn pack_best(order: &Order, ratio: &[usize], mode: Mode, end: Instant, runs: usize, workers: usize, seed: u64, warm: Option<&Packed>) -> Result<Packed> {
    let all: Vec<Result<Packed>> = std::thread::scope(|s| {
        let h: Vec<_> = (0..runs as u64).map(|r| s.spawn(move || pack(order, ratio, mode, end, workers, seed * 1000 + r, warm))).collect();
        h.into_iter().map(|t| t.join().unwrap_or_else(|_| Err(anyhow::anyhow!("lượt giác bị lỗi")))).collect()
    });
    let mut err = None;
    let mut best: Option<Packed> = None;
    for r in all {
        match r {
            Ok(l) if best.as_ref().is_none_or(|b| l.layout.len < b.layout.len) => best = Some(l),
            Ok(_) => {}
            Err(e) => err = Some(e),
        }
    }
    best.ok_or_else(|| err.unwrap_or_else(|| anyhow::anyhow!("không có lượt nào")))
}

/// Giác tiếp từ một sơ đồ có sẵn: khám phá quanh nó rồi nén. Trả về sơ đồ ngắn nhất tìm được, có thể vẫn là sơ đồ cũ.
pub fn improve(order: &Order, from: &Layout, end: Instant, workers: usize, seed: u64, log: bool) -> Result<Layout> {
    let p = problem(order, &from.ratio, Mode::Free)?;
    let mut prob = jagua_rs::probs::spp::entities::SPProblem::new(p.inst.clone())?;
    // Nới nhẹ để sai số f32 không thành chồng lấn ngay ở bước đầu.
    let open = std::env::var("OPEN").ok().and_then(|v| v.parse().ok()).unwrap_or(1.003);
    prob.change_strip_width((from.len * open + 0.01) as f32)?;
    let mid = |q: &Pose| { let x: Vec<f64> = order.pieces[q.piece].verts.iter().map(|v| q.place(*v)[0]).collect(); (x.iter().fold(f64::MAX, |a, b| a.min(*b)) + x.iter().fold(f64::MIN, |a, b| a.max(*b))) / 2.0 };
    for q in &from.poses {
        let item_idx = p.kinds.iter().position(|k| k.0 == q.piece).unwrap();
        let ext = DTransformation::new(if q.flip { std::f32::consts::PI } else { 0.0 }, ((q.x + (open - 1.0) * mid(q)) as f32, (q.y + SLACK) as f32));
        let d_transf = ext_to_int_transformation(&ext, &p.inst.items[item_idx].0.shape_orig().pre_transform);
        prob.place_item(SPPlacement { item_idx, d_transf });
    }
    let mut rng = Xoshiro256PlusPlus::seed_from_u64(seed);
    let mut cfg = DEFAULT_SPARROW_CONFIG;
    cfg.expl_cfg.separator_config.n_workers = workers;
    cfg.cmpr_cfg.separator_config.n_workers = workers;
    let env = |n: &str, d: f64| std::env::var(n).ok().and_then(|v| v.parse().ok()).unwrap_or(d);
    cfg.expl_cfg.shrink_step = env("STEP", 0.001) as f32;
    let start = Instant::now();
    let budget = end.saturating_duration_since(start);
    let mut sep = Separator::new(prob, Xoshiro256PlusPlus::seed_from_u64(rng.next_u64()), cfg.expl_cfg.separator_config);
    if log {
        let back = layout(order, &from.ratio, &p.kinds, &p.inst, &sep.prob.save())?;
        let key = |l: &Layout| { let mut v: Vec<_> = l.poses.iter().map(|q| (q.piece, q.flip, q.x.round() as i64, q.y.round() as i64)).collect(); v.sort(); v };
        let (a, b) = (key(from), key(&back));
        eprintln!("raw loss {} pieces {} differ {} {:?} {:?}", sep.ct.get_total_loss(), a.len(), a.iter().zip(&b).filter(|(x, y)| x != y).count(), &a[..3], &b[..3]);
        for (i, (pk, pi)) in sep.prob.layout().placed_items().iter().enumerate().filter(|(_, (pk, _))| sep.ct.get_loss(*pk) > 1.0).take(8) { let _ = pk; eprintln!("  {i} item {} bbox {:?} loss {}", pi.item().idx(), pi.shape().bbox(), sep.ct.get_loss(pk)); }
    }
    let (first, loss) = sep.separate(&Until(end), &mut DummySolListener);
    if log { eprintln!("start {:.1} loss {}", first.strip_width(), loss.get_total_loss()); }
    let mut best: Option<SPSolution> = (loss.get_total_loss() == 0.0).then_some(first);
    if best.is_some() {
        let found = exploration_phase(&mut sep, &mut DummySolListener, &Until(start + budget.mul_f64(env("EXPL", 0.8))), &cfg.expl_cfg);
        best = found.into_iter().last();
        if log { eprintln!("explored {:.1} at {:.0}s", best.as_ref().unwrap().strip_width(), start.elapsed().as_secs_f64()); }
    }
    let Some(b) = best else { return Ok(from.clone()) };
    let mut c = cfg.cmpr_cfg;
    c.time_limit = end.saturating_duration_since(Instant::now());
    let mut sep = Separator::new(sep.prob, Xoshiro256PlusPlus::seed_from_u64(rng.next_u64()), c.separator_config);
    let b = compression_phase(&mut sep, &b, &mut DummySolListener, &Until(end), &c);
    let l = layout(order, &from.ratio, &p.kinds, &p.inst, &b)?;
    Ok(if l.len < from.len { l } else { from.clone() })
}
