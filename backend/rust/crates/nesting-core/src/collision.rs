//! Zero-allocation spatial grid and exact Euclidean clearance + Minimum Translation Vector (MTV).

use crate::geom::{
    compute_aabb, point_in_polygon, point_segment_dist_sq, segments_intersect, transform_points,
    Aabb, Pt,
};
use crate::model::{Instance, Placement};

/// Safety clearance used during packing/optimization (`0.01 mm` margin above official `1.00 mm` rule).
pub const G_SAFE: f64 = 1.01;
const TARGET_CELL_SIZE: f64 = 128.0;

#[inline]
pub fn pen_loss(pen: f64) -> f64 {
    if pen <= 0.0 {
        0.0
    } else {
        pen + 0.05 * pen * pen
    }
}

#[derive(Clone, Debug)]
pub struct PairWeights {
    adj: Vec<Vec<(usize, f64)>>,
}

impl PairWeights {
    pub fn new(n: usize) -> Self {
        Self {
            adj: vec![Vec::new(); n],
        }
    }

    pub fn resize(&mut self, n: usize) {
        if n > self.adj.len() {
            self.adj.resize_with(n, Vec::new);
        }
    }

    #[inline]
    pub fn get(&self, i: usize, j: usize) -> f64 {
        let Some(list) = self.adj.get(i) else {
            return 1.0;
        };
        if list.is_empty() {
            return 1.0;
        }
        for &(k, w) in list {
            if k == j {
                return w;
            }
        }
        1.0
    }

    pub fn add_pair(&mut self, a: usize, b: usize, delta: f64) {
        if a == b {
            return;
        }
        for (u, v) in [(a, b), (b, a)] {
            let list = &mut self.adj[u];
            if let Some(entry) = list.iter_mut().find(|e| e.0 == v) {
                entry.1 += delta;
            } else {
                list.push((v, 1.0 + delta));
            }
        }
    }

    pub fn decay_all(&mut self, factor: f64) {
        for list in &mut self.adj {
            list.retain_mut(|(_, w)| {
                *w = 1.0 + factor * (*w - 1.0);
                *w > 1.001
            });
        }
    }
}

#[derive(Clone, Debug)]
pub struct PieceState {
    pub set_id: usize,
    pub type_idx: usize,
    pub angle: f64,
    pub cx: f64,
    pub cy: f64,
    pub verts: Vec<Pt>,
    pub aabb: Aabb,
    pub proxy_verts: Vec<Pt>,
    pub proxy_aabb: Aabb,
    pub proxy_err: f64,
    pub pole_world: Pt,
    pub pole_r: f64,
    pub enc_r: f64,
    pub is_circle: bool,
    pub active: bool,
    grid_cells: Vec<usize>,
}

#[derive(Clone, Debug, Default)]
pub struct QueryScratch {
    seen: Vec<u32>,
    stamp: u32,
    pub neighbors: Vec<usize>,
    pub verts_buf: Vec<Pt>,
    pub proxy_verts_buf: Vec<Pt>,
    ea: Vec<(Pt, Pt)>,
    eb: Vec<(Pt, Pt)>,
}

impl QueryScratch {
    pub fn new(cap: usize) -> Self {
        Self {
            seen: vec![0; cap],
            stamp: 0,
            neighbors: Vec::with_capacity(64),
            verts_buf: Vec::with_capacity(96),
            proxy_verts_buf: Vec::with_capacity(24),
            ea: Vec::with_capacity(96),
            eb: Vec::with_capacity(96),
        }
    }
}

#[derive(Clone, Debug)]
pub struct CollisionEngine<'a> {
    pub inst: &'a Instance,
    pub l_eff: f64,
    pub w: f64,
    pub periodic_x: Option<f64>,
    pub use_proxy: bool,
    cell_x: f64,
    cell_y: f64,
    cols: usize,
    rows: usize,
    cells: Vec<Vec<usize>>,
    pub pieces: Vec<PieceState>,
    obstacle_aabbs: Vec<Aabb>,
}

impl<'a> CollisionEngine<'a> {
    fn with_mode(
        inst: &'a Instance,
        cap_hint: usize,
        l_eff: f64,
        periodic_x: Option<f64>,
        use_proxy: bool,
    ) -> Self {
        let w = inst.sheet.w;
        let (cols, rows, cell_x, cell_y) = Self::grid_dims(l_eff, w, periodic_x);
        let obstacle_aabbs = inst
            .sheet
            .obstacles
            .iter()
            .map(|o| compute_aabb(o))
            .collect();
        Self {
            inst,
            l_eff,
            w,
            periodic_x,
            use_proxy,
            cell_x,
            cell_y,
            cols,
            rows,
            cells: vec![Vec::with_capacity(8); cols * rows],
            pieces: Vec::with_capacity(cap_hint),
            obstacle_aabbs,
        }
    }

    pub fn new(
        inst: &'a Instance,
        cap_hint: usize,
        l_eff: f64,
        periodic_x: Option<f64>,
    ) -> Self {
        Self::with_mode(inst, cap_hint, l_eff, periodic_x, false)
    }

    pub fn new_proxy(
        inst: &'a Instance,
        cap_hint: usize,
        l_eff: f64,
        periodic_x: Option<f64>,
    ) -> Self {
        Self::with_mode(inst, cap_hint, l_eff, periodic_x, true)
    }

    fn grid_dims(l_eff: f64, w: f64, periodic_x: Option<f64>) -> (usize, usize, f64, f64) {
        let (cols, cell_x) = match periodic_x {
            Some(p) => {
                let c = ((p / TARGET_CELL_SIZE).round() as usize).max(1);
                (c, p / c as f64)
            }
            None => {
                let c = ((l_eff.max(TARGET_CELL_SIZE) / TARGET_CELL_SIZE).ceil() as usize).max(1);
                (c, TARGET_CELL_SIZE)
            }
        };
        let rows = ((w.max(TARGET_CELL_SIZE) / TARGET_CELL_SIZE).ceil() as usize).max(1);
        (cols, rows, cell_x, TARGET_CELL_SIZE)
    }

    pub fn set_l_eff(&mut self, new_l: f64) {
        self.l_eff = new_l;
        if self.periodic_x.is_none() && new_l > (self.cols as f64) * self.cell_x {
            self.rebuild_grid();
        }
    }

    fn rebuild_grid(&mut self) {
        let (cols, rows, cell_x, cell_y) = Self::grid_dims(self.l_eff, self.w, self.periodic_x);
        self.cols = cols;
        self.rows = rows;
        self.cell_x = cell_x;
        self.cell_y = cell_y;
        self.cells.clear();
        self.cells.resize_with(cols * rows, || Vec::with_capacity(8));
        for i in 0..self.pieces.len() {
            self.pieces[i].grid_cells.clear();
            if self.pieces[i].active {
                self.register_cells(i);
            }
        }
    }

    fn compute_pose_geom(
        &self,
        type_idx: usize,
        angle: f64,
        cx: f64,
        cy: f64,
        verts_out: &mut Vec<Pt>,
        proxy_out: &mut Vec<Pt>,
    ) -> (Aabb, Pt, f64, f64, bool, Aabb, f64) {
        let pt = &self.inst.pieces[type_idx];
        if let Some(r) = pt.circle_radius() {
            verts_out.clear();
            proxy_out.clear();
            let aabb = Aabb {
                min_x: cx - r,
                min_y: cy - r,
                max_x: cx + r,
                max_y: cy + r,
            };
            (aabb, Pt::new(cx, cy), r, r, true, aabb, 0.0)
        } else {
            transform_points(
                pt.active_verts(self.use_proxy),
                angle,
                cx,
                cy,
                verts_out,
            );
            let aabb = compute_aabb(verts_out);
            let (s, c) = angle.sin_cos();
            let (lp, pr) = pt.pole;
            let pole_world = Pt::new(c * lp.x - s * lp.y + cx, s * lp.x + c * lp.y + cy);
            let has_pf = !self.use_proxy && pt.proxy_local.len() < pt.clean_local.len() && pt.proxy_err > 0.0;
            let proxy_err = if has_pf { pt.proxy_err } else { 0.0 };
            let proxy_aabb = if has_pf {
                transform_points(&pt.proxy_local, angle, cx, cy, proxy_out);
                compute_aabb(proxy_out)
            } else {
                proxy_out.clear();
                aabb
            };
            (aabb, pole_world, pr, pt.enclosing_radius, false, proxy_aabb, proxy_err)
        }
    }

