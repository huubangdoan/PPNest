use std::time::{Duration, Instant};

pub type Ratio = Vec<usize>;

#[derive(Clone, Debug, PartialEq)]
pub struct Plan {
    pub markers: Vec<(Ratio, usize)>,
}

impl Plan {
    pub fn plies(&self) -> usize {
        self.markers.iter().map(|m| m.1).sum()
    }
    fn cost(&self) -> usize {
        self.plies() + 2 * self.markers.len()
    }
}

fn gcd(a: usize, b: usize) -> usize {
    if b == 0 { a } else { gcd(b, a % b) }
}

struct Search<'a> {
    ratios: Vec<(Ratio, usize)>,
    allowed: &'a dyn Fn(&[usize]) -> bool,
    max_sets: usize,
    best: usize,
    slack: usize,
    end: Instant,
    found: Vec<Plan>,
    ticks: u32,
    over: bool,
}

impl Search<'_> {
    fn go(
        &mut self,
        rest: &[usize],
        left: usize,
        cap: usize,
        from: usize,
        now: &mut Vec<(Ratio, usize)>,
    ) {
        let total: usize = rest.iter().sum();
        let plies: usize = now.iter().map(|m| m.1).sum();
        let bound = self.best + self.slack;
        if left == 1 {
            let g = rest.iter().fold(0, |a, &b| gcd(a, b));
            for p in (1..=g.min(cap)).filter(|p| g % p == 0 && total / p <= self.max_sets) {
                if plies + p + 2 * (now.len() + 1) > bound {
                    break;
                }
                let r: Ratio = rest.iter().map(|v| v / p).collect();
                if (self.allowed)(&r) {
                    let mut m = now.clone();
                    m.push((r, p));
                    let plan = Plan { markers: m };
                    self.best = self.best.min(plan.cost());
                    self.found.push(plan);
                    break;
                }
            }
            return;
        }
        for i in from..self.ratios.len() {
            let n = self.ratios[i].1;
            let most = rest
                .iter()
                .zip(&self.ratios[i].0)
                .filter(|(_, r)| **r > 0)
                .map(|(q, r)| q / r)
                .min()
                .unwrap_or(0)
                .min(cap);
            let least = total.div_ceil(n + (left - 1) * self.max_sets).max(1);
            for p in (least..=most).rev() {
                self.ticks = self.ticks.wrapping_add(1);
                if self.ticks % 1024 == 0 && Instant::now() > self.end {
                    self.over = true;
                }
                if self.over {
                    return;
                }
                let after = total - n * p;
                if after == 0
                    || plies + p + after.div_ceil(self.max_sets) + 2 * (now.len() + 2)
                        > self.best + self.slack
                {
                    continue;
                }
                let next: Vec<usize> = rest
                    .iter()
                    .zip(&self.ratios[i].0)
                    .map(|(q, r)| q - r * p)
                    .collect();
                now.push((self.ratios[i].0.clone(), p));
                self.go(&next, left - 1, p, 0, now);
                now.pop();
            }
        }
    }
}

