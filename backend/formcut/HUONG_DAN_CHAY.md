# Hướng dẫn chạy PPNest và Formcut

Nhánh `ppnest-formcut` có đủ hai phần:

| Phần | Thư mục | Địa chỉ |
|---|---|---|
| PPNest: đơn hàng, xếp vải | `frontend/` | http://localhost:1420 |
| Formcut: tách rập từ ảnh, mặc thử 3D | `backend/formcut/`, giao diện ở `frontend/formcut/` | http://localhost:8775 |

Màn **Tách rập từ ảnh** trong PPNest dùng Formcut, nên cần chạy cả hai cùng lúc.

## 1. Cài đặt (một lần)

Cần Git, Node.js 20 trở lên và Python 3.11.

```sh
git clone -b ppnest-formcut https://github.com/huubangdoan/PPNest.git
cd PPNest
```

Formcut:

```sh
cd backend/formcut
python3.11 -m venv tee/.venv
tee/.venv/bin/pip install -r tee/requirements.txt
tee/.venv/bin/pip install torch==2.16.0 --index-url https://download.pytorch.org/whl/cpu
cd ../..
```

PPNest:

```sh
cd frontend
npm install
cd ..
```

## 2. Chạy

Cửa sổ dòng lệnh thứ nhất, từ thư mục `PPNest`:

```sh
sh backend/formcut/tee/studio/start-v11.sh
```

Cửa sổ thứ hai, từ thư mục `PPNest`:

```sh
cd frontend
npm run dev
```

Mở http://localhost:1420. Nhấn `Ctrl + C` ở mỗi cửa sổ để dừng.

### Windows (PowerShell)

Cài một lần, từ thư mục `PPNest`:

```powershell
cd backend\formcut
py -3.11 -m venv tee\.venv
tee\.venv\Scripts\pip install -r tee\requirements.txt
tee\.venv\Scripts\pip install torch==2.16.0 --index-url https://download.pytorch.org/whl/cpu
```

Mỗi lần dùng, mở Formcut ở một cửa sổ riêng, từ thư mục `PPNest`, và để cửa sổ đó mở:

```powershell
cd backend\formcut\tee\studio
..\.venv\Scripts\python v11.py
```

Mở http://localhost:8775. Thấy trang Formcut thì quay lại PPNest và bấm **Thử lại**.

Các lệnh Linux đã chạy thử. Các lệnh Windows chưa được chạy trên máy Windows.

## 3. Dùng màn Tách rập từ ảnh

1. Tải ảnh mặt trước, một trang phục trên nền trơn.
2. Bấm **Dự đoán các mảnh rập**. Nếu nhận sai loại, chọn lại ở **Loại trang phục** rồi bấm **Dựng lại rập**.
3. Xem các mảnh rập và mục **Rập tương tự trong bộ dữ liệu**.
4. Chọn số đo, rồi mở **Thử đồ 3D**.

## 4. So sánh với bộ dữ liệu

- Nguồn: 752 bộ rập huấn luyện trong GarmentCodeData v2 (`backend/formcut/tee/studio/gcd/split9`).
- Cách so: ghép các mảnh thành hình thân trước và thân sau, đưa về cùng chiều cao, rồi tính phần diện tích trùng nhau. Chỉ so với rập cùng loại và cùng có tay hoặc không tay.
- Phần trăm chỉ nói về hình dáng thân. Tay, cổ, mũ và kích thước thật không tính vào.
- Khi bỏ bộ lọc loại trang phục, 93% trong 92 mẫu kiểm tra có rập giống nhất cùng loại với mẫu.
- Rập tìm được chỉ để tham khảo, không thay rập của bạn.
- Dữ liệu xếp vải AABMT không dùng ở đây. Các mảnh không ghi tên bộ phận, và khi thử với một áo không tay, mảnh gần nhất lại là nửa tay áo.

## 5. Giới hạn của phần thử đồ

- Người mẫu luôn có cánh tay. Áo có tay hay không phụ thuộc vào rập.
- Ảnh không cho biết kích thước thật. Với áo không tay, vai rập được giới hạn ở 18 cm mỗi bên tính từ giữa cổ, vì vai rộng hơn sẽ rủ xuống bắp tay. Giá trị nằm ở `SLEEVELESS_SHOULDER_CM` trong `backend/formcut/tee/studio/outline11.py`.
- Rập từ ảnh chỉ có thân và tay. Nơ, nút và cổ áo không được dựng.
- Kết quả là mô phỏng. Hãy đo và may thử trước khi cắt.

## 6. Lỗi thường gặp

| Hiện tượng | Cách xử lý |
|---|---|
| Màn Tách rập báo **Formcut chưa chạy** | Chạy lệnh Formcut ở mục 2, rồi bấm **Thử lại** |
| Cổng 8775 đang bận | Đặt cùng một cổng khác cho cả hai lệnh, ví dụ `FORMCUT_PORT=8777 sh backend/formcut/tee/studio/start-v11.sh` và `FORMCUT_PORT=8777 npm run dev` |
| Xếp vải ghi **Mock Fallback** | Bộ giải có sẵn là tệp Windows (`nesting-cli.exe`). Trên Linux và macOS, kết quả xếp vải chỉ là mô phỏng |
| Nút **Đầm xám** không mở được | Cần ảnh mẫu riêng: `sh backend/formcut/tee/studio/start-v11.sh duong-dan-anh.jpg` |

## 7. Kiểm tra

```sh
cd backend/formcut/tee/studio
../.venv/bin/python -m unittest test_similar11
```

```sh
cd frontend
npm run build
```
