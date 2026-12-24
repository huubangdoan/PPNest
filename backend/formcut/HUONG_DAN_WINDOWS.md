# Chạy PPNest và Formcut trên Windows

PPNest là trang chính. Màn **Tách rập từ ảnh** cần thêm Formcut, nên phải mở hai cửa sổ PowerShell cùng lúc.

> Các thư viện trong hướng dẫn đều có bản cho Windows 64-bit. Toàn bộ các bước chưa được chạy trên một máy Windows thật.

## 1. Cài phần mềm (một lần)

| Phần mềm | Phiên bản | Tải về |
|---|---|---|
| Git | bản mới nhất | https://git-scm.com/download/win |
| Node.js | 20 trở lên | https://nodejs.org |
| Python | **3.11**, bản 64-bit | https://www.python.org/downloads/windows/ |

Khi cài Python, giữ chọn **py launcher**. Cài xong, mở cửa sổ PowerShell mới và kiểm tra:

```powershell
git --version
node --version
py -3.11 --version
```

Cả ba lệnh phải in ra số phiên bản.

## 2. Tải mã nguồn (một lần)

```powershell
cd $HOME\Documents
git clone -b ppnest-formcut https://github.com/huubangdoan/PPNest.git
cd PPNest
```

Nếu đã clone từ trước, mở PowerShell trong thư mục `PPNest` rồi chạy:

```powershell
git switch ppnest-formcut
git pull
```

## 3. Cài thư viện (một lần)

Bắt đầu mỗi khối lệnh từ thư mục `PPNest`.

Formcut:

```powershell
cd backend\formcut
py -3.11 -m venv tee\.venv
tee\.venv\Scripts\python -m pip install -r tee\requirements.txt
tee\.venv\Scripts\python -m pip install torch==2.16.0 --index-url https://download.pytorch.org/whl/cpu
cd ..\..
```

PPNest:

```powershell
cd frontend
npm.cmd install
cd ..
```

## 4. Chạy (mỗi lần dùng)

**Cửa sổ 1, Formcut**, từ thư mục `PPNest`:

```powershell
cd backend\formcut\tee\studio
..\.venv\Scripts\python v11.py
```

Cửa sổ này không báo gì khi đã sẵn sàng. Mở http://localhost:8775 để kiểm tra. Lần đầu có thể lâu hơn.

**Cửa sổ 2, PPNest**, từ thư mục `PPNest`:

```powershell
cd frontend
npm.cmd run dev
```

Mở http://localhost:1420, chọn **Tách rập từ ảnh**.

Giữ cả hai cửa sổ mở khi đang dùng. Nhấn `Ctrl + C` trong từng cửa sổ để dừng.

## 5. Lỗi thường gặp

| Hiện tượng | Cách xử lý |
|---|---|
| **Formcut chưa chạy** | Mở http://localhost:8775. Nếu không vào được, chạy lại cửa sổ 1. Nếu vào được, bấm **Thử lại** |
| `py` không được nhận diện, hoặc không tìm thấy Python 3.11 | Cài Python 3.11 kèm **py launcher**, rồi mở cửa sổ PowerShell mới |
| `running scripts is disabled on this system` | Gõ `npm.cmd` thay cho `npm`. Không cần đổi cài đặt bảo mật của Windows |
| `No module named ...` | Thư viện chưa cài đủ. Chạy lại phần Formcut ở mục 3 |
| `No matching distribution found` | Môi trường không dùng Python 3.11 64-bit. Kiểm tra bằng `tee\.venv\Scripts\python --version` trong `backend\formcut` |
| `no library called "cairo-2" was found` | Mã nguồn đang là bản cũ. Chạy `git pull` |
| `WinError 126` hoặc lỗi nạp DLL của `torch` | Cài [Microsoft Visual C++ Redistributable](https://aka.ms/vs/17/release/vc_redist.x64.exe), rồi mở lại PowerShell |
| Cổng 8775 đang bận | Chạy `$env:FORMCUT_PORT = "8777"` ở **cả hai** cửa sổ trước lệnh chạy |
| Cổng 1420 đang bận | Đóng cửa sổ PPNest đang chạy trước đó |

Nếu vẫn lỗi, chụp toàn bộ chữ trong cửa sổ 1 để tìm nguyên nhân.

## 6. Cập nhật bản mới

Dừng cả hai cửa sổ, rồi từ thư mục `PPNest`:

```powershell
git pull
cd frontend
npm.cmd install
cd ..
```

Sau đó chạy lại như mục 4. Cách dùng màn Tách rập và phần so sánh bộ dữ liệu: xem [HUONG_DAN_CHAY.md](HUONG_DAN_CHAY.md).
