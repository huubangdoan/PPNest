//! Limited-memory BFGS (Nocedal and Wright, algorithm 7.5) for the penalty in `joint`. The penalty
//! has kinks where the separating axis changes, so the line search only asks for the weak Wolfe
//! conditions, by bisection as in Lewis and Overton (2013), which copes with that.

/// Pairs of steps and gradient changes that are kept.
const HISTORY: usize = 12;
/// Most a variable changes in the first try of a step.
const STEP_MAX: f64 = 200.0;
const LINE_TRIES: usize = 32;
const DECREASE: f64 = 1e-4;
const CURVATURE: f64 = 0.9;
/// Relative progress below which a run ends, and the largest gradient entry that counts as zero.
const PROGRESS_MIN: f64 = 2e-12;
const GRADIENT_MIN: f64 = 5e-6;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum End {
    Converged,
    /// All steps were used.
    Steps,
    /// The objective asked to stop.
    Stopped,
}

fn dot(a: &[f64], b: &[f64]) -> f64 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}

/// Lower `f` from `x` on, in at most `steps` steps. `f` writes its gradient and returns its value, or
/// none to stop. `x` ends at the lowest point seen. Returns the value there, infinite if `f` gave none.
pub fn minimize(
    f: &mut dyn FnMut(&[f64], &mut [f64]) -> Option<f64>,
    x: &mut [f64],
    steps: usize,
) -> (f64, End) {
    let n = x.len();
    let mut g = vec![0.0; n];
    let Some(mut value) = f(x, &mut g).filter(|v| v.is_finite()) else {
        return (f64::INFINITY, End::Stopped);
    };
    let mut past: Vec<(Vec<f64>, Vec<f64>, f64)> = Vec::with_capacity(HISTORY);
    let (mut trial, mut new_g, mut dir) = (vec![0.0; n], vec![0.0; n], vec![0.0; n]);
    let mut alphas = [0.0; HISTORY];
    let mut step = 0;
    while step < steps {
        if g.iter().fold(0.0f64, |m, v| m.max(v.abs())) <= GRADIENT_MIN {
            return (value, End::Converged);
        }
        dir.iter_mut().zip(&g).for_each(|(d, g)| *d = -g);
        for (k, (s, y, rho)) in past.iter().enumerate().rev() {
            alphas[k] = rho * dot(s, &dir);
            dir.iter_mut().zip(y).for_each(|(d, y)| *d -= alphas[k] * y);
        }
        if let Some((_, y, rho)) = past.last() {
            let scale = 1.0 / (rho * dot(y, y));
            dir.iter_mut().for_each(|d| *d *= scale);
        }
        for (k, (s, y, rho)) in past.iter().enumerate() {
            let by = alphas[k] - rho * dot(y, &dir);
            dir.iter_mut().zip(s).for_each(|(d, s)| *d += by * s);
        }
        // A nearly flat stretch must not send a piece across the sheet.
        let far = dir.iter().fold(0.0f64, |m, d| m.max(d.abs()));
        if far > STEP_MAX {
            dir.iter_mut().for_each(|d| *d *= STEP_MAX / far);
        }
        let slope = dot(&g, &dir);
        if !slope.is_finite() || slope >= 0.0 {
            if past.is_empty() {
                return (value, End::Converged);
            }
            past.clear();
            continue;
        }
        let mut t = if past.is_empty() {
            1.0f64.min(1.0 / dot(&dir, &dir).sqrt())
        } else {
            1.0
        };
        let (mut low, mut high) = (0.0, f64::INFINITY);
        // The best point of this search with a sufficient decrease, if the slope never gets flat.
        let mut found = None;
        for _ in 0..LINE_TRIES {
            trial
                .iter_mut()
                .zip(x.iter().zip(&dir))
                .for_each(|(p, (x, d))| *p = x + t * d);
            let Some(v) = f(&trial, &mut new_g) else {
                return (value, End::Stopped);
            };
            if !v.is_finite() || v > value + DECREASE * t * slope {
                high = t;
            } else {
                found = Some((t, v));
                if dot(&new_g, &dir) >= CURVATURE * slope {
                    break;
                }
                low = t;
            }
            t = if high.is_finite() {
                0.5 * (low + high)
            } else {
                2.0 * t
            };
        }
        let Some((taken, v)) = found else {
            // The history does not fit here any more; without it, this is the end.
            if past.is_empty() {
                return (value, End::Converged);
            }
            past.clear();
            continue;
        };
        if taken != t {
            // The last point tried was not the one found.
            trial
                .iter_mut()
                .zip(x.iter().zip(&dir))
                .for_each(|(p, (x, d))| *p = x + taken * d);
            if f(&trial, &mut new_g).is_none() {
                return (value, End::Stopped);
            }
        }
        step += 1;
        let s: Vec<f64> = trial.iter().zip(x.iter()).map(|(a, b)| a - b).collect();
        let y: Vec<f64> = new_g.iter().zip(&g).map(|(a, b)| a - b).collect();
        let sy = dot(&s, &y);
        x.copy_from_slice(&trial);
        std::mem::swap(&mut g, &mut new_g);
        let progress = (value - v) / value.abs().max(v.abs()).max(1.0);
        value = v;
        if sy > 1e-16 * dot(&y, &y) {
            if past.len() == HISTORY {
                past.remove(0);
            }
            past.push((s, y, 1.0 / sy));
        }
        if progress <= PROGRESS_MIN {
            return (value, End::Converged);
        }
    }
    (value, End::Steps)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rosenbrock(x: &[f64], g: &mut [f64]) -> f64 {
        g.fill(0.0);
        (0..x.len() - 1)
            .map(|i| {
                let (a, b) = (1.0 - x[i], x[i + 1] - x[i] * x[i]);
                g[i] += -2.0 * a - 400.0 * x[i] * b;
                g[i + 1] += 200.0 * b;
                a * a + 100.0 * b * b
            })
            .sum()
    }

    #[test]
    fn a_curved_valley_is_followed_to_its_end() {
        let mut x = vec![-1.2, 1.0, -0.5, 2.0];
        let (value, end) = minimize(&mut |x, g| Some(rosenbrock(x, g)), &mut x, 500);
        assert!(value < 1e-10 && end == End::Converged, "{value} {end:?}");
        assert!(x.iter().all(|v| (v - 1.0).abs() < 1e-4), "{x:?}");
    }

    #[test]
    fn a_kink_does_not_stop_it_early() {
        let mut f = |x: &[f64], g: &mut [f64]| {
            g[0] = x[0].signum() + 0.2 * x[0];
            g[1] = 2.0 * x[1];
            Some(x[0].abs() + 0.1 * x[0] * x[0] + x[1] * x[1])
        };
        let mut x = vec![3.0, -4.0];
        assert!(minimize(&mut f, &mut x, 200).0 < 1e-3, "{x:?}");
    }

    #[test]
    fn a_stop_in_the_middle_keeps_the_last_good_point() {
        let mut calls = 0;
        let mut x = vec![-1.2, 1.0];
        let start = rosenbrock(&x, &mut [0.0; 2]);
        let (value, end) = minimize(
            &mut |x, g| {
                calls += 1;
                (calls < 12).then(|| rosenbrock(x, g))
            },
            &mut x,
            500,
        );
        assert_eq!(end, End::Stopped);
        assert!(value < start && (rosenbrock(&x, &mut [0.0; 2]) - value).abs() < 1e-12);
        assert_eq!(
            minimize(&mut |_, _| None, &mut x, 5),
            (f64::INFINITY, End::Stopped)
        );
    }
}
