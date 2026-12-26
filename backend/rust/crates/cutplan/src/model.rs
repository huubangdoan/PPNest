use std::collections::HashMap;

use anyhow::{Context, Result, bail, ensure};
use serde_json::Value;

pub type V = [f64; 2];

pub struct Piece {
    pub id: String,
    pub size: usize,
    pub qty: usize,
    pub verts: Vec<V>,
    pub turned: Option<bool>,
}

pub struct Order {
    pub w: f64,
    pub sizes: Vec<String>,
    pub want: Vec<usize>,
    pub pieces: Vec<Piece>,
    pub area: Vec<f64>,
    pub set_directions: HashMap<usize, bool>,
}
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Mode {
    One,
    Set,
    Free,
}

pub fn signed_area(v: &[V]) -> f64 {
    (0..v.len())
        .map(|i| {
            let (a, b) = (v[i], v[(i + 1) % v.len()]);
            a[0] * b[1] - b[0] * a[1]
        })
        .sum::<f64>()
        / 2.0
}

impl Order {
    pub fn read(root: &Value, rotations: &Value, set_directions: &Value) -> Result<Self> {
        let w = root["W"].as_f64().context("thiếu W")?;
        ensure!(w > 0.0, "W phải dương");
        let order = root["order"].as_object().context("thiếu order")?;
        let list = root["pieces"].as_array().context("thiếu pieces")?;
        let (mut sizes, mut want) = (Vec::new(), Vec::new());
        let rank = |s: &str| {
            ["XS", "S", "M", "L", "XL", "XXL"]
                .iter()
                .position(|x| *x == s)
                .unwrap_or(9)
        };
        let mut keys: Vec<&String> = order.keys().collect();
        keys.sort_by(|a, b| rank(a).cmp(&rank(b)).then_with(|| a.cmp(b)));
        for k in keys {
            let n = order[k]
                .as_u64()
                .with_context(|| format!("số lượng cỡ {k} không hợp lệ"))?
                as usize;
            if n > 0 {
                sizes.push(k.clone());
                want.push(n);
            }
        }
        ensure!(!sizes.is_empty(), "đơn hàng rỗng");
        let mut pieces = Vec::new();
        for p in list {
            let size = p["size"].as_str().context("chi tiết thiếu size")?;
            let Some(size) = sizes.iter().position(|s| s == size) else {
                continue;
            };
            let id = p["id"].as_str().context("chi tiết thiếu id")?.to_string();
            let qty = p["quantity"].as_u64().context("thiếu quantity")? as usize;
            let verts = p["vertices"]
                .as_array()
                .context("thiếu vertices")?
                .iter()
                .map(|v| {
                    Ok([
                        v[0].as_f64().context("đỉnh sai")?,
                        v[1].as_f64().context("đỉnh sai")?,
                    ])
                })
                .collect::<Result<Vec<V>>>()?;
            ensure!(
                verts.len() >= 3 && signed_area(&verts).abs() > 0.0,
                "chi tiết {id} không phải đa giác"
            );
            let span = verts.iter().map(|v| v[1]).fold(f64::MIN, f64::max)
                - verts.iter().map(|v| v[1]).fold(f64::MAX, f64::min);
            ensure!(span <= w + 1e-6, "chi tiết {id} rộng hơn khổ vải");
            if qty > 0 {
                let turned = rotations[&id].as_u64().map(|angle| angle == 180);
                pieces.push(Piece {
                    id,
                    size,
                    qty,
                    verts,
                    turned,
                });
            }
        }
        let area: Vec<f64> = (0..sizes.len())
            .map(|s| {
                pieces
                    .iter()
                    .filter(|p| p.size == s)
                    .map(|p| p.qty as f64 * signed_area(&p.verts).abs())
                    .sum()
            })
            .collect();
        for (s, a) in area.iter().enumerate() {
            ensure!(
                *a > 0.0,
                "cỡ {} có trong order nhưng không có rập",
                sizes[s]
            );
        }
        let mut parsed_set_directions = HashMap::new();
        if let Some(map) = set_directions.as_object() {
            for (key, value) in map {
                if value.is_null() {
                    continue;
                }
                let set_id = key
                    .parse::<usize>()
                    .ok()
                    .filter(|&id| id >= 1)
                    .with_context(|| format!("Số bộ {key} không hợp lệ"))?;
                match value.as_u64() {
                    Some(0) => {
                        parsed_set_directions.insert(set_id, false);
                    }
                    Some(180) => {
                        parsed_set_directions.insert(set_id, true);
                    }
                    _ => bail!("Chiều bộ {key} phải là 0 hoặc 180"),
                }
            }
        }
        Ok(Self {
            w,
            sizes,
            want,
            pieces,
            area,
            set_directions: parsed_set_directions,
        })
    }

