# giac90: phá cụm và ủ nhiệt cho sơ đồ chung kết

Theo luật bổ sung ngày 26/12/2026 (bàn dài tối đa 8 m, mỗi lượt trải tối đa 80 lớp), U gộp tốt nhất trên 11 file là 90,062%, ít hơn mức vải của mốc 90% là 6,9 m². Số này tính với khoảng hở 0.

| File | Trước (%) | Bàn 8 m, 80 lớp (%) | Thêm K ≤ 8 (%) | Từ JSON, 300 giây (%) | Từ JSON, 120 giây (%) |
|---|---:|---:|---:|---:|---:|
| 228 | 86,257 | 88,230 | 88,230 | 88,154 | 87,232 |
| 232161 | 88,438 | 89,890 | 89,890 | 89,890 | 88,421 |
| 282626 | 90,445 | 91,216 | 91,216 | 91,216 | 89,884 |
| 44720 | 89,417 | 91,128 | 91,128 | 91,128 | 89,882 |
| 54304 | 88,877 | 91,244 | 91,244 | 91,244 | 90,141 |
| 9968 | 83,856 | 86,636 | 86,636 | 86,369 | 84,827 |
| IN51 | 89,571 | 91,747 | 91,747 | 91,747 | 90,543 |
| PPJ-QJM-002-100CT | 88,060 | 90,389 | 90,389 | 90,389 | 88,899 |
| V3207-BLUE | 86,199 | 87,820 | 87,820 | 87,713 | 87,015 |
| Z80252 | 91,273 | 92,394 | 92,394 | 92,392 | 91,808 |
| dev3-105-pcs | 87,590 | 95,144 | 87,590 | 95,144 | 95,121 |
| **Gộp** | 88,182 | 90,062 | 90,016 | 90,014 | 88,857 |

- `ket-qua-tu-do/`: bàn 8 m, 80 lớp một lượt trải, số bộ do phần mềm đề xuất. Kết quả offline.
- `ket-qua/`: như trên, thêm giới hạn 8 bộ một sơ đồ. Kết quả offline.
- Cột 300 giây: `fresh.py` chỉ đọc JSON đầu vào, i7-14700F, 14 tiến trình mỗi file. Mới chạy một lượt, dư 1,5 m². Lời giải nằm ở nhánh `benchmark/giac90-chung-ket-300s-i7-20261226`. Lượt này chạy trước khi có luật mới; sơ đồ dài nhất 7,4 m, còn số lớp có bàn tới 182 nên phải chia thành nhiều lượt trải, lượng vải không đổi.
- `ket-qua-thi-120s/`: `fresh.py` trên i7-1165G7, 8 luồng, 120 giây mỗi file. 282626, 44720 và IN51 chạy lại với bàn 8 m; tám file kia là kết quả cũ, vốn đã ngắn hơn 8 m, chỉ chia lại lượt trải.

Hai bộ offline chọn từ kho `cc90/race/`: các sơ đồ tìm trong nhiều giờ từ kho có sẵn, cộng với sơ đồ của lượt 300 giây. `plans.py` chia lại số lớp trên kho này.

Từng chi tiết xoay 0° hoặc 180°. Các bộ nghiệm trên qua `strict.py` 11/11, diện tích chồng lấn bằng 0. `fresh.py --mode free|set|one` chạy được cả ba chế độ chiều.

## Giới hạn và khoảng hở

| Tham số của `fresh.py` | Mặc định | Ý nghĩa |
|---|---:|---|
| `--table` | 8000 | Chiều dài bàn, mm |
| `--max-plies` | 80 | Số lớp tối đa một lượt trải |
| `--gap` | 0 | Khoảng cách nhỏ nhất giữa hai chi tiết, mm |
| `--edge` | 0 | Khoảng cách nhỏ nhất từ chi tiết tới mỗi biên vải, mm |
| `--max-sets` | tự đề xuất | Số bộ tối đa một sơ đồ |

Bàn và số lớp nhập 0 là không giới hạn. Web app chỉ cần truyền các ô nhập vào những tham số này.

80 lớp được hiểu là của một lượt trải, một sơ đồ có thể trải nhiều lượt. Nếu 80 là tổng số lớp của cả đơn thì 10 đơn lớn cần U từ 93,4% trở lên, riêng 9968 cần 102%, nên không thể cắt đủ.

Tên cỡ là chữ hay số đều được, số cỡ không cố định, mỗi cỡ có thể có bộ chi tiết khác nhau. Với khoảng hở, `rules.py` nới mỗi đường viền ra nửa khoảng hở rồi giác, sau đó trả lại hình gốc. Hiệu suất tính trên hình gốc.

Khoảng hở làm giảm hiệu suất rõ rệt. Đo 120 giây trên i7-1165G7 với `--gap 3 --edge 10`:

| Đơn | U (%) |
|---|---:|
| V3207-BLUE, khoảng hở 0 | 87,015 |
| V3207-BLUE | 83,188 |
| Rập V3207-BLUE nhảy thành 8 cỡ số, 330 bộ | 81,868 |

## Chạy

Cần Rust, CPU có AVX2 và Python 3 (`pip install -r pack/solver/requirements.txt`). Chạy từ `cc90/`:

    sh build.sh
    python strict.py ../ket-qua-tu-do
    python strict.py ../ket-qua --max-sets 8
    python test_strict.py
    python test_rules.py
    python fresh.py ../data/228.json OUT.json --time 120 --gap 3 --edge 10
    python edge.py THU_MUC_TAM
    python test_rules.py THU_MUC_TAM
    ./bench.sh THU_MUC 120
    python race.py 60 --procs 8 --secs 100
    python plans.py out/k8

`race.py` tìm tiếp từ các sơ đồ trong `cc90/race/`; `plans.py` chọn số lớp bằng MILP. `strict.py` và `plans.py` cũng mặc định bàn 8 m, 80 lớp; `strict.py` nhận thêm `--gap` và `--edge`.

## Thuật toán

`cc90/travel/src/cluster.rs` đổi chỗ, xoay hoặc dời một cụm mảnh, rồi dùng L-BFGS gỡ chồng lấn của cụm và các mảnh xung quanh, phần còn lại đứng yên. Các bước tệ bị loại sau 6 vòng lặp. Cứ 12 bước được nhận thì giải lại cả sơ đồ một lần. Nhiệt độ giảm dần theo thời gian. `race.py` còn đổi cỡ vài bộ trong một sơ đồ tốt để làm điểm xuất phát cho tỷ lệ khác.

Mã nguồn mở đã dùng: Sparrow (MIT, có sửa, ở `cc90/cutplan/vendor/sparrow`), jagua-rs (MPL-2.0) và i_overlay (MIT hoặc Apache-2.0).
