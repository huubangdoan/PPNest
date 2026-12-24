//! 5mm Bitset Raster-BLF warm-starter with scanline rasterization, monotonic column frontier,
//! exact CollisionEngine verification, and vector sliding.

use std::time::Instant;

use rand::Rng;
use rand_chacha::ChaCha8Rng;

use crate::collision::{CollisionEngine, QueryScratch, G_SAFE};
use crate::geom::{compute_aabb, point_segment_dist_sq, transform_points, Aabb, Pt};
use crate::model::{AnglePolicy, Instance, PieceType, Placement};
use crate::pairs::PiecePair;
use crate::verify::clean_placements;

pub const RASTER_CELL: f64 = 5.0;
const SLIDE_STEP: f64 = 0.05;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PlaceScoreMode {
    /// Minimize leftmost X with soft preference aligning long piece axis with long sheet axis.
    MinLeftHoriz,
    /// Pure leftmost X (Hopper & Turton BLF) + bitset contact score.
    MinLeftFree,
    /// Legacy min(rx + pw) rightmost-edge scoring.
    MinRight,
}

#[inline]
#[allow(clippy::too_many_arguments)]
fn rasterize_poly_into_bitset(
    poly: &[Pt],
    aabb: Aabb,
    orig_x: f64,
    orig_y: f64,
    cell: f64,
    cols: usize,
    rows: usize,
    words: usize,
    data: &mut [u64],
    expand: f64,
) -> bool {
    let n = poly.len();
    if n < 3 {
        return false;
    }
    let mut any_set = false;

    // 1. Interior scanline fill
    let iy0 = (((aabb.min_y - orig_y) / cell).floor() as isize)
        .clamp(0, rows as isize - 1) as usize;
    let iy1 = (((aabb.max_y - orig_y) / cell).floor() as isize)
        .clamp(0, rows as isize - 1) as usize;
    let mut xs = Vec::with_capacity(16);

    for iy in iy0..=iy1 {
        let py = orig_y + (iy as f64 + 0.5) * cell;
        xs.clear();
        let mut prev = poly[n - 1];
        for &cur in poly {
            if (prev.y > py) != (cur.y > py) {
                let xc = prev.x + (py - prev.y) * (cur.x - prev.x) / (cur.y - prev.y);
                xs.push(xc);
            }
            prev = cur;
        }
        xs.sort_by(f64::total_cmp);
        for pair in xs.chunks_exact(2) {
            let lx = pair[0];
            let rx = pair[1];
            let ix_l = (((lx - orig_x) / cell - 0.5).ceil() as isize)
                .clamp(0, cols as isize) as usize;
            let ix_r = (((rx - orig_x) / cell - 0.5).floor() as isize)
                .clamp(-1, cols as isize - 1);
            if (ix_l as isize) <= ix_r {
                let word = iy >> 6;
                let mask = 1u64 << (iy & 63);
                for ix in ix_l..=(ix_r as usize) {
                    data[ix * words + word] |= mask;
                    any_set = true;
                }
            }
        }
    }

    // 2. Per-edge boundary expand band
    if expand > 0.0 {
        let exp_sq = expand * expand;
        let mut prev = poly[n - 1];
        for &cur in poly {
            let ix0 = (((prev.x.min(cur.x) - expand - orig_x) / cell).floor() as isize)
                .clamp(0, cols as isize - 1) as usize;
            let ix1 = (((prev.x.max(cur.x) + expand - orig_x) / cell).floor() as isize)
                .clamp(0, cols as isize - 1) as usize;
            let eiy0 = (((prev.y.min(cur.y) - expand - orig_y) / cell).floor() as isize)
                .clamp(0, rows as isize - 1) as usize;
            let eiy1 = (((prev.y.max(cur.y) + expand - orig_y) / cell).floor() as isize)
                .clamp(0, rows as isize - 1) as usize;
            for ix in ix0..=ix1 {
                let px = orig_x + (ix as f64 + 0.5) * cell;
                for iy in eiy0..=eiy1 {
                    let word = iy >> 6;
                    let mask = 1u64 << (iy & 63);
                    if (data[ix * words + word] & mask) != 0 {
                        continue;
                    }
                    let py = orig_y + (iy as f64 + 0.5) * cell;
                    if point_segment_dist_sq(Pt::new(px, py), prev, cur).0 <= exp_sq {
                        data[ix * words + word] |= mask;
                        any_set = true;
                    }
                }
            }
            prev = cur;
        }
    }

    any_set
}

#[derive(Clone)]
pub struct PieceMask {
    angle: f64,
    local_aabb: Aabb,
    cols: usize,
    words: usize,
    data: Vec<u64>,
    /// Non-zero `(cx, w, mask_word)` entries for fast sparse collision checks in `SheetBits::fits`.
    nz: Vec<(u16, u16, u64)>,
    max_nz_w: usize,
}

impl PieceMask {
    /// Packs dense bitset columns into sparse `(cx, w, word)` entries for `SheetBits::fits`.
    fn from_dense(angle: f64, local_aabb: Aabb, cols: usize, words: usize, data: Vec<u64>) -> Self {
        let mut nz = Vec::new();
        let mut max_nz_w = 0usize;
        for cx in 0..cols {
            let base = cx * words;
            for w in 0..words {
                let m = data[base + w];
                if m != 0 {
                    nz.push((cx as u16, w as u16, m));
                    if w > max_nz_w {
                        max_nz_w = w;
                    }
                }
            }
        }
        Self {
            angle,
            local_aabb,
            cols,
            words,
            data,
            nz,
            max_nz_w,
        }
    }

    fn build_with_cell(pt: &PieceType, angle: f64, cell: f64) -> Self {
        let expand = 0.5 * G_SAFE;
        let (local_aabb, poly) = if let Some(r) = pt.circle_radius() {
            (
                Aabb {
                    min_x: -r,
                    min_y: -r,
                    max_x: r,
                    max_y: r,
                },
                Vec::new(),
            )
        } else {
            let mut v = Vec::with_capacity(pt.clean_local.len());
            transform_points(&pt.clean_local, angle, 0.0, 0.0, &mut v);
            (compute_aabb(&v), v)
        };

        let cols = ((local_aabb.width() / cell).ceil() as usize).max(1);
        let rows = ((local_aabb.height() / cell).ceil() as usize).max(1);
        let words = rows.div_ceil(64).max(1);
        let mut data = vec![0u64; cols * words];
        let mut any_set = false;

        if let Some(r) = pt.circle_radius() {
            let rr = (r + expand) * (r + expand);
            for cx in 0..cols {
                let lx = local_aabb.min_x + (cx as f64 + 0.5) * cell;
                for cy in 0..rows {
                    let ly = local_aabb.min_y + (cy as f64 + 0.5) * cell;
                    if lx * lx + ly * ly <= rr {
                        data[cx * words + (cy >> 6)] |= 1u64 << (cy & 63);
                        any_set = true;
                    }
                }
            }
        } else {
            any_set = rasterize_poly_into_bitset(
                &poly,
                local_aabb,
                local_aabb.min_x,
                local_aabb.min_y,
                cell,
                cols,
                rows,
                words,
                &mut data,
                expand,
            );
        }

        if !any_set {
            let (s, c) = angle.sin_cos();
            let lp = pt.pole.0;
            let px = c * lp.x - s * lp.y;
            let py = s * lp.x + c * lp.y;
            let ix = (((px - local_aabb.min_x) / cell).floor() as isize)
                .clamp(0, cols as isize - 1) as usize;
            let iy = (((py - local_aabb.min_y) / cell).floor() as isize)
                .clamp(0, rows as isize - 1) as usize;
            data[ix * words + (iy >> 6)] |= 1u64 << (iy & 63);
        }

        Self::from_dense(angle, local_aabb, cols, words, data)
    }
}

pub struct RasterMasks {
    pub cell: f64,
    pub by_type: Vec<Vec<PieceMask>>,
}

impl RasterMasks {
    pub fn build_with_cell(inst: &Instance, angle_sets: &[Vec<f64>], cell: f64) -> Self {
        let by_type = inst
            .pieces
            .iter()
            .enumerate()
            .map(|(ti, pt)| {
                angle_sets[ti]
                    .iter()
                    .map(|&a| PieceMask::build_with_cell(pt, a, cell))
                    .collect()
            })
            .collect();
        Self { cell, by_type }
    }
}

struct SheetBits {
    cell: f64,
    cols: usize,
    rows: usize,
    words: usize,
    data: Vec<u64>,
}

impl SheetBits {
    fn new_with_cell(l: f64, w: f64, cell: f64) -> Self {
        let cols = ((l / cell).ceil() as usize).max(1);
        let rows = ((w / cell).ceil() as usize).max(1);
        let words = rows.div_ceil(64).max(1);
        Self {
            cell,
            cols,
            rows,
            words,
            data: vec![0u64; cols * words],
        }
    }

