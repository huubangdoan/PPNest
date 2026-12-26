//! Đơn hàng, bộ rập và cách ghi kết quả theo đề (mục 3).

use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};

pub type V = [f64; 2];

pub struct Piece {
    pub id: String,
    pub size: usize,
    pub qty: usize,
    pub verts: Vec<V>,
}

pub struct Order {
    pub w: f64,
    pub sizes: Vec<String>,
    pub want: Vec<usize>,
    pub pieces: Vec<Piece>,
    /// Diện tích một bộ của từng cỡ.
    pub area: Vec<f64>,
}

/// Chiều hướng giác, mục 4.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Mode {
    /// Tất cả 1 chiều.
    One,
    /// Mỗi bộ 1 chiều.
    Set,
    /// Tự do, từng chi tiết 0° hoặc 180°.
    Free,
}

pub fn signed_area(v: &[V]) -> f64 {
    (0..v.len()).map(|i| { let (a, b) = (v[i], v[(i + 1) % v.len()]); a[0] * b[1] - b[0] * a[1] }).sum::<f64>() / 2.0
}

impl Order {
    pub fn load(path: &str) -> Result<Self> {
        let root: Value = serde_json::from_str(&std::fs::read_to_string(path).with_context(|| format!("đọc {path}"))?)?;
        let w = root["W"].as_f64().context("thiếu W")?;
        ensure!(w > 0.0, "W phải dương");
        let order = root["order"].as_object().context("thiếu order")?;
        let list = root["pieces"].as_array().context("thiếu pieces")?;
        let (mut sizes, mut want) = (Vec::new(), Vec::new());
        // serde_json sắp khóa theo chữ cái; xếp lại theo thứ tự cỡ quen thuộc.
        let rank = |s: &str| ["XS", "S", "M", "L", "XL", "XXL"].iter().position(|x| *x == s).unwrap_or(9);
        let mut keys: Vec<&String> = order.keys().collect();
        keys.sort_by_key(|k| rank(k));
        for k in keys {
            let n = order[k].as_u64().with_context(|| format!("số lượng cỡ {k} không hợp lệ"))? as usize;
            if n > 0 {
                sizes.push(k.clone());
                want.push(n);
            }
        }
        ensure!(!sizes.is_empty(), "đơn hàng rỗng");
        let mut pieces = Vec::new();
        for p in list {
            let size = p["size"].as_str().context("chi tiết thiếu size")?;
            let Some(size) = sizes.iter().position(|s| s == size) else { continue };
            let id = p["id"].as_str().context("chi tiết thiếu id")?.to_string();
            let qty = p["quantity"].as_u64().context("thiếu quantity")? as usize;
            let verts = p["vertices"].as_array().context("thiếu vertices")?.iter()
                .map(|v| Ok([v[0].as_f64().context("đỉnh sai")?, v[1].as_f64().context("đỉnh sai")?]))
                .collect::<Result<Vec<V>>>()?;
            ensure!(verts.len() >= 3 && signed_area(&verts).abs() > 0.0, "chi tiết {id} không phải đa giác");
            let span = verts.iter().map(|v| v[1]).fold(f64::MIN, f64::max) - verts.iter().map(|v| v[1]).fold(f64::MAX, f64::min);
            ensure!(span <= w + 1e-6, "chi tiết {id} rộng hơn khổ vải");
            if qty > 0 {
                pieces.push(Piece { id, size, qty, verts });
            }
        }
        let area: Vec<f64> = (0..sizes.len())
            .map(|s| pieces.iter().filter(|p| p.size == s).map(|p| p.qty as f64 * signed_area(&p.verts).abs()).sum())
            .collect();
        for (s, a) in area.iter().enumerate() {
            ensure!(*a > 0.0, "cỡ {} có trong order nhưng không có rập", sizes[s]);
        }
        Ok(Self { w, sizes, want, pieces, area })
    }

    pub fn sets_area(&self, ratio: &[usize]) -> f64 {
        ratio.iter().zip(&self.area).map(|(n, a)| *n as f64 * a).sum()
    }
}

