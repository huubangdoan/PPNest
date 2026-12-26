pub type V = [f64; 2];
fn sub(a: V, b: V) -> V {
    [a[0] - b[0], a[1] - b[1]]
}

fn dot(a: V, b: V) -> f64 {
    a[0] * b[0] + a[1] * b[1]
}

fn cross(a: V, b: V) -> f64 {
    a[0] * b[1] - a[1] * b[0]
}

fn convex(p: &[V]) -> bool {
    let n = p.len();
    (0..n).all(|i| {
        let (a, b) = (
            sub(p[(i + 1) % n], p[i]),
            sub(p[(i + 2) % n], p[(i + 1) % n]),
        );
        cross(a, b) >= -1e-9 * dot(a, a).sqrt() * dot(b, b).sqrt()
    })
}

/// Triangles of a simple counterclockwise outline, by cutting off ears. None if it is not simple.
fn triangles(outline: &[V]) -> Option<Vec<[usize; 3]>> {
    let mut left: Vec<usize> = (0..outline.len()).collect();
    let mut out = Vec::new();
    while left.len() > 3 {
        let n = left.len();
        let corner = |i: usize| [left[(i + n - 1) % n], left[i], left[(i + 1) % n]];
        // Of all ears the one with the widest smallest angle, against slivers.
        let ear = (0..n)
            .filter_map(|i| {
                let t = corner(i);
                let [a, b, c] = t.map(|k| outline[k]);
                let area = cross(sub(b, a), sub(c, a));
                let clear = area > 0.0
                    && left.iter().filter(|k| !t.contains(k)).all(|&k| {
                        let p = outline[k];
                        cross(sub(b, a), sub(p, a)) < 0.0
                            || cross(sub(c, b), sub(p, b)) < 0.0
                            || cross(sub(a, c), sub(p, c)) < 0.0
                    });
                let longest = [sub(b, a), sub(c, b), sub(a, c)]
                    .map(|e| dot(e, e))
                    .into_iter()
                    .fold(0.0, f64::max);
                clear.then_some((area / longest, i, t))
            })
            .max_by(|a, b| a.0.total_cmp(&b.0));
        let (_, i, t) = ear?;
        out.push(t);
        left.remove(i);
    }
    out.push([left[0], left[1], left[2]]);
    Some(out)
}

/// Convex parts of a simple counterclockwise outline: triangles, joined while they stay convex.
pub fn convex_parts(outline: &[V]) -> Option<Vec<Vec<V>>> {
    if outline.len() < 3 {
        return None;
    }
    if convex(outline) {
        return Some(vec![outline.to_vec()]);
    }
    let mut parts: Vec<Vec<usize>> = triangles(outline)?
        .into_iter()
        .map(|t| t.to_vec())
        .collect();
    let mut k = 0;
    while k < parts.len() {
        let joined = (k + 1..parts.len()).find_map(|j| {
            let (a, b) = (&parts[k], &parts[j]);
            let (i, e) = (0..a.len()).find_map(|i| {
                let (u, v) = (a[i], a[(i + 1) % a.len()]);
                (0..b.len())
                    .find(|&e| b[e] == v && b[(e + 1) % b.len()] == u)
                    .map(|e| (i, e))
            })?;
            // Around `a` from the shared edge's end to its start, then around `b` likewise.
            let mut all: Vec<usize> = (1..=a.len()).map(|s| a[(i + s) % a.len()]).collect();
            all.extend((2..b.len()).map(|s| b[(e + s) % b.len()]));
            convex(&all.iter().map(|&q| outline[q]).collect::<Vec<_>>()).then_some((j, all))
        });
        match joined {
            Some((j, all)) => {
                parts[k] = all;
                parts.remove(j);
            }
            None => k += 1,
        }
    }
    Some(
        parts
            .into_iter()
            .map(|p| p.into_iter().map(|q| outline[q]).collect())
            .collect(),
    )
}
