use std::f64::consts::PI;

use rayon::prelude::*;
use serde_json::Value;

use crate::collision::G_SAFE;
use crate::geom::{
    candidate_angles, centroid, convex_hull, pole_of_inaccessibility, remove_collinear,
    signed_area, simplify_polygon_rdp, transform_points, Pt,
};

#[derive(Clone, Debug, PartialEq)]
pub enum AnglePolicy {
    Free,
    Discrete(Vec<f64>),
}

#[derive(Clone, Debug, PartialEq)]
pub enum ShapeSpec {
    Polygon { raw_verts: Vec<Pt> },
    Circle { radius: f64 },
}

#[derive(Clone, Debug)]
pub struct PieceType {
    pub id: String,
    pub quantity: usize,
    pub shape: ShapeSpec,
    pub area: f64,
    pub centroid: Pt,
    /// Exact input vertices shifted by `-centroid`, preserving order and collinear points.
    pub raw_local: Vec<Pt>,
    /// De-collinearized local vertices used for fast exact collision checks.
    pub clean_local: Vec<Pt>,
    /// Closed-loop RDP simplified polygon (adaptive up to 32 verts) for rapid exact prefiltering.
    pub proxy_local: Vec<Pt>,
    /// Strictly enclosing outward-simplified polygon (`P_exact subseteq outer_proxy_local`, 0 gap bloat).
    pub outer_proxy_local: Vec<Pt>,
    /// Maximum boundary deviation between `clean_local` and `proxy_local` (`0.0` if exact).
    pub proxy_err: f64,
    /// Radius of bounding circle centered at `centroid`.
    pub enclosing_radius: f64,
    /// Pole of inaccessibility `(local_center, radius)` relative to `centroid`.
    pub pole: (Pt, f64),
    /// Precomputed candidate angles (hull alignments + 5 deg grid, or `[0.0]` for circles).
    pub hull_angles: Vec<f64>,
    pub angle_policy: AnglePolicy,
}

impl PieceType {
    #[inline]
    pub fn active_verts(&self, use_proxy: bool) -> &[Pt] {
        if use_proxy && !self.outer_proxy_local.is_empty() {
            &self.outer_proxy_local
        } else {
            &self.clean_local
        }
    }
    #[inline]
    pub fn is_circle(&self) -> bool {
        matches!(self.shape, ShapeSpec::Circle { .. })
    }

    #[inline]
    pub fn circle_radius(&self) -> Option<f64> {
        match self.shape {
            ShapeSpec::Circle { radius } => Some(radius),
            ShapeSpec::Polygon { .. } => None,
        }
    }

    pub fn allowed_angles(&self) -> &[f64] {
        match &self.angle_policy {
            AnglePolicy::Free => &self.hull_angles,
            AnglePolicy::Discrete(v) => v,
        }
    }
}

#[derive(Clone, Debug)]
pub struct Sheet {
    pub l: f64,
    pub w: f64,
    /// Optional static obstacles/defects (empty in qualifying round; seam for finals).
    pub obstacles: Vec<Vec<Pt>>,
}