fn ratios(want: &[usize], max: usize) -> Vec<(Ratio, usize)> {
    fn add(want: &[usize], left: usize, now: &mut Ratio, out: &mut Vec<(Ratio, usize)>) {
        if now.len() == want.len() {
            let n = now.iter().sum();
            if n > 0 {
                out.push((now.clone(), n));
            }
            return;
        }
        for v in 0..=left.min(want[now.len()]) {
            now.push(v);
            add(want, left - v, now, out);
            now.pop();
        }
    }
    let mut out = Vec::new();
    add(want, max, &mut Vec::new(), &mut out);
    let total: usize = want.iter().sum();
    let far = |r: &Ratio, n: usize| -> f64 {
        r.iter()
            .zip(want)
            .map(|(a, q)| (*a as f64 / n as f64 - *q as f64 / total as f64).abs())
            .sum()
    };
    out.sort_by(|a, b| {
        b.1.cmp(&a.1)
            .then(far(&a.0, a.1).total_cmp(&far(&b.0, b.1)))
    });
    out
}
pub fn plans(
    want: &[usize],
    max_sets: usize,
    allowed: &dyn Fn(&[usize]) -> bool,
    limit: Duration,
) -> Vec<Plan> {
    let all: Vec<_> = ratios(want, max_sets)
        .into_iter()
        .filter(|r| allowed(&r.0))
        .collect();
    let mut s = Search {
        ratios: all,
        allowed,
        max_sets,
        best: usize::MAX / 4,
        slack: 3,
        end: Instant::now(),
        found: Vec::new(),
        ticks: 0,
        over: false,
    };
    let mut simple = Vec::new();
    for (k, &q) in want.iter().enumerate() {
        let one = |n: usize| {
            let mut r = vec![0; want.len()];
            r[k] = n;
            r
        };
        let Some(n) = (1..=max_sets.min(q))
            .rev()
            .find(|&n| allowed(&one(n)) && (q % n == 0 || allowed(&one(q % n))))
        else {
            simple.clear();
            break;
        };
        simple.push((one(n), q / n));
        if q % n > 0 {
            simple.push((one(q % n), 1));
        }
    }
    if !simple.is_empty() {
        let simple = Plan { markers: simple };
        s.best = simple.cost();
        s.found.push(simple);
    }
    for m in 1..=4 {
        s.end = Instant::now() + limit / 4;
        s.over = false;
        let cap = *want.iter().max().unwrap();
        s.go(want, m, cap, 0, &mut Vec::new());
    }
    let mut f = s.found;
    for p in &mut f {
        let mut m: Vec<(Ratio, usize)> = Vec::new();
        for (r, n) in p.markers.drain(..) {
            match m.iter_mut().find(|x| x.0 == r) {
                Some(x) => x.1 += n,
                None => m.push((r, n)),
            }
        }
        p.markers = m;
    }
    f.iter_mut()
        .for_each(|p| p.markers.sort_by(|a, b| b.1.cmp(&a.1).then(b.0.cmp(&a.0))));
    f.sort_by_key(|p| p.cost());
    f.dedup();
    let mut out: Vec<Plan> = Vec::new();
    for p in f {
        if !out.contains(&p) {
            out.push(p);
        }
        if out.len() >= 60 {
            break;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn last_marker_tries_more_layers_when_the_first_ratio_does_not_fit() {
        let mut search = Search {
            ratios: Vec::new(),
            allowed: &|ratio| ratio.iter().sum::<usize>() <= 6,
            max_sets: 12,
            best: 10,
            slack: 0,
            end: Instant::now(),
            found: Vec::new(),
            ticks: 0,
            over: false,
        };
        search.go(&[6, 6], 1, 6, 0, &mut Vec::new());
        assert_eq!(search.found.len(), 1);
        assert_eq!(search.found[0].markers, vec![(vec![3, 3], 2)]);
    }

    fn right(want: &[usize], p: &Plan, max: usize) {
        for (k, q) in want.iter().enumerate() {
            assert_eq!(p.markers.iter().map(|(r, n)| r[k] * n).sum::<usize>(), *q);
        }
        assert!(
            p.markers
                .iter()
                .all(|(r, n)| *n > 0 && r.iter().sum::<usize>() <= max)
        );
    }
    #[test]
    fn single_size_fallback_skips_rejected_remainders() {
        let found = plans(&[7], 3, &|r| r[0] != 1, Duration::from_millis(100));
        assert!(!found.is_empty());
        assert!(
            found
                .iter()
                .flat_map(|p| &p.markers)
                .all(|(r, _)| r[0] != 1)
        );
    }

    #[test]
    fn rejected_single_sizes_do_not_exclude_mixed_plans() {
        let allowed = |r: &[usize]| r[0] == r[1];
        let found = plans(&[3, 3], 4, &allowed, Duration::from_millis(100));
        assert!(!found.is_empty());
        assert!(
            found
                .iter()
                .flat_map(|p| &p.markers)
                .all(|(r, _)| allowed(r))
        );
    }

    #[test]
    fn every_plan_makes_exactly_the_order() {
        for want in [
            vec![245, 245, 190, 130],
            vec![485, 385, 265, 195],
            vec![105],
            vec![200, 275, 250, 200],
            vec![7, 1, 13],
            vec![1],
            vec![997, 3, 501, 77],
        ] {
            for max in [1, 2, 5, 12] {
                let all = plans(&want, max, &|_| true, Duration::from_millis(300));
                assert!(!all.is_empty());
                all.iter().for_each(|p| right(&want, p, max));
                println!(
                    "{want:?} max {max}: {} lớp {:?}",
                    all[0].plies(),
                    all[0].markers
                );
            }
        }
    }
}
