use std::collections::{BTreeSet, HashMap};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde_json::{json, Map, Value};

use crate::geom::Pt;
use crate::model::{parse_instance, PieceType, ShapeSpec};
use crate::plan_choice::{
    choose_layers, fabric_length, relax, size_ladder, split_layers, staircase_steps, LayerPlan, MarkerOption,
};
use crate::sep::geo::{point_in_poly, pt_seg_dist_sq, seg_intersect, P};
use crate::sep::layout::{Pose, Shape};
use crate::strip::{build_shape, nest_strip, StripItem, StripLayout, StripTask, STRIP_HALF_GAP, TURNED, UPRIGHT};

const SIZE_SEQUENCE: [&str; 6] = ["XS", "S", "M", "L", "XL", "XXL"];
const MAX_LAYERS_LIMIT: usize = 80;
const MAX_TABLE_LENGTH_MM: f64 = 8000.0;
const SURVEY_THREAD_SECONDS: f64 = 1.2;
const MIN_SURVEY_OPTIONS: usize = 12;
const SURVEY_SHARE: f64 = 0.30;
const SHORTLIST_SHARE: f64 = 0.35;
const JOIN_GAP: f64 = 0.01;
const MAX_JOINED_SETS: usize = 8;
const MIN_FABRIC_SHARE: f64 = 0.03;
const NEAR_LIMIT: f64 = 1.08;
const DENSEST_EXPECTED: f64 = 0.92;
const LOOSEST_EXPECTED: f64 = 0.65;
const MAX_TABLE_SETS: usize = 24;
const TABLE_SURVEY_SHARE: f64 = 0.3;
const TABLE_CLIMB_SHARE: f64 = 0.25;
const TABLE_CLIMBS: usize = 2;
const CLIMB_SLACK: f64 = 1.03;
const MIN_PLAN_COUNT: usize = 3;
const COORDINATE_STEPS: f64 = 10_000.0;
const VARIANTS_PER_PIECE: usize = 3;
const SPARE_SETS: usize = 2;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Direction {
    OneWay,
    PerSet,
    Free,
}

#[derive(Clone, Copy)]
enum Variant {
    Upright = 0,
    Turned = 1,
    Either = 2,
}

struct OrderPiece {
    id: String,
    size: usize,
    quantity: usize,
    raw: Vec<Pt>,
    shape: PieceType,
}

struct LockedPiece {
    set_id: usize,
    piece: usize,
    angle: f64,
    vertices: Vec<Pt>,
    locked: bool,
}

struct Request {
    width: f64,
    sizes: Vec<String>,
    order: Vec<usize>,
    pieces: Vec<OrderPiece>,
    direction: Direction,
    rotations: Map<String, Value>,
    set_directions: HashMap<usize, bool>,
    max_layers: Option<usize>,
    max_sets: Option<usize>,
    max_length: Option<f64>,
    min_gap: f64,
    ratio: Option<Vec<usize>>,
    existing: Vec<LockedPiece>,
    budget: Duration,
    threads: usize,
}

struct Candidate {
    counts: Vec<usize>,
    items: Vec<StripItem>,
    layout: Option<StripLayout>,
    spent: usize,
}

struct Workshop<'a> {
    request: &'a Request,
    shapes: Vec<Shape>,
    areas: Vec<f64>,
}

struct CutPlan {
    name: &'static str,
    layers: LayerPlan,
    max_layers: usize,
}

fn positive_integer(options: &Value, key: &str) -> Result<Option<usize>, String> {
    match options.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(value) => value
            .as_u64()
            .filter(|&n| n > 0)
            .map(|n| Some(n as usize))
            .ok_or_else(|| format!("{key} phải là số nguyên dương")),
    }
}

fn non_negative_number(options: &Value, key: &str) -> Result<f64, String> {
    match options.get(key) {
        None | Some(Value::Null) => Ok(0.0),
        Some(value) => value
            .as_f64()
            .filter(|&n| n.is_finite() && n >= 0.0)
            .ok_or_else(|| format!("{key} phải là số không âm")),
    }
}

fn read_counts(value: &Value, sizes: &[String]) -> Result<Vec<usize>, String> {
    sizes
        .iter()
        .map(|size| match value.get(size) {
            None | Some(Value::Null) => Ok(0),
            Some(n) => n
                .as_u64()
                .map(|n| n as usize)
                .ok_or_else(|| format!("Số lượng cỡ {size} phải là số nguyên không âm")),
        })
        .collect()
}

fn size_rank(size: &str) -> usize {
    SIZE_SEQUENCE
        .iter()
        .position(|&s| s == size)
        .unwrap_or(SIZE_SEQUENCE.len())
}

fn read_points(value: &Value) -> Option<Vec<Pt>> {
    value
        .as_array()?
        .iter()
        .map(|p| Some(Pt::new(p.get(0)?.as_f64()?, p.get(1)?.as_f64()?)))
        .collect()
}

