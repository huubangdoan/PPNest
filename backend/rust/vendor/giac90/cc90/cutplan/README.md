# cutplan – lập kế hoạch cắt và giác sơ đồ (đề chung kết IT Hackathon 2026)

    cutplan plan IN.json OUT.json [--report R.json] [--time 120] [--threads N]
                 [--mode free|set|one] [--max-plies N] [--max-sets N] [--table MM]
    cutplan marker IN.json OUT.json --ratio 2,2,1,1      (giác một tỷ lệ cỡ, thứ tự S,M,L,XL)

- `free` từng mảnh 0°/180°, `set` mỗi bộ một chiều, `one` tất cả một chiều.
- `OUT.json` đúng định dạng đề. `R.json` có các phương án và các chỉ số, cùng tham số tự đề xuất.
- `src/plan.rs` phối cỡ, `src/pack.rs` giác sơ đồ, `src/run.rs` chia thời gian và chọn phương án.
- `tools/check.py` kiểm tra độc lập theo mục 6; `tools/test_check.py` thử bộ kiểm tra; `tools/run11.sh` chạy cả bộ dữ liệu.

## Build và chạy

    sh build.sh
    bin/cutplan plan IN.json OUT.json --report R.json --time 300 --threads 4
    DATA=THU_MUC_DU_LIEU sh tools/run11.sh out --time 300 --threads 4

Dữ liệu 11 file lấy từ https://github.com/miqua2308/dataset-FinalHackathon. Không ghi `--threads` thì chương trình dùng hết luồng của máy. CPU cần có AVX2.

## Cách hoạt động

1. Liệt kê các cách tách đơn thành vài sơ đồ (tỷ lệ cỡ × số lớp), tổng đúng bằng số đặt, ưu tiên ít lớp.
2. Chọn tối đa 4 phương án khác nhau, mỗi sơ đồ nhắm khoảng 130 mảnh (4 đến 24 bộ).
3. Dành 20% thời gian giác thử tất cả để đo số mét vải.
4. Dồn thời gian còn lại cho phương án ít vải nhất, giác tiếp từ kết quả đã có.

## Kết quả đã đo

`ket-qua/`: 11 file chung kết, chế độ `free`, seed mặc định, **120 giây mỗi file, 2 file cùng lúc, 13 luồng mỗi file**, i7-14700F, Windows 11. Mỗi file có layout (`TEN.json`) và báo cáo (`TEN.rep.json`).

| File | Hiệu suất | Vải (m) | Số sơ đồ |
|---|---:|---:|---:|
| 228 | 86.05% | 696.9 | 3 |
| 232161 | 88.25% | 678.8 | 4 |
| 282626 | 90.08% | 667.6 | 4 |
| 44720 | 89.33% | 674.6 | 3 |
| 54304 | 88.73% | 673.8 | 3 |
| 9968 | 83.60% | 781.7 | 3 |
| IN51 | 89.44% | 675.5 | 3 |
| PPJ-QJM-002-100CT | 87.26% | 685.8 | 3 |
| V3207-BLUE | 86.02% | 698.1 | 3 |
| Z80252 | 91.06% | 660.8 | 3 |
| dev3-105-pcs | 95.14% | 39.4 | 1 |
| **Gộp** | **87.97%** | **6933.0** | |

- 11/11 hợp lệ theo `tools/check.py`. Đây không phải bộ chấm của ban tổ chức.
- Mới chạy một lượt với cấu hình này; chưa đo ở 4 luồng, 300 giây.

## Nguồn mở đã dùng


Phần giác dùng thư viện mã nguồn mở Sparrow (MIT, `vendor/sparrow`, có chỉnh nhỏ) và jagua-rs. Cần khai báo với ban tổ chức.
