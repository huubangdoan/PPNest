from nesting.cutting_plan import check_plan

SQUARE = [[0, 0], [10, 0], [10, 10], [0, 10]]
ORDER = {"W": 20, "order": {"S": 2}, "pieces": [{"id": "A", "size": "S", "quantity": 1, "vertices": SQUARE}]}


def result(second_y):
    moved = [[x, y + second_y] for x, y in SQUARE]
    return {
        "markers": [{"marker_id": 1, "spreads": [1]}],
        "placements": [
            {"marker_id": 1, "set_id": index, "size": "S", "piece_id": "A", "vertices": vertices}
            for index, vertices in ((1, SQUARE), (2, moved))
        ],
    }


def test_touching_pieces_are_valid():
    report = check_plan(ORDER, result(10), "one-way")
    assert report["valid"], report["errors"]
    assert abs(report["efficiency"] - 100) < 1e-6


def test_overlap_and_outside_are_rejected():
    assert not check_plan(ORDER, result(9), "one-way")["valid"]
    assert not check_plan(ORDER, result(11), "one-way")["valid"]


def test_coincident_and_tolerance():
    assert not check_plan(ORDER, result(0), "one-way")["valid"]
    assert check_plan(ORDER, result(9.991), "one-way")["valid"]
    assert not check_plan(ORDER, result(9.989), "one-way")["valid"]


def test_missing_set_and_empty_spreads():
    missing = result(10)
    missing["placements"].pop()
    assert not check_plan(ORDER, missing)["valid"]
    invalid = result(10)
    invalid["markers"][0]["spreads"] = [1, 0]
    assert not check_plan(ORDER, invalid)["valid"]
    invalid["markers"][0]["spreads"] = []
    assert not check_plan(ORDER, invalid, max_layers=2)["valid"]


def test_hard_limits_for_layers_and_table_length():
    over_layers = result(10)
    over_layers["markers"][0]["spreads"] = [81]
    order_162 = {**ORDER, "order": {"S": 162}}
    assert not check_plan(order_162, over_layers, "one-way")["valid"]
    assert not check_plan(order_162, over_layers, "one-way", max_layers=None)["valid"]
    assert not check_plan(order_162, over_layers, "one-way", max_layers=100)["valid"]

    exact_layers = result(10)
    exact_layers["markers"][0]["spreads"] = [80]
    order_160 = {**ORDER, "order": {"S": 160}}
    assert check_plan(order_160, exact_layers, "one-way", max_layers=None)["valid"]

    over_length = result(10)
    over_length["placements"][0]["vertices"] = [[x + 7991, y] for x, y in SQUARE]
    assert not check_plan(ORDER, over_length, "one-way")["valid"]
    assert not check_plan(ORDER, over_length, "one-way", max_length=None)["valid"]
    assert not check_plan(ORDER, over_length, "one-way", max_length=10000)["valid"]

    exact_length = result(10)
    exact_length["placements"][0]["vertices"] = [[x + 7990, y] for x, y in SQUARE]
    assert check_plan(ORDER, exact_length, "one-way", max_length=None)["valid"]
