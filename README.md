<h1 align="center">PPNest</h1>

<p align="center">
  <a href="https://opus-demo.tail1e0008.ts.net"><img src="https://img.shields.io/badge/Live_Demo-PPNest-08356c" alt="Live Demo"></a>
  <a href="https://github.com/huubangdoan/PPNest/actions/workflows/update-contributors.yml"><img src="https://github.com/huubangdoan/PPNest/actions/workflows/update-contributors.yml/badge.svg" alt="Contributors CI"></a>
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=white" alt="React 19">
  <img src="https://img.shields.io/badge/Rust-nesting--cli-DEA584?logo=rust&logoColor=white" alt="Rust nesting-cli">
  <img src="https://img.shields.io/badge/Tauri-v2-24C8DB?logo=tauri&logoColor=white" alt="Tauri v2">
  <img src="https://img.shields.io/badge/Python-3.11-3776AB?logo=python&logoColor=white" alt="Python 3.11">
  <img src="https://img.shields.io/badge/Docker-ready-2496ED?logo=docker&logoColor=white" alt="Docker ready">
</p>

<p align="center">
  <b>Hệ thống Xếp vải (Nesting), Lập Kế hoạch Cắt &amp; Quản lý Rập — PPJ GROUP</b><br>
  Giác sơ đồ tự động, tối ưu định mức vải, mô phỏng 3D và tách rập từ hình ảnh
</p>

<p align="center">
  <a href="#trải-nghiệm-trực-tuyến-demo">Demo trực tuyến</a> ·
  <a href="#tính-năng-chính">Tính năng</a> ·
  <a href="#hướng-dẫn-sử-dụng">Cách sử dụng</a> ·
  <a href="#bắt-đầu-nhanh">Hướng dẫn chạy</a> ·
  <a href="#chạy-bằng-docker">Docker</a> ·
  <a href="#dòng-lệnh-cli--validator">CLI &amp; Validator</a> ·
  <a href="#thành-viên-nhóm">Thành viên nhóm</a>
</p>

<p align="center">
  <a href="#tính-năng-chính"><img src="docs/images/01-dashboard.png" width="32%" alt="Tổng quan xưởng cắt"></a>
  <a href="#tính-năng-chính"><img src="docs/images/02-cutplan-overview.png" width="32%" alt="Kế hoạch cắt và chọn phương án"></a>
  <a href="#tính-năng-chính"><img src="docs/images/03-markers.png" width="32%" alt="Sơ đồ giác vải đa giác 2D"></a>
  <a href="#tính-năng-chính"><img src="docs/images/05-garment-3d.png" width="32%" alt="Mô phỏng trang phục 3D theo cỡ"></a>
  <a href="#tính-năng-chính"><img src="docs/images/06-orders.png" width="32%" alt="Quản lý đơn hàng và lịch sử chạy"></a>
  <a href="#tính-năng-chính"><img src="docs/images/07-formcut-pattern.png" width="32%" alt="Tách rập từ ảnh — Formcut"></a>
</p>

PPNest tính toán kế hoạch cắt và sơ đồ giác vải cho xưởng may. Từ đầu vào là đơn hàng dạng **JSON** hoặc **Excel** (gồm khổ vải `W` tính bằng mm, số lượng từng cỡ và tọa độ đa giác của các mảnh rập), hệ thống tự động tìm phương án chia sơ đồ, số bàn trải, vị trí đặt từng chi tiết, kèm báo cáo định mức và **8 chỉ tiêu** đánh giá.

Ứng dụng hỗ trợ nhiều hình thức sử dụng: **giao diện Web (React + Vite)**, **ứng dụng Desktop (Tauri v2)**, **Docker container** gộp trọn bộ (có mật khẩu bảo vệ), và **công cụ dòng lệnh Rust (`nesting-cli`)** kèm **bộ kiểm tra Python (`validator.py`)**.

## Trải nghiệm trực tuyến (Demo)

