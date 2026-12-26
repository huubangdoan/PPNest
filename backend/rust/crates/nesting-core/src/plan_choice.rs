use std::collections::BTreeMap;

const ARTIFICIAL_COST: f64 = 1e9;
const PRICE_TOLERANCE: f64 = 1e-7;
const MAX_PIVOTS: usize = 2000;
const MAX_REMAINDER_STATES: usize = 400_000;
const MARKER_PENALTY_SHARE: f64 = 0.0001;

#[derive(Clone, Debug)]
pub struct MarkerOption {
    pub counts: Vec<usize>,
    pub length: f64,
}

pub type LayerPlan = BTreeMap<usize, usize>;

pub struct Relaxation {
    pub prices: Vec<f64>,
    layers: Vec<(usize, f64)>,
}

fn dot(prices: &[f64], counts: &[usize]) -> f64 {
    prices.iter().zip(counts).map(|(p, &c)| p * c as f64).sum()
}

pub fn relax(options: &[MarkerOption], order: &[usize]) -> Relaxation {
    let sizes = order.len();
    let mut basis: Vec<Option<usize>> = vec![None; sizes];
    let mut costs = vec![ARTIFICIAL_COST; sizes];
    let mut inverse: Vec<Vec<f64>> = (0..sizes)
        .map(|r| (0..sizes).map(|c| f64::from(u8::from(r == c))).collect())
        .collect();
    let mut amounts: Vec<f64> = order.iter().map(|&q| q as f64).collect();
    let mut prices = vec![0.0; sizes];
    for _ in 0..MAX_PIVOTS {
        for (c, price) in prices.iter_mut().enumerate() {
            *price = (0..sizes).map(|r| costs[r] * inverse[r][c]).sum();
        }
        let entering = options
            .iter()
            .enumerate()
            .map(|(i, o)| (i, o.length - dot(&prices, &o.counts)))
            .min_by(|a, b| a.1.total_cmp(&b.1))
            .filter(|&(i, reduced)| reduced < -PRICE_TOLERANCE * options[i].length);
        let Some((entering, _)) = entering else { break };
        let direction: Vec<f64> = inverse
            .iter()
            .map(|row| dot(row, &options[entering].counts))
            .collect();
        let leaving = (0..sizes)
            .filter(|&r| direction[r] > 1e-9)
            .min_by(|&a, &b| {
                (amounts[a] / direction[a]).total_cmp(&(amounts[b] / direction[b]))
            });
        let Some(leaving) = leaving else { break };
        let step = amounts[leaving] / direction[leaving];
        let pivot_row: Vec<f64> = inverse[leaving]
            .iter()
            .map(|v| v / direction[leaving])
            .collect();
        for r in 0..sizes {
            if r == leaving {
                continue;
            }
            amounts[r] = (amounts[r] - step * direction[r]).max(0.0);
            for c in 0..sizes {
                inverse[r][c] -= direction[r] * pivot_row[c];
            }
        }
        inverse[leaving] = pivot_row;
        amounts[leaving] = step;
        basis[leaving] = Some(entering);
        costs[leaving] = options[entering].length;
    }
    let layers = basis
        .iter()
        .zip(&amounts)
        .filter_map(|(option, &amount)| option.map(|index| (index, amount)))
        .collect();
    Relaxation { prices, layers }
}

fn cover_remainder(options: &[MarkerOption], remainder: &[usize]) -> Option<LayerPlan> {
    let mut strides = Vec::with_capacity(remainder.len());
    let mut states = 1usize;
    for &r in remainder {
        strides.push(states);
        states = states.checked_mul(r + 1)?;
        if states > MAX_REMAINDER_STATES {
            return None;
        }
    }
    let mut best = vec![(f64::INFINITY, usize::MAX); states];
    best[0].0 = 0.0;
    for state in 1..states {
        for (index, option) in options.iter().enumerate() {
            let fits = option.counts.iter().enumerate().all(|(size, &count)| {
                count <= state / strides[size] % (remainder[size] + 1)
            });
            if !fits {
                continue;
            }
            let used: usize = option.counts.iter().zip(&strides).map(|(c, s)| c * s).sum();
            let cost = best[state - used].0 + option.length;
            if cost < best[state].0 {
                best[state] = (cost, index);
            }
        }
    }
    let mut layers = LayerPlan::new();
    let mut state = states - 1;
    while state > 0 {
        let index = best[state].1;
        let option = options.get(index)?;
        *layers.entry(index).or_default() += 1;
        state -= option
            .counts
            .iter()
            .zip(&strides)
            .map(|(c, s)| c * s)
            .sum::<usize>();
    }
    Some(layers)
}

pub fn fabric_length(options: &[MarkerOption], layers: &LayerPlan) -> f64 {
    layers
        .iter()
        .map(|(&index, &count)| options[index].length * count as f64)
        .sum()
}

