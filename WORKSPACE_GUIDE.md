> Bản điều hành mới có site scope, SOP có phiên bản và worker. Xem [ENTERPRISE_RUNBOOK.md](ENTERPRISE_RUNBOOK.md) cho quy trình hiện tại.

# Hướng dẫn workspace web và điện thoại

## 1. Chuẩn bị và chạy

Yêu cầu Node 20+, Python 3.10+, Docker Compose. Chạy tại thư mục gốc:

```bash
npm install
python3 -m venv .venv
. .venv/bin/activate
pip install -r backend/fastapi_yolo/requirements.txt
python backend/setup_local.py
docker compose up -d db
npm run backend
```

`setup_local.py` tạo `.env` với mật khẩu database ngẫu nhiên nếu chưa có file; không ghi đè cấu hình cũ. `.env` đã bị Git bỏ qua. API cần `DATABASE_URL`; không có đường lui sang SQLite. PostgreSQL chạy ở cổng host 55432, không đụng PostgreSQL sẵn có ở 5432/5433.

Mở terminal khác:

```bash
npm run web
# hoặc cho Expo Go:
npm start
```

Nếu chạy API và PostgreSQL trong Docker: `docker compose up -d --build`. API chạy ở cổng 8000, PostgreSQL dùng named volume `postgres_data`, khóa khởi tạo/API dùng named volume `api_data`. Checkpoint đọc từ `backend/data/weights` bằng bind mount chỉ đọc.

## 2. Tạo quản lý đầu tiên

Khi chạy API cục bộ, đọc `backend/data/workspace.setup-key`. Nếu chạy API trong Docker:

```bash
docker compose exec api cat /app/data/workspace.setup-key
```

Tại màn hình đăng nhập, điền địa chỉ backend → **First-time setup / Check backend** → nhập tên, email, mật khẩu tối thiểu 10 ký tự và setup key. Chỉ cho phép khởi tạo một lần. Tài khoản đầu tiên là `plant_manager`. Không có tài khoản/mật khẩu mặc định trong repo.

Mỗi lần đăng nhập tạo phiên 12 giờ. Đổi mật khẩu, khóa/đổi quyền tài khoản và logout sẽ thu hồi phiên liên quan. Phiên native lưu bằng SecureStore; web lưu trong sessionStorage của tab. Sau logout dữ liệu offline vẫn nằm trong cache riêng của đúng tài khoản để không làm mất hồ sơ chưa gửi.

## 3. Tạo thiết bị và tài khoản

Vào **Tasks & management → Equipment → Add equipment**. Nhập mã duy nhất, tên, loại, nhà máy, vị trí/dây chuyền, serial/hãng; có thể tải ảnh. Tem QR chứa `inspectai://asset/<CODE>`.

Trưởng QA và quản lý được thêm/sửa/ngừng sử dụng thiết bị. Chỉ quản lý được xóa thiết bị chưa có nhiệm vụ/hồ sơ. Thiết bị có lịch sử được giữ lại, dùng trạng thái ngừng sử dụng; phải đóng/hủy nhiệm vụ đang mở trước khi ngừng sử dụng.

Vào **Users → Add account** để cấp tài khoản QC hoặc QA. Chỉ plant manager quản lý tài khoản. Không được khóa/giáng quyền quản lý cuối cùng. Trước khi khóa nhân viên phải hủy các nhiệm vụ đang thực hiện của họ.

## 4. Giao việc

Checklist hiện được xuất bản và quản lý ở **Operations center → SOP / Checklists**; tài khoản chỉ được giao trong nhà máy đã cấp. Trong **Tasks**, chọn **Assign inspection**, chọn thiết bị, nhân viên, nhóm AI, checklist và hạn theo giờ địa phương (`YYYY-MM-DDTHH:mm`). Có thể thêm hướng dẫn. Nhóm lắp ráp cần cấu hình linh kiện và số lượng chuẩn; mẫu này được lưu theo nhiệm vụ và nhân viên không được tự thay.

Nhân viên chỉ nhìn thấy nhiệm vụ/hồ sơ của mình. QA xem trong nhà máy được cấp, manager xem toàn tổ chức. Nhân viên thấy registry thiết bị trong phạm vi để tra mã/QR.

Desktop mặc định xem bảng; điện thoại mặc định xem thẻ. Có thể chuyển **Cards / Table / Board**, tìm theo nhiệm vụ, thiết bị hoặc nhân viên; lọc việc của tôi/chờ duyệt/quá hạn, ưu tiên và nhà máy. KPI lấy từ thống kê server; bộ lọc áp dụng các nhiệm vụ đã tải, bấm **Load older tasks** khi cần lịch sử cũ. Trong Table/Board bấm **Open task** để mở phần chi tiết và thao tác bên dưới.

