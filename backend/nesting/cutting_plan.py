import json
import math
import sys
from collections import Counter, defaultdict

TOLERANCE = 0.01
MAX_LAYERS_LIMIT = 80
MAX_TABLE_LENGTH_MM = 8000


def polygon_area(points):
    return abs(sum(p[0] * q[1] - q[0] * p[1] for p, q in zip(points, points[1:] + points[:1]))) / 2


def bounds(points):
    xs, ys = zip(*points)
    return min(xs), min(ys), max(xs), max(ys)


def edges(points):
    return list(zip(points, points[1:] + points[:1]))


def distance_to_edge(point, start, end):
    dx, dy = end[0] - start[0], end[1] - start[1]
    squared = dx * dx + dy * dy
    along = 0 if squared == 0 else ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / squared
    along = min(1, max(0, along))
    return math.hypot(point[0] - start[0] - along * dx, point[1] - start[1] - along * dy)


def is_inside(point, polygon):
    inside = False
    for (x1, y1), (x2, y2) in edges(polygon):
        if (y1 > point[1]) != (y2 > point[1]):
            if point[0] < (x2 - x1) * (point[1] - y1) / (y2 - y1) + x1:
                inside = not inside
    return inside


def crossing_parameters(first, second):
    (a, b), (c, d) = first, second
    rx, ry, sx, sy = b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]
    cross = rx * sy - ry * sx
    if cross == 0:
        return []
    along = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / cross
    other = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / cross
    return [along] if 0 <= along <= 1 and 0 <= other <= 1 else []


def penetrates(first, second):
    second_edges = edges(second)
    for start, end in edges(first):
        cuts = {0.0, 1.0}
        for edge in second_edges:
            cuts.update(crossing_parameters((start, end), edge))
        ordered = sorted(cuts)
        samples = ordered + [(low + high) / 2 for low, high in zip(ordered, ordered[1:])]
        for share in samples:
            point = (start[0] + share * (end[0] - start[0]), start[1] + share * (end[1] - start[1]))
            deep = is_inside(point, second) and min(
                distance_to_edge(point, *edge) for edge in second_edges
            ) > TOLERANCE
            if deep:
                return True
    return False


def overlap(first, second):
    a, b = bounds(first), bounds(second)
    if a[2] <= b[0] or b[2] <= a[0] or a[3] <= b[1] or b[3] <= a[1]:
        return False
    if all(abs(x - y) <= TOLERANCE for x, y in zip(a, b)):
        boundary = edges(second)
        if all(
            any(distance_to_edge(((x + u) / 2, (y + v) / 2), *edge) <= TOLERANCE for edge in boundary)
            for (x, y), (u, v) in edges(first)
        ):
            return True
    return penetrates(first, second) or penetrates(second, first)


def placement_angle(source, placed):
    if len(source) != len(placed):
        return None
    for angle, sign in ((0, 1), (180, -1)):
        shift_x = placed[0][0] - sign * source[0][0]
        shift_y = placed[0][1] - sign * source[0][1]
        fits = all(
            abs(q[0] - shift_x - sign * p[0]) <= TOLERANCE and abs(q[1] - shift_y - sign * p[1]) <= TOLERANCE
            for p, q in zip(source, placed)
        )
        if fits:
            return angle
    return None


def check_direction(direction, angles_by_set):
    if direction == "one-way":
        return all(angles == {0} for angles in angles_by_set.values())
    if direction == "per-set":
        return all(len(angles) == 1 for angles in angles_by_set.values())
    return True