pub fn choose_layers(options: &[MarkerOption], order: &[usize]) -> Option<LayerPlan> {
    let relaxed = relax(options, order);
    let mut best: Option<(f64, LayerPlan)> = None;
    for reduction in [0usize, 1, 2, 4] {
        let mut layers = LayerPlan::new();
        let mut remainder = order.to_vec();
        for &(index, amount) in &relaxed.layers {
            let count = ((amount + 1e-6).floor() as usize).saturating_sub(reduction);
            if count == 0 {
                continue;
            }
            for (left, per_layer) in remainder.iter_mut().zip(&options[index].counts) {
                *left = left.saturating_sub(per_layer * count);
            }
            *layers.entry(index).or_default() += count;
        }
        let Some(extra) = cover_remainder(options, &remainder) else {
            continue;
        };
        for (index, count) in extra {
            *layers.entry(index).or_default() += count;
        }
        let length = fabric_length(options, &layers);
        let score = length * (1.0 + MARKER_PENALTY_SHARE * layers.len() as f64);
        if best.as_ref().is_none_or(|(s, _)| score < *s) {
            best = Some((score, layers));
        }
    }
    best.map(|(_, layers)| layers)
}

pub fn staircase_steps(order: &[usize], max_sets: usize) -> Vec<(Vec<usize>, usize)> {
    let mut remaining = order.to_vec();
    let mut steps = Vec::new();
    while remaining.iter().any(|&r| r > 0) {
        let mut open: Vec<usize> = (0..order.len()).filter(|&s| remaining[s] > 0).collect();
        open.sort_by_key(|&s| std::cmp::Reverse(remaining[s]));
        open.truncate(max_sets.max(1));
        let count = open.iter().map(|&s| remaining[s]).min().unwrap_or(0);
        let mut counts = vec![0; order.len()];
        for &size in &open {
            counts[size] = 1;
            remaining[size] -= count;
        }
        steps.push((counts, count));
    }
    steps
}

pub fn size_ladder(order: &[usize], max_sets: usize) -> Vec<Vec<usize>> {
    let mut counts = vec![0usize; order.len()];
    let mut ladder = Vec::new();
    for _ in 0..max_sets {
        let next = (0..order.len())
            .filter(|&size| counts[size] < order[size])
            .min_by(|&a, &b| {
                let need = |size: usize| order[size] as f64 / (2 * counts[size] + 1) as f64;
                need(b).total_cmp(&need(a))
            });
        let Some(next) = next else { break };
        counts[next] += 1;
        ladder.push(counts.clone());
    }
    ladder
}

pub fn split_layers(layers: usize, max_layers: usize) -> Vec<usize> {
    let tables = layers.div_ceil(max_layers.max(1)).max(1);
    let base = layers / tables;
    let extra = layers % tables;
    (0..tables).map(|t| base + usize::from(t < extra)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn option(counts: &[usize], length: f64) -> MarkerOption {
        MarkerOption { counts: counts.to_vec(), length }
    }

    fn produced(options: &[MarkerOption], layers: &LayerPlan, sizes: usize) -> Vec<usize> {
        (0..sizes)
            .map(|s| layers.iter().map(|(&i, &n)| options[i].counts[s] * n).sum())
            .collect()
    }

    #[test]
    fn chosen_layers_match_the_order_exactly() {
        let options = [
            option(&[1, 0, 0], 10.0),
            option(&[0, 1, 0], 11.0),
            option(&[0, 0, 1], 12.0),
            option(&[2, 1, 0], 27.0),
            option(&[1, 1, 1], 29.0),
            option(&[0, 2, 2], 40.0),
        ];
        for order in [[7, 13, 5], [101, 57, 33], [1, 0, 9], [3, 200, 1]] {
            let layers = choose_layers(&options, &order).unwrap();
            assert_eq!(produced(&options, &layers, 3), order);
        }
    }

    #[test]
    fn missing_size_has_no_plan() {
        assert!(choose_layers(&[option(&[1, 0], 10.0)], &[4, 4]).is_none());
    }

    #[test]
    fn staircase_matches_the_order() {
        let order = [245, 245, 190, 130];
        for max_sets in 1..=4 {
            let steps = staircase_steps(&order, max_sets);
            for (size, &wanted) in order.iter().enumerate() {
                assert_eq!(steps.iter().map(|(c, n)| c[size] * n).sum::<usize>(), wanted);
            }
            assert!(steps.iter().all(|(c, _)| c.iter().sum::<usize>() <= max_sets));
        }
    }

    #[test]
    fn ladder_adds_one_set_at_a_time_and_follows_the_order() {
        let order = [200, 400, 200, 0];
        let ladder = size_ladder(&order, 8);
        assert_eq!(ladder.len(), 8);
        for (index, counts) in ladder.iter().enumerate() {
            assert_eq!(counts.iter().sum::<usize>(), index + 1);
        }
        assert_eq!(ladder[7], vec![2, 4, 2, 0]);
        assert_eq!(size_ladder(&[1, 2], 9).last(), Some(&vec![1, 2]));
    }

    #[test]
    fn layers_split_within_the_limit() {
        assert_eq!(split_layers(100, 80), vec![50, 50]);
        assert_eq!(split_layers(80, 80), vec![80]);
        assert_eq!(split_layers(7, 3), vec![3, 2, 2]);
    }
}
