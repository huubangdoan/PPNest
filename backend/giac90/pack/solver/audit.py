"""Offline measurement for marker JSONs, both orientations allowed per piece."""

import csv, json, sys, os
from pathlib import Path
from collections import Counter, defaultdict
import shapely as sg
import numpy as np

root = Path(os.environ.get("R", Path(__file__).resolve().parent.parent / "bench"))


def write(d, file):
    with Path(file).open("w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=d[0])
        w.writeheader()
        w.writerows(d)


def audit(path, d):
    r = json.loads(path.read_bytes())
    d = dict(
        d,
        order={str(s): n for s, n in d["order"].items()},
        pieces=[dict(p, size=str(p["size"]), id=str(p["id"])) for p in d["pieces"]],
    )
    for p in r["placements"]:
        p["size"], p["piece_id"] = str(p["size"]), str(p["piece_id"])
    ref = {(p["size"], p["id"]): p for p in d["pieces"]}
    assert len(ref) == len(d["pieces"])
    quantities = {
        s: {n: p["quantity"] for (sz, n), p in ref.items() if sz == s and p["quantity"]}
        for s in d["order"]
    }
    areas = {
        s: sum(q * sg.Polygon(ref[s, n]["vertices"]).area for n, q in counts.items())
        for s, counts in quantities.items()
    }
    pieces = r["placements"]
    ids = [m["marker_id"] for m in r["markers"]]
    assert len(set(ids)) == len(ids) and set(ids) == {p["marker_id"] for p in pieces}
    order = Counter()
    markers = []
    w = d["W"]
    for m in r["markers"]:
        k = m["marker_id"]
        h = sum(m["spreads"])
        assert h > 0 and all(type(t) == int and t > 0 for t in m["spreads"])
        sets = defaultdict(Counter)
        sizes = {}
        geoms = []
        angles = defaultdict(set)
        for z in pieces:
            if z["marker_id"] != k:
                continue
            si = z["set_id"]
            s, n = z["size"], z["piece_id"]
            assert sizes.setdefault(si, s) == s
            sets[si][n] += 1
            vin = np.array(ref[s, n]["vertices"])
            vout = np.array(z["vertices"])
            assert vin.shape == vout.shape
            g = [
                a
                for a in (1, -1)
                if abs((vout - vout[0]) - a * (vin - vin[0])).max() <= 0.00001
            ]
            assert len(g) == 1
            angles[si].add(g[0])
            geom = sg.Polygon(vout)
            if not sg.Polygon(vin).is_valid:
                geom = sg.make_valid(geom)  # The order's own outline touches itself.
            geoms.append(geom)
            assert geom.is_valid and geom.area > 0, (
                path,
                k,
                n,
                sg.is_valid_reason(geom),
            )
        assert all(dict(sets[si]) == quantities[s] for si, s in sizes.items())
        xmin, ymin, xmax, ymax = sg.total_bounds(geoms)
        assert xmin >= -0.01 and ymin >= -0.01 and ymax <= w + 0.01
        t = sg.STRtree(geoms)
        a, b = t.query(geoms, predicate="intersects")
        a, b = a[a < b], b[a < b]
        if len(a):
            both = sg.intersection(np.take(geoms, a), np.take(geoms, b))
            assert sg.area(both).max() == 0, (path, k, sg.area(both).max())
        cnt = Counter(sizes.values())
        for s, c in cnt.items():
            order[s] += c * h
        area = sum(areas[s] * v for s, v in cnt.items())
        markers.append(
            dict(
                file=path.stem,
                marker=k,
                ratio="/".join(str(cnt[s]) for s in d["order"]),
                layers=h,
                sets=len(sizes),
                pieces=len(geoms),
                mixed_sets=sum(len(v) > 1 for v in angles.values()),
                L_mm=xmax,
                U=area * 100 / (w * xmax),
                L_88_mm=area / (w * 0.88),
                cloth_m2=w * xmax * h / 1e6,
                gap88_m2=(w * xmax - area / 0.88) * h / 1e6,
            )
        )
    assert dict(order) == {s: v for s, v in d["order"].items() if v}
    A = sum(areas[s] * q for s, q in order.items()) / 1e6
    C = sum(r["cloth_m2"] for r in markers)
    return dict(
        file=path.stem,
        W=w,
        area_m2=A,
        used_m2=C,
        used_m=C * 1000 / w,
        U=100 * A / C,
        limit88_m=A / 0.88 * 1000 / w,
        excess_m=(C - A / 0.88) * 1000 / w,
        excess_m2=C - A / 0.88,
        max_L_mm=max(m["L_mm"] for m in markers),
        max_sets=max(m["sets"] for m in markers),
        max_layers=max(m["layers"] for m in markers),
    ), markers


def total(a):
    A = sum(t["area_m2"] for t in a)
    C = sum(t["used_m2"] for t in a)
    print(
        len(a),
        "above88",
        sum(t["U"] >= 88 for t in a),
        "area",
        A,
        "cloth",
        C,
        "U",
        100 * A / C,
        "short_m2",
        C - A / 0.88,
        "short_pct",
        100 * (1 - A / C / 0.88),
    )


if __name__ == "__main__":
    inp = Path(sys.argv[1]) if len(sys.argv) > 1 else root / "ket-qua"
    pre = sys.argv[2] if len(sys.argv) > 2 else "raw"
    files = []
    marks = []
    for path in sorted(inp.glob("*.json")):
        x, y = audit(path, json.loads((root / "data" / path.name).read_text()))
        files.append(x)
        marks.extend(y)
        print(
            x["file"],
            *(
                round(x[k], 3)
                for k in (
                    "U",
                    "used_m",
                    "limit88_m",
                    "excess_m",
                    "excess_m2",
                    "max_L_mm",
                )
            ),
            "main",
            round(y[0]["U"], 3),
            y[0]["layers"],
            y[0]["ratio"],
            "mixed",
            sum(m["mixed_sets"] for m in y),
        )
    write(files, pre + "-files.csv")
    write(marks, pre + "-markers.csv")
    total(files)
    total([t for t in files if t["file"] != "dev3-105-pcs"])
    print(
        "markers",
        len(marks),
        "pieces",
        sum(t["pieces"] for t in marks),
        "mixed",
        sum(t["mixed_sets"] for t in marks),
    )
