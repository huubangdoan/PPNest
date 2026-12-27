# CHANGELOG.md — PPNest

## 2026-12-27 · Khổ vải linh hoạt

- Thêm mục **Khổ vải** trong Thiết lập (`FabricWidth.tsx`): nhập khổ bất kỳ cho từng đơn, hoàn tác hoặc lấy lại khổ từ tệp JSON (`fileWidth`). Đơn nhập nhiều vẫn giữ khổ riêng của mình.
- Báo lỗi và khóa nút tính khi khổ vải trống, không lớn hơn 0 hoặc hẹp hơn chi tiết lớn nhất của các cỡ đang đặt (`fabricWidthError` trong `cutPlan.ts`).
- Nhập từ Excel nhận dòng **Khổ vải (mm)** thay vì bỏ qua; tệp mẫu có thêm dòng này.
- Đổi khổ vải thì bỏ kế hoạch cắt cũ, giống khi đổi số lượng, vì hiệu suất và vị trí chi tiết tính theo khổ vải.

## 2026-12-27 · Đồng bộ CI/CD, Dockerfile và pre-commit với mã nguồn hiện tại

- Thêm script `"test": "node --test \"tests/*.test.mjs\""` trong `frontend/package.json`.
- Cập nhật `.github/workflows/ci.yml`: thêm `--locked` cho `cargo test`; chuyển `backend-python` sang `backend/requirements.txt`, bổ sung `plan_order.py` vào `py_compile`, đặt `PYTHONPATH=backend` và chỉ chạy `pytest backend/nesting` (tránh lỗi `ModuleNotFoundError` và không quét nhầm script thủ công của Formcut); nâng Node lên `24` (khớp `Dockerfile`), thêm `npm test` và `npm run build:server`.
- Bổ sung `COPY --chown=ppnest backend/nesting/ /app/backend/nesting/` trong `backend/Dockerfile` để `planJobs.ts` chạy được `plan_order.py` trong container.
- Cập nhật `.github/workflows/docker.yml`: kích hoạt thêm khi `push` lên `main` (giữ bộ lọc `paths`), kiểm tra thêm `/api/cut-orders`, `/healthz` và sự tồn tại của `/app/backend/nesting/plan_order.py`.
- Cập nhật `.github/hooks/pre-commit`: chạy thêm `npm test`, `build:server`, `py_compile` kèm `plan_order.py` và unit test `backend/nesting` (tự fallback sang chạy trực tiếp bằng `python -c` khi máy chưa cài `pytest`).

## 2026-12-27 · Thêm link demo và GIF hướng dẫn đăng nhập vào README

- Tạo ảnh động `docs/images/guide-demo-login.gif` (`1120 × 700`, 4 khung) minh họa các bước mở link demo và đăng nhập HTTP Basic Auth.
- Thêm badge, liên kết nhanh và mục **Trải nghiệm trực tuyến (Demo)** kèm URL `https://opus-demo.tail1e0008.ts.net`, tài khoản `ppnest` và GIF hướng dẫn vào `README.md`.

## 2026-12-27 · Thêm danh sách thành viên nhóm lên web và README

- Thêm component `TeamMembers.tsx` hiển thị tên, MSSV và vai trò nhóm trưởng của 5 thành viên nhóm (không đưa thông tin liên hệ cá nhân).
- Hiển thị danh sách thành viên ở cuối thanh điều hướng bên trái (`DeskShell.tsx`) trên màn hình rộng (≥ 1100 px) và dạng thẻ cuối trang Tổng quan (`DashboardView.tsx`) trên màn hình nhỏ hơn (`management.css`).
- Bổ sung mục **Thành viên nhóm** và liên kết nhanh trong `README.md`, giữ nguyên khối `CONTRIBUTORS` do GitHub Actions quản lý.

## 2026-12-27 · Chặn trần cứng 80 lớp/bàn và 8 m (8.000 mm)/bàn cắt

- Đặt giới hạn cứng `MAX_LAYERS_LIMIT = 80` và `MAX_TABLE_LENGTH_MM = 8000` trong kiểm tra hợp lệ frontend (`cutValidation.ts`), mặc định/mở đơn (`cutPlan.ts`), ô nhập và gợi ý (`CutSettings.tsx`), kiểm tra trước khi chạy (`CutPlanView.tsx`), mẫu và nhập Excel (`cutExcel.ts`).
- Dùng chung `limitFieldError` (`cutPlan.ts`) để hiển thị lỗi màu đỏ ngay dưới từng ô giới hạn bằng `<small role="alert">` (tránh bị `.order-setup label>span` ghi đè) kèm viền/focus đỏ theo `:invalid` và `[aria-invalid="true"]` (`CutSettings.tsx`, `workspace.css`), bỏ hai dòng cảnh báo lặp phía trên (`CutPlanView.tsx`).
- Chặn HTTP 400 và tự áp trần mặc định trong `POST /api/plan` (`frontend/server/planJobs.ts`), trong `backend/nesting/plan_order.py` (không truyền `--table 0` sang giac90), `backend/nesting/cutting_plan.py` và hai bộ giải Rust (`cut_request.rs`, `plan.rs`).
- Bổ sung unit test hồi quy ở `cutValidation.test.mjs`, `test_cutting_plan.py`, `cut_request.rs` (`limits_above_80_layers_or_8m_are_rejected`); giữ nguyên `maxSets` (số bộ tối đa mỗi sơ đồ).
- Đã kiểm tra: `node --test` (13/13), `npm.cmd run build` & `build:server`, Python `py_compile`/`test_cutting_plan.py`/`plan_order.enforce_limits`, Rust `cargo test -p nesting-cli` (9/9) và biên dịch lại bản release `nesting-cli.exe`.

## 2026-12-27 · Tối ưu chuyển đổi đơn cắt (giảm lag)

- Tối ưu `cutGeometry.ts` và `cutValidation.ts` bằng `preparePolygon`, `preparedPolygonsOverlap` và `preparedPolygonsGapViolated`: tiền tính mảng cạnh + bbox dạng `Float64Array`, lọc bbox cạnh/đỉnh, dùng khoảng cách bình phương thay `Math.hypot` và bỏ lần gọi trùng `polygonsOverlap` khi `minGapMm > 0` (đơn `9968` giảm từ ~2.048 ms xuống ~154 ms).
- Thêm cache `WeakMap` cho `evaluatePlans` (`cutPlan.ts`) theo `(plans, data, settingsSignature)` để chuyển qua lại đơn gần như tức thì (< 0,1 ms).
- Thêm cache LRU (tối đa 24 đơn) có kiểm tra `updatedAtMs` và hỗ trợ `AbortSignal` trong `cutApi.ts` / `CutPlanView.tsx`, đồng thời xóa cache khi `deleteOrder`, `deleteCutOrders` và `organizeCutOrders`.
- Cho `GET /api/cut-order` (`frontend/server/orderStore.ts`) trả thẳng nội dung file JSON thay vì parse rồi stringify lại.
- Bổ sung unit test hồi quy cho `polygonsTooClose` và cache `evaluatePlans` trong `frontend/tests/cutValidation.test.mjs`.
- Highlight ngay đơn đang chọn ở sidebar theo `activeOrderId`, bỏ `useEffect([order])` đồng bộ draft sau render và đưa `setSettings`/`setError` ra khỏi updater của `setOrder` trong `CutPlanView.tsx` để tránh nháy `quantitiesChanged` và re-render thừa.
- Rút ngắn hiệu ứng trượt `.cut-results` từ `0.45s` (+ delay `0.07s`) xuống `0.16s` (+ delay `0.02s`) trong `motion.css`.
- Thêm `prefetchCutOrder` kèm gộp request đang chạy (`inFlightOrders`) trong `cutApi.ts` và kích hoạt prefetch sau `70 ms` khi hover/focus đơn ở sidebar (`CutPlanView.tsx`), đồng thời warmup `evaluatePlans` qua `requestIdleCallback`.