#[derive(Clone, Debug)]
pub struct Instance {
    pub sheet: Sheet,
    pub pieces: Vec<PieceType>,
    pub set_area: f64,
    pub pieces_per_set: usize,
    /// Upper bound on complete sets with the solver's `G_SAFE` gap (see `set_upper_bound`).
    pub ub: usize,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Placement {
    pub set_id: usize,
    pub type_idx: usize,
    pub angle: f64,
    pub cx: f64,
    pub cy: f64,
}

fn parse_pos_int(v: Option<&Value>, what: &str) -> Result<usize, String> {
    let v = v.ok_or_else(|| format!("missing {what}"))?;
    let n = v
        .as_i64()
        .ok_or_else(|| format!("{what} must be an integer"))?;
    if n < 1 {
        return Err(format!("{what} must be >= 1"));
    }
    Ok(n as usize)
}

fn parse_finite_f64(v: &Value, what: &str) -> Result<f64, String> {
    let x = v
        .as_f64()
        .ok_or_else(|| format!("{what} must be a number"))?;
    if !x.is_finite() {
        return Err(format!("{what} must be finite"));
    }
    Ok(x)
}

pub fn parse_instance(json_str: &str) -> Result<Instance, String> {
    parse_instance_with_default_sheet(json_str, None)
}

pub fn parse_instance_with_default_sheet(
    json_str: &str,
    default_sheet: Option<(f64, f64)>,
) -> Result<Instance, String> {
    let root: Value =
        serde_json::from_str(json_str).map_err(|e| format!("invalid JSON: {e}"))?;
    let obj = root
        .as_object()
        .ok_or_else(|| "top-level JSON must be an object".to_string())?;

    let l = match obj.get("L") {
        Some(v) => parse_finite_f64(v, "L")?,
        None => default_sheet.ok_or("missing L")?.0,
    };
    let w = match obj.get("W") {
        Some(v) => parse_finite_f64(v, "W")?,
        None => default_sheet.ok_or("missing W")?.1,
    };
    if l <= 0.0 || w <= 0.0 {
        return Err("L and W must be positive".to_string());
    }

    let pieces_arr = obj
        .get("pieces")
        .and_then(|v| v.as_array())
        .ok_or_else(|| "pieces must be an array".to_string())?;
    if pieces_arr.is_empty() {
        return Err("pieces array must not be empty".to_string());
    }

    let pieces = if pieces_arr.len() >= 4 {
        pieces_arr
            .par_iter()
            .map(parse_piece)
            .collect::<Result<Vec<_>, _>>()?
    } else {
        pieces_arr
            .iter()
            .map(parse_piece)
            .collect::<Result<Vec<_>, _>>()?
    };

    let set_area: f64 = pieces.iter().map(|p| p.area * p.quantity as f64).sum();
    let pieces_per_set: usize = pieces.iter().map(|p| p.quantity).sum();
    let ub = set_upper_bound(l, w, &pieces, G_SAFE);

    Ok(Instance {
        sheet: Sheet {
            l,
            w,
            obstacles: Vec::new(),
        },
        pieces,
        set_area,
        pieces_per_set,
        ub,
    })
}

fn parse_angle_policy(value: Option<&Value>, id: &str) -> Result<AnglePolicy, String> {
    let Some(value) = value else {
        return Ok(AnglePolicy::Free);
    };
    let degrees = value
        .as_array()
        .filter(|list| !list.is_empty())
        .ok_or_else(|| format!("piece {id}: allowedAngles must be a non-empty array"))?;
    let mut angles = Vec::with_capacity(degrees.len());
    for degree in degrees {
        let angle = parse_finite_f64(degree, &format!("piece {id}: allowedAngles"))?;
        angles.push(angle.to_radians().rem_euclid(2.0 * PI));
    }
    Ok(AnglePolicy::Discrete(angles))
}

fn parse_piece(p_val: &Value) -> Result<PieceType, String> {
    let p = p_val
        .as_object()
        .ok_or_else(|| "piece entry must be an object".to_string())?;
    let id = p
        .get("id")
        .and_then(|v| v.as_str())
        .ok_or_else(|| format!("piece without string id: {p_val}"))?
        .to_string();
    let quantity = parse_pos_int(p.get("quantity"), &format!("piece {id}: quantity"))?;

    let has_verts = p.contains_key("vertices");
    let has_rad = p.contains_key("radius");
    if has_verts == has_rad {
        return Err(format!("piece {id}: needs exactly one of vertices/radius"));
    }

    if has_rad {
        let r = parse_pos_int(p.get("radius"), &format!("piece {id}: radius"))? as f64;
        let area = PI * r * r;
        return Ok(PieceType {
            id,
            quantity,
            shape: ShapeSpec::Circle { radius: r },
            area,
            centroid: Pt::new(0.0, 0.0),
            raw_local: Vec::new(),
            clean_local: Vec::new(),
            proxy_local: Vec::new(),
            outer_proxy_local: Vec::new(),
            proxy_err: 0.0,
            enclosing_radius: r,
            pole: (Pt::new(0.0, 0.0), r),
            hull_angles: vec![0.0],
            angle_policy: AnglePolicy::Free,
        });
    }

    let verts_val = p
        .get("vertices")
        .and_then(|v| v.as_array())
        .ok_or_else(|| format!("piece {id}: vertices must be an array"))?;
    if verts_val.len() < 3 {
        return Err(format!("piece {id}: polygon needs >= 3 vertices"));
    }
    let mut raw_verts = Vec::with_capacity(verts_val.len());
    for pt_v in verts_val {
        let arr = pt_v
            .as_array()
            .ok_or_else(|| format!("piece {id}: vertex must be [x, y]"))?;
        if arr.len() != 2 {
            return Err(format!("piece {id}: vertex must have length 2"));
        }
        let x = parse_finite_f64(&arr[0], &format!("piece {id}: x"))?;
        let y = parse_finite_f64(&arr[1], &format!("piece {id}: y"))?;
        raw_verts.push(Pt::new(x, y));
    }

    let area = signed_area(&raw_verts).abs();
    if area < 1e-9 {
        return Err(format!("piece {id}: zero area"));
    }
    let g = centroid(&raw_verts);
    let raw_local: Vec<Pt> = raw_verts
        .iter()
        .map(|&pt| Pt::new(pt.x - g.x, pt.y - g.y))
        .collect();
    let clean_local = remove_collinear(&raw_local);
    let (mut proxy_local, mut proxy_err) = simplify_polygon_rdp(&clean_local, 18);
    if proxy_err > 1.25 && clean_local.len() > 24 {
        let (p2, e2) = simplify_polygon_rdp(&clean_local, 32);
        if e2 < proxy_err {
            proxy_local = p2;
            proxy_err = e2;
        }
    }
    let sep_pts: Vec<crate::sep::geo::P> = clean_local
        .iter()
        .map(|&q| crate::sep::geo::P::new(q.x, q.y))
        .collect();
    let outer_ccw = crate::sep::geo::simplify_outward(&sep_pts, 0.0015);
    let outer_proxy_local: Vec<Pt> =
        if outer_ccw.len() < clean_local.len() && outer_ccw.len() >= 3 {
            outer_ccw.into_iter().map(|q| Pt::new(q.x, q.y)).collect()
        } else {
            clean_local.clone()
        };
    let enclosing_radius = clean_local
        .iter()
        .map(|pt| (pt.x * pt.x + pt.y * pt.y).sqrt())
        .fold(0.0_f64, f64::max);
    let pole = pole_of_inaccessibility(&clean_local);
    let hull_angles = candidate_angles(&clean_local);
    let angle_policy = parse_angle_policy(p.get("allowedAngles"), &id)?;

    Ok(PieceType {
        id,
        quantity,
        shape: ShapeSpec::Polygon { raw_verts },
        area,
        centroid: g,
        raw_local,
        clean_local,
        proxy_local,
        outer_proxy_local,
        proxy_err,
        enclosing_radius,
        pole,
        hull_angles,
        angle_policy,
    })
}

/// Lower bound on the area of `piece` grown by a disk of radius `r`.
/// For a connected shape, area(P + D_r) >= A + r * perimeter(hull P) + pi r^2
/// (coarea formula, and a connected set's boundary is at least its hull's perimeter).
/// Exact for convex polygons and circles.
fn grown_area_lower_bound(piece: &PieceType, r: f64) -> f64 {
    match piece.shape {
        ShapeSpec::Circle { radius } => PI * (radius + r) * (radius + r),
        ShapeSpec::Polygon { .. } => {
            let hull = convex_hull(&piece.clean_local);
            let per: f64 = (0..hull.len())
                .map(|i| {
                    let (a, b) = (hull[i], hull[(i + 1) % hull.len()]);
                    ((b.x - a.x).powi(2) + (b.y - a.y).powi(2)).sqrt()
                })
                .sum();
            piece.area + r * per + PI * r * r
        }
    }
}

/// Upper bound on complete sets for a `l x w` sheet with pairwise gap `gap`.
/// Each piece grown by `gap / 2` is interior-disjoint from the others and lies inside the
/// sheet grown by `gap / 2` per side, so n <= (l + gap)(w + gap) / B, with B the summed
/// grown area of one set (a lower bound, so the result stays a valid bound).
/// The plain area bound `l * w / set_area` also holds; the smaller of the two is returned.
pub fn set_upper_bound(l: f64, w: f64, pieces: &[PieceType], gap: f64) -> usize {
    let set_area: f64 = pieces.iter().map(|p| p.area * p.quantity as f64).sum();
    if set_area <= 0.0 {
        return 0;
    }
    let r = 0.5 * gap;
    let grown: f64 = pieces
        .iter()
        .map(|p| grown_area_lower_bound(p, r) * p.quantity as f64)
        .sum();
    // The 1e-9 slack only ever raises the bound, absorbing float error at exact ratios.
    let by_gap = ((l + gap) * (w + gap) / grown * (1.0 + 1e-9)).floor();
    let by_area = (l * w / set_area * (1.0 + 1e-9)).floor();
    by_gap.min(by_area) as usize
}

pub fn load_instance(path: &str) -> Result<Instance, String> {
    load_instance_with_default_sheet(path, None)
}

pub fn load_instance_with_default_sheet(
    path: &str,
    default_sheet: Option<(f64, f64)>,
) -> Result<Instance, String> {
    let content = std::fs::read_to_string(path).map_err(|e| format!("read {path}: {e}"))?;
    parse_instance_with_default_sheet(&content, default_sheet)
}

#[inline]
pub fn fmt_num(x: f64) -> String {
    let s = format!("{x:.9}");
    if s == "-0.000000000" {
        "0.000000000".to_string()
    } else {
        s
    }
}

pub fn to_json_text(inst: &Instance, placements: &[Placement]) -> String {
    if placements.is_empty() {
        return "{\"placements\": []}\n".to_string();
    }
    let mut out = String::with_capacity(placements.len().saturating_mul(256) + 32);
    out.push_str("{\"placements\": [\n");
    let mut buf = Vec::with_capacity(96);
    for (idx, p) in placements.iter().enumerate() {
        if idx > 0 {
            out.push_str(",\n");
        }
        let pt = &inst.pieces[p.type_idx];
        let id_json = serde_json::to_string(&pt.id).expect("string id serializes");
        out.push_str(&format!("{{\"set_id\": {}, \"piece_id\": {id_json}, ", p.set_id));
        if pt.is_circle() {
            out.push_str(&format!(
                "\"center\": [{}, {}]}}",
                fmt_num(p.cx),
                fmt_num(p.cy)
            ));
        } else {
            transform_points(&pt.raw_local, p.angle, p.cx, p.cy, &mut buf);
            out.push_str("\"vertices\": [");
            for (vi, v) in buf.iter().enumerate() {
                if vi > 0 {
                    out.push_str(", ");
                }
                out.push('[');
                out.push_str(&fmt_num(v.x));
                out.push_str(", ");
                out.push_str(&fmt_num(v.y));
                out.push(']');
            }
            out.push_str("]}");
        }
    }
    out.push_str("\n]}\n");
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const EXAMPLE: &str = r#"{
        "L": 6000,
        "W": 1500,
        "pieces": [
            {"id": "R1", "quantity": 2, "vertices": [[0,0],[60,0],[60,80],[0,80]]},
            {"id": "C1", "quantity": 1, "radius": 50}
        ]
    }"#;

