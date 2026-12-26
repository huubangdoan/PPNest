"""Join two whole markers in either orientation, keeping the kit ids disjoint."""

from itertools import combinations_with_replacement


def join(a, b, width, flip):
    out = []
    for j, group in enumerate([a, b]):
        off = max((x for p in out for x, y in p["vertices"]), default=-0.02) + 0.02
        length = max(x for p in group for x, y in p["vertices"])
        ids = {
            k: i + 1 + len({p["set_id"] for p in out})
            for i, k in enumerate(sorted({p["set_id"] for p in group}))
        }
        for p in group:
            vertices = [
                (
                    round(off + (length - x if flip[j] else x), 6),
                    round(width - y if flip[j] else y, 6),
                )
                for x, y in p["vertices"]
            ]
            out.append(dict(p, marker_id=1, set_id=ids[p["set_id"]], vertices=vertices))
    return dict(markers=[dict(marker_id=1, spreads=[1])], placements=out)


def partners(solution, k, length, demand, minimum=1):
    """Rank by potential uses of the seam. Rotating the whole result by 180 degrees is redundant."""
    result = []
    for (i, (a, h)), (j, (b, g)) in combinations_with_replacement(
        enumerate(solution), 2
    ):
        slots = h // 2 if i == j else min(h, g)
        r = tuple(x + y for x, y in zip(a[0], b[0]))
        if (
            min(h, g) < minimum
            or slots < 1
            or sum(r) > k
            or any(x > q for x, q in zip(r, demand))
        ):
            continue
        if a[1] + b[1] > length * 1.05:
            continue
        for t in [0, 1, 2] if i == j else [0, 1, 2, 3]:
            result.append((slots, t, i, j, a, b))
    result.sort(key=lambda v: (-v[0], v[1], v[2], v[3]))
    return result
