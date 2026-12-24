//! ML-guided helpers using all 4 models from `ml/model_weights.json`:
//! `n0_predictor`, `pair_scorer`, `piece_ranker`, `anchor_heatmap`.

use std::fs;
use std::path::Path;

use serde::Deserialize;

use crate::geom::{compute_aabb, convex_hull, signed_area};
use crate::model::{AnglePolicy, Instance, PieceType, Placement};

const EMBEDDED_WEIGHTS_JSON: &str = include_str!("../../../../ml/model_weights.json");

#[derive(Clone, Debug, Deserialize)]
pub struct LinearModel {
    pub weights: Vec<f64>,
    pub bias: f64,
}

impl LinearModel {
    #[inline]
    pub fn predict_raw(&self, features: &[f64]) -> f64 {
        self.weights
            .iter()
            .zip(features.iter())
            .map(|(w, x)| w * x)
            .sum::<f64>()
            + self.bias
    }

    #[inline]
    pub fn predict_prob(&self, features: &[f64]) -> f64 {
        let z = self.predict_raw(features).clamp(-30.0, 30.0);
        1.0 / (1.0 + (-z).exp())
    }
}

#[derive(Clone, Debug, Deserialize)]
pub struct MlModelWeights {
    pub n0_predictor: LinearModel,
    pub pair_scorer: LinearModel,
    pub piece_ranker: LinearModel,
    pub anchor_heatmap: LinearModel,
}

impl MlModelWeights {
    pub fn embedded() -> Result<Self, String> {
        serde_json::from_str(EMBEDDED_WEIGHTS_JSON)
            .map_err(|e| format!("failed parsing embedded model_weights.json: {e}"))
    }

    pub fn from_file(path: &Path) -> Result<Self, String> {
        let text = fs::read_to_string(path)
            .map_err(|e| format!("failed reading {}: {e}", path.display()))?;
        serde_json::from_str(&text)
            .map_err(|e| format!("failed parsing {}: {e}", path.display()))
    }
}

#[derive(Clone, Debug)]
struct PieceFeat {
    area: f64,
    area_ratio: f64,
    concavity: f64,
    convexity: f64,
    w_ratio: f64,
    h_ratio: f64,
    angle_flex: f64,
    aabb_fill: f64,
    is_circle: f64,
    max_edge: f64,
    iso: f64,
}

fn extract_piece_feat(p: &PieceType, l: f64, w: f64) -> PieceFeat {
    let area = p.area.max(1e-6);
    let (bw, bh, hull_area, is_circle, angle_flex, max_edge, iso) =
        if let Some(r) = p.circle_radius() {
            (2.0 * r, 2.0 * r, area, 1.0, 0.05, 0.0, 1.0)
        } else {
            let bb = compute_aabb(&p.clean_local);
            let hull = convex_hull(&p.clean_local);
            let ha = signed_area(&hull).abs().max(area);
            let af = match p.angle_policy {
                AnglePolicy::Free => 1.0,
                AnglePolicy::Discrete(_) => 0.25,
            };
            let mut perim = 0.0_f64;
            let mut me = 0.0_f64;
            let n = p.clean_local.len();
            if n >= 2 {
                let mut prev = p.clean_local[n - 1];
                for &cur in &p.clean_local {
                    let len = ((cur.x - prev.x).powi(2) + (cur.y - prev.y).powi(2)).sqrt();
                    perim += len;
                    if len > me {
                        me = len;
                    }
                    prev = cur;
                }
            }
            let iq = (4.0 * std::f64::consts::PI * area / (perim * perim).max(1e-6)).clamp(0.0, 1.0);
            (
                (bb.max_x - bb.min_x).max(0.0),
                (bb.max_y - bb.min_y).max(0.0),
                ha,
                0.0,
                af,
                me,
                iq,
            )
        };
    let concavity = (1.0 - area / hull_area).clamp(0.0, 1.0);
    let aabb_fill = (area / (bw * bh).max(1e-6)).clamp(0.0, 1.0);
    PieceFeat {
        area,
        area_ratio: area / (l * w).max(1.0),
        concavity,
        convexity: 1.0 - concavity,
        w_ratio: bw / w.max(1.0),
        h_ratio: bh / w.max(1.0),
        angle_flex,
        aabb_fill,
        is_circle,
        max_edge,
        iso,
    }
}

