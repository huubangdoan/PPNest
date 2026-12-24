# Kiểm tra ảnh sản phẩm trên V11

Trong /studio, ảnh được đọc và nhận diện trước khi dựng rập. Bước 2 chỉ ra mảnh rời và số cạnh gây xung đột. Bước 4 có thể tiếp tục chặn bản xem trước khi vải xuyên cơ thể, bị trượt hoặc có lỗ hở chưa xác nhận. Nhãn ảnh và điểm phân loại không mở khóa 3D.

## Thay đổi

- Xoay theo EXIF, ghép nền cho ảnh trong suốt, đo độ tương phản theo kênh màu, tách vật thể trên nền trơn bằng ngưỡng Otsu và kiểm tra vùng rời ở hai ngưỡng. Không lấp lỗ bên trong. Khi nghi ngờ có nhiều hình, yêu cầu tách góc chụp.
- Kết hợp điểm phân loại với bằng chứng thành phần từ CNN V6 trên ảnh gốc đã tách nền và ảnh lật. Quan hệ nhóm với thành phần lấy từ nhãn của 371 thiết kế học. Chọn hệ số 0,25 trên 87 thiết kế xác thực đã biến đổi màu, nền và nhiễu, trong các giá trị 0, 0,25, 0,5, 1. Không học lại trọng số. V6 từng học trên tập cục bộ rộng hơn. Chỉ dùng 92 mẫu hồi quy cũ để so sánh, không coi kết quả là kiểm định độc lập. Điểm mô hình chưa hiệu chuẩn.
- Đường may dùng bằng chứng khác với nhãn trang phục. Khi cạnh dài ngắn không khớp, xét đề xuất từ chính mô hình rập đã vượt ngưỡng hiện có, cùng cặp mảnh, có bằng chứng theo cấu trúc cạnh trong tập huấn luyện V11. Giữ nguyên đường may có sẵn khi nhập rập, không đổi tọa độ, đơn vị hay đóng cạnh đánh dấu mở. Vì F1 trên xác thực khi đổi cạnh không tăng, chỉ hiển thị phương án có thể hoàn tác. Không giảm ngưỡng kiểm tra. Tự ghép các cạnh còn trống vẫn là giả thuyết và cần người dùng kiểm tra.

## Kết quả hồi quy

| Chỉ số | Trước | Sau |
|---|---:|---:|
| Đúng nhóm từ mặt trước | 74/92 | 79/92 |
| F1 vĩ mô mặt trước | 66,2% | 83,8% |
| Đúng nhóm từ bốn góc | 77/92 | 81/92 |
| F1 vĩ mô bốn góc | 74,3% | 86,7% |
| Áo riêng, mặt trước | 24/28 | 22/28 |
| Áo riêng, bốn góc | 24/28 | 23/28 |
| Áo có cổ, từng cách nhập | 4/5 | 4/5 |
| Thân trên kèm phần váy, từng cách nhập | 29/32 | 30/32 |
| Độ trùng khớp rập | 59,05% | 59,05% |
| F1 may trực tiếp | 43,12% | 43,12% |

Các ảnh bốn góc có 65/92 mẫu vượt ngưỡng điểm và không bị đánh dấu cần xem lại phần nhận diện. Ảnh đơn luôn cần kiểm tra. Trong 28 áo riêng, 3 mẫu vẫn bị nhầm với nhóm kèm phần váy ở mỗi cách nhập. Áo có cổ không đồng nghĩa với polo. Không có thêm ảnh polo được gắn nhãn riêng.

Đầu vào dựng rập của cả 92 mẫu giống trước. 74 bị chặn trước mô phỏng, 18 chạy mô phỏng, 2 có bản xem trước khi chạy lại và 3 mẫu bổ sung có bản xem trước khi thử gợi ý. Có 6 mẫu có phương án đổi cạnh. Nếu áp dụng tất cả, F1 đường may giảm từ 43,12% xuống 43,08%. Bản kiểm tra trên rập đã lưu trước đây cho phép 1/92 bản xem trước. Mẫu rand_2XXVP4IOR8 có kết quả trượt khác nhau theo cách chạy, dù tọa độ đường bao khác dưới 0,001 mm. Không tính đây là cải thiện vật lý. Xem trước cũng chưa phải xác nhận vừa vặn.

