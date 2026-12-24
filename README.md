# Formcut · Phòng thử đồ (bản V11, trước khi gộp vào PPNest)

Nhánh này lưu nguyên trang Formcut chạy riêng: ảnh trang phục, rập, số đo, mặc thử 3D. Bản đã gộp vào PPNest nằm ở nhánh `formcut-merge`.

## Chạy trên máy (Linux, Python 3.11)

```sh
python3.11 -m venv tee/.venv
tee/.venv/bin/pip install -r tee/requirements.txt
tee/.venv/bin/pip install torch==2.16.0 --index-url https://download.pytorch.org/whl/cpu
sh tee/studio/start-v11.sh
```

Mở http://127.0.0.1:8775.

## Không có trong nhánh này

- Ảnh trang phục riêng và ảnh chụp màn hình khi kiểm thử. Nút **Đầm xám** cần ảnh mẫu: `sh tee/studio/start-v11.sh duong-dan-anh.jpg`.
- Dữ liệu thi AABMT. Thư mục `AABMT-Hackathon-2026/data_repo/train` chỉ có một mảnh vuông làm mẫu để trang khởi động được. Dữ liệu thật chỉ cần cho phần tra cứu mảnh của các bản trước V10.
- Các tệp chỉ phục vụ huấn luyện lại (ảnh huấn luyện, lưới 3D, các bản V2 đến V10 của giao diện).

## Nguồn

- `GarmentCode/`: mã của Maria Korosteleva, giấy phép MIT. Hình người mẫu trong `assets/bodies` theo SMPL, CC BY 4.0.
- `tee/studio/gcd/split9`: GarmentCodeData v2, Korosteleva và cộng sự, ETH Zurich, CC BY 4.0, https://doi.org/10.3929/ethz-b-000690432.
- `tee/studio/sew/package`: three.js, giấy phép MIT.