    fn register_cells(&mut self, idx: usize) {
        let aabb = self.pieces[idx].aabb;
        let iy0 = ((aabb.min_y / self.cell_y).floor() as isize).clamp(0, self.rows as isize - 1)
            as usize;
        let iy1 = ((aabb.max_y / self.cell_y).floor() as isize).clamp(0, self.rows as isize - 1)
            as usize;

        if self.periodic_x.is_some() {
            let ix0 = (aabb.min_x / self.cell_x).floor() as isize;
            let ix1 = (aabb.max_x / self.cell_x).floor() as isize;
            let span = (ix1 - ix0 + 1) as usize;
            let cols = self.cols;
            if span >= cols {
                for iy in iy0..=iy1 {
                    for cx in 0..cols {
                        let cid = iy * cols + cx;
                        self.cells[cid].push(idx);
                        self.pieces[idx].grid_cells.push(cid);
                    }
                }
            } else {
                for iy in iy0..=iy1 {
                    for ix in ix0..=ix1 {
                        let cx = ix.rem_euclid(cols as isize) as usize;
                        let cid = iy * cols + cx;
                        self.cells[cid].push(idx);
                        self.pieces[idx].grid_cells.push(cid);
                    }
                }
            }
        } else {
            let cols = self.cols;
            let ix0 =
                ((aabb.min_x / self.cell_x).floor() as isize).clamp(0, cols as isize - 1) as usize;
            let ix1 =
                ((aabb.max_x / self.cell_x).floor() as isize).clamp(0, cols as isize - 1) as usize;
            for iy in iy0..=iy1 {
                for ix in ix0..=ix1 {
                    let cid = iy * cols + ix;
                    self.cells[cid].push(idx);
                    self.pieces[idx].grid_cells.push(cid);
                }
            }
        }
    }

    fn unregister_cells(&mut self, idx: usize) {
        for cid in self.pieces[idx].grid_cells.drain(..) {
            let list = &mut self.cells[cid];
            if let Some(pos) = list.iter().position(|&x| x == idx) {
                list.swap_remove(pos);
            }
        }
    }

    pub fn add_piece(&mut self, pl: Placement) -> usize {
        let mut verts = Vec::new();
        let mut proxy_verts = Vec::new();
        let (aabb, pole_world, pole_r, enc_r, is_circle, proxy_aabb, proxy_err) =
            self.compute_pose_geom(pl.type_idx, pl.angle, pl.cx, pl.cy, &mut verts, &mut proxy_verts);
        let idx = self.pieces.len();
        self.pieces.push(PieceState {
            set_id: pl.set_id,
            type_idx: pl.type_idx,
            angle: pl.angle,
            cx: pl.cx,
            cy: pl.cy,
            verts,
            aabb,
            proxy_verts,
            proxy_aabb,
            proxy_err,
            pole_world,
            pole_r,
            enc_r,
            is_circle,
            active: true,
            grid_cells: Vec::with_capacity(8),
        });
        self.register_cells(idx);
        idx
    }

    pub fn update_piece(&mut self, idx: usize, angle: f64, cx: f64, cy: f64) {
        if self.pieces[idx].active {
            self.unregister_cells(idx);
        }
        let type_idx = self.pieces[idx].type_idx;
        let pt = &self.inst.pieces[type_idx];
        let is_circle = pt.is_circle();
        if is_circle {
            let r = pt.enclosing_radius;
            let st = &mut self.pieces[idx];
            st.angle = angle;
            st.cx = cx;
            st.cy = cy;
            st.aabb = Aabb {
                min_x: cx - r,
                min_y: cy - r,
                max_x: cx + r,
                max_y: cy + r,
            };
            st.proxy_verts.clear();
            st.proxy_aabb = st.aabb;
            st.proxy_err = 0.0;
            st.pole_world = Pt::new(cx, cy);
        } else {
            let (s, c) = angle.sin_cos();
            let (lp, _) = pt.pole;
            let verts_src = pt.active_verts(self.use_proxy);
            let has_pf = !self.use_proxy && pt.proxy_local.len() < pt.clean_local.len() && pt.proxy_err > 0.0;
            let st = &mut self.pieces[idx];
            st.angle = angle;
            st.cx = cx;
            st.cy = cy;
            transform_points(verts_src, angle, cx, cy, &mut st.verts);
            st.aabb = compute_aabb(&st.verts);
            st.proxy_err = if has_pf { pt.proxy_err } else { 0.0 };
            if has_pf {
                transform_points(&pt.proxy_local, angle, cx, cy, &mut st.proxy_verts);
                st.proxy_aabb = compute_aabb(&st.proxy_verts);
            } else {
                st.proxy_verts.clear();
                st.proxy_aabb = st.aabb;
            }
            st.pole_world = Pt::new(c * lp.x - s * lp.y + cx, s * lp.x + c * lp.y + cy);
        }
        if self.pieces[idx].active {
            self.register_cells(idx);
        }
    }

    pub fn set_active(&mut self, idx: usize, active: bool) {
        if self.pieces[idx].active == active {
            return;
        }
        self.pieces[idx].active = active;
        if active {
            self.register_cells(idx);
        } else {
            self.unregister_cells(idx);
        }
    }

    pub fn placements(&self) -> Vec<Placement> {
        self.pieces
            .iter()
            .filter(|p| p.active)
            .map(|p| Placement {
                set_id: p.set_id,
                type_idx: p.type_idx,
                angle: p.angle,
                cx: p.cx,
                cy: p.cy,
            })
            .collect()
    }

    pub fn used_length(&self) -> f64 {
        self.pieces
            .iter()
            .filter(|p| p.active)
            .map(|p| p.aabb.max_x)
            .fold(0.0_f64, f64::max)
    }

    fn query_neighbors(&self, aabb: Aabb, g_safe: f64, scratch: &mut QueryScratch) {
        if scratch.seen.len() < self.pieces.len() {
            scratch.seen.resize(self.pieces.len(), 0);
        }
        scratch.stamp = scratch.stamp.wrapping_add(1);
        if scratch.stamp == 0 {
            scratch.seen.fill(0);
            scratch.stamp = 1;
        }
        let stamp = scratch.stamp;
        scratch.neighbors.clear();

        let qa = aabb.expand(g_safe + 1e-6);
        let iy0 = ((qa.min_y / self.cell_y).floor() as isize).clamp(0, self.rows as isize - 1)
            as usize;
        let iy1 = ((qa.max_y / self.cell_y).floor() as isize).clamp(0, self.rows as isize - 1)
            as usize;

        if self.periodic_x.is_some() {
            let ix0 = (qa.min_x / self.cell_x).floor() as isize;
            let ix1 = (qa.max_x / self.cell_x).floor() as isize;
            let cols = self.cols;
            let span = (ix1 - ix0 + 1) as usize;
            let col_end = ix0 + span.min(cols) as isize;
            for iy in iy0..=iy1 {
                for ix in ix0..col_end {
                    let cx = ix.rem_euclid(cols as isize) as usize;
                    for &pid in &self.cells[iy * cols + cx] {
                        if scratch.seen[pid] != stamp {
                            scratch.seen[pid] = stamp;
                            scratch.neighbors.push(pid);
                        }
                    }
                }
            }
        } else {
            let cols = self.cols;
            let ix0 =
                ((qa.min_x / self.cell_x).floor() as isize).clamp(0, cols as isize - 1) as usize;
            let ix1 =
                ((qa.max_x / self.cell_x).floor() as isize).clamp(0, cols as isize - 1) as usize;
            for iy in iy0..=iy1 {
                for ix in ix0..=ix1 {
                    for &pid in &self.cells[iy * cols + ix] {
                        if scratch.seen[pid] != stamp {
                            scratch.seen[pid] = stamp;
                            scratch.neighbors.push(pid);
                        }
                    }
                }
            }
        }
    }

    #[inline]
    fn boundary_penetration(&self, aabb: Aabb) -> (f64, Pt) {
        let mut pen = 0.0;
        let mut mx = 0.0;
        let mut my = 0.0;

        if self.periodic_x.is_none() {
            if aabb.min_x < 0.0 {
                let d = -aabb.min_x;
                pen += 10.0 * pen_loss(d);
                mx += d;
            }
            if aabb.max_x > self.l_eff {
                let d = aabb.max_x - self.l_eff;
                pen += 10.0 * pen_loss(d);
                mx -= d;
            }
        }
        if aabb.min_y < 0.0 {
            let d = -aabb.min_y;
            pen += 10.0 * pen_loss(d);
            my += d;
        }
        if aabb.max_y > self.w {
            let d = aabb.max_y - self.w;
            pen += 10.0 * pen_loss(d);
            my -= d;
        }
        (pen, Pt::new(mx, my))
    }