fn read_pieces(data: &Value, sizes: &[String]) -> Result<Vec<OrderPiece>, String> {
    let entries = data["pieces"]
        .as_array()
        .ok_or("Thiếu danh sách chi tiết pieces")?;
    let wanted: Vec<(usize, &Value)> = entries
        .iter()
        .filter_map(|entry| {
            let size = entry["size"].as_str()?;
            Some((sizes.iter().position(|s| s == size)?, entry))
        })
        .collect();
    let plain: Vec<Value> = wanted
        .iter()
        .map(|(_, e)| json!({"id": e["id"], "quantity": e["quantity"], "vertices": e["vertices"]}))
        .collect();
    let text = json!({"L": 1e5, "W": data["W"], "pieces": plain}).to_string();
    let instance = parse_instance(&text)?;
    wanted
        .into_iter()
        .zip(instance.pieces)
        .map(|((size, _), shape)| {
            let ShapeSpec::Polygon { raw_verts } = shape.shape.clone() else {
                return Err(format!("Chi tiết {} không phải đa giác", shape.id));
            };
            Ok(OrderPiece {
                id: shape.id.clone(),
                size,
                quantity: shape.quantity,
                raw: raw_verts,
                shape,
            })
        })
        .collect()
}

fn read_existing(
    options: &Value,
    pieces: &[OrderPiece],
    sizes: &[String],
) -> Result<Vec<LockedPiece>, String> {
    let Some(entries) = options.get("placements").and_then(Value::as_array) else {
        return Ok(Vec::new());
    };
    entries
        .iter()
        .map(|entry| {
            let vertices = read_points(&entry["vertices"]).ok_or("Tọa độ chi tiết không hợp lệ")?;
            let piece = pieces
                .iter()
                .position(|p| {
                    entry["piece_id"] == p.id.as_str()
                        && entry["size"] == sizes[p.size].as_str()
                        && p.raw.len() == vertices.len()
                })
                .ok_or("Chi tiết trên sơ đồ không có trong bộ rập")?;
            Ok(LockedPiece {
                set_id: entry["set_id"].as_u64().ok_or("Thiếu set_id")? as usize,
                piece,
                angle: if entry["angle"] == 180 { TURNED } else { UPRIGHT },
                vertices,
                locked: entry["locked"] == true,
            })
        })
        .collect()
}

fn read_request(text: &str) -> Result<Request, String> {
    let root: Value = serde_json::from_str(text).map_err(|e| format!("JSON không hợp lệ: {e}"))?;
    let data = &root["data"];
    let options = &root["options"];
    let width = data["W"]
        .as_f64()
        .filter(|w| *w > 0.0)
        .ok_or("Thiếu khổ vải W")?;
    let ordered = data["order"].as_object().ok_or("Thiếu số lượng đơn hàng order")?;
    let mut sizes: Vec<String> = ordered
        .iter()
        .filter(|(_, n)| n.as_f64() != Some(0.0))
        .map(|(size, _)| size.clone())
        .collect();
    sizes.sort_by_key(|size| {
        (size_rank(size), size.parse::<u64>().unwrap_or(u64::MAX), size.clone())
    });
    if sizes.is_empty() {
        return Err("Đơn hàng không có sản phẩm nào".to_string());
    }
    let order = read_counts(&data["order"], &sizes)?;
    let pieces = read_pieces(data, &sizes)?;
    for (index, size) in sizes.iter().enumerate() {
        if !pieces.iter().any(|p| p.size == index) {
            return Err(format!("Cỡ {size} có trong đơn hàng nhưng không có rập"));
        }
    }
    if let Some(piece) = pieces.iter().find(|p| {
        let ys = || p.raw.iter().map(|v| v.y);
        ys().fold(f64::MIN, f64::max) - ys().fold(f64::MAX, f64::min) > width + 1e-6
    }) {
        return Err(format!(
            "Chi tiết {} cỡ {} rộng hơn khổ vải",
            piece.id, sizes[piece.size]
        ));
    }
    let ratio = match options.get("ratio") {
        None | Some(Value::Null) => None,
        Some(value) => Some(read_counts(value, &sizes)?)
            .filter(|counts| counts.iter().any(|&c| c > 0)),
    };
    let existing = read_existing(options, &pieces, &sizes)?;
    let mut set_directions = HashMap::new();
    if let Some(map) = options["setDirections"].as_object() {
        for (key, value) in map {
            if value.is_null() {
                continue;
            }
            let set_id = key
                .parse::<usize>()
                .ok()
                .filter(|&id| id >= 1)
                .ok_or_else(|| format!("Số bộ {key} không hợp lệ"))?;
            match value.as_u64() {
                Some(0) => {
                    set_directions.insert(set_id, false);
                }
                Some(180) => {
                    set_directions.insert(set_id, true);
                }
                _ => return Err(format!("Chiều bộ {key} phải là 0 hoặc 180")),
            }
        }
    }
    let max_layers = match options.get("maxLayers") {
        None | Some(Value::Null) => MAX_LAYERS_LIMIT,
        Some(value) => value
            .as_u64()
            .filter(|&n| n >= 1 && n as usize <= MAX_LAYERS_LIMIT)
            .map(|n| n as usize)
            .ok_or_else(|| "Số lớp tối đa mỗi bàn phải là số nguyên từ 1 đến 80".to_string())?,
    };
    let max_length = match options.get("maxLength") {
        None | Some(Value::Null) => MAX_TABLE_LENGTH_MM,
        Some(value) => value
            .as_f64()
            .filter(|&l| l.is_finite() && l > 0.0 && l <= MAX_TABLE_LENGTH_MM)
            .ok_or_else(|| "Chiều dài bàn cắt phải lớn hơn 0 và không vượt quá 8000 mm (8 m)".to_string())?,
    };
    Ok(Request {
        width,
        order,
        direction: match options["direction"].as_str() {
            Some("one-way") => Direction::OneWay,
            Some("free") => Direction::Free,
            _ => Direction::PerSet,
        },
        rotations: options["rotations"].as_object().cloned().unwrap_or_default(),
        set_directions,
        max_layers: Some(max_layers),
        max_sets: positive_integer(options, "maxSets")?,
        max_length: Some(max_length),
        min_gap: non_negative_number(options, "minGapMm")?,
        ratio,
        existing,
        budget: Duration::from_secs_f64(options["timeLimitSec"].as_f64().unwrap_or(60.0).max(1.0)),
        threads: options["threads"]
            .as_u64()
            .map(|value| value as usize)
            .unwrap_or_else(|| {
                std::thread::available_parallelism()
                    .map(|count| count.get())
                    .unwrap_or(1)
            })
            .max(1),
        sizes,
        pieces,
    })
}

