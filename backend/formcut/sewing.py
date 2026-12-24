"""Make both sides of every seam equally long."""

import numpy as np

from formcut.geometry import edges

def lengths(panels):
    return {(k, i): float(np.linalg.norm(np.diff(c, axis=0), axis=1).sum()) for k, p in panels.items() for i, c in enumerate(edges(p, 1))}

def ends(row):
    return [(x['panel'], x['edge']) for x in row[:2]]

def match(panels, stitches, ratios, steps=25):
    """Move corners as little as possible until length(a) = ratio * length(b) on every seam.

 Curves are stored relative to their chord, so an edge length is a constant times
 the chord and each seam is one equation on the corner positions.
 """
    at = {}
    x = []
    for k, p in panels.items():
        for i, v in enumerate(p['vertices']):
            at[k, i] = len(x)
            x.append(v)
    x = np.array(x, float)
    n = len(x)
    L = lengths(panels)
    chord = {}
    scale = {}
    for k, p in panels.items():
        for i, e in enumerate(p['edges']):
            a, b = [at[k, j] for j in e['endpoints']]
            chord[k, i] = (a, b)
            scale[k, i] = L[k, i] / max(np.linalg.norm(x[b] - x[a]), 1e-09)
    H = np.eye(n) * 0.001
    for a, b in chord.values():
        w = 1 / max(np.linalg.norm(x[b] - x[a]), 1.0)
        H[a, a] += w
        H[b, b] += w
        H[a, b] -= w
        H[b, a] -= w
    inv = np.kron(np.linalg.inv(H), np.eye(2))
    start = x.ravel().copy()
    y = start.copy()
    for _ in range(steps):
        q = y.reshape(-1, 2)
        J = np.zeros((len(stitches), 2 * n))
        r = np.zeros(len(stitches))
        for m, (row, ratio) in enumerate(zip(stitches, ratios)):
            for e, s in zip(ends(row), (1.0, -ratio)):
                a, b = chord[e]
                d = q[b] - q[a]
                l = max(np.linalg.norm(d), 1e-09)
                r[m] += s * scale[e] * l
                g = s * scale[e] * d / l
                J[m, 2 * b:2 * b + 2] += g
                J[m, 2 * a:2 * a + 2] -= g
        if np.abs(r).max(initial=0) < 0.0001:
            break
        A = J @ inv @ J.T
        rhs = r - J @ (y - start)
        y = start - inv @ J.T @ np.linalg.lstsq(A + 1e-09 * np.eye(len(A)), rhs, rcond=None)[0]
    q = y.reshape(-1, 2)
    for (k, i), j in at.items():
        panels[k]['vertices'][i] = q[j].tolist()
    return panels

def crosses(outline):
    """True when a cut outline intersects itself."""
    a = outline
    b = np.roll(a, -1, 0)
    n = len(a)

    def side(p, q, r):
        return (q[..., 0] - p[..., 0]) * (r[..., 1] - p[..., 1]) - (q[..., 1] - p[..., 1]) * (r[..., 0] - p[..., 0])
    i, j = np.triu_indices(n, 2)
    keep = ~((i == 0) & (j == n - 1))
    i, j = (i[keep], j[keep])
    return bool(((side(a[i], b[i], a[j]) * side(a[i], b[i], b[j]) < -1e-09) & (side(a[j], b[j], a[i]) * side(a[j], b[j], b[i]) < -1e-09)).any())

def audit(draft, ratios):
    """List of reasons a draft cannot be sewn. Empty means every seam closes."""
    from formcut.fitting import inspect
    panels = draft['pattern']['panels']
    stitches = draft['pattern']['stitches']
    L = lengths(panels)
    bad = []
    unit = 1000 / draft['properties']['units_in_meter']
    gap = [abs(L[a] - r * L[b]) * unit for (a, b), r in zip(map(ends, stitches), ratios)]
    if max(gap, default=0) > 1:
        bad.append('length')
    used = [e for s in stitches for e in ends(s)]
    if len(used) != len(set(used)):
        bad.append('edge reused')
    if any((((k, i) in used) == bool(e.get('opening')) for k, p in panels.items() for i, e in enumerate(p['edges']))):
        bad.append('edge neither sewn nor open')
    if any((crosses(np.vstack([c[:-1] for c in edges(p, 1)])) for p in panels.values())):
        bad.append('outline')
    bad += inspect(draft)[1]['issues']
    return (bad, max(gap, default=0.0))
