import importlib.util
import json
import math
import os
import signal
import subprocess
import sys
import tempfile
import time
from collections import Counter
from pathlib import Path

SOLVER_DIR = Path(__file__).resolve().parent.parent / "rust/vendor/giac90/cc90"
COMPARISON_SHARE = 0.08
SHORTEST_COMPARISON_SEC = 3
QUICK_SEC = 10
QUICK_SHARE = 0.3
FIRST_ROUND_SEC = 15
BALANCED_METERS_PER_MINUTE = 3
LEAST_METERS_PER_MINUTE = 0.5
MAX_LAYERS_LIMIT = 80
MAX_TABLE_LENGTH_MM = 8000
SOLVER_MODES = {"free": "free", "per-set": "set", "one-way": "one"}
WANTED_COMPARISON_COUNT = 2
FAMILIAR_NAMES = ("Mỗi cỡ một sơ đồ", "Phối nhiều cỡ", "Sơ đồ ngắn")
BEST_NAME = "Ít vải nhất"
BALANCED_NAME = "Cân bằng"
QUICK_NAME = "Nhanh nhất"
OTHER_NAME = "Nhiều bộ một sơ đồ"

running_children = []


def stop_children(_signal, _frame):
    for child in running_children:
        if child.poll() is None:
            if os.name == "posix":
                os.killpg(child.pid, signal.SIGTERM)
            else:
                child.terminate()
    sys.exit(1)


def run_child(command, output):
    child = subprocess.Popen(
        [str(part) for part in command],
        stdout=output,
        stderr=subprocess.PIPE,
        text=True,
        start_new_session=os.name == "posix",
    )
    running_children.append(child)
    _, error_text = child.communicate()
    running_children.remove(child)
    return child.returncode, error_text.strip()


def run_child_by_steps(command, error_path, on_step):
    with open(error_path, "w", encoding="utf-8") as error_file:
        child = subprocess.Popen(
            [str(part) for part in command],
            stdout=subprocess.PIPE,
            stderr=error_file,
            text=True,
            start_new_session=os.name == "posix",
        )
        running_children.append(child)
        for line in child.stdout:
            step_path = json.loads(line).get("step")
            if step_path:
                on_step(json.loads(Path(step_path).read_text("utf-8")))
        code = child.wait()
        running_children.remove(child)
    return code, Path(error_path).read_text("utf-8").strip()


def run_nesting_cli(job, seconds, comparison_only):
    request_path, result_path = job.folder / "request.json", job.folder / "answer.json"
    options = {**job.options, "timeLimitSec": seconds, "comparisonOnly": comparison_only}
    request_path.write_text(json.dumps({"data": job.data, "options": options}), "utf-8")
    code, error_text = run_child([job.cli_path, "plan", request_path, result_path], None)
    if code != 0:
        raise SystemExit(error_text or "Bộ giải dừng trước khi có kết quả")
    return json.loads(result_path.read_text("utf-8"))["plans"]


def enforce_limits(options):
    raw_layers = options.get("maxLayers")
    if raw_layers is None:
        max_layers = MAX_LAYERS_LIMIT
    elif isinstance(raw_layers, bool) or not isinstance(raw_layers, (int, float)) or not math.isfinite(raw_layers) or not float(raw_layers).is_integer() or not (1 <= int(raw_layers) <= MAX_LAYERS_LIMIT):
        raise SystemExit("Số lớp tối đa mỗi bàn phải là số nguyên từ 1 đến 80")
    else:
        max_layers = int(raw_layers)

    raw_length = options.get("maxLength")
    if raw_length is None:
        max_length = MAX_TABLE_LENGTH_MM
    elif isinstance(raw_length, bool) or not isinstance(raw_length, (int, float)) or not math.isfinite(raw_length) or not (0 < float(raw_length) <= MAX_TABLE_LENGTH_MM):
        raise SystemExit("Chiều dài bàn cắt phải lớn hơn 0 và không vượt quá 8000 mm (8 m)")
    else:
        max_length = float(raw_length)

    options["maxLayers"] = max_layers
    options["maxLength"] = max_length


