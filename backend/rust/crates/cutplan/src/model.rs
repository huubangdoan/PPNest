use anyhow::{Context, Result, ensure};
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
    pub fn read(root: &Value, rotations: &Value) -> Result<Self> {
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
        keys.sort_by_key(|k| rank(k));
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
        Ok(Self {
            w,
            sizes,
            want,
            pieces,
            area,
        })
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
        let mut used = vec![0usize; order.pieces.len()];
        let mut poses = self.poses.clone();
        if mode == Mode::Set {
            poses.sort_by_key(|p| p.flip);
        }
        let first: Vec<usize> = (0..self.ratio.len())
            .map(|s| self.ratio[..s].iter().sum())
            .collect();
        let round = |t: f64| (t * 1e6).round() / 1e6;
        let mut placed: Vec<Placed> = poses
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
            .collect();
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
