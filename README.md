# PPNest — Hệ thống Xếp vải & Quản lý Rập (PPJ GROUP)

Ứng dụng hỗ trợ xếp vải (nesting) tự động lên khổ vải cố định **6000 × 1500 mm**, quản lý đơn hàng, trực quan hóa sơ đồ cắt và số hóa mảnh rập từ hình ảnh.

---

## Toolkit & Công nghệ sử dụng

- **Frontend**: React 19, TypeScript, Vite 6, Tailwind CSS v4, Lucide React
- **Desktop Wrapper**: Tauri v2 (Rust)
- **Backend Nesting Solver**: Rust (`nesting-core`, `nesting-cli`)
- **Tạo rập từ ảnh (Formcut)**: Python 3 (`backend/formcut/`, PyTorch CPU, Warp), xem 3D bằng Three.js
- **Validator & Kiểm thử**: Python 3 (`nesting/validator.py`, `numpy`, `pytest`)
- **CI/CD**: GitHub Actions (tự động cập nhật danh sách thành viên đóng góp vào `README.md` khi commit)

---

## Cấu trúc thư mục (Folder Structure)

```text
PPNest/
├── .github/
│   └── workflows/
│       └── update-contributors.yml   # CI/CD tự động cập nhật thành viên đóng góp
├── backend/
│   ├── nesting/                      # Python validator & instance parser
│   │   ├── __init__.py
│   │   ├── instance.py
│   │   └── validator.py
│   ├── formcut/                      # Ảnh -> rập -> mặc thử 3D -> mảnh cắt (service.py, assets/)
│   ├── rust/                         # Rust workspace (nesting-core, nesting-cli)
│   │   ├── Cargo.toml
│   │   ├── Cargo.lock
│   │   ├── crates/
│   │   └── target/release/           # Chứa binary nesting-cli.exe
│   └── requirements.txt
├── db/                               # Thư mục dữ liệu mẫu mặc định cho Cây thư mục
│   └── origin/                       # Các file .json đầu vào (set_000000.json, ...)
├── frontend/
│   ├── public/
│   │   └── ppj-logo.png              # Logo thương hiệu PPJ GROUP
│   ├── src/
│   │   ├── components/
│   │   │   ├── DashboardView.tsx
│   │   │   ├── DeskShell.tsx         # Khung ERPNext Desk, Awesomebar, Sidebar, Sáng/Tối
│   │   │   ├── DigitizerView.tsx
│   │   │   ├── NestingView.tsx       # Cây thư mục BOM, cấu hình & xem khổ vải 6000x1500
│   │   │   └── OrdersView.tsx
│   │   ├── formcut/                  # API, khung 3D, lưới mảnh rập, bảng chỉnh trang phục
│   │   ├── data/
│   │   │   └── mockData.ts
│   │   ├── types/
│   │   │   └── ppnest.ts
│   │   ├── App.tsx
│   │   ├── index.css
│   │   └── main.tsx
│   ├── src-tauri/                    # Cấu hình & command Tauri v2
│   ├── package.json
│   ├── formcutService.ts             # Tự khởi động backend/formcut và chuyển tiếp /api/formcut
│   └── vite.config.ts                # Dev server + middleware /api/nest, /api/db-tree
├── .gitignore
├── CHANGELOG.md
├── CONTRIBUTION.md
└── README.md
```

---

## Hướng dẫn chạy từng bước

### Bước 1: Chuẩn bị môi trường
- **Node.js** `>= 20` và **npm**
- **Rust / Cargo** (nếu tự biên dịch lại solver hoặc chạy bản Desktop Tauri; trên Windows cần thêm Visual Studio C++ Build Tools)
- **Python 3** (chỉ cần khi chạy script validator `backend/nesting/validator.py`)

### Bước 2: Cài đặt thư viện Frontend
```powershell
cd frontend
npm install
```

Để dùng màn hình **Tách rập từ ảnh**, tạo môi trường Python một lần:
```bash
cd backend
python3 -m venv .venv
.venv/bin/python -m pip install -r formcut/requirements.txt
```
Trên Windows dùng `.venv\Scripts\python.exe`. Có thể chỉ định Python khác bằng biến `FORMCUT_PYTHON`.

### Bước 3: Chạy trên trình duyệt Web (Khuyến nghị — mượt, gọi trực tiếp Rust Solver)
```powershell
cd frontend
npm run dev
```
Mở trình duyệt tại **`http://localhost:1420`**.  
Ở chế độ này, Vite cung cấp sẵn các endpoint nội bộ (`/api/db-tree`, `/api/db-file`, `/api/nest`) để đọc cây thư mục từ `db/` và gọi thẳng `backend/rust/target/release/nesting-cli.exe` (Windows) hoặc `nesting-cli` (Linux/macOS).

**Từ ảnh đến sơ đồ cắt**: mở **Tách rập từ ảnh**, thêm ảnh mặt trước, bấm **Tách mảnh rập**, kiểm tra kích thước rồi bấm **Đưa sang xếp vải**. Rập được lưu tại `db/formcut/`. Dịch vụ tạo rập tự chạy cùng `npm run dev`, chưa được đóng gói trong bản Desktop Tauri.

**Canh sợi**: mảnh có `"allowRotate": false` chỉ được đặt ở 0° với vải 1 chiều, 0° hoặc 180° với các loại vải khác. Khi gọi `nesting-cli` trực tiếp, dùng trường `"allowedAngles": [0, 180]`. File không có các trường này được xoay tự do như trước.

### Bước 4: Chạy ứng dụng Desktop Tauri (Tùy chọn)
```powershell
cd frontend
npm run tauri dev
```

### Bước 5: Biên dịch lại Rust Solver & Kiểm tra Validator (Tùy chọn)
- Biên dịch lại binary `nesting-cli`:
  ```powershell
  cd backend/rust
  cargo build --release -p nesting-cli
  ```
- Kiểm tra tính hợp lệ kết quả bằng Python validator:
  ```powershell
  cd backend
  pip install -r requirements.txt
  python -B -m nesting.validator <input.json> <output.json>
  ```

---

## Thành viên đóng góp

Danh sách bên dưới được cập nhật tự động bởi GitHub Actions mỗi khi có commit lên nhánh chính:

<!-- CONTRIBUTORS:START -->
- **Huu Bang Doan** (`chocotochan@gmail.com`)
<!-- CONTRIBUTORS:END -->