    /// Check exact feasibility (`pen == 0.0`) with early exit and conservative proxy pre-filter.
    pub fn is_feasible_pose(
        &self,
        exclude_idx: Option<usize>,
        type_idx: usize,
        angle: f64,
        cx: f64,
        cy: f64,
        scratch: &mut QueryScratch,
        g_safe: f64,
    ) -> bool {
        let mut verts = std::mem::take(&mut scratch.verts_buf);
        let mut proxy_verts = std::mem::take(&mut scratch.proxy_verts_buf);
        let (aabb, _, _, enc_ra, is_circ_a, proxy_aabb_a, err_a) =
            self.compute_pose_geom(type_idx, angle, cx, cy, &mut verts, &mut proxy_verts);
        let (bp, _) = self.boundary_penetration(aabb);
        if bp > 0.0 {
            scratch.verts_buf = verts;
            scratch.proxy_verts_buf = proxy_verts;
            return false;
        }

        // Static obstacles
        for (oi, obs) in self.inst.sheet.obstacles.iter().enumerate() {
            let oaabb = self.obstacle_aabbs[oi];
            if aabb.expand(g_safe).overlaps(oaabb) {
                let oc = Pt::new(
                    0.5 * (oaabb.min_x + oaabb.max_x),
                    0.5 * (oaabb.min_y + oaabb.max_y),
                );
                if pair_collides_fast(
                    is_circ_a,
                    Pt::new(cx, cy),
                    enc_ra,
                    &verts,
                    aabb,
                    false,
                    oc,
                    oaabb.width().hypot(oaabb.height()) * 0.5,
                    obs,
                    oaabb,
                    0.0,
                    g_safe,
                    &mut scratch.ea,
                    &mut scratch.eb,
                ) {
                    scratch.verts_buf = verts;
                    scratch.proxy_verts_buf = proxy_verts;
                    return false;
                }
            }
        }

        self.query_neighbors(aabb, g_safe, scratch);
        let qa = aabb.expand(g_safe);
        let a_center = Pt::new(cx, cy);
        let mut ok = true;
        'outer: for ni in 0..scratch.neighbors.len() {
            let j = scratch.neighbors[ni];
            let b = &self.pieces[j];
            if !b.active {
                continue;
            }
            if let Some(period) = self.periodic_x {
                let s_min = ((qa.min_x - b.aabb.max_x) / period).floor() as isize;
                let s_max = ((qa.max_x - b.aabb.min_x) / period).ceil() as isize;
                for s in s_min..=s_max {
                    if exclude_idx == Some(j) && s == 0 {
                        continue;
                    }
                    let shift = (s as f64) * period;
                    if proxy_prefilter_disjoint(
                        self.use_proxy,
                        is_circ_a,
                        a_center,
                        enc_ra,
                        &verts,
                        aabb,
                        &proxy_verts,
                        proxy_aabb_a,
                        err_a,
                        b,
                        shift,
                        g_safe,
                        &mut scratch.ea,
                        &mut scratch.eb,
                    ) {
                        continue;
                    }
                    if pair_collides_fast(
                        is_circ_a,
                        a_center,
                        enc_ra,
                        &verts,
                        aabb,
                        b.is_circle,
                        Pt::new(b.cx, b.cy),
                        b.enc_r,
                        &b.verts,
                        b.aabb,
                        shift,
                        g_safe,
                        &mut scratch.ea,
                        &mut scratch.eb,
                    ) {
                        ok = false;
                        break 'outer;
                    }
                }
            } else {
                if exclude_idx == Some(j) {
                    continue;
                }
                if proxy_prefilter_disjoint(
                    self.use_proxy,
                    is_circ_a,
                    a_center,
                    enc_ra,
                    &verts,
                    aabb,
                    &proxy_verts,
                    proxy_aabb_a,
                    err_a,
                    b,
                    0.0,
                    g_safe,
                    &mut scratch.ea,
                    &mut scratch.eb,
                ) {
                    continue;
                }
                if pair_collides_fast(
                    is_circ_a,
                    a_center,
                    enc_ra,
                    &verts,
                    aabb,
                    b.is_circle,
                    Pt::new(b.cx, b.cy),
                    b.enc_r,
                    &b.verts,
                    b.aabb,
                    0.0,
                    g_safe,
                    &mut scratch.ea,
                    &mut scratch.eb,
                ) {
                    ok = false;
                    break 'outer;
                }
            }
        }
        scratch.verts_buf = verts;
        scratch.proxy_verts_buf = proxy_verts;
        ok
    }

    /// Evaluate `(weighted_penalty, unweighted_penalty, summed_mtv)` with branch-and-bound early abort above `max_w`.
    #[allow(clippy::too_many_arguments)]
    pub fn eval_pose_pen_bounded(
        &self,
        exclude_idx: Option<usize>,
        type_idx: usize,
        angle: f64,
        cx: f64,
        cy: f64,
        weights: Option<&PairWeights>,
        max_w: f64,
        scratch: &mut QueryScratch,
    ) -> Option<(f64, f64, Pt)> {
        let mut verts = std::mem::take(&mut scratch.verts_buf);
        let mut proxy_verts = std::mem::take(&mut scratch.proxy_verts_buf);
        let (aabb, pole_a, pole_ra, enc_ra, is_circ_a, proxy_aabb_a, err_a) =
            self.compute_pose_geom(type_idx, angle, cx, cy, &mut verts, &mut proxy_verts);
        let (bp, b_mtv) = self.boundary_penetration(aabb);
        let mut w_sum = bp;
        let mut u_sum = bp;
        if w_sum > max_w + 1e-12 {
            scratch.verts_buf = verts;
            scratch.proxy_verts_buf = proxy_verts;
            return None;
        }
        let mut mx = b_mtv.x;
        let mut my = b_mtv.y;

        for (oi, obs) in self.inst.sheet.obstacles.iter().enumerate() {
            let oaabb = self.obstacle_aabbs[oi];
            if aabb.expand(G_SAFE).overlaps(oaabb) {
                let oc = Pt::new(
                    0.5 * (oaabb.min_x + oaabb.max_x),
                    0.5 * (oaabb.min_y + oaabb.max_y),
                );
                let (p, mtv) = pair_pen_raw(
                    is_circ_a,
                    Pt::new(cx, cy),
                    enc_ra,
                    pole_a,
                    pole_ra,
                    &verts,
                    aabb,
                    false,
                    oc,
                    oaabb.width().hypot(oaabb.height()) * 0.5,
                    oc,
                    0.0,
                    obs,
                    oaabb,
                    0.0,
                    G_SAFE,
                    &mut scratch.ea,
                    &mut scratch.eb,
                );
                if p > 0.0 {
                    let loss = 10.0 * pen_loss(p);
                    w_sum += loss;
                    u_sum += loss;
                    if w_sum > max_w + 1e-12 {
                        scratch.verts_buf = verts;
                        scratch.proxy_verts_buf = proxy_verts;
                        return None;
                    }
                    mx += mtv.x;
                    my += mtv.y;
                }
            }
        }

        self.query_neighbors(aabb, G_SAFE, scratch);
        let qa = aabb.expand(G_SAFE);
        let a_center = Pt::new(cx, cy);
        for ni in 0..scratch.neighbors.len() {
            let j = scratch.neighbors[ni];
            let b = &self.pieces[j];
            if !b.active {
                continue;
            }
            let w_pair = match (exclude_idx, weights) {
                (Some(ei), Some(pw)) => pw.get(ei, j),
                _ => 1.0,
            };

            if let Some(period) = self.periodic_x {
                let s_min = ((qa.min_x - b.aabb.max_x) / period).floor() as isize;
                let s_max = ((qa.max_x - b.aabb.min_x) / period).ceil() as isize;
                for s in s_min..=s_max {
                    if exclude_idx == Some(j) && s == 0 {
                        continue;
                    }
                    let shift = (s as f64) * period;
                    if proxy_prefilter_disjoint(
                        self.use_proxy,
                        is_circ_a,
                        a_center,
                        enc_ra,
                        &verts,
                        aabb,
                        &proxy_verts,
                        proxy_aabb_a,
                        err_a,
                        b,
                        shift,
                        G_SAFE,
                        &mut scratch.ea,
                        &mut scratch.eb,
                    ) {
                        continue;
                    }
                    let (p, mtv) = pair_pen_raw(
                        is_circ_a,
                        a_center,
                        enc_ra,
                        pole_a,
                        pole_ra,
                        &verts,
                        aabb,
                        b.is_circle,
                        Pt::new(b.cx, b.cy),
                        b.enc_r,
                        b.pole_world,
                        b.pole_r,
                        &b.verts,
                        b.aabb,
                        shift,
                        G_SAFE,
                        &mut scratch.ea,
                        &mut scratch.eb,
                    );
                    if p > 0.0 {
                        let loss = pen_loss(p);
                        u_sum += loss;
                        w_sum += w_pair * loss;
                        if w_sum > max_w + 1e-12 {
                            scratch.verts_buf = verts;
                            scratch.proxy_verts_buf = proxy_verts;
                            return None;
                        }
                        mx += mtv.x;
                        my += mtv.y;
                    }
                }
            } else {
                if exclude_idx == Some(j) {
                    continue;
                }
                if proxy_prefilter_disjoint(
                    self.use_proxy,
                    is_circ_a,
                    a_center,
                    enc_ra,
                    &verts,
                    aabb,
                    &proxy_verts,
                    proxy_aabb_a,
                    err_a,
                    b,
                    0.0,
                    G_SAFE,
                    &mut scratch.ea,
                    &mut scratch.eb,
                ) {
                    continue;
                }
                let (p, mtv) = pair_pen_raw(
                    is_circ_a,
                    a_center,
                    enc_ra,
                    pole_a,
                    pole_ra,
                    &verts,
                    aabb,
                    b.is_circle,
                    Pt::new(b.cx, b.cy),
                    b.enc_r,
                    b.pole_world,
                    b.pole_r,
                    &b.verts,
                    b.aabb,
                    0.0,
                    G_SAFE,
                    &mut scratch.ea,
                    &mut scratch.eb,
                );
                if p > 0.0 {
                    let loss = pen_loss(p);
                    u_sum += loss;
                    w_sum += w_pair * loss;
                    if w_sum > max_w + 1e-12 {
                        scratch.verts_buf = verts;
                        scratch.proxy_verts_buf = proxy_verts;
                        return None;
                    }
                    mx += mtv.x;
                    my += mtv.y;
                }
            }
        }

        scratch.verts_buf = verts;
        scratch.proxy_verts_buf = proxy_verts;
        Some((w_sum, u_sum, Pt::new(mx, my)))
    }

    /// Evaluate `(weighted_penalty, unweighted_penalty, summed_mtv)` for a candidate pose.
    pub fn eval_pose_pen(
        &self,
        exclude_idx: Option<usize>,
        type_idx: usize,
        angle: f64,
        cx: f64,
        cy: f64,
        weights: Option<&PairWeights>,
        scratch: &mut QueryScratch,
    ) -> (f64, f64, Pt) {
        self.eval_pose_pen_bounded(
            exclude_idx,
            type_idx,
            angle,
            cx,
            cy,
            weights,
            f64::INFINITY,
            scratch,
        )
        .unwrap()
    }

    /// Evaluate existing active piece `idx` and collect `(neighbor_idx, pen_loss)` pairs for GLS/updates.
    pub fn collect_piece_state(
        &self,
        idx: usize,
        weights: &PairWeights,
        scratch: &mut QueryScratch,
        out_pairs: &mut Vec<(usize, f64)>,
    ) -> (f64, f64, Pt) {
        out_pairs.clear();
        let a = &self.pieces[idx];
        if !a.active {
            return (0.0, 0.0, Pt::default());
        }
        let (bp, b_mtv) = self.boundary_penetration(a.aabb);
        let mut w_sum = bp;
        let mut u_sum = bp;
        let mut mx = b_mtv.x;
        let mut my = b_mtv.y;

        for (oi, obs) in self.inst.sheet.obstacles.iter().enumerate() {
            let oaabb = self.obstacle_aabbs[oi];
            if a.aabb.expand(G_SAFE).overlaps(oaabb) {
                let oc = Pt::new(
                    0.5 * (oaabb.min_x + oaabb.max_x),
                    0.5 * (oaabb.min_y + oaabb.max_y),
                );
                let (p, mtv) = pair_pen_raw(
                    a.is_circle,
                    Pt::new(a.cx, a.cy),
                    a.enc_r,
                    a.pole_world,
                    a.pole_r,
                    &a.verts,
                    a.aabb,
                    false,
                    oc,
                    oaabb.width().hypot(oaabb.height()) * 0.5,
                    oc,
                    0.0,
                    obs,
                    oaabb,
                    0.0,
                    G_SAFE,
                    &mut scratch.ea,
                    &mut scratch.eb,
                );
                if p > 0.0 {
                    let loss = 10.0 * pen_loss(p);
                    w_sum += loss;
                    u_sum += loss;
                    mx += mtv.x;
                    my += mtv.y;
                }
            }
        }

        self.query_neighbors(a.aabb, G_SAFE, scratch);
        let qa = a.aabb.expand(G_SAFE);
        for ni in 0..scratch.neighbors.len() {
            let j = scratch.neighbors[ni];
            let b = &self.pieces[j];
            if !b.active {
                continue;
            }
            let w_pair = weights.get(idx, j);
            let mut max_pair_loss = 0.0_f64;

            if let Some(period) = self.periodic_x {
                let s_min = ((qa.min_x - b.aabb.max_x) / period).floor() as isize;
                let s_max = ((qa.max_x - b.aabb.min_x) / period).ceil() as isize;
                for s in s_min..=s_max {
                    if idx == j && s == 0 {
                        continue;
                    }
                    let shift = (s as f64) * period;
                    if proxy_prefilter_disjoint(
                        self.use_proxy,
                        a.is_circle,
                        Pt::new(a.cx, a.cy),
                        a.enc_r,
                        &a.verts,
                        a.aabb,
                        &a.proxy_verts,
                        a.proxy_aabb,
                        a.proxy_err,
                        b,
                        shift,
                        G_SAFE,
                        &mut scratch.ea,
                        &mut scratch.eb,
                    ) {
                        continue;
                    }
                    let (p, mtv) = pair_pen_raw(
                        a.is_circle,
                        Pt::new(a.cx, a.cy),
                        a.enc_r,
                        a.pole_world,
                        a.pole_r,
                        &a.verts,
                        a.aabb,
                        b.is_circle,
                        Pt::new(b.cx, b.cy),
                        b.enc_r,
                        b.pole_world,
                        b.pole_r,
                        &b.verts,
                        b.aabb,
                        shift,
                        G_SAFE,
                        &mut scratch.ea,
                        &mut scratch.eb,
                    );
                    if p > 0.0 {
                        let loss = pen_loss(p);
                        u_sum += loss;
                        w_sum += w_pair * loss;
                        mx += mtv.x;
                        my += mtv.y;
                        max_pair_loss = max_pair_loss.max(loss);
                    }
                }
            } else {
                if idx == j {
                    continue;
                }
                if proxy_prefilter_disjoint(
                    self.use_proxy,
                    a.is_circle,
                    Pt::new(a.cx, a.cy),
                    a.enc_r,
                    &a.verts,
                    a.aabb,
                    &a.proxy_verts,
                    a.proxy_aabb,
                    a.proxy_err,
                    b,
                    0.0,
                    G_SAFE,
                    &mut scratch.ea,
                    &mut scratch.eb,
                ) {
                    continue;
                }
                let (p, mtv) = pair_pen_raw(
                    a.is_circle,
                    Pt::new(a.cx, a.cy),
                    a.enc_r,
                    a.pole_world,
                    a.pole_r,
                    &a.verts,
                    a.aabb,
                    b.is_circle,
                    Pt::new(b.cx, b.cy),
                    b.enc_r,
                    b.pole_world,
                    b.pole_r,
                    &b.verts,
                    b.aabb,
                    0.0,
                    G_SAFE,
                    &mut scratch.ea,
                    &mut scratch.eb,
                );
                if p > 0.0 {
                    let loss = pen_loss(p);
                    u_sum += loss;
                    w_sum += w_pair * loss;
                    mx += mtv.x;
                    my += mtv.y;
                    max_pair_loss = loss;
                }
            }
            if max_pair_loss > 0.0 && idx != j {
                out_pairs.push((j, max_pair_loss));
            }
        }

        (w_sum, u_sum, Pt::new(mx, my))
    }

    /// Collect all active indices whose AABB overlaps `aabb.expand(margin)` (for neighbor dirtying).
    pub fn query_aabb_indices(&self, aabb: Aabb, margin: f64, scratch: &mut QueryScratch) {
        self.query_neighbors(aabb, margin, scratch);
    }
}

