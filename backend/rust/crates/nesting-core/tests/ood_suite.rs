use std::f64::consts::TAU;

use nesting_core::collision::G_SAFE;
use nesting_core::model::{parse_instance, to_json_text};
use nesting_core::solver::{solve, SolveConfig};
use nesting_core::verify::{verify_json, verify_placements, CONTEST_EPS};

fn star_256_json(l: f64, w: f64, qty: usize) -> String {
    let mut verts = Vec::with_capacity(256);
    for k in 0..256 {
        let a = TAU * (k as f64) / 256.0;
        let r = 85.0 + 24.0 * (4.0 * a).sin() + 11.0 * (9.0 * a).cos();
        verts.push(format!("[{:.4},{:.4}]", r * a.cos(), r * a.sin()));
    }
    format!(
        r#"{{"L":{l},"W":{w},"pieces":[{{"id":"P256","quantity":{qty},"vertices":[{}]}}]}}"#,
        verts.join(",")
    )
}

fn many_types_30_40_json() -> String {
    let mut pieces = Vec::with_capacity(30);
    for t in 0..30 {
        let qty = if t < 10 { 2 } else { 1 }; // 10*2 + 20*1 = 40 pieces per set
        let w = 65.0 + ((t * 7) % 45) as f64;
        let h = 40.0 + ((t * 5) % 28) as f64;
        let notch = 10.0 + ((t * 3) % 12) as f64;
        pieces.push(format!(
            r#"{{"id":"T{t}","quantity":{qty},"vertices":[[0,0],[{w},0],[{w},{h1}],[{nw},{h1}],[{nw},{h}],[0,{h}]]}}"#,
            h1 = h * 0.55,
            nw = w * 0.55 - notch * 0.25
        ));
    }
    format!(r#"{{"L":2600,"W":1200,"pieces":[{}]}}"#, pieces.join(","))
}

fn multi_circle_giant_json() -> String {
    r#"{"L":3200,"W":1400,"pieces":[
        {"id":"GIANT_C","quantity":1,"radius":340},
        {"id":"MED_C","quantity":2,"radius":95},
        {"id":"SMALL_C","quantity":3,"radius":38},
        {"id":"STRIP","quantity":2,"vertices":[[0,0],[220,0],[220,55],[0,55]]},
        {"id":"WEDGE","quantity":2,"vertices":[[0,0],[160,15],[140,80],[0,90]]}
    ]}"#
    .to_string()
}

#[test]
fn test_ood_256_vertices_polygon_strict() {
    let raw = star_256_json(1800.0, 900.0, 2);
    let inst = parse_instance(&raw).unwrap();
    assert_eq!(inst.pieces[0].raw_local.len(), 256);
    assert!(inst.pieces[0].proxy_local.len() <= 32);

    let cfg = SolveConfig {
        time_limit_s: 4.5,
        threads: Some(1),
        seed: 0,
        stall_s: None,
        ..SolveConfig::default()
    };
    let res = solve(&inst, &cfg);
    assert!(res.report.valid && res.report.bad_sets.is_empty());
    assert!(res.report.n >= 2, "expected >= 2 sets, got {}", res.report.n);
    let json_text = to_json_text(&inst, &res.placements);
    let rep_json = verify_json(&inst, &json_text, G_SAFE, 0.0);
    assert!(rep_json.valid && rep_json.bad_sets.is_empty() && rep_json.n == res.report.n);
    let rep_official = verify_json(&inst, &json_text, 1.0, CONTEST_EPS);
    assert!(rep_official.valid && rep_official.bad_sets.is_empty() && rep_official.n == res.report.n);
}

#[test]
fn test_ood_30_types_40_pieces_per_set() {
    let raw = many_types_30_40_json();
    let inst = parse_instance(&raw).unwrap();
    assert_eq!(inst.pieces.len(), 30);
    assert_eq!(inst.pieces_per_set, 40);

    let cfg = SolveConfig {
        time_limit_s: 6.0,
        threads: Some(1),
        seed: 0,
        stall_s: None,
        ..SolveConfig::default()
    };
    let res = solve(&inst, &cfg);
    assert!(res.report.valid && res.report.bad_sets.is_empty());
    assert!(res.report.n >= 2, "expected >= 2 sets, got {}", res.report.n);
    assert_eq!(res.placements.len(), res.report.n * 40);
}

#[test]
fn test_ood_multiple_circles_including_giant_circle() {
    let raw = multi_circle_giant_json();
    let inst = parse_instance(&raw).unwrap();
    let cfg = SolveConfig {
        time_limit_s: 4.5,
        threads: Some(2),
        seed: 0,
        stall_s: None,
        ..SolveConfig::default()
    };
    let res = solve(&inst, &cfg);
    let rep = verify_placements(&inst, &res.placements, G_SAFE, 0.0);
    assert!(rep.valid && rep.bad_sets.is_empty() && rep.n >= 2);
}

#[test]
fn test_ood_oversized_in_all_rotations_returns_empty() {
    // Sheet diagonal hypot(700, 500) = 860.23 < 920.0 -> impossible at every rotation.
    let poly_inst = parse_instance(
        r#"{"L":700,"W":500,"pieces":[{"id":"TOO_LONG","quantity":1,"vertices":[[0,0],[920,0],[920,40],[0,40]]}]}"#,
    )
    .unwrap();
    let circ_inst = parse_instance(
        r#"{"L":700,"W":500,"pieces":[{"id":"TOO_WIDE_C","quantity":1,"radius":260}]}"#,
    )
    .unwrap();
    let cfg = SolveConfig {
        time_limit_s: 2.0,
        threads: Some(1),
        seed: 0,
        stall_s: None,
        ..SolveConfig::default()
    };
    for inst in [&poly_inst, &circ_inst] {
        let res = solve(inst, &cfg);
        assert_eq!(res.report.n, 0);
        assert!(res.placements.is_empty());
        assert_eq!(to_json_text(inst, &res.placements), "{\"placements\": []}\n");
    }
}

#[test]
fn test_ood_non_standard_sheet_dimensions() {
    // Test both wide-short (2400x1200) and tall-narrow L < W (1500x4500) sheets
    let cases = [
        r#"{"L":2400,"W":1200,"pieces":[
            {"id":"A","quantity":2,"vertices":[[0,0],[380,10],[380,110],[0,130]]},
            {"id":"B","quantity":1,"radius":90}
        ]}"#,
        r#"{"L":1500,"W":4500,"pieces":[
            {"id":"A","quantity":2,"vertices":[[0,0],[130,0],[110,380],[10,380]]},
            {"id":"B","quantity":1,"radius":90}
        ]}"#,
    ];
    let cfg = SolveConfig {
        time_limit_s: 4.5,
        threads: Some(1),
        seed: 0,
        stall_s: None,
        ..SolveConfig::default()
    };
    for json in cases {
        let inst = parse_instance(json).unwrap();
        let res = solve(&inst, &cfg);
        let rep = verify_placements(&inst, &res.placements, G_SAFE, 0.0);
        assert!(rep.valid && rep.bad_sets.is_empty());
        assert!(rep.n >= 3, "expected >= 3 sets, got {}", rep.n);
    }
}