def check_plan(order_file, result, direction="per-set", max_layers=MAX_LAYERS_LIMIT, max_sets=None, max_length=MAX_TABLE_LENGTH_MM):
    effective_max_layers = MAX_LAYERS_LIMIT if max_layers is None else min(max_layers, MAX_LAYERS_LIMIT)
    effective_max_length = MAX_TABLE_LENGTH_MM if max_length is None else min(max_length, MAX_TABLE_LENGTH_MM)
    width = order_file["W"]
    sources = defaultdict(list)
    needed = defaultdict(Counter)
    for piece in order_file["pieces"]:
        sources[piece["size"], piece["id"]].append(piece["vertices"])
        needed[piece["size"]][piece["id"]] += piece["quantity"]
    errors = []
    produced = Counter()
    used_area = fabric_area = 0.0
    placements = defaultdict(list)
    for placement in result["placements"]:
        placements[placement["marker_id"]].append(placement)
    seen = set()
    for marker in result["markers"]:
        name = f"marker {marker['marker_id']}"
        placed = placements.pop(marker["marker_id"], [])
        if marker["marker_id"] in seen or not placed:
            errors.append(f"{name}: duplicate or empty marker")
            continue
        seen.add(marker["marker_id"])
        if not marker["spreads"] or any(type(n) is not int or n < 1 for n in marker["spreads"]):
            errors.append(f"{name}: invalid spreads")
            continue
        layers = sum(marker["spreads"])
        if max(marker["spreads"]) > effective_max_layers:
            errors.append(f"{name}: too many layers")
        contents = defaultdict(Counter)
        set_sizes = {}
        angles = defaultdict(set)
        for item in placed:
            if len(item["vertices"]) < 3:
                errors.append(f"{name}: invalid vertices")
                continue
            angle = next(
                (a for s in sources[item["size"], item["piece_id"]]
                 if (a := placement_angle(s, item["vertices"])) is not None),
                None,
            )
            if angle is None:
                errors.append(f"{name}: {item['piece_id']} changed shape")
            angles[item["set_id"]].add(angle)
            contents[item["set_id"]][item["piece_id"]] += 1
            if set_sizes.setdefault(item["set_id"], item["size"]) != item["size"]:
                errors.append(f"{name}: set {item['set_id']} mixes sizes")
            low_x, low_y, _, high_y = bounds(item["vertices"])
            if low_x < -TOLERANCE or low_y < -TOLERANCE or high_y > width + TOLERANCE:
                errors.append(f"{name}: {item['piece_id']} leaves the fabric")
        if not check_direction(direction, angles):
            errors.append(f"{name}: wrong direction")
        for set_id, pieces in contents.items():
            if pieces != needed[set_sizes[set_id]]:
                errors.append(f"{name}: set {set_id} is incomplete")
            produced[set_sizes[set_id]] += layers
        if max_sets and len(contents) > max_sets:
            errors.append(f"{name}: too many sets")
        if any(len(item["vertices"]) < 3 for item in placed):
            continue
        length = max(bounds(item["vertices"])[2] for item in placed)
        if length > effective_max_length + TOLERANCE:
            errors.append(f"{name}: longer than the table")
        for index, item in enumerate(placed):
            for other in placed[index + 1:]:
                if overlap(item["vertices"], other["vertices"]):
                    errors.append(f"{name}: {item['piece_id']} overlaps {other['piece_id']}")
        used_area += layers * sum(polygon_area(item["vertices"]) for item in placed)
        fabric_area += layers * length * width
    if placements:
        errors.append("placements reference an unknown marker")
    ordered = Counter({size: count for size, count in order_file["order"].items() if count})
    if produced != ordered:
        errors.append(f"produced {dict(produced)}, ordered {dict(ordered)}")
    efficiency = 100 * used_area / fabric_area if fabric_area else 0.0
    return {"valid": not errors, "errors": errors, "efficiency": efficiency, "fabric_m": fabric_area / width / 1000}


def main(arguments):
    if len(arguments) not in (2, 3):
        print("Usage: python -m nesting.cutting_plan <order.json> <result.json> [one-way|per-set|free]")
        return 2
    with open(arguments[0], encoding="utf-8") as order, open(arguments[1], encoding="utf-8") as result:
        report = check_plan(json.load(order), json.load(result), *arguments[2:])
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0 if report["valid"] else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