## 2026-12-26 · Phân tích vải thừa

- Thêm tab phân tích cho cả đơn và một sơ đồ. Tính diện tích thừa, chiều dài quy đổi và tỷ lệ thừa theo số lớp thực tế.
- Tô vùng thừa trên sơ đồ, mặc định xem sơ đồ có tổng diện tích thừa lớn nhất. Gợi ý một vùng chữ nhật trống ước tính theo lưới, chưa tính đường cắt.

## 2026-12-26 · Sửa lỗi hợp lệ của phương án cắt

- Đối chiếu số bộ thực tế từ các chi tiết với tỷ lệ và đơn hàng. Chặn lưu khi mất cả bộ, thiếu hoặc thừa chi tiết, sai hình, sai thứ tự đỉnh hay sai chiều.
- Giữ góc đã đặt khi chỉnh tay và thêm lại chi tiết. Kiểm tra hai đa giác trùng khít ở cả web và Python.
- Chỉ đề xuất phương án hợp lệ. Chặn xuất kết quả sai và tách tên tệp của một sơ đồ khỏi kết quả cả đơn.

## 2026-12-26 · Ghép kế hoạch cắt vào giao diện xưởng

- Giữ giao diện của nhánh `workshop-ui-cutplan`, thêm vào `CutSettings.tsx` chế độ **Một sơ đồ: gợi ý số bộ** theo tổng số bộ hoặc chiều dài bàn cắt (`setSuggestion.ts`); **Tự nhập** bắt đầu từ số bộ được gợi ý. Tệp Excel chọn `marker` mà bỏ trống số bộ thì dùng gợi ý.
- `SizeQuantities.tsx` hiện số lượng từng cỡ lấy từ tệp JSON ngay trong phần Thiết lập, sửa tại chỗ, hoàn tác hoặc lấy lại số từ tệp. Cỡ dạng số xếp tăng dần.
- Kế hoạch cả đơn có ba phương án **Ít vải nhất**, **Mỗi cỡ một sơ đồ**, **Phối nhiều cỡ** (`cut_request.rs`, `cutplan/src/run.rs`), vẫn giữ chiều từng bộ.
- Sửa lỗi phương án trùng nhau: bản "Bàn trải thấp hơn" hạ từ số lớp thật của phương án và không lặp lại; đơn không đủ ba cách cắt khác nhau thì báo rõ trong `CutResult.tsx`.
- Sửa lỗi tự nhập số bộ vượt chiều dài bàn cắt: báo ngay và khóa nút tính khi chắc chắn không vừa; tính xong mà vẫn dài hơn bàn thì bộ giải báo lỗi thay vì trả sơ đồ.
- Màu theo cỡ của sơ đồ, báo cáo và mô phỏng 3D: S xanh dương, M cam, L xanh lá, XL tím; chi tiết tô nhạt, viền cùng màu, có lại tên và mũi tên chiều (`cutReport.ts`, `MarkerDrawing.tsx`).
- Tách rập từ ảnh: khi cổng Formcut bị một bản Formcut khác chiếm, web báo rõ cách xử lý thay vì hiện trang vỡ kiểu dáng (`server/formcut.ts`).
- Các phương án hiện thành thẻ như bản cũ (`PlanCards.tsx`): hiệu suất, mét vải, số sơ đồ, số bàn trải; thẻ đề xuất có nhãn riêng. Ba giới hạn hiện thành ô số ngay dưới phương án đang chọn.
- Thiết lập chia thành bốn hàng: số lượng, cách cắt, giới hạn, khi tính. **Nhập từ Excel** nằm ngay dưới số lượng; hẹn giờ nằm trong ô thời gian; chiều từng bộ chỉ hiện khi chọn "Mỗi bộ 1 chiều".
- 3D của **Tách rập từ ảnh** có dáng **Nữ** và **Nam**: rập được ráp lại trên dáng đã chọn, hiện trên ma-nơ-canh may không đầu, không tay; có thể ẩn.
- Ô **Tìm nhanh** nằm giữa thanh trên. Bỏ hiệu ứng khi chuyển tab.
- Thêm chuyển động khi đổi phương án, mở thiết lập, mở ô tìm và khi có kết quả (`motion.css`), dùng đường cong từ phần mã nguồn mở của Continuity Craft (MIT). Tự tắt khi máy đặt giảm chuyển động.
- Cập nhật bộ giải giac90 theo nhánh `cutplan-90-chung-ket-20261227` (75b20c2) của `AABMT-Hackathon-2026`: dùng cho cả ba chế độ chiều và đơn có khoảng hở, tự kiểm kết quả trước khi trả về, hết giờ vẫn trả đủ phương án số lớp.
- Mỗi lần tính cả đơn ra năm phương án: **Ít vải nhất**, **Cân bằng**, **Nhanh nhất**, **Mỗi cỡ một sơ đồ**, **Phối nhiều cỡ** (`backend/nesting/plan_order.py`). **Nhanh nhất** là cách tìm được sau khoảng 10 giây; **Cân bằng** là cách có được khi chờ thêm 1 phút tiết kiệm chưa tới 3 m vải. Thẻ nào có trước hiện trước, bấm **Dừng tính** vẫn giữ các phương án đã có nếu tốt hơn lần tính cũ.
- Tạm ẩn hai thẻ **Nhanh nhất**, **Cân bằng** và tab **Phân tích vải thừa** (`HIDDEN_PLAN_NAMES`, `HIDDEN_TABS` trong `CutResult.tsx`); bộ giải vẫn tính và lưu đủ.
- Ô thời gian có thêm **Phần mềm tự dừng** (mặc định cho đơn mới): dừng khi gần như không ép thêm được vải, tối đa 10 phút. Lịch sử lưu riêng từng mức thời gian.
- Thêm bộ giải giac90 từ nhánh `cutplan-90-fixed` của AABMT (`backend/rust/vendor/giac90`) cho chế độ **Tự do**, khoảng hở 0. `backend/nesting/plan_order.py` dành 8% thời gian cho hai phương án so sánh, phần còn lại cho phương án ít vải nhất. Các chế độ khác, đơn đặt góc từng chi tiết, hoặc máy chưa build giac90 vẫn dùng `nesting-cli`.
- Đặt sẵn giới hạn 80 lớp mỗi bàn và bàn cắt 8.000 mm (`DEFAULT_MAX_LAYERS`, `DEFAULT_TABLE_LENGTH_MM` trong `cutPlan.ts`), kể cả khi mở đơn cũ chưa có giới hạn. Vẫn sửa được, hoặc xóa trống để phần mềm đề xuất.
- Khổ vải luôn lấy từ tệp đơn hàng: bỏ dòng khổ vải khỏi mẫu Excel; tệp Excel ghi khổ vải khác thì bị bỏ qua và có báo (`cutExcel.ts`).
- Nhận mọi tên cỡ, kể cả cỡ số như 30, 31, 32, 34: mỗi cỡ có màu riêng (`cutReport.ts`), tệp JSON ghi cỡ dạng số vẫn đọc được (`cutPlan.ts`).
- Mô phỏng 3D giữ chênh lệch cỡ vẽ gấp 2 lần và bản sửa hông quần bị phồng.

