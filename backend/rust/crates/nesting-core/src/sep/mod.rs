//! High-throughput Sparrow-style Continuous Overlap Separator & Greedy Climb.

pub mod geo;
pub mod layout;

use std::time::{Duration, Instant};

use geo::P;
use layout::{raw_bb, Layout, Pose, Shape};
use rand::{Rng, SeedableRng};
use rand_chacha::ChaCha8Rng;

use crate::collision::G_SAFE;
use crate::model::{Instance, Placement, Sheet};
use crate::verify::{compute_used_x, VerifiedLayout};

/// Half of `G_SAFE` (1.01 mm) plus tiny margin covering `%.9f` formatting tolerance.
pub const HALF_GAP: f64 = 0.5050005;
const INSERT_SAMPLES: usize = 300;

pub fn build_shapes_with_extra_angles(inst: &Instance, extra_angles: &[Vec<f64>]) -> Vec<Shape> {
    let n_types = inst.pieces.len();
    inst.pieces
        .iter()
        .enumerate()
        .map(|(ti, pt)| {
            let extras = extra_angles.get(ti).map(|v| v.as_slice()).unwrap_or(&[]);
            Shape::from_piece_type_with_extra_angles(pt, HALF_GAP, extras, n_types)
        })
        .collect()
}

fn placements_to_items(placements: &[Placement]) -> Vec<(usize, usize, Pose)> {
    placements
        .iter()
        .map(|p| (p.type_idx, p.set_id, Pose { ang: p.angle, c: P::new(p.cx, p.cy) }))
        .collect()
}

fn items_to_placements(shapes: &[Shape], sheet: &Sheet, items: &[(usize, usize, Pose)]) -> Vec<Placement> {
    let mut out = Vec::with_capacity(items.len());
    for &(t, set_id, mut pose) in items {
        let rb = raw_bb(&shapes[t], pose);
        if rb.x0 < 0.0 {
            pose.c.x -= rb.x0;
        }
        if rb.y0 < 0.0 {
            pose.c.y -= rb.y0;
        }
        if rb.x1 > sheet.l {
            pose.c.x -= rb.x1 - sheet.l;
        }
        if rb.y1 > sheet.w {
            pose.c.y -= rb.y1 - sheet.w;
        }
        out.push(Placement {
            set_id,
            type_idx: t,
            angle: pose.ang,
            cx: pose.c.x,
            cy: pose.c.y,
        });
    }
    out
}

/// Separate overlapping placements inside fixed sheet `[0, inst.sheet.l] x [0, inst.sheet.w]`,
/// relocating any out-of-bounds pieces via `place_best` first so pieces are not crushed against `L`.
#[allow(clippy::too_many_arguments)]
pub fn separate_placements_with_shapes(
    inst: &Instance,
    shapes: &[Shape],
    initial: &[Placement],
    target_n: usize,
    deadline: Instant,
    n_iter: usize,
    strike_limit: usize,
    seed: u64,
) -> Option<VerifiedLayout> {
    if initial.is_empty() || Instant::now() >= deadline {
        return None;
    }
    let items = placements_to_items(initial);
    let mut lay = Layout::new(shapes, &inst.sheet, items, HALF_GAP);
    let mut rng = ChaCha8Rng::seed_from_u64(seed);

    let oob: Vec<usize> = (0..lay.items.len())
        .filter(|&i| {
            let rb = lay.items[i].rbb;
            rb.x0 < -1e-4
                || rb.x1 > inst.sheet.l + 1e-4
                || rb.y0 < -1e-4
                || rb.y1 > inst.sheet.w + 1e-4
        })
        .collect();
    for i in oob {
        if Instant::now() >= deadline {
            break;
        }
        lay.place_best(i, INSERT_SAMPLES, deadline, &mut rng);
    }

    if !lay.separate(deadline, n_iter, strike_limit, &mut rng) {
        return None;
    }
    let pl = items_to_placements(shapes, &inst.sheet, &lay.poses());
    let vl = VerifiedLayout::clean_strict(inst, &pl, G_SAFE);
    if vl.n() > 0 && vl.n() >= target_n {
        Some(vl)
    } else {
        None
    }
}

