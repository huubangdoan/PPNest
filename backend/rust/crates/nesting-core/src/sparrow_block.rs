//! Native Rust `sparrow_block` solver: packs small multi-type blocks of `m = 1, 2, 3` complete sets
//! using an external `sparrow` continuous-rotation strip-packing binary, then tiles `[A, rot180(A)]`
//! via Pareto-front DP over exact `CollisionEngine` interlocking shifts, refills tails natively,
//! and runs direct `k = target` compression + salvage for hard multi-type / low-`ub` instances.

use std::env;
use std::f64::consts::{PI, TAU};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use crate::collision::{CollisionEngine, QueryScratch, G_SAFE};
use crate::geom::{compute_aabb, signed_area, transform_points, Aabb, Pt};
use crate::model::{Instance, Placement, ShapeSpec};
use crate::raster::{place_partial_with_masks, PlaceScoreMode, RasterMasks};
use crate::sep::{layout::Shape, sparrow_compress_to_sheet};
use crate::verify::{compute_used_x, VerifiedLayout};

static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

const SPARROW_CIRCLE_SIDES: usize = 64;
const BLOCK_MARGIN_X: f64 = 1e-3;
const DP_EPS_X: f64 = 1e-3;
const DP_TOP_K: usize = 12;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum SparrowMode {
    #[default]
    Auto,
    Always,
    Off,
}

impl SparrowMode {
    pub fn parse(s: &str) -> Result<Self, String> {
        match s.to_ascii_lowercase().as_str() {
            "auto" => Ok(Self::Auto),
            "always" => Ok(Self::Always),
            "off" => Ok(Self::Off),
            _ => Err(format!("invalid --sparrow-mode value: {s} (expected auto|always|off)")),
        }
    }
}

fn check_exe_candidate(p: &Path) -> Option<PathBuf> {
    if p.is_file() {
        return Some(p.to_path_buf());
    }
    #[cfg(windows)]
    if p.extension().is_none() {
        let with_exe = p.with_extension("exe");
        if with_exe.is_file() {
            return Some(with_exe);
        }
    }
    None
}

fn find_on_path(name: &Path) -> Option<PathBuf> {
    if name.components().count() > 1 {
        return check_exe_candidate(name);
    }
    let path_var = env::var_os("PATH")?;
    for dir in env::split_paths(&path_var) {
        if let Some(found) = check_exe_candidate(&dir.join(name)) {
            return Some(found);
        }
    }
    None
}

/// Resolve external `sparrow` binary from `--sparrow-bin`, `SPARROW_BIN`, sibling exe, or `PATH`.
/// If the caller or `SPARROW_BIN` supplies an explicit non-existent path, returns `None` rather than
/// silently ignoring the override.
pub fn resolve_sparrow_bin(configured: Option<&Path>) -> Option<PathBuf> {
    if let Some(p) = configured {
        return find_on_path(p);
    }
    if let Some(env_val) = env::var_os("SPARROW_BIN") {
        let s = env_val.to_string_lossy();
        if !s.trim().is_empty() {
            return find_on_path(Path::new(&env_val));
        }
    }
    if let Ok(exe) = env::current_exe() {
        if let Some(dir) = exe.parent() {
            let sibling_name = if cfg!(windows) { "sparrow.exe" } else { "sparrow" };
            if let Some(found) = check_exe_candidate(&dir.join(sibling_name)) {
                return Some(found);
            }
        }
    }
    find_on_path(Path::new("sparrow"))
}

#[inline]
pub fn should_run_sparrow_block(inst: &Instance, mode: SparrowMode, bin: Option<&Path>) -> bool {
    if mode == SparrowMode::Off || bin.is_none() || !inst.sheet.obstacles.is_empty() || inst.ub == 0 {
        return false;
    }
    match mode {
        SparrowMode::Off => false,
        SparrowMode::Always => true,
        SparrowMode::Auto => inst.pieces.len() >= 12 || inst.ub <= 5,
    }
}

struct TempDirGuard(PathBuf);

