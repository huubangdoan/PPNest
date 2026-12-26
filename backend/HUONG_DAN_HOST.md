# Hướng dẫn host PPNest

Bản Docker gộp giao diện PPNest, bộ xếp vải và Formcut vào một địa chỉ, có mật khẩu.

Formcut trên bản host chỉ gồm luồng demo: tải ảnh, ra rập, so sánh với bộ dữ liệu, xem trang phục 3D bốn cỡ. Các trang báo cáo cũ trong **Nâng cao** đã được tắt.

## 1. Chạy bằng Docker

Chạy từ thư mục gốc của dự án. Lần đầu cần tải khoảng 1,5 GB thư viện.

```sh
docker build -f backend/Dockerfile -t ppnest .
```

Thay `MAT_KHAU_CUA_BAN` bằng mật khẩu riêng, ít nhất 8 ký tự.

```sh
docker run -p 8080:8080 -e APP_PASSWORD=MAT_KHAU_CUA_BAN -v ppnest-db:/app/db ppnest
```

Mở http://localhost:8080, đăng nhập bằng tên `ppnest` và mật khẩu vừa đặt. Màn **Tách rập từ ảnh** cần thêm khoảng 10 giây để sẵn sàng.

## 2. Đưa lên máy chủ

Dùng dịch vụ chạy được Docker, có từ 2 GB RAM và 2 CPU trở lên. Vercel không hợp với bản này.

1. Nối dịch vụ với repo, chọn Dockerfile là `backend/Dockerfile` và thư mục build là thư mục gốc.
2. Đặt `APP_PASSWORD` trong mục Secrets hoặc Environment của dịch vụ. Không ghi mật khẩu vào repo.
3. Đặt cổng `8080`, hoặc để dịch vụ tự truyền biến `PORT`.
4. Gắn ổ lưu trữ vào `/app/db`, và cho người dùng có UID 1000 quyền ghi. Không có ổ này thì đơn đã xếp và tệp đã tải lên sẽ mất khi khởi động lại.
5. Đặt đường dẫn kiểm tra sức khỏe là `/healthz`.
6. Chỉ dùng địa chỉ `https://`, vì mật khẩu được gửi kèm mỗi yêu cầu.

## 3. Các biến có thể đặt

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `APP_PASSWORD` | không có, bắt buộc đặt | Mật khẩu vào trang |
| `APP_USERNAME` | `ppnest` | Tên đăng nhập |
| `PORT` | `8080` | Cổng của trang |
| `MAX_NESTING_SECONDS` | `120` | Thời gian xếp vải tối đa cho mỗi tệp (giây) |
| `SOLVER_THREADS` | toàn bộ số luồng CPU | Số luồng tính kế hoạch cắt |

## 4. Cần biết

- Mọi người dùng chung một mật khẩu và chung dữ liệu trong `db`.
- Các lượt xếp vải chạy lần lượt. Nhiều người bấm cùng lúc thì người sau phải chờ.
- Một số dịch vụ tự ngắt yêu cầu dài hơn 60 hoặc 100 giây. Khi đó hãy giảm `MAX_NESTING_SECONDS`.