> [!IMPORTANT]
> ### [Truy cập Demo trực tuyến — https://opus-demo.tail1e0008.ts.net](https://opus-demo.tail1e0008.ts.net)
>
> [![Mở Live Demo PPNest](https://img.shields.io/badge/Live_Demo-PPNest-08356c?style=for-the-badge)](https://opus-demo.tail1e0008.ts.net)

## Ứng dụng thực tế

| Ứng dụng | Nhu cầu thực tế trong xưởng may | Phân hệ sử dụng |
|:--|:--|:--|
| **Lập kế hoạch cắt cả đơn hàng nhiều cỡ** | Chia sơ đồ, kiểm soát số lớp trải tối đa mỗi bàn và chiều dài bàn cắt để tối thiểu hóa tổng mét vải sử dụng | **Kế hoạch cắt** |
| **Giác một sơ đồ nhanh (tự nhập hoặc gợi ý bộ)** | Giác lẻ theo chiều dài bàn cắt hoặc tổng số bộ, chỉnh sửa trực tiếp vị trí chi tiết ngay trên sơ đồ | **Kế hoạch cắt** |
| **Kiểm soát vải sọc, vải có tuyết / chiều & khoảng hở dao cắt** | Áp dụng quy tắc 1 chiều, mỗi bộ 1 chiều, tự do 0°/180° và đặt khoảng hở tối thiểu giữa các chi tiết (mm) | **Kế hoạch cắt** & **Rust Solver CLI** |
| **Số hóa rập từ ảnh mẫu & tìm rập tương tự** | Chụp ảnh mặt trước trang phục trên nền trơn, dựng mảnh rập 2D và so sánh với 752 bộ rập trong GarmentCodeData v2 | **Tách rập từ ảnh (Formcut)** |
| **Kiểm tra dáng & so sánh cỡ trên mô hình 3D** | Ráp rập tự động ngay trên trình duyệt, xem Mặt trước / Bên hông / Mặt sau cho các cỡ XS–XXL | **Mô phỏng 3D** & **Formcut** |
| **Theo dõi năng suất & lịch sử đơn hàng xưởng cắt** | Tổng hợp mét vải sử dụng, hiệu suất trung bình, vải thừa, lịch cập nhật theo ngày và khôi phục đơn đã xóa | **Tổng quan** & **Đơn hàng** |

## Tính năng chính

| Tính năng | Ảnh chụp thực tế |
|:--|:--|
| **Kế hoạch cắt & Giác sơ đồ** `CutPlanView` · `nesting-cli` · `giac90`<br>Nhập đơn hàng từ JSON hoặc Excel (có tải file mẫu), tổ chức đơn theo cây thư mục kéo-thả và phát trực tiếp (stream) phương án mới ngay khi bộ giải tìm thấy.<br><br>3 chế độ cắt (`Cắt cả đơn`, `Một sơ đồ, gợi ý bộ`, `Một sơ đồ, tự nhập`) · cây thư mục kéo-thả · chỉnh sửa sơ đồ trực tiếp (`MarkerEditor`) · xuất báo cáo & JSON kết quả | <img src="docs/images/02-cutplan-overview.png" width="480" alt="Kế hoạch cắt và chọn phương án"> |
| **Xếp vải đa giác 2D & Xác thực hình học** `nesting-core` · `Sparrow` · `validator.py`<br>Bộ giải viết bằng Rust kết hợp Sparrow (`jagua-rs`) và bộ giải cụm `giac90` cho bài toán nhiều cỡ có khoảng hở.<br><br>Đa giác & hình tròn · vải trơn / vải sọc · khoảng hở tối thiểu (`minGapMm`) · xoay 0°/180° theo từng bộ hoặc chi tiết · xác thực độc lập không chồng lấn, không vượt biên | <img src="docs/images/03-markers.png" width="480" alt="Sơ đồ giác vải đa giác 2D"> |
| **Tách rập từ ảnh & Đối chiếu kho rập** `DigitizerView` · `Formcut V11`<br>Nhúng trực tiếp Formcut (`http://localhost:8775` qua proxy `/formcut/`), hỗ trợ tách mảnh rập từ ảnh trang phục nền trơn và tham khảo mẫu gần nhất.<br><br>Nhận diện loại trang phục · dựng lại rập 2D · so sánh 752 bộ rập GarmentCodeData v2 · mô phỏng 3D bốn cỡ S, M, L, XL | <img src="docs/images/07-formcut-pattern.png" width="480" alt="Tách rập từ ảnh — Formcut"> |
| **Mô phỏng trang phục 3D theo cỡ** `GarmentSimulation` · `Three.js`<br>Tự động ráp các mảnh rập từ đơn hàng ngay trên trình duyệt bằng Web Worker, giúp kiểm tra nhanh tỉ lệ và dáng áo/quần giữa các cỡ.<br><br>So sánh tỉ lệ thật giữa các cỡ (XS–XXL) · xoay góc nhìn mượt · chuyển nhanh Mặt trước / Bên hông / Mặt sau | <img src="docs/images/05-garment-3d.png" width="480" alt="Mô phỏng trang phục 3D theo cỡ"> |
| **Tổng quan xưởng cắt & Quản lý đơn hàng** `DashboardView` · `OrdersView` · `DeskShell`<br>Không gian làm việc thống nhất cho quản lý đơn hàng, theo dõi hiệu suất và tra cứu lịch sử các lần chạy.<br><br>4 thẻ chỉ số xưởng cắt · biểu đồ hiệu suất & tiến độ · lịch cập nhật theo ngày · xem dạng bảng/thẻ · lưu lịch sử nhiều lần chạy (`resultHistory`) · tìm nhanh `Ctrl + G` · Sáng/Tối · xóa đơn hoàn tác trong 10 giây (`db/trash/`) | <img src="docs/images/01-dashboard.png" width="480" alt="Tổng quan xưởng cắt"> |

## Mục tiêu tối ưu & Chỉ tiêu đánh giá

* **3 chế độ lập sơ đồ:**
  * **Cắt cả đơn:** tự động chia sơ đồ, số lớp và số bàn trải cho đủ toàn bộ đơn hàng.
  * **Một sơ đồ, gợi ý bộ:** tự chia số bộ từng cỡ theo chiều dài bàn cắt hoặc tổng số bộ yêu cầu.
  * **Một sơ đồ, tự nhập:** người dùng nhập trực tiếp số bộ cho từng cỡ trên một sơ đồ.
* **Quy tắc chiều vải:** `Tất cả 1 chiều` (`one-way`), `Mỗi bộ 1 chiều` (`per-set`), hoặc `Tự do (0° hoặc 180°)` (`free`), kèm tùy chọn góc xoay cho từng chi tiết/bộ.
* **Ràng buộc vật lý & thời gian:** số lớp tối đa mỗi bàn trải (`maxLayers`, mặc định `80`, tối đa `80` lớp), số bộ tối đa mỗi sơ đồ (`maxSets`), chiều dài bàn cắt (`maxLength`, mặc định `8.000 mm`, tối đa `8.000 mm`), khoảng hở tối thiểu giữa 2 tấm vải (`minGapMm`), giới hạn thời gian chạy hoặc hẹn giờ dừng theo mốc `HH:MM`.
* **8 chỉ tiêu đánh giá tự động:** `Số lượng sơ đồ`, `Số bàn trải`, `Chiều dài từng sơ đồ`, `Hiệu suất từng sơ đồ`, `Tổng lượng vải sử dụng`, `Định mức (m/sản phẩm) bình quân và theo từng cỡ`, `Lượng vải thừa`, `Thời gian xử lý`.

## Hướng dẫn sử dụng

### 1. Lập kế hoạch cắt & Giác sơ đồ (`Kế hoạch cắt`)

#### Tải đơn hàng / tệp rập lên

<p align="center">
  <img src="docs/images/02a-cutplan-upload.png" width="92%" alt="Màn hình tải tệp JSON và thư mục đơn hàng trong Kế hoạch cắt">
</p>

- **Tải tệp JSON đơn lẻ hoặc nhiều tệp:** bấm **Chọn tệp JSON** ở vùng giữa màn hình (khi chưa chọn đơn) hoặc **Tải JSON lên** ở cuối cột **Đơn cắt** bên trái.
- **Tải cả thư mục đơn hàng:** bấm biểu tượng thư mục (**Tải thư mục đơn hàng (.json)**) cạnh nút **Tải JSON lên**; phần mềm tự lọc các tệp `.json` và giữ cấu trúc thư mục con trong cây **Đơn cắt**.
- **Kéo-thả trực tiếp:** kéo-thả tệp `.json` hoặc cả thư mục vào màn hình (có thể thả thẳng vào một thư mục trên cột **Đơn cắt** để đưa vào đúng nhóm); khi đang mở đơn, kéo-thả tệp `.xlsx` sẽ nhập số lượng và thông số cho đơn đó.
- **Nhập số lượng & thông số từ Excel:** mở đơn → bấm **Thiết lập** → mục **Số lượng** → **Tải mẫu** (`.xlsx`) và **Nhập từ Excel**.

#### Chọn thông số trong bảng `Thiết lập`

Bấm nút **Thiết lập** ở góc phải phía trên đơn hàng để mở đầy đủ 4 nhóm thông số sau:

<p align="center">
  <img src="docs/images/02b-cutplan-settings.png" width="92%" alt="Toàn cảnh bảng Thiết lập thông số trong Kế hoạch cắt">
</p>

##### a. Nhóm `Số lượng`

- Nhập trực tiếp số lượng nguyên không âm cho từng cỡ (`Cỡ S`, `M`, `L`, `XL`...). Tổng số sản phẩm phải **≥ 1**.
- **Nhập từ Excel** / **Tải mẫu**: tải tệp mẫu `.xlsx` điền sẵn theo đơn hiện tại, sửa số lượng trên Excel rồi bấm **Nhập từ Excel** (hoặc kéo-thả trực tiếp tệp `.xlsx` vào màn hình).
- **Lấy lại số từ tệp JSON**: khôi phục số lượng gốc trong tệp `.json` ban đầu.
- **Hoàn tác** / **Lưu số lượng**: hủy hoặc lưu thay đổi số lượng.
  > **Lưu ý:** Khi đổi số lượng, kế hoạch cắt cũ sẽ được xóa khi bấm **Lưu số lượng** hoặc **Tính lại** để tránh lệch số liệu.

##### b. Nhóm `Cách cắt` (3 chế độ)

| Chế độ | Mô tả | Nút chạy / Kết quả |
|:--|:--|:--|
| **`Cắt cả đơn`** *(mặc định)* | Phần mềm tự chia sơ đồ, số lớp và số bàn trải cho đủ toàn bộ số lượng đơn hàng. | Trả về nhiều phương án để so sánh (đề xuất **Ít vải nhất**). |
| **`Một sơ đồ, gợi ý bộ`** | Phần mềm tự chia tỉ lệ số bộ từng cỡ trên **1 sơ đồ** dựa theo chiều dài bàn cắt hoặc tổng số bộ; hiển thị ngay ước tính số bộ mỗi cỡ và chiều dài sơ đồ (m). | Tự thêm/bớt bộ khi giác để vừa chiều dài bàn cắt (tối đa theo giới hạn đặt ra). |
| **`Một sơ đồ, tự nhập`** | Hiện thêm các ô **`Số bộ cỡ S / M / L / XL...`** để bạn nhập chính xác số bộ cho từng cỡ trên một sơ đồ. | Nút chạy đổi thành **Giác sơ đồ** và xếp đúng tỉ lệ đã nhập. |

**Khổ vải (mm)** lấy từ `W` trong tệp JSON và sửa được ngay trên web hoặc trong tệp Excel. Khổ mới phải đủ rộng cho chi tiết lớn nhất; đổi khổ thì kế hoạch cũ của đơn bị bỏ, cần tính lại. Bấm **Lấy lại ... mm từ tệp JSON** để về khổ ban đầu.

##### c. Nhóm `Giới hạn` *(Bỏ trống để phần mềm đề xuất)*

| Thông số | Áp dụng cho chế độ | Mặc định / Giới hạn | Tác dụng |
|:--|:--|:--|:--|
| **`Số lớp tối đa mỗi bàn (≤ 80)`** | `Cắt cả đơn` | Mặc định `80` (tối đa `80`) | Giới hạn số lớp vải chồng lên nhau trên mỗi bàn trải. |
| **`Số bộ tối đa mỗi sơ đồ`** / **`Tổng số bộ`** | `Cắt cả đơn` / `Một sơ đồ, gợi ý bộ` | Trống (tự đề xuất) | Giới hạn tổng số bộ quần áo xếp trên cùng 1 sơ đồ. |
| **`Chiều dài bàn cắt (mm, ≤ 8.000)`** | Cả 3 chế độ | Mặc định `8.000` (tối đa `8.000 mm`) | Khống chế chiều dài tối đa của mỗi sơ đồ theo kích thước bàn cắt thực tế. |

##### d. Nhóm `Khi tính`

| Thông số | Các lựa chọn | Hướng dẫn chọn & Chi tiết |
|:--|:--|:--|
| **`Thời gian mỗi đơn`** | `Phần mềm tự dừng`<br>`30 giây` · `1 phút` · `3 phút`<br>`Tự nhập` (`giây` / `phút`)<br>`Hẹn giờ kết thúc` (`HH:MM`) | • **`Phần mềm tự dừng`**: tự kết thúc khi không cải thiện thêm (trần tự động **600 giây** cho `Cắt cả đơn`, **60 giây** cho `Một sơ đồ`).<br>• **`Tự nhập`**: đặt chính xác thời lượng chạy theo **giây** hoặc **phút**.<br>• **`Hẹn giờ kết thúc`**: nhập mốc `Kết thúc lúc` (`HH:MM`); nếu giờ đã qua trong ngày sẽ tự chuyển sang ngày mai và tự chia thời gian bình quân cho từng tệp khi chạy hàng loạt (`Chọn nhiều`). |
| **`Chiều đặt chi tiết`** | `Tất cả 1 chiều`<br>`Mỗi bộ 1 chiều` *(mặc định)*<br>`Tự do (0° hoặc 180°)` | • **`Tất cả 1 chiều`**: mọi chi tiết cùng hướng `0°` (dùng cho vải có tuyết, nhung/nỉ, họa tiết định hướng 1 chiều).<br>• **`Mỗi bộ 1 chiều`**: các chi tiết trong cùng 1 bộ cùng chiều; mở mục **`Chiều từng bộ`** để đặt nhanh (`Xen kẽ`, `Tất cả 0°`, `Tất cả 180°`, `Tự động`) hoặc chọn `Tự động / 0° / 180°` riêng cho từng `Bộ 1..24` (bấm **`+ Thêm bộ`** để mở rộng).<br>• **`Tự do (0° hoặc 180°)`**: mỗi chi tiết tự do xoay `0°` hoặc `180°` để đạt hiệu suất cao nhất (dùng cho vải trơn); mở mục **`Góc xoay từng chi tiết`** để khóa góc riêng cho từng mã mảnh (`BGC`, `BK1`, `FP`, `FT`...). |
| **`Khoảng tối thiểu giữa 2 tấm vải (mm)`** | Số `≥ 0` *(hỗ trợ số thập phân)* | Mặc định `0 mm`. Nhập ví dụ `1` hoặc `2.5` mm khi cần chừa khe an toàn cho dao cắt hoặc vải dễ tưa mép. |

| **`Mỗi bộ 1 chiều` + `Hẹn giờ kết thúc` + `Chiều từng bộ`** | **`Một sơ đồ, tự nhập` + `Tự do (0° hoặc 180°)` + `Góc xoay từng chi tiết`** |
|:--|:--|
| <img src="docs/images/02c-cutplan-directions.png" width="440" alt="Thiết lập hẹn giờ kết thúc và chiều từng bộ"> | <img src="docs/images/02d-cutplan-piece-rotations.png" width="440" alt="Thiết lập một sơ đồ tự nhập và góc xoay từng chi tiết"> |

#### Quy trình thực hiện

<p align="center">
  <img src="docs/images/guide-cutplan.gif" width="90%" alt="GIF hướng dẫn 7 bước lập kế hoạch cắt và giác sơ đồ">
</p>

1. **Tải tệp đơn hàng lên:** Tải tệp `.json`, tải cả thư mục `.json` hoặc kéo-thả trực tiếp vào màn hình (có thể gom nhóm theo thư mục kéo-thả trong cột **Đơn cắt**).
2. **Mở `Thiết lập` & chạy tính:** Chỉnh số lượng từng cỡ (hoặc nhập từ Excel), chọn chế độ cắt, giới hạn bàn/lớp/bộ, thời gian chạy, chiều đặt chi tiết và khoảng hở tối thiểu, rồi bấm **Tính cách cắt** / **Tính lại** / **Giác sơ đồ**.
3. **Chọn phương án cắt:** So sánh các phương án được hệ thống stream trực tiếp theo thời gian thực (mặc định đề xuất phương án **Ít vải nhất**).
4. **Xem & chỉnh sơ đồ giác 2D:** Mở tab **Sơ đồ giác**, xem hình từng sơ đồ có thước đo khổ vải và chú giải màu theo cỡ. Bấm **Chỉnh tay** để dịch chuyển chi tiết hoặc **Tải hình** để xuất ảnh sơ đồ.
5. **Kiểm tra 8 chỉ tiêu & xuất kết quả:** Mở tab **8 chỉ tiêu** để kiểm tra số bàn, định mức từng cỡ, mét vải thừa và thời gian xử lý; bấm **Tải báo cáo** hoặc **Xuất kết quả**.
6. **Xem mô phỏng 3D theo cỡ:** Mở tab **Mô phỏng 3D** để đối chiếu dáng và số đo các cỡ (S, M, L, XL...), xoay góc nhìn **Mặt trước / Bên hông / Mặt sau**.

<details>
<summary>Xem ảnh chụp từng bước (Kế hoạch cắt)</summary>

| Bước | Ảnh màn hình |
|:--|:--|
| **Bước 1 — Tải tệp JSON hoặc thư mục đơn hàng lên** | <img src="docs/images/02a-cutplan-upload.png" width="540" alt="Tải tệp JSON và thư mục đơn hàng trong Kế hoạch cắt"> |
| **Bước 2 — Mở Thiết lập: Số lượng, Cách cắt, Giới hạn &amp; Khi tính** | <img src="docs/images/02b-cutplan-settings.png" width="540" alt="Bảng Thiết lập thông số cắt"> |
| **Bước 3 — Hẹn giờ kết thúc, Chiều từng bộ &amp; Khoảng hở** | <img src="docs/images/02c-cutplan-directions.png" width="540" alt="Chiều từng bộ và hẹn giờ kết thúc"> |
| **Bước 4 — Một sơ đồ tự nhập &amp; Góc xoay từng chi tiết** | <img src="docs/images/02d-cutplan-piece-rotations.png" width="540" alt="Góc xoay từng chi tiết"> |
| **Bước 5 — Chọn phương án cắt tối ưu** | <img src="docs/images/02-cutplan-overview.png" width="540" alt="Chọn phương án cắt"> |
| **Bước 6 — Xem &amp; chỉnh sửa sơ đồ giác 2D** | <img src="docs/images/03-markers.png" width="540" alt="Sơ đồ giác 2D"> |
| **Bước 7 — Kiểm tra 8 chỉ tiêu kỹ thuật** | <img src="docs/images/04-indicators.png" width="540" alt="Bảng 8 chỉ tiêu kỹ thuật"> |
| **Bước 8 — Mô phỏng 3D các cỡ từ bộ rập** | <img src="docs/images/05-garment-3d.png" width="540" alt="Mô phỏng 3D theo cỡ"> |

</details>

<details>
<summary>Định dạng tệp JSON đơn hàng mẫu</summary>

```json
{
  "W": 1500,
  "order": {
    "S": 170,
    "M": 170,
    "L": 135,
    "XL": 95
  },
  "pieces": [
    {
      "id": "FR",
      "size": "S",
      "quantity": 1,
      "vertices": [[1.831, 286.421], [5.895, 0], [347.274, 24.991], [539.448, 297.884]]
    }
  ]
}
```

- `W`: khổ vải (mm), là số dương.
- `order`: số lượng sản phẩm nguyên không âm cho từng cỡ.
- `pieces`: danh sách chi tiết; mỗi chi tiết cần `id`, `size`, `quantity` (nguyên ≥ 1) và mảng đỉnh `vertices` (tối thiểu 3 điểm có diện tích dương).

</details>

### 2. Theo dõi tổng quan & Quản lý đơn hàng (`Tổng quan` & `Đơn hàng`)

<p align="center">
  <img src="docs/images/guide-orders-dashboard.gif" width="90%" alt="GIF hướng dẫn sử dụng Tổng quan, Đơn hàng, Tìm nhanh và Sáng/Tối">
</p>

- **Tổng quan xưởng cắt:** Xem nhanh tổng số đơn, hiệu suất trung bình, tổng mét vải sử dụng, lượng vải thừa, biểu đồ hiệu suất/tiến độ và lịch cập nhật theo ngày.
- **Quản lý đơn hàng:** Lọc theo trạng thái/từ khóa, chuyển đổi linh hoạt giữa dạng **Bảng** và **Thẻ**, mở lại từng lần chạy đã lưu trong lịch sử (`resultHistory`), hoặc chỉnh sửa thông tin đơn.
- **Tìm nhanh (`Ctrl + G`):** Nhấn `Ctrl + G` (hoặc `Cmd + G`) ở bất kỳ màn hình nào để nhảy nhanh tới phân hệ hoặc đơn hàng; bấm biểu tượng mặt trăng/mặt trời để đổi giao diện **Sáng / Tối**.
- **Hoàn tác khi xóa:** Khi xóa đơn hàng hoặc một lần chạy, dữ liệu được chuyển vào `db/trash/` và có thể bấm **Hoàn tác** trong vòng 10 giây.

<details>
<summary>Xem ảnh chụp từng bước (Tổng quan &amp; Đơn hàng)</summary>

| Bước | Ảnh màn hình |
|:--|:--|
| **Tổng quan xưởng cắt** | <img src="docs/images/01-dashboard.png" width="540" alt="Tổng quan xưởng cắt"> |
| **Danh sách đơn hàng (dạng bảng)** | <img src="docs/images/06-orders.png" width="540" alt="Quản lý đơn hàng"> |
| **Tìm nhanh với phím tắt `Ctrl + G`** | <img src="docs/images/06c-awesomebar.png" width="540" alt="Hộp thoại tìm nhanh Ctrl + G"> |

</details>

### 3. Tách rập từ ảnh (`Tách rập từ ảnh` — Formcut)

<p align="center">
  <img src="docs/images/guide-formcut.gif" width="90%" alt="GIF hướng dẫn 3 bước tách rập từ ảnh và mô phỏng 3D với Formcut">
</p>

1. **Bước 1 — Tải ảnh:** Tải lên ảnh **mặt trước** của một trang phục trên nền trơn (có thể thêm mặt sau/hai bên), hoặc chọn các mẫu có sẵn (`Đầm ráp eo`, `Đầm liền`, `Chân váy`, `Áo kiểu`) để thử nhanh.
2. **Bước 2 — Kiểm tra rập:** Bấm **Dự đoán các mảnh rập** (hoặc chỉnh lại **Loại trang phục** → **Dựng lại rập** nếu nhận sai). Xem các mảnh rập 2D và tham khảo mục **Rập tương tự trong bộ dữ liệu** (so khớp trên 752 bộ rập GarmentCodeData v2).
3. **Bước 3 — Xem 3D:** Bấm **Tạo mô phỏng 3D** để xem trang phục trên dáng người Nữ/Nam với bốn cỡ **S, M, L, XL**, đổi màu vải, bật/tắt đường may, xoay góc nhìn và xuất ảnh PNG hoặc mô hình GLB.

<details>
<summary>Xem ảnh chụp từng bước (Tách rập từ ảnh)</summary>

| Bước | Ảnh màn hình |
|:--|:--|
| **Bước 1 — Tải ảnh hoặc chọn mẫu có sẵn** | <img src="docs/images/07a-formcut-upload.png" width="540" alt="Tải ảnh hoặc chọn mẫu trong Formcut"> |
| **Bước 2 — Kiểm tra rập 2D &amp; đối chiếu kho rập** | <img src="docs/images/07-formcut-pattern.png" width="540" alt="Kiểm tra rập 2D và mẫu tương tự"> |
| **Bước 3 — Xem mô phỏng 3D bốn cỡ S, M, L, XL** | <img src="docs/images/08-formcut-3d.png" width="540" alt="Mô phỏng 3D trong Formcut"> |

</details>

> **Lưu ý:** Kết quả tách rập và mô phỏng 3D chỉ mang tính tham khảo (cỡ S, L, XL ước tính theo tỉ lệ từ cỡ M; không dựng nơ, nút hay cổ áo). Hãy đo và may thử trước khi cắt thực tế.

## Bắt đầu nhanh

### Yêu cầu môi trường

- **Node.js** `>= 20` và **npm**
- **Python 3.11** (bản 64-bit; cần khi chạy Formcut, bộ giải cụm `giac90` hoặc script validator)
- **Rust / Cargo** bản ổn định mới nhất và CPU hỗ trợ **AVX2** (khi tự biên dịch lại `nesting-cli` hoặc chạy bản Desktop Tauri; trên Windows cần thêm Visual Studio C++ Build Tools)
- **Docker** (tùy chọn khi chạy gộp cả PPNest + Formcut trong một container)

### Chạy trên trình duyệt Web (Khuyến nghị)

Cài đặt thư viện Frontend và khởi chạy máy chủ phát triển:

```shell
cd frontend
npm install
npm run dev
```

Mở trình duyệt tại **`http://localhost:1420`**. Ở chế độ này, Vite cung cấp sẵn các endpoint nội bộ (`/api/db-tree`, `/api/db-outputs`, `/api/nest`, `/formcut/`) để đọc/lưu dữ liệu trong `db/` và gọi trực tiếp bộ giải `nesting-cli`.

> Trên Windows PowerShell, nếu gặp lỗi chặn script khi gõ `npm`, hãy thay bằng `npm.cmd`.

<details>
<summary>Cài đặt &amp; chạy kèm Formcut (Tách rập từ ảnh) trên Windows</summary>

Cài thư viện Formcut (chạy một lần từ thư mục gốc `PPNest`):

```powershell
cd backend\formcut
py -3.11 -m venv tee\.venv
tee\.venv\Scripts\python -m pip install -r tee\requirements.txt
tee\.venv\Scripts\python -m pip install torch==2.16.0 --index-url https://download.pytorch.org/whl/cpu
cd ..\..
```

Mỗi lần dùng, mở **2 cửa sổ PowerShell** cùng lúc:

- **Cửa sổ 1 (Formcut — `http://localhost:8775`):**
  ```powershell
  cd backend\formcut\tee\studio
  ..\.venv\Scripts\python v11.py
  ```
- **Cửa sổ 2 (PPNest — `http://localhost:1420`):**
  ```powershell
  cd frontend
  npm.cmd run dev
  ```

Xem hướng dẫn chi tiết tại [backend/formcut/HUONG_DAN_WINDOWS.md](backend/formcut/HUONG_DAN_WINDOWS.md).

</details>

<details>
<summary>Cài đặt &amp; chạy kèm Formcut trên Linux</summary>

Cài thư viện Formcut (chạy một lần từ thư mục gốc `PPNest`):

```sh
cd backend/formcut
python3.11 -m venv tee/.venv
tee/.venv/bin/pip install -r tee/requirements.txt
tee/.venv/bin/pip install torch==2.16.0 --index-url https://download.pytorch.org/whl/cpu
cd ../..
```

Mỗi lần dùng, mở **2 cửa sổ terminal**:

- **Cửa sổ 1 (Formcut — `http://localhost:8775`):**
  ```sh
  sh backend/formcut/tee/studio/start-v11.sh
  ```
- **Cửa sổ 2 (PPNest — `http://localhost:1420`):**
  ```sh
  cd frontend
  npm run dev
  ```

Xem hướng dẫn chi tiết tại [backend/formcut/HUONG_DAN_CHAY.md](backend/formcut/HUONG_DAN_CHAY.md).

</details>

### Chạy bằng Docker

Bản Docker gộp giao diện PPNest, bộ giải Rust `nesting-cli` và Formcut vào một địa chỉ duy nhất, có xác thực mật khẩu. Chạy từ thư mục gốc dự án (lần build đầu cần tải khoảng 1,5 GB thư viện):

```sh
docker build -f backend/Dockerfile -t ppnest .
docker run -p 8080:8080 -e APP_PASSWORD=MAT_KHAU_CUA_BAN -v ppnest-db:/app/db ppnest
```

Mở **`http://localhost:8080`**, đăng nhập với tên **`ppnest`** và mật khẩu vừa đặt (ít nhất 8 ký tự). Màn **Tách rập từ ảnh** cần thêm khoảng 10 giây để sẵn sàng.

| Biến môi trường | Mặc định | Ý nghĩa |
|:--|:--|:--|
| `APP_PASSWORD` | bắt buộc đặt | Mật khẩu đăng nhập vào ứng dụng |
| `APP_USERNAME` | `ppnest` | Tên đăng nhập |
| `PORT` | `8080` | Cổng lắng nghe của máy chủ |
| `MAX_NESTING_SECONDS` | `120` | Thời gian xếp vải tối đa cho mỗi tệp (giây) |
| `SOLVER_THREADS` | toàn bộ luồng CPU | Số luồng tính kế hoạch cắt |

Chi tiết triển khai lên máy chủ (RAM/CPU khuyến nghị, gắn volume `/app/db`, `/healthz`, HTTPS): [backend/HUONG_DAN_HOST.md](backend/HUONG_DAN_HOST.md).

### Chạy ứng dụng Desktop (Tauri)

```powershell
cd frontend
npm run tauri dev
```

### Dòng lệnh (CLI & Validator)

Biên dịch lại bộ giải Rust `nesting-cli` (bắt buộc nếu bạn cần dùng chức năng **Kế hoạch cắt** bản mới nhất hoặc chạy trên Linux/macOS — tệp `nesting-cli.exe` có sẵn trong repo là bản Windows cũ; yêu cầu Rust ổn định mới nhất và CPU có AVX2):

```shell
cd backend/rust
cargo build --release -p nesting-cli
```

Biên dịch thêm bộ giải cụm **`giac90`** cho kế hoạch cắt cả đơn trên Linux (cần `numpy`, `scipy`, `shapely` trong `backend/requirements.txt`; nếu thiếu `shapely`, đơn có khoảng hở sẽ dùng bộ giải cũ):

```sh
sh backend/rust/vendor/giac90/cc90/build.sh
```

Ví dụ xếp vải một tệp đơn lẻ (trên Windows thay đường dẫn binary thành `.\backend\rust\target\release\nesting-cli.exe`):

```shell
./backend/rust/target/release/nesting-cli input.json output.json \
  --time-limit 98 \
  --stall 25 \
  --threads auto
```

<details>
<summary>Chạy hàng loạt (--batch)</summary>

```shell
./backend/rust/target/release/nesting-cli --batch dir_in dir_out \
  --jobs 4 \
  --time-limit 98 \
  --stall 25 \
  --csv result.csv
```

</details>

<details>
<summary>Lập kế hoạch cắt (plan)</summary>

```shell
./backend/rust/target/release/nesting-cli plan request.json result.json
```

</details>

<details>
<summary>Kiểm tra hợp lệ bằng Rust (verify)</summary>

```shell
./backend/rust/target/release/nesting-cli verify input.json output.json --strict
```

Có thể thay `--strict` bằng `--strict-105` hoặc `--min-gap MM` để kiểm tra khoảng hở tối thiểu (mm).

</details>

<details>
<summary>Kiểm tra độc lập bằng Python (validator)</summary>

```shell
cd backend
pip install -r requirements.txt
python -B -m nesting.validator input.json output.json
```

</details>

### Xử lý lỗi thường gặp

<details>
<summary>Xem bảng tra cứu lỗi &amp; cách khắc phục</summary>

| Hiện tượng | Cách xử lý |
|:--|:--|
| Màn **Tách rập từ ảnh** báo **Formcut chưa chạy** | Mở `http://localhost:8775` để kiểm tra; nếu chưa chạy thì khởi động Formcut rồi bấm **Thử lại** |
| Cổng `8775` đang bận | Đặt cùng một biến `FORMCUT_PORT` (ví dụ `8777`) cho cả cửa sổ chạy Formcut và cửa sổ chạy PPNest |
| PowerShell báo `running scripts is disabled on this system` | Gõ `npm.cmd` thay cho `npm` |
| Lỗi `WinError 126` hoặc lỗi nạp DLL của `torch` | Cài Microsoft Visual C++ Redistributable (`vc_redist.x64.exe`) rồi mở lại PowerShell |
| Xếp vải chạy bản cũ hoặc chỉ báo mô phỏng trên Linux/macOS | Tự biên dịch `nesting-cli` từ `backend/rust` bằng `cargo build --release -p nesting-cli` |

</details>

## Cấu trúc thư mục

<details>
<summary>Xem cây thư mục dự án</summary>

```text
PPNest/
├── .github/workflows/
│   └── update-contributors.yml       # Tự động cập nhật danh sách đóng góp vào README.md
├── docs/images/                      # Ảnh chụp màn hình thực tế & GIF hướng dẫn cho README
├── backend/
│   ├── formcut/                      # Formcut V11: tách rập từ ảnh, so sánh bộ dữ liệu, 3D
│   │   ├── HUONG_DAN_CHAY.md         # Hướng dẫn Formcut trên Linux
│   │   └── HUONG_DAN_WINDOWS.md      # Hướng dẫn Formcut trên Windows
│   ├── nesting/                      # Python parser, kế hoạch cắt & validator
│   │   ├── instance.py
│   │   ├── plan_order.py
│   │   └── validator.py
│   ├── rust/                         # Rust workspace (nesting-core, cutplan, nesting-cli)
│   │   ├── crates/
│   │   ├── vendor/sparrow/           # Bộ giải Sparrow (MIT)
│   │   └── vendor/giac90/            # Bộ giải cụm giac90
│   ├── Dockerfile                    # Docker image gộp PPNest + nesting-cli + Formcut
│   ├── HUONG_DAN_HOST.md             # Hướng dẫn triển khai Docker lên máy chủ
│   └── requirements.txt
├── db/                               # Lưu trữ dữ liệu đơn hàng, kết quả và thùng rác
│   ├── cutting/                      # Đơn hàng kế hoạch cắt (.json)
│   ├── output/                       # Kết quả xếp vải
│   └── trash/                        # Đơn đã xóa (phục vụ Hoàn tác)
├── frontend/
│   ├── formcut/                      # Giao diện tĩnh của Formcut do backend/formcut phục vụ
│   ├── public/                       # Tài nguyên công khai (ppj-logo.png, SVG...)
│   ├── server/                       # Proxy Formcut, API lưu đơn, hàng đợi giải bài toán
│   ├── src/
│   │   ├── components/
│   │   │   ├── CutPlanView.tsx       # Kế hoạch cắt & giác sơ đồ
│   │   │   ├── DashboardView.tsx     # Tổng quan xưởng cắt
│   │   │   ├── DeskShell.tsx         # Khung giao diện, tìm nhanh Ctrl+G, Sáng/Tối
│   │   │   ├── DigitizerView.tsx     # Nhúng Formcut (Tách rập từ ảnh)
│   │   │   ├── GarmentSimulation.tsx # Mô phỏng trang phục 3D (Three.js)
│   │   │   ├── MarkerEditor.tsx      # Chỉnh sửa sơ đồ trực tiếp
│   │   │   └── OrdersView.tsx        # Quản lý đơn hàng & lịch sử chạy
│   │   ├── data/                     # Xử lý đơn hàng, Excel, chỉ tiêu, kiểm tra hợp lệ
│   │   ├── simulation/               # Ráp rập & dựng 3D trong Web Worker
│   │   └── App.tsx
│   ├── src-tauri/                    # Cấu hình Desktop Tauri v2
│   ├── package.json
│   └── vite.config.ts                # Dev server & middleware nội bộ
├── CHANGELOG.md
├── CONTRIBUTION.md
└── README.md
```

</details>

## Thành viên nhóm

| STT | Họ và tên | MSSV | Vai trò |
|:--:|:--|:--|:--|
| 1 | Đoàn Hữu Bằng | `ITDSIU24005` | Nhóm trưởng |
| 2 | Phạm Như Nguyên Trung | `ITCSIU24091` | Thành viên |
| 3 | Nguyễn Quỳnh Anh | `ITCSIU24005` | Thành viên |
| 4 | Vũ Đức Thiên Ân | `ITDSIU24002` | Thành viên |
| 5 | Lê Nguyễn Hồ Minh | `ITITSB24008` | Thành viên |

## Mã nguồn mở & Ghi nhận

- **[Sparrow](https://github.com/JeroenGar/sparrow)** ([giấy phép MIT](backend/rust/vendor/sparrow/LICENSE)) và **`jagua-rs`** — bộ giải xếp vải đa giác 2D tích hợp trong `backend/rust/vendor/sparrow`.
- **GarmentCode** ([giấy phép MIT](backend/formcut/GarmentCode/LICENSE)) và **GarmentCodeData v2** (CC BY 4.0) — phục vụ tách rập và đối chiếu kho mẫu trong Formcut.
- **three.js** (MIT) và **[Continuity Craft](https://github.com/WoYun520/continuity-craft)** (MIT) — hỗ trợ mô phỏng 3D và chuyển động giao diện.
- Nocedal, J. and Wright, S.J. (2006) Numerical optimization. 2nd edn. New York: Springer. doi: 10.1007/978-0-387-40065-5.
- Lewis, A.S. and Overton, M.L. (2013) 'Nonsmooth optimization via quasi-Newton methods', Mathematical Programming, 141(1-2), pp. 135-163. doi: 10.1007/s10107-012-0514-2.
- Virtanen, P. et al. (2020) 'SciPy 1.0: fundamental algorithms for scientific computing in Python', Nature Methods, 17(3), pp. 261-272. doi: 10.1038/s41592-019-0686-2.
- Huangfu, Q. and Hall, J.A.J. (2018) 'Parallelizing the dual revised simplex method', Mathematical Programming Computation, 10(1), pp. 119-142. doi: 10.1007/s12532-017-0130-5.
- Kirkpatrick, S., Gelatt, C.D. and Vecchi, M.P. (1983) 'Optimization by simulated annealing', Science, 220(4598), pp. 671-680. doi: 10.1126/science.220.4598.671.
- Metropolis, N. et al. (1953) 'Equation of state calculations by fast computing machines', The Journal of Chemical Physics, 21(6), pp. 1087-1092. doi: 10.1063/1.1699114.
- Hướng dẫn đóng góp & lịch sử thay đổi: [CONTRIBUTION.md](CONTRIBUTION.md) · [CHANGELOG.md](CHANGELOG.md).
