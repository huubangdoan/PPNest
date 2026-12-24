//! Experimental learned early stop: a gradient-boosted tree model (trained offline in Python,
//! `tools/export_stop_model.py`) that predicts, every 0.5 s, the probability that the best set
//! count will still increase before the deadline. Configured only through environment variables,
//! so the default search is unchanged:
//!
//! - `NESTING_STOP_MODEL`: path to the exported JSON model (feature off when unset).
//! - `NESTING_STOP_THR`: comma-separated thresholds. The first one decides the real stop; all are
//!   recorded in the `NLOG` line as `model_stop` (first time P < thr, and the set count then).
//! - `NESTING_STOP_MODE`: `shadow` (default; only record) or `exit` (write the best layout to
//!   `NESTING_STOP_OUT` and exit the process when P < first threshold).

use serde::Deserialize;

#[derive(Deserialize)]
pub struct Gbdt {
    base: f64,
    /// Nodes: (feature, threshold, left, right, is_leaf, value). Left when x[feature] <= threshold.
    trees: Vec<Vec<(usize, f64, usize, usize, bool, f64)>>,
}

impl Gbdt {
    pub fn load(path: &str) -> Option<Self> {
        let text = std::fs::read_to_string(path).ok()?;
        match serde_json::from_str(&text) {
            Ok(m) => Some(m),
            Err(e) => {
                eprintln!("warning: cannot read stop model {path}: {e}");
                None
            }
        }
    }

    pub fn prob(&self, x: &[f64]) -> f64 {
        let mut raw = self.base;
        for tree in &self.trees {
            let mut i = 0;
            loop {
                let (f, thr, l, r, leaf, v) = tree[i];
                if leaf {
                    raw += v;
                    break;
                }
                i = if x[f] <= thr { l } else { r };
            }
        }
        1.0 / (1.0 + (-raw).exp())
    }
}

pub struct StopConfig {
    pub model: Gbdt,
    pub thresholds: Vec<f64>,
    pub exit: bool,
    pub stop: bool,
    pub out: Option<String>,
}

impl StopConfig {
    pub fn from_env() -> Option<Self> {
        let model = Gbdt::load(&std::env::var("NESTING_STOP_MODEL").ok()?)?;
        let thresholds: Vec<f64> = std::env::var("NESTING_STOP_THR")
            .unwrap_or_else(|_| "0.0005".into())
            .split(',')
            .filter_map(|s| s.trim().parse().ok())
            .collect();
        if thresholds.is_empty() {
            return None;
        }
        let mode = std::env::var("NESTING_STOP_MODE").unwrap_or_default();
        let out = std::env::var("NESTING_STOP_OUT").ok();
        let exit = mode == "exit" && out.is_some();
        let stop = mode == "stop" || (mode == "exit" && out.is_none());
        Some(Self { model, thresholds, exit, stop, out })
    }
}

/// Features at time `t` (seconds since solve start), in the order of `tools/export_stop_model.py`.
/// `events`: (time, set count) of every increase of the best set count, in time order.
pub fn features(t: f64, events: &[(f64, usize)], ub: usize, types: usize, pieces: usize, area_m2: f64) -> [f64; 13] {
    let (mut n, mut last, mut k, mut first) = (0usize, 0.0f64, 0usize, t);
    for (i, &(te, ne)) in events.iter().enumerate() {
        if te > t {
            break;
        }
        if i == 0 {
            first = te;
        }
        n = ne;
        last = te;
        k += 1;
    }
    let gap = ub as f64 - n as f64;
    [
        t,
        n as f64,
        gap,
        gap / (ub.max(1) as f64),
        t - last,
        last,
        k as f64,
        first,
        k as f64 / t,
        ub as f64,
        types as f64,
        pieces as f64,
        area_m2,
    ]
}

pub struct PhaseConfig {
    pub model: Gbdt,
    pub threshold: f64,
}

impl PhaseConfig {
    pub fn from_env() -> Option<Self> {
        let model = Gbdt::load(&std::env::var("NESTING_PHASE_MODEL").ok()?)?;
        let threshold = std::env::var("NESTING_PHASE_THR")
            .ok()
            .and_then(|s| s.trim().parse::<f64>().ok())
            .unwrap_or(0.5);
        Some(Self { model, threshold })
    }
}

pub fn phase_features(
    rem_lat_s: f64,
    time_limit_s: f64,
    raster_n: usize,
    cur_n: usize,
    ub: usize,
    types: usize,
    pieces_per_set: usize,
    area_m2: f64,
    best_ux_ratio: f64,
) -> [f64; 10] {
    [
        rem_lat_s,
        time_limit_s,
        raster_n as f64,
        cur_n as f64,
        ub.saturating_sub(cur_n) as f64,
        ub as f64,
        types as f64,
        pieces_per_set as f64,
        area_m2,
        best_ux_ratio,
    ]
}