fn report_progress(stage: &str, done: usize, total: usize) {
    println!("{}", json!({"stage": stage, "done": done, "total": total}));
}

fn compositions(sizes: usize, max_sets: usize) -> Vec<Vec<usize>> {
    let mut found = vec![vec![0; sizes]];
    let mut seen: BTreeSet<Vec<usize>> = BTreeSet::new();
    for _ in 0..max_sets {
        let mut next = Vec::new();
        for counts in &found {
            for size in 0..sizes {
                let mut grown = counts.clone();
                grown[size] += 1;
                if seen.insert(grown.clone()) {
                    next.push(grown);
                }
            }
        }
        found = next;
    }
    seen.into_iter().collect()
}

impl<'a> Workshop<'a> {
    fn half_gap(request: &Request) -> f64 {
        if request.min_gap > 0.0 {
            request.min_gap / 2.0 + STRIP_HALF_GAP
        } else {
            STRIP_HALF_GAP
        }
    }

    fn new(request: &'a Request) -> Self {
        let half_gap = Self::half_gap(request);
        let mut shapes = Vec::with_capacity(request.pieces.len() * VARIANTS_PER_PIECE);
        let mut areas = Vec::with_capacity(shapes.capacity());
        for piece in &request.pieces {
            for angles in [&[UPRIGHT][..], &[TURNED], &[UPRIGHT, TURNED]] {
                shapes.push(build_shape(&piece.shape, angles, half_gap));
                areas.push(piece.shape.area);
            }
        }
        Self { request, shapes, areas }
    }

    fn set_length(&self, size: usize) -> f64 {
        let area: f64 = self
            .request
            .pieces
            .iter()
            .filter(|p| p.size == size)
            .map(|p| p.shape.area * p.quantity as f64)
            .sum();
        area / self.request.width
    }

    fn net_length(&self, counts: &[usize]) -> f64 {
        counts
            .iter()
            .enumerate()
            .map(|(size, &n)| n as f64 * self.set_length(size))
            .sum()
    }

    fn free_variant(&self, piece: &OrderPiece) -> Variant {
        match self.request.rotations.get(&piece.id).and_then(Value::as_u64) {
            Some(0) => Variant::Upright,
            Some(180) => Variant::Turned,
            _ => Variant::Either,
        }
    }

    fn variant(&self, piece: &OrderPiece, set_id: usize) -> Variant {
        match self.request.direction {
            Direction::OneWay => Variant::Upright,
            Direction::PerSet => match self.request.set_directions.get(&set_id).copied() {
                Some(true) => Variant::Turned,
                Some(false) => Variant::Upright,
                None if set_id % 2 == 0 => Variant::Turned,
                None => Variant::Upright,
            },
            Direction::Free => self.free_variant(piece),
        }
    }

    fn candidate(&self, counts: Vec<usize>) -> Candidate {
        let mut items = Vec::new();
        let mut set_id = 0;
        for (size, &sets) in counts.iter().enumerate() {
            for _ in 0..sets {
                set_id += 1;
                for (index, piece) in self.request.pieces.iter().enumerate() {
                    if piece.size != size {
                        continue;
                    }
                    let shape = index * VARIANTS_PER_PIECE + self.variant(piece, set_id) as usize;
                    items.extend((0..piece.quantity).map(|_| StripItem { shape, set_id }));
                }
            }
        }
        Candidate { counts, items, layout: None, spent: 0 }
    }

    fn improve(&self, candidate: &mut Candidate, budget: Duration, threads: usize) {
        let task = StripTask {
            shapes: &self.shapes,
            items: &candidate.items,
            areas: &self.areas,
            width: self.request.width,
            half_gap: Self::half_gap(self.request),
            obstacles: Vec::new(),
            warm: candidate.layout.clone(),
        };
        candidate.spent += 1;
        let found = nest_strip(&task, budget, threads, candidate.spent as u64);
        if candidate.layout.as_ref().is_none_or(|l| found.length < l.length) {
            candidate.layout = Some(found);
        }
    }

