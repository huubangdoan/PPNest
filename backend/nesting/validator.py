"""Independent output checker. numpy only: must not import shapely, geometry or placer."""

import json
import sys
from collections import Counter
from dataclasses import dataclass

import numpy as np

from nesting.instance import Instance, load_instance

EPS = 1e-6  # contest checker's vertex-fit tolerance, independent of `tol`
ROUND = 1e-9  # slack for the 9-decimal rounding of the output


@dataclass
class Report:
    valid: bool  # file readable and schema-correct
    n: int  # complete sets not in bad_sets
    bad_sets: set
    errors: list
    wa: float
    utilization: float


def _pt_seg_dist(pts, segs_a, segs_b):
    """Min distance from any of pts (p,2) to any segment a->b (s,2)."""
    ab = segs_b - segs_a
    ap = pts[:, None, :] - segs_a[None]
    denom = np.maximum((ab * ab).sum(1), 1e-300)
    t = np.clip((ap * ab[None]).sum(2) / denom, 0.0, 1.0)
    d = ap - t[..., None] * ab[None]
    return float(np.sqrt((d * d).sum(2)).min())


def _inside(p, poly):
    x, y = p
    x0, y0 = poly[:, 0], poly[:, 1]
    x1, y1 = np.roll(x0, -1), np.roll(y0, -1)
    straddle = (y0 > y) != (y1 > y)
    with np.errstate(divide="ignore", invalid="ignore"):
        xc = x0 + (y - y0) * (x1 - x0) / (y1 - y0)
    return bool(np.count_nonzero(straddle & (x < xc)) % 2)


def _cross(a0, a1, b0, b1):
    """True if any segment a0->a1 properly crosses any segment b0->b1."""
    a0, a1, b0, b1 = a0[:, None], a1[:, None], b0[None], b1[None]

    def orient(p, q, r):
        return (q[..., 0] - p[..., 0]) * (r[..., 1] - p[..., 1]) - (
            q[..., 1] - p[..., 1]
        ) * (r[..., 0] - p[..., 0])

    return bool(
        (
            (orient(a0, a1, b0) * orient(a0, a1, b1) < 0)
            & (orient(b0, b1, a0) * orient(b0, b1, a1) < 0)
        ).any()
    )


def _poly_poly(a, b, gap):
    """Distance between polygons, exact when below `gap`; otherwise only guaranteed >= gap."""
    d = np.inf
    for p, q in ((a, b), (b, a)):  # vertices of p near q against the edges of q near p
        lo, hi = p.min(0) - gap, p.max(0) + gap
        q0, q1 = q, np.roll(q, -1, 0)
        e = (np.minimum(q0, q1) <= hi).all(1) & (np.maximum(q0, q1) >= lo).all(1)
        pts = p[((p >= q.min(0) - gap) & (p <= q.max(0) + gap)).all(1)]
        if e.any() and len(pts):
            d = min(d, _pt_seg_dist(pts, q0[e], q1[e]))
    if d < gap:
        return d
    lo, hi = np.maximum(a.min(0), b.min(0)), np.minimum(a.max(0), b.max(0))
    if (lo <= hi).all():  # crossing edges must both pass through the common bbox

        def part(p):
            p0, p1 = p, np.roll(p, -1, 0)
            e = (np.minimum(p0, p1) <= hi).all(1) & (np.maximum(p0, p1) >= lo).all(1)
            return p0[e], p1[e]

        (a0, a1), (b0, b1) = part(a), part(b)
        if len(a0) and len(b0) and _cross(a0, a1, b0, b1):
            return 0.0
    if _inside(a[0], b) or _inside(b[0], a):
        return 0.0
    return d


def _distance(s, t, gap):
    """Gap between shapes: ('c', center, r) or ('p', vertices); exact only when below `gap`."""
    if s[0] == "c" and t[0] == "c":
        return max(0.0, float(np.hypot(*(s[1] - t[1]))) - s[2] - t[2])
    if s[0] == "c" or t[0] == "c":
        c, p = (s, t) if s[0] == "c" else (t, s)
        if _inside(c[1], p[1]):
            return 0.0
        return max(0.0, _pt_seg_dist(c[1][None], p[1], np.roll(p[1], -1, 0)) - c[2])
    return _poly_poly(s[1], t[1], gap)


def _bbox(s, margin):
    if s[0] == "c":
        return np.array([*(s[1] - s[2] - margin), *(s[1] + s[2] + margin)])
    return np.array([*(s[1].min(0) - margin), *(s[1].max(0) + margin)])