## 2026-12-26 · Sửa hiển thị sơ đồ giác

- Trong `MarkerDrawing.tsx` và `CutResult.tsx`, cố định tỉ lệ hiển thị tối thiểu 4:1 (`scaleLengthMm`, tối thiểu 6000 × 1500 mm) và vẽ đường cắt nét đứt cùng vùng vải chưa dùng để chiều cao khổ vải 1500 mm luôn đồng đều trên các sơ đồ ngắn; cập nhật thước mét và kéo thả 1:1 theo chiều cao thực trong `MarkerEditor.tsx`.
- Bỏ toàn bộ chữ (`<text>`) vẽ trên mảnh rập trong `MarkerDrawing.tsx` và `markerSvg` (`cutReport.ts`), đồng thời giới hạn chiều cao SVG trong báo cáo HTML (`max-height: 60mm`).
- Đổi bảng màu cỡ trong `cutReport.ts` sang màu đậm, đặc (`fillOpacity = 1`, viền tách nét trắng/nền SVG) thay cho màu pastel mờ (`S: #1d4ed8`, `M: #c2410c`, `L: #047857`, `XL: #6d28d9`, cỡ khác: `#374151`).
- Đã kiểm tra `npm run build` và `npm run build:server` thành công, rà soát diff không phát sinh comment hoặc import thừa trong các file đã sửa.

## 2026-12-26 · Thời gian chạy tùy chỉnh, hẹn giờ, chiều từng bộ & nhập Excel

- Bổ sung `setDirections` (1-based `set_id` → `0°`/`180°`) cho chế độ `per-set` trong `backend/rust/crates/cutplan/src/model.rs`, `pack.rs`, `backend/rust/crates/nesting-cli/src/cut_request.rs` và `backend/rust/crates/nesting-core/src/plan.rs`; đồng bộ thứ tự cỡ `XS..XXL` và thêm 2 unit test cho `marker`/`plan`.
- Tăng giới hạn thời gian chạy trên server (`MAX_PLAN_SECONDS`, mặc định 24 giờ) trong `frontend/server/planJobs.ts`.
- Mở rộng `PlanSettings` (`setDirections`, `runUntil`) trong `frontend/src/types/cutting.ts` và thêm các helper `normalizeSettings`, `resolveRunUntilMs`, `computePerFileTimeSec`, `formatDurationVi`, `listSetSlots` trong `frontend/src/data/cutPlan.ts`.
- Thêm bộ đọc/ghi `.xlsx` thuần TypeScript (`frontend/src/data/excelWorkbook.ts`) hỗ trợ cả STORE/DEFLATE, `sharedStrings` và serial thời gian Excel, cùng module tải mẫu và nhập thông số đơn/cấu hình cắt (`frontend/src/data/cutExcel.ts`).
- Cập nhật `CutSettings.tsx`, `CutPlanView.tsx`, `cutReport.ts` và `workspace.css` để nhập thời gian chạy (giây/phút), hẹn giờ chạy tới mốc `HH:MM` chia đều cho các tệp đã chọn, chọn chiều từng bộ kèm nút đặt nhanh (`Xen kẽ`, `Tất cả 0°`, `Tất cả 180°`, `Tự động`), và nhập/tải mẫu Excel (hỗ trợ kéo thả `.xlsx`).
- Đã kiểm tra `npm run build`, `npm run build:server`, 4/4 test Rust `nesting-cli`, round-trip `.xlsx` (bao gồm file nén DEFLATE + `sharedStrings`), `py_compile` các file validator Python và biên dịch lại bản release `nesting-cli.exe`.

## Logo PPJ

- Dùng logo PPJ GROUP trên thanh điều hướng và biểu tượng PPJ cho tab. Đã kiểm tra bản dựng và logo trên máy tính, điện thoại.

## Màu nhận diện PPJ

- Dùng xanh navy #08356C và đỏ #AD0303 từ logo PPJ cho giao diện và biểu tượng PPNest. Giữ phông hiện tại và tăng độ sáng của chữ màu trên nền đen.
- Đã kiểm tra bản dựng frontend và chuyển đổi hai chế độ nền trắng, đen trên trang Tổng quan.

## Kiểu chữ và màu phẳng

- Dùng Archivo Black cho tiêu đề, Archivo 900 cho ký tự tiếng Việt còn thiếu và Barlow cho nội dung. Đóng gói phông tại chỗ.
- Dùng nền trung tính, điểm nhấn xanh và vàng, thay gradient bằng màu phẳng và SVG. Đã kiểm tra bản dựng và trang Tổng quan ở 390 và 1280 px.

## 2026-12-26 · Management dashboard

- Áp dụng bố cục của mẫu Management dashboard cho thanh điều hướng và Tổng quan. Thêm lịch lọc theo ngày cập nhật gần nhất của từng đơn, danh sách hoạt động và tiến độ hoàn thành.
- Giữ phông Inter và giao diện ít minh họa. Đã kiểm tra bản dựng, điều hướng, lọc ngày và bố cục ở 390, 1280 và 1440 px.

## 2026-12-26 · Tối giản phần Tổng quan

- Bỏ nét gạch vàng và bốn hình minh họa trong `DashboardView`, gỡ `WorkshopArt` và thu gọn khoảng cách giữa các dòng trong `dashboard.css`. Giữ màu biểu đồ và dữ liệu thống kê.
- Bản dựng frontend thành công. Đã kiểm tra giao diện ở chiều rộng 390 và 1440 px.

## 2026-12-26 · Tinh gọn tab Kế hoạch cắt

- Trong `CutPlanView` và `CutSettings`, thu gọn thiết lập của đơn đã tính, chỉ hiện ô chọn khi chọn nhiều đơn và chuyển thao tác xóa vào phần sửa đơn. Cho phép mở mô phỏng 3D theo nhu cầu ở đơn chưa tính.
- Trong `CutResult` và `workspace.css`, gom phương án vào danh sách chọn, đặt các số liệu chính ngay trên bảng và cố định cột sơ đồ khi cuộn ngang trên điện thoại.
- Bản dựng frontend thành công. Đã thử đổi phương án, chọn nhiều, chỉnh thiết lập và chuyển mục kết quả trên trình duyệt ở chế độ sáng và tối, với chiều rộng từ 320 đến 1280 px.

## 2026-12-26 · Giao diện theo bộ tham khảo Notion

- Đối chiếu `tokens.json`, `variables.css`, `theme.css` và `DESIGN.md` để cập nhật màu, phông chữ, hình dạng và khoảng cách trong `index.css`, `workspace.css` và `dashboard.css`. Dùng nền giấy ấm, thẻ trắng viền mảnh, điều hướng trung tính, nút chính xanh và giữ chế độ tối.
- Thay logo và hình rập trong `public/`, cập nhật màu trình duyệt trong `index.html`, chuyển minh họa và biểu đồ sang nét phẳng trong `WorkshopArt`, `DashboardView` và `WorkshopCharts`. Hiển thị phần số của mã đơn khi chiều rộng nhãn bị hạn chế.
- Đồng bộ trạng thái chọn, nút xuất, biểu mẫu và màn hình tách rập trong `CutPlanView`, `CutResult`, `OrdersView` và `server/formcut.ts`.
- Kiểm tra bản dựng frontend và server, chế độ sáng/tối, dấu tiếng Việt và bố cục từ 320 đến 1440 px.