    fn improve_all(
        &self,
        candidates: &mut [Candidate],
        chosen: &[(usize, f64)],
        budget: Duration,
        stage: &str,
    ) {
        let total_weight: f64 = chosen.iter().map(|(_, weight)| weight).sum();
        let slots: Vec<(Mutex<&mut Candidate>, f64)> = candidates
            .iter_mut()
            .enumerate()
            .filter_map(|(index, candidate)| {
                let &(_, weight) = chosen.iter().find(|(i, _)| *i == index)?;
                Some((Mutex::new(candidate), weight / total_weight))
            })
            .collect();
        if slots.is_empty() {
            return;
        }
        let workers = self.request.threads.min(slots.len());
        let rounds = slots.len().div_ceil(workers);
        let each = budget.div_f64(rounds as f64);
        let next = AtomicUsize::new(0);
        let done = AtomicUsize::new(0);
        std::thread::scope(|scope| {
            for _ in 0..workers {
                scope.spawn(|| loop {
                    let Some((slot, share)) = slots.get(next.fetch_add(1, Ordering::Relaxed)) else {
                        return;
                    };
                    let islands = (share * self.request.threads as f64).round().max(1.0) as usize;
                    self.improve(&mut slot.lock().unwrap(), each, islands);
                    let finished = done.fetch_add(1, Ordering::Relaxed) + 1;
                    report_progress(stage, finished, slots.len());
                });
            }
        });
    }

    fn survey_candidates(&self) -> Vec<Candidate> {
        let request = self.request;
        let sizes = request.sizes.len();
        let survey_seconds = request.budget.as_secs_f64() * SURVEY_SHARE * request.threads as f64;
        let affordable = ((survey_seconds / SURVEY_THREAD_SECONDS) as usize).max(MIN_SURVEY_OPTIONS);
        let natural_limit = match sizes {
            1 => 10,
            2 => 6,
            3 => 5,
            _ => 4,
        };
        let max_sets = request.max_sets.unwrap_or(natural_limit).min(natural_limit);
        let mut required: Vec<Vec<usize>> = (0..sizes)
            .map(|size| (0..sizes).map(|s| usize::from(s == size)).collect())
            .collect();
        for (counts, _) in staircase_steps(&request.order, max_sets) {
            if !required.contains(&counts) {
                required.push(counts);
            }
        }
        let total: usize = request.order.iter().sum();
        let imbalance = |counts: &[usize]| -> f64 {
            let sets: usize = counts.iter().sum();
            counts
                .iter()
                .zip(&request.order)
                .map(|(&c, &q)| (c as f64 / sets as f64 - q as f64 / total as f64).abs())
                .sum()
        };
        let mut optional: Vec<Vec<usize>> = compositions(sizes, max_sets)
            .into_iter()
            .filter(|c| !required.contains(c))
            .filter(|c| c.iter().zip(&request.order).all(|(&n, &q)| n <= q))
            .filter(|c| {
                request
                    .max_length
                    .is_none_or(|limit| self.net_length(c) / DENSEST_EXPECTED <= limit)
            })
            .collect();
        optional.sort_by(|a, b| imbalance(a).total_cmp(&imbalance(b)));
        required.extend(optional);
        required.truncate(affordable.max(2 * sizes));
        required.into_iter().map(|counts| self.candidate(counts)).collect()
    }

    fn options(&self, candidates: &[Candidate], slack: f64) -> (Vec<usize>, Vec<MarkerOption>) {
        let limit = self.request.max_length.unwrap_or(f64::INFINITY) * slack;
        candidates
            .iter()
            .enumerate()
            .filter_map(|(index, c)| {
                let length = c.layout.as_ref()?.length;
                (length <= limit + 1e-9)
                    .then(|| (index, MarkerOption { counts: c.counts.clone(), length }))
            })
            .unzip()
    }

    fn choose(
        &self,
        candidates: &[Candidate],
        allowed: impl Fn(&Candidate) -> bool,
    ) -> Option<LayerPlan> {
        let (indices, options) = self.options(candidates, 1.0);
        let (indices, options): (Vec<usize>, Vec<MarkerOption>) = indices
            .into_iter()
            .zip(options)
            .filter(|(index, _)| allowed(&candidates[*index]))
            .unzip();
        let layers = choose_layers(&options, &self.request.order)?;
        Some(layers.into_iter().map(|(i, n)| (indices[i], n)).collect())
    }

    fn shortlist(&self, candidates: &[Candidate], count: usize) -> Vec<usize> {
        let (indices, options) = self.options(candidates, NEAR_LIMIT);
        let prices = relax(&options, &self.request.order).prices;
        let mut ranked: Vec<(f64, usize)> = indices
            .iter()
            .zip(&options)
            .map(|(&index, option)| {
                let value: f64 = prices
                    .iter()
                    .zip(&option.counts)
                    .map(|(p, &c)| p * c as f64)
                    .sum();
                (option.length / value.max(1e-9), index)
            })
            .collect();
        ranked.sort_by(|a, b| a.0.total_cmp(&b.0));
        let mut chosen: Vec<usize> = ranked.into_iter().take(count).map(|(_, i)| i).collect();
        let too_long = |c: &Candidate| {
            let limit = self.request.max_length.unwrap_or(f64::INFINITY);
            c.layout.as_ref().is_none_or(|l| l.length > limit)
        };
        for (index, candidate) in candidates.iter().enumerate() {
            let single = candidate.counts.iter().sum::<usize>() == 1;
            if single && too_long(candidate) && !chosen.contains(&index) {
                chosen.push(index);
            }
        }
        chosen
    }

