import json
import math
from dataclasses import dataclass


@dataclass(frozen=True)
class PieceType:
    id: str
    quantity: int
    vertices: tuple[tuple[float, float], ...] | None  # None for circles
    radius: int | None  # None for polygons
    area: float


@dataclass(frozen=True)
class Instance:
    L: float
    W: float
    pieces: tuple[PieceType, ...]
    set_area: float
    pieces_per_set: int


def shoelace(vertices) -> float:
    n = len(vertices)
    return 0.5 * sum(
        vertices[i - 1][0] * vertices[i][1] - vertices[i][0] * vertices[i - 1][1]
        for i in range(n)
    )


def _piece(p: dict) -> PieceType:
    pid = p.get("id")
    if not isinstance(pid, str):
        raise ValueError(f"piece without string id: {p!r}")
    q = p.get("quantity")
    if not isinstance(q, int) or isinstance(q, bool) or q < 1:
        raise ValueError(f"piece {pid}: quantity must be an integer >= 1")
    if ("vertices" in p) == ("radius" in p):
        raise ValueError(f"piece {pid}: needs exactly one of vertices/radius")
    if "radius" in p:
        r = p["radius"]
        if not isinstance(r, int) or r < 1:
            raise ValueError(f"piece {pid}: radius must be an integer >= 1")
        return PieceType(pid, q, None, r, math.pi * r * r)
    verts = tuple((float(x), float(y)) for x, y in p["vertices"])
    if len(verts) < 3:
        raise ValueError(f"piece {pid}: polygon needs >= 3 vertices")
    area = abs(shoelace(verts))
    if area < 1e-9:
        raise ValueError(f"piece {pid}: zero area")
    return PieceType(pid, q, verts, None, area)


def parse_instance(d: dict) -> Instance:
    pieces = tuple(_piece(p) for p in d["pieces"])
    return Instance(
        L=float(d["L"]),
        W=float(d["W"]),
        pieces=pieces,
        set_area=sum(p.area * p.quantity for p in pieces),
        pieces_per_set=sum(p.quantity for p in pieces),
    )


def load_instance(path: str) -> Instance:
    with open(path) as f:
        return parse_instance(json.load(f))
