"""Bridge between PPNest /api/plan JSON and giac90 fresh.py."""

import json
import os
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path


def detect_angle(src, placed):
    sx0, sy0 = src[0]
    vx0, vy0 = placed[0]
    err0 = sum(
        abs((placed[i][0] - vx0) - (src[i][0] - sx0))
        + abs((placed[i][1] - vy0) - (src[i][1] - sy0))
        for i in range(len(src))
    )
    err180 = sum(
        abs((placed[i][0] - vx0) + (src[i][0] - sx0))
        + abs((placed[i][1] - vy0) + (src[i][1] - sy0))
        for i in range(len(src))
    )
    return 0 if err0 <= err180 else 180


def convert_solution(data, sol, elapsed_sec):
    ref = {
        (str(p["size"]), str(p["id"])): p["vertices"]
        for p in data["pieces"]
    }
    ordered_sizes = [str(s) for s, n in data["order"].items() if n > 0]
    by_marker = {}
    for p in sol["placements"]:
        by_marker.setdefault(p["marker_id"], []).append(p)

    markers = []
    for m in sol["markers"]:
        mid = m["marker_id"]
        raw_placements = by_marker.get(mid, [])
        counts = {s: 0 for s in ordered_sizes}
        seen_sets = {}
        marker_placements = []
        for p in raw_placements:
            sz = str(p["size"])
            pid = str(p["piece_id"])
            sid = p["set_id"]
            if sid not in seen_sets:
                seen_sets[sid] = sz
                counts[sz] = counts.get(sz, 0) + 1
            verts = p["vertices"]
            angle = detect_angle(ref[(sz, pid)], verts)
            marker_placements.append(
                {
                    "set_id": sid,
                    "size": sz,
                    "piece_id": pid,
                    "angle": angle,
                    "vertices": verts,
                }
            )
        markers.append(
            {
                "marker_id": mid,
                "counts": counts,
                "spreads": m["spreads"],
                "placements": marker_placements,
            }
        )

    return {
        "plans": [{"name": "Ít vải nhất", "markers": markers}],
        "elapsedSec": round(elapsed_sec, 3),
    }


def main():
    if len(sys.argv) != 3:
        sys.stderr.write("Usage: web_bridge.py <request.json> <result.json>\n")
        return 2

    started = time.time()
    req_path = Path(sys.argv[1])
    res_path = Path(sys.argv[2])
    here = Path(__file__).resolve().parent

    payload = json.loads(req_path.read_text(encoding="utf-8"))
    data = payload["data"]
    options = payload.get("options") or {}

    max_length = 8000 if options.get("maxLength") is None else float(options["maxLength"])
    max_layers = 80 if options.get("maxLayers") is None else int(options["maxLayers"])
    min_gap = 0 if options.get("minGapMm") is None else float(options["minGapMm"])
    threads = max(1, int(options.get("threads") or 16))
    time_limit_sec = max(1.0, float(options.get("timeLimitSec") or 60))

    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        in_path = tmp_dir / "in.json"
        out_path = tmp_dir / "out.json"
        in_path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")

        venv_py = here.parent / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
        python_exe = str(venv_py) if venv_py.exists() else sys.executable

        direction = options.get("direction", "free")
        giac90_mode = {"free": "free", "per-set": "set", "one-way": "one"}.get(direction, "free")

        cmd = [
            python_exe,
            str(here / "fresh.py"),
            str(in_path),
            str(out_path),
            "--mode",
            giac90_mode,
            "--time",
            str(time_limit_sec),
            "--procs",
            str(threads),
            "--table",
            str(max_length),
            "--max-plies",
            str(max_layers),
            "--gap",
            str(min_gap),
        ]
        if options.get("maxSets") is not None:
            cmd.extend(["--max-sets", str(int(options["maxSets"]))])

        env = dict(os.environ, GIAC90_PROGRESS="1", PYTHONUTF8="1")
        proc = subprocess.Popen(
            cmd,
            cwd=str(here),
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
        )

        stderr_chunks = []

        def drain_stderr():
            assert proc.stderr is not None
            for chunk in proc.stderr:
                stderr_chunks.append(chunk)

        err_thread = threading.Thread(target=drain_stderr, daemon=True)
        err_thread.start()

        assert proc.stdout is not None
        for line in proc.stdout:
            text = line.strip()
            if not text:
                continue
            try:
                parsed = json.loads(text)
            except ValueError:
                continue
            if isinstance(parsed, dict) and isinstance(parsed.get("stage"), str):
                print(text, flush=True)

        rc = proc.wait()
        err_thread.join(timeout=5)
        stderr_text = "".join(stderr_chunks).strip()
        if rc != 0:
            sys.stderr.write((stderr_text or f"giac90 failed with exit code {rc}") + "\n")
            return rc

        if not out_path.exists():
            sys.stderr.write((stderr_text or "giac90 did not produce an output file") + "\n")
            return 1

        sol = json.loads(out_path.read_text(encoding="utf-8"))
        result = convert_solution(data, sol, time.time() - started)
        res_path.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
