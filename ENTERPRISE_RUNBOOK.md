# Vận hành InspectAI

Đồ án nghiệm thu giao diện và tính năng trên môi trường local. Hướng dẫn vận hành nâng cao bên dưới là phần hỗ trợ; không cần triển khai cloud/domain để demo. Quy trình người dùng xem [WORKSPACE_GUIDE.md](WORKSPACE_GUIDE.md).

## Phạm vi đã triển khai

Một tổ chức, nhiều nhà máy; ba vai trò QC, QA và quản lý. Quản lý toàn tổ chức quản trị site/tài khoản. QA và QC có danh sách nhà máy được phép; mọi thao tác đọc/ghi/giao việc/duyệt đều kiểm tra tại FastAPI. QC chỉ đọc nhiệm vụ/hồ sơ của mình trong phạm vi được cấp. Đây là phạm vi theo nhà máy, chưa phải SaaS nhiều công ty tách biệt.

Trong **Tasks & management → Operations center** có Overview, Sites, SOP/Checklists, Recurring inspections, Sessions, Service health. Giao diện ẩn các thao tác ngoài quyền, server vẫn kiểm tra lại từng request.

## Chạy cục bộ

```bash
python backend/setup_local.py
docker compose up -d db
# Trong Python virtualenv đã cài requirements:
npm run db:migrate
npm run backend
# Terminal riêng:
npm run worker
# Terminal frontend:
npm run web
```

`docker compose up -d --build` chạy cả API/worker/PostgreSQL. Worker độc lập với HTTP; không cần mở màn hình để sinh nhiệm vụ/cảnh báo quá hạn. Phiên bản schema hiện tại là 2. Migration khóa bằng PostgreSQL advisory lock, lưu checksum và chạy trong transaction; không sửa file migration đã áp dụng.

### Tách tài khoản database

Sau khi migrate bằng owner:

```bash
python backend/ops/provision_runtime.py
```

Lệnh tạo role không có superuser/CREATEDB/CREATEROLE, chỉ cấp quyền cần cho ứng dụng. Thu hồi UPDATE/DELETE đối với audit và checklist_versions, thu hồi ghi workspace_schema. File credential nằm ở `backend/data/runtime.env` (ignored, mode 0600); không in password ra terminal. Lệnh không ghi đè role hoặc file credential cũ. `npm run backend` và worker tự dùng file này nếu caller chưa cung cấp DATABASE_URL riêng. `INSPECTAI_AUTO_MIGRATE=0` buộc áp dụng migration bằng owner trước khi khởi động runtime.

Không dùng role runtime cho backup/migration hoặc tạo database test. Sau một migration có bảng mới, deployment owner cần cấp quyền cho những bảng/sequence mới trước khi chạy API. Tài khoản DB owner vẫn có thể can thiệp dữ liệu; audit append-only không đồng nghĩa chứng nhận chống giả mạo ở cấp DBA.

## Nhà máy và nhân sự

- Quản lý thêm/sửa/lưu trữ nhà máy. Phải ngừng sử dụng thiết bị hoạt động và tạm dừng lịch trước khi lưu trữ site.
- Khi tạo tài khoản phải chọn ít nhất một site; không tự cấp quyền toàn bộ cho nhân viên mới. Chuyển quyền/khóa tài khoản sẽ thu hồi phiên.
- Tài khoản còn nhiệm vụ đang thực hiện phải xử lý/hủy nhiệm vụ trước khi khóa hoặc bỏ site liên quan.
- Quản lý tổ chức có quyền toàn bộ site; danh sách site của họ phục vụ hiển thị. Không dùng tài khoản quản lý chung cho nhân viên.

## SOP có phiên bản

Checklist quản lý ở server. Một checklist có thể dùng cho toàn tổ chức (quản lý tạo) hoặc một site (QA/quản lý có quyền tạo). Mỗi lần xuất bản thêm phiên bản bất biến, có người xuất bản và thời gian. Nhiệm vụ đã giao giữ snapshot và version cũ; không bị thay khi SOP cập nhật.

Nhiệm vụ mới cần phiên bản hiện hành. Server lấy tên và tiêu chí từ phiên bản đã xuất bản, không tin nội dung checklist do client thay. Checklist ngừng dùng vẫn có lịch sử và không nhận nhiệm vụ mới.

## Lịch định kỳ và thời hạn

Lịch quy định thời điểm đầu tiên, chu kỳ 1–8760 giờ, hạn hoàn thành sau khi giao 1–8760 giờ, thiết bị, nhân viên, nhóm AI, SOP và mẫu lắp ráp. Có tạm dừng/tiếp tục. Nhiệm vụ có ưu tiên low/normal/high/urgent và hạn cụ thể; ưu tiên không tự thay hạn.

Worker dùng row locks/SKIP LOCKED và khóa duy nhất `(schedule_id,slot)`. Khi dừng lâu, worker tạo kỳ gần nhất, ghi số kỳ đã bỏ lỡ, không tự tạo hàng nghìn nhiệm vụ quá khứ. Mỗi nhiệm vụ lấy checklist đang xuất bản lúc tạo rồi giữ snapshot. Cấu hình không hợp lệ (thiết bị nghỉ, người giao bị khóa, SOP ngừng dùng…) khiến lịch tạm dừng có lý do để người quản lý xử lý. Worker phát cảnh báo quá hạn cho nhân viên và người quản lý đúng phạm vi, có khóa chống thông báo trùng.