    fn staircase_plan(&self, candidates: &[Candidate], max_sets: usize) -> Option<LayerPlan> {
        let limit = self.request.max_length.unwrap_or(f64::INFINITY);
        staircase_steps(&self.request.order, max_sets)
            .into_iter()
            .map(|(counts, layers)| {
                let index = candidates.iter().position(|c| {
                    c.counts == counts && c.layout.as_ref().is_some_and(|l| l.length <= limit)
                })?;
                Some((index, layers))
            })
            .collect()
    }

    fn joined(&self, first: &Candidate, second: &Candidate) -> Option<Candidate> {
        let (left, right) = (first.layout.as_ref()?, second.layout.as_ref()?);
        let shift = left.length + self.request.min_gap + JOIN_GAP;
        let first_sets: usize = first.counts.iter().sum();
        let mut items = first.items.clone();
        items.extend(second.items.iter().map(|item| StripItem {
            shape: item.shape,
            set_id: item.set_id + first_sets,
        }));
        let mut poses = left.poses.clone();
        poses.extend(right.poses.iter().map(|pose| Pose {
            ang: pose.ang,
            c: P::new(pose.c.x + shift, pose.c.y),
        }));
        let counts = first.counts.iter().zip(&second.counts).map(|(a, b)| a + b).collect();
        let layout = StripLayout { length: shift + right.length, poses };
        Some(Candidate { counts, items, layout: Some(layout), spent: 0 })
    }

    fn join_markers(&self, candidates: &mut Vec<Candidate>, layers: &LayerPlan) -> Vec<(usize, f64)> {
        let max_sets = self.request.max_sets.unwrap_or(MAX_JOINED_SETS);
        let max_length = self.request.max_length.unwrap_or(f64::INFINITY);
        let mut open: Vec<(usize, usize)> = layers.iter().map(|(&i, &n)| (i, n)).collect();
        let mut finished: Vec<(usize, usize)> = Vec::new();
        while !open.is_empty() {
            open.sort_by_key(|&(_, count)| std::cmp::Reverse(count));
            let (base, count) = open.remove(0);
            let partner = std::iter::once((base, count / 2))
                .filter(|&(_, half)| half > 0 && open.first().is_none_or(|&(_, n)| 2 * n < count))
                .chain(open.iter().copied())
                .find_map(|(other, shared)| {
                    let joined = self.joined(&candidates[base], &candidates[other])?;
                    let sets: usize = joined.counts.iter().sum();
                    let length = joined.layout.as_ref()?.length;
                    (sets <= max_sets && length <= max_length).then_some((other, shared, joined))
                });
            let Some((other, shared, joined)) = partner else {
                finished.push((base, count));
                continue;
            };
            let used = if other == base { 2 * shared } else { shared };
            if other != base {
                for entry in open.iter_mut().filter(|(i, _)| *i == other) {
                    entry.1 -= shared;
                }
            }
            open.push((base, count - used));
            open.retain(|&(_, n)| n > 0);
            candidates.push(joined);
            open.push((candidates.len() - 1, shared));
        }
        let fabric = |&(i, n): &(usize, usize)| {
            (i, n as f64 * candidates[i].layout.as_ref().map_or(0.0, |l| l.length))
        };
        let weighted: Vec<(usize, f64)> = finished.iter().map(fabric).collect();
        let total: f64 = weighted.iter().map(|(_, length)| length).sum();
        weighted
            .into_iter()
            .filter(|(_, length)| *length > MIN_FABRIC_SHARE * total)
            .collect()
    }

    fn plan_length(&self, candidates: &[Candidate], layers: &LayerPlan) -> f64 {
        let options: Vec<MarkerOption> = candidates
            .iter()
            .map(|c| MarkerOption {
                counts: c.counts.clone(),
                length: c.layout.as_ref().map_or(f64::INFINITY, |l| l.length),
            })
            .collect();
        fabric_length(&options, layers)
    }