## 2026-12-26 · Giao diện xưởng cắt

- Thiết kế lại điều hướng, tìm nhanh, thông báo, trạng thái đơn, giao diện sáng/tối và bố cục điện thoại trong `DeskShell`, `InsightsPanel`, `StatusLabel`, `index.html`, `index.css`, `workspace.css` và `public/ppnest.svg`.
- `App` hiển thị trạng thái tải, hỗ trợ thử lại và dùng chung yêu cầu tải kết quả đang chạy. `DashboardView`, `WorkshopArt`, `WorkshopCharts`, `OrderRow`, `OrdersView` và `dashboard.css` bổ sung minh họa, biểu đồ mở từng đơn, lọc trạng thái và danh sách đơn gần đây.
- `CutPlanView`, `CutSettings` và `public/patterns.svg` làm rõ cách nhập JSON, hiển thị hướng giác cùng ba giới hạn độc lập và cảnh báo khi kết quả thuộc lần tính trước.
- `CutResult` và `cutPlan.ts` hiển thị nguồn của các giới hạn, tách hiệu suất toàn đơn khỏi bảng 8 chỉ tiêu và làm rõ nút xuất JSON. `MarkerPreview` và `MarkerDrawing` hỗ trợ phóng to đến 400% và cuộn trên màn hình cảm ứng.
- Đồng bộ giao diện sáng/tối cho Formcut và duy trì kiểm tra khi dịch vụ đang khởi động trong `DigitizerView` và `server/formcut.ts`.
- Đã kiểm tra cả hai bản build, giao diện từ 320 đến 1440 px và 5 cấu hình của ví dụ 90 sản phẩm qua API cục bộ.

## [0.1.0] - 2026-12-24

