# Backend InspectAI

Backend chính là **FastAPI + PostgreSQL**. Web và app di động gọi cùng API; không kết nối trực tiếp database. Hướng dẫn chạy và thiết lập tài khoản trong [WORKSPACE_GUIDE.md](../WORKSPACE_GUIDE.md).

| Nhóm | API |
|---|---|
| Thiết lập và phiên | GET /api/v1/auth/status; POST /auth/setup, /auth/login, /auth/logout, /auth/password; GET /auth/me (cùng prefix /api/v1) |
| Không gian chung | GET /api/v1/workspace |
| Tài khoản | POST /api/v1/users; PATCH /api/v1/users/{id} |
| Thiết bị | POST /api/v1/assets; PUT /assets/{id}; DELETE /assets/{id}?revision=N |
| Giao việc và duyệt | POST /api/v1/tasks; POST /tasks/{id}/actions |
| Hồ sơ | GET /api/v1/inspections; GET /inspections/{id}; POST /inspections/sync |
| NCR/CAPA metadata | PATCH /api/v1/inspections/{id}/workflow |
| Thông báo | POST /api/v1/notifications/read |
| AI thật | GET /api/v1/trained/models; GET /trained/samples/{mode}; POST /trained/predict |
| Audit | GET /api/v1/audit-logs; audit được server ghi trong transaction, không nhận sự kiện giả từ client |

API yêu cầu Bearer session, trừ health và các endpoint thiết lập/đăng nhập. Inspector chỉ đọc hồ sơ và nhiệm vụ của mình; QA lead/manager đọc toàn bộ. Chỉ plant manager quản lý tài khoản. Thiết bị/nhiệm vụ/dữ liệu phiên/hồ sơ/audit được lưu PostgreSQL; revision và transaction kiểm tra cập nhật đồng thời. Mật khẩu dùng scrypt với salt ngẫu nhiên; database chỉ lưu hash của token phiên; token được thu hồi khi đổi mật khẩu, sửa tài khoản hoặc logout. Native lưu phiên bằng Expo SecureStore; web dùng sessionStorage.

`backend/server.mjs` và `database.mjs` còn được giữ để tham khảo demo cũ. Chúng không có hợp đồng workspace mới, không phải lựa chọn thay thế cho backend chính. File JSON cũ không tự nhập vào workspace thật; workspace mới bắt đầu với dữ liệu thiết bị/hồ sơ trống.