    fn collect_plans(&self, candidates: &[Candidate], best: LayerPlan) -> Vec<CutPlan> {
        let max_layers = self.request.max_layers.unwrap_or(MAX_LAYERS_LIMIT);
        let mut plans = vec![CutPlan { name: "Ít vải nhất", layers: best, max_layers }];
        let mut add = |name: &'static str, layers: Option<LayerPlan>| {
            if let Some(layers) = layers {
                if plans.iter().all(|p| p.layers != layers) {
                    plans.push(CutPlan { name, layers, max_layers });
                }
            }
        };
        let max_sets = self.request.max_sets.unwrap_or(4).min(4);
        add("Phối nhiều cỡ", self.staircase_plan(candidates, max_sets));
        add(
            "Mỗi cỡ một sơ đồ",
            self.choose(candidates, |c| c.counts.iter().filter(|&&n| n > 0).count() == 1),
        );
        for limit in [2, 3, 1] {
            if plans.len() >= MIN_PLAN_COUNT {
                break;
            }
            let layers = self.choose(candidates, |c| c.counts.iter().sum::<usize>() <= limit);
            if let Some(layers) = layers.filter(|l| plans.iter().all(|p| p.layers != *l)) {
                plans.push(CutPlan { name: "Sơ đồ ngắn", layers, max_layers });
            }
        }
        let mut lower = max_layers;
        while plans.len() < MIN_PLAN_COUNT {
            lower = (lower * 3 / 4).max(1);
            let layers = plans[0].layers.clone();
            plans.push(CutPlan { name: "Bàn trải thấp hơn", layers, max_layers: lower });
        }
        plans
    }

    fn placements(&self, items: &[StripItem], poses: &[Pose]) -> Vec<Value> {
        items
            .iter()
            .zip(poses)
            .map(|(item, pose)| {
                let piece = &self.request.pieces[item.shape / VARIANTS_PER_PIECE];
                let turned = pose.ang > 1.0;
                let vertices = place_exactly(piece, pose.c, turned);
                self.placement_json(piece, item.set_id, turned, &vertices)
            })
            .collect()
    }

    fn placement_json(
        &self,
        piece: &OrderPiece,
        set_id: usize,
        turned: bool,
        vertices: &[Pt],
    ) -> Value {
        json!({
            "set_id": set_id,
            "size": self.request.sizes[piece.size],
            "piece_id": piece.id,
            "angle": if turned { 180 } else { 0 },
            "vertices": vertices.iter().map(|v| [v.x, v.y]).collect::<Vec<_>>(),
        })
    }

    fn counts_json(&self, counts: &[usize]) -> Value {
        let entries = self.request.sizes.iter().cloned().zip(counts.iter().map(|&c| json!(c)));
        Value::Object(entries.collect())
    }

    fn marker_json(&self, candidate: &Candidate, spreads: Vec<usize>, marker_id: usize) -> Value {
        let layout = candidate.layout.as_ref().expect("candidate has a layout");
        json!({
            "marker_id": marker_id,
            "counts": self.counts_json(&candidate.counts),
            "spreads": spreads,
            "placements": self.placements(&candidate.items, &layout.poses),
        })
    }

    fn plan_json(&self, candidates: &[Candidate], plan: &CutPlan) -> Value {
        let mut chosen: Vec<(usize, usize)> = plan.layers.iter().map(|(&i, &n)| (i, n)).collect();
        chosen.sort_by_key(|&(_, layers)| std::cmp::Reverse(layers));
        let markers: Vec<Value> = chosen
            .iter()
            .enumerate()
            .map(|(rank, &(index, layers))| {
                let spreads = split_layers(layers, plan.max_layers);
                self.marker_json(&candidates[index], spreads, rank + 1)
            })
            .collect();
        json!({"name": plan.name, "markers": markers})
    }
}

fn place_exactly(piece: &OrderPiece, center: P, turned: bool) -> Vec<Pt> {
    let sign = if turned { -1.0 } else { 1.0 };
    let middle = piece.shape.centroid;
    let snap = |v: f64| (v * COORDINATE_STEPS).round() / COORDINATE_STEPS;
    let shift_x = center.x - sign * middle.x;
    let shift_y = center.y - sign * middle.y;
    let lowest = |values: &mut dyn Iterator<Item = f64>| values.fold(f64::INFINITY, f64::min);
    let min_x = lowest(&mut piece.raw.iter().map(|v| shift_x + sign * v.x));
    let min_y = lowest(&mut piece.raw.iter().map(|v| shift_y + sign * v.y));
    let round_up = |v: f64| (v * COORDINATE_STEPS).ceil() / COORDINATE_STEPS;
    let shift_x = if min_x < 1.0 / COORDINATE_STEPS { round_up(shift_x) } else { snap(shift_x) };
    let shift_y = if min_y < 1.0 / COORDINATE_STEPS { round_up(shift_y) } else { snap(shift_y) };
    piece
        .raw
        .iter()
        .map(|v| Pt::new(snap(shift_x + sign * v.x), snap(shift_y + sign * v.y)))
        .collect()
}

pub fn polygons_overlap(a: &[Pt], b: &[Pt]) -> bool {
    let to_points = |v: &[Pt]| -> Vec<P> { v.iter().map(|p| P::new(p.x, p.y)).collect() };
    let (a, b) = (to_points(a), to_points(b));
    let edges = |v: &[P]| -> Vec<(P, P)> {
        (0..v.len()).map(|i| (v[i], v[(i + 1) % v.len()])).collect()
    };
    let b_edges = edges(&b);
    edges(&a)
        .iter()
        .any(|&(p, q)| b_edges.iter().any(|&(r, s)| seg_intersect(p, q, r, s)))
        || point_in_poly(a[0], &b)
        || point_in_poly(b[0], &a)
}

pub fn polygons_too_close(a: &[Pt], b: &[Pt], min_gap: f64) -> bool {
    if polygons_overlap(a, b) {
        return true;
    }
    let gap_sq = min_gap * min_gap;
    let to_points = |v: &[Pt]| -> Vec<P> { v.iter().map(|p| P::new(p.x, p.y)).collect() };
    let (a, b) = (to_points(a), to_points(b));
    let any_close = |pts: &[P], poly: &[P]| {
        let n = poly.len();
        pts.iter().any(|&p| {
            (0..n).any(|i| pt_seg_dist_sq(p, poly[i], poly[(i + 1) % n]) < gap_sq)
        })
    };
    any_close(&a, &b) || any_close(&b, &a)
}