/// True Sparrow continuous wall-only strip compressor with adaptive step control,
/// GLS weight reset, and elastic exploration shakes.
/// Returns `(verified_win, l_start, best_achieved_l, successful_shrink_steps)`.
pub fn sparrow_compress_trace(
    inst: &Instance,
    shapes: &[Shape],
    initial: &[Placement],
    target_n: usize,
    deadline: Instant,
    seed: u64,
) -> (Option<VerifiedLayout>, f64, f64, usize) {
    if initial.is_empty() || Instant::now() >= deadline {
        return (None, 0.0, 0.0, 0);
    }
    let l_start = compute_used_x(inst, initial);
    let target_l = inst.sheet.l;
    if l_start <= target_l + 1e-6 {
        let vl = VerifiedLayout::clean_strict(inst, initial, G_SAFE);
        if vl.n() >= target_n {
            return (Some(vl), l_start, l_start, 0);
        }
    }

    let items = placements_to_items(initial);
    let mut rng = ChaCha8Rng::seed_from_u64(seed);
    let wide_sheet = Sheet {
        l: l_start.max(target_l + 1.0),
        w: inst.sheet.w,
        obstacles: inst.sheet.obstacles.clone(),
    };
    let mut lay = Layout::new(shapes, &wide_sheet, items, HALF_GAP);

    if lay.total_loss() > 0.0 {
        let rem = deadline.saturating_duration_since(Instant::now());
        if rem < Duration::from_millis(60) {
            return (None, l_start, l_start, 0);
        }
        let init_dl = deadline.min(Instant::now() + rem.mul_f64(0.15).min(Duration::from_secs(2)));
        if !lay.separate(init_dl, 80, 4, &mut rng) {
            lay.set_sheet_x1(wide_sheet.l + 5.0);
            lay.reset_weights();
            let init_dl_gentle = deadline.min(Instant::now() + Duration::from_millis(700));
            if !lay.separate(init_dl_gentle, 80, 4, &mut rng) {
                lay.set_sheet_x1(wide_sheet.l * 1.018);
                lay.reset_weights();
                let rem2 = deadline.saturating_duration_since(Instant::now());
                let init_dl2 = deadline
                    .min(Instant::now() + rem2.mul_f64(0.15).min(Duration::from_millis(1200)));
                if !lay.separate(init_dl2, 80, 4, &mut rng) {
                    return (None, l_start, l_start, 0);
                }
            }
        }
    }

    lay.compact_left_feasible(deadline);
    let mut cur_l = lay.used_x().min(lay.sheet.x1);
    let mut cur_poses = lay.snapshot();

    // 5 NPCs seam-unblocking: when overhang is 1%-6%, bridge cluster seams so boundary
    // pieces can shift across clusters and consolidate trapped gaps toward the sheet tail.
    if cur_l > target_l * 1.005 && cur_l <= target_l * 1.065 {
        let rem = deadline.saturating_duration_since(Instant::now());
        if rem >= Duration::from_millis(250) {
            if let Some(seam_x) = lay.find_seam_x(&mut rng) {
                let saved_l = cur_l;
                let saved_poses = cur_poses.clone();
                let seam_dl = deadline.min(
                    Instant::now()
                        + rem
                            .mul_f64(0.10)
                            .clamp(Duration::from_millis(80), Duration::from_millis(350)),
                );
                let band_w = (0.14 * cur_l).clamp(240.0, 900.0);
                let k_ruin = (initial.len() / 6).clamp(8, 18);
                lay.ruin_and_recreate_band_at(seam_x, None, band_w, k_ruin, seam_dl, &mut rng);
                if lay.separate(seam_dl, 24, 5, &mut rng) {
                    lay.compact_left_feasible(seam_dl);
                    let ux = lay.used_x().min(lay.sheet.x1);
                    if ux < saved_l - 0.5 {
                        cur_l = ux;
                        cur_poses = lay.snapshot();
                    } else {
                        lay.restore(&saved_poses);
                        cur_l = saved_l;
                    }
                } else {
                    lay.restore(&saved_poses);
                    cur_l = saved_l;
                }
            }
        }
    }

    let mut best_l = cur_l;
    let mut best_poses = cur_poses.clone();
    let mut step_frac = 0.0040_f64;
    let mut consec_wins = 0usize;
    let mut consec_fails = 0usize;
    let mut shakes_since_best = 0usize;
    let mut steps_ok = 0usize;
    let mut last_improve = Instant::now();

    if cur_l <= target_l + 1e-3 {
        let pl = items_to_placements(shapes, &inst.sheet, &lay.poses());
        let vl = VerifiedLayout::clean_strict(inst, &pl, G_SAFE);
        if vl.n() >= target_n {
            return (Some(vl), l_start, cur_l, steps_ok);
        }
    }

    while cur_l > target_l + 1e-3 && Instant::now() < deadline {
        let rem_x = (cur_l - target_l).max(0.0);
        let min_step = (0.0012 * target_l).max(2.0).min(rem_x);
        let step_d = (cur_l * step_frac)
            .min(0.010 * target_l)
            .max(min_step)
            .min(rem_x);
        let next_l = (cur_l - step_d).max(target_l);

        lay.sheet.x1 = cur_l;
        lay.restore(&cur_poses);
        if consec_fails == 0 {
            lay.decay_weights(0.35);
        } else {
            lay.decay_weights(0.55);
        }
        if consec_fails > 0 && consec_fails % 2 == 1 && step_d <= 0.0045 * target_l {
            lay.set_sheet_x1_and_scale(next_l);
        } else {
            lay.set_sheet_x1(next_l);
        }

        let (step_ms, n_iter, strike_lim) = if consec_fails == 0 && rem_x > 100.0 {
            (1300, 26, 4)
        } else if rem_x <= 100.0 || step_frac <= 0.0022 {
            (2400, 32, 6)
        } else {
            (1800, 28, 5)
        };
        let step_dl = deadline.min(Instant::now() + Duration::from_millis(step_ms));

        if lay.separate(step_dl, n_iter, strike_lim, &mut rng) {
            lay.compact_left_feasible(deadline);
            cur_l = lay.used_x().min(next_l);
            cur_poses = lay.snapshot();
            steps_ok += 1;
            consec_wins += 1;
            consec_fails = 0;
            if cur_l < best_l - 0.1 {
                best_l = cur_l;
                best_poses = cur_poses.clone();
                last_improve = Instant::now();
                shakes_since_best = 0;
            }
            if consec_wins >= 2 {
                step_frac = (step_frac * 1.20).min(0.010);
            }

            if cur_l <= target_l + 1e-3 {
                let pl = items_to_placements(shapes, &inst.sheet, &lay.poses());
                let vl = VerifiedLayout::clean_strict(inst, &pl, G_SAFE);
                if vl.n() >= target_n {
                    return (Some(vl), l_start, best_l.min(cur_l), steps_ok);
                }
                break;
            }
        } else {
            consec_wins = 0;
            consec_fails += 1;
            if step_frac > 0.0018 {
                step_frac = (step_frac * 0.55).max(0.0012);
            } else {
                shakes_since_best += 1;
                let (base_l, base_poses): (f64, &[Pose]) = if shakes_since_best % 3 == 0 {
                    (best_l, &best_poses)
                } else {
                    (cur_l, &cur_poses)
                };
                let expand_pct = if shakes_since_best % 2 == 1 { 0.008 } else { 0.015 };
                let shake_l = (base_l * (1.0 + expand_pct))
                    .min(l_start * 1.035)
                    .max(base_l + 25.0);
                let cong = lay.congestion_center(&mut rng);
                lay.sheet.x1 = base_l;
                lay.restore(base_poses);
                lay.set_sheet_x1(shake_l);
                lay.decay_weights(0.35);
                // Adaptive ruin size: the first shakes stay local, repeated failures widen the
                // ruined window up to about 40% of the sheet length.
                let ruin_level = (shakes_since_best.saturating_sub(1) / 3).min(3);
                let shake_ms = [2000u64, 3000, 4500, 6000][ruin_level];
                let shake_dl = deadline.min(Instant::now() + Duration::from_millis(shake_ms));
                let (band_x, band_y, seam_mode) = if base_l > target_l * 1.001
                    && base_l <= target_l * 1.085
                    && shakes_since_best % 2 == 1
                {
                    if let Some(seam_x) = lay.find_seam_x(&mut rng) {
                        (seam_x, None, true)
                    } else if let Some((cx, cy)) = cong {
                        let bx = (cx + rng.gen_range(-0.05..=0.05) * base_l)
                            .clamp(0.05 * base_l, 0.98 * base_l);
                        let by = (cy + rng.gen_range(-0.08..=0.08) * inst.sheet.w)
                            .clamp(0.0, inst.sheet.w);
                        (bx, Some(by), false)
                    } else {
                        (rng.gen_range(0.55..0.96) * base_l, None, false)
                    }
                } else if shakes_since_best % 4 != 0 {
                    if let Some((cx, cy)) = cong {
                        let bx = (cx + rng.gen_range(-0.05..=0.05) * base_l)
                            .clamp(0.05 * base_l, 0.98 * base_l);
                        let by = (cy + rng.gen_range(-0.08..=0.08) * inst.sheet.w)
                            .clamp(0.0, inst.sheet.w);
                        (bx, Some(by), false)
                    } else {
                        (rng.gen_range(0.55..0.96) * base_l, None, false)
                    }
                } else if shakes_since_best % 3 != 0 {
                    (rng.gen_range(0.55..0.96) * base_l, None, false)
                } else {
                    (rng.gen_range(0.18..0.60) * base_l, None, false)
                };
                let (band_w, k_ruin) = match ruin_level {
                    0 if shakes_since_best % 2 == 0 => (520.0, rng.gen_range(12..=16)),
                    0 => (700.0, rng.gen_range(8..=12)),
                    1 => (0.20 * base_l, rng.gen_range(24..=36)),
                    2 => (0.30 * base_l, rng.gen_range(44..=64)),
                    _ => (0.40 * base_l, rng.gen_range(70..=100)),
                };
                lay.ruin_and_recreate_band_at(band_x, band_y, band_w, k_ruin, shake_dl, &mut rng);
                if !seam_mode {
                    lay.swap_disrupt_forced(&mut rng, true);
                }
                if lay.separate(shake_dl, 32, 5, &mut rng) {
                    lay.compact_left_feasible(shake_dl);
                    let ux = lay.used_x().min(shake_l);
                    if ux <= best_l * 1.022 {
                        cur_l = ux;
                        cur_poses = lay.snapshot();
                        if ux < best_l - 0.1 {
                            best_l = ux;
                            best_poses = cur_poses.clone();
                            last_improve = Instant::now();
                            shakes_since_best = 0;
                            if ux <= target_l + 1e-3 {
                                let pl = items_to_placements(shapes, &inst.sheet, &lay.poses());
                                let vl = VerifiedLayout::clean_strict(inst, &pl, G_SAFE);
                                if vl.n() >= target_n {
                                    return (Some(vl), l_start, best_l, steps_ok);
                                }
                                break;
                            }
                        }
                    }
                }
                step_frac = 0.0038;
                consec_fails = 0;
            }
        }

        let stall_s = if best_l > target_l * 1.06 {
            9
        } else if best_l > target_l * 1.045 {
            18
        } else {
            26
        };
        if last_improve.elapsed() >= Duration::from_secs(stall_s) {
            break;
        }
    }

    (None, l_start, best_l, steps_ok)
}