## 5. Kiểm định trên điện thoại

Điện thoại dùng URL LAN của máy backend, ví dụ `http://192.168.1.20:8000`. Mở cổng API trên máy và dùng cùng mạng. URL `127.0.0.1` trên điện thoại không trỏ tới máy tính. Cấu hình `INSPECTAI_CORS_ORIGINS` theo địa chỉ frontend web nếu dùng origin khác.

Đăng nhập nhân viên → mở nhiệm vụ → **Perform inspection**. Với kiểm tra bề mặt, chọn **Loại bề mặt** (thép cán dùng model mặc định; nhôm/kim loại mở rộng dùng S2 thử nghiệm). Asset, mode và mẫu lắp ráp lấy từ nhiệm vụ. Chụp/chọn ảnh, chạy YOLO, xác nhận/bác bỏ từng phát hiện, hoàn thành checklist bắt buộc, xác nhận đã xem ảnh và ký. Sau đó lưu và đồng bộ. Bằng chứng đã ký không được chỉnh sửa; nếu cần sửa hãy tạo lần kiểm tra mới.

Trong **Equipment → Scan QR / enter asset code**, native có camera scanner; web hỗ trợ nhập mã/nội dung QR. Có thể mở chi tiết thiết bị và lịch sử tương ứng. Camera/QR native cần quyền hệ điều hành và còn cần xác minh trên thiết bị thật.

Nếu đã có kết quả AI, có thể hoàn tất ký/lưu khi mất mạng. AI không chạy offline trên điện thoại: cần backend để inference. Hồ sơ được giữ trong hàng đợi riêng theo backend/tài khoản; tự thử gửi khi có mạng/mở app và mỗi 15 giây khi app hoạt động. Server đồng bộ theo ID, không tạo bản ghi trùng; nhiệm vụ chỉ chuyển sang chờ duyệt sau khi server nhận đủ hồ sơ. Nhiệm vụ bị hủy hoặc đổi revision sẽ được server báo lỗi thay vì tự ghi đè.

## 6. Duyệt và thông báo

Quản lý mở nhiệm vụ chờ duyệt, xem hồ sơ, ảnh và phát hiện đã QC xác nhận. Chọn duyệt hoặc nhập lý do yêu cầu kiểm tra lại. Không tự duyệt hồ sơ do chính mình thực hiện. Nhân viên nhận thông báo trong app, làm lần kiểm tra mới khi được yêu cầu.

Duyệt hồ sơ là xác nhận quy trình xem xét, không tự đổi kết quả FAIL thành PASS. NCR/CAPA cập nhật qua API workflow riêng có quyền quản lý và revision. NCR đi theo open → in_progress → resolved → verified; có thể mở lại khi cần.

Thông báo gồm giao việc, hồ sơ chờ duyệt, kết quả duyệt/kiểm tra lại và quá hạn. Poll mỗi 15 giây khi app hoạt động, có đánh dấu đã đọc. Chưa có push notification khi app bị đóng.

## 7. Dữ liệu, kiểm tra và giới hạn

Nguồn dữ liệu chính: PostgreSQL, các bảng users, sessions, assets, tasks, inspections, notifications, audit và workspace_schema. Cập nhật dùng transaction serializable và revision; xung đột trả 409 để người dùng làm mới. Không nhập tự động dữ liệu seed hoặc JSON demo cũ vào workspace thật.

Các checkpoint và kết quả huấn luyện nằm dưới `backend/data/weights` (không commit Git). Dùng `backend/training/download_kaggle_artifacts.py` sau khi xác thực Kaggle để tải artifact của tài khoản. S2 và Structure Specialist đã được tích hợp thử nghiệm theo lựa chọn demo; giữ baseline cho thép, electrical và components. Xem `backend/training/SURFACE_REGRESSION.md` và `backend/training/install_demo_models.py`.

```bash
npm run typecheck
npm run lint
npm test
npm run export:web
pip install -r backend/fastapi_yolo/requirements-dev.txt
python -m playwright install chromium
npm run test:api
npm run test:e2e
```