#[inline]
#[allow(clippy::too_many_arguments)]
fn proxy_prefilter_disjoint(
    use_proxy: bool,
    a_circ: bool,
    a_center: Pt,
    a_enc_r: f64,
    a_verts: &[Pt],
    a_aabb: Aabb,
    a_proxy: &[Pt],
    a_proxy_aabb: Aabb,
    a_err: f64,
    b: &PieceState,
    shift_x: f64,
    g_safe: f64,
    ea: &mut Vec<(Pt, Pt)>,
    eb: &mut Vec<(Pt, Pt)>,
) -> bool {
    if use_proxy || a_circ || b.is_circle || (a_err <= 0.0 && b.proxy_err <= 0.0) {
        return false;
    }
    let pa = if a_err > 0.0 { a_proxy } else { a_verts };
    let pa_box = if a_err > 0.0 { a_proxy_aabb } else { a_aabb };
    let pb = if b.proxy_err > 0.0 { &b.proxy_verts } else { &b.verts };
    let pb_box = if b.proxy_err > 0.0 { b.proxy_aabb } else { b.aabb };
    !pair_collides_fast(
        false,
        a_center,
        a_enc_r,
        pa,
        pa_box,
        false,
        Pt::new(b.cx, b.cy),
        b.enc_r,
        pb,
        pb_box,
        shift_x,
        g_safe + a_err + b.proxy_err,
        ea,
        eb,
    )
}