    #[inline]
    fn set_bit(&mut self, ix: usize, iy: usize) {
        self.data[ix * self.words + (iy >> 6)] |= 1u64 << (iy & 63);
    }

    fn stamp_poly(&mut self, poly: &[Pt], aabb: Aabb, expand: f64) {
        rasterize_poly_into_bitset(
            poly,
            aabb,
            0.0,
            0.0,
            self.cell,
            self.cols,
            self.rows,
            self.words,
            &mut self.data,
            expand,
        );
    }

    fn stamp_circle(&mut self, cx: f64, cy: f64, r: f64, expand: f64) {
        let cell = self.cell;
        let rad = r + expand;
        let rad_sq = rad * rad;
        let ix0 = (((cx - rad) / cell).floor() as isize)
            .clamp(0, self.cols as isize - 1) as usize;
        let ix1 = (((cx + rad) / cell).floor() as isize)
            .clamp(0, self.cols as isize - 1) as usize;
        let iy0 = (((cy - rad) / cell).floor() as isize)
            .clamp(0, self.rows as isize - 1) as usize;
        let iy1 = (((cy + rad) / cell).floor() as isize)
            .clamp(0, self.rows as isize - 1) as usize;
        for ix in ix0..=ix1 {
            let dx = (ix as f64 + 0.5) * cell - cx;
            for iy in iy0..=iy1 {
                let dy = (iy as f64 + 0.5) * cell - cy;
                if dx * dx + dy * dy <= rad_sq {
                    self.set_bit(ix, iy);
                }
            }
        }
    }

    fn stamp_placement(&mut self, inst: &Instance, pl: Placement, expand: f64) {
        let pt = &inst.pieces[pl.type_idx];
        if let Some(r) = pt.circle_radius() {
            self.stamp_circle(pl.cx, pl.cy, r, expand);
        } else {
            let mut v = Vec::with_capacity(pt.clean_local.len());
            transform_points(&pt.clean_local, pl.angle, pl.cx, pl.cy, &mut v);
            let aabb = compute_aabb(&v);
            self.stamp_poly(&v, aabb, expand);
        }
    }

    #[inline]
    /// Number of consecutive vertical starts ruled out by a witnessed occupied bit.
    fn blocked_y_run(&self, mask: &PieceMask, ix: usize, iy: usize) -> usize {
        let blocked = |overlap: u64, piece_word: u64| {
            // Keep the overlapping sheet bit fixed as the mask moves up. Every adjacent
            // set bit below the witness in the same mask word covers that same sheet bit.
            (piece_word << overlap.leading_zeros()).leading_ones() as usize
        };
        let word_off = iy >> 6;
        let s_words = self.words;
        if ix + mask.cols > self.cols || iy >= self.rows || word_off + mask.max_nz_w >= s_words {
            return 1;
        }
        let bit_off = iy & 63;
        let s_ptr = self.data.as_ptr();
        // Safety: for every `(cx, w, _)` in `mask.nz`, `ix + cx < self.cols` and
        // `word_off + w <= word_off + mask.max_nz_w < s_words`, so `(ix + cx) * s_words + word_off + w < self.data.len()`.
        if bit_off == 0 {
            for &(cx, w, m) in &mask.nz {
                let idx = (ix + cx as usize) * s_words + word_off + w as usize;
                let s_val = unsafe { *s_ptr.add(idx) };
                let overlap = s_val & m;
                if overlap != 0 {
                    return blocked(overlap, m);
                }
            }
        } else {
            let inv_shift = 64 - bit_off;
            for &(cx, w, m) in &mask.nz {
                let sw = word_off + w as usize;
                let idx = (ix + cx as usize) * s_words + sw;
                let mut s_val = unsafe { *s_ptr.add(idx) } >> bit_off;
                if sw + 1 < s_words {
                    s_val |= unsafe { *s_ptr.add(idx + 1) } << inv_shift;
                }
                let overlap = s_val & m;
                if overlap != 0 {
                    return blocked(overlap, m);
                }
            }
        }
        0
    }

    /// Count occupied bitset neighbors + wall edges touching `mask` placed at `(ix, iy)`.
    #[inline]
    fn contact_score(&self, mask: &PieceMask, ix: usize, iy: usize, rx: f64, ry: f64, ph: f64, w_lim: f64) -> u32 {
        #[inline]
        fn sheet_word_at(col: &[u64], s_words: usize, pos: isize) -> u64 {
            if pos >= 0 {
                let up = pos as usize;
                let w = up >> 6;
                let b = up & 63;
                if w >= s_words {
                    return 0;
                }
                let mut v = col[w] >> b;
                if b != 0 && w + 1 < s_words {
                    v |= col[w + 1] << (64 - b);
                }
                v
            } else {
                let shift = (-pos) as usize;
                if shift < 64 && s_words > 0 {
                    col[0] << shift
                } else {
                    0
                }
            }
        }

        let mut score = 0u32;
        if rx < 2.0 {
            score += 12;
        }
        if ry < 2.0 || ry + ph > w_lim - 2.0 {
            score += 12;
        }
        let s_words = self.words;

        // Vertical halo (iy - 1, iy, iy + 1) and left/right adjacent columns inside bitset
        for cx in 0..mask.cols {
            let m_col = &mask.data[cx * mask.words..];
            let s_x = ix + cx;
            if s_x >= self.cols {
                break;
            }
            let cc = &self.data[s_x * s_words..];
            for w in 0..mask.words {
                let m = m_col[w];
                if m == 0 {
                    continue;
                }
                let base_y = (iy + (w << 6)) as isize;
                // Same-column vertical contact (below, sub-cell flush, above)
                let v_touch = sheet_word_at(cc, s_words, base_y - 1)
                    | sheet_word_at(cc, s_words, base_y)
                    | sheet_word_at(cc, s_words, base_y + 1);
                score += (v_touch & m).count_ones();
                if s_x > 0 {
                    let lc = &self.data[(s_x - 1) * s_words..];
                    score += (sheet_word_at(lc, s_words, base_y) & m).count_ones();
                }
                if s_x + 1 < self.cols {
                    let rc = &self.data[(s_x + 1) * s_words..];
                    score += (sheet_word_at(rc, s_words, base_y) & m).count_ones();
                }
            }
        }
        score
    }
}

pub fn select_angles(pt: &PieceType, max_angles: usize, pair_180: bool) -> Vec<f64> {
    if pt.is_circle() {
        return vec![0.0];
    }
    if let AnglePolicy::Discrete(v) = &pt.angle_policy {
        return v.clone();
    }
    let mut scored: Vec<(f64, f64, f64, f64)> = pt
        .hull_angles
        .iter()
        .map(|&a| {
            let mut v = Vec::with_capacity(pt.clean_local.len());
            transform_points(&pt.clean_local, a, 0.0, 0.0, &mut v);
            let b = compute_aabb(&v);
            let pw = b.width();
            let ph = b.height();
            (pw * ph, pw, ph, a)
        })
        .collect();
    scored.sort_by(|x, y| x.0.total_cmp(&y.0).then_with(|| x.3.total_cmp(&y.3)));

    let mut chosen: Vec<f64> = Vec::with_capacity(max_angles);
    fn ang_dist(a: f64, b: f64) -> f64 {
        let d = (a - b).abs().rem_euclid(std::f64::consts::TAU);
        d.min(std::f64::consts::TAU - d)
    }
    fn push_unique(chosen: &mut Vec<f64>, max_angles: usize, ang: f64) {
        if chosen.len() >= max_angles {
            return;
        }
        let norm = ang.rem_euclid(std::f64::consts::TAU);
        if !chosen.iter().any(|&x| ang_dist(x, norm) < 0.025) {
            chosen.push(norm);
        }
    }

    if let Some(&(_, pw0, ph0, a0)) = scored.first() {
        let a_horiz = if pw0 >= ph0 {
            a0
        } else {
            a0 + std::f64::consts::FRAC_PI_2
        };
        push_unique(&mut chosen, max_angles, a_horiz);
        if pair_180 {
            push_unique(&mut chosen, max_angles, a_horiz + std::f64::consts::PI);
        }
        // Keep orthogonal orientations reachable before small tilt probes
        push_unique(&mut chosen, max_angles, a_horiz + std::f64::consts::FRAC_PI_2);
        push_unique(&mut chosen, max_angles, a_horiz + 3.0 * std::f64::consts::FRAC_PI_2);
        if max_angles >= 10 {
            for &deg in &[5.0_f64, -5.0, 10.0, -10.0] {
                let da = deg.to_radians();
                push_unique(&mut chosen, max_angles, a_horiz + da);
                if pair_180 {
                    push_unique(&mut chosen, max_angles, a_horiz + std::f64::consts::PI + da);
                }
            }
        }
    }

    for q in 0..4 {
        push_unique(&mut chosen, max_angles, (q as f64) * std::f64::consts::FRAC_PI_2);
    }
    for &(_, _, _, a) in &scored {
        if chosen.len() >= max_angles {
            break;
        }
        push_unique(&mut chosen, max_angles, a);
        if pair_180 {
            push_unique(&mut chosen, max_angles, a + std::f64::consts::PI);
        }
    }
    chosen
}