    pub fn set_flips(&self, ratio: &[usize], mode: Mode) -> Vec<Vec<bool>> {
        if mode != Mode::Set {
            return ratio.iter().map(|&n| vec![false; n]).collect();
        }
        let mut assigned: Vec<Vec<Option<bool>>> = Vec::with_capacity(ratio.len());
        let mut set_id = 0usize;
        let mut total_upright = 0usize;
        let mut total_turned = 0usize;
        let mut size_upright = vec![0usize; ratio.len()];
        let mut size_turned = vec![0usize; ratio.len()];
        for (size_index, &count) in ratio.iter().enumerate() {
            let mut row = Vec::with_capacity(count);
            for _ in 0..count {
                set_id += 1;
                let fixed = self.set_directions.get(&set_id).copied();
                if let Some(turned) = fixed {
                    if turned {
                        size_turned[size_index] += 1;
                        total_turned += 1;
                    } else {
                        size_upright[size_index] += 1;
                        total_upright += 1;
                    }
                }
                row.push(fixed);
            }
            assigned.push(row);
        }
        assigned
            .into_iter()
            .enumerate()
            .map(|(size_index, row)| {
                row.into_iter()
                    .map(|fixed| {
                        if let Some(turned) = fixed {
                            return turned;
                        }
                        let pick_turned = size_turned[size_index] < size_upright[size_index]
                            || (size_turned[size_index] == size_upright[size_index]
                                && total_turned < total_upright);
                        if pick_turned {
                            size_turned[size_index] += 1;
                            total_turned += 1;
                        } else {
                            size_upright[size_index] += 1;
                            total_upright += 1;
                        }
                        pick_turned
                    })
                    .collect()
            })
            .collect()
    }

    pub fn sets_area(&self, ratio: &[usize]) -> f64 {
        ratio
            .iter()
            .zip(&self.area)
            .map(|(n, a)| *n as f64 * a)
            .sum()
    }
}
#[derive(Clone, Copy, Debug)]
pub struct Pose {
    pub piece: usize,
    pub flip: bool,
    pub x: f64,
    pub y: f64,
}

impl Pose {
    pub fn place(&self, v: V) -> V {
        let s = if self.flip { -1.0 } else { 1.0 };
        [self.x + s * v[0], self.y + s * v[1]]
    }
}

#[derive(Clone, Debug)]
pub struct Layout {
    pub ratio: Vec<usize>,
    pub len: f64,
    pub poses: Vec<Pose>,
}

impl Layout {
    pub fn settle(order: &Order, ratio: &[usize], mut poses: Vec<Pose>) -> Self {
        let bounds = |p: &Pose, k: usize| {
            order.pieces[p.piece]
                .verts
                .iter()
                .map(|v| p.place(*v)[k])
                .fold((f64::MAX, f64::MIN), |(a, b), t| (a.min(t), b.max(t)))
        };
        let left = poses
            .iter()
            .map(|p| bounds(p, 0).0)
            .fold(f64::MAX, f64::min);
        for p in &mut poses {
            p.x -= left;
            let (lo, hi) = bounds(p, 1);
            p.y += if lo < 0.0 {
                -lo
            } else if hi > order.w {
                order.w - hi
            } else {
                0.0
            };
        }
        let len = poses.iter().map(|p| bounds(p, 0).1).fold(0.0, f64::max);
        Self {
            ratio: ratio.to_vec(),
            len,
            poses,
        }
    }

    pub fn eff(&self, order: &Order) -> f64 {
        order.sets_area(&self.ratio) / (self.len * order.w)
    }
    pub fn placed(&self, order: &Order, mode: Mode) -> Vec<Placed> {
        let mut poses = self.poses.clone();
        if mode == Mode::Set {
            poses.sort_by_key(|p| p.flip);
        }
        let first: Vec<usize> = (0..self.ratio.len())
            .map(|s| self.ratio[..s].iter().sum())
            .collect();
        let round = |t: f64| (t * 1e6).round() / 1e6;
        let mut placed: Vec<Placed> = if mode == Mode::Set {
            let flips = order.set_flips(&self.ratio, mode);
            let mut upright_ids: Vec<Vec<usize>> = Vec::with_capacity(self.ratio.len());
            let mut turned_ids: Vec<Vec<usize>> = Vec::with_capacity(self.ratio.len());
            for (s, row) in flips.iter().enumerate() {
                let mut up = Vec::new();
                let mut down = Vec::new();
                for (k, &turned) in row.iter().enumerate() {
                    let id = first[s] + k + 1;
                    if turned {
                        down.push(id);
                    } else {
                        up.push(id);
                    }
                }
                upright_ids.push(up);
                turned_ids.push(down);
            }
            let mut used_upright = vec![0usize; order.pieces.len()];
            let mut used_turned = vec![0usize; order.pieces.len()];
            poses
                .iter()
                .map(|pose| {
                    let piece = &order.pieces[pose.piece];
                    let (ids, used) = if pose.flip {
                        (&turned_ids, &mut used_turned)
                    } else {
                        (&upright_ids, &mut used_upright)
                    };
                    let slot = used[pose.piece] / piece.qty;
                    let set_id = ids[piece.size]
                        .get(slot)
                        .copied()
                        .unwrap_or(first[piece.size] + slot + 1);
                    used[pose.piece] += 1;
                    let vertices = piece
                        .verts
                        .iter()
                        .map(|v| pose.place(*v).map(round))
                        .collect();
                    Placed {
                        set_id,
                        piece: pose.piece,
                        turned: pose.flip,
                        vertices,
                    }
                })
                .collect()
        } else {
            let mut used = vec![0usize; order.pieces.len()];
            poses
                .iter()
                .map(|pose| {
                    let piece = &order.pieces[pose.piece];
                    let set_id = first[piece.size] + used[pose.piece] / piece.qty + 1;
                    used[pose.piece] += 1;
                    let vertices = piece
                        .verts
                        .iter()
                        .map(|v| pose.place(*v).map(round))
                        .collect();
                    Placed {
                        set_id,
                        piece: pose.piece,
                        turned: pose.flip,
                        vertices,
                    }
                })
                .collect()
        };
        placed.sort_by_key(|p| (p.set_id, p.piece));
        placed
    }
}

pub struct Placed {
    pub set_id: usize,
    pub piece: usize,
    pub turned: bool,
    pub vertices: Vec<V>,
}