### Changed
- Thiết kế lại tab **Tổng quan** theo nguyên tắc tối đa hóa tỷ lệ mực dữ liệu (maximum data-ink ratio) và bổ sung insight hành động cho xưởng cắt: mở rộng `frontend/src/data/orderInsights.ts` (`EFFICIENCY_TARGET`, `fabricMeters`, `wasteMeters`, `computeEfficiencyAxis`, `buildDashboardAnalytics`), thêm biểu đồ chấm-trục ngang `frontend/src/components/EfficiencyDotPlot.tsx` có vạch mục tiêu 80% và đường trung bình, thu gọn `frontend/src/components/OrderRow.tsx` thành dòng mật độ cao kèm chỉ báo trạng thái và thước hiệu suất mảnh, đồng thời cập nhật `frontend/src/components/DashboardView.tsx` với dải 4 KPI thống nhất (biên độ hiệu suất, tổng vải & hao hụt, tiến độ, tồn cần xử lý) và khối **Nhận định xưởng cắt**.
- Tự động khởi chạy ngầm Formcut (`backend/formcut/tee/studio/v11.py`) khi mở tab **Tách rập từ ảnh** trong `frontend/server/formcut.ts` (ưu tiên `FORMCUT_PYTHON` hoặc `backend/formcut/tee/.venv`), tự động kiểm tra lại mỗi 2 giây và mở iframe ngay khi sẵn sàng trong `DigitizerView.tsx`, hiển thị chi tiết lỗi nếu thiếu môi trường và đồng bộ CSS nhúng Formcut theo giao diện sáng PPJ.
- Bỏ khối biểu đồ **Hiệu suất theo đơn** và **Tiến độ đơn hàng** ở màn **Tổng quan** (`DashboardView.tsx`) để trang gọn hơn, vào thẳng 4 thẻ KPI và danh sách đơn.
- Tăng backend Rust và API server sử dụng tối đa số luồng CPU (`availableParallelism`) theo mặc định: bỏ `SPARE_THREADS = 2` trong `frontend/server/planJobs.ts`, đổi `DEFAULT_THREADS` sang `os.availableParallelism()` trong `frontend/server/nestingApi.ts`, bỏ trần `.min(12)` trong `backend/rust/crates/nesting-core/src/solver.rs` và đổi mặc định `threads` sang `available_parallelism()` trong `backend/rust/crates/nesting-core/src/plan.rs`.
- Thiết kế lại UX cả 4 tab theo hướng tối giản, dịu mắt (`#f8f9fa` nền, `#ffffff` thẻ viền `#e5e7eb`, nhấn nhẹ PPJ Navy `#002b6b` và đỏ `#ad0303` dạng tint): bỏ các khối nền đặc nặng mắt trên **Tổng quan** (`DashboardView.tsx`), **Đơn ưu tiên** (`DeskShell.tsx`), **Phương án** (`CutResult.tsx`) và **Chi tiết đơn** (`OrdersView.tsx`); thêm pill lọc nhanh trực tiếp trên Tổng quan & Đơn hàng; gom **Chế độ / Thời gian / Nâng cao** thành 1 hàng trong `CutSettings.tsx`; đặt **Danh sách tệp** và **Sơ đồ cắt** cạnh nhau trên desktop và thu gọn **Lịch sử hoạt động** trong `OrdersView.tsx`.
- Chuyển toàn bộ bảng màu giao diện sang đúng nhận diện thương hiệu **PPJ GROUP** (xanh navy `#002b6b`, đỏ `#ad0303`) kết hợp trắng, đen và xám trung tính; bỏ toàn bộ các màu vàng/cam/nâu/xanh sáng cũ (`index.css`, `DashboardView.tsx`, `DeskShell.tsx`, `StatusLabel.tsx`, `OrderRow.tsx`, `CutPlanView.tsx`, `CutResult.tsx`, `OrdersView.tsx`, `InsightsPanel.tsx`, `OrderDialogs.tsx`).
- Làm sinh động màn **Tổng quan** (`DashboardView.tsx`, `OrderRow.tsx`): tạo điểm nhấn màu cho 3 thẻ trạng thái (Peach icon cho Chờ xếp, nền Marigold cho Đang xếp dở, nền Sky Tint cho Đã xếp) kèm tỉ trọng `%`, thêm vòng tiến độ SVG trên thẻ **Avg U**, bổ sung hàng phân tích nhanh gồm biểu đồ thanh **Hiệu suất theo đơn** tương tác (bấm mở đơn) + thanh **Phân bổ trạng thái** + thẻ **Hiệu suất cao nhất** & **Tổng tệp đơn**, và thêm icon trạng thái cùng hiệu ứng hover nhẹ trên từng dòng đơn.
- Thu gọn các thẻ chọn **Phương án** trong `CutResult.tsx` thành dạng ngang 2 dòng (tên phương án + nhãn `Đề xuất` + `%` hiệu suất trên cùng 1 hàng, mét vải và số sơ đồ ở dòng phụ bên dưới).
- Bỏ bớt các thanh tiêu đề dư thừa (gỡ mobile top header, hero `DashboardView`, tiêu đề `OrdersView`, thanh trạng thái trên iframe `DigitizerView` và đường kẻ dưới logo sidebar), gỡ màn hình **Xếp vải** (`nesting`) khỏi điều hướng (`ppnest.ts`, `App.tsx`, `DeskShell.tsx`, `DashboardView.tsx`, `OrderRow.tsx`, `OrdersView.tsx`), đồng thời thiết kế lại **Kế hoạch cắt** thân thiện và đỡ rối mắt hơn: danh sách đơn phẳng bỏ lớp thư mục `db / cutting` và đuôi `.json`, ẩn form sửa đơn sau nút **Sửa đơn**, thu gọn **Tùy chọn nâng cao** trong `CutSettings.tsx` và nhóm **Giá trị đề xuất** + **Chỉ tiêu** vào mục mở rộng trong `CutResult.tsx`.
- Chuyển thanh điều hướng chính trên desktop sang sidebar bên trái có thể thu gọn/mở rộng (`DeskShell.tsx`, lưu trạng thái vào `localStorage`), tích hợp nút tìm nhanh `Ctrl+G`, badge số đơn chưa hoàn tất trên mục **Đơn hàng**, thẻ **Đơn ưu tiên** và cụm chuyển chế độ Sáng/Tối + nút Hoạt động ở cuối sidebar; giữ nguyên topbar gọn và bottom navigation trên mobile.
- Thiết kế lại toàn bộ giao diện web `frontend/` theo hệ thống thiết kế Notion warm-paper (`#f6f5f4` nền giấy ấm, `#ffffff` thẻ nội dung bo `12px` viền mảnh `rgba(0,0,0,0.08)`, `#0075de` nút hành động chính, `#e6f3fe` nút phụ, thẻ nhấn `#02093a` & `#ffb110`): làm mới thanh điều hướng cố định `64px` (`DeskShell.tsx`), nhãn trạng thái dạng pill (`StatusLabel.tsx`), bảng điều khiển đơn hàng tương tác kèm lọc/tìm kiếm trực tiếp và thẻ Avg U (`DashboardView.tsx`, `OrderRow.tsx`, `OrdersView.tsx`, `OrderFileList.tsx`), cây thư mục chọn nhiều tệp và khu vực cấu hình/sơ đồ (`NestingView.tsx`, `CutPlanView.tsx`, `CutSettings.tsx`, `CutResult.tsx`, `MarkerEditor.tsx`), và không gian tách rập từ ảnh kèm thanh trạng thái Formcut & hướng dẫn 3 bước gợi ý mảnh tương tự (`DigitizerView.tsx`).
- Tối ưu hiệu năng giao diện web: chỉ nạp từng màn hình khi người dùng mở lần đầu (`DeskShell.tsx`), chỉ đồng bộ nền `/api/db-tree` khi đang mở tab **Xếp vải** và đổi `buildFolderTree` sang tra cứu O(N) (`NestingView.tsx`), đổi `buildOrders` từ O(N²) sang O(N) (`orderRecords.ts`), gom cập nhật trạng thái đồng bộ đơn hàng trong 1 lượt render (`App.tsx`), bỏ `JSON.stringify`/`JSON.parse` trên mỗi lần render và tách bộ đếm thời gian 250ms khỏi toàn bộ `CutPlanView.tsx`, đồng thời memo hóa tọa độ SVG trong `MarkerDrawing.tsx`.
- Bỏ đơn hàng mẫu và hàm xếp vải giả lập; `mockData.ts` đổi thành `fabricNesting.ts`. Khi bộ giải lỗi, màn hình báo lỗi thay vì hiện kết quả giả lập.
- Đổi giao diện `frontend/` sang phong cách bảng điều khiển sáng, phẳng: khung bo tròn, sidebar chỉ còn 4 màn hình, thanh trên dạng đường dẫn, font Inter đóng gói sẵn (`@fontsource-variable/inter`) và bộ màu Sáng/Tối mới trong `index.css`; chế độ Sáng là mặc định.
- Rút gọn `DashboardView.tsx` theo việc người dùng cần làm: số đơn cần xếp, 3 ô trạng thái bấm để lọc và danh sách đơn với một nút hành động (`Xếp vải` hoặc `Xem sơ đồ`); bỏ các thẻ chỉ số cũ.
- Thêm `InsightsPanel.tsx` (thông báo, hoạt động, khách hàng), mở bằng nút chuông.
- Sửa `NestingView.tsx`: mở đơn hàng sang Xếp vải là chạy được ngay, không còn đòi chọn file trong `db`.
- Sửa `DeskShell.tsx`: bấm sang màn hình ở xa không còn dừng nhầm ở màn hình giữa đường.
- Sửa `App.tsx`: đơn đã xếp giữ tên mẫu và khách hàng sau khi tải lại trang.
- Đồng bộ khung, nhãn trạng thái và cỡ chữ của `NestingView.tsx`, `OrdersView.tsx` theo giao diện mới.
- Thay dữ liệu mẫu trong `DigitizerView.tsx` bằng trang Formcut V11 (`backend/formcut/`) chạy ở `http://localhost:8775`; `frontend/server/formcut.ts` chuyển tiếp trang này qua đường dẫn `/formcut/` và bỏ thanh header Formcut, hai nút **Nâng cao** và **Dự án mới** nằm cạnh hàng các bước.
- Sửa áo không tay trong `backend/formcut/tee/studio/outline11.py`: vai rập dừng ở đầu vai người mẫu nên vải không còn phủ xuống bắp tay; `quality11.py` đo vòng ngực áo không tay theo rập phẳng.
- Sửa `backend/formcut/GarmentCode/pygarment/pattern/wrappers.py`: chỉ nạp Cairo khi xuất PNG/PDF, nên Formcut khởi động được trên máy không có Cairo.
- Sửa bài test chập chờn trong `backend/rust/crates/nesting-core/src/solver.rs`: bộ giải dừng theo thời gian nên hai lần chạy có thể lệch khoảng 0,1 mm; test nay kiểm số bộ xếp được và tính hợp lệ của từng lần chạy thay vì đòi tọa độ giống hệt.
- Tách các API trong `frontend/vite.config.ts` sang `frontend/server/nestingApi.ts` để bản chạy trên máy và bản host dùng chung; bộ xếp vải chạy được trên Linux khi đã biên dịch `nesting-cli`.
- Trang Formcut (`frontend/formcut/`) dùng đường dẫn tương đối để chạy chung địa chỉ với PPNest.
- Gom tệp JSON theo đơn hàng (`frontend/src/data/orderRecords.ts`): mỗi thư mục trong `db/` là một đơn, tệp ngoài thư mục theo `orderCode` hoặc nằm trong **Tệp lẻ**; tải nhiều tệp cùng lúc tạo thành một đơn mới. Kết quả lưu kèm tên đơn nên hai đơn có tệp trùng tên không ghi đè nhau.
- Dashboard và Đơn hàng tính trạng thái và **Avg U** (trung bình hiệu suất các tệp đã xếp) theo đơn; Xếp vải hiện U của tệp đang xem.
- Bỏ viền, đường kẻ và khung ngoài ở mọi màn hình, kể cả trang Formcut khi nhúng trong PPNest; ô đang chọn bằng bàn phím có viền focus.
- Đổi giao diện sang phong cách phòng trưng bày: nền xám nhạt, khung trắng góc 2px, nút dạng viên thuốc, chỉ dùng đen trắng xám; dải xanh trên cùng báo đơn cần làm tiếp và mở được đơn đó. Thanh bên được thay bằng menu ngang.
- Sửa tệp ghi hình dạng bằng `polygon` (cm) gửi sang bộ giải Rust ra 0 mảnh: đổi sang `vertices` (mm) trước khi gửi. Tệp không xếp được mảnh nào nay báo lỗi và không tính vào Avg U.