def run_cluster_solver(job, seconds, number, on_step=None):
    options = job.options
    data_path, result_path = job.folder / "order.json", job.folder / f"layout{number}.json"
    data_path.write_text(json.dumps(job.data), "utf-8")
    command = [
        sys.executable, "-B", SOLVER_DIR / "fresh.py", data_path, result_path,
        "--time", seconds,
        "--procs", options["threads"],
        "--max-plies", options["maxLayers"],
        "--table", options["maxLength"],
        "--gap", options.get("minGapMm") or 0,
        "--mode", SOLVER_MODES[options["direction"]],
        "--edge", 0,
        "--seed", number,
        "--pool", job.folder / "pool",
    ]
    if options.get("maxSets"):
        command += ["--max-sets", options["maxSets"]]
    if on_step:
        error_path = job.folder / "errors.txt"
        code, error_text = run_child_by_steps([*command, "--steps"], error_path, on_step)
    else:
        code, error_text = run_child(command, subprocess.DEVNULL)
    if code != 0 or not result_path.exists():
        print(error_text, file=sys.stderr)
        return None
    return json.loads(result_path.read_text("utf-8"))


def angle_of(vertices, original):
    alignment = sum(
        (x - vertices[0][0]) * (a - original[0][0])
        + (y - vertices[0][1]) * (b - original[0][1])
        for (x, y), (a, b) in zip(vertices, original)
    )
    return 0 if alignment > 0 else 180


def describe_plan(layout, data):
    originals = {(p["size"], p["id"]): p["vertices"] for p in data["pieces"]}
    markers = []
    for marker in layout["markers"]:
        placements = [
            {
                "set_id": placed["set_id"],
                "size": placed["size"],
                "piece_id": placed["piece_id"],
                "angle": angle_of(
                    placed["vertices"], originals[placed["size"], placed["piece_id"]]
                ),
                "vertices": placed["vertices"],
            }
            for placed in layout["placements"]
            if placed["marker_id"] == marker["marker_id"]
        ]
        set_sizes = {placed["set_id"]: placed["size"] for placed in placements}
        made = Counter(set_sizes.values())
        counts = {size: made[size] for size, wanted in data["order"].items() if wanted > 0}
        markers.append({**marker, "counts": counts, "placements": placements})
    markers.sort(key=lambda marker: -sum(marker["spreads"]))
    numbered = [{**marker, "marker_id": rank} for rank, marker in enumerate(markers, 1)]
    return {"name": OTHER_NAME, "markers": numbered}


def fabric_length(plan):
    return sum(
        max(x for placed in marker["placements"] for x, _ in placed["vertices"])
        * sum(marker["spreads"])
        for marker in plan["markers"]
    )


def shape_of(plan):
    return sorted(
        (sorted(marker["counts"].items()), sorted(marker["spreads"]))
        for marker in plan["markers"]
    )


def pick_comparisons(plans, known_shapes):
    familiar = [plan for plan in plans if plan["name"] in FAMILIAR_NAMES]
    others = [plan for plan in plans if plan["name"] not in FAMILIAR_NAMES]
    chosen = []
    for plan in familiar + others:
        shape = shape_of(plan)
        if shape not in known_shapes and len(chosen) < WANTED_COMPARISON_COUNT:
            chosen.append(plan)
            known_shapes.append(shape)
    return chosen


def better_comparisons(known, found):
    by_name = {plan["name"]: plan for plan in known}
    for plan in found:
        rival = by_name.get(plan["name"])
        if rival is None or fabric_length(plan) < fabric_length(rival):
            by_name[plan["name"]] = plan
    return list(by_name.values())


def least_fabric(first, second):
    if first is None or fabric_length(second["plan"]) < fabric_length(first["plan"]):
        return second
    return first


class Job:
    def __init__(self, cli_path, request, folder, result_path, uses_cluster):
        self.cli_path = cli_path
        self.data = request["data"]
        self.options = request["options"]
        self.folder = folder
        self.result_path = result_path
        self.uses_cluster = uses_cluster
        self.started = time.monotonic()
        self.comparisons = []
        self.quick = None
        self.balanced = None
        self.best = None
        self.version = 0

    def elapsed_sec(self):
        return time.monotonic() - self.started

    def found(self, plan):
        return {"plan": plan, "seconds": self.elapsed_sec()}

    def named_plans(self):
        slots = [(BEST_NAME, self.best), (BALANCED_NAME, self.balanced), (QUICK_NAME, self.quick)]
        named, lengths = [], []
        for name, found in slots:
            if found is None or fabric_length(found["plan"]) in lengths:
                continue
            lengths.append(fabric_length(found["plan"]))
            named.append({**found["plan"], "name": name, "foundAfterSec": found["seconds"]})
        shapes = [shape_of(plan) for plan in named[:1]]
        return named + pick_comparisons(self.comparisons, shapes)

    def publish(self):
        self.version += 1
        plans = self.named_plans()
        draft_path = self.result_path.with_suffix(".draft")
        draft_path.write_text(json.dumps({"plans": plans}), "utf-8")
        os.replace(draft_path, self.result_path)
        self.report()

    def report(self):
        known = self.best or self.balanced or self.quick
        progress = {
            "stage": "refine",
            "done": 0,
            "total": 1,
            "fabricMeters": fabric_length(known["plan"]) / 1000 if known else None,
            "version": self.version,
        }
        print(json.dumps(progress), flush=True)


