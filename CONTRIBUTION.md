# CONTRIBUTION.md — Quy tắc đóng góp (PPNest)

## 1. Quy định phân chia thư mục (Folder Boundaries)

Mọi file thêm mới hoặc chỉnh sửa **bắt buộc** phải đặt đúng thư mục chức năng dưới đây:

| Thư mục | Mục đích sử dụng | Không được phép đặt vào |
|---|---|---|
| `frontend/` | Giao diện React, TypeScript, Tailwind CSS, Vite (`src/`, `public/`) và shell Tauri (`src-tauri/`) | Code backend Rust solver (`nesting-core`), Python validator, dữ liệu `db/` |
| `backend/` | Bộ giải xếp vải Rust (`rust/`), Python validator (`nesting/`) và `requirements.txt` | Code giao diện React/TSX/CSS hoặc file build frontend |
| `db/` | Dữ liệu đầu vào rập `.json` (theo từng folder) và kết quả xếp vải (`db/output/`) | Mã nguồn `.ts`, `.tsx`, `.rs`, `.py` |
| `.github/` | GitHub Actions workflows (CI/CD kiểm tra cấu trúc, cập nhật contributors) | Mã nguồn ứng dụng hoặc dữ liệu mẫu |
| Thư mục gốc (`/`) | Chỉ chứa các file cấp dự án: `README.md`, `CONTRIBUTION.md`, `CHANGELOG.md`, `requirement.txt`, `.gitignore` | Không tự ý tạo thư mục hoặc đặt file code/data rời ở root |

> **Lưu ý CI/CD**: Pipeline `.github/workflows/check-folder-structure.yml` sẽ kiểm tra toàn bộ thay đổi khi commit/push/PR. Nếu phát hiện file đặt sai thư mục (ví dụ: file `.tsx`/`.css` nằm trong `backend/`, file `.py` nằm ngoài `backend/`, hoặc tạo thư mục ngoài danh sách cho phép ở root), **CI/CD sẽ báo lỗi và chặn không cho pass/merge**.

## 2. Quy tắc Clean Code

- **Không comment trong code**: Code phải tự giải thích thông qua tên biến, hàm, class và cấu trúc rõ ràng.
- **Đặt tên có nghĩa**: Dùng tên thể hiện đúng mục đích (tránh viết tắt mơ hồ như `tmp`, `data`, `x`).
- **Hàm nhỏ, đơn nhiệm**: Mỗi hàm chỉ làm một việc, hạn chế lồng ghép (nesting) sâu, ưu tiên early return.
- **Không lặp lại logic (DRY)**: Tách helper/shared function khi cùng một logic xuất hiện từ 2 nơi trở lên.
- **Xử lý lỗi rõ ràng**: Validate dữ liệu đầu vào ở ranh giới hệ thống (API, form, external input), không nuốt lỗi âm thầm.
- **Xóa code thừa**: Không để lại code chết, import thừa, hoặc biến không sử dụng.

## 3. Quy tắc Commit

Mỗi commit phải tuân theo format:

```text
<type>(<tên folder>): <short description>
```

Trong đó:
- `<type>`: `feat` (tính năng mới), `fix` (sửa lỗi), `refactor` (tái cấu trúc), `chore` (cấu hình, dọn dẹp), `docs` (tài liệu), `test` (bổ sung/sửa test).
- `<tên folder>`: Thư mục chịu ảnh hưởng chính (`frontend`, `backend`, `db`, `root`).
- `<short description>`: Mô tả ngắn gọn, dùng động từ nguyên thể, chữ thường, không dấu chấm ở cuối.

**Ví dụ:**
- `feat(backend): add user authentication endpoint`
- `feat(frontend): update nesting canvas layout`
- `fix(frontend): prevent tooltip jitter on right edge`

## 4. Quy trình trước khi commit

1. Kiểm tra file mới/sửa đã nằm đúng thư mục theo bảng ở Mục 1.
2. Đảm bảo đã cập nhật task trong `TODO.md` (local).
3. Đảm bảo đã ghi nhận thay đổi code vào [CHANGELOG.md](./CHANGELOG.md).
4. Kiểm tra code chạy ổn định và không vi phạm quy tắc clean code ở trên.