/// True Sparrow continuous wall-only strip compressor to `[0, inst.sheet.l] x [0, inst.sheet.w]`.
pub fn sparrow_compress_to_sheet(
    inst: &Instance,
    shapes: &[Shape],
    initial: &[Placement],
    target_n: usize,
    deadline: Instant,
    seed: u64,
) -> Option<VerifiedLayout> {
    sparrow_compress_trace(inst, shapes, initial, target_n, deadline, seed).0
}

/// Separate overlapping/overhanging layouts by relocating out-of-bounds pieces plus the largest
/// pieces in the right-hand tail band, giving large tail pieces room to re-pack inside `[L - band_w, L]`.
pub fn tail_separate_placements_with_shapes(
    inst: &Instance,
    shapes: &[Shape],
    initial: &[Placement],
    target_n: usize,
    deadline: Instant,
    seed: u64,
) -> Option<VerifiedLayout> {
    if initial.is_empty() || Instant::now() >= deadline {
        return None;
    }
    let items = placements_to_items(initial);
    let mut lay = Layout::new(shapes, &inst.sheet, items, HALF_GAP);
    let mut rng = ChaCha8Rng::seed_from_u64(seed);

    let max_x1 = lay
        .items
        .iter()
        .map(|it| it.rbb.x1)
        .fold(inst.sheet.l, f64::max);
    let overhang = (max_x1 - inst.sheet.l).max(0.0);
    let band_w = (overhang * 2.2 + 380.0).clamp(420.0, 950.0);
    let band_x = (inst.sheet.l - band_w).max(0.0);

    let mut oob: Vec<usize> = Vec::new();
    let mut tail: Vec<usize> = Vec::new();
    for i in 0..lay.items.len() {
        let rb = lay.items[i].rbb;
        if rb.x0 < -1e-4
            || rb.x1 > inst.sheet.l + 1e-4
            || rb.y0 < -1e-4
            || rb.y1 > inst.sheet.w + 1e-4
        {
            oob.push(i);
        } else if rb.x1 > band_x {
            tail.push(i);
        }
    }
    oob.sort_by(|&a, &b| {
        inst.pieces[lay.items[b].t]
            .area
            .total_cmp(&inst.pieces[lay.items[a].t].area)
            .then_with(|| a.cmp(&b))
    });
    tail.sort_by(|&a, &b| {
        inst.pieces[lay.items[b].t]
            .area
            .total_cmp(&inst.pieces[lay.items[a].t].area)
            .then_with(|| a.cmp(&b))
    });
    tail.truncate(20usize.saturating_sub(oob.len().min(6)));

    for i in oob.into_iter().chain(tail) {
        if Instant::now() >= deadline {
            break;
        }
        lay.place_best_biased(i, INSERT_SAMPLES, band_x, deadline, &mut rng);
    }

    if !lay.separate(deadline, 110, 4, &mut rng) {
        return None;
    }
    let pl = items_to_placements(shapes, &inst.sheet, &lay.poses());
    let vl = VerifiedLayout::clean_strict(inst, &pl, G_SAFE);
    if vl.n() > 0 && vl.n() >= target_n {
        Some(vl)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::parse_instance;
    use crate::verify::verify_placements;
    use geo::{point_in_poly_or_edge, simplify_outward};

    fn build_shapes(inst: &Instance) -> Vec<Shape> {
        build_shapes_with_extra_angles(inst, &[])
    }

    #[test]
    fn test_sep_thin_strip_and_sharp_dart_no_panic() {
        let inst = parse_instance(
            r#"{"L":400,"W":200,"pieces":[
                {"id":"THIN","quantity":1,"vertices":[[0,0],[90,0],[90,0.4],[0,0.4]]},
                {"id":"DART","quantity":1,"vertices":[[0,0],[100,0],[100,60],[60,1.0],[100,2.5],[0,60]]}
            ]}"#,
        )
        .unwrap();
        let shapes = build_shapes(&inst);
        assert!(!shapes[0].poles.is_empty() && !shapes[1].poles.is_empty());

        let init = vec![
            Placement { set_id: 1, type_idx: 0, angle: 0.0, cx: 60.0, cy: 50.0 },
            Placement { set_id: 1, type_idx: 1, angle: 0.0, cx: 60.0, cy: 50.0 },
        ];
        let mut lay = Layout::new(&shapes, &inst.sheet, placements_to_items(&init), HALF_GAP);
        let mut rng = ChaCha8Rng::seed_from_u64(0);
        assert!(lay.separate(Instant::now() + Duration::from_secs(2), 50, 3, &mut rng));
        let pl = items_to_placements(&shapes, &inst.sheet, &lay.poses());
        let rep = verify_placements(&inst, &pl, G_SAFE, 0.0);
        assert!(rep.valid && rep.bad_sets.is_empty() && rep.n == 1);
    }

    #[test]
    fn test_simplify_outward_encloses_original_polygon() {
        let mut poly = Vec::with_capacity(200);
        for k in 0..200 {
            let a = std::f64::consts::TAU * (k as f64) / 200.0;
            let r = 80.0 + 22.0 * (3.0 * a).sin() + 10.0 * (9.0 * a).cos();
            poly.push(P::new(r * a.cos(), r * a.sin()));
        }
        let out = simplify_outward(&poly, 0.0015);
        assert!(out.len() < poly.len());
        let orig_area = geo::signed_area(&poly).abs();
        let out_area = geo::signed_area(&out).abs();
        assert!(out_area >= orig_area - 1e-6);
        assert!(out_area <= orig_area * 1.0016);
        for (idx, &v) in poly.iter().enumerate() {
            assert!(
                point_in_poly_or_edge(v, &out, 1e-6),
                "vertex {idx} leaked outside outward proxy"
            );
            let next = poly[(idx + 1) % poly.len()];
            let mid = P::new(0.5 * (v.x + next.x), 0.5 * (v.y + next.y));
            assert!(
                point_in_poly_or_edge(mid, &out, 1e-6),
                "midpoint {idx} leaked outside outward proxy"
            );
        }
    }

    #[test]
    fn test_exact_gap_zero_phantom_collision_on_curved_adjacent_pieces() {
        // Concave C-bay polygon + curved convex plug placed inside the concave bay
        let inst = parse_instance(
            r#"{"L":500,"W":300,"pieces":[
                {"id":"BAY","quantity":1,"vertices":[
                    [0,0],[100,0],[100,20],[86,26],[74,33],[65,38],[65,62],[74,67],[86,74],[100,80],[100,100],[0,100]
                ]},
                {"id":"PLUG","quantity":1,"vertices":[
                    [0,0],[24,0],[28,5],[28,15],[24,20],[0,20]
                ]}
            ]}"#,
        )
        .unwrap();
        let shapes = build_shapes(&inst);
        let bay_min_x = inst.pieces[0]
            .raw_local
            .iter()
            .map(|p| p.x)
            .fold(f64::INFINITY, f64::min);
        let plug_min_x = inst.pieces[1]
            .raw_local
            .iter()
            .map(|p| p.x)
            .fold(f64::INFINITY, f64::min);

        let bay_cx = 20.0 - bay_min_x;
        let bay_wall_x = 20.0 + 65.0;
        let make_pl = |gap_mm: f64| {
            vec![
                Placement {
                    set_id: 1,
                    type_idx: 0,
                    angle: 0.0,
                    cx: bay_cx,
                    cy: 70.0,
                },
                Placement {
                    set_id: 1,
                    type_idx: 1,
                    angle: 0.0,
                    cx: bay_wall_x + gap_mm - plug_min_x,
                    cy: 70.0,
                },
            ]
        };

        let ok_pl = make_pl(1.011);
        let lay_ok = Layout::new(&shapes, &inst.sheet, placements_to_items(&ok_pl), HALF_GAP);
        assert_eq!(
            lay_ok.total_loss(),
            0.0,
            "expected zero loss at 1.011mm clearance inside concave bay, got {}",
            lay_ok.total_loss()
        );
        let rep_ok = verify_placements(&inst, &ok_pl, G_SAFE, 0.0);
        assert!(rep_ok.valid && rep_ok.n == 1);

        let bad_pl = make_pl(1.005);
        let lay_bad = Layout::new(&shapes, &inst.sheet, placements_to_items(&bad_pl), HALF_GAP);
        assert!(
            lay_bad.total_loss() > 0.0,
            "expected non-zero overlap loss at 1.005mm clearance"
        );
    }

    #[test]
    fn test_sparrow_wall_compress_shrinks_overhanging_strip() {
        let inst = parse_instance(
            r#"{"L":1000,"W":300,"pieces":[
                {"id":"LSHAPE","quantity":1,"vertices":[[0,0],[120,0],[120,50],[50,50],[50,140],[0,140]]}
            ]}"#,
        )
        .unwrap();
        let shapes = build_shapes(&inst);
        let min_x = inst.pieces[0]
            .raw_local
            .iter()
            .map(|p| p.x)
            .fold(f64::INFINITY, f64::min);
        let min_y = inst.pieces[0]
            .raw_local
            .iter()
            .map(|p| p.y)
            .fold(f64::INFINITY, f64::min);

        // 18 L-shapes laid loosely in 9 columns x 2 rows => x_max = 8 * 124 + 120 = 1112 > 1.06 * 1000
        let mut init_pl = Vec::with_capacity(18);
        let mut sid = 1usize;
        for col in 0..9 {
            for row in 0..2 {
                init_pl.push(Placement {
                    set_id: sid,
                    type_idx: 0,
                    angle: 0.0,
                    cx: 2.0 + (col as f64) * 124.0 - min_x,
                    cy: 2.0 + (row as f64) * 144.0 - min_y,
                });
                sid += 1;
            }
        }
        assert!(compute_used_x(&inst, &init_pl) > inst.sheet.l * 1.06);

        let (res, l_start, best_l, steps_ok) = sparrow_compress_trace(
            &inst,
            &shapes,
            &init_pl,
            18,
            Instant::now() + Duration::from_secs(6),
            0,
        );
        assert!(l_start > inst.sheet.l * 1.06);
        assert!(steps_ok > 0, "expected >= 1 compress step, got {steps_ok}");
        let vl = res.unwrap_or_else(|| {
            panic!("expected sparrow_compress_to_sheet to fit 18 sets <= 1000 (best_l={best_l:.1})")
        });
        assert_eq!(vl.n(), 18);
        let rep = verify_placements(&inst, vl.placements(), G_SAFE, 0.0);
        assert!(rep.valid && rep.bad_sets.is_empty() && rep.n == 18);
    }

    #[test]
    fn test_compact_left_feasible_removes_horizontal_slack_cleanly() {
        let inst = parse_instance(
            r#"{"L":600,"W":200,"pieces":[
                {"id":"R","quantity":1,"vertices":[[0,0],[80,0],[80,50],[0,50]]}
            ]}"#,
        )
        .unwrap();
        let shapes = build_shapes(&inst);
        let init_pl = vec![
            Placement { set_id: 1, type_idx: 0, angle: 0.0, cx: 80.0, cy: 50.0 },
            Placement { set_id: 2, type_idx: 0, angle: 0.0, cx: 220.0, cy: 50.0 },
            Placement { set_id: 3, type_idx: 0, angle: 0.0, cx: 360.0, cy: 50.0 },
        ];
        let mut lay = Layout::new(&shapes, &inst.sheet, placements_to_items(&init_pl), HALF_GAP);
        assert_eq!(lay.total_loss(), 0.0);
        let ux_before = lay.used_x();
        let moved = lay.compact_left_feasible(Instant::now() + Duration::from_secs(2));
        let ux_after = lay.used_x();
        assert!(moved > 100.0, "expected large leftward sweep, got {moved:.2}");
        assert!(
            ux_after < ux_before - 100.0,
            "expected used_x to drop significantly: {ux_before:.2} -> {ux_after:.2}"
        );
        assert_eq!(lay.total_loss(), 0.0);
        let pl = items_to_placements(&shapes, &inst.sheet, &lay.poses());
        let vl = VerifiedLayout::clean_strict(&inst, &pl, G_SAFE);
        assert_eq!(vl.n(), 3);
    }

    #[test]
    fn test_ruin_and_recreate_and_forced_swap_preserves_discrete_angles_and_compresses() {
        let mut inst = parse_instance(
            r#"{"L":1000,"W":320,"pieces":[
                {"id":"L","quantity":1,"vertices":[[0,0],[120,0],[120,55],[52,55],[52,145],[0,145]]},
                {"id":"R","quantity":1,"vertices":[[0,0],[70,0],[70,45],[0,45]]}
            ]}"#,
        )
        .unwrap();
        let disc_ang = [0.0, std::f64::consts::PI];
        inst.pieces[1].angle_policy = crate::model::AnglePolicy::Discrete(disc_ang.to_vec());

        let extra = vec![vec![0.0, std::f64::consts::FRAC_PI_2], vec![]];
        let shapes = build_shapes_with_extra_angles(&inst, &extra);
        assert!(shapes[0].allowed_angles.len() >= 16);
        assert_eq!(shapes[1].allowed_angles.len(), 2);

        let min_lx = inst.pieces[0].raw_local.iter().map(|p| p.x).fold(f64::INFINITY, f64::min);
        let min_ly = inst.pieces[0].raw_local.iter().map(|p| p.y).fold(f64::INFINITY, f64::min);
        let min_rx = inst.pieces[1].raw_local.iter().map(|p| p.x).fold(f64::INFINITY, f64::min);
        let min_ry = inst.pieces[1].raw_local.iter().map(|p| p.y).fold(f64::INFINITY, f64::min);

        let mut init_pl = Vec::new();
        for col in 0..8usize {
            let sid = col + 1;
            init_pl.push(Placement {
                set_id: sid,
                type_idx: 0,
                angle: 0.0,
                cx: 2.0 + (col as f64) * 130.0 - min_lx,
                cy: 2.0 - min_ly,
            });
            init_pl.push(Placement {
                set_id: sid,
                type_idx: 1,
                angle: 0.0,
                cx: 2.0 + (col as f64) * 130.0 - min_rx,
                cy: 165.0 - min_ry,
            });
        }
        assert!(compute_used_x(&inst, &init_pl) > inst.sheet.l);

        let mut lay = Layout::new(&shapes, &inst.sheet, placements_to_items(&init_pl), HALF_GAP);
        let mut rng = ChaCha8Rng::seed_from_u64(7);
        let dl = Instant::now() + Duration::from_secs(2);
        lay.ruin_and_recreate_band(650.0, 500.0, 8, dl, &mut rng);
        lay.swap_disrupt_forced(&mut rng, true);
        for &(t, _, pose) in &lay.poses() {
            if t == 1 {
                let ok = disc_ang.iter().any(|&a| {
                    let d = (pose.ang - a).abs().rem_euclid(std::f64::consts::TAU);
                    d.min(std::f64::consts::TAU - d) < 1e-6
                });
                assert!(ok, "discrete angle mutated to {}", pose.ang);
            }
        }

        let (win, _, best_l, _) = sparrow_compress_trace(
            &inst,
            &shapes,
            &init_pl,
            8,
            Instant::now() + Duration::from_secs(6),
            11,
        );
        let vl = win.unwrap_or_else(|| panic!("expected compression <= 1000, best_l={best_l:.1}"));
        assert_eq!(vl.n(), 8);
        let rep = verify_placements(&inst, vl.placements(), G_SAFE, 0.0);
        assert!(rep.valid && rep.bad_sets.is_empty() && rep.n == 8);
    }

    #[test]
    fn test_rot_cache_and_bounded_quantify_consistency() {
        let mut inst = parse_instance(
            r#"{"L":600,"W":300,"pieces":[
                {"id":"BAY","quantity":1,"vertices":[[0,0],[90,0],[90,25],[35,25],[35,75],[0,75]]},
                {"id":"BOX","quantity":1,"vertices":[[0,0],[60,0],[60,40],[0,40]]},
                {"id":"CIR","quantity":1,"radius":18}
            ]}"#,
        )
        .unwrap();
        let disc_ang = vec![0.0, std::f64::consts::FRAC_PI_2];
        inst.pieces[1].angle_policy = crate::model::AnglePolicy::Discrete(disc_ang);
        let shapes = build_shapes(&inst);

        // 1. Overlapping poses covering discrete angle, continuous angle, and circle
        let cont_ang = 0.37_f64;
        let overlap_pl = vec![
            Placement { set_id: 1, type_idx: 0, angle: cont_ang, cx: 120.0, cy: 100.0 },
            Placement { set_id: 1, type_idx: 1, angle: 0.0, cx: 135.0, cy: 105.0 },
            Placement { set_id: 1, type_idx: 2, angle: 0.0, cx: 140.0, cy: 110.0 },
        ];
        let mut lay = Layout::new(&shapes, &inst.sheet, placements_to_items(&overlap_pl), HALF_GAP);
        assert!(lay.total_loss() > 0.0);

        for i in 0..3 {
            let p = lay.items[i].pose;
            let expected = lay.item_loss(i);
            let got = lay
                .eval(i, p, f64::INFINITY)
                .expect("unbounded eval must return Some");
            assert!(
                (got - expected).abs() <= expected.abs() * 1e-2 + 1e-3,
                "item {i}: eval={got} vs item_loss={expected}"
            );
            // Repeated continuous angle should hit dynamic cache with identical result
            let got2 = lay.eval(i, p, f64::INFINITY).unwrap();
            assert!((got - got2).abs() <= 1e-9);
            // Zero-overlap bound must reject colliding pose
            assert!(lay.eval(i, p, 0.0).is_none());
            // Slightly tighter bound below loss must prune, slightly looser must accept
            assert!(lay.eval(i, p, expected * 0.5).is_none());
            assert!(lay.eval(i, p, expected * 1.1 + 1.0).is_some());
        }

        // 2. Cleanly separated poses must yield Some(0.0) under bound = 0.0
        let clean_pl = vec![
            Placement { set_id: 1, type_idx: 0, angle: cont_ang, cx: 80.0, cy: 90.0 },
            Placement { set_id: 1, type_idx: 1, angle: std::f64::consts::FRAC_PI_2, cx: 260.0, cy: 90.0 },
            Placement { set_id: 1, type_idx: 2, angle: 0.0, cx: 420.0, cy: 90.0 },
        ];
        let mut clean_lay = Layout::new(&shapes, &inst.sheet, placements_to_items(&clean_pl), HALF_GAP);
        assert_eq!(clean_lay.total_loss(), 0.0);
        for i in 0..3 {
            let p = clean_lay.items[i].pose;
            assert_eq!(clean_lay.eval(i, p, 0.0), Some(0.0));
        }
    }

    #[test]
    fn test_concave_free_shape_gets_expanded_24_angle_grid() {
        // Concave C-bay (`solidity < 0.85`) vs convex square (`solidity == 1.0`)
        let inst = parse_instance(
            r#"{"L":500,"W":300,"pieces":[
                {"id":"CBAY","quantity":1,"vertices":[
                    [0,0],[120,0],[120,25],[35,25],[35,95],[120,95],[120,120],[0,120]
                ]},
                {"id":"RECT","quantity":1,"vertices":[[0,0],[80,0],[80,40],[0,40]]}
            ]}"#,
        )
        .unwrap();
        let shapes = build_shapes(&inst);
        assert!(
            shapes[0].allowed_angles.len() > 16,
            "expected > 16 angles for concave piece, got {}",
            shapes[0].allowed_angles.len()
        );
        assert!(shapes[0].allowed_angles.len() <= 24);
        assert!(shapes[1].allowed_angles.len() <= 16);
    }

    #[test]
    fn hybrid_angles_base_angle_limit_table() {
        use layout::base_angle_limit;
        assert_eq!(base_angle_limit(11, 0.84), 24);
        assert_eq!(base_angle_limit(12, 0.84), 16);
        assert_eq!(base_angle_limit(11, 0.85), 16);
        assert_eq!(base_angle_limit(12, 0.85), 16);
        assert_eq!(base_angle_limit(11, 0.8499), 24);
        assert_eq!(base_angle_limit(40, 0.5), 16);
        assert_eq!(base_angle_limit(1, 1.0), 16);
    }

    /// One concave C-bay (type 0) plus `n_types - 1` distinct rectangles, each with `qty` copies.
    fn many_type_instance(n_types: usize, qty: usize) -> Instance {
        let mut pieces = vec![format!(
            r#"{{"id":"CBAY","quantity":{qty},"vertices":[[0,0],[120,0],[120,25],[35,25],[35,95],[120,95],[120,120],[0,120]]}}"#
        )];
        for k in 1..n_types {
            let w = 30 + 3 * k;
            let h = 20 + 2 * k;
            pieces.push(format!(
                r#"{{"id":"R{k}","quantity":{qty},"vertices":[[0,0],[{w},0],[{w},{h}],[0,{h}]]}}"#
            ));
        }
        let json = format!(r#"{{"L":3000,"W":1500,"pieces":[{}]}}"#, pieces.join(","));
        parse_instance(&json).unwrap()
    }

    #[test]
    fn hybrid_angles_below_12_types_keeps_24_grid() {
        let inst = many_type_instance(11, 2);
        assert_eq!(inst.pieces.len(), 11);
        assert!(inst.pieces.iter().map(|p| p.quantity).sum::<usize>() > 12);
        let shapes = build_shapes(&inst);
        let pt = &inst.pieces[0];
        let expected = crate::raster::select_angles(pt, 24, true);
        assert!(expected.len() > 16);
        assert_eq!(shapes[0].allowed_angles, expected);
    }

    #[test]
    fn hybrid_angles_from_12_types_uses_16_grid() {
        let inst = many_type_instance(12, 2);
        assert_eq!(inst.pieces.len(), 12);
        let shapes = build_shapes(&inst);
        let pt = &inst.pieces[0];
        let expected = crate::raster::select_angles(pt, 16, true);
        assert_eq!(shapes[0].allowed_angles, expected);
        assert_eq!(shapes[0].allowed_angles.len(), 16);
    }

    #[test]
    fn hybrid_angles_lattice_extras_on_16_grid() {
        let inst = many_type_instance(12, 2);
        let pt = &inst.pieces[0];
        let base = crate::raster::select_angles(pt, 16, true);
        assert_eq!(base.len(), 16);
        let tau = std::f64::consts::TAU;
        let far_from_base = |a: f64| {
            base.iter().all(|&b| {
                let d = (b - a).abs().rem_euclid(tau);
                d.min(tau - d) > 0.05
            })
        };
        let mut fresh = (1..600).map(|k| k as f64 * 0.01).filter(|&a| far_from_base(a));
        let x1 = fresh.next().unwrap();
        let x2 = fresh.find(|&a| (a - x1).abs() > 0.1).unwrap();
        let extras = vec![vec![base[3], x1, x2]];
        let shapes = build_shapes_with_extra_angles(&inst, &extras);
        let sh = &shapes[0];
        assert_eq!(sh.allowed_angles.len(), 18);
        assert_eq!(&sh.allowed_angles[..16], base.as_slice());
        assert_eq!(sh.allowed_angles[16], x1);
        assert_eq!(sh.allowed_angles[17], x2);
        assert_eq!(sh.rot_shapes.len(), sh.allowed_angles.len());
        assert_eq!(sh.rot_bb.len(), sh.allowed_angles.len());
        assert_eq!(sh.allowed_angle_bits.len(), sh.allowed_angles.len());
    }

    #[test]
    fn test_find_seam_x_detects_cluster_boundary() {
        let inst = parse_instance(
            r#"{"L":2000,"W":1000,"pieces":[
                {"id":"R","quantity":8,"vertices":[[0,0],[100,0],[100,200],[0,200]]}
            ]}"#,
        )
        .unwrap();
        let shapes = build_shapes(&inst);
        // Two dense clusters around x=200 and x=1200 with a sparse seam around x=700.
        let mut items = Vec::new();
        for k in 0..4 {
            let y = 120.0 + (k as f64) * 220.0;
            items.push((0, k + 1, Pose { ang: 0.0, c: P::new(200.0, y) }));
            items.push((0, k + 5, Pose { ang: 0.0, c: P::new(1200.0, y) }));
        }
        let lay = Layout::new(&shapes, &inst.sheet, items, HALF_GAP);
        let mut rng = ChaCha8Rng::seed_from_u64(42);
        let seam = lay.find_seam_x(&mut rng).expect("should detect interior seam");
        assert!(seam > 250.0 && seam < 1150.0, "seam={seam} outside cluster gap");
    }
}