impl TempDirGuard {
    fn create() -> std::io::Result<Self> {
        let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = env::temp_dir().join(format!("nesting_sparrow_{}_{}", std::process::id(), seq));
        fs::create_dir_all(&dir)?;
        Ok(Self(dir))
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[inline]
fn placement_aabb(inst: &Instance, p: &Placement, buf: &mut Vec<Pt>) -> Aabb {
    let pt = &inst.pieces[p.type_idx];
    if let Some(r) = pt.circle_radius() {
        Aabb {
            min_x: p.cx - r,
            min_y: p.cy - r,
            max_x: p.cx + r,
            max_y: p.cy + r,
        }
    } else {
        transform_points(&pt.clean_local, p.angle, p.cx, p.cy, buf);
        compute_aabb(buf)
    }
}

fn circle_polygon_64_ccw(radius: f64) -> Vec<[f64; 2]> {
    let r_circ = radius / (PI / SPARROW_CIRCLE_SIDES as f64).cos();
    (0..SPARROW_CIRCLE_SIDES)
        .map(|i| {
            let a = TAU * (i as f64) / (SPARROW_CIRCLE_SIDES as f64);
            [r_circ * a.cos(), r_circ * a.sin()]
        })
        .collect()
}

pub fn build_sparrow_input_json(inst: &Instance, k: usize, height: f64) -> Value {
    // 0.01 mm extra buffer absorbs sparrow's internal f32 quantization above G_SAFE.
    let s = G_SAFE + 0.01;
    let d = s - 0.01;
    let mut items = Vec::with_capacity(inst.pieces.len());
    for (idx, pt) in inst.pieces.iter().enumerate() {
        let (verts_json, rot_json) = match pt.shape {
            ShapeSpec::Circle { radius } => (
                json!(circle_polygon_64_ccw(radius)),
                json!({"mode": "discrete", "angles": [0]}),
            ),
            ShapeSpec::Polygon { .. } => {
                let mut local = pt.clean_local.clone();
                if signed_area(&local) < 0.0 {
                    local.reverse();
                }
                let coords: Vec<[f64; 2]> = local.into_iter().map(|q| [q.x, q.y]).collect();
                (json!(coords), json!({"mode": "continuous"}))
            }
        };
        items.push(json!({
            "id": idx,
            "demand": pt.quantity.saturating_mul(k),
            "orientation": {"rotation": rot_json},
            "shape": {"type": "simple_polygon", "data": verts_json},
        }));
    }
    json!({
        "name": "inst",
        "min_item_separation": s,
        "strip_height": height + s + d - 0.01,
        "items": items,
    })
}

#[derive(Clone, Debug)]
pub struct SparrowRun {
    pub x_max: f64,
    pub pls_all: Vec<Placement>,
    pub pls_inside_l: Vec<Placement>,
}

fn oob_violation(aabb: Aabb, max_x: f64, max_y: f64) -> f64 {
    let mut err = 0.0;
    if aabb.min_x < 0.0 {
        err += -aabb.min_x;
    }
    if aabb.min_y < 0.0 {
        err += -aabb.min_y;
    }
    if aabb.max_x > max_x {
        err += aabb.max_x - max_x;
    }
    if aabb.max_y > max_y {
        err += aabb.max_y - max_y;
    }
    err
}

fn parse_sparrow_output_value(inst: &Instance, out: &Value, s: f64) -> Option<SparrowRun> {
    let d = s - 0.01;
    let sw = out.get("solution")?.get("strip_width")?.as_f64()?;
    let sh = out.get("strip_height")?.as_f64()?;
    let placed = out
        .get("solution")?
        .get("layout")?
        .get("placed_items")?
        .as_array()?;
    if placed.is_empty() {
        return None;
    }

    struct RawItem {
        tid: usize,
        rot_deg: f64,
        tx: f64,
        ty: f64,
    }

    let mut raw_items = Vec::with_capacity(placed.len());
    for item in placed {
        let tr = item.get("transformation")?;
        if tr.get("reflected").and_then(|v| v.as_bool()).unwrap_or(false) {
            return None;
        }
        let tid = item.get("item_id")?.as_u64()? as usize;
        if tid >= inst.pieces.len() {
            return None;
        }
        let rot_deg = tr.get("rotation")?.as_f64()?;
        let t_arr = tr.get("translation")?.as_array()?;
        if t_arr.len() != 2 {
            return None;
        }
        let tx = t_arr[0].as_f64()?;
        let ty = t_arr[1].as_f64()?;
        if !rot_deg.is_finite() || !tx.is_finite() || !ty.is_finite() {
            return None;
        }
        raw_items.push(RawItem {
            tid,
            rot_deg,
            tx,
            ty,
        });
    }

    let mut buf = Vec::with_capacity(64);
    let mut best_sign = 1.0_f64;
    let mut best_err = f64::INFINITY;
    for sign in [1.0_f64, -1.0_f64] {
        let mut err = 0.0;
        for r in raw_items.iter().take(20) {
            let ang = if inst.pieces[r.tid].is_circle() {
                0.0
            } else {
                (sign * r.rot_deg.to_radians()).rem_euclid(TAU)
            };
            let pl = Placement {
                set_id: 0,
                type_idx: r.tid,
                angle: ang,
                cx: r.tx,
                cy: r.ty,
            };
            let aabb = placement_aabb(inst, &pl, &mut buf);
            err += oob_violation(aabb, sw + 0.5, sh + 0.5);
        }
        if err < best_err - 1e-9 {
            best_err = err;
            best_sign = sign;
        }
    }

    let mut pls_all = Vec::with_capacity(raw_items.len());
    let mut pls_inside_l = Vec::with_capacity(raw_items.len());
    let mut x_max = 0.0_f64;

    for r in raw_items {
        let pt = &inst.pieces[r.tid];
        let ang = if pt.is_circle() {
            0.0
        } else {
            (best_sign * r.rot_deg.to_radians()).rem_euclid(TAU)
        };
        let mut pl = Placement {
            set_id: 0,
            type_idx: r.tid,
            angle: ang,
            cx: r.tx - d,
            cy: r.ty - d,
        };
        let mut aabb = placement_aabb(inst, &pl, &mut buf);
        // Absorb tiny sub-0.05mm border rounding dust into [0, W].
        if aabb.min_y < 0.0 && aabb.min_y > -0.05 {
            pl.cy += -aabb.min_y + 1e-4;
            aabb = placement_aabb(inst, &pl, &mut buf);
        } else if aabb.max_y > inst.sheet.w && aabb.max_y < inst.sheet.w + 0.05 {
            pl.cy -= (aabb.max_y - inst.sheet.w) + 1e-4;
            aabb = placement_aabb(inst, &pl, &mut buf);
        }
        if aabb.max_x > x_max {
            x_max = aabb.max_x;
        }
        if aabb.min_x >= -1e-4 && aabb.max_x <= inst.sheet.l + 1e-4 {
            let mut pl_in = pl;
            if aabb.min_x < 0.0 {
                pl_in.cx += -aabb.min_x + 1e-5;
            }
            if aabb.max_x > inst.sheet.l {
                pl_in.cx -= (aabb.max_x - inst.sheet.l) + 1e-5;
            }
            pls_inside_l.push(pl_in);
        }
        pls_all.push(pl);
    }

    Some(SparrowRun {
        x_max,
        pls_all,
        pls_inside_l,
    })
}

pub fn run_sparrow_once(
    inst: &Instance,
    k: usize,
    height: f64,
    bin: &Path,
    workers: usize,
    seed: u64,
    budget: Duration,
    hard_deadline: Instant,
) -> Option<SparrowRun> {
    let now = Instant::now();
    let max_dur = hard_deadline.saturating_duration_since(now).min(budget);
    let budget_s = max_dur.as_secs_f64();
    if budget_s < 1.5 {
        return None;
    }

    // Reserve ~2.5s startup + export overhead measured on upstream sparrow -x runs.
    let t_arg = ((budget_s * 0.90).min(budget_s - 2.5)).max(1.0).floor() as u64;
    let s = G_SAFE + 0.01;
    let guard = TempDirGuard::create().ok()?;
    let inp_path = guard.path().join("inst.json");
    let inp_json = build_sparrow_input_json(inst, k, height);
    fs::write(&inp_path, serde_json::to_vec(&inp_json).ok()?).ok()?;

    let mut child = Command::new(bin)
        .arg("-i")
        .arg(&inp_path)
        .arg("-t")
        .arg(t_arg.to_string())
        .arg("-s")
        .arg(seed.to_string())
        .arg("--workers")
        .arg(workers.max(1).to_string())
        .arg("-x")
        .current_dir(guard.path())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;

    let run_deadline = hard_deadline.min(Instant::now() + max_dur);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                if !status.success() {
                    return None;
                }
                break;
            }
            Ok(None) => {
                if Instant::now() >= run_deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return None;
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }

    let out_path = guard.path().join("output").join("final_inst.json");
    let raw = fs::read_to_string(out_path).ok()?;
    let val: Value = serde_json::from_str(&raw).ok()?;
    parse_sparrow_output_value(inst, &val, s)
}

/// Group placements by `type_idx`, sort each bucket left-to-right by `cx`, and assign 1-based `set_id`.
pub fn assign_complete_sets(inst: &Instance, raw: &[Placement]) -> (usize, Vec<Placement>) {
    let nt = inst.pieces.len();
    if nt == 0 || inst.pieces_per_set == 0 {
        return (0, Vec::new());
    }
    let mut by_type: Vec<Vec<Placement>> = vec![Vec::new(); nt];
    for &p in raw {
        if p.type_idx < nt {
            by_type[p.type_idx].push(p);
        }
    }
    let mut n = usize::MAX;
    for (ti, bucket) in by_type.iter_mut().enumerate() {
        bucket.sort_by(|a, b| a.cx.total_cmp(&b.cx));
        let q = inst.pieces[ti].quantity.max(1);
        n = n.min(bucket.len() / q);
    }
    if n == 0 || n == usize::MAX {
        return (0, Vec::new());
    }
    let mut out = Vec::with_capacity(n * inst.pieces_per_set);
    for sid in 1..=n {
        for (ti, bucket) in by_type.iter().enumerate() {
            let q = inst.pieces[ti].quantity;
            let start = (sid - 1) * q;
            for &p in &bucket[start..start + q] {
                out.push(Placement { set_id: sid, ..p });
            }
        }
    }
    (n, out)
}

#[derive(Clone, Debug)]
pub struct Block {
    pub m: usize,
    pub width: f64,
    pub sheet_w: f64,
    pub pls: Vec<Placement>,
}

fn verify_block_internal(inst: &Instance, width: f64, sheet_w: f64, pls: &[Placement]) -> bool {
    let mut eng = CollisionEngine::new(
        inst,
        pls.len() + 2,
        (width + 10.0).max(inst.sheet.l),
        None,
    );
    let mut sc = QueryScratch::new(pls.len() + 2);
    let mut buf = Vec::with_capacity(64);
    for &p in pls {
        let aabb = placement_aabb(inst, &p, &mut buf);
        if aabb.min_x < 0.0 || aabb.max_x > width + 1e-6 || aabb.min_y < 0.0 || aabb.max_y > sheet_w + 1e-6 {
            return false;
        }
        if !eng.is_feasible_pose(None, p.type_idx, p.angle, p.cx, p.cy, &mut sc, G_SAFE) {
            return false;
        }
        eng.add_piece(p);
    }
    true
}

impl Block {
    pub fn from_placements(inst: &Instance, m: usize, raw: &[Placement]) -> Option<Self> {
        if m == 0 || raw.len() != m * inst.pieces_per_set {
            return None;
        }
        let sheet_w = inst.sheet.w;
        let mut buf = Vec::with_capacity(64);
        let mut min_x = f64::INFINITY;
        for p in raw {
            let aabb = placement_aabb(inst, p, &mut buf);
            if aabb.min_x < min_x {
                min_x = aabb.min_x;
            }
        }
        if !min_x.is_finite() {
            return None;
        }

        let mut pls = Vec::with_capacity(raw.len());
        let mut max_x = 0.0_f64;
        for &p in raw {
            let mut np = Placement {
                cx: p.cx - min_x + BLOCK_MARGIN_X,
                ..p
            };
            let mut aabb = placement_aabb(inst, &np, &mut buf);
            if aabb.min_y < 0.0 && aabb.min_y > -1e-4 {
                np.cy += -aabb.min_y + 1e-4;
                aabb = placement_aabb(inst, &np, &mut buf);
            } else if aabb.max_y > sheet_w && aabb.max_y < sheet_w + 1e-4 {
                np.cy -= (aabb.max_y - sheet_w) + 1e-4;
                aabb = placement_aabb(inst, &np, &mut buf);
            }
            if aabb.max_x > max_x {
                max_x = aabb.max_x;
            }
            pls.push(np);
        }
        let width = max_x + BLOCK_MARGIN_X;
        if !verify_block_internal(inst, width, sheet_w, &pls) {
            return None;
        }
        Some(Self {
            m,
            width,
            sheet_w,
            pls,
        })
    }

