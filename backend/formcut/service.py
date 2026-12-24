"""Local HTTP service that turns garment photos into patterns, 3D previews and cut pieces."""

import base64
import json
import os
import sys
import threading
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO

from PIL import Image

from formcut.body import forms
from formcut.cutting import cut_pieces, nesting_pieces
from formcut.fitting import generate, inspect
from formcut.messages import translate, translate_all
from formcut.pattern_model import views
from formcut.recognition import analyze, predict
from formcut.structure import check_choice

MAX_BODY_BYTES = 80_000_000
MAX_PIXELS = 20_000_000
DEFAULT_ALLOWANCE_MM = 10
engine_lock = threading.Lock()


def read_photo(value):
    if not value:
        return None
    photo = Image.open(BytesIO(base64.b64decode(value.split(",")[-1], validate=True)))
    if photo.width * photo.height > MAX_PIXELS:
        raise ValueError("Maximum 20 MP per image")
    return photo


def make_draft(body):
    photos = [read_photo((body.get("photos") or {}).get(view)) for view in views]
    if photos[0] is None:
        raise ValueError("Include a front view")
    prepared, hints = analyze(photos)
    draft, _ = predict(prepared, hints, check_choice(body.get("choice")))
    checked, review = inspect(draft)
    return {
        "draft": checked,
        "pieces": cut_pieces(checked, body.get("allowanceMm", DEFAULT_ALLOWANCE_MM)),
        "structure": checked["evidence"]["structure"],
        "outline": checked["evidence"].get("outline"),
        "recognition": {
            "category": hints["category"],
            "score": hints["score"],
            "uncertain": hints["score"] < hints["threshold"],
            "multiple": bool(hints.get("multiple")),
            "unclear": bool(hints.get("unclear")),
        },
        "seams": review["seams"],
        "issues": translate_all(review["issues"]),
    }


def make_cut(body):
    pieces = cut_pieces(body["draft"], body.get("allowanceMm", DEFAULT_ALLOWANCE_MM))
    return {"pieces": pieces, "nesting": nesting_pieces(pieces)}


def make_fit(body):
    source = dict(body["draft"], mannequin=body["mannequin"], profile=body["profile"])
    result = generate(source)
    review = result["review"]
    if "vertices" not in result:
        return {"issues": translate_all(review["issues"])}
    return {
        "vertices": result["vertices"],
        "faces": result["faces"],
        "seams": result["seams"],
        "body": result["body"],
        "ease": result["fit"]["ease"],
        "basic": bool(review.get("preview_only")),
        "notes": translate_all(review.get("warnings", [])),
        "issues": [],
    }


POSTS = {"/draft": make_draft, "/cut": make_cut, "/fit": make_fit}
GETS = {"/health": lambda: {"ok": True}, "/bodies": lambda: forms}


class FormcutHandler(BaseHTTPRequestHandler):
    def reply(self, payload, status=200):
        content = json.dumps(payload, allow_nan=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    def do_GET(self):
        action = GETS.get(self.path)
        if not action:
            self.reply({"error": "Not found"}, 404)
            return
        self.reply(action())

    def do_POST(self):
        action = POSTS.get(self.path)
        if not action:
            self.reply({"error": "Not found"}, 404)
            return
        try:
            size = int(self.headers.get("Content-Length", 0))
            if not 0 < size <= MAX_BODY_BYTES:
                raise ValueError("Use smaller photos")
            body = json.loads(self.rfile.read(size))
            with engine_lock:
                payload = action(body)
        except Exception as error:
            traceback.print_exc()
            self.reply({"error": translate(error)}, 400)
            return
        self.reply(payload)

    def log_message(self, *_):
        return


def stop_with_parent():
    sys.stdin.buffer.read()
    os._exit(0)


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 0
    server = ThreadingHTTPServer(("127.0.0.1", port), FormcutHandler)
    if "--follow-parent" in sys.argv:
        threading.Thread(target=stop_with_parent, daemon=True).start()
    print(f"FORMCUT_PORT={server.server_port}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
