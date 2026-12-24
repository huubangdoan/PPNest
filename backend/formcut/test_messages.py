from formcut.messages import FALLBACK, translate, translate_all


def test_engine_messages_are_shown_in_vietnamese():
    assert translate("Include a front view") == "Vui lòng thêm ảnh mặt trước."
    assert translate("something else") == FALLBACK


def test_repeated_messages_are_shown_once():
    assert len(translate_all(["No reliable joins.", "No reliable seams."])) == 1