    /// Rotate block 180 deg around `(width / 2, sheet_w / 2)` keeping exact `[0, width] x [0, W]`.
    pub fn rotated_180(&self, inst: &Instance) -> Self {
        let mut buf = Vec::with_capacity(64);
        let pls = self
            .pls
            .iter()
            .map(|&p| {
                let ang = if inst.pieces[p.type_idx].is_circle() {
                    0.0
                } else {
                    (p.angle + PI).rem_euclid(TAU)
                };
                let mut np = Placement {
                    set_id: p.set_id,
                    type_idx: p.type_idx,
                    angle: ang,
                    cx: self.width - p.cx,
                    cy: self.sheet_w - p.cy,
                };
                let aabb = placement_aabb(inst, &np, &mut buf);
                if aabb.min_x < 0.0 && aabb.min_x > -1e-4 {
                    np.cx += -aabb.min_x + 1e-5;
                } else if aabb.max_x > self.width && aabb.max_x < self.width + 1e-4 {
                    np.cx -= (aabb.max_x - self.width) + 1e-5;
                }
                if aabb.min_y < 0.0 && aabb.min_y > -1e-4 {
                    np.cy += -aabb.min_y + 1e-5;
                } else if aabb.max_y > self.sheet_w && aabb.max_y < self.sheet_w + 1e-4 {
                    np.cy -= (aabb.max_y - self.sheet_w) + 1e-5;
                }
                np
            })
            .collect();
        Self {
            m: self.m,
            width: self.width,
            sheet_w: self.sheet_w,
            pls,
        }
    }
}

/// Exact minimum x shift of `b` relative to `a` keeping `>= G_SAFE` clearance via bisection.
pub fn min_shift(inst: &Instance, a: &Block, b: &Block) -> f64 {
    let l_lim = (a.width + b.width + G_SAFE + 100.0).max(inst.sheet.l);
    let mut eng = CollisionEngine::new(inst, a.pls.len() + b.pls.len() + 4, l_lim, None);
    for &p in &a.pls {
        eng.add_piece(p);
    }
    let mut sc = QueryScratch::new(a.pls.len() + b.pls.len() + 4);
    let collides_at = |dx: f64, sc: &mut QueryScratch| -> bool {
        b.pls.iter().any(|p| {
            !eng.is_feasible_pose(None, p.type_idx, p.angle, p.cx + dx, p.cy, sc, G_SAFE)
        })
    };

    if !collides_at(0.0, &mut sc) {
        return 0.0;
    }
    let mut lo = 0.0_f64;
    let mut hi = a.width + G_SAFE + 1.0;
    while collides_at(hi, &mut sc) && hi + b.width < l_lim - 1.0 {
        hi += G_SAFE + 10.0;
    }
    for _ in 0..40 {
        if hi - lo <= 0.02 {
            break;
        }
        let mid = 0.5 * (lo + hi);
        if collides_at(mid, &mut sc) {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    hi + 0.02
}

/// Pareto-front DP over block sequence variants; returns sequences of `(variant_idx, x_offset)`.
pub fn dp_sequences(
    l_sheet: f64,
    variants: &[Block],
    shifts: &[Vec<f64>],
    ub: usize,
    deadline: Instant,
) -> Vec<Vec<(usize, f64)>> {
    let nv = variants.len();
    // Pareto frontier stores `(last_x, max_end, sets)` so zero-shift nesting cycles cannot prune
    // wider multi-set prefixes or overlap earlier non-adjacent blocks.
    let mut fronts: Vec<Vec<(f64, f64, usize)>> = vec![Vec::new(); nv];
    let mut frontier: Vec<(f64, f64, usize, Vec<(usize, f64)>)> = Vec::new();
    for (i, b) in variants.iter().enumerate() {
        if b.width <= l_sheet - DP_EPS_X && b.m <= ub {
            frontier.push((0.0, b.width, b.m, vec![(i, 0.0)]));
        }
    }
    let mut finished: Vec<(usize, f64, Vec<(usize, f64)>)> = Vec::new();
    while !frontier.is_empty() && Instant::now() < deadline {
        let mut nxt: Vec<(f64, f64, usize, Vec<(usize, f64)>)> = Vec::new();
        for (x, end_x, k, path) in frontier {
            if Instant::now() >= deadline {
                break;
            }
            let i = path.last().expect("non-empty path").0;
            let dominated = fronts[i]
                .iter()
                .any(|&(px, pend, pk)| px <= x + 1e-9 && pend <= end_x + 1e-9 && pk >= k);
            if dominated {
                continue;
            }
            fronts[i]
                .retain(|&(px, pend, pk)| !(x <= px + 1e-9 && end_x <= pend + 1e-9 && k >= pk));
            fronts[i].push((x, end_x, k));
            finished.push((k, end_x, path.clone()));

            for (j, b) in variants.iter().enumerate() {
                if k + b.m > ub {
                    continue;
                }
                let nx = path
                    .iter()
                    .map(|&(pi, px)| px + shifts[pi][j])
                    .fold(0.0_f64, f64::max);
                let nend = end_x.max(nx + b.width);
                if nend <= l_sheet - DP_EPS_X {
                    let mut npath = path.clone();
                    npath.push((j, nx));
                    nxt.push((nx, nend, k + b.m, npath));
                }
            }
        }
        nxt.sort_by(|a, b| {
            a.1.total_cmp(&b.1)
                .then_with(|| a.0.total_cmp(&b.0))
                .then_with(|| b.2.cmp(&a.2))
        });
        frontier = nxt;
    }

    finished.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.total_cmp(&b.1)));
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::<Vec<usize>>::new();
    for (_, _, path) in finished {
        let key: Vec<usize> = path.iter().map(|&(i, _)| i).collect();
        if seen.insert(key) {
            out.push(path);
            if out.len() >= DP_TOP_K {
                break;
            }
        }
    }
    out
}

pub fn tile_blocks(
    inst: &Instance,
    blocks: &[Block],
    deadline: Instant,
) -> Option<(VerifiedLayout, Vec<(Block, f64)>)> {
    if blocks.is_empty() || Instant::now() >= deadline {
        return None;
    }
    let mut sorted = blocks.to_vec();
    sorted.sort_by_key(|b| b.m);
    let mut variants = Vec::with_capacity(sorted.len() * 2);
    for blk in sorted {
        let rot = blk.rotated_180(inst);
        variants.push(blk);
        variants.push(rot);
    }
    let nv = variants.len();
    let mut shifts = vec![vec![0.0_f64; nv]; nv];
    for i in 0..nv {
        for j in 0..nv {
            if Instant::now() >= deadline {
                return None;
            }
            shifts[i][j] = min_shift(inst, &variants[i], &variants[j]);
        }
    }

    let seqs = dp_sequences(inst.sheet.l, &variants, &shifts, inst.ub, deadline);
    let mut best: Option<(VerifiedLayout, Vec<(Block, f64)>)> = None;
    for seq in seqs {
        if Instant::now() >= deadline {
            break;
        }
        let mut raw = Vec::new();
        let mut materialized = Vec::with_capacity(seq.len());
        for (vi, x) in &seq {
            let blk = &variants[*vi];
            for p in &blk.pls {
                raw.push(Placement {
                    cx: p.cx + x,
                    ..*p
                });
            }
            materialized.push((blk.clone(), *x));
        }
        let (n, assigned) = assign_complete_sets(inst, &raw);
        if n == 0 {
            continue;
        }
        let vl = VerifiedLayout::clean_strict(inst, &assigned, G_SAFE);
        if vl.n() == 0 {
            continue;
        }
        let better = match &best {
            None => true,
            Some((prev, _)) => {
                vl.n() > prev.n() || (vl.n() == prev.n() && vl.used_x() < prev.used_x() - 1e-6)
            }
        };
        if better {
            best = Some((vl, materialized));
        }
        // Candidates are ordered (sets desc, end asc), so hitting sequence's full count is optimal.
        if best.as_ref().is_some_and(|(v, _)| v.n() >= n) {
            break;
        }
    }
    best
}

fn set_order_by_area_desc(inst: &Instance, set_id: usize) -> Vec<(usize, usize)> {
    let mut type_ids: Vec<usize> = (0..inst.pieces.len()).collect();
    type_ids.sort_by(|&a, &b| inst.pieces[b].area.total_cmp(&inst.pieces[a].area));
    let mut items = Vec::with_capacity(inst.pieces_per_set);
    for ti in type_ids {
        for _ in 0..inst.pieces[ti].quantity {
            items.push((set_id, ti));
        }
    }
    items
}

fn refill_tail(
    inst: &Instance,
    best_vl: &VerifiedLayout,
    seq: &[(Block, f64)],
    filler_masks: &RasterMasks,
    sep_shapes: &[Shape],
    seed: u64,
    deadline: Instant,
) -> Option<VerifiedLayout> {
    if best_vl.n() >= inst.ub || seq.is_empty() || Instant::now() >= deadline {
        return None;
    }
    let mut best: VerifiedLayout = best_vl.clone();
    let drops: Vec<usize> = [0usize, 1, 2]
        .into_iter()
        .filter(|&d| d < seq.len())
        .collect();

    for (di, &drop_cnt) in drops.iter().enumerate() {
        let now = Instant::now();
        if now >= deadline || best.n() >= inst.ub {
            break;
        }
        let rem_share = deadline.saturating_duration_since(now) / (drops.len() - di) as u32;
        let sub_dl = deadline.min(now + rem_share);

        let base_raw = if drop_cnt == 0 {
            best_vl.placements().to_vec()
        } else {
            let mut raw = Vec::new();
            for (blk, x) in &seq[..seq.len() - drop_cnt] {
                for p in &blk.pls {
                    raw.push(Placement {
                        cx: p.cx + x,
                        ..*p
                    });
                }
            }
            let (_, assigned) = assign_complete_sets(inst, &raw);
            assigned
        };
        let mut cur_vl = VerifiedLayout::clean_strict(inst, &base_raw, G_SAFE);

        while cur_vl.n() < inst.ub && Instant::now() < sub_dl {
            let next_sid = cur_vl.n() + 1;
            let pieces = set_order_by_area_desc(inst, next_sid);
            let (cand, unplaced) = place_partial_with_masks(
                inst,
                cur_vl.placements(),
                &pieces,
                inst.sheet.l,
                PlaceScoreMode::MinLeftFree,
                filler_masks,
                sub_dl,
            );
            if !unplaced.is_empty() {
                break;
            }
            let vl = VerifiedLayout::clean_strict(inst, &cand, G_SAFE);
            if vl.n() == next_sid {
                cur_vl = vl;
            } else {
                break;
            }
        }

        if cur_vl.n() > best.n()
            || (cur_vl.n() == best.n() && cur_vl.used_x() < best.used_x() - 1e-6)
        {
            best = cur_vl.clone();
        }

        // If dropping at most 1 block fell just short, compress a short +1 overhanging BLF seed.
        if cur_vl.n() < inst.ub && drop_cnt <= 1 {
            let rem_sub = sub_dl.saturating_duration_since(Instant::now());
            if rem_sub >= Duration::from_secs(3) {
                let seed_dl = sub_dl.min(Instant::now() + rem_sub.mul_f64(0.35));
                let target = cur_vl.n() + 1;
                let pieces = set_order_by_area_desc(inst, target);
                let (seed_pl, unplaced) = place_partial_with_masks(
                    inst,
                    cur_vl.placements(),
                    &pieces,
                    inst.sheet.l * 1.15,
                    PlaceScoreMode::MinLeftFree,
                    filler_masks,
                    seed_dl,
                );
                if unplaced.is_empty() && compute_used_x(inst, &seed_pl) <= inst.sheet.l * 1.055 {
                    if let Some(polished) = sparrow_compress_to_sheet(
                        inst,
                        sep_shapes,
                        &seed_pl,
                        target,
                        sub_dl,
                        seed ^ (drop_cnt as u64 + 1),
                    ) {
                        if polished.n() > best.n()
                            || (polished.n() == best.n()
                                && polished.used_x() < best.used_x() - 1e-6)
                        {
                            best = polished;
                        }
                    }
                }
            }
        }
    }

    (best.n() > best_vl.n()
        || (best.n() == best_vl.n() && best.used_x() < best_vl.used_x() - 1e-6))
        .then_some(best)
}

/// Execute Phase A (`m=1..3` block packing + DP tiling + refill) and Phase B (direct `k=target` + salvage + polish).
pub fn run_sparrow_block<FSubmit, FBest>(
    inst: &Instance,
    filler_masks: &RasterMasks,
    sep_shapes: &[Shape],
    bin: &Path,
    workers: usize,
    seed: u64,
    deadline: Instant,
    mut submit: FSubmit,
    mut best_n: FBest,
) where
    FSubmit: FnMut(VerifiedLayout, &str),
    FBest: FnMut() -> usize,
{
    if inst.ub == 0 || !inst.sheet.obstacles.is_empty() {
        return;
    }

    // Phase A: small multi-type blocks (m = 1, 2, 3) packed in strip height W + Pareto DP + native refill
    let now = Instant::now();
    if now >= deadline || best_n() >= inst.ub {
        return;
    }
    let rem_total = deadline.saturating_duration_since(now);
    let (ms, block_share): (Vec<usize>, f64) = if inst.ub <= 3 {
        let mlist = [1usize].into_iter().filter(|&m| m < inst.ub).collect();
        (mlist, 0.45)
    } else if inst.ub <= 5 {
        let mlist = [1usize, 2]
            .into_iter()
            .filter(|&m| m < inst.ub)
            .collect();
        (mlist, 0.45)
    } else {
        let mlist = [1usize, 2, 3]
            .into_iter()
            .filter(|&m| m < inst.ub && (m == 1 || m * inst.pieces_per_set <= 130))
            .collect();
        (mlist, 0.62)
    };

    if !ms.is_empty() {
        let t_blk_end = deadline.min(now + rem_total.mul_f64(block_share));
        let mut blocks: Vec<Block> = Vec::with_capacity(ms.len());
        for (idx, &m) in ms.iter().enumerate() {
            if best_n() >= inst.ub {
                break;
            }
            let cur = Instant::now();
            if cur >= t_blk_end {
                break;
            }
            let left_slots = (ms.len() - idx) as u32;
            let per_block = t_blk_end.saturating_duration_since(cur) / left_slots;
            if per_block.as_secs_f64() < 5.0 {
                break;
            }
            if let Some(run) = run_sparrow_once(
                inst,
                m,
                inst.sheet.w,
                bin,
                workers,
                seed.wrapping_add(m as u64),
                per_block,
                t_blk_end,
            ) {
                let (n_m, kept_m) = assign_complete_sets(inst, &run.pls_all);
                if n_m >= m {
                    let take = &kept_m[..m * inst.pieces_per_set];
                    if let Some(blk) = Block::from_placements(inst, m, take) {
                        if blk.width <= inst.sheet.l - DP_EPS_X {
                            blocks.push(blk);
                        }
                    }
                }
            }
        }

        if !blocks.is_empty() && Instant::now() < deadline && best_n() < inst.ub {
            let dp_dl = deadline.min(Instant::now() + Duration::from_secs(3));
            if let Some((tiled_vl, seq)) = tile_blocks(inst, &blocks, dp_dl) {
                let tiled_n = tiled_vl.n();
                submit(tiled_vl.clone(), "sparrow_block");
                if best_n() < inst.ub {
                    let rem_after = deadline.saturating_duration_since(Instant::now());
                    let fill_dur = rem_after.mul_f64(0.20).min(Duration::from_secs(8));
                    if fill_dur >= Duration::from_secs(1) {
                        let fill_dl = deadline.min(Instant::now() + fill_dur);
                        if let Some(filled) = refill_tail(
                            inst,
                            &tiled_vl,
                            &seq,
                            filler_masks,
                            sep_shapes,
                            seed ^ 0xF111_0000,
                            fill_dl,
                        ) {
                            if filled.n() > tiled_n
                                || (filled.n() == tiled_n
                                    && filled.used_x() < tiled_vl.used_x() - 1e-6)
                            {
                                submit(filled, "sparrow_block_fill");
                            }
                        }
                    }
                }
            }
        }
    }

    // Phase B: direct k = target run + salvage complete sets in [0, L] + short native polish
    let mut direct_runs = 0usize;
    while best_n() < inst.ub && direct_runs < 2 {
        let cur = Instant::now();
        let rem = deadline.saturating_duration_since(cur);
        if rem.as_secs_f64() < 9.0 {
            break;
        }
        let lo = best_n();
        let k = if lo == 0 {
            ((0.80 * inst.ub as f64).floor() as usize).clamp(1, inst.ub)
        } else {
            (lo + 1).min(inst.ub)
        };
        let rem_s = rem.as_secs_f64();
        let run_dur = if direct_runs == 0 && rem_s >= 24.0 && k < inst.ub {
            rem.mul_f64(0.60)
        } else if rem_s >= 18.0 {
            Duration::from_secs_f64(rem_s - 6.0)
        } else {
            Duration::from_secs_f64(rem_s - 1.0)
        };
        let hard_dl = deadline.min(cur + run_dur);
        direct_runs += 1;

        let run = run_sparrow_once(
            inst,
            k,
            inst.sheet.w,
            bin,
            workers,
            seed ^ (0xD1EC_7000_u64.wrapping_add(k as u64)),
            run_dur,
            hard_dl,
        );
        let Some(run) = run else {
            break;
        };

        let (_, salvaged) = assign_complete_sets(inst, &run.pls_inside_l);
        if !salvaged.is_empty() {
            let vl = VerifiedLayout::clean_strict(inst, &salvaged, G_SAFE);
            if vl.n() > 0 {
                submit(vl, "sparrow_direct");
            }
        }

        if run.x_max > inst.sheet.l && best_n() < k && run.x_max <= inst.sheet.l * 1.055 {
            let now2 = Instant::now();
            let rem2 = deadline.saturating_duration_since(now2);
            if rem2 >= Duration::from_secs(4) {
                let (n_all, pls_k) = assign_complete_sets(inst, &run.pls_all);
                if n_all >= k {
                    let take = &pls_k[..k * inst.pieces_per_set];
                    if let Some(polished) = sparrow_compress_to_sheet(
                        inst,
                        sep_shapes,
                        take,
                        k,
                        deadline.min(now2 + rem2.min(Duration::from_secs(6))),
                        seed ^ 0x5011_5400,
                    ) {
                        submit(polished, "sparrow_direct_polish");
                    }
                }
            }
        }

        if best_n() < k {
            break;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::parse_instance;
    use crate::raster::build_filler_masks_with_extra_angles;
    use crate::sep::build_shapes_with_extra_angles;
    use crate::solver::{solve, SolveConfig};
    use crate::verify::verify_placements;

    fn sample_mixed_inst() -> Instance {
        parse_instance(
            r#"{"L":2000,"W":500,"pieces":[
                {"id":"L","quantity":1,"vertices":[[0,0],[160,0],[160,55],[55,55],[55,170],[0,170]]},
                {"id":"C","quantity":1,"radius":40}
            ]}"#,
        )
        .unwrap()
    }

    #[test]
    fn test_block_rotated_180_preserves_bounds_and_exact_geometry() {
        let inst = sample_mixed_inst();
        let pls = vec![
            Placement {
                set_id: 1,
                type_idx: 0,
                angle: 0.25,
                cx: 120.0,
                cy: 120.0,
            },
            Placement {
                set_id: 1,
                type_idx: 1,
                angle: 0.0,
                cx: 260.0,
                cy: 200.0,
            },
        ];
        let blk = Block::from_placements(&inst, 1, &pls).expect("valid block");
        let rot = blk.rotated_180(&inst);
        assert!((blk.width - rot.width).abs() < 1e-9);
        assert!(verify_block_internal(&inst, rot.width, rot.sheet_w, &rot.pls));

        let (_, assigned) = assign_complete_sets(&inst, &rot.pls);
        assert_eq!(assigned.len(), 2);
        let rep = verify_placements(&inst, &assigned, G_SAFE, 0.0);
        assert!(rep.valid && rep.bad_sets.is_empty() && rep.n == 1, "{:?}", rep.errors);
    }

    #[test]
    fn test_min_shift_exact_clearance_no_overlap() {
        let mut inst = sample_mixed_inst();
        inst.sheet.w = 240.0;
        let pls = vec![
            Placement {
                set_id: 1,
                type_idx: 0,
                angle: 0.0,
                cx: 100.0,
                cy: 75.0,
            },
            Placement {
                set_id: 1,
                type_idx: 1,
                angle: 0.0,
                cx: 250.0,
                cy: 120.0,
            },
        ];
        let a = Block::from_placements(&inst, 1, &pls).unwrap();
        let b = a.rotated_180(&inst);
        let sh = min_shift(&inst, &a, &b);
        assert!(sh > 0.0 && sh <= a.width + G_SAFE + 1.1);

        let mut combined = a.pls.clone();
        for p in &b.pls {
            combined.push(Placement {
                cx: p.cx + sh,
                ..*p
            });
        }
        let (n, assigned) = assign_complete_sets(&inst, &combined);
        assert_eq!(n, 2);
        let rep = verify_placements(&inst, &assigned, G_SAFE, 0.0);
        assert!(rep.valid && rep.bad_sets.is_empty() && rep.n == 2, "{:?}", rep.errors);

        // Moving b left by 0.10mm below exact sh should trigger G_SAFE collision.
        let mut eng = CollisionEngine::new(&inst, combined.len(), inst.sheet.l, None);
        for &p in &a.pls {
            eng.add_piece(p);
        }
        let mut sc = QueryScratch::new(combined.len());
        let any_bad = b.pls.iter().any(|p| {
            !eng.is_feasible_pose(None, p.type_idx, p.angle, p.cx + (sh - 0.10).max(0.0), p.cy, &mut sc, G_SAFE)
        });
        assert!(any_bad, "expected collision at min_shift - 0.10mm");
    }

    #[test]
    fn test_dp_sequences_pareto_prefers_interlocking_180() {
        // Right triangle occupying left half of its 240mm block width interlocks cleanly with rot180(A).
        let inst = parse_instance(
            r#"{"L":500,"W":200,"pieces":[
                {"id":"T","quantity":1,"vertices":[[0,0],[220,0],[0,190]]}
            ]}"#,
        )
        .unwrap();
        let pls = vec![Placement {
            set_id: 1,
            type_idx: 0,
            angle: 0.0,
            cx: 80.0,
            cy: 65.0,
        }];
        let a = Block::from_placements(&inst, 1, &pls).unwrap();
        let b = a.rotated_180(&inst);
        let sa = min_shift(&inst, &a, &a);
        let sab = min_shift(&inst, &a, &b);
        assert!(sab < sa - 100.0, "expected interlocking 180 shift ({sab}) << same shift ({sa})");

