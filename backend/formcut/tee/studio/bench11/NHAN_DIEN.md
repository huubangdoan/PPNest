# Nhận diện trang phục từ ảnh

V11 tự chạy CNN khi có ảnh trước và chạy lại khi người dùng thêm góc chụp. Mô hình dự đoán năm nhóm và tám nhãn thành phần. Không dùng tên tệp, đường may gốc, màu nhãn, lựa chọn loại đồ hoặc số đo cơ thể làm đầu vào phân loại. Ảnh RGB được chuyển sang độ sáng, chuẩn hóa độ tương phản với nền và thu về 40 × 40. Số đo cơ thể ở bước 3 chỉ dùng để thử độ vừa. Kết quả CNN không điều khiển chọn rập. V11 vẫn dự đoán hình học và đường nối riêng từ ảnh. Với một ảnh, mọi kết quả đều cần kiểm tra. Khi thiếu góc chụp, chưa thể xác nhận đường may khuất.

## Nguồn và cách chia tập

Nguồn là [GarmentCodeData v2 của Korosteleva và cộng sự, ETH Zürich](https://doi.org/10.3929/ethz-b-000690432) theo [bản đóng gói Parquet](https://huggingface.co/datasets/chibifire/datasource-garmentcodedata-v2-parquet), lô 00, cơ thể mặc định. Ghi công theo CC BY 4.0 ghi trong thẻ dữ liệu tại gcd/readme. Không sử dụng bộ khác có tên GarmentData. Ảnh đơn sắc bốn góc được dựng cục bộ bằng gcd/render6.py từ lưới đã mô phỏng. Nhãn do gcd/model.py và gcd/split9.py suy ra từ tên mảnh. Nhãn áo kèm phần váy không phân biệt đầm liền và bộ hai món.

Đã đối chiếu [danh sách chính thức](https://huggingface.co/datasets/Pekcfe/GarmentCodeData/blob/main/GarmentCodeData_v2_official_train_valid_test_data_split.json) với mã đối tượng Git dddd00bb22f8c5589faad8fffcca86df6ae4112b trong gcd/tree. [Phần giao](official-subset.json) chứa 745 mẫu huấn luyện, 43 xác thực, 44 kiểm tra. 129 mẫu không tìm thấy bị loại khỏi huấn luyện và chọn ngưỡng. Giữ nguyên bộ cục bộ 752/117/92 đã dùng từ V6. Mỗi thiết kế có bốn ảnh cùng tập, chỉ có một biến thể cơ thể. Kiểm tra mã thiết kế và trùng lặp theo rập, lưới và bộ bốn ảnh. Đối chiếu trực tiếp ba bộ tệp với bản lưu gốc, mỗi tập một mẫu. [Báo cáo](recognition.json) có tên mảnh và số đường may.

- Chỉ học trên giao của hai tập huấn luyện. Loại tiếp mọi mẫu có cùng danh sách số cạnh từng mảnh đã sắp xếp với mẫu đánh giá. Còn 371 thiết kế. Đây là tiêu chí cấu trúc gần đúng, chưa chứng minh các họ thiết kế độc lập.
- 87 mẫu xác thực cục bộ thuộc nhóm huấn luyện hoặc xác thực chính thức dùng chọn vòng học và ngưỡng. 92 mẫu cũ được báo riêng kể cả mẫu không ánh xạ. 39 mẫu còn lại trong nhóm kiểm tra chính thức không trùng 92 mẫu và không dùng học CNN này. Một số đã xuất hiện trong huấn luyện hoặc đánh giá các phiên bản cũ. Không coi đây là bộ độc lập cho toàn hệ thống.
- Kho cục bộ có rập, lưới và hình chiếu. Thiếu mặt nạ từng mảnh khớp điểm ảnh. Không huấn luyện phân vùng, không báo IoU điểm ảnh. Điểm thành phần đo sự có mặt trên rập, có thể bao gồm chi tiết bị khuất.

## Kết quả

| Tập | Góc | Đúng nhóm | F1 vĩ mô nhóm | F1 vĩ mô thành phần | Số mẫu đạt ngưỡng điểm |
|---|---|---:|---:|---:|---:|
| 92 cũ | Trước | 80,4% | 66,2% | 67,7% | 34/92 |
| 92 cũ | Bốn | 83,7% | 74,3% | 70,3% | 44/92 |
| 39 bổ sung | Trước | 64,1% | 58,5% | 67,4% | 9/39 |
| 39 bổ sung | Bốn | 76,9% | 74,9% | 66,8% | 14/39 |

Độ chính xác tính theo dự đoán cao nhất trên toàn bộ mẫu trước khi từ chối. Ma trận trong [JSON](recognition.json) có hàng là nhãn thật, cột là dự đoán, theo thứ tự classes. Ngưỡng nhóm quét từ 60% đến 95% trên xác thực, yêu cầu ít nhất 15 mẫu và 90% đúng, dùng 95% khi không đạt. Ảnh trước không đạt mục tiêu 90% ở ngưỡng này. Ngưỡng thành phần tối ưu F1 riêng. Điểm chưa hiệu chuẩn. Chưa đo khả năng từ chối ảnh ngoài phân phối trên một tập đại diện.

Nhóm quần riêng chỉ có 5 mẫu học. Trong 92 mẫu, ảnh bốn góc nhận đúng 3/9 quần, 6 trường hợp còn lại nhầm với chân váy. F1 cổ áo chỉ đạt 25% trên bốn góc. [Kiểm tra ảnh ngoài tập](evidence/recognition-audit.json) gồm áo trắng, đầm xám, ảnh ghép áo xanh và áo hồng, ảnh nhiễu và ảnh trống. Áo hồng không tay bị nhận nhầm có tay. Không có nhãn chuẩn đầy đủ cho ảnh thật để tính độ chính xác. Mỗi ô nên chứa một góc chụp.

## Tái lập

Chạy từ tee/studio với môi trường ../.venv. Mô hình V6 gcd/cnn.py học nhãn thành phần từ mặt nạ tổng thể và độ sáng. Mô hình bench11/model.pt có 75 tên mảnh, 504 cấu trúc biên và 1.419 cặp đường nối. Cả hai checkpoint được giữ nguyên. Thử nghiệm mới dùng PyTorch CPU 2.16.0, ba luồng, hạt giống 1127, AdamW, 24 vòng, chọn vòng 22 theo mất mát xác thực. [Checkpoint](recognition.pt) chứa danh sách thiết kế học và ngưỡng. Mã SHA-256 trong báo cáo JSON. Chạy lại khi có checkpoint chỉ đánh giá lại.

```sh
../.venv/bin/python train_recognition11.py
../.venv/bin/python check_recognition11.py
bash start-v11.sh
```

Kiểm tra trình duyệt bằng check-vi.cjs với Playwright và BROWSER_BIN là đường dẫn Chromium. Xem [ảnh RGB](evidence/vi-rgb.jpg), [bốn góc](evidence/vi-four.jpg), [đầm xám](evidence/vi-slate-review.jpg), [nam](evidence/vi-male.jpg), [nữ](evidence/vi-female.jpg) và [điện thoại](evidence/vi-mobile.jpg). Các trang /editor, /pink-blouse.html và /green-tee.html dùng quy trình tiếng Việt hiện tại. Trang chỉnh rập theo loại cũ không còn được mở qua /editor. Tệp cũ vẫn còn trong dự án.
