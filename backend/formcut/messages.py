"""Vietnamese wording for the checks raised by the pattern engine."""

import re

RULES = [
    (r"^Không thấy rõ", None),
    (r"pattern separates", "Rập bị tách rời, có mảnh chưa nối với phần còn lại."),
    (r"Conflicting seam", "Có đường may ngược chiều. Kiểm tra hướng các mảnh."),
    (r"paired edges differ", "Có cặp cạnh lệch chiều dài nhiều. Xác nhận phần nhún hoặc sửa số đo."),
    (r"No reliable", "Chưa xác định được đường ráp. Hãy thêm ảnh mặt sau hoặc hai bên."),
    (r"overlapping joins|disconnected", "Mặt vải bị rời hoặc chồng cạnh."),
    (r"large gaps|uncovered", "Có khoảng hở lớn. Kiểm tra số đo."),
    (r"slipped", "Trang phục bị trượt khỏi điểm treo. Kiểm tra số đo."),
    (r"intersects the body", "Có chỗ chật so với người mẫu."),
    (r"crosses itself|fold back", "Vải có chỗ gấp hoặc xuyên qua nhau."),
    (r"Excessive", "Vải căng quá mức so với số đo đang chọn."),
    (r"collapsed|invalid mesh|Unstable|usable faces", "Không dựng được mặt vải ổn định."),
    (r"20 MP|smaller photos", "Ảnh quá lớn. Mỗi ảnh tối đa 20 triệu điểm ảnh."),
    (r"contrasting|identify|truncated|image file|padding|base64", "Dùng ảnh JPEG, PNG hoặc WebP rõ nét, chụp trên nền trơn tương phản."),
    (r"garment selection", "Lựa chọn trang phục không hợp lệ. Rộng 20–120 cm, dài 20–180 cm."),
    (r"front view", "Vui lòng thêm ảnh mặt trước."),
    (r"seam allowance", "Phần chừa đường may phải từ 0 đến 40 mm."),
    (r"Waist height", "Chiều cao eo cần bằng 56–69% chiều cao cơ thể."),
    (r"rig range|body measurements|mannequin", "Số đo cơ thể nằm ngoài phạm vi mô hình."),
    (r"outside the|orientation|clustered|placement|coordinates", "Vị trí hoặc hướng của các mảnh chưa đúng."),
]
FALLBACK = "Không xử lý được dữ liệu. Kiểm tra ảnh hoặc số đo rồi thử lại."


def translate(message):
    text = str(message)
    for pattern, wording in RULES:
        if re.search(pattern, text):
            return wording or text
    return FALLBACK


def translate_all(messages):
    return list(dict.fromkeys(translate(message) for message in messages))
