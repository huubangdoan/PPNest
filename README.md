# PPNest — Hệ thống Xếp vải & Quản lý Rập (PPJ GROUP)

Ứng dụng hỗ trợ xếp vải (nesting) tự động lên khổ vải cố định **6000 × 1500 mm**, quản lý đơn hàng, trực quan hóa sơ đồ cắt và số hóa mảnh rập từ hình ảnh.

---

## Toolkit & Công nghệ sử dụng

- **Frontend**: React 19, TypeScript, Vite 6, Tailwind CSS v4, Lucide React
- **Desktop Wrapper**: Tauri v2 (Rust)
- **Backend Nesting Solver**: Rust (`nesting-core`, `cutplan`, `nesting-cli`)
- **Mã nguồn mở trong bộ giải**: [Sparrow](https://github.com/JeroenGar/sparrow) (MIT, bản có chỉnh nhỏ ở `backend/rust/vendor/sparrow`) và `jagua-rs`
- **Chuyển động giao diện**: đường cong từ [Continuity Craft](https://github.com/WoYun520/continuity-craft) (phần `open-source/`, MIT)
- **Validator & Kiểm thử**: Python 3 (`nesting/validator.py`, `numpy`, `pytest`)
- **CI/CD**: GitHub Actions (tự động cập nhật danh sách thành viên đóng góp vào `README.md` khi commit)

---

## Tách rập từ ảnh (Formcut)

Màn **Tách rập từ ảnh** hiển thị trang Formcut trong `backend/formcut/`, chạy tại `http://localhost:8775`. PPNest chuyển tiếp trang này qua đường dẫn `/formcut/` để bỏ thanh header (`frontend/server/formcut.ts`). Cần khởi động Formcut trên cùng máy trước khi mở màn này. Các bước cài và chạy: [Windows](backend/formcut/HUONG_DAN_WINDOWS.md), [Linux](backend/formcut/HUONG_DAN_CHAY.md).

Đưa cả PPNest và Formcut lên mạng bằng Docker: [Hướng dẫn host](backend/HUONG_DAN_HOST.md).

---

## Cấu trúc thư mục (Folder Structure)

```text
PPNest/
├── .github/
│   └── workflows/
│       └── update-contributors.yml   # CI/CD tự động cập nhật thành viên đóng góp
├── backend/
│   ├── formcut/                      # Formcut: tách rập từ ảnh, so sánh bộ dữ liệu, thử đồ 3D
│   ├── nesting/                      # Python validator & instance parser
│   │   ├── __init__.py
│   │   ├── instance.py
│   │   └── validator.py
│   ├── rust/                         # Rust workspace (nesting-core, cutplan, nesting-cli)
│   │   ├── Cargo.toml
│   │   ├── Cargo.lock
│   │   ├── crates/
│   │   ├── vendor/sparrow/           # Thư viện mã nguồn mở Sparrow, kèm giấy phép
│   │   └── target/release/           # Chứa binary nesting-cli.exe
│   └── requirements.txt
├── db/                               # Thư mục dữ liệu mẫu mặc định cho Cây thư mục
│   └── origin/                       # Các file .json đầu vào (set_000000.json, ...)
├── frontend/
│   ├── formcut/                      # Trang giao diện Formcut (HTML, CSS, JS), do backend/formcut phục vụ
│   ├── public/
│   │   └── ppj-logo.png              # Logo thương hiệu PPJ GROUP
│   ├── src/
│   │   ├── components/
│   │   │   ├── CutPlanView.tsx       # Kế hoạch cắt theo đơn hàng
│   │   │   ├── DashboardView.tsx
│   │   │   ├── DeskShell.tsx         # Khung ERPNext Desk, Awesomebar, Sidebar, Sáng/Tối
│   │   │   ├── DigitizerView.tsx
│   │   │   ├── GarmentSimulation.tsx # Mô phỏng 3D các cỡ từ bộ rập
│   │   │   ├── NestingView.tsx       # Cây thư mục BOM, cấu hình & xem khổ vải 6000x1500
│   │   │   └── OrdersView.tsx
│   │   ├── data/
│   │   │   ├── cutPlan.ts            # Chỉ tiêu và kiểm tra kế hoạch cắt
│   │   │   ├── setSuggestion.ts      # Đề xuất số bộ theo chiều dài bàn cắt
│   │   │   └── fabricNesting.ts
│   │   ├── simulation/               # Ráp rập và mô phỏng vải trên trình duyệt
│   │   ├── types/
│   │   │   └── ppnest.ts
│   │   ├── App.tsx
│   │   ├── index.css
│   │   └── main.tsx
│   ├── src-tauri/                    # Cấu hình & command Tauri v2
│   ├── package.json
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

### Bước 3: Chạy trên trình duyệt Web (Khuyến nghị — mượt, gọi trực tiếp Rust Solver)
```powershell
cd frontend
npm run dev
```
Mở trình duyệt tại **`http://localhost:1420`**.  
Ở chế độ này, Vite cung cấp sẵn các endpoint nội bộ (`/api/db-tree`, `/api/db-file`, `/api/nest`) để đọc cây thư mục từ `db/` và gọi thẳng `backend/rust/target/release/nesting-cli.exe`.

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
  Kế hoạch cắt cần bản mới biên dịch từ mã nguồn này; tệp `nesting-cli.exe` có sẵn trong repo là bản cũ. Cần Rust bản ổn định mới nhất và CPU có AVX2.
- Biên dịch bộ giải giac90 cho kế hoạch cả đơn (Linux, cần Python có `numpy`, `scipy`, `shapely` trong `backend/requirements.txt`; web dùng `backend/.venv`, biến `SOLVER_PYTHON`, rồi mới tới Python của Formcut). Thiếu `shapely` thì đơn có khoảng hở dùng bộ giải cũ:
  ```sh
  sh backend/rust/vendor/giac90/cc90/build.sh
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
- **Nguyen Quynh Anh** (`nguyenanh.mywork@gmail.com`)
- **ngqynhanh** (`nguyenanh.mywork@gmail.com`)
- **Huu Bang Doan** (`chocotochan@gmail.com`)
<!-- CONTRIBUTORS:END -->