#[inline]
fn normalize_or_fallback(vx: f64, vy: f64, fx: f64, fy: f64) -> Pt {
    let len = (vx * vx + vy * vy).sqrt();
    if len > 1e-9 {
        return Pt::new(vx / len, vy / len);
    }
    let flen = (fx * fx + fy * fy).sqrt();
    if flen > 1e-9 {
        return Pt::new(fx / flen, fy / flen);
    }
    Pt::new(1.0, 0.0)
}

#[inline]
fn shifted_poly_inside(p: Pt, poly: &[Pt], shift_x: f64) -> bool {
    let px = p.x - shift_x;
    point_in_polygon(Pt::new(px, p.y), poly)
}

#[allow(clippy::too_many_arguments)]
fn pair_pen_raw(
    a_circle: bool,
    a_center: Pt,
    a_enc_r: f64,
    a_pole: Pt,
    a_pole_r: f64,
    a_verts: &[Pt],
    a_aabb: Aabb,
    b_circle: bool,
    b_center: Pt,
    b_enc_r: f64,
    b_pole: Pt,
    b_pole_r: f64,
    b_verts: &[Pt],
    b_aabb: Aabb,
    shift_x: f64,
    g_safe: f64,
    ea: &mut Vec<(Pt, Pt)>,
    eb: &mut Vec<(Pt, Pt)>,
) -> (f64, Pt) {
    let bc = Pt::new(b_center.x + shift_x, b_center.y);
    let r_sum = a_enc_r + b_enc_r + g_safe;
    let dx_c = a_center.x - bc.x;
    let dy_c = a_center.y - bc.y;
    if dx_c * dx_c + dy_c * dy_c >= r_sum * r_sum {
        return (0.0, Pt::default());
    }

    let bb = Aabb {
        min_x: b_aabb.min_x + shift_x,
        min_y: b_aabb.min_y,
        max_x: b_aabb.max_x + shift_x,
        max_y: b_aabb.max_y,
    };
    let ba_exp = a_aabb.expand(g_safe);
    if !ba_exp.overlaps(bb) {
        return (0.0, Pt::default());
    }
    let bb_exp = bb.expand(g_safe);

    // Circle - Circle
    if a_circle && b_circle {
        let d = (dx_c * dx_c + dy_c * dy_c).sqrt();
        let req = a_enc_r + b_enc_r + g_safe;
        if d >= req {
            return (0.0, Pt::default());
        }
        let pen = req - d;
        let dir = normalize_or_fallback(dx_c, dy_c, 1.0, 0.0);
        return (pen, Pt::new(dir.x * pen, dir.y * pen));
    }

    // Circle - Polygon (either order)
    if a_circle || b_circle {
        let (c, r, poly) = if a_circle {
            (Pt::new(a_center.x - shift_x, a_center.y), a_enc_r, b_verts)
        } else {
            (bc, b_enc_r, a_verts)
        };
        let n = poly.len();
        let mut min_sq = f64::INFINITY;
        let mut best_q = poly[0];
        let mut prev = poly[n - 1];
        for &cur in poly {
            let (d_sq, q) = point_segment_dist_sq(c, prev, cur);
            if d_sq < min_sq {
                min_sq = d_sq;
                best_q = q;
            }
            prev = cur;
        }
        let d = min_sq.sqrt();
        let c_in_poly = point_in_polygon(c, poly);
        let pen = if c_in_poly {
            r + g_safe + d
        } else {
            let req = r + g_safe;
            if d >= req {
                return (0.0, Pt::default());
            }
            req - d
        };
        // Vector pushing `a` away from `b`:
        // if `a` is circle & outside `b`: `c - best_q`; if inside `b`: `best_q - c`.
        // if `a` is poly & circle `c` outside `a`: `best_q - c`; if inside `a`: `c - best_q`.
        let push_from_poly_to_c = a_circle ^ c_in_poly;
        let (vx, vy) = if push_from_poly_to_c {
            (c.x - best_q.x, c.y - best_q.y)
        } else {
            (best_q.x - c.x, best_q.y - c.y)
        };
        let dir = normalize_or_fallback(vx, vy, dx_c, dy_c);
        return (pen, Pt::new(dir.x * pen, dir.y * pen));
    }

    // Polygon - Polygon
    ea.clear();
    let na = a_verts.len();
    let mut prev = a_verts[na - 1];
    for &cur in a_verts {
        let ex0 = prev.x.min(cur.x);
        let ex1 = prev.x.max(cur.x);
        let ey0 = prev.y.min(cur.y);
        let ey1 = prev.y.max(cur.y);
        if ex1 >= bb_exp.min_x && ex0 <= bb_exp.max_x && ey1 >= bb_exp.min_y && ey0 <= bb_exp.max_y
        {
            ea.push((prev, cur));
        }
        prev = cur;
    }

    eb.clear();
    let nb = b_verts.len();
    let mut prev_b = Pt::new(b_verts[nb - 1].x + shift_x, b_verts[nb - 1].y);
    for &raw_cur in b_verts {
        let cur = Pt::new(raw_cur.x + shift_x, raw_cur.y);
        let ex0 = prev_b.x.min(cur.x);
        let ex1 = prev_b.x.max(cur.x);
        let ey0 = prev_b.y.min(cur.y);
        let ey1 = prev_b.y.max(cur.y);
        if ex1 >= ba_exp.min_x && ex0 <= ba_exp.max_x && ey1 >= ba_exp.min_y && ey0 <= ba_exp.max_y
        {
            eb.push((prev_b, cur));
        }
        prev_b = cur;
    }

    let mut any_crossing = false;
    if !ea.is_empty() && !eb.is_empty() {
        'cross_loop: for &(a0, a1) in ea.iter() {
            for &(b0, b1) in eb.iter() {
                if segments_intersect(a0, a1, b0, b1) {
                    any_crossing = true;
                    break 'cross_loop;
                }
            }
        }
    }

    if !any_crossing {
        let a_in_b = shifted_poly_inside(a_verts[0], b_verts, shift_x);
        let b_in_a =
            !a_in_b && point_in_polygon(Pt::new(b_verts[0].x + shift_x, b_verts[0].y), a_verts);
        if !a_in_b && !b_in_a {
            let mut min_dist_sq = f64::INFINITY;
            let mut closest_a = a_verts[0];
            let mut closest_b = Pt::new(b_verts[0].x + shift_x, b_verts[0].y);

            if !eb.is_empty() {
                for &va in a_verts {
                    if va.x >= bb_exp.min_x
                        && va.x <= bb_exp.max_x
                        && va.y >= bb_exp.min_y
                        && va.y <= bb_exp.max_y
                    {
                        for &(b0, b1) in eb.iter() {
                            let (d_sq, q) = point_segment_dist_sq(va, b0, b1);
                            if d_sq < min_dist_sq {
                                min_dist_sq = d_sq;
                                closest_a = va;
                                closest_b = q;
                            }
                        }
                    }
                }
            }
            if !ea.is_empty() {
                for &raw_vb in b_verts {
                    let vb = Pt::new(raw_vb.x + shift_x, raw_vb.y);
                    if vb.x >= ba_exp.min_x
                        && vb.x <= ba_exp.max_x
                        && vb.y >= ba_exp.min_y
                        && vb.y <= ba_exp.max_y
                    {
                        for &(a0, a1) in ea.iter() {
                            let (d_sq, q) = point_segment_dist_sq(vb, a0, a1);
                            if d_sq < min_dist_sq {
                                min_dist_sq = d_sq;
                                closest_a = q;
                                closest_b = vb;
                            }
                        }
                    }
                }
            }

            if min_dist_sq >= g_safe * g_safe {
                return (0.0, Pt::default());
            }
            let pen = g_safe - min_dist_sq.sqrt();
            let dir = normalize_or_fallback(
                closest_a.x - closest_b.x,
                closest_a.y - closest_b.y,
                a_pole.x - (b_pole.x + shift_x),
                a_pole.y - b_pole.y,
            );
            return (pen, Pt::new(dir.x * pen, dir.y * pen));
        }

        // Full containment without edge crossings
        let (best_in_depth, best_in_dir) = if a_in_b {
            let mut all_sq = f64::INFINITY;
            let mut all_q = Pt::default();
            let mut pb0 = Pt::new(b_verts[nb - 1].x + shift_x, b_verts[nb - 1].y);
            for &raw_b1 in b_verts {
                let pb1 = Pt::new(raw_b1.x + shift_x, raw_b1.y);
                let (d_sq, q) = point_segment_dist_sq(a_center, pb0, pb1);
                if d_sq < all_sq {
                    all_sq = d_sq;
                    all_q = q;
                }
                pb0 = pb1;
            }
            (all_sq.sqrt(), Pt::new(all_q.x - a_center.x, all_q.y - a_center.y))
        } else {
            let mut all_sq = f64::INFINITY;
            let mut all_q = Pt::default();
            let mut pa0 = a_verts[na - 1];
            for &pa1 in a_verts {
                let (d_sq, q) = point_segment_dist_sq(bc, pa0, pa1);
                if d_sq < all_sq {
                    all_sq = d_sq;
                    all_q = q;
                }
                pa0 = pa1;
            }
            (all_sq.sqrt(), Pt::new(bc.x - all_q.x, bc.y - all_q.y))
        };

        let bp = Pt::new(b_pole.x + shift_x, b_pole.y);
        let pole_dx = a_pole.x - bp.x;
        let pole_dy = a_pole.y - bp.y;
        let pole_dist = (pole_dx * pole_dx + pole_dy * pole_dy).sqrt();
        let pole_pen = (a_pole_r + b_pole_r + g_safe - pole_dist).max(0.0);
        let (depth, dir_raw) = if pole_pen > best_in_depth {
            (pole_pen, Pt::new(pole_dx, pole_dy))
        } else {
            (best_in_depth.max(0.5 * g_safe), best_in_dir)
        };
        let pen = g_safe + depth;
        let dir = normalize_or_fallback(dir_raw.x, dir_raw.y, dx_c, dy_c);
        return (pen, Pt::new(dir.x * pen, dir.y * pen));
    }

    // Edges cross: check contained vertices of A and B with lower-bound skip on full edge scans
    let mut best_in_depth = 0.0_f64;
    let mut best_in_dir = Pt::default();

    for &va in a_verts {
        if va.x >= bb_exp.min_x
            && va.x <= bb_exp.max_x
            && va.y >= bb_exp.min_y
            && va.y <= bb_exp.max_y
            && shifted_poly_inside(va, b_verts, shift_x)
        {
            let mut v_min_sq = f64::INFINITY;
            let mut v_best_q = eb[0].0;
            for &(b0, b1) in eb.iter() {
                let (d_sq, q) = point_segment_dist_sq(va, b0, b1);
                if d_sq < v_min_sq {
                    v_min_sq = d_sq;
                    v_best_q = q;
                }
            }
            let mut all_sq = v_min_sq;
            let mut all_q = v_best_q;
            if eb.len() < nb {
                let d_skip_lb = (va.x - ba_exp.min_x)
                    .min(ba_exp.max_x - va.x)
                    .min(va.y - ba_exp.min_y)
                    .min(ba_exp.max_y - va.y)
                    .max(0.0);
                if all_sq > d_skip_lb * d_skip_lb {
                    all_sq = f64::INFINITY;
                    let mut pb0 = Pt::new(b_verts[nb - 1].x + shift_x, b_verts[nb - 1].y);
                    for &raw_b1 in b_verts {
                        let pb1 = Pt::new(raw_b1.x + shift_x, raw_b1.y);
                        let (d_sq, q) = point_segment_dist_sq(va, pb0, pb1);
                        if d_sq < all_sq {
                            all_sq = d_sq;
                            all_q = q;
                        }
                        pb0 = pb1;
                    }
                }
            }
            let d = all_sq.sqrt();
            if d >= best_in_depth {
                best_in_depth = d;
                best_in_dir = Pt::new(all_q.x - va.x, all_q.y - va.y);
            }
        }
    }

    for &raw_vb in b_verts {
        let vb = Pt::new(raw_vb.x + shift_x, raw_vb.y);
        if vb.x >= ba_exp.min_x
            && vb.x <= ba_exp.max_x
            && vb.y >= ba_exp.min_y
            && vb.y <= ba_exp.max_y
            && point_in_polygon(vb, a_verts)
        {
            let mut v_min_sq = f64::INFINITY;
            let mut v_best_q = ea[0].0;
            for &(a0, a1) in ea.iter() {
                let (d_sq, q) = point_segment_dist_sq(vb, a0, a1);
                if d_sq < v_min_sq {
                    v_min_sq = d_sq;
                    v_best_q = q;
                }
            }
            let mut all_sq = v_min_sq;
            let mut all_q = v_best_q;
            if ea.len() < na {
                let d_skip_lb = (vb.x - bb_exp.min_x)
                    .min(bb_exp.max_x - vb.x)
                    .min(vb.y - bb_exp.min_y)
                    .min(bb_exp.max_y - vb.y)
                    .max(0.0);
                if all_sq > d_skip_lb * d_skip_lb {
                    all_sq = f64::INFINITY;
                    let mut pa0 = a_verts[na - 1];
                    for &pa1 in a_verts {
                        let (d_sq, q) = point_segment_dist_sq(vb, pa0, pa1);
                        if d_sq < all_sq {
                            all_sq = d_sq;
                            all_q = q;
                        }
                        pa0 = pa1;
                    }
                }
            }
            let d = all_sq.sqrt();
            if d >= best_in_depth {
                best_in_depth = d;
                best_in_dir = Pt::new(vb.x - all_q.x, vb.y - all_q.y);
            }
        }
    }

    // Overlapping: combine inside-vertex depth + pole overlap + crossing floor
    let bp = Pt::new(b_pole.x + shift_x, b_pole.y);
    let pole_dx = a_pole.x - bp.x;
    let pole_dy = a_pole.y - bp.y;
    let pole_dist = (pole_dx * pole_dx + pole_dy * pole_dy).sqrt();
    let pole_pen = (a_pole_r + b_pole_r + g_safe - pole_dist).max(0.0);

    let (depth, dir_raw) = if pole_pen > best_in_depth {
        (pole_pen, Pt::new(pole_dx, pole_dy))
    } else if best_in_depth > 0.0 {
        (best_in_depth, best_in_dir)
    } else {
        (0.5 * g_safe, Pt::new(pole_dx, pole_dy))
    };

    let pen = g_safe + depth;
    let dir = normalize_or_fallback(dir_raw.x, dir_raw.y, dx_c, dy_c);
    (pen, Pt::new(dir.x * pen, dir.y * pen))
}