impl MlModelWeights {
    /// Model 0 (`n0_predictor`): predicts starting set count `n0` in `[1, inst.ub]`.
    pub fn predict_n0(&self, inst: &Instance) -> usize {
        if inst.ub == 0 || inst.pieces.is_empty() {
            return 0;
        }
        let l = inst.sheet.l;
        let w = inst.sheet.w;
        let feats: Vec<PieceFeat> = inst
            .pieces
            .iter()
            .map(|p| extract_piece_feat(p, l, w))
            .collect();
        let total_a: f64 = inst
            .pieces
            .iter()
            .zip(&feats)
            .map(|(p, f)| f.area * (p.quantity as f64))
            .sum();
        let weighted_conv: f64 = inst
            .pieces
            .iter()
            .zip(&feats)
            .map(|(p, f)| (f.area * (p.quantity as f64) / total_a.max(1e-6)) * f.convexity)
            .sum();
        let n_types = feats.len().max(1) as f64;
        let mean_a = feats.iter().map(|f| f.area).sum::<f64>() / n_types;
        let var_a = feats
            .iter()
            .map(|f| (f.area - mean_a).powi(2))
            .sum::<f64>()
            / n_types;
        let size_cv = (var_a.sqrt() / mean_a.max(1e-6)).min(2.0);
        let aspect = (l.max(w) / l.min(w).max(1.0)).min(10.0) / 10.0;
        let ub_est = ((l * w) / total_a.max(1.0)).max(1.0);
        let x = [weighted_conv, size_cv, aspect, (ub_est / 40.0).min(1.0)];
        let ratio = self.n0_predictor.predict_raw(&x).clamp(0.05, 1.0);
        ((ratio * (inst.ub as f64)).floor() as usize).clamp(1, inst.ub)
    }

    /// Model 1 (`pair_scorer`): probability that piece types `(a_idx, b_idx)` interlock tightly.
    pub fn score_pair(&self, inst: &Instance, a_idx: usize, b_idx: usize) -> f64 {
        let fa = extract_piece_feat(&inst.pieces[a_idx], inst.sheet.l, inst.sheet.w);
        let fb = extract_piece_feat(&inst.pieces[b_idx], inst.sheet.l, inst.sheet.w);
        let x = [
            fa.area.min(fb.area) / fa.area.max(fb.area).max(1e-6),
            fa.concavity + fb.concavity,
            0.5 * (fa.aabb_fill + fb.aabb_fill),
            if fa.is_circle > 0.5 || fb.is_circle > 0.5 {
                1.0
            } else {
                0.0
            },
            fa.concavity * (1.0 - fb.concavity) + fb.concavity * (1.0 - fa.concavity),
            (fa.max_edge - fb.max_edge).abs() / fa.max_edge.max(fb.max_edge).max(1e-6),
            0.5 * (fa.iso + fb.iso),
        ];
        self.pair_scorer.predict_prob(&x)
    }

    /// Model 2 (`piece_ranker`): returns `(type_idx, pred_min_x_ratio)` sorted left-to-right.
    pub fn rank_pieces(&self, inst: &Instance) -> Vec<(usize, f64)> {
        let mut ranked: Vec<(usize, f64)> = inst
            .pieces
            .iter()
            .enumerate()
            .map(|(idx, p)| {
                let f = extract_piece_feat(p, inst.sheet.l, inst.sheet.w);
                let x = [
                    f.area_ratio * 10.0,
                    f.concavity,
                    f.w_ratio,
                    f.h_ratio,
                    f.angle_flex,
                ];
                (idx, self.piece_ranker.predict_raw(&x))
            })
            .collect();
        ranked.sort_by(|a, b| a.1.total_cmp(&b.1));
        ranked
    }

    /// Model 3 (`anchor_heatmap`): scores 16x64 grid cells for placing the next set.
    /// Returns `(gx, gy, prob)` sorted descending.
    pub fn score_anchor_grid(
        &self,
        inst: &Instance,
        placements: &[Placement],
    ) -> Vec<(usize, usize, f64)> {
        let mut occ = [[0.0_f64; 64]; 16];
        let l = inst.sheet.l.max(1.0);
        let w = inst.sheet.w.max(1.0);
        for pl in placements {
            let gx = ((pl.cx / l) * 64.0).floor().clamp(0.0, 63.0) as usize;
            let gy = ((pl.cy / w) * 16.0).floor().clamp(0.0, 15.0) as usize;
            occ[gy][gx] = 1.0;
        }
        let mut cells = Vec::with_capacity(16 * 64);
        for gy in 0..16usize {
            for gx in 0..64usize {
                let mut neigh = 0.0;
                let mut cnt = 0usize;
                for dy in -1isize..=1 {
                    for dx in -1isize..=1 {
                        let ny = gy as isize + dy;
                        let nx = gx as isize + dx;
                        if (0..16).contains(&ny) && (0..64).contains(&nx) {
                            neigh += 1.0 - occ[ny as usize][nx as usize];
                            cnt += 1;
                        }
                    }
                }
                let x = [
                    1.0 - occ[gy][gx],
                    neigh / (cnt.max(1) as f64),
                    (gx as f64) / 63.0,
                    (gy as f64) / 15.0,
                ];
                cells.push((gx, gy, self.anchor_heatmap.predict_prob(&x)));
            }
        }
        cells.sort_by(|a, b| b.2.total_cmp(&a.2));
        cells
    }
}
