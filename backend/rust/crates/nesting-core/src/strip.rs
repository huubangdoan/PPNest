use std::f64::consts::PI;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use rand::{Rng, SeedableRng};
use rand_chacha::ChaCha8Rng;

use crate::geom::Pt;
use crate::model::{AnglePolicy, PieceType, Sheet};
use crate::sep::geo::P;
use crate::sep::layout::{raw_bb, Layout, Pose, Shape};

pub const STRIP_HALF_GAP: f64 = 0.001;

const EDGE_CLEARANCE: f64 = 1e-6;
const START_DENSITY: f64 = 0.70;
const START_GROWTH: f64 = 1.04;
const EXPLORE_SHARE: f64 = 0.75;
const FIRST_SHRINK: f64 = 0.01;
const EXPLORE_SHRINK: f64 = 0.0015;
const SQUEEZE_SHRINK: f64 = 0.0006;
const SQUEEZE_SHRINK_END: f64 = 0.00004;
const RESTART_SHARE: f64 = 0.2;
const ADOPT_MARGIN: f64 = 0.002;

#[derive(Clone, Copy, Debug)]
pub struct StripItem {
    pub shape: usize,
    pub set_id: usize,
}

#[derive(Clone, Debug)]
pub struct StripLayout {
    pub length: f64,
    pub poses: Vec<Pose>,
}

pub struct StripTask<'a> {
    pub shapes: &'a [Shape],
    pub items: &'a [StripItem],
    pub areas: &'a [f64],
    pub width: f64,
    pub half_gap: f64,
    pub obstacles: Vec<Vec<Pt>>,
    pub warm: Option<StripLayout>,
}

pub fn build_shape(piece: &PieceType, angles: &[f64], half_gap: f64) -> Shape {
    let mut restricted = piece.clone();
    restricted.angle_policy = AnglePolicy::Discrete(angles.to_vec());
    Shape::from_piece_type_with_extra_angles(&restricted, half_gap, &[], 1)
}

impl StripTask<'_> {
    fn total_area(&self) -> f64 {
        self.items.iter().map(|item| self.areas[item.shape]).sum()
    }

    fn shortest_length(&self) -> f64 {
        let longest_item = self
            .items
            .iter()
            .map(|item| {
                self.shapes[item.shape]
                    .rot_bb
                    .iter()
                    .map(|bb| bb.w())
                    .fold(f64::INFINITY, f64::min)
            })
            .fold(0.0, f64::max);
        longest_item.max(self.measure_obstacles()) + EDGE_CLEARANCE
    }

    fn sheet(&self, length: f64) -> Sheet {
        Sheet {
            l: length,
            w: self.width,
            obstacles: self.obstacles.clone(),
        }
    }

    fn obstacle_area(&self) -> f64 {
        self.obstacles
            .iter()
            .map(|polygon| crate::geom::signed_area(polygon).abs())
            .sum()
    }

    fn scattered_layout(&self, length: f64, rng: &mut ChaCha8Rng) -> Vec<Pose> {
        let mut order: Vec<usize> = (0..self.items.len()).collect();
        order.sort_by(|&a, &b| {
            self.areas[self.items[b].shape].total_cmp(&self.areas[self.items[a].shape])
        });
        let mut poses = vec![Pose { ang: 0.0, c: P::new(0.0, 0.0) }; self.items.len()];
        let count = order.len().max(1) as f64;
        for (rank, index) in order.into_iter().enumerate() {
            let shape = &self.shapes[self.items[index].shape];
            let angle_index = rng.gen_range(0..shape.allowed_angles.len());
            let bb = shape.rot_bb[angle_index];
            let spread = ((rank as f64 * 0.618_034) + rng.gen_range(0.0..1.0 / count)).fract();
            let x = -bb.x0 + spread * (length - bb.w()).max(0.0);
            let y = -bb.y0 + rng.gen_range(0.0..=1.0) * (self.width - bb.h()).max(0.0);
            poses[index] = Pose {
                ang: shape.allowed_angles[angle_index],
                c: P::new(x, y),
            };
        }
        poses
    }

    fn layout_from(&self, length: f64, poses: &[Pose]) -> Layout<'_> {
        let items = self
            .items
            .iter()
            .zip(poses)
            .map(|(item, &pose)| (item.shape, item.set_id, pose))
            .collect();
        Layout::new(self.shapes, &self.sheet(length), items, self.half_gap)
    }

    fn stacked_layout(&self) -> StripLayout {
        let mut order: Vec<usize> = (0..self.items.len()).collect();
        let bounds = |index: usize| self.shapes[self.items[index].shape].rot_bb[0];
        order.sort_by(|&a, &b| bounds(b).w().total_cmp(&bounds(a).w()));
        let mut poses = vec![Pose { ang: 0.0, c: P::new(0.0, 0.0) }; self.items.len()];
        let mut column_start = self.measure_obstacles();
        let mut column_end = column_start;
        let mut y = 0.0;
        let gap = 2.0 * self.half_gap + 2.0 * STRIP_HALF_GAP;
        for index in order {
            let bb = bounds(index);
            if y > 0.0 && y + bb.h() > self.width {
                column_start = column_end + gap;
                y = 0.0;
            }
            poses[index] = Pose {
                ang: self.shapes[self.items[index].shape].allowed_angles[0],
                c: P::new(column_start - bb.x0, y - bb.y0),
            };
            y += bb.h() + gap;
            column_end = column_end.max(column_start + bb.w());
        }
        StripLayout {
            length: self.measure(&poses),
            poses,
        }
    }

    fn measure_obstacles(&self) -> f64 {
        self.obstacles
            .iter()
            .flatten()
            .map(|p| p.x)
            .fold(0.0, f64::max)
    }

    pub fn measure(&self, poses: &[Pose]) -> f64 {
        let items_end = self
            .items
            .iter()
            .zip(poses)
            .map(|(item, &pose)| raw_bb(&self.shapes[item.shape], pose).x1)
            .fold(0.0, f64::max);
        items_end.max(self.measure_obstacles())
    }
}

