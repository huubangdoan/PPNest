use std::f64::consts::{PI, TAU};

use nesting_core::model::{parse_instance, to_json_text, Instance};
use nesting_core::solver::{solve, SolveConfig};
use nesting_core::verify::{verify_json, CONTEST_EPS};

fn garment_json(angles: &str) -> String {
    let field = if angles.is_empty() {
        String::new()
    } else {
        format!(r#""allowedAngles":{angles},"#)
    };
    format!(
        r#"{{"L":6000,"W":1500,"pieces":[
        {{"id":"FRONT","quantity":1,{field}"vertices":[[0,0],[480,0],[560,60],[720,90],[740,200],[680,285],[740,370],[720,480],[560,510],[480,570],[0,570]]}},
        {{"id":"BACK","quantity":1,{field}"vertices":[[0,0],[480,0],[560,60],[720,90],[740,200],[730,285],[740,370],[720,480],[560,510],[480,570],[0,570]]}},
        {{"id":"SLEEVE","quantity":2,{field}"vertices":[[0,40],[110,0],[190,90],[250,230],[190,370],[110,460],[0,420]]}}
    ]}}"#
    )
}

fn angle_gap(a: f64, b: f64) -> f64 {
    let d = (a - b).rem_euclid(TAU);
    d.min(TAU - d)
}

fn solve_sets(raw: &str, allowed: &[f64], seed: u64) -> (Instance, usize) {
    let inst = parse_instance(raw).unwrap();
    let cfg = SolveConfig {
        time_limit_s: 6.0,
        threads: Some(2),
        seed,
        ..SolveConfig::default()
    };
    let res = solve(&inst, &cfg);
    assert!(res.report.valid);
    let report = verify_json(&inst, &to_json_text(&inst, &res.placements), 1.0, CONTEST_EPS);
    assert!(report.valid && report.bad_sets.is_empty());
    for placed in &res.placements {
        assert!(
            allowed.iter().any(|&a| angle_gap(a, placed.angle) < 1e-9),
            "piece {} turned to {}",
            placed.type_idx,
            placed.angle.to_degrees()
        );
    }
    (inst, res.report.n)
}

#[test]
fn test_locked_pieces_keep_lengthwise_grain() {
    for seed in [0, 1] {
        let (_, sets) = solve_sets(&garment_json("[0,180]"), &[0.0, PI], seed);
        assert!(sets >= 6, "only {sets} sets");
    }
}

#[test]
fn test_one_way_fabric_keeps_a_single_direction() {
    let (_, sets) = solve_sets(&garment_json("[0]"), &[0.0], 0);
    assert!(sets >= 6, "only {sets} sets");
}

#[test]
fn test_invalid_angles_are_rejected() {
    for angles in ["[]", "\"0\"", "[null]"] {
        assert!(parse_instance(&garment_json(angles)).is_err());
    }
    assert!(parse_instance(&garment_json("")).is_ok());
}