fn evenly(indices: impl IntoIterator<Item = usize>) -> Vec<(usize, f64)> {
    indices.into_iter().map(|index| (index, 1.0)).collect()
}

fn nothing_fits(limit: f64) -> String {
    let meters = limit / 1000.0;
    format!("Không có sơ đồ nào vừa chiều dài bàn cắt {meters:.2} m. Hãy tăng chiều dài bàn cắt.")
}

fn solve_plan(request: &Request) -> Result<Value, String> {
    let workshop = Workshop::new(request);
    let mut candidates = workshop.survey_candidates();
    let everything = evenly(0..candidates.len());
    let survey = request.budget.mul_f64(SURVEY_SHARE);
    let started = Instant::now();
    workshop.improve_all(&mut candidates, &everything, survey, "survey");

    let remaining = request.budget.saturating_sub(started.elapsed());
    let shortlist = workshop.shortlist(&candidates, request.threads.max(request.sizes.len() + SPARE_SETS));
    workshop.improve_all(&mut candidates, &evenly(shortlist), remaining.mul_f64(SHORTLIST_SHARE), "shortlist");

    let favourite = workshop
        .choose(&candidates, |_| true)
        .ok_or_else(|| nothing_fits(request.max_length.unwrap_or_default()))?;
    let chosen = workshop.join_markers(&mut candidates, &favourite);
    let remaining = request.budget.saturating_sub(started.elapsed());
    workshop.improve_all(&mut candidates, &chosen, remaining, "refine");

    let best = workshop.choose(&candidates, |_| true).unwrap_or(favourite);
    let mut plans = workshop.collect_plans(&candidates, best);
    plans.sort_by(|a, b| {
        workshop
            .plan_length(&candidates, &a.layers)
            .total_cmp(&workshop.plan_length(&candidates, &b.layers))
    });
    let plans: Vec<Value> = plans.iter().map(|p| workshop.plan_json(&candidates, p)).collect();
    Ok(json!({"plans": plans}))
}

fn most_sets_within(candidates: &[Candidate], limit: f64) -> Option<usize> {
    let fits = |c: &Candidate| c.layout.as_ref().is_some_and(|l| l.length <= limit);
    (0..candidates.len())
        .filter(|&index| fits(&candidates[index]))
        .max_by_key(|&index| candidates[index].counts.iter().sum::<usize>())
}

fn fill_table(workshop: &Workshop, limit: f64) -> Result<Candidate, String> {
    let request = workshop.request;
    let started = Instant::now();
    let max_sets = request.max_sets.unwrap_or(MAX_TABLE_SETS).min(MAX_TABLE_SETS);
    let ladder = size_ladder(&request.order, max_sets);
    let reachable = |counts: &[usize], density: f64| workshop.net_length(counts) / density <= limit;
    let sure = ladder.iter().filter(|c| reachable(c, LOOSEST_EXPECTED)).count();
    let mut counts: Vec<Vec<usize>> = ladder
        .into_iter()
        .skip(sure.saturating_sub(1))
        .take_while(|c| reachable(c, DENSEST_EXPECTED))
        .collect();
    if sure == 0 {
        let sizes = request.sizes.len();
        let singles = (0..sizes).map(|size| (0..sizes).map(|s| usize::from(s == size)).collect());
        for single in singles {
            if !counts.contains(&single) {
                counts.push(single);
            }
        }
    }
    let mut candidates: Vec<Candidate> =
        counts.into_iter().map(|c| workshop.candidate(c)).collect();
    let everything = evenly(0..candidates.len());
    let survey = request.budget.mul_f64(TABLE_SURVEY_SHARE);
    workshop.improve_all(&mut candidates, &everything, survey, "survey");

    let set_total = |c: &Candidate| c.counts.iter().sum::<usize>();
    let mut best = most_sets_within(&candidates, limit);
    if best.is_none() {
        let shortlist = request.budget.mul_f64(TABLE_CLIMB_SHARE);
        workshop.improve_all(&mut candidates, &everything, shortlist, "shortlist");
        best = most_sets_within(&candidates, limit);
    }
    let mut best = best.ok_or_else(|| nothing_fits(limit))?;
    for climb in 0..TABLE_CLIMBS {
        let wanted = set_total(&candidates[best]) + 1;
        let next = candidates.iter().position(|c| set_total(c) == wanted);
        let Some(next) = next else { break };
        let length = |c: &Candidate| c.layout.as_ref().map_or(f64::INFINITY, |l| l.length);
        let density = workshop.net_length(&candidates[best].counts) / length(&candidates[best]);
        let expected = workshop.net_length(&candidates[next].counts) / density;
        if expected > limit * CLIMB_SLACK {
            break;
        }
        report_progress("shortlist", climb, TABLE_CLIMBS);
        let budget = request.budget.mul_f64(TABLE_CLIMB_SHARE);
        workshop.improve_all(&mut candidates, &evenly([next]), budget, "shortlist");
        if length(&candidates[next]) > limit {
            break;
        }
        best = next;
    }
    let remaining = request.budget.saturating_sub(started.elapsed());
    workshop.improve_all(&mut candidates, &evenly([best]), remaining, "refine");
    Ok(candidates.swap_remove(best))
}

