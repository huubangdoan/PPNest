import base64
from io import BytesIO

import numpy as np
import pytest

pytest.importorskip("torch")
pytest.importorskip("warp")

from PIL import Image, ImageDraw
from shapely.geometry import Polygon

from formcut import service
from formcut.cutting import cut_pieces, grain_follows_width, piece_name
from formcut.structure import designs

TEE = [(250, 90), (330, 60), (365, 85), (435, 85), (470, 60), (550, 90), (690, 250), (600, 310), (550, 255), (555, 740), (245, 740), (250, 255), (200, 310), (110, 250)]


def photo(points, print_colour=None):
    picture = Image.new("RGB", (800, 800), "white")
    pen = ImageDraw.Draw(picture)
    pen.polygon(points, fill=(25, 25, 30))
    if print_colour:
        pen.rectangle([320, 300, 480, 460], fill=print_colour)
    buffer = BytesIO()
    picture.save(buffer, "PNG")
    return "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode()


@pytest.fixture(scope="module")
def tee():
    return service.make_draft({"photos": {"front": photo(TEE)}})


def test_tee_is_front_back_and_two_sleeves(tee):
    assert {piece["id"] for piece in tee["pieces"]} == {"front", "back", "sleeve_left", "sleeve_right"}
    assert tee["issues"] == []


def test_print_inside_the_garment_is_ignored(tee):
    printed = service.make_draft({"photos": {"front": photo(TEE, (230, 40, 40))}})
    assert printed["draft"]["pattern"] == tee["draft"]["pattern"]


def test_requested_size_is_used():
    choice = {"category": "Top", "parts": {}, "neck": None, "width": 60, "length": 80}
    sized = service.make_draft({"photos": {"front": photo(TEE)}, "choice": choice})
    assert sized["outline"]["width_cm"] == pytest.approx(60, abs=1)
    assert sized["outline"]["length_cm"] == pytest.approx(80, abs=1)


def test_cut_line_adds_the_allowance_on_every_side(tee):
    for piece in cut_pieces(tee["draft"], 10):
        sewing, cutting = Polygon(piece["sewing"]), Polygon(piece["cutting"])
        assert cutting.is_valid and cutting.contains(sewing)
        assert cutting.exterior.distance(sewing.exterior) == pytest.approx(10, abs=0.1)


def test_nesting_pieces_lie_along_the_fabric_without_mirroring(tee):
    result = service.make_cut({"draft": tee["draft"], "allowanceMm": 10})
    for shown, laid in zip(result["pieces"], result["nesting"]):
        before, after = np.array(shown["cutting"]), np.array(laid["vertices"])
        assert np.ptp(after, axis=0) == pytest.approx(np.ptp(before, axis=0)[::-1], abs=0.01)
        signed = [Polygon(points).exterior.is_ccw for points in (before, after)]
        assert signed[0] == signed[1]
        assert laid["allowRotate"] is False


def test_3d_view_is_available(tee):
    for form, profiles in service.forms.items():
        request = {"draft": tee["draft"], "mannequin": form, "profile": profiles["Regular"]}
        view = service.make_fit(request)
        assert len(view["vertices"]) > 200 and view["body"]["points"]


def test_every_known_panel_can_be_cut_and_named():
    seen = {}
    for design in designs().values():
        for key, panel in design["pattern"]["panels"].items():
            seen.setdefault(key, panel)
    draft = {"properties": {"units_in_meter": 100}, "pattern": {"panels": seen}}
    assert len(cut_pieces(draft, 10)) == len(seen)
    assert len({piece_name(key) for key in seen}) == len(seen)
    assert grain_follows_width("left_sleeve_f") and not grain_follows_width("sleeve_left")


@pytest.mark.parametrize("body", [{}, {"photos": {"back": "x"}}])
def test_front_photo_is_required(body):
    with pytest.raises(ValueError):
        service.make_draft(body)


@pytest.mark.parametrize("allowance", [-1, 41, "10", True, None])
def test_invalid_allowance_is_rejected(tee, allowance):
    with pytest.raises(ValueError):
        cut_pieces(tee["draft"], allowance)