Thời gian lưu UTC, UI hiển thị giờ thiết bị. Chu kỳ giờ là chu kỳ cố định, không phải cron theo múi giờ hoặc lịch ngày làm việc. Không suy ra đã có email, SMS hay push khi app đóng; thông báo hiện là inbox trong ứng dụng.

## Phiên và API

Phiên 12 giờ; native SecureStore, web sessionStorage. Người dùng xem thiết bị/last seen và thu hồi phiên của mình. Sửa tài khoản/đổi mật khẩu thu hồi phiên liên quan. Lưu bộ đếm đăng nhập thất bại ở PostgreSQL: 5 lần sai theo email và địa chỉ kết nối, sau đó chặn 15 phút; chính sách dùng chung giữa các API worker.

Mỗi response có `X-Request-ID`. Lỗi có `detail` và `error.code/error.requestId`; lỗi validate trả vị trí trường, không lặp lại password hay nội dung ảnh. Log JSON gồm method, route template, status, latency, request ID, không ghi body/token. Request body bị chặn ở 20 MB theo header và khi đọc stream.

Danh sách hồ sơ hỗ trợ `after`, `limit` tối đa 500 và `summaries=true`; summary bỏ ảnh/chữ ký, UI tải bằng chứng khi mở chi tiết. Client tải trang metadata và giữ bằng chứng đã cache. Đồng bộ chia packet tối đa 40 hồ sơ và khoảng 6 MB; acknowledgement của các packet đã thành công được giữ khi packet sau mất mạng. ID không được server xác nhận sẽ ở lại hàng đợi. Tasks có API phân trang `/api/v1/enterprise/tasks` và nút tải nhiệm vụ cũ hơn; các trang đã mở được làm mới theo phạm vi khi poll. Snapshot ban đầu giới hạn 100 nhiệm vụ, 1000 thiết bị, 200 lịch và 150 thông báo. Tập triển khai lớn còn cần phân trang registry thiết bị, lịch và inbox phía UI thay vì tăng giới hạn snapshot.

## Giám sát

- `/api/v1/live`: tiến trình còn chạy.
- `/api/v1/ready`: kiểm tra kết nối PostgreSQL và schema.
- `/api/v1/enterprise/operations`: quản lý xem số liệu và heartbeat worker. Worker khỏe khi heartbeat trong 90 giây.
- `/api/v1/enterprise/metrics`: Prometheus text, chỉ quản lý được đọc qua phiên. Có counter request và histogram latency theo route template/method/status, không gắn user/task ID thành metric label. Muốn scrape dài hạn cần cấu hình cơ chế xác thực monitoring riêng; chưa có dashboard Prometheus/Grafana triển khai sẵn.

## Backup và diễn tập phục hồi

```bash
python backend/ops/backup.py backup --output backend/data/backups/inspection-YYYYMMDD.dump
python backend/ops/backup.py verify --archive backend/data/backups/inspection-YYYYMMDD.dump
```

Dùng PostgreSQL client cùng major server. Backup custom format (`pg_dump -Fc`) dùng exported snapshot, manifest và số dòng cùng một snapshot. File mode 0600, không ghi đè archive cũ. Verify tạo database riêng có tên ngẫu nhiên, restore bằng `pg_restore`, so số dòng với manifest, xóa database thử trong finally. Không restore đè database ứng dụng. Credential đi qua môi trường tiến trình, không nằm trong argv. Chỉ verify archive đáng tin cậy do quy trình này tạo.

Đã kiểm chứng phục hồi snapshot v1, v2 và database test có hồ sơ. Trong môi trường thật phải có lịch backup ngoài máy, retention, giám sát thành công, kiểm tra khả năng phục hồi định kỳ và chiến lược WAL/PITR theo RPO/RTO của đơn vị; chưa tuyên bố có HA/PITR hoặc backup ngoài máy.

## Cấu hình triển khai có HTTPS

`compose.production.yaml` tách migration owner và runtime role, không mở cổng API trực tiếp; web qua Caddy reverse proxy, static SPA fallback và security headers. Đặt domain trỏ đúng host và chuẩn bị PostgreSQL bên ngoài. Cấu hình theo `.env.production.example`, lưu thật trong `.env.production` (ignored). Frontend chỉ nhận `EXPO_PUBLIC_API_URL`, không nhận database URL/password.

```bash
docker compose --env-file .env.production -f compose.production.yaml config --quiet
docker compose --env-file .env.production -f compose.production.yaml up -d --build
```

File cấu hình đã validate cục bộ, chưa triển khai domain/TLS thật. Không gọi đây là hệ thống đã chứng nhận ISO hoặc đã kiểm chứng tải lớn. CI GitHub Actions được thêm cho typecheck/lint/unit/web/Android bundle/API; chưa có bằng chứng chạy trên GitHub trong phiên làm việc này.

## Bằng chứng kiểm tra

18 API integration tests trên PostgreSQL riêng (gồm scope, phiên bản, tranh chấp duyệt, worker, login lockout, restore có dữ liệu và role hạn chế); 25 Vitest tests; regression NumPy boolean; E2E hai tài khoản desktop/mobile-width, SOP/site/service screen, YOLO thật, offline retry, ký, duyệt và thông báo. Web và Android bundle build pass. Camera/QR/SecureStore trên Android/iOS thật vẫn chờ thiết bị. Không có thiết bị thật vẫn demo được bằng mẫu đăng ký và ảnh dataset; QR là tùy chọn.