fn single_marker(workshop: &Workshop, candidate: &Candidate) -> Value {
    json!({"plans": [{
        "name": "Một sơ đồ",
        "markers": [workshop.marker_json(candidate, vec![1], 1)],
    }]})
}

fn solve_marker(request: &Request) -> Result<Value, String> {
    let workshop = Workshop::new(request);
    if let (None, Some(limit)) = (&request.ratio, request.max_length) {
        return Ok(single_marker(&workshop, &fill_table(&workshop, limit)?));
    }
    let started = Instant::now();
    let known_ratio = request.ratio.clone().or_else(|| {
        let total = request.max_sets?.min(MAX_TABLE_SETS);
        size_ladder(&request.order, total).pop()
    });
    let mut candidates = match known_ratio {
        Some(counts) => vec![workshop.candidate(counts)],
        None => workshop.survey_candidates(),
    };
    if candidates.len() > 1 {
        let everything = evenly(0..candidates.len());
        let survey = request.budget.mul_f64(SURVEY_SHARE + 0.2);
        workshop.improve_all(&mut candidates, &everything, survey, "survey");
        let density = |c: &Candidate| {
            let length = c.layout.as_ref().map_or(f64::INFINITY, |l| l.length);
            workshop.net_length(&c.counts) / length
        };
        candidates.sort_by(|a, b| density(b).total_cmp(&density(a)));
        candidates.truncate(1);
    }
    let remaining = request.budget.saturating_sub(started.elapsed());
    workshop.improve_all(&mut candidates, &evenly([0]), remaining, "refine");
    Ok(single_marker(&workshop, &candidates[0]))
}

fn solve_relayout(request: &Request) -> Result<Value, String> {
    let workshop = Workshop::new(request);
    let (locked, loose): (Vec<&LockedPiece>, Vec<&LockedPiece>) =
        request.existing.iter().partition(|p| p.locked);
    for (index, a) in locked.iter().enumerate() {
        let clash = locked[index + 1..]
            .iter()
            .find(|b| polygons_overlap(&a.vertices, &b.vertices));
        if let Some(b) = clash {
            return Err(format!(
                "Hai chi tiết đã khóa đang chồng lên nhau: {} và {}",
                request.pieces[a.piece].id, request.pieces[b.piece].id
            ));
        }
        if request.min_gap > 0.0 {
            let too_close = locked[index + 1..].iter().find(|b| {
                polygons_too_close(&a.vertices, &b.vertices, (request.min_gap - 0.01).max(0.0))
            });
            if let Some(b) = too_close {
                return Err(format!(
                    "Hai chi tiết đã khóa cách nhau nhỏ hơn {} mm: {} và {}",
                    request.min_gap, request.pieces[a.piece].id, request.pieces[b.piece].id
                ));
            }
        }
        let inside = a
            .vertices
            .iter()
            .all(|v| v.x >= -0.01 && v.y >= -0.01 && v.y <= request.width + 0.01);
        if !inside {
            return Err(format!(
                "Chi tiết đã khóa {} nằm ngoài tấm vải",
                request.pieces[a.piece].id
            ));
        }
    }
    let items: Vec<StripItem> = loose
        .iter()
        .map(|p| {
            let variant = match request.direction {
                Direction::Free => workshop.free_variant(&request.pieces[p.piece]),
                _ if p.angle > 1.0 => Variant::Turned,
                _ => Variant::Upright,
            };
            StripItem {
                shape: p.piece * VARIANTS_PER_PIECE + variant as usize,
                set_id: p.set_id,
            }
        })
        .collect();
    let poses: Vec<Pose> = loose
        .iter()
        .map(|p| {
            let first = request.pieces[p.piece].shape.raw_local[0];
            let sign = if p.angle > 1.0 { -1.0 } else { 1.0 };
            Pose {
                ang: p.angle,
                c: P::new(p.vertices[0].x - sign * first.x, p.vertices[0].y - sign * first.y),
            }
        })
        .collect();
    let mut task = StripTask {
        shapes: &workshop.shapes,
        items: &items,
        areas: &workshop.areas,
        width: request.width,
        half_gap: Workshop::half_gap(request),
        obstacles: locked.iter().map(|p| p.vertices.clone()).collect(),
        warm: None,
    };
    let length = task.measure(&poses);
    task.warm = Some(StripLayout { length, poses });
    report_progress("refine", 0, 1);
    let layout = nest_strip(&task, request.budget, request.threads, 1);
    let mut placements = workshop.placements(&items, &layout.poses);
    placements.extend(locked.iter().map(|p| {
        let mut value = workshop.placement_json(
            &request.pieces[p.piece],
            p.set_id,
            p.angle > 1.0,
            &p.vertices,
        );
        value["locked"] = json!(true);
        value
    }));
    Ok(json!({"placements": placements}))
}

pub fn solve_request(text: &str) -> Result<Value, String> {
    let request = read_request(text)?;
    let started = Instant::now();
    let root: Value = serde_json::from_str(text).map_err(|e| e.to_string())?;
    let mut result = match root["options"]["mode"].as_str() {
        Some("marker") => solve_marker(&request)?,
        Some("relayout") => solve_relayout(&request)?,
        _ => solve_plan(&request)?,
    };
    result["elapsedSec"] = json!(started.elapsed().as_secs_f64());
    Ok(result)
}