fn sorted_piece_indices_area(inst: &Instance) -> Vec<usize> {
    let mut order_one: Vec<usize> = (0..inst.pieces.len()).collect();
    order_one.sort_by(|&a, &b| {
        inst.pieces[b]
            .area
            .total_cmp(&inst.pieces[a].area)
            .then_with(|| {
                inst.pieces[b]
                    .enclosing_radius
                    .total_cmp(&inst.pieces[a].enclosing_radius)
            })
    });
    order_one
}

pub fn per_set_order(inst: &Instance, n_sets: usize) -> Vec<(usize, usize)> {
    let order_one = sorted_piece_indices_area(inst);
    let mut out = Vec::with_capacity(n_sets * inst.pieces_per_set);
    for sid in 1..=n_sets {
        for &ti in &order_one {
            for _ in 0..inst.pieces[ti].quantity {
                out.push((sid, ti));
            }
        }
    }
    out
}

pub fn global_big_first_order(inst: &Instance, n_sets: usize) -> Vec<(usize, usize)> {
    let order_one = sorted_piece_indices_area(inst);
    let mut out = Vec::with_capacity(n_sets * inst.pieces_per_set);
    for &ti in &order_one {
        for sid in 1..=n_sets {
            for _ in 0..inst.pieces[ti].quantity {
                out.push((sid, ti));
            }
        }
    }
    out
}

pub fn global_longest_first_order(inst: &Instance, n_sets: usize) -> Vec<(usize, usize)> {
    let mut order_one: Vec<usize> = (0..inst.pieces.len()).collect();
    order_one.sort_by(|&a, &b| {
        inst.pieces[b]
            .enclosing_radius
            .total_cmp(&inst.pieces[a].enclosing_radius)
            .then_with(|| inst.pieces[b].area.total_cmp(&inst.pieces[a].area))
    });
    let mut out = Vec::with_capacity(n_sets * inst.pieces_per_set);
    for &ti in &order_one {
        for sid in 1..=n_sets {
            for _ in 0..inst.pieces[ti].quantity {
                out.push((sid, ti));
            }
        }
    }
    out
}

pub fn wave_order(inst: &Instance, n_sets: usize, chunk: usize) -> Vec<(usize, usize)> {
    let order_one = sorted_piece_indices_area(inst);
    let mut out = Vec::with_capacity(n_sets * inst.pieces_per_set);
    let mut s = 1usize;
    while s <= n_sets {
        let end = (s + chunk - 1).min(n_sets);
        for &ti in &order_one {
            for sid in s..=end {
                for _ in 0..inst.pieces[ti].quantity {
                    out.push((sid, ti));
                }
            }
        }
        s = end + 1;
    }
    out
}

fn is_grouped_by_set(order: &[(usize, usize)]) -> bool {
    let mut seen = std::collections::HashSet::new();
    let mut prev: Option<usize> = None;
    for &(sid, _) in order {
        if prev != Some(sid) {
            if !seen.insert(sid) {
                return false;
            }
            prev = Some(sid);
        }
    }
    true
}

fn slide_1d_toward<F>(pos: f64, target: f64, mut fea: F) -> f64
where
    F: FnMut(f64) -> bool,
{
    let diff = target - pos;
    if diff.abs() <= SLIDE_STEP {
        return pos;
    }
    let step = diff.signum() * SLIDE_STEP;
    if !fea(pos + step) {
        return pos;
    }
    if fea(target) {
        return target;
    }
    let mut ok_p = pos;
    let mut bad_p = target;
    while (ok_p - bad_p).abs() > SLIDE_STEP {
        let mid = 0.5 * (ok_p + bad_p);
        if fea(mid) {
            ok_p = mid;
        } else {
            bad_p = mid;
        }
    }
    ok_p
}

