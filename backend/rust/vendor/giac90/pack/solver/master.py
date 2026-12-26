"""Exact layer counts for one order and a finite set of geometric layouts."""

from collections import Counter
import json
import numpy as np
from scipy.optimize import milp, Bounds, LinearConstraint

sizes = ("S", "M", "L", "XL")


def ratio(placements):
    counts = Counter({p["set_id"]: p["size"] for p in placements}.values())
    return tuple(counts[s] for s in sizes)


def plan(pool, target, exclude=(), limit=None):
    """Return the shortest plan with a new vector of layer counts by mix.

    After `limit` seconds the best plan found so far is returned."""
    best = {}
    for item in pool:
        if item[0] not in best or item[1] < best[item[0]][1]:
            best[item[0]] = item
    cand = list(best.values())
    if not cand:
        return None
    q = np.array(target, dtype=int)
    mat = np.array([r[0] for r in cand]).T
    limits = np.array([min(a // b for a, b in zip(q, c[0]) if b) for c in cand])
    n = len(cand)
    count = sum(len(sol) for sol in exclude)
    obj = np.r_[[r[1] for r in cand], np.zeros(count)]
    bounds = Bounds(0, np.r_[limits, np.ones(count)])
    constraints = [LinearConstraint(np.pad(mat, ((0, 0), (0, count))), q, q)]
    # Distinct exact-demand plans must reduce at least one positive count
    # in every forbidden plan. Every column produces at least one product.
    idx = {c[0]: i for i, c in enumerate(cand)}
    start = n
    for sol in exclude:
        a = np.zeros((len(sol) + 1, n + count))
        ub = np.zeros(len(sol) + 1)
        for row, (c, x) in enumerate(sol):
            i = idx[c[0]]
            a[row, i] = 1
            a[row, start + row] = limits[i] - x + 1
            ub[row] = limits[i]
        a[-1, start : start + len(sol)] = -1
        ub[-1] = -1
        constraints.append(LinearConstraint(a, -np.inf, ub))
        start += len(sol)
    ans = milp(
        obj,
        integrality=np.ones(n + count),
        bounds=bounds,
        constraints=constraints,
        options={"mip_rel_gap": 0} | ({"time_limit": limit} if limit else {}),
    )
    if ans.status == 2:
        return None
    if ans.x is None:
        alone = {r[0].index(1): r[1] for r in cand if sum(r[0]) == 1}
        if exclude or not all(i in alone for i, a in enumerate(q) if a):
            raise RuntimeError(ans.message)
        # Out of time without a plan: take the layouts that save most against single sets, as often as they
        # fit. The single sets come last and cut the rest, so the order is always complete.
        left, sol = q.copy(), []
        for c in sorted(cand, key=lambda c: (c[1] / sum(alone[i] * a for i, a in enumerate(c[0]) if a), sum(c[0]) == 1)):
            x = min(left[i] // a for i, a in enumerate(c[0]) if a)
            if x and (sum(c[0]) == 1 or c[1] < sum(alone[i] * a for i, a in enumerate(c[0]) if a)):
                sol.append((c, int(x)))
                left -= x * np.array(c[0])
        return sol
    nums = np.rint(ans.x[:n]).astype(int)
    if not (mat @ nums == q).all() or (nums < 0).any():
        raise RuntimeError("Layer count mismatch")
    return [(c, int(x)) for c, x in zip(cand, nums) if x]


def alternatives(pool, target, count=3):
    sols = []
    while len(sols) < count:
        sol = plan(pool, target, sols)
        if not sol:
            break
        sols.append(sol)
    return sols


def export(sol, h):
    out = dict(markers=[], placements=[])
    for k, ((r, length, src, p), n) in enumerate(sol, 1):
        a, b = divmod(n, h)
        out["markers"].append(dict(marker_id=k, spreads=[h] * a + ([b] if b else [])))
        out["placements"].extend(dict(v, marker_id=k) for v in p)
    return out


def loadcand(path, d):
    from audit import audit

    raw = json.loads(path.read_text())
    if len(raw["markers"]) != 1 or raw["markers"][0]["spreads"] != [1]:
        raise ValueError("Expected a single layer of a single marker")
    p = raw["placements"]
    r = ratio(p)
    if not sum(r):
        raise ValueError("No requested sizes")
    _, m = audit(path, dict(d, order={s: n for s, n in zip(sizes, r) if n}))
    return (r, m[0]["L_mm"], str(path), p)