/// Q = T + P, hoặc Q = T - P khi xoay 180°.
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
    /// Đưa sơ đồ về x = 0 và trong khổ vải (lệch cỡ micromet do số thực f32), rồi đo chiều dài.
    pub fn settle(order: &Order, ratio: &[usize], mut poses: Vec<Pose>) -> Self {
        let bounds = |p: &Pose, k: usize| order.pieces[p.piece].verts.iter().map(|v| p.place(*v)[k])
            .fold((f64::MAX, f64::MIN), |(a, b), t| (a.min(t), b.max(t)));
        let left = poses.iter().map(|p| bounds(p, 0).0).fold(f64::MAX, f64::min);
        for p in &mut poses {
            p.x -= left;
            let (lo, hi) = bounds(p, 1);
            p.y += if lo < 0.0 { -lo } else if hi > order.w { order.w - hi } else { 0.0 };
        }
        let len = poses.iter().map(|p| bounds(p, 0).1).fold(0.0, f64::max);
        Self { ratio: ratio.to_vec(), len, poses }
    }

    /// Đọc một sơ đồ (marker đầu tiên) từ file kết quả.
    pub fn load(order: &Order, path: &str) -> Result<Self> {
        let root: Value = serde_json::from_str(&std::fs::read_to_string(path)?)?;
        let id = root["markers"][0]["marker_id"].clone();
        let (mut ratio, mut poses) = (vec![0usize; order.sizes.len()], Vec::new());
        let mut sets = std::collections::HashSet::new();
        for q in root["placements"].as_array().context("thiếu placements")?.iter().filter(|q| q["marker_id"] == id) {
            let (size, name) = (q["size"].as_str().context("size")?, q["piece_id"].as_str().context("piece_id")?);
            let piece = order.pieces.iter().position(|p| p.id == name && order.sizes[p.size] == size).context("chi tiết lạ")?;
            let v: Vec<V> = q["vertices"].as_array().context("vertices")?.iter().map(|v| [v[0].as_f64().unwrap(), v[1].as_f64().unwrap()]).collect();
            let o = &order.pieces[piece].verts;
            let dot: f64 = (1..o.len()).map(|i| (v[i][0] - v[0][0]) * (o[i][0] - o[0][0]) + (v[i][1] - v[0][1]) * (o[i][1] - o[0][1])).sum();
            let flip = dot < 0.0;
            let s = if flip { -1.0 } else { 1.0 };
            poses.push(Pose { piece, flip, x: v[0][0] - s * o[0][0], y: v[0][1] - s * o[0][1] });
            if sets.insert(q["set_id"].to_string()) { ratio[order.pieces[piece].size] += 1; }
        }
        Ok(Self::settle(order, &ratio, poses))
    }

    pub fn eff(&self, order: &Order) -> f64 {
        order.sets_area(&self.ratio) / (self.len * order.w)
    }

    /// Các mục placements. Bộ được ghép từ các mảnh; ở chế độ mỗi bộ 1 chiều, mảnh cùng bộ cùng hướng.
    pub fn placements(&self, order: &Order, marker: usize, mode: Mode) -> Vec<Value> {
        let mut used = vec![0usize; order.pieces.len()];
        let mut poses = self.poses.clone();
        if mode == Mode::Set {
            poses.sort_by_key(|p| p.flip);
        }
        let first: Vec<usize> = (0..self.ratio.len()).map(|s| self.ratio[..s].iter().sum()).collect();
        let mut out: Vec<(usize, usize, Value)> = poses.iter().map(|p| {
            let q = &order.pieces[p.piece];
            let set = first[q.size] + used[p.piece] / q.qty + 1;
            used[p.piece] += 1;
            let r = |t: f64| (t * 1e6).round() / 1e6;
            let v: Vec<Value> = q.verts.iter().map(|v| { let c = p.place(*v); json!([r(c[0]), r(c[1])]) }).collect();
            (set, p.piece, json!({"marker_id": marker, "set_id": set, "size": order.sizes[q.size], "piece_id": q.id, "vertices": v}))
        }).collect();
        out.sort_by_key(|o| (o.0, o.1));
        out.into_iter().map(|o| o.2).collect()
    }
}