struct SharedBest {
    layout: Mutex<Option<StripLayout>>,
}

impl SharedBest {
    fn offer(&self, candidate: &StripLayout) {
        let mut best = self.layout.lock().unwrap();
        if best.as_ref().is_none_or(|b| candidate.length < b.length) {
            *best = Some(candidate.clone());
        }
    }

    fn better_than(&self, length: f64) -> Option<StripLayout> {
        let best = self.layout.lock().unwrap();
        best.as_ref()
            .filter(|b| b.length < length * (1.0 - ADOPT_MARGIN))
            .cloned()
    }
}

fn record(task: &StripTask, layout: &mut Layout, deadline: Instant) -> StripLayout {
    layout.compact_left_feasible(deadline);
    let poses = layout.snapshot();
    StripLayout {
        length: task.measure(&poses),
        poses,
    }
}

fn first_feasible<'a>(
    task: &'a StripTask,
    deadline: Instant,
    rng: &mut ChaCha8Rng,
) -> Option<(Layout<'a>, StripLayout)> {
    if let Some(warm) = &task.warm {
        let mut layout = task.layout_from(warm.length + EDGE_CLEARANCE, &warm.poses);
        if layout.separate(deadline, 60, 3, rng) {
            let best = record(task, &mut layout, deadline);
            return Some((layout, best));
        }
    }
    let mut length = ((task.total_area() + task.obstacle_area()) / (task.width * START_DENSITY))
        .max(task.shortest_length());
    let start = task.scattered_layout(length, rng);
    let mut layout = task.layout_from(length, &start);
    while Instant::now() < deadline {
        if layout.separate(deadline, 40, 2, rng) {
            let best = record(task, &mut layout, deadline);
            return Some((layout, best));
        }
        length *= START_GROWTH;
        layout.set_sheet_x1(length);
        layout.reset_weights();
    }
    None
}

fn explore(
    task: &StripTask,
    layout: &mut Layout,
    best: &mut StripLayout,
    shared: &SharedBest,
    deadline: Instant,
    rng: &mut ChaCha8Rng,
) {
    let floor = task.shortest_length();
    let mut shrink = FIRST_SHRINK;
    while Instant::now() < deadline {
        let target = (best.length * (1.0 - shrink)).max(floor);
        if target >= best.length {
            return;
        }
        layout.set_sheet_x1(target);
        layout.reset_weights();
        if layout.separate(deadline, 100, 2, rng) {
            *best = record(task, layout, deadline);
            shared.offer(best);
            continue;
        }
        if shrink > EXPLORE_SHRINK {
            shrink = (shrink * 0.5).max(EXPLORE_SHRINK);
        }
        if let Some(better) = shared.better_than(best.length) {
            *best = better;
            layout.restore(&best.poses);
        } else if rng.gen_bool(RESTART_SHARE) {
            layout.restore(&best.poses);
        }
        layout.swap_disrupt_forced(rng, true);
    }
}

fn squeeze(
    task: &StripTask,
    layout: &mut Layout,
    best: &mut StripLayout,
    shared: &SharedBest,
    deadline: Instant,
    rng: &mut ChaCha8Rng,
) {
    if let Some(better) = shared.better_than(best.length) {
        *best = better;
    }
    let floor = task.shortest_length();
    let started = Instant::now();
    let budget = deadline.saturating_duration_since(started).as_secs_f64().max(1e-3);
    while Instant::now() < deadline {
        let progress = (started.elapsed().as_secs_f64() / budget).min(1.0);
        let shrink = SQUEEZE_SHRINK + (SQUEEZE_SHRINK_END - SQUEEZE_SHRINK) * progress;
        let target = (best.length * (1.0 - shrink)).max(floor);
        if target >= best.length {
            return;
        }
        layout.restore(&best.poses);
        layout.set_sheet_x1(target);
        layout.reset_weights();
        if layout.separate(deadline, 40, 2, rng) {
            *best = record(task, layout, deadline);
            shared.offer(best);
        }
    }
}

fn run_island(task: &StripTask, shared: &SharedBest, deadline: Instant, seed: u64) {
    let started = Instant::now();
    let mut rng = ChaCha8Rng::seed_from_u64(seed);
    let Some((mut layout, mut best)) = first_feasible(task, deadline, &mut rng) else {
        return;
    };
    shared.offer(&best);
    let budget = deadline.saturating_duration_since(started);
    let explore_deadline = started + budget.mul_f64(EXPLORE_SHARE);
    explore(task, &mut layout, &mut best, shared, explore_deadline, &mut rng);
    squeeze(task, &mut layout, &mut best, shared, deadline, &mut rng);
}

pub fn nest_strip(
    task: &StripTask,
    budget: Duration,
    threads: usize,
    seed: u64,
) -> StripLayout {
    if task.items.is_empty() {
        return StripLayout {
            length: task.measure(&[]),
            poses: Vec::new(),
        };
    }
    let deadline = Instant::now() + budget;
    let shared = SharedBest {
        layout: Mutex::new(None),
    };
    std::thread::scope(|scope| {
        for island in 0..threads.max(1) {
            let shared = &shared;
            scope.spawn(move || {
                run_island(task, shared, deadline, seed.wrapping_mul(1009) + island as u64)
            });
        }
    });
    let found = shared.layout.into_inner().unwrap();
    found.unwrap_or_else(|| task.stacked_layout())
}

pub const UPRIGHT: f64 = 0.0;
pub const TURNED: f64 = PI;