    #[test]
    fn test_parse_example_and_collinear() {
        let inst = parse_instance(EXAMPLE).unwrap();
        assert_eq!(inst.pieces_per_set, 3);
        let expected_area = 2.0 * 4800.0 + PI * 2500.0;
        assert!((inst.set_area - expected_area).abs() < 1e-6);

        let col = r#"{"L":100,"W":100,"pieces":[{"id":"a","quantity":1,"vertices":[[0,0],[5,0],[10,0],[10,4],[0,4]]}]}"#;
        let inst2 = parse_instance(col).unwrap();
        assert!((inst2.pieces[0].area - 40.0).abs() < 1e-9);
        assert_eq!(inst2.pieces[0].raw_local.len(), 5);
        assert_eq!(inst2.pieces[0].clean_local.len(), 4);
    }

    #[test]
    fn test_upper_bound_counts_gap() {
        // 10 squares of 100 fill 1000 x 100 by area, but 10 need 9 gaps of 1.05 mm.
        let sq = r#"{"L":1000,"W":100,"pieces":[{"id":"S","quantity":1,"vertices":[[0,0],[100,0],[100,100],[0,100]]}]}"#;
        assert_eq!(parse_instance(sq).unwrap().ub, 9);
        // 9 squares still fit with 8 gaps: 900 + 8 * 1.05 = 908.4 <= 909.
        let sq9 = sq.replace("1000", "909");
        assert_eq!(parse_instance(&sq9).unwrap().ub, 9);
    }