def solve_quick(job, seconds):
    plans = run_nesting_cli(job, seconds, False)
    job.quick = job.found(min(plans, key=fabric_length))
    job.comparisons = [plan for plan in plans if plan is not job.quick["plan"]]


def solve_round(job, seconds, number):
    started = time.monotonic()
    if job.uses_cluster:
        comparison_sec = seconds * COMPARISON_SHARE
        if comparison_sec >= SHORTEST_COMPARISON_SEC:
            found = run_nesting_cli(job, comparison_sec, True)
            job.comparisons = better_comparisons(job.comparisons, found)
            job.report()
        left_sec = max(1, seconds - (time.monotonic() - started))
        layout = run_cluster_solver(job, left_sec, number)
        if layout is not None:
            return describe_plan(layout, job.data)
        job.uses_cluster = False
    left_sec = max(1, seconds - (time.monotonic() - started))
    plans = run_nesting_cli(job, left_sec, False)
    best = min(plans, key=fabric_length)
    others = [plan for plan in plans if plan is not best]
    job.comparisons = better_comparisons(job.comparisons, others)
    return best


def solve_in_one_run(job, total_sec):
    def keep_plan(layout):
        found = job.found(describe_plan(layout, job.data))
        if job.balanced is None:
            job.balanced = found
        job.best = least_fabric(job.best or job.quick, found)
        job.publish()

    layout = run_cluster_solver(job, total_sec - job.elapsed_sec(), 1, keep_plan)
    if layout is None:
        return False
    keep_plan(layout)
    return True


def solve_order(job, total_sec, stops_itself):
    solve_quick(job, min(QUICK_SEC, total_sec * QUICK_SHARE))
    job.publish()
    if job.uses_cluster and not stops_itself:
        if solve_in_one_run(job, total_sec):
            return
        job.uses_cluster = False
    length, number, is_balanced = FIRST_ROUND_SEC, 0, False
    current = job.quick
    while True:
        left_sec = total_sec - job.elapsed_sec()
        if left_sec < min(length, FIRST_ROUND_SEC) / 2:
            break
        is_last = left_sec < length * 1.5 or (is_balanced and not stops_itself)
        round_sec = left_sec if is_last else length
        number += 1
        found = job.found(solve_round(job, round_sec, number))
        found["seconds"] = job.elapsed_sec()
        saved_mm = fabric_length(current["plan"]) - fabric_length(found["plan"])
        current = least_fabric(current, found)
        next_length = length * 2
        saved_per_minute = max(0, saved_mm) / 1000 / (next_length / 60)
        if is_balanced or (is_last and job.balanced):
            job.best = current
        elif current is not job.quick:
            job.balanced = current
        job.publish()
        if is_last or (is_balanced and saved_per_minute < LEAST_METERS_PER_MINUTE):
            break
        is_balanced = is_balanced or saved_per_minute < BALANCED_METERS_PER_MINUTE
        length = next_length
    if job.best is None and job.balanced is not None:
        job.best, job.balanced = job.balanced, None
        job.publish()


def main():
    cli_path, request_path, result_path, solver = sys.argv[1:5]
    request = json.loads(Path(request_path).read_text("utf-8"))
    options = request["options"]
    enforce_limits(options)
    with tempfile.TemporaryDirectory(prefix="ppnest-plan-") as folder_name:
        folder = Path(folder_name)
        has_gap = (options.get("minGapMm") or 0) > 0
        can_keep_gap = importlib.util.find_spec("shapely") is not None
        uses_cluster = solver == "cluster" and (can_keep_gap or not has_gap)
        job = Job(cli_path, request, folder, Path(result_path), uses_cluster)
        solve_order(job, options["timeLimitSec"], bool(options.get("autoStop")))


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, stop_children)
    main()
