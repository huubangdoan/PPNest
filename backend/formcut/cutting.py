"""Turn a sewing pattern into cut pieces: seam allowance, grain direction and names."""

import numpy as np
from shapely.geometry import Polygon

from formcut.geometry import edges

NAMES = {
    "front": "Thân trước",
    "back": "Thân sau",
    "sleeve_left": "Tay trái",
    "sleeve_right": "Tay phải",
}
PARTS = [
    ("skirt_panel", "Mảnh váy"),
    ("ins_skirt", "Mảnh chèn váy"),
    ("cuff_skirt", "Bèo cổ tay"),
    ("torso", "Thân"),
    ("sleeve", "Tay"),
    ("collar", "Cổ"),
    ("hood", "Mũ"),
    ("cuff", "Măng sét"),
    ("wb", "Cạp"),
    ("pant", "Quần"),
    ("skirt", "Váy"),
]
FACES = {"front": "trước", "f": "trước", "ftorso": "trước", "back": "sau", "b": "sau", "btorso": "sau"}
SIDES = {"left": "trái", "l": "trái", "right": "phải", "r": "phải"}
MAX_ALLOWANCE_MM = 40


def piece_name(key):
    if key in NAMES:
        return NAMES[key]
    words = key.split("_")
    part = next((label for token, label in PARTS if token in key), key)
    if key.startswith("pant") and part == "Bèo cổ tay":
        part = "Bèo gấu quần"
    if key.startswith("pant") and part == "Măng sét":
        part = "Gấu quần"
    details = [table[word] for table in (FACES, SIDES) for word in words if word in table]
    numbers = [str(int(word) + 1) for word in words if word.isdigit()]
    return " ".join([part, *details, *numbers])


def grain_follows_width(key):
    """Library sleeves are drawn lying along the arm, every other panel upright."""
    return "sleeve" in key and key not in NAMES


def sewing_line(panel, factor):
    curves = edges(panel, factor)
    return np.vstack([curve[:-1] for curve in curves]) * [1, -1]


def cut_line(points, allowance_mm):
    if allowance_mm == 0:
        return points
    grown = Polygon(points).buffer(allowance_mm, join_style="mitre", mitre_limit=2.0)
    if grown.geom_type != "Polygon":
        raise ValueError("Panel outline cannot take a seam allowance.")
    return np.array(grown.exterior.coords)[:-1]


def check_allowance(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError("Invalid seam allowance.")
    if not 0 <= value <= MAX_ALLOWANCE_MM:
        raise ValueError("Invalid seam allowance.")
    return float(value)


def cut_pieces(draft, allowance_mm):
    """Outlines as seen from the right side of the fabric, y pointing down, in millimetres."""
    allowance = check_allowance(allowance_mm)
    factor = 1000 / draft["properties"]["units_in_meter"]
    pieces = []
    for key, panel in draft["pattern"]["panels"].items():
        sewing = sewing_line(panel, factor)
        cutting = cut_line(sewing, allowance)
        origin = cutting.min(axis=0)
        width, height = np.ptp(sewing, axis=0)
        pieces.append(
            {
                "id": key,
                "name": piece_name(key),
                "widthMm": round(float(width), 1),
                "heightMm": round(float(height), 1),
                "sewing": (sewing - origin).round(2).tolist(),
                "cutting": (cutting - origin).round(2).tolist(),
                "grain": "x" if grain_follows_width(key) else "y",
            }
        )
    return pieces


def nesting_pieces(pieces):
    """Lay every grain line along the fabric length and forbid free rotation."""
    result = []
    for piece in pieces:
        points = np.array(piece["cutting"])
        if piece["grain"] == "y":
            points = points @ np.array([[0, 1], [-1, 0]])
        points = points - points.min(axis=0)
        result.append(
            {
                "id": piece["id"],
                "name": piece["name"],
                "quantity": 1,
                "allowRotate": False,
                "vertices": points.round(3).tolist(),
            }
        )
    return result