        let (vl, seq) = tile_blocks(&inst, &[a], Instant::now() + Duration::from_secs(2))
            .expect("tiled layout");
        assert!(vl.n() >= 3, "expected >= 3 interlocking triangles via A+rot180 DP, got {}", vl.n());
        assert!(seq.len() >= 3);
    }

    #[test]
    fn test_graceful_fallback_when_binary_missing() {
        assert!(resolve_sparrow_bin(Some(Path::new("/nonexistent/sparrow_binary_xyz"))).is_none());
        let inst = sample_mixed_inst();
        let cfg = SolveConfig {
            time_limit_s: 3.0,
            threads: Some(1),
            seed: 0,
            stall_s: None,
            sparrow_bin: Some(PathBuf::from("/nonexistent/sparrow_binary_xyz")),
            sparrow_mode: SparrowMode::Always,
        };
        let res = solve(&inst, &cfg);
        assert!(res.report.valid && res.report.bad_sets.is_empty() && res.report.n >= 1);
        assert!(!res.winning_strategy.starts_with("sparrow_block") && res.winning_strategy != "sparrow_direct");
    }

    #[test]
    fn test_sparrow_block_end_to_end_if_binary_present() {
        let bin_path = Path::new("/home/oct1st/Projects/sparrow-upstream/target/release/sparrow");
        if !bin_path.is_file() {
            return;
        }
        let inst = parse_instance(
            r#"{"L":1200,"W":400,"pieces":[
                {"id":"L","quantity":1,"vertices":[[0,0],[160,0],[160,55],[55,55],[55,170],[0,170]]},
                {"id":"C","quantity":1,"radius":40}
            ]}"#,
        )
        .unwrap();
        let extra = vec![Vec::new(); inst.pieces.len()];
        let masks = build_filler_masks_with_extra_angles(&inst, &extra);
        let shapes = build_shapes_with_extra_angles(&inst, &extra);
        let best: std::cell::RefCell<Option<VerifiedLayout>> = std::cell::RefCell::new(None);
        let best_strat = std::cell::RefCell::new(String::new());
        run_sparrow_block(
            &inst,
            &masks,
            &shapes,
            bin_path,
            1,
            0,
            Instant::now() + Duration::from_secs(16),
            |vl, lbl| {
                let mut b = best.borrow_mut();
                let replace = b
                    .as_ref()
                    .is_none_or(|prev| vl.n() > prev.n() || (vl.n() == prev.n() && vl.used_x() < prev.used_x()));
                if replace {
                    *b = Some(vl);
                    *best_strat.borrow_mut() = lbl.to_string();
                }
            },
            || best.borrow().as_ref().map_or(0, |b| b.n()),
        );
        let vl = best.into_inner().expect("expected valid solution from sparrow_block end-to-end");
        assert!(!best_strat.into_inner().is_empty());
        assert!(vl.n() >= 1, "expected >= 1 set, got {}", vl.n());
        assert!(
            vl.placements().iter().all(|p| p.set_id >= 1 && p.set_id <= vl.n()),
            "set_id must be 1..=n"
        );
        let rep = verify_placements(&inst, vl.placements(), G_SAFE, 0.0);
        assert!(rep.valid && rep.bad_sets.is_empty() && rep.n == vl.n(), "{:?}", rep.errors);
    }
}
