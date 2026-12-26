# Formcut · Phòng thử đồ (bản V11)

Ảnh trang phục, rập, so sánh bộ dữ liệu, xem trang phục 3D bốn cỡ. Bản gốc chưa sửa nằm ở nhánh `formcut-v11`.

Cài và chạy: xem hướng dẫn cho [Windows](HUONG_DAN_WINDOWS.md) hoặc [Linux](HUONG_DAN_CHAY.md).

## Không có trong thư mục này

- Ảnh trang phục riêng và ảnh chụp màn hình khi kiểm thử. Nút **Đầm xám** cần ảnh mẫu: `sh tee/studio/start-v11.sh duong-dan-anh.jpg`.
- Dữ liệu thi AABMT. Thư mục `AABMT-Hackathon-2026/data_repo/train` chỉ có một mảnh vuông làm mẫu để trang khởi động được. Dữ liệu thật chỉ cần cho phần tra cứu mảnh của các bản trước V10.
- Các tệp chỉ phục vụ huấn luyện lại (ảnh huấn luyện, lưới 3D, các bản V2 đến V10 của giao diện).

## Nguồn

- `GarmentCode/`: mã của Maria Korosteleva, giấy phép MIT. Hình người mẫu trong `assets/bodies` theo SMPL, CC BY 4.0.
- `tee/studio/gcd/split9`: GarmentCodeData v2, Korosteleva và cộng sự, ETH Zurich, CC BY 4.0, https://doi.org/10.3929/ethz-b-000690432.
- `tee/studio/sew/package`: three.js, giấy phép MIT.