- Tách rập từ ảnh: bỏ người mẫu và bước chọn số đo cơ thể, còn 3 bước; màn hình 3D hiện bốn cỡ S, M, L, XL cạnh nhau, trong đó S, L, XL ước tính theo tỉ lệ từ cỡ M.

### Added
- Thêm checkbox chọn nhiều đơn hoặc cả thư mục (`db`, `cutting`, nút `Hết`/`Bỏ`) để chạy lập kế hoạch hàng loạt và hiển thị phần sửa đơn (tên đơn, khách hàng, số lượng từng cỡ, tự lưu khi bấm tính) trực tiếp ngay trên khung tùy chọn của **Kế hoạch cắt** (`CutPlanView.tsx`, `App.tsx`).
- Thu gọn phần thông tin đơn hàng và cấu hình trong **Kế hoạch cắt** (`CutPlanView.tsx`, `CutSettings.tsx`) vào chung 1 thẻ gọn phía trên: gộp khổ vải, số lượng từng cỡ và nút hành động trên cùng 1 hàng, đổi tùy chọn nhập thủ công sang 5 mục (chiều dài bàn cắt, hướng giác, thời gian tối đa chạy, chọn số bộ tối đa + gợi ý số bộ kèm size trên 1 layer, hoặc chọn số bộ theo size của 1 layer).
- Tách kết quả trong `CutResult.tsx` thành 2 tab riêng: **Kế hoạch cắt** (bảng kế hoạch, giá trị đề xuất, chỉ tiêu) và **Sơ đồ giác** (trực quan hóa sơ đồ và chỉnh tay).
- Thêm cột cây thư mục chọn đơn hàng riêng bên trái (`320px`, cuộn dọc độc lập) vào màn hình **Kế hoạch cắt** (`CutPlanView.tsx`, `CutSettings.tsx`) theo cùng định dạng với **Xếp vải**: nhãn `db`, cây thư mục `db / cutting` đóng/mở được, thanh thao tác làm mới, tải tệp/thư mục `.json`, xóa đơn đang chọn, ô lọc nhanh và danh sách đơn hiển thị số mảnh hoặc hiệu suất `%`; cột phải xếp thông tin đơn và cấu hình ở trên, kết quả và mô phỏng 3D ở dưới; tự đồng bộ danh sách khi chuyển sang tab Kế hoạch cắt (`App.tsx`).
- Thêm **Mô phỏng 3D** trong Kế hoạch cắt (`GarmentSimulation.tsx`, `src/simulation/`): nhận kiểu trang phục (quần, chân váy, áo, túi) từ bộ rập, ráp các mảnh chính rồi mô phỏng vải ngay trên trình duyệt, hiện các cỡ S, M, L, XL cạnh nhau cùng tỉ lệ kèm số đo. Dùng thêm thư viện `three`.
- Thêm màn hình **Kế hoạch cắt** (`CutPlanView.tsx`, `CutSettings.tsx`, `CutResult.tsx`, `MarkerDrawing.tsx`) theo đề Vòng Chung kết: tải tệp đơn hàng `W`/`order`/`pieces`, tự phối cỡ, chia số lớp và bàn trải, đưa ra các phương án rồi chọn hiệu suất cao nhất, hiện bảng 9 dòng chỉ tiêu, xuất JSON kết quả, hình sơ đồ và báo cáo in được. Chế độ **Một sơ đồ** giác theo số bộ tự nhập hoặc được gợi ý.
- Thêm chỉnh tay sơ đồ (`MarkerEditor.tsx`): kéo, khóa, xoay, bỏ chi tiết, báo ngay khi thiếu chi tiết hoặc chồng lấn, giác lại phần chưa khóa.
- Thêm lệnh `nesting-cli plan` (`strip.rs`, `plan_choice.rs`, `plan.rs`) và bộ kiểm tra độc lập `backend/nesting/cutting_plan.py`.
- Thêm sửa và xóa đơn hàng (`OrderDialogs.tsx`, `server/orderStore.ts`): hỏi lại trước khi xóa, đơn đã xóa nằm trong `db/trash` và hoàn tác được.
- Thêm bản Docker để host (`backend/Dockerfile`, `backend/docker-entrypoint.sh`, `frontend/server/production.ts`): một địa chỉ, có mật khẩu, Formcut ở mức demo; hướng dẫn ở `backend/HUONG_DAN_HOST.md`; workflow `.github/workflows/docker.yml` dựng và chạy thử bản này.
- Thêm mục **Rập tương tự trong bộ dữ liệu** (`similar11.py`, `frontend/formcut/work.js`): so hình thân trước và thân sau với 752 bộ rập GarmentCodeData, kèm `test_similar11.py`.
- Đưa mã Formcut vào `backend/formcut/` và giao diện vào `frontend/formcut/`, chọn cổng bằng `FORMCUT_PORT`.
- Thêm hướng dẫn chạy `backend/formcut/HUONG_DAN_CHAY.md` (Linux) và `backend/formcut/HUONG_DAN_WINDOWS.md`.
- Thiết kế giao diện tối ưu cho điện thoại (mobile responsive `< 768px`): ẩn sidebar trái trên mobile và thêm thanh điều hướng dưới cùng (`Bottom Navigation Bar`) với `safe-area`, thu gọn Topbar và dùng `h-[100dvh]` trong `DeskShell.tsx` & `index.css`/`index.html`; chuyển bảng đơn hàng sang dạng card list trên mobile trong `DashboardView.tsx` & `OrdersView.tsx`; giới hạn chiều cao cây thư mục, chống tràn thanh kết quả và hỗ trợ chạm xem thông số mảnh rập trên SVG trong `NestingView.tsx` & `OrdersView.tsx`; tối ưu nút thao tác trên `DigitizerView.tsx`.
- Sửa lỗi giật/rung khi vuốt chuyển giữa các tab trong `DeskShell.tsx` và `index.css` (chặn vòng lặp đồng bộ scroll và bỏ `scroll-behavior: smooth` xung đột với `scroll-snap`).
- Thêm workflow CI/CD tại `.github/workflows/ci.yml` (chạy `cargo test` backend Rust, kiểm tra Python `py_compile`/`pytest`, build TypeScript/Vite frontend và `cargo check` Tauri) và hook `.github/hooks/pre-commit` chặn commit nếu test/build lỗi.
- Sửa lỗi biên dịch Rust `endsWith` -> `ends_with` tại `frontend/src-tauri/src/lib.rs` và bỏ `include_str!("../../../../ml/model_weights.json")` trong `backend/rust/crates/nesting-core/src/ml_solver.rs`.
- Khởi tạo khung ứng dụng `frontend/` sử dụng Tauri v2, React 19, TypeScript, Vite và Tailwind CSS v4.
- Thêm cấu trúc Tauri desktop cơ bản tại `frontend/src-tauri/` (`Cargo.toml`, `tauri.conf.json`, `build.rs`, `src/main.rs`, `src/lib.rs`).
- Tạo bộ kiểu dữ liệu `frontend/src/types/ppnest.ts` và mock data + hàm giả lập xếp vải `frontend/src/data/mockData.ts`.
- Xây dựng giao diện ERPNext Desk Shell (`frontend/src/components/DeskShell.tsx`) với Topbar Awesomebar (`Ctrl+G`) và Sidebar điều hướng 4 workspace.
- Xây dựng 4 màn hình chức năng:
  - `DashboardView.tsx`: Number Cards, lối tắt nhanh và bảng đơn hàng gần đây.
  - `NestingView.tsx`: Nhập/upload/chọn JSON mẫu, cấu hình thời gian chạy, số luồng chạy, 4 loại vải (`Vải 1 chiều`, `Vải sọc`, `Vải vân`, `Vải dùng cho wash`), khung xem SVG trực quan 1 khổ vải (zoom/hover), và xuất Output JSON.
  - `OrdersView.tsx`: List View (tìm kiếm, lọc trạng thái) và Form View chi tiết kèm nút chuyển nhanh sang Nesting.
  - `DigitizerView.tsx`: Upload/xem ảnh rập mẫu, tách mảnh số hóa vector và đối chiếu mảnh có thông số tương tự.
