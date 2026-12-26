use std::time::{Duration, Instant};

use anyhow::Result;
use jagua_rs::io::export::int_to_ext_transformation;
use jagua_rs::io::ext_repr::{ExtItem, ExtOrientation, ExtRotation, ExtSPolygon, ExtShape};
use jagua_rs::io::import::Importer;
use jagua_rs::probs::spp::entities::{SPInstance, SPSolution};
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
const SLACK: f64 = 0.001;
const ROUND_JOIN_COS: f64 = 0.998_750_26;

fn solver_separation(min_gap: f64) -> f64 {
    if min_gap > 0.0 {
        min_gap / ROUND_JOIN_COS + 4.0 * SLACK
    } else {
        0.0
    }
}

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
struct Problem {
    inst: SPInstance,
    kinds: Vec<(usize, bool)>,
}

fn problem(order: &Order, ratio: &[usize], mode: Mode, min_gap: f64) -> Result<Problem> {
    let cfg = DEFAULT_SPARROW_CONFIG;
    let importer = Importer::new(
        cfg.cde_config,
        cfg.poly_simpl_tolerance,
        cfg.narrow_concavity_cutoff_ratio,
    );
    let flips = order.set_flips(ratio, mode);
    let (mut items, mut kinds) = (Vec::new(), Vec::new());
    for (k, p) in order.pieces.iter().enumerate() {
        let n = ratio[p.size];
        let split = if mode == Mode::Set {
            let turned_count = flips[p.size].iter().filter(|&&f| f).count();
            vec![(false, n - turned_count), (true, turned_count)]
        } else {
            vec![(false, n)]
        };
        for (flip, sets) in split {
            if sets == 0 {
                continue;
            }
            let mut v: Vec<(f32, f32)> =
                p.verts.iter().map(|v| (v[0] as f32, v[1] as f32)).collect();
            if signed_area(&p.verts) < 0.0 {
                v.reverse();
            }
            v.dedup();
            if v.first() == v.last() {
                v.pop();
            }
            let angles = match (mode, flip) {
                (Mode::Free, _) => match p.turned {
                    None => vec![0.0, 180.0],
                    Some(false) => vec![0.0],
                    Some(true) => vec![180.0],
                },
                (_, false) => vec![0.0],
                (_, true) => vec![180.0],
            };
            items.push(spp::ExtItem {
                base: ExtItem {
                    id: kinds.len() as u64,
                    orientation: ExtOrientation {
                        rotation: ExtRotation::Discrete { angles },
                        reflection_axes: vec![],
                    },
                    shape: ExtShape::SimplePolygon(ExtSPolygon(v)),
                    min_quality: None,
                },
                demand: (sets * p.qty) as u64,
            });
            kinds.push((k, flip));
        }
    }
    let sep = solver_separation(min_gap);
    let ext = spp::ExtSPInstance {
        name: String::new(),
        min_item_separation: sep as f32,
        items,
        strip_height: (order.w + 2.0 * sep + 2.0 * SLACK) as f32,
    };
    Ok(Problem {
        inst: jagua_rs::probs::spp::io::import_instance(&importer, &ext)?,
        kinds,
    })
}

fn layout(
    order: &Order,
    ratio: &[usize],
    kinds: &[(usize, bool)],
    inst: &SPInstance,
    sol: &SPSolution,
    min_gap: f64,
) -> Result<Layout> {
    let sep = solver_separation(min_gap);
    let mut prob = jagua_rs::probs::spp::entities::SPProblem::new(inst.clone())?;
    prob.restore(sol);
    let poses = prob
        .layout()
        .placed_items()
        .values()
        .map(|pi| {
            let t =
                int_to_ext_transformation(&pi.d_transf(), &pi.item().shape_orig().pre_transform);
            let (x, y) = t.translation();
            Pose {
                piece: kinds[pi.item().idx()].0,
                flip: t.rotation().cos() < 0.0,
                x: f64::from(x),
                y: f64::from(y) - sep - SLACK,
            }
        })
        .collect();
    Ok(Layout::settle(order, ratio, poses))
}
#[derive(Clone)]
pub struct Packed {
    pub layout: Layout,
    sol: SPSolution,
}
pub fn pack(
    order: &Order,
    ratio: &[usize],
    mode: Mode,
    min_gap: f64,
    end: Instant,
    workers: usize,
    seed: u64,
    warm: Option<&Packed>,
) -> Result<Packed> {
    if Instant::now() >= end {
        if let Some(w) = warm {
            return Ok(w.clone());
        }
    }
    let p = problem(order, ratio, mode, min_gap)?;
    let mut rng = Xoshiro256PlusPlus::seed_from_u64(seed);
    let start = Instant::now();
    let budget = end.saturating_duration_since(start);
    let prob = match warm {
        Some(w) => {
            let mut prob = jagua_rs::probs::spp::entities::SPProblem::new(p.inst.clone())?;
            prob.restore(&w.sol);
            prob
        }
        None => {
            LBFBuilder::new(
                p.inst.clone(),
                Xoshiro256PlusPlus::seed_from_u64(rng.next_u64()),
                LBF_SAMPLE_CONFIG,
            )?
            .construct()?
            .prob
        }
    };
    let mut best = prob.save();
    if Instant::now() >= end {
        return Ok(Packed {
            layout: layout(order, ratio, &p.kinds, &p.inst, &best, min_gap)?,
            sol: best,
        });
    }
    let mut cfg = DEFAULT_SPARROW_CONFIG;
    cfg.expl_cfg.separator_config.n_workers = workers;
    cfg.cmpr_cfg.separator_config.n_workers = workers;
    let mut sep = Separator::new(
        prob,
        Xoshiro256PlusPlus::seed_from_u64(rng.next_u64()),
        cfg.expl_cfg.separator_config,
    );
    let steps = [(0.02, Some(1)), (0.005, Some(2)), (0.001, None)];
    for &(step, fails) in &steps[if warm.is_some() { 1 } else { 0 }..] {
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
        if let Some(s) = found
            .into_iter()
            .last()
            .filter(|s| s.strip_width() <= best.strip_width())
        {
            best = s;
        }
    }
    let mut c = cfg.cmpr_cfg;
    c.time_limit = end.saturating_duration_since(Instant::now());
    if c.time_limit > Duration::from_millis(50) {
        let mut sep = Separator::new(
            sep.prob,
            Xoshiro256PlusPlus::seed_from_u64(rng.next_u64()),
            c.separator_config,
        );
        best = compression_phase(&mut sep, &best, &mut DummySolListener, &Until(end), &c);
    }
    Ok(Packed {
        layout: layout(order, ratio, &p.kinds, &p.inst, &best, min_gap)?,
        sol: best,
    })
}
pub fn pack_best(
    order: &Order,
    ratio: &[usize],
    mode: Mode,
    min_gap: f64,
    end: Instant,
    runs: usize,
    workers: usize,
    seed: u64,
    warm: Option<&Packed>,
) -> Result<Packed> {
    let all: Vec<Result<Packed>> = std::thread::scope(|s| {
        let h: Vec<_> = (0..runs as u64)
            .map(|r| {
                s.spawn(move || {
                    pack(order, ratio, mode, min_gap, end, workers, seed * 1000 + r, warm)
                })
            })
            .collect();
        h.into_iter()
            .map(|t| {
                t.join()
                    .unwrap_or_else(|_| Err(anyhow::anyhow!("lượt giác bị lỗi")))
            })
            .collect()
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