E2E tạo PostgreSQL database test riêng, không reset database ứng dụng, và xóa database test sau chạy. Tài khoản DB chạy test cần quyền tạo database; tài khoản chạy ứng dụng chỉ cần quyền trên database ứng dụng. Có thể dùng `PLAYWRIGHT_PYTHON` và `PLAYWRIGHT_CHROMIUM_EXECUTABLE` nếu Playwright/browser ở môi trường khác. Kết quả nằm ở `test-results/workspace`.

Kiểm tra web ở chiều rộng điện thoại và Android bundle không thay thế kiểm tra Android/iOS thật. Chất lượng cấu trúc/đầu nối hiện còn thấp, app có cảnh báo; xem metric và phạm vi dữ liệu trong README.

## 8. Kịch bản demo local không có thiết bị thật

1. Mở hai phiên trình duyệt riêng (cửa sổ thường và ẩn danh), đăng nhập quản lý và nhân viên; thu cửa sổ nhân viên về chiều rộng điện thoại nếu cần.
2. Quản lý đăng ký một thiết bị mẫu, xuất bản checklist, tạo nhân viên và giao nhiệm vụ; trình bày bảng, board và bộ lọc.
3. Nhân viên mở nhiệm vụ, tải ảnh mẫu đúng nhóm kiểm tra, chạy YOLO, xác nhận kết quả, hoàn thành checklist và ký.
4. Lưu rồi đồng bộ; quản lý mở hồ sơ để xem bằng chứng và duyệt hoặc yêu cầu kiểm tra lại có lý do.
5. Nhân viên xem thông báo. Quản lý trình bày lịch kiểm tra định kỳ, lịch sử SOP và báo cáo hồ sơ.

QR là tùy chọn. Dùng ảnh test và tên thiết bị demo, không trình bày chúng như dữ liệu từ máy thật. Máy tính chạy API/PostgreSQL và web là đủ cho demo này; điện thoại thật cùng Wi-Fi có thể kết nối API LAN.

## 9. Quy trình kiểm định và bảo trì nâng cấp

Bản nâng cấp dùng schema 4, 1–4 ảnh bằng chứng trong một hồ sơ. Tại máy phát triển cổng 8000 đang được dự án khác sử dụng; chạy API InspectAI ở 8001 sau khi kiểm tra cổng:

```bash
backend/data/yolo-venv/bin/python -m pip install -r backend/fastapi_yolo/requirements.txt
backend/data/yolo-venv/bin/python -m backend.fastapi_yolo.migrate
API_PORT=8001 backend/data/yolo-venv/bin/python backend/run_api.py
# terminal riêng:
backend/data/yolo-venv/bin/python -m backend.fastapi_yolo.worker
# terminal riêng:
EXPO_PUBLIC_API_URL=http://127.0.0.1:8001 npm run web
```

Nếu dùng role runtime hạn chế đã tạo trước schema 4, cấp SELECT/INSERT/UPDATE/DELETE cho role đó trên bốn bảng mới (`work_orders`, `feedback_reviews`, `notification_devices`, `push_deliveries`) bằng tài khoản owner. Máy hiện tại đã được sao lưu, migrate và kiểm tra quyền runtime. Khi chạy trên điện thoại, dùng IP LAN của máy chạy FastAPI và cùng mạng.

### Kiểm định viên (QC)

1. Mở **Nhiệm vụ & quản lý** và chọn nhiệm vụ. Tải ảnh hoặc chụp từ camera. Mỗi hồ sơ hỗ trợ tối đa bốn góc; đặt tên góc rõ ràng. Hệ thống báo khả năng ảnh mờ, tối, chói hoặc phân giải thấp; thay ảnh hoặc ghi lý do tiếp tục.
2. Chạy YOLO cho từng ảnh. Xác nhận/bác bỏ kết quả. **Hiệu chỉnh** một phát hiện hoặc **+ Khoanh lỗi AI bỏ sót**; chọn nhãn/mức độ, kéo khung trên ảnh và nhập lý do. Có nút fit/zoom.
3. Review đủ các góc, hoàn thành checklist, xác nhận và ký. Hồ sơ được đồng bộ theo API hiện có, có thể gửi lại sau mất mạng. Tổng phát hiện tính theo ảnh; nhiều góc có thể thấy cùng sự cố vật lý.
4. Hồ sơ chi tiết có bộ chọn góc và lựa chọn xem vùng AI gốc hoặc kết quả QC. Kết quả gốc được giữ trong dữ liệu ảnh/phát hiện. PDF có thể tải từ hồ sơ đã đồng bộ.

### QA / Manager