[Chi tiết 92 mẫu](product-checks.json) và [5 ảnh kiểm tra thêm](evidence/product-extra.json) gồm đầm xám, áo trắng, ảnh ghép áo xanh, áo hồng và ảnh áo phông trắng. Cả năm chưa đạt kiểm tra dựng 3D tự động từ một ảnh. Ảnh riêng do khách hàng cung cấp và ảnh chụp màn hình tương ứng chỉ được lưu cục bộ bên ngoài dự án.

Từ tee/studio, chạy validate_product11.py để kiểm tra kết hợp điểm, regression_product11.py để so sánh các mẫu, và test_product11.py để kiểm tra đường bao, cạnh mở và bảo toàn hình học. Dùng bench11/check-product.cjs với Playwright, tên lần chạy, thư mục JPEG đầu vào và thư mục ảnh chụp riêng. Không sử dụng ảnh khách hàng để chọn ngưỡng hay huấn luyện.

## Bản hiện tại: chỉ dùng hình dáng, mọi đường may đều khép

Các bảng phía trên mô tả bản trước.

- Ảnh được đổi thành đường bao một màu trước khi vào mô hình. Hình in, màu, nếp gấp và bóng không ảnh hưởng kết quả. Lỗ lớn trùng màu nền vẫn được coi là khoảng hở của hình dáng.
- recognition-shape.pt gồm 5 mạng nhỏ học từ đường bao của 752 thiết kế (train_shape11.py), chọn vòng học trên 117 mẫu xác thực. Mô hình xem cả đường bao lật gương.
- structure11.py chọn trọn một thiết kế trong tập học. Ảnh đối xứng thì mảnh trái phải phải đi theo cặp.
- sew11.py dịch các góc ít nhất có thể để hai cạnh của mỗi đường may khớp nhau. Đường nhún giữ tỉ lệ của thiết kế gốc. Rập có mảnh rời, cạnh dùng hai lần, đường bao tự cắt hoặc lệch quá 1 mm bị loại.
- Bước 2 cho phép chỉnh loại đồ, thành phần và kiểu cổ.

| 92 mẫu mô phỏng đã dùng trước đây | Bản cũ, bốn góc | Mới, ảnh trước | Mới, bốn góc |
|---|---:|---:|---:|
| Đúng nhóm trang phục | 81 | 85 | 86 |
| Bị chặn ở bước ghép | 74 | 0 | 0 |
| Khép kín mọi đường may trong mô phỏng | chưa đo | 92 | 92 |
| Có bản xem trước 3D | 2 | 27 | 28 |
| Đạt toàn bộ kiểm tra độ vừa | chưa đo | 1 | 0 |
| Độ trùng khớp rập | 59,05% | 60,21% | 60,56% |
| F1 đường may so với rập gốc | 43,1% | 40,2% | 41,2% |

Khâu khép được không có nghĩa là vừa người hay giống hệt áo thật. Chạy lại bằng regression_structure11.py, thêm front để chỉ dùng ảnh trước. [Bốn góc](structure-checks.json) và [ảnh trước](structure-checks-front.json).

## Cập nhật: cắt thẳng theo đường bao, 3D không bị chặn

Phần này thay cho cách chọn mẫu ở trên đối với áo, đầm và chân váy.

- outline11.py cắt một thân trước, một thân sau và hai tay từ đường bao ảnh trước. Đường vai, sườn, lai và tay theo ảnh. Vòng nách, độ sâu cổ trước và kích thước thật là ước lượng. Có thể nhập chiều rộng và chiều dài đo được ở bước 2.
- Quần, mũ trùm, cổ rời, măng sét, cạp và đường bao không rõ nách hoặc lai vẫn dùng thư viện mẫu.
- quality11.generate luôn trả về 3D nếu mặt vải ráp kín. Khi không qua kiểm tra độ vừa, áo được giữ ở vai hoặc eo, có nhãn "Xem cơ bản" và fit.pass là false.

| 92 mẫu mô phỏng, chỉ ảnh trước | Trước | Bây giờ |
|---|---:|---:|
| Hiện được 3D | 27 | 92 |
| Đạt toàn bộ kiểm tra độ vừa | 1 | 13 |
| Cắt theo đường bao | 0 | 66 |
| Độ trùng khớp với rập gốc | 60,21% | 43,60% |
| F1 đường may so với rập gốc | 40,2% | 18,7% |

Hai chỉ số cuối giảm vì rập mới cố ý bỏ ly và đường chia thân của bộ dữ liệu.