- Tích hợp nhận diện thương hiệu **PPJ GROUP**: thêm logo `frontend/public/ppj-logo.png` (làm logo Topbar, Dashboard banner và favicon) cùng bảng màu trích xuất từ ảnh (`#001756` Navy và `#AD0303` Red) để trang trí toàn bộ giao diện.
- Bổ sung hiệu ứng trượt đồng bộ scroll-snap giữa thanh điều hướng Workspaces bên trái (`sidebar-nav-track`) và vùng nội dung ngang (`pages-track`) trong `DeskShell.tsx` & `index.css`.
- Áp dụng style `.dashboard-card.highlight-accent` (`border-left: 5px solid #4f46e5`, `background-color: #f8fafc`, `box-shadow`) cho các thẻ chỉ số trên `DashboardView.tsx`.
- Hỗ trợ 2 chế độ giao diện **Tối (Dark Theme: `#090d16`, `#111827`, `#1f2937`, `#38bdf8`)** và **Sáng (ERPNext + PPJ GROUP)** qua biến CSS `[data-theme="dark"]` / `[data-theme="light"]`, kèm nút chuyển nhanh trên Topbar (`DeskShell.tsx`, lưu lựa chọn vào `localStorage`).
- Cập nhật `NestingView.tsx`: hỗ trợ nút **Up folder** để tải toàn bộ file `.json` trong thư mục, bỏ tự động chạy khi mở màn hình, chỉ hiển thị khổ vải trực quan và Output JSON sau khi người dùng chọn cấu hình và bấm **Chạy xếp vải** (kèm tab chuyển xem từng file nếu chạy theo folder).
- Tinh gọn bố cục `NestingView.tsx`: bỏ khung hiển thị raw Input JSON, gộp nút **Chạy xếp vải** vào chung card **Cấu hình & Chạy xếp vải**, và tách riêng card **Danh sách file trong Folder** để hiển thị từng file (số mảnh / hiệu suất sau khi chạy).
- Nâng cấp hiển thị thư mục trong `NestingView.tsx` thành cây phân cấp dạng ERPNext BOM (`buildFolderTree`): header pill tên thư mục gốc + nút `Xóa`, các thư mục cha/con có icon folder (bấm để đóng/mở), các file `.json` dùng icon vòng tròn (`o`) kèm số mảnh hoặc hiệu suất `%`.
- Sửa lỗi `Up folder` trong `NestingView.tsx`: nhận và hiển thị toàn bộ các file trong thư mục lên cây BOM (chỉ đọc nội dung `.json` để parse, gắn nhãn đuôi file cho định dạng khác) và bổ sung nút **Dùng Folder mẫu** để test nhanh cây thư mục.
- Cập nhật bố cục `NestingView.tsx`: hiển thị sẵn cây thư mục dạng BOM ngay cả trước khi upload folder, và chuyển toàn bộ phần kết quả (khổ vải trực quan SVG + Output JSON) xuống ngay bên dưới phần chọn thông số.
- Sắp xếp lại `NestingView.tsx`: cây thư mục BOM nằm cố định ở 1 cột riêng bên trái (`lg:col-span-4`), các cột còn lại (`lg:col-span-8`) chứa Nguồn đầu vào + Cấu hình xếp vải ở trên và chỉ hiển thị Hình ảnh khổ vải cố định `6000 × 1500` ở dưới (đã bỏ Output JSON).
- Tinh gọn `NestingView.tsx`: bỏ nút Folder mẫu, bỏ card Nguồn đầu vào rời và các nút mẫu quần áo; đưa nút icon Upload File `.json`, Upload Folder và Xóa trực tiếp lên thanh tiêu đề của Cây thư mục.
- Canh chỉnh lại kích thước `NestingView.tsx`: thu gọn cột Cây thư mục còn `260px` (`lg:grid-cols-[260px_minmax(0,1fr)]`) và đặt SVG khổ vải `6000 × 1500` co giãn `100%` theo chiều rộng khung (`preserveAspectRatio="xMidYMid meet"`) để hiển thị trọn vẹn toàn bộ mảnh vải.
- Bỏ phần tiêu đề + mô tả (tab header) ở đầu cả 4 workspace (`DashboardView.tsx`, `NestingView.tsx`, `OrdersView.tsx`, `DigitizerView.tsx`) để tối ưu không gian hiển thị nội dung.
- Cố định cột Cây thư mục trong `NestingView.tsx` theo chiều cao khung màn hình (`lg:h-full`) với thanh cuộn dọc riêng (`flex-1 min-h-0 overflow-y-auto`), tách biệt hoàn toàn với thanh cuộn của cột Cấu hình & Hình ảnh khổ vải bên phải.
- Cập nhật `OrdersView.tsx`: thay khung JSON Rập bằng khung **Hình ảnh xếp rập (6000 × 1500)** hiển thị trực quan sơ đồ các mảnh rập của đơn hàng (kèm hiệu suất %, số mảnh và hover xem thông số từng mảnh).
- Thêm backend từ `D:\GitHub\AABMT-Hackathon-2026` vào `backend/`:
  - Rust Nesting Solver (`backend/rust/Cargo.toml`, `Cargo.lock`, `.cargo`, `crates/nesting-core`, `crates/nesting-cli`).
  - Python Validator (`backend/nesting/__init__.py`, `instance.py`, `validator.py`) và `backend/requirements.txt`.