1. Phê duyệt hồ sơ sau khi kiểm tra bằng chứng. Với hồ sơ FAIL đã duyệt, mở **Bảo trì & AI → Bảo trì**, chọn hồ sơ, người thực hiện, hạn và hướng dẫn để tạo work order.
2. Người được giao mở lệnh, bắt đầu sửa chữa, tải ảnh sau sửa và ghi nội dung hoàn thành. QA tạo nhiệm vụ tái kiểm định; nhiệm vụ mới dùng cùng asset/mode/checklist, có liên kết về work order.
3. Xem ảnh trước/sau, phê duyệt kết quả tái kiểm định. Sau PASS được duyệt, QA nhập xác nhận và đóng NCR. Nếu tái kiểm định FAIL đã được duyệt, yêu cầu sửa lại. Hồ sơ ban đầu giữ kết quả FAIL.
4. Tab **AI & QC** có bộ lọc site/mode/model/thời gian, số prediction xác nhận/bác bỏ/hiệu chỉnh và số lỗi QC bổ sung, trend và link hồ sơ. Các tỷ lệ vận hành tách khỏi mAP test. Tab **Lịch sử thiết bị** có timeline, ưu tiên rủi ro và lý do tính điểm.
5. Tab **Dữ liệu phản hồi** cho QA xem và duyệt bằng chứng đủ điều kiện train, sau đó xuất ZIP chứa ảnh, YOLO, COCO, class mapping và manifest. Chỉ duyệt ảnh có quyền sử dụng, đầy đủ annotation; ảnh chọn từ held-out samples và asset demo bị loại. Gói export loại những ảnh trùng có annotation xung đột, quy tắc không có bbox thật và ảnh không có box xác nhận. Không sử dụng tập giữ riêng để train.

### Demo Center và thông báo

- Vào **Bảo trì & AI → Demo Center**, chọn site và kiểm định viên có quyền ở site đó để tạo bốn thiết bị/nhiệm vụ demo. Thiết lập mặc định idempotent. Nút **Bắt đầu lượt demo mới** tạo bộ ID mới, giữ lại audit và hồ sơ demo cũ. Demo vẫn có nhãn rõ khi xuất PDF và không mặc định đi vào AI analytics/training feedback.
- Dùng ảnh mẫu thật của NEU-DET, GC10/3CAD, MVTec Screws và MVTec LOCO trong catalog. Các giới hạn metric và miền dữ liệu trình bày trong README. Minh họa sửa chữa bằng hai ảnh phải diễn giải đúng nguồn và không tuyên bố sửa chữa vật lý đã thực hiện.
- Thông báo in-app vẫn hoạt động khi có kết nối. Bổ sung thông báo sửa chữa, kết quả workflow, critical visual finding, quá hạn và deep link. Native có nút bật thông báo khi được hệ điều hành cấp quyền; push từ xa cần EAS project ID, device token và thông tin dịch vụ của bản build. Worker mặc định chưa bật gửi push ngoài máy; cấu hình `INSPECTAI_ENABLE_PUSH=1` khi có môi trường/device và người dùng đã đăng ký token. Có thể cấu hình `INSPECTAI_EXPO_PUSH_ACCESS_TOKEN` nếu dự án yêu cầu. Chưa nghiệm thu trên thiết bị thật.

### Kết quả xác minh

- TypeScript, lint phạm vi source, Vitest 25/25, API PostgreSQL 21/21, trained vision 8/8.
- Browser E2E với hai tài khoản và mobile viewport chạy ảnh thật, khoanh vùng thủ công, nhiều góc, chất lượng ảnh, mất mạng/retry, duyệt, tải PDF, giao sửa chữa và tạo nhiệm vụ tái kiểm định, dashboard. Các API test riêng còn kiểm tra đóng NCR đúng điều kiện sau tái kiểm định PASS được duyệt, export feedback và phân quyền đọc.
- Xuất bundle Web, Android và iOS; camera, touch, PDF sharing và push khi app đóng vẫn cần thiết bị thật. Phần API/worker local đã xác minh schema 4. Không huấn luyện thêm hay gọi Kaggle trong đợt này.

Tại lần bàn giao này, Web đã được phục vụ thử tại `http://127.0.0.1:8081`, API tại `http://127.0.0.1:8001` và worker đang chạy. Nếu trường địa chỉ backend trong form đăng nhập vẫn hiện 8000, điền 8001. Workspace local hiện chưa khởi tạo tài khoản quản lý; dùng quy trình First-time setup ở mục 2. Các tài khoản và hồ sơ dùng trong E2E nằm trên database test tách biệt, không được nhập vào database ứng dụng.