def _fit(sub, src, tol):
    """Rigid (rotation + translation, no flip) fit of src onto sub, as the contest checker does.
    Returns the fitted vertices, or None if any vertex is off by more than tol."""
    cs, cp = sub.mean(0), src.mean(0)
    zs = (sub - cs) @ [1, 1j]
    zp = (src - cp) @ [1, 1j]
    w = np.vdot(zp, zs)
    r = w / abs(w) if abs(w) > 1e-12 else 1.0
    fit = r * zp
    fitted = np.stack([fit.real, fit.imag], 1) + cs
    return fitted if np.abs(fitted - sub).max() <= tol else None


def validate(
    inst: Instance, out: dict, min_gap: float = 1.0, tol: float = 1e-6
) -> Report:
    L, W = inst.L, inst.W
    types = {p.id: p for p in inst.pieces}
    errors, bad = [], set()

    def fail(msg):
        errors.append(msg)
        return Report(False, 0, set(), errors, L * W, 0.0)

    items = out.get("placements") if isinstance(out, dict) else None
    if not isinstance(items, list):
        return fail("no placements list")
    shapes = []  # (index, set_id, piece_id, shape)
    for i, it in enumerate(items):
        sid = it.get("set_id") if isinstance(it, dict) else None
        if (
            not isinstance(sid, int)
            or isinstance(sid, bool)
            or not isinstance(it.get("piece_id"), str)
        ):
            return fail(f"placement {i}: bad set_id/piece_id")
        pid = it["piece_id"]
        pt = types.get(pid)
        try:
            if pt is None:
                raise ValueError("unknown piece_id")
            if pt.vertices is None:
                c = np.array(it["center"], dtype=float)
                if c.shape != (2,) or "vertices" in it:
                    raise ValueError("circle needs only center")
                m = tol + ROUND
                if not (
                    -m <= c[0] - pt.radius
                    and c[0] + pt.radius <= L + m
                    and -m <= c[1] - pt.radius
                    and c[1] + pt.radius <= W + m
                ):
                    raise ValueError("outside the sheet")
                shapes.append((i, sid, pid, ("c", c, float(pt.radius))))
            else:
                v = np.array(it["vertices"], dtype=float)
                if (
                    "center" in it
                    or v.shape != (len(pt.vertices), 2)
                    or not np.isfinite(v).all()
                ):
                    raise ValueError("wrong vertex count")
                fitted = _fit(v, np.array(pt.vertices), EPS)
                if fitted is None:
                    raise ValueError(
                        "shape differs from input (flip, order, resize or rotation)"
                    )
                if (fitted.min(0) < -tol - ROUND).any() or (
                    fitted.max(0) > [L + tol + ROUND, W + tol + ROUND]
                ).any():
                    raise ValueError("outside the sheet")
                shapes.append((i, sid, pid, ("p", fitted)))
        except (ValueError, TypeError, KeyError) as e:
            bad.add(sid)
            errors.append(f"placement {i} ({pid}, set {sid}): {e}")

    boxes = np.array([_bbox(s[3], min_gap) for s in shapes]).reshape(-1, 4)
    by_x = np.argsort(boxes[:, 0], kind="stable")  # sweep over x: only boxes starting inside [xmin, xmax]
    xmins = boxes[by_x, 0]
    for pos, a in enumerate(by_x):
        stop = np.searchsorted(xmins, boxes[a, 2], side="right")
        cand = by_x[pos + 1 : stop]
        hit = cand[(boxes[cand, 1] <= boxes[a, 3]) & (boxes[cand, 3] >= boxes[a, 1])]
        for b in hit:
            d = _distance(shapes[a][3], shapes[b][3], min_gap)
            if d < min_gap - tol:
                bad |= {shapes[a][1], shapes[b][1]}
                errors.append(
                    f"gap {d:.6f} < {min_gap} between placement {shapes[a][0]} ({shapes[a][2]}, set {shapes[a][1]})"
                    f" and {shapes[b][0]} ({shapes[b][2]}, set {shapes[b][1]})"
                )

    want = {p.id: p.quantity for p in inst.pieces}
    have = {}
    for it in items:
        have.setdefault(it["set_id"], Counter())[it["piece_id"]] += 1
    complete = {s for s, c in have.items() if dict(c) == want}
    for s in set(have) - complete:
        if s not in bad:
            bad.add(s)
            errors.append(f"set {s} does not contain exactly the required pieces")
    n = len(complete - bad)
    return Report(
        True, n, bad, errors, L * W - n * inst.set_area, n * inst.set_area / (L * W)
    )


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    strict = "--strict" in argv
    paths = [a for a in argv if a != "--strict"]
    inst = load_instance(paths[0])
    with open(paths[1]) as f:
        rep = validate(inst, json.load(f), min_gap=1.05 if strict else 1.0)
    print(
        json.dumps(
            {
                **rep.__dict__,
                "bad_sets": sorted(rep.bad_sets),
                "errors": rep.errors[:20],
            }
        )
    )
    return 0 if rep.valid and not rep.bad_sets else 1


if __name__ == "__main__":
    sys.exit(main())