    #[test]
    fn test_invalid_inputs_rejected() {
        let bad = r#"{"L":100,"W":100,"pieces":[{"id":"R1","vertices":[[0,0],[1,0],[0,1]]}]}"#;
        assert!(parse_instance(bad).unwrap_err().contains("R1"));

        let bad_rad = r#"{"L":100,"W":100,"pieces":[{"id":"C","quantity":1,"radius":50.5}]}"#;
        assert!(parse_instance(bad_rad).is_err());
    }

    #[test]
    fn test_json_text_formatting_and_neg_zero() {
        let inst = parse_instance(EXAMPLE).unwrap();
        assert_eq!(fmt_num(-1e-12), "0.000000000");
        let txt = to_json_text(
            &inst,
            &[
                Placement { set_id: 1, type_idx: 0, angle: 0.3, cx: 100.0, cy: 200.0 },
                Placement { set_id: 1, type_idx: 1, angle: 0.0, cx: 300.0, cy: 400.0 },
            ],
        );
        assert!(txt.contains("\"center\": [300.000000000, 400.000000000]"));
        assert!(txt.contains("\"vertices\": ["));
    }

    #[test]
    fn test_piece_type_proxy_populated() {
        let mut verts = Vec::new();
        for k in 0..40 {
            let a = std::f64::consts::TAU * (k as f64) / 40.0;
            verts.push(format!("[{:.3},{:.3}]", 50.0 * a.cos(), 50.0 * a.sin()));
        }
        let json = format!(
            r#"{{"L":1000,"W":1000,"pieces":[{{"id":"P","quantity":1,"vertices":[{}]}},{{"id":"C","quantity":1,"radius":25}}]}}"#,
            verts.join(",")
        );
        let inst = parse_instance(&json).unwrap();
        assert!(inst.pieces[0].active_verts(true).len() < 40);
        assert_eq!(inst.pieces[0].active_verts(false).len(), 40);
        assert!(inst.pieces[1].outer_proxy_local.is_empty());
        assert!(inst.pieces[1].proxy_local.is_empty() && inst.pieces[1].proxy_err == 0.0);
    }

    #[test]
    fn test_parse_with_default_sheet_fallback() {
        let no_lw = r#"{"pieces":[{"id":"S","quantity":1,"vertices":[[0,0],[100,0],[100,100],[0,100]]}]}"#;
        assert_eq!(parse_instance(no_lw).unwrap_err(), "missing L");
        let inst = parse_instance_with_default_sheet(no_lw, Some((6000.0, 1500.0))).unwrap();
        assert_eq!(inst.sheet.l, 6000.0);
        assert_eq!(inst.sheet.w, 1500.0);
        assert!(inst.ub > 0);
    }
}