- Kết nối Tauri & Backend: thêm command `run_nesting_backend` trong `frontend/src-tauri/src/lib.rs` để gọi binary `nesting-cli` (`--time-limit`, `--threads`, `--default-sheet 6000 1500`) và nối `NestingView.tsx` gọi qua `@tauri-apps/api/core` (tự động fallback về mock solver nếu chạy web hoặc chưa build binary).
- Cập nhật `NestingView.tsx`: thêm checkbox chọn từng file `.json` (và nút `Chọn hết` / `Bỏ chọn` trên tiêu đề cây thư mục) để chạy xếp vải đúng các file đã chọn hoặc file đang bấm xem.
- Sửa lỗi đọc JSON chuẩn AABMT (`data/origin/*.json`): hỗ trợ `vertices: [[x, y]]`, `radius` (hình tròn) và `L`/`W` theo mm trong `mockData.ts` & `ppnest.ts`, đồng bộ SVG `viewBox="0 0 6000 1500"` trên `NestingView.tsx` và `OrdersView.tsx`.
- Cập nhật `mockData.ts` & `NestingView.tsx`: lặp xếp nhiều bộ đầy tấm `6000 × 1500` để tối đa hóa tỉ lệ sử dụng vải (`%`), làm rõ nhãn `Thời gian chạy / file (giây)`, và khôi phục thanh tab chuyển kết quả từng file ngay phía trên hình ảnh khổ vải khi chạy nhiều file.
- Sửa kết nối backend thật: copy `nesting-cli.exe` vào `backend/rust/target/release/nesting-cli.exe` và thêm `buildOutputFromRustPlacements` trong `mockData.ts` để parse trực tiếp tọa độ `vertices` / `center` từ `nesting-cli` lên SVG thay vì trả kết quả mock.
- Sửa lỗi `EBUSY` của Vite watcher khi chạy `npm run tauri dev`: cấu hình `server.watch.ignored: ["**/src-tauri/**"]` trong `frontend/vite.config.ts`.
- Tạo bộ icon Tauri (`frontend/src-tauri/icons/icon.ico`, `icon.png`, ...) từ logo `frontend/public/ppj-logo.png` bằng `tauri icon --fit contain` để sửa lỗi thiếu `icon.ico` khi build Windows Resource.
- Bỏ toàn bộ chữ (`<text>`) hiển thị trên các mảnh rập trong SVG khổ vải của `NestingView.tsx` và `OrdersView.tsx`.
- Thêm endpoint `/api/nest` trong `frontend/vite.config.ts` và nối `NestingView.tsx` gọi `/api/nest` khi chạy trên trình duyệt web (`npm run dev`), giúp chạy mượt trên web mà vẫn dùng trực tiếp `nesting-cli.exe` của Rust backend.
- Cập nhật `mockData.ts`: đổi bảng màu 16 màu và gán màu theo từng bộ (`set_id` / `setIndex`) để mỗi bộ trên khổ vải `6000 × 1500` hiển thị một màu riêng biệt.
- Cập nhật `NestingView.tsx`: hiển thị thời gian chạy dự kiến (`số file × thời gian/file`) trước và trong lúc chạy (kèm bộ đếm giây trực tiếp), sau khi xong hiển thị thời gian chạy thực tế theo giây (`s`) cho từng file và tổng batch.
- Cập nhật `NestingView.tsx` & `OrdersView.tsx`: chuyển thông số mảnh rập khi rê chuột thành tooltip nổi bám theo vị trí con trỏ ngay trên tấm vải (bỏ thanh thông số phía dưới tấm vải).
- Sửa lỗi rung tooltip khi lia chuột ở rìa bên phải tấm vải: đặt tooltip ngoài vùng `overflow-auto` (trong wrapper `overflow-hidden`) và tự động lật tooltip sang trái con trỏ khi `x > 65%` chiều rộng khung.
- Cập nhật `NestingView.tsx`: cho phép vừa upload folder vừa upload thêm nhiều file `.json` lẻ cùng lúc vào chung Cây thư mục mà không làm mất dữ liệu đã tải trước đó.
- Cập nhật `DeskShell.tsx`: đổi thẻ trạng thái ở cuối thanh Sidebar từ `PPJ GROUP • Mock UI` sang `PPJ GROUP • Rust Solver` (`Kết nối trực tiếp bộ giải xếp vải nesting-cli`).
- Cập nhật `NestingView.tsx`, `vite.config.ts` và `src-tauri/src/lib.rs`:
  - Quy đổi thời gian hiển thị sang `giờ` khi số giây đạt từ `1000s` trở lên (`formatDuration`).
  - Mặc định nạp Cây thư mục từ `D:\GitHub\PPNest\db` (qua `/api/db-tree` ở chế độ web và `list_db_tree` ở Tauri), tự động đồng bộ mỗi 3 giây khi có bộ/file mới thêm vào `db`, giữ nguyên đồng thời khi upload thêm file hoặc folder mới.
- Cập nhật `NestingView.tsx`: thêm checkbox ngay trên từng nhánh thư mục để chọn/bỏ chọn tất cả file `.json` bên trong 1 hoặc nhiều folder tùy ý (hỗ trợ trạng thái `indeterminate` và hiển thị số file đã chọn trên từng folder).
- Cập nhật `README.md`, `.gitignore` và thêm `.github/workflows/update-contributors.yml`:
  - `README.md` bổ sung Toolkit, Folder Structure, hướng dẫn chạy từng bước và mục Thành viên đóng góp cập nhật tự động qua CI/CD.
  - `.gitignore` bổ sung `/AGENT.md`, `/agent.md`, `/TODO.md` cùng các thư mục build/cache (`node_modules`, `dist`, `target`).
- Cập nhật `App.tsx`, `NestingView.tsx` & `OrdersView.tsx`:
  - Thu gọn thanh kết quả nhiều file thành 1 hàng cố định (dropdown chọn nhanh, nút trước/sau `‹ ›` và thanh tab cuộn ngang) để không bị tràn khi chạy hàng chục/trăm file.
  - Tự động lưu/cập nhật kết quả sau mỗi lần chạy xếp vải xong vào danh sách **Đơn hàng** (và **Dashboard**), giữ nguyên ảnh sơ đồ thật (`cachedOutput`) để xem lại ngay trong chi tiết đơn hàng.
- Thêm `requirement.txt` ở thư mục gốc (`numpy==2.5.5`, `pytest==9.2.0`).
- Tự động đồng bộ dữ liệu ra ổ đĩa `D:\GitHub\PPNest\db`:
  - Khi upload folder hoặc file `.json` lẻ mới trong `NestingView.tsx`, tự động sao chép vào `D:\GitHub\PPNest\db\` (`/api/db-save-folder` & Tauri `save_db_folder`) để dùng lại ở các lần sau.
  - Mỗi lần chạy xếp vải xong, tự động lưu kết quả vào `D:\GitHub\PPNest\db\output\<tên_file>.json` (`/api/db-save-output` & Tauri `save_db_output`, đồng thời loại trừ `db/output` khỏi cây thư mục đầu vào).
- Tối ưu hiệu năng khi xử lý nhiều dữ liệu:
  - Cache metadata theo `mtimeMs` trong `/api/db-tree` (`vite.config.ts`) để tránh đọc/parse lại toàn bộ file `.json` không đổi, đồng thời giãn chu kỳ đồng bộ nền lên 10 giây (tạm dừng khi đang chạy hoặc ẩn tab).
  - Tách `FabricSheetCanvas` (`React.memo`) cô lập state hover SVG khỏi `NestingView.tsx`, precompute `validIdsByFolder`, thêm ô lọc nhanh tên file và phân trang 100 mục/nhánh trên Cây thư mục.
- Đồng bộ **Đơn hàng** & **Dashboard** với `D:\GitHub\PPNest\db\output`: thêm endpoint `/api/db-outputs` (`vite.config.ts`) và `list_db_outputs` (`lib.rs`), lưu kèm `visualPlacements` vào file kết quả và tự động nạp lại toàn bộ đơn hàng đã xếp từ `db/output` khi mở app hoặc chuyển sang tab Đơn hàng.
- Cập nhật `CONTRIBUTION.md` bổ sung bảng quy định phân chia thư mục (`frontend/`, `backend/`, `db/`, `.github/`, root) và thêm workflow `.github/workflows/check-folder-structure.yml` để CI/CD báo lỗi và chặn khi có file đặt sai thư mục.