/// Fast Jordan-Curve boolean overlap check (`gap < g_safe`) with instant early returns.
#[allow(clippy::too_many_arguments)]
fn pair_collides_fast(
    a_circle: bool,
    a_center: Pt,
    a_enc_r: f64,
    a_verts: &[Pt],
    a_aabb: Aabb,
    b_circle: bool,
    b_center: Pt,
    b_enc_r: f64,
    b_verts: &[Pt],
    b_aabb: Aabb,
    shift_x: f64,
    g_safe: f64,
    ea: &mut Vec<(Pt, Pt)>,
    eb: &mut Vec<(Pt, Pt)>,
) -> bool {
    let bc = Pt::new(b_center.x + shift_x, b_center.y);
    let r_sum = a_enc_r + b_enc_r + g_safe;
    let dx_c = a_center.x - bc.x;
    let dy_c = a_center.y - bc.y;
    if dx_c * dx_c + dy_c * dy_c >= r_sum * r_sum {
        return false;
    }

    let bb = Aabb {
        min_x: b_aabb.min_x + shift_x,
        min_y: b_aabb.min_y,
        max_x: b_aabb.max_x + shift_x,
        max_y: b_aabb.max_y,
    };
    let ba_exp = a_aabb.expand(g_safe);
    if !ba_exp.overlaps(bb) {
        return false;
    }

    if a_circle && b_circle {
        return true; // already checked dx_c^2 + dy_c^2 < r_sum^2 above!
    }

    if a_circle || b_circle {
        let (c, r, poly) = if a_circle {
            (Pt::new(a_center.x - shift_x, a_center.y), a_enc_r, b_verts)
        } else {
            (bc, b_enc_r, a_verts)
        };
        let req_sq = (r + g_safe) * (r + g_safe);
        let n = poly.len();
        let mut prev = poly[n - 1];
        for &cur in poly {
            if point_segment_dist_sq(c, prev, cur).0 < req_sq {
                return true;
            }
            prev = cur;
        }
        return point_in_polygon(c, poly);
    }

    let bb_exp = bb.expand(g_safe);
    ea.clear();
    let na = a_verts.len();
    let mut prev = a_verts[na - 1];
    for &cur in a_verts {
        let ex0 = prev.x.min(cur.x);
        let ex1 = prev.x.max(cur.x);
        let ey0 = prev.y.min(cur.y);
        let ey1 = prev.y.max(cur.y);
        if ex1 >= bb_exp.min_x && ex0 <= bb_exp.max_x && ey1 >= bb_exp.min_y && ey0 <= bb_exp.max_y
        {
            ea.push((prev, cur));
        }
        prev = cur;
    }

    eb.clear();
    let nb = b_verts.len();
    let mut prev_b = Pt::new(b_verts[nb - 1].x + shift_x, b_verts[nb - 1].y);
    for &raw_cur in b_verts {
        let cur = Pt::new(raw_cur.x + shift_x, raw_cur.y);
        let ex0 = prev_b.x.min(cur.x);
        let ex1 = prev_b.x.max(cur.x);
        let ey0 = prev_b.y.min(cur.y);
        let ey1 = prev_b.y.max(cur.y);
        if ex1 >= ba_exp.min_x && ex0 <= ba_exp.max_x && ey1 >= ba_exp.min_y && ey0 <= ba_exp.max_y
        {
            eb.push((prev_b, cur));
        }
        prev_b = cur;
    }

    for &(a0, a1) in ea.iter() {
        for &(b0, b1) in eb.iter() {
            if segments_intersect(a0, a1, b0, b1) {
                return true;
            }
        }
    }

    let g_sq = g_safe * g_safe;
    if !eb.is_empty() {
        for &va in a_verts {
            if va.x >= bb_exp.min_x
                && va.x <= bb_exp.max_x
                && va.y >= bb_exp.min_y
                && va.y <= bb_exp.max_y
            {
                for &(b0, b1) in eb.iter() {
                    if point_segment_dist_sq(va, b0, b1).0 < g_sq {
                        return true;
                    }
                }
            }
        }
    }
    if !ea.is_empty() {
        for &raw_vb in b_verts {
            let vb = Pt::new(raw_vb.x + shift_x, raw_vb.y);
            if vb.x >= ba_exp.min_x
                && vb.x <= ba_exp.max_x
                && vb.y >= ba_exp.min_y
                && vb.y <= ba_exp.max_y
            {
                for &(a0, a1) in ea.iter() {
                    if point_segment_dist_sq(vb, a0, a1).0 < g_sq {
                        return true;
                    }
                }
            }
        }
    }

    // By Jordan Curve Theorem, since no edges cross and no vertices are within g_safe of any edge,
    // one polygon is wholly contained inside the other iff a single vertex of it is inside the other.
    shifted_poly_inside(a_verts[0], b_verts, shift_x)
        || point_in_polygon(Pt::new(b_verts[0].x + shift_x, b_verts[0].y), a_verts)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::parse_instance;

    #[test]
    fn test_exact_clearance_matches_threshold() {
        let inst = parse_instance(
            r#"{"L":1000,"W":1000,"pieces":[
                {"id":"S","quantity":2,"vertices":[[0,0],[100,0],[100,100],[0,100]]},
                {"id":"C","quantity":1,"radius":50}
            ]}"#,
        )
        .unwrap();
        let mut eng = CollisionEngine::new(&inst, 4, 1000.0, None);
        eng.add_piece(Placement { set_id: 1, type_idx: 0, angle: 0.0, cx: 100.0, cy: 100.0 });
        let mut sc = QueryScratch::new(8);

        // Touching at 1.005 mm gap -> infeasible at G_SAFE=1.01
        assert!(!eng.is_feasible_pose(None, 0, 0.0, 201.005, 100.0, &mut sc, G_SAFE));
        // 1.02 mm gap -> feasible
        assert!(eng.is_feasible_pose(None, 0, 0.0, 201.02, 100.0, &mut sc, G_SAFE));
        // Circle at 1.005 mm gap -> infeasible, at 1.02 -> feasible
        assert!(!eng.is_feasible_pose(None, 1, 0.0, 201.005, 100.0, &mut sc, G_SAFE));
        assert!(eng.is_feasible_pose(None, 1, 0.0, 201.02, 100.0, &mut sc, G_SAFE));
    }

    #[test]
    fn test_mtv_direction_and_full_containment() {
        let inst = parse_instance(
            r#"{"L":1000,"W":1000,"pieces":[
                {"id":"B","quantity":1,"vertices":[[0,0],[100,0],[100,100],[0,100]]},
                {"id":"S","quantity":1,"vertices":[[0,0],[10,0],[10,10],[0,10]]}
            ]}"#,
        )
        .unwrap();
        let mut eng = CollisionEngine::new(&inst, 4, 1000.0, None);
        eng.add_piece(Placement { set_id: 1, type_idx: 0, angle: 0.0, cx: 200.0, cy: 200.0 });
        let mut sc = QueryScratch::new(8);

        // Small square centered slightly off-center inside big square
        let (_, u1, mtv) = eng.eval_pose_pen(None, 1, 0.0, 210.0, 200.0, None, &mut sc);
        assert!(u1 > 40.0);
        assert!(mtv.x > 0.0);
        // Stepping along MTV strictly reduces penalty
        let (_, u2, _) = eng.eval_pose_pen(None, 1, 0.0, 210.0 + mtv.x, 200.0 + mtv.y, None, &mut sc);
        assert!(u2 < u1);
    }

    #[test]
    fn test_periodic_x_wraps_seam() {
        let inst = parse_instance(
            r#"{"L":1000,"W":1000,"pieces":[{"id":"S","quantity":1,"vertices":[[0,0],[100,0],[100,100],[0,100]]}]}"#,
        )
        .unwrap();
        let mut eng = CollisionEngine::new(&inst, 4, 150.0, Some(150.0));
        eng.add_piece(Placement { set_id: 1, type_idx: 0, angle: 0.0, cx: 50.0, cy: 100.0 });
        let mut sc = QueryScratch::new(8);

        // Copy at +150 is [150, 250]. Piece centered at 120 spans [70, 170] -> overlaps!
        assert!(!eng.is_feasible_pose(None, 0, 0.0, 120.0, 100.0, &mut sc, G_SAFE));
        // Even piece idx 0 against its own periodic copy: P=95 -> [0,100] overlaps [95,195]
        let mut eng = CollisionEngine::new(&inst, 4, 95.0, Some(95.0));
        eng.add_piece(Placement { set_id: 1, type_idx: 0, angle: 0.0, cx: 50.0, cy: 100.0 });
        let (_, u, _) = eng.eval_pose_pen(Some(0), 0, 0.0, 50.0, 100.0, None, &mut sc);
        assert!(u > 0.0);
    }

    #[test]
    fn test_proxy_fast_containment() {
        let mut verts = Vec::new();
        for k in 0..48 {
            let a = std::f64::consts::TAU * (k as f64) / 48.0;
            verts.push(format!("[{:.3},{:.3}]", 100.0 * a.cos(), 100.0 * a.sin()));
        }
        let json = format!(
            r#"{{"L":1000,"W":1000,"pieces":[{{"id":"D","quantity":1,"vertices":[{}]}},{{"id":"S","quantity":1,"vertices":[[0,0],[10,0],[10,10],[0,10]]}}]}}"#,
            verts.join(",")
        );
        let inst = parse_instance(&json).unwrap();
        let mut eng = CollisionEngine::new_proxy(&inst, 4, 1000.0, None);
        let i0 = eng.add_piece(Placement {
            set_id: 1,
            type_idx: 0,
            angle: 0.0,
            cx: 300.0,
            cy: 300.0,
        });
        assert!(eng.use_proxy && eng.pieces[i0].verts.len() < 48);

        let mut sc = QueryScratch::new(8);
        assert!(!eng.is_feasible_pose(None, 1, 0.0, 300.0, 300.0, &mut sc, G_SAFE));

    }

    #[test]
    fn test_eval_pose_pen_bounded_matches_exact_and_prunes() {
        let inst = parse_instance(
            r#"{"L":1000,"W":1000,"pieces":[{"id":"S","quantity":2,"vertices":[[0,0],[100,0],[100,100],[0,100]]}]}"#,
        )
        .unwrap();
        let mut eng = CollisionEngine::new(&inst, 4, 1000.0, None);
        eng.add_piece(Placement { set_id: 1, type_idx: 0, angle: 0.0, cx: 200.0, cy: 200.0 });
        eng.add_piece(Placement { set_id: 1, type_idx: 0, angle: 0.0, cx: 350.0, cy: 200.0 });
        let mut sc = QueryScratch::new(8);

        let full = eng.eval_pose_pen(None, 0, 0.0, 275.0, 200.0, None, &mut sc);
        assert!(full.0 > 10.0);
        let unb = eng
            .eval_pose_pen_bounded(None, 0, 0.0, 275.0, 200.0, None, f64::INFINITY, &mut sc)
            .unwrap();
        assert!((unb.0 - full.0).abs() < 1e-12 && (unb.1 - full.1).abs() < 1e-12);
        assert!(eng
            .eval_pose_pen_bounded(None, 0, 0.0, 275.0, 200.0, None, full.0 - 0.5, &mut sc)
            .is_none());
        assert!(eng
            .eval_pose_pen_bounded(None, 0, 0.0, 275.0, 200.0, None, full.0, &mut sc)
            .is_some());
    }

    #[test]
    fn test_exact_proxy_prefilter_matches_unfiltered() {
        use rand::{Rng, SeedableRng};
        let mut verts = Vec::new();
        for k in 0..64 {
            let a = std::f64::consts::TAU * (k as f64) / 64.0;
            let r = 80.0 + 25.0 * (3.0 * a).sin() + 12.0 * (7.0 * a).cos();
            verts.push(format!("[{:.3},{:.3}]", r * a.cos(), r * a.sin()));
        }
        let json = format!(
            r#"{{"L":1000,"W":1000,"pieces":[{{"id":"B","quantity":2,"vertices":[{}]}}]}}"#,
            verts.join(",")
        );
        let inst = parse_instance(&json).unwrap();
        assert!(inst.pieces[0].proxy_err > 0.0);

        // Build identical clone without proxy to serve as unfiltered reference
        let mut raw_inst = inst.clone();
        raw_inst.pieces[0].proxy_local.clear();
        raw_inst.pieces[0].proxy_err = 0.0;

        let base = Placement { set_id: 1, type_idx: 0, angle: 0.4, cx: 400.0, cy: 400.0 };
        let mut eng_pf = CollisionEngine::new(&inst, 4, 1000.0, None);
        let mut eng_raw = CollisionEngine::new(&raw_inst, 4, 1000.0, None);
        eng_pf.add_piece(base);
        eng_raw.add_piece(base);

        let mut sc_pf = QueryScratch::new(4);
        let mut sc_raw = QueryScratch::new(4);
        let mut rng = rand_chacha::ChaCha8Rng::seed_from_u64(123);

        for _ in 0..200 {
            let cx = rng.gen_range(220.0..580.0);
            let cy = rng.gen_range(220.0..580.0);
            let ang = rng.gen_range(0.0..std::f64::consts::TAU);
            let f_pf = eng_pf.is_feasible_pose(None, 0, ang, cx, cy, &mut sc_pf, G_SAFE);
            let f_raw = eng_raw.is_feasible_pose(None, 0, ang, cx, cy, &mut sc_raw, G_SAFE);
            assert_eq!(f_pf, f_raw, "feasibility mismatch at ({cx}, {cy}, {ang})");

            let p_pf = eng_pf.eval_pose_pen(None, 0, ang, cx, cy, None, &mut sc_pf);
            let p_raw = eng_raw.eval_pose_pen(None, 0, ang, cx, cy, None, &mut sc_raw);
            assert!((p_pf.0 - p_raw.0).abs() < 1e-9 && (p_pf.1 - p_raw.1).abs() < 1e-9);
        }
    }

    #[test]
    fn test_conservative_proxy_mode_implies_exact_feasibility() {
        use rand::{Rng, SeedableRng};
        let mut verts = Vec::new();
        for k in 0..200 {
            let a = std::f64::consts::TAU * (k as f64) / 200.0;
            let r = 80.0 + 22.0 * (3.0 * a).sin() + 10.0 * (9.0 * a).cos();
            verts.push(format!("[{:.3},{:.3}]", r * a.cos(), r * a.sin()));
        }
        let json = format!(
            r#"{{"L":1000,"W":1000,"pieces":[{{"id":"P200","quantity":2,"vertices":[{}]}}]}}"#,
            verts.join(",")
        );
        let inst = parse_instance(&json).unwrap();
        let pt = &inst.pieces[0];
        assert!(pt.proxy_err > 0.0 && pt.proxy_local.len() <= 32);

        let base = Placement {
            set_id: 1,
            type_idx: 0,
            angle: 0.35,
            cx: 400.0,
            cy: 400.0,
        };
        let mut eng_proxy = CollisionEngine::new_proxy(&inst, 4, 1000.0, None);
        let mut eng_exact = CollisionEngine::new(&inst, 4, 1000.0, None);
        eng_proxy.add_piece(base);
        eng_exact.add_piece(base);

        let mut sc_p = QueryScratch::new(4);
        let mut sc_e = QueryScratch::new(4);
        let mut rng = rand_chacha::ChaCha8Rng::seed_from_u64(777);
        let mut feasible_cnt = 0usize;

        for _ in 0..240 {
            let cx = rng.gen_range(90.0..910.0);
            let cy = rng.gen_range(90.0..910.0);
            let ang = rng.gen_range(0.0..std::f64::consts::TAU);
            if eng_proxy.is_feasible_pose(None, 0, ang, cx, cy, &mut sc_p, G_SAFE) {
                feasible_cnt += 1;
                assert!(
                    eng_exact.is_feasible_pose(None, 0, ang, cx, cy, &mut sc_e, G_SAFE),
                    "proxy feasible must imply exact feasible at ({cx}, {cy}, {ang})"
                );
                let pl = vec![
                    base,
                    Placement {
                        set_id: 1,
                        type_idx: 0,
                        angle: ang,
                        cx,
                        cy,
                    },
                ];
                let rep = crate::verify::verify_placements(&inst, &pl, G_SAFE, 0.0);
                assert!(
                    rep.valid && rep.bad_sets.is_empty() && rep.n == 1,
                    "proxy feasible failed strict verify: {:?}",
                    rep.errors
                );
            }
        }
        assert!(
            feasible_cnt >= 30,
            "expected >= 30 proxy-feasible probes, got {feasible_cnt}"
        );
    }
}