#[allow(clippy::too_many_arguments)]
fn slide_diag_dir(
    eng: &CollisionEngine,
    sc: &mut QueryScratch,
    ti: usize,
    angle: f64,
    mut cx: f64,
    mut cy: f64,
    min_cx: f64,
    target_cy: f64,
    y_sign: f64,
) -> (f64, f64) {
    let dy_avail = if y_sign > 0.0 {
        target_cy - cy
    } else {
        cy - target_cy
    };
    let max_step = (cx - min_cx).min(dy_avail);
    if max_step <= SLIDE_STEP {
        return (cx, cy);
    }
    let mut lo = 0.0;
    let mut hi = 0.0_f64;
    let mut step = max_step.min(32.0);
    if eng.is_feasible_pose(
        None,
        ti,
        angle,
        cx - SLIDE_STEP,
        cy + y_sign * SLIDE_STEP,
        sc,
        G_SAFE,
    ) {
        while step <= max_step {
            if eng.is_feasible_pose(None, ti, angle, cx - step, cy + y_sign * step, sc, G_SAFE) {
                lo = step;
                step *= 2.0;
            } else {
                hi = step;
                break;
            }
        }
        if hi == 0.0 {
            if eng.is_feasible_pose(
                None,
                ti,
                angle,
                cx - max_step,
                cy + y_sign * max_step,
                sc,
                G_SAFE,
            ) {
                return (cx - max_step, cy + y_sign * max_step);
            }
            hi = max_step;
        }
        while hi - lo > SLIDE_STEP {
            let mid = 0.5 * (lo + hi);
            if eng.is_feasible_pose(None, ti, angle, cx - mid, cy + y_sign * mid, sc, G_SAFE) {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        cx -= lo;
        cy += y_sign * lo;
    }
    (cx, cy)
}

#[inline]
fn score_slid_candidate(
    mode: PlaceScoreMode,
    rx: f64,
    pw: f64,
    ph: f64,
    w_lim: f64,
    prefer_horiz: bool,
    contact: u32,
) -> f64 {
    match mode {
        PlaceScoreMode::MinRight => (rx + pw) - (contact.min(80) as f64) * 0.12,
        PlaceScoreMode::MinLeftFree => rx - (contact.min(120) as f64) * 0.30,
        PlaceScoreMode::MinLeftHoriz => {
            let long_d = pw.max(ph);
            let short_d = pw.min(ph).max(1e-6);
            let cross_pen = if long_d > 0.18 * w_lim
                && long_d / short_d >= 1.30
                && ((prefer_horiz && ph > pw) || (!prefer_horiz && pw > ph))
            {
                55.0
            } else {
                0.0
            };
            rx + cross_pen - (contact.min(120) as f64) * 0.32 + 0.02 * ph
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn place_one_piece(
    bits: &SheetBits,
    eng: &CollisionEngine,
    sc: &mut QueryScratch,
    ti: usize,
    masks: &[PieceMask],
    l_lim: f64,
    w_lim: f64,
    prefer_horiz: bool,
    mode: PlaceScoreMode,
    min_ix_row: &mut [usize],
    mut jitter_rng: Option<&mut ChaCha8Rng>,
) -> Option<((f64, f64, f64), usize, f64, f64)> {
    let cell = bits.cell;
    let max_starts = match mode {
        PlaceScoreMode::MinRight => 2usize,
        PlaceScoreMode::MinLeftHoriz | PlaceScoreMode::MinLeftFree => 4usize,
    };
    let max_slide = match mode {
        PlaceScoreMode::MinRight => 6usize,
        PlaceScoreMode::MinLeftHoriz | PlaceScoreMode::MinLeftFree => 10usize,
    };
    let mut cands: Vec<(f64, f64, usize, f64, f64)> = Vec::with_capacity(48);
    let mut best_x_bound = f64::INFINITY;

    for (mi, mask) in masks.iter().enumerate() {
        let pw = mask.local_aabb.width();
        let ph = mask.local_aabb.height();
        if pw > l_lim + 1e-9 || ph > w_lim + 1e-9 {
            continue;
        }
        let max_ix = (((l_lim - pw) / cell).floor() as isize)
            .max(0)
            .min(bits.cols.saturating_sub(mask.cols) as isize) as usize;
        let ix_start = min_ix_row[mi];
        if ix_start > max_ix {
            continue;
        }
        let max_iy = ((((w_lim - ph) / cell).floor() as isize).max(0) as usize)
            .min(bits.rows.saturating_sub(1));

        let mut found_for_angle = 0usize;
        let mut first_hit_ix = ix_start;
        let mut angle_fails = 0usize;
        let max_angle_fails = if cands.is_empty() { 320 } else { 160 };
        let mut stopped_ix = ix_start;
        let mut aborted_by_fails = false;

        'col_loop: for ix in ix_start..=max_ix {
            let rx0 = (ix as f64) * cell;
            let past_x_bound = match mode {
                PlaceScoreMode::MinRight => rx0 + pw > best_x_bound + 30.0,
                PlaceScoreMode::MinLeftHoriz | PlaceScoreMode::MinLeftFree => rx0 > best_x_bound + 45.0,
            };
            if rx0 + pw > l_lim || past_x_bound {
                stopped_ix = ix;
                break;
            }
            let mut next_y = 0;
            while next_y <= max_iy {
                let iy = next_y;
                let ry0 = (iy as f64) * cell;
                if ry0 + ph > w_lim {
                    break;
                }
                let blocked = bits.blocked_y_run(mask, ix, iy);
                next_y += blocked.max(1);
                if blocked != 0 {
                    continue;
                }
                let cx = rx0 - mask.local_aabb.min_x;
                let cy = ry0 - mask.local_aabb.min_y;
                let mut hit: Option<(f64, f64, f64, f64)> = None;
                if eng.is_feasible_pose(None, ti, mask.angle, cx, cy, sc, G_SAFE) {
                    hit = Some((rx0, ry0, cx, cy));
                } else if found_for_angle == 0 && angle_fails < 24 {
                    let half = 0.5 * cell;
                    for (dx, dy) in [(half, 0.0), (0.0, half), (half, half)] {
                        if rx0 + dx + pw <= l_lim
                            && ry0 + dy + ph <= w_lim
                            && eng.is_feasible_pose(
                                None,
                                ti,
                                mask.angle,
                                cx + dx,
                                cy + dy,
                                sc,
                                G_SAFE,
                            )
                        {
                            hit = Some((rx0 + dx, ry0 + dy, cx + dx, cy + dy));
                            break;
                        }
                    }
                }
                if let Some((hx, hy, hcx, hcy)) = hit {
                    let score_x = match mode {
                        PlaceScoreMode::MinRight => hx + pw,
                        PlaceScoreMode::MinLeftHoriz | PlaceScoreMode::MinLeftFree => hx,
                    };
                    if score_x < best_x_bound {
                        best_x_bound = score_x;
                    }
                    if found_for_angle == 0 {
                        first_hit_ix = ix;
                    }
                    cands.push((score_x, hy, mi, hcx, hcy));
                    found_for_angle += 1;
                    if found_for_angle >= max_starts {
                        break 'col_loop;
                    }
                } else {
                    angle_fails += 1;
                    if angle_fails >= max_angle_fails {
                        aborted_by_fails = true;
                        break 'col_loop;
                    }
                }
            }
            stopped_ix = ix + 1;
        }

        if found_for_angle > 0 {
            min_ix_row[mi] = first_hit_ix;
        } else if !aborted_by_fails {
            min_ix_row[mi] = stopped_ix;
        }
    }

    if cands.is_empty() {
        return None;
    }

    cands.sort_by(|a, b| a.0.total_cmp(&b.0).then_with(|| a.1.total_cmp(&b.1)));
    let slide_n = cands.len().min(max_slide);

    let mut best_adj = f64::INFINITY;
    let mut best: Option<((f64, f64, f64), usize, f64, f64)> = None;
    let mut top_pool: Vec<(f64, ((f64, f64, f64), usize, f64, f64))> = Vec::with_capacity(slide_n);

    for &(_, _, mi, mut cx, mut cy) in &cands[..slide_n] {
        let mask = &masks[mi];
        let min_cx = -mask.local_aabb.min_x;
        let min_cy = -mask.local_aabb.min_y;
        let max_cy = w_lim - mask.local_aabb.max_y;
        let pw = mask.local_aabb.width();
        let ph = mask.local_aabb.height();
        let aabb_mid_y = cy + 0.5 * (mask.local_aabb.min_y + mask.local_aabb.max_y);
        let (target_cy, y_sign) = if aabb_mid_y > 0.5 * w_lim {
            (max_cy, 1.0)
        } else {
            (min_cy, -1.0)
        };
        for _ in 0..2 {
            let prev_x = cx;
            let prev_y = cy;
            cx = slide_1d_toward(cx, min_cx, |x| {
                eng.is_feasible_pose(None, ti, mask.angle, x, cy, sc, G_SAFE)
            });
            cy = slide_1d_toward(cy, target_cy, |y| {
                eng.is_feasible_pose(None, ti, mask.angle, cx, y, sc, G_SAFE)
            });
            (cx, cy) = slide_diag_dir(eng, sc, ti, mask.angle, cx, cy, min_cx, target_cy, y_sign);
            if (prev_x - cx).abs() <= SLIDE_STEP && (prev_y - cy).abs() <= SLIDE_STEP {
                break;
            }
        }
        let rx = cx + mask.local_aabb.min_x;
        let ry = cy + mask.local_aabb.min_y;
        let gx = ((rx / cell).floor() as isize).clamp(0, bits.cols as isize - 1) as usize;
        let gy = ((ry / cell).floor() as isize).clamp(0, bits.rows as isize - 1) as usize;
        let contact = if gx + mask.cols <= bits.cols {
            bits.contact_score(mask, gx, gy, rx, ry, ph, w_lim)
        } else {
            0
        };
        let adj_x = score_slid_candidate(mode, rx, pw, ph, w_lim, prefer_horiz, contact);
        let key = (rx + pw, ry, rx * rx + ry * ry);
        let cand_entry = (key, mi, cx, cy);
        if best.is_none()
            || adj_x < best_adj - 1e-9
            || ((adj_x - best_adj).abs() <= 1e-9 && key < best.unwrap().0)
        {
            best_adj = adj_x;
            best = Some(cand_entry);
        }
        top_pool.push((adj_x, cand_entry));
    }

    if let Some(rng) = jitter_rng.as_deref_mut() {
        let near: Vec<_> = top_pool
            .iter()
            .filter(|(a, _)| *a <= best_adj + 8.0)
            .map(|(_, e)| *e)
            .collect();
        Some(near[rng.gen_range(0..near.len())])
    } else {
        best
    }
}

#[allow(clippy::too_many_arguments)]
pub fn raster_blf_with_mode(
    inst: &Instance,
    order: &[(usize, usize)],
    masks: &RasterMasks,
    l_max: f64,
    initial_placed: &[Placement],
    mode: PlaceScoreMode,
    mut jitter_rng: Option<&mut ChaCha8Rng>,
    deadline: Instant,
) -> (Vec<Placement>, f64, bool) {
    let l_lim = l_max.clamp(1.0, (inst.sheet.l * 3.0).max(inst.sheet.l + 1.0));
    let w_lim = inst.sheet.w;
    let prefer_horiz = inst.sheet.l >= inst.sheet.w;
    if order.is_empty() {
        return (initial_placed.to_vec(), 0.0, true);
    }

    let mut bits = SheetBits::new_with_cell(l_lim, w_lim, masks.cell);
    for obs in &inst.sheet.obstacles {
        let b = compute_aabb(obs);
        bits.stamp_poly(obs, b, 0.5 * G_SAFE);
    }

    let mut eng = CollisionEngine::new(inst, order.len() + initial_placed.len(), l_lim, None);
    let mut sc = QueryScratch::new(order.len() + initial_placed.len() + 4);
    let mut placements = Vec::with_capacity(order.len() + initial_placed.len());
    let mut used = 0.0_f64;

    for &pl in initial_placed {
        let idx = eng.add_piece(pl);
        used = used.max(eng.pieces[idx].aabb.max_x);
        bits.stamp_placement(inst, pl, 0.5 * G_SAFE);
        placements.push(pl);
    }

    let grouped = is_grouped_by_set(order);
    let mut min_ix: Vec<Vec<usize>> = masks.by_type.iter().map(|v| vec![0usize; v.len()]).collect();

    let mut i = 0;
    while i < order.len() {
        let cur_sid = order[i].0;
        let saved_len = placements.len();
        let saved_used = used;

        let j = if grouped {
            let mut k = i + 1;
            while k < order.len() && order[k].0 == cur_sid {
                k += 1;
            }
            k
        } else {
            order.len()
        };

        for &(sid, ti) in &order[i..j] {
            if Instant::now() >= deadline {
                if grouped {
                    placements.truncate(saved_len);
                    return (placements, saved_used, false);
                } else {
                    return (placements, used, false);
                }
            }

            let Some((key, mi, cx, cy)) = place_one_piece(
                &bits,
                &eng,
                &mut sc,
                ti,
                &masks.by_type[ti],
                l_lim,
                w_lim,
                prefer_horiz,
                mode,
                &mut min_ix[ti],
                jitter_rng.as_deref_mut(),
            ) else {
                if grouped {
                    placements.truncate(saved_len);
                    return (placements, saved_used, false);
                } else {
                    return (placements, used, false);
                }
            };

            let pl = Placement {
                set_id: sid,
                type_idx: ti,
                angle: masks.by_type[ti][mi].angle,
                cx,
                cy,
            };
            eng.add_piece(pl);
            bits.stamp_placement(inst, pl, 0.5 * G_SAFE);
            placements.push(pl);
            used = used.max(key.0);
        }
        i = j;
    }

    (placements, used, true)
}

/// Precompute raster masks for repeated filler/pocket passes across lattice variants,
/// optionally appending up to 2 discovered optimal lattice angles per piece type.
pub fn build_filler_masks_with_extra_angles(
    inst: &Instance,
    extra_angles: &[Vec<f64>],
) -> RasterMasks {
    let cell = if inst.sheet.l <= 8000.0 {
        4.0
    } else {
        RASTER_CELL
    };
    let ang_dist = |a: f64, b: f64| {
        let d = (a - b).abs().rem_euclid(std::f64::consts::TAU);
        d.min(std::f64::consts::TAU - d)
    };
    let angle_sets: Vec<Vec<f64>> = inst
        .pieces
        .iter()
        .enumerate()
        .map(|(ti, pt)| {
            let share = if inst.set_area > 0.0 {
                ((pt.quantity as f64) * pt.area) / inst.set_area
            } else {
                0.0
            };
            let n_ang = if inst.pieces.len() >= 8 && inst.set_area > 0.0 && share < 0.03 {
                8
            } else {
                16
            };
            let mut angles = select_angles(pt, n_ang, true);
            if share >= 0.035 {
                if let Some(extras) = extra_angles.get(ti) {
                    let mut added = 0usize;
                    for &raw_ang in extras {
                        if added >= 2 {
                            break;
                        }
                        let norm = raw_ang.rem_euclid(std::f64::consts::TAU);
                        let allowed = match &pt.angle_policy {
                            AnglePolicy::Free => Some(norm),
                            AnglePolicy::Discrete(v) => {
                                v.iter().copied().find(|&a| ang_dist(a, norm) < 1e-4)
                            }
                        };
                        if let Some(a) = allowed {
                            if !angles.iter().any(|&ex| ang_dist(ex, a) <= 0.05) {
                                angles.push(a);
                                added += 1;
                            }
                        }
                    }
                }
            }
            angles
        })
        .collect();
    RasterMasks::build_with_cell(inst, &angle_sets, cell)
}

/// Mode-aware partial gap placer reusing caller-supplied `RasterMasks`.
pub fn place_partial_with_masks(
    inst: &Instance,
    base: &[Placement],
    pieces: &[(usize, usize)],
    l_max: f64,
    mode: PlaceScoreMode,
    masks: &RasterMasks,
    deadline: Instant,
) -> (Vec<Placement>, Vec<(usize, usize)>) {
    let l_lim = l_max.clamp(1.0, (inst.sheet.l * 3.0).max(inst.sheet.l + 1.0));
    let w_lim = inst.sheet.w;
    let prefer_horiz = inst.sheet.l >= inst.sheet.w;
    if pieces.is_empty() {
        return (base.to_vec(), Vec::new());
    }

    let mut bits = SheetBits::new_with_cell(l_lim, w_lim, masks.cell);
    for obs in &inst.sheet.obstacles {
        let b = compute_aabb(obs);
        bits.stamp_poly(obs, b, 0.5 * G_SAFE);
    }

    let mut eng = CollisionEngine::new(inst, base.len() + pieces.len() + 4, l_lim, None);
    let mut sc = QueryScratch::new(base.len() + pieces.len() + 4);
    let mut placements = Vec::with_capacity(base.len() + pieces.len());
    for &pl in base {
        eng.add_piece(pl);
        bits.stamp_placement(inst, pl, 0.5 * G_SAFE);
        placements.push(pl);
    }

    let mut min_ix: Vec<Vec<usize>> = masks.by_type.iter().map(|v| vec![0usize; v.len()]).collect();
    let mut unplaced = Vec::new();
    for &(sid, ti) in pieces {
        if Instant::now() >= deadline {
            unplaced.push((sid, ti));
            continue;
        }
        if let Some((_, mi, cx, cy)) = place_one_piece(
            &bits,
            &eng,
            &mut sc,
            ti,
            &masks.by_type[ti],
            l_lim,
            w_lim,
            prefer_horiz,
            mode,
            &mut min_ix[ti],
            None,
        ) {
            let pl = Placement {
                set_id: sid,
                type_idx: ti,
                angle: masks.by_type[ti][mi].angle,
                cx,
                cy,
            };
            eng.add_piece(pl);
            bits.stamp_placement(inst, pl, 0.5 * G_SAFE);
            placements.push(pl);
        } else {
            unplaced.push((sid, ti));
        }
    }

    (placements, unplaced)
}

/// Multi-variant, mode-aware Raster-BLF warm-start.
pub fn warm_start_raster_mode(
    inst: &Instance,
    variant: usize,
    mode: PlaceScoreMode,
    rng: &mut ChaCha8Rng,
    deadline: Instant,
) -> (Vec<Placement>, f64) {
    if inst.ub == 0 {
        return (Vec::new(), 0.0);
    }
    let pair_180 = variant != 1;
    let max_ang = if pair_180 { 16 } else { 12 };
    let angle_sets: Vec<Vec<f64>> = inst
        .pieces
        .iter()
        .map(|pt| select_angles(pt, max_ang, pair_180))
        .collect();
    let masks = RasterMasks::build_with_cell(inst, &angle_sets, 4.0);

    if variant == 1 {
        let ord = per_set_order(inst, inst.ub);
        let (pl, used, _) =
            raster_blf_with_mode(inst, &ord, &masks, inst.sheet.l, &[], mode, None, deadline);
        let (clean, _) = clean_placements(inst, &pl, G_SAFE);
        return (clean, used);
    }

    let mut best_pl = Vec::new();
    let mut best_used = 0.0;
    let mut best_n = 0usize;

    let jitter = if variant >= 4 { Some(&mut *rng) } else { None };
    let per_ord = per_set_order(inst, inst.ub);
    let (p_init, u_init, _) =
        raster_blf_with_mode(inst, &per_ord, &masks, inst.sheet.l, &[], mode, jitter, deadline);
    let (c_init, r_init) = clean_placements(inst, &p_init, G_SAFE);
    if r_init.n > 0 {
        best_n = r_init.n;
        best_pl = c_init;
        best_used = u_init;
    }
    if best_n >= inst.ub || Instant::now() >= deadline {
        return (best_pl, best_used);
    }

    let mut lo = best_n + 1;
    let mut hi = inst.ub;
    while lo <= hi && Instant::now() < deadline {
        let mid = if lo == best_n + 1 && hi > lo + 2 {
            (lo + 2).min(hi)
        } else {
            (lo + hi) / 2
        };
        let ord = match variant {
            2 => global_longest_first_order(inst, mid),
            3 => wave_order(inst, mid, 2),
            _ => global_big_first_order(inst, mid),
        };
        let (pl, used, ok) =
            raster_blf_with_mode(inst, &ord, &masks, inst.sheet.l, &[], mode, None, deadline);
        if ok {
            let (clean, rep) = clean_placements(inst, &pl, G_SAFE);
            if rep.n > best_n {
                best_n = rep.n;
                best_pl = clean;
                best_used = used;
            }
            lo = mid + 1;
        } else {
            hi = mid - 1;
        }
    }

    (best_pl, best_used)
}

/// Pack extra complete sets into any remaining pockets of `base_placements` (tests both Horizontal and MinRight).
pub fn fill_tail_raster(
    inst: &Instance,
    base_placements: &[Placement],
    start_set_id: usize,
    max_extra_sets: usize,
    deadline: Instant,
) -> (Vec<Placement>, f64) {
    let base_max_x = base_placements
        .iter()
        .filter_map(|p| {
            let pt = &inst.pieces[p.type_idx];
            if let Some(r) = pt.circle_radius() {
                Some(p.cx + r)
            } else {
                let mut v = Vec::new();
                transform_points(&pt.clean_local, p.angle, p.cx, p.cy, &mut v);
                Some(compute_aabb(&v).max_x)
            }
        })
        .fold(0.0_f64, f64::max);
    if max_extra_sets == 0 || Instant::now() >= deadline {
        return (base_placements.to_vec(), base_max_x);
    }

    let angle_sets: Vec<Vec<f64>> = inst
        .pieces
        .iter()
        .map(|pt| {
            let n_ang = if inst.pieces.len() >= 8
                && inst.set_area > 0.0
                && ((pt.quantity as f64) * pt.area) / inst.set_area < 0.03
            {
                8
            } else {
                16
            };
            select_angles(pt, n_ang, true)
        })
        .collect();
    let masks = RasterMasks::build_with_cell(inst, &angle_sets, 4.0);
    let mut order = Vec::with_capacity(max_extra_sets * inst.pieces_per_set);
    let one = per_set_order(inst, 1);
    for s in 0..max_extra_sets {
        let sid = start_set_id + s;
        for &(_, ti) in &one {
            order.push((sid, ti));
        }
    }

    let rem = deadline.saturating_duration_since(Instant::now());
    let dl1 = deadline.min(Instant::now() + rem.mul_f64(0.55));
    let (pl_h, u_h, _) = raster_blf_with_mode(
        inst,
        &order,
        &masks,
        inst.sheet.l,
        base_placements,
        PlaceScoreMode::MinLeftHoriz,
        None,
        dl1,
    );
    let (clean_h, rep_h) = clean_placements(inst, &pl_h, G_SAFE);
    let (pl_r, u_r, _) = raster_blf_with_mode(
        inst,
        &order,
        &masks,
        inst.sheet.l,
        base_placements,
        PlaceScoreMode::MinRight,
        None,
        deadline,
    );
    let (clean_r, rep_r) = clean_placements(inst, &pl_r, G_SAFE);

    if rep_r.n > rep_h.n || (rep_r.n == rep_h.n && u_r < u_h - 1e-6) {
        (clean_r, u_r)
    } else if rep_h.n > 0 {
        (clean_h, u_h)
    } else {
        (base_placements.to_vec(), base_max_x)
    }
}

fn build_pair_mask_with_cell(inst: &Instance, pair: &PiecePair, cell: f64) -> PieceMask {
    let expand = 0.5 * G_SAFE;
    let local_aabb = pair.pair_aabb;
    let cols = ((local_aabb.width() / cell).ceil() as usize).max(1);
    let rows = ((local_aabb.height() / cell).ceil() as usize).max(1);
    let words = rows.div_ceil(64).max(1);
    let mut data = vec![0u64; cols * words];
    let mut poly = Vec::new();
    for m in [pair.a, pair.b] {
        let pt = &inst.pieces[m.type_idx];
        transform_points(&pt.clean_local, m.angle, m.dx, m.dy, &mut poly);
        let b = compute_aabb(&poly);
        rasterize_poly_into_bitset(
            &poly,
            b,
            local_aabb.min_x,
            local_aabb.min_y,
            cell,
            cols,
            rows,
            words,
            &mut data,
            expand,
        );
    }
    PieceMask::from_dense(pair.a.angle, local_aabb, cols, words, data)
}

fn pair_feasible(
    eng: &CollisionEngine,
    sc: &mut QueryScratch,
    pair: &PiecePair,
    cx: f64,
    cy: f64,
) -> bool {
    eng.is_feasible_pose(
        None,
        pair.a.type_idx,
        pair.a.angle,
        cx + pair.a.dx,
        cy + pair.a.dy,
        sc,
        G_SAFE,
    ) && eng.is_feasible_pose(
        None,
        pair.b.type_idx,
        pair.b.angle,
        cx + pair.b.dx,
        cy + pair.b.dy,
        sc,
        G_SAFE,
    )
}

#[allow(clippy::too_many_arguments)]
fn place_pair_one(
    bits: &SheetBits,
    eng: &CollisionEngine,
    sc: &mut QueryScratch,
    variants: &[(PiecePair, PieceMask)],
    l_lim: f64,
    w_lim: f64,
    prefer_horiz: bool,
    mode: PlaceScoreMode,
    min_ix_pair: &mut usize,
) -> Option<(usize, f64, f64, f64)> {
    let cell = bits.cell;
    let max_starts = match mode {
        PlaceScoreMode::MinRight => 2usize,
        PlaceScoreMode::MinLeftHoriz | PlaceScoreMode::MinLeftFree => 4usize,
    };
    let max_slide = match mode {
        PlaceScoreMode::MinRight => 4usize,
        PlaceScoreMode::MinLeftHoriz | PlaceScoreMode::MinLeftFree => 8usize,
    };
    let mut cands: Vec<(f64, f64, usize, f64, f64)> = Vec::with_capacity(24);
    let mut best_x_bound = f64::INFINITY;
    let mut min_first = usize::MAX;

    for (vi, (pair, mask)) in variants.iter().enumerate() {
        let pw = mask.local_aabb.width();
        let ph = mask.local_aabb.height();
        if pw > l_lim + 1e-9 || ph > w_lim + 1e-9 {
            continue;
        }
        let max_ix = (((l_lim - pw) / cell).floor() as isize)
            .max(0)
            .min(bits.cols.saturating_sub(mask.cols) as isize) as usize;
        if *min_ix_pair > max_ix {
            continue;
        }
        let max_iy = ((((w_lim - ph) / cell).floor() as isize).max(0) as usize)
            .min(bits.rows.saturating_sub(1));

        let mut found_v = 0usize;
        let mut fails_v = 0usize;
        let max_fails = if cands.is_empty() { 240 } else { 96 };

        'col_loop: for ix in *min_ix_pair..=max_ix {
            let rx0 = (ix as f64) * cell;
            let past_x_bound = match mode {
                PlaceScoreMode::MinRight => rx0 + pw > best_x_bound + 30.0,
                PlaceScoreMode::MinLeftHoriz | PlaceScoreMode::MinLeftFree => rx0 > best_x_bound + 45.0,
            };
            if rx0 + pw > l_lim || past_x_bound {
                break;
            }
            let mut next_y = 0;
            while next_y <= max_iy {
                let iy = next_y;
                let ry0 = (iy as f64) * cell;
                if ry0 + ph > w_lim {
                    break;
                }
                let blocked = bits.blocked_y_run(mask, ix, iy);
                next_y += blocked.max(1);
                if blocked != 0 {
                    continue;
                }
                let cx = rx0 - mask.local_aabb.min_x;
                let cy = ry0 - mask.local_aabb.min_y;
                if pair_feasible(eng, sc, pair, cx, cy) {
                    let score_x = match mode {
                        PlaceScoreMode::MinRight => rx0 + pw,
                        PlaceScoreMode::MinLeftHoriz | PlaceScoreMode::MinLeftFree => rx0,
                    };
                    if score_x < best_x_bound {
                        best_x_bound = score_x;
                    }
                    min_first = min_first.min(ix);
                    cands.push((score_x, ry0, vi, cx, cy));
                    found_v += 1;
                    if found_v >= max_starts {
                        break 'col_loop;
                    }
                } else {
                    fails_v += 1;
                    if fails_v >= max_fails {
                        break 'col_loop;
                    }
                }
            }
        }
    }

    if min_first < usize::MAX {
        *min_ix_pair = (*min_ix_pair).max(min_first);
    }
    if cands.is_empty() {
        return None;
    }
    cands.sort_by(|a, b| a.0.total_cmp(&b.0).then_with(|| a.1.total_cmp(&b.1)));

    let mut best: Option<(f64, usize, f64, f64, f64)> = None;
    for &(_, _, vi, mut cx, mut cy) in cands.iter().take(max_slide) {
        let (pair, mask) = &variants[vi];
        let min_cx = -mask.local_aabb.min_x;
        let min_cy = -mask.local_aabb.min_y;
        let max_cy = w_lim - mask.local_aabb.max_y;
        let pw = mask.local_aabb.width();
        let ph = mask.local_aabb.height();
        let target_cy = if cy > 0.5 * w_lim { max_cy } else { min_cy };
        for _ in 0..2 {
            let px = cx;
            let py = cy;
            cx = slide_1d_toward(cx, min_cx, |x| pair_feasible(eng, sc, pair, x, cy));
            cy = slide_1d_toward(cy, target_cy, |y| pair_feasible(eng, sc, pair, cx, y));
            if (px - cx).abs() <= SLIDE_STEP && (py - cy).abs() <= SLIDE_STEP {
                break;
            }
        }
        let rx = cx + mask.local_aabb.min_x;
        let ry = cy + mask.local_aabb.min_y;
        let gx = ((rx / cell).floor() as isize).clamp(0, bits.cols as isize - 1) as usize;
        let gy = ((ry / cell).floor() as isize).clamp(0, bits.rows as isize - 1) as usize;
        let contact = if gx + mask.cols <= bits.cols {
            bits.contact_score(mask, gx, gy, rx, ry, ph, w_lim)
        } else {
            0
        };
        let adj_x = score_slid_candidate(mode, rx, pw, ph, w_lim, prefer_horiz, contact);
        if best.is_none_or(|b| adj_x < b.0) {
            best = Some((adj_x, vi, cx, cy, rx + pw));
        }
    }
    best.map(|(_, vi, cx, cy, max_x)| (vi, cx, cy, max_x))
}

/// Mode-aware paired + singleton Raster-BLF warm-starter supporting wide strip seeding (`l_max >= L`).
#[allow(clippy::too_many_arguments)]
pub fn warm_start_paired_raster_mode(
    inst: &Instance,
    pairs: &[PiecePair],
    n_sets: usize,
    l_max: f64,
    variant: usize,
    mode: PlaceScoreMode,
    rng: &mut ChaCha8Rng,
    deadline: Instant,
) -> (Vec<Placement>, f64, bool) {
    if n_sets == 0 || inst.pieces.is_empty() {
        return (Vec::new(), 0.0, true);
    }
    let l_lim = l_max.clamp(1.0, (inst.sheet.l * 3.0).max(inst.sheet.l + 1.0));
    let w_lim = inst.sheet.w;
    let prefer_horiz = inst.sheet.l >= inst.sheet.w;
    let total_pieces = n_sets * inst.pieces_per_set;
    let cell = if l_lim <= inst.sheet.l * 1.25 {
        4.0
    } else {
        RASTER_CELL
    };

    let mut bits = SheetBits::new_with_cell(l_lim, w_lim, cell);
    for obs in &inst.sheet.obstacles {
        let b = compute_aabb(obs);
        bits.stamp_poly(obs, b, 0.5 * G_SAFE);
    }

    let mut eng = CollisionEngine::new(inst, total_pieces + 4, l_lim, None);
    let mut sc = QueryScratch::new(total_pieces + 4);
    let mut placements = Vec::with_capacity(total_pieces);
    let mut used = 0.0_f64;

    let mut rem_qty: Vec<Vec<usize>> = (0..n_sets)
        .map(|_| inst.pieces.iter().map(|p| p.quantity).collect())
        .collect();

    // Build up to 4 oriented pair variants (0, 90, 180, 270 deg) per pair, ordered by variant & mode
    let mut ordered_pairs: Vec<(f64, &PiecePair)> = pairs
        .iter()
        .map(|p| {
            let weight = if variant >= 3 {
                p.fill_gain * rng.gen_range(0.55..1.45)
            } else {
                p.fill_gain
            };
            (weight, p)
        })
        .collect();
    if variant >= 3 {
        ordered_pairs.sort_by(|a, b| b.0.total_cmp(&a.0));
    }

    let mut pair_groups: Vec<Vec<(PiecePair, PieceMask)>> = Vec::with_capacity(ordered_pairs.len());
    for (_, pair) in ordered_pairs {
        let mut vars = Vec::new();
        if pair.pair_aabb.width() <= l_lim + 1e-6 && pair.pair_aabb.height() <= w_lim + 1e-6 {
            vars.push((pair.clone(), build_pair_mask_with_cell(inst, pair, cell)));
        }
        for &rot in &[
            std::f64::consts::FRAC_PI_2,
            std::f64::consts::PI,
            3.0 * std::f64::consts::FRAC_PI_2,
        ] {
            if let Some(rp) = pair.rotated(inst, rot) {
                if rp.pair_aabb.width() <= l_lim + 1e-6 && rp.pair_aabb.height() <= w_lim + 1e-6 {
                    vars.push((rp.clone(), build_pair_mask_with_cell(inst, &rp, cell)));
                }
            }
        }
        if matches!(mode, PlaceScoreMode::MinLeftHoriz) {
            vars.sort_by_key(|(p, _)| {
                let pw = p.pair_aabb.width();
                let ph = p.pair_aabb.height();
                if (prefer_horiz && ph > pw) || (!prefer_horiz && pw > ph) {
                    1u8
                } else {
                    0u8
                }
            });
        }
        if !vars.is_empty() {
            pair_groups.push(vars);
        }
    }

    // 1. Place highest-gain interlocking pairs while set demands permit
    let per_set_pair_mode = variant == 1;
    let mut placed_by_group = vec![true; pair_groups.len()];
    'pair_outer: loop {
        if Instant::now() >= deadline {
            return (placements, used, false);
        }
        let mut progressed = false;
        for (gi, vars) in pair_groups.iter().enumerate() {
            if !placed_by_group[gi] {
                continue;
            }
            let base = &vars[0].0;
            let t1 = base.a.type_idx;
            let t2 = base.b.type_idx;
            let mut min_ix_p = 0usize;
            loop {
                if Instant::now() >= deadline {
                    return (placements, used, false);
                }
                let matched = if t1 == t2 {
                    if let Some(s) = (0..n_sets).find(|&s| rem_qty[s][t1] >= 2) {
                        Some((s, s))
                    } else {
                        let s1 = (0..n_sets).find(|&s| rem_qty[s][t1] >= 1);
                        let s2 = s1.and_then(|a| ((a + 1)..n_sets).find(|&s| rem_qty[s][t1] >= 1));
                        s1.zip(s2)
                    }
                } else if let Some(s) = (0..n_sets).find(|&s| rem_qty[s][t1] >= 1 && rem_qty[s][t2] >= 1)
                {
                    Some((s, s))
                } else {
                    let s1 = (0..n_sets).find(|&s| rem_qty[s][t1] >= 1);
                    let s2 = (0..n_sets).find(|&s| rem_qty[s][t2] >= 1);
                    s1.zip(s2)
                };
                let Some((sa_idx, sb_idx)) = matched else {
                    break;
                };
                let Some((vi, cx, cy, max_x)) = place_pair_one(
                    &bits,
                    &eng,
                    &mut sc,
                    vars,
                    l_lim,
                    w_lim,
                    prefer_horiz,
                    mode,
                    &mut min_ix_p,
                ) else {
                    placed_by_group[gi] = false;
                    break;
                };
                rem_qty[sa_idx][t1] -= 1;
                rem_qty[sb_idx][t2] -= 1;
                let pls = vars[vi].0.materialize(sa_idx + 1, sb_idx + 1, cx, cy);
                for pl in pls {
                    eng.add_piece(pl);
                    bits.stamp_placement(inst, pl, 0.5 * G_SAFE);
                    placements.push(pl);
                }
                used = used.max(max_x);
                progressed = true;
                if per_set_pair_mode {
                    break; // round-robin across pair types in per-set mode
                }
            }
        }
        if !progressed || !per_set_pair_mode {
            break 'pair_outer;
        }
    }

    // 2. Collect all remaining singleton demands ordered by variant
    let mut type_order: Vec<usize> = (0..inst.pieces.len()).collect();
    match variant {
        2 => type_order.sort_by(|&a, &b| {
            inst.pieces[b]
                .enclosing_radius
                .total_cmp(&inst.pieces[a].enclosing_radius)
                .then_with(|| inst.pieces[b].area.total_cmp(&inst.pieces[a].area))
        }),
        v if v >= 3 => {
            let mut noisy: Vec<(f64, usize)> = type_order
                .iter()
                .map(|&ti| (inst.pieces[ti].area * rng.gen_range(0.75..1.25), ti))
                .collect();
            noisy.sort_by(|a, b| b.0.total_cmp(&a.0));
            type_order = noisy.into_iter().map(|x| x.1).collect();
        }
        _ => type_order.sort_by(|&a, &b| {
            inst.pieces[b]
                .area
                .total_cmp(&inst.pieces[a].area)
                .then_with(|| {
                    inst.pieces[b]
                        .enclosing_radius
                        .total_cmp(&inst.pieces[a].enclosing_radius)
                })
        }),
    }
    let mut rem_items: Vec<(usize, usize)> = Vec::new();
    if variant == 1 {
        for sid_idx in 0..n_sets {
            for &ti in &type_order {
                for _ in 0..rem_qty[sid_idx][ti] {
                    rem_items.push((sid_idx + 1, ti));
                }
            }
        }
    } else {
        for &ti in &type_order {
            for sid_idx in 0..n_sets {
                for _ in 0..rem_qty[sid_idx][ti] {
                    rem_items.push((sid_idx + 1, ti));
                }
            }
        }
    }

    if rem_items.is_empty() {
        return (placements, used, true);
    }

    let angle_sets: Vec<Vec<f64>> = inst
        .pieces
        .iter()
        .map(|pt| {
            let n_ang = if inst.pieces.len() >= 8
                && inst.set_area > 0.0
                && ((pt.quantity as f64) * pt.area) / inst.set_area < 0.03
            {
                8
            } else {
                16
            };
            select_angles(pt, n_ang, true)
        })
        .collect();
    let masks = RasterMasks::build_with_cell(inst, &angle_sets, cell);
    let mut min_ix: Vec<Vec<usize>> = masks.by_type.iter().map(|v| vec![0usize; v.len()]).collect();
    let mut jitter = if variant >= 3 { Some(rng) } else { None };

    for (sid, ti) in rem_items {
        if Instant::now() >= deadline {
            return (placements, used, false);
        }
        let Some((key, mi, cx, cy)) = place_one_piece(
            &bits,
            &eng,
            &mut sc,
            ti,
            &masks.by_type[ti],
            l_lim,
            w_lim,
            prefer_horiz,
            mode,
            &mut min_ix[ti],
            jitter.as_deref_mut(),
        ) else {
            return (placements, used, false);
        };
        let pl = Placement {
            set_id: sid,
            type_idx: ti,
            angle: masks.by_type[ti][mi].angle,
            cx,
            cy,
        };
        eng.add_piece(pl);
        bits.stamp_placement(inst, pl, 0.5 * G_SAFE);
        placements.push(pl);
        used = used.max(key.0);
    }

    (placements, used, true)
}

/// Repack ruined `(set_id, type_idx)` pieces locally inside `[cavity.min_x - 30, l_max]` at 3mm resolution.
pub fn repack_cavity_raster(
    inst: &Instance,
    fixed: &[Placement],
    ruined: &[(usize, usize)],
    cavity: Aabb,
    l_max: f64,
    rng: &mut ChaCha8Rng,
    deadline: Instant,
) -> (Vec<Placement>, Vec<(usize, usize)>) {
    let l_lim = l_max.clamp(1.0, (inst.sheet.l * 3.0).max(inst.sheet.l + 1.0));
    let w_lim = inst.sheet.w;
    let prefer_horiz = inst.sheet.l >= inst.sheet.w;
    if ruined.is_empty() {
        return (fixed.to_vec(), Vec::new());
    }

    let cav_cell = 3.0_f64;
    let angle_sets: Vec<Vec<f64>> = inst
        .pieces
        .iter()
        .map(|pt| select_angles(pt, 12, true))
        .collect();
    let masks = RasterMasks::build_with_cell(inst, &angle_sets, cav_cell);

    let mut bits = SheetBits::new_with_cell(l_lim, w_lim, cav_cell);
    for obs in &inst.sheet.obstacles {
        let b = compute_aabb(obs);
        bits.stamp_poly(obs, b, 0.5 * G_SAFE);
    }

    let mut eng = CollisionEngine::new(inst, fixed.len() + ruined.len() + 4, l_lim, None);
    let mut sc = QueryScratch::new(fixed.len() + ruined.len() + 4);
    let mut placements = Vec::with_capacity(fixed.len() + ruined.len());
    for &pl in fixed {
        eng.add_piece(pl);
        bits.stamp_placement(inst, pl, 0.5 * G_SAFE);
        placements.push(pl);
    }

    let mut ordered: Vec<(usize, usize)> = ruined.to_vec();
    ordered.sort_by(|a, b| {
        inst.pieces[b.1]
            .area
            .total_cmp(&inst.pieces[a.1].area)
            .then_with(|| a.0.cmp(&b.0))
    });

    let start_ix = ((((cavity.min_x - 30.0).max(0.0)) / cav_cell).floor() as usize)
        .min(bits.cols.saturating_sub(1));
    let mut min_ix: Vec<Vec<usize>> = masks
        .by_type
        .iter()
        .map(|v| vec![start_ix; v.len()])
        .collect();
    let mut unplaced = Vec::new();
    let mut jitter = if ordered.len() > 1 { Some(rng) } else { None };

    for (sid, ti) in ordered {
        if Instant::now() >= deadline {
            unplaced.push((sid, ti));
            continue;
        }
        let placed = place_one_piece(
            &bits,
            &eng,
            &mut sc,
            ti,
            &masks.by_type[ti],
            l_lim,
            w_lim,
            prefer_horiz,
            PlaceScoreMode::MinLeftHoriz,
            &mut min_ix[ti],
            jitter.as_deref_mut(),
        )
        .or_else(|| {
            if start_ix == 0 || Instant::now() >= deadline {
                return None;
            }
            min_ix[ti].fill(0);
            place_one_piece(
                &bits,
                &eng,
                &mut sc,
                ti,
                &masks.by_type[ti],
                l_lim,
                w_lim,
                prefer_horiz,
                PlaceScoreMode::MinLeftHoriz,
                &mut min_ix[ti],
                None,
            )
        });
        if let Some((_, mi, cx, cy)) = placed {
            let pl = Placement {
                set_id: sid,
                type_idx: ti,
                angle: masks.by_type[ti][mi].angle,
                cx,
                cy,
            };
            eng.add_piece(pl);
            bits.stamp_placement(inst, pl, 0.5 * G_SAFE);
            placements.push(pl);
        } else {
            unplaced.push((sid, ti));
        }
    }

    (placements, unplaced)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::parse_instance;
    use crate::verify::verify_placements;
    use rand::SeedableRng;
    use std::time::Duration;

    #[test]
    fn test_paired_wide_raster_and_cavity_repack() {
        let inst = parse_instance(
            r#"{"L":600,"W":200,"pieces":[{"id":"T","quantity":1,"vertices":[[0,0],[120,0],[0,95]]}]}"#,
        )
        .unwrap();
        let pairs = crate::pairs::discover_interlocking_pairs(&inst, Duration::from_millis(80));
        let mut rng = ChaCha8Rng::seed_from_u64(0);

        let (pl, used, ok) = warm_start_paired_raster_mode(
            &inst,
            &pairs,
            8,
            1000.0,
            0,
            PlaceScoreMode::MinRight,
            &mut rng,
            Instant::now() + Duration::from_secs(3),
        );
        assert!(ok && pl.len() == 8 && used <= 900.0);

        let fixed: Vec<_> = pl
            .iter()
            .copied()
            .filter(|p| p.set_id != 3 && p.set_id != 4)
            .collect();
        let cavity = Aabb {
            min_x: 0.0,
            min_y: 0.0,
            max_x: used + 80.0,
            max_y: 200.0,
        };
        let (repacked, unplaced) = repack_cavity_raster(
            &inst,
            &fixed,
            &[(3, 0), (4, 0)],
            cavity,
            1000.0,
            &mut rng,
            Instant::now() + Duration::from_secs(2),
        );
        assert!(unplaced.is_empty() && repacked.len() == 8);
    }

    #[test]
    fn test_horiz_mode_beats_vertical_quantization_trap() {
        // 410x140 tapered trapezoid on 6000x1500: vertical stands 3/col (18% W-waste), horiz stacks 10 rows (~85%+)
        let inst = parse_instance(
            r#"{"L":6000,"W":1500,"pieces":[{"id":"Z","quantity":4,"vertices":[[0,0],[410,12],[410,118],[0,140]]}]}"#,
        )
        .unwrap();
        let mut rng_r = ChaCha8Rng::seed_from_u64(0);
        let mut rng_h = ChaCha8Rng::seed_from_u64(0);
        let (pl_r, _) = warm_start_raster_mode(
            &inst,
            0,
            PlaceScoreMode::MinRight,
            &mut rng_r,
            Instant::now() + Duration::from_secs(3),
        );
        let (pl_h, _) = warm_start_raster_mode(
            &inst,
            0,
            PlaceScoreMode::MinLeftHoriz,
            &mut rng_h,
            Instant::now() + Duration::from_secs(3),
        );
        let rep_r = verify_placements(&inst, &pl_r, G_SAFE, 0.0);
        let rep_h = verify_placements(&inst, &pl_h, G_SAFE, 0.0);
        assert!(rep_h.valid && rep_h.bad_sets.is_empty());
        assert!(
            rep_h.n > rep_r.n && rep_h.utilization >= 0.80,
            "expected MinLeftHoriz (n={}, U={:.3}) to beat MinRight (n={}, U={:.3}) and reach >= 0.80",
            rep_h.n,
            rep_h.utilization,
            rep_r.n,
            rep_r.utilization
        );
    }

    #[test]
    fn test_fits_sparse_matches_dense() {
        let mut sheet = SheetBits::new_with_cell(100.0, 140.0, 1.0); // rows=140 -> words=3
        sheet.set_bit(3, 5);
        sheet.set_bit(5, 64);
        sheet.set_bit(6, 139);
        let mask = PieceMask::from_dense(
            0.0,
            Aabb { min_x: 0.0, min_y: 0.0, max_x: 3.0, max_y: 80.0 },
            3,
            2,
            vec![0, 0, 0b1_1101, 0, 0, 1u64 << 10],
        );
        let dense_fits = |ix: usize, iy: usize| -> bool {
            if ix + mask.cols > sheet.cols || iy >= sheet.rows {
                return false;
            }
            let word_off = iy >> 6;
            let bit_off = iy & 63;
            for cx in 0..mask.cols {
                for w in 0..mask.words {
                    let m = mask.data[cx * mask.words + w];
                    if m == 0 { continue; }
                    let sw = word_off + w;
                    if sw >= sheet.words { return false; }
                    let mut v = sheet.data[(ix + cx) * sheet.words + sw] >> bit_off;
                    if bit_off != 0 && sw + 1 < sheet.words {
                        v |= sheet.data[(ix + cx) * sheet.words + sw + 1] << (64 - bit_off);
                    }
                    if (v & m) != 0 { return false; }
                }
            }
            true
        };
        assert_eq!(sheet.blocked_y_run(&mask, 4, 60), 3);
        assert_eq!(sheet.blocked_y_run(&mask, 4, 63), 0);
        assert_eq!(sheet.blocked_y_run(&mask, 4, 64), 1);
        for ix in 0..=sheet.cols {
            for iy in 0..=sheet.rows {
                let expected = dense_fits(ix, iy);
                let skip = sheet.blocked_y_run(&mask, ix, iy);
                assert_eq!(skip == 0, expected, "skip mismatch at ({ix}, {iy})");
                for offset in 0..skip {
                    assert!(!dense_fits(ix, iy + offset), "skipped free origin at ({ix}, {})", iy + offset);
                }
            }
        }
    }
}
