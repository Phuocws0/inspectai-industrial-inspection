# Kế hoạch nâng cấp hệ thống doanh nghiệp

Phạm vi đã chốt với người dùng: **enterprise về giao diện và tính năng; hạ tầng chỉ cần chạy demo local**. Một tổ chức, nhiều nhà máy, một FastAPI/PostgreSQL dùng chung cho web/mobile. Tiêu chí nghiệm thu là trải nghiệm quản lý/nhân viên và các luồng nghiệp vụ trên máy local.

| ID | Phần nâng cấp | Tiêu chí nghiệm thu | Trạng thái |
|---|---|---|---|
| E01 | Phân quyền theo nhà máy | QA/QC không đọc, giao việc hoặc duyệt chéo phạm vi; quản lý cấp quyền và quản lý nhà máy | Hoàn thành cục bộ |
| E02 | Checklist có phiên bản | Quản lý template trên server, lưu lịch sử phiên bản và snapshot gắn nhiệm vụ | Hoàn thành cục bộ |
| E03 | Lịch kiểm tra định kỳ và SLA | Worker tạo nhiệm vụ đúng hạn, chống tạo trùng, tạm dừng lịch, ưu tiên, cảnh báo quá hạn | Hoàn thành cục bộ |
| E04 | Quản lý phiên và bảo vệ đăng nhập | Danh sách/thu hồi phiên của mình, giới hạn đăng nhập lưu DB, request ID và lỗi có cấu trúc | Hoàn thành cục bộ |
| E05 | Dữ liệu và hiệu năng | Migration có version; index, phân trang và API thống kê theo quyền | Hoàn thành cục bộ |
| E06 | Màn hình điều hành | Quản lý site, checklist, lịch, phiên và sức khỏe dịch vụ trên UI | Hoàn thành cục bộ |
| E07 | Vận hành và phục hồi | Readiness/liveness, log có cấu trúc, metrics, backup/restore kiểm tra trên DB riêng | Hoàn thành cục bộ |
| E08 | Triển khai và CI | Cấu hình triển khai, kiểm tra tự động, hướng dẫn runbook; không chứa secret trong repo/client | Hoàn thành cục bộ |
| E09 | Kiểm thử tích hợp | API phân quyền/đồng thời, worker, bản nâng cấp DB, UI hai tài khoản, mobile bundle | Hoàn thành cục bộ |
| E10 | Không gian quản lý công việc | KPI, thẻ/bảng/board, tìm nhiệm vụ/thiết bị/nhân viên, lọc ưu tiên/nhà máy, mở chi tiết để xử lý | Hoàn thành cục bộ |

Phần còn cần xác minh cho bản mobile: camera và thao tác native trên thiết bị thật. Demo không cần máy móc thật hoặc QR: dùng thiết bị đăng ký ảo, chọn nhiệm vụ và tải ảnh mẫu. Kết quả AI mới là hạng mục riêng, không chặn demo các luồng quản lý.

E07–E08 là phần hỗ trợ đã có; triển khai cloud/domain/TLS, HA, SSO và tích hợp bên ngoài không nằm trong phạm vi nghiệm thu hiện tại.

Kaggle: hai job huấn luyện đều hoàn thành phần train nhưng lỗi NumPy boolean khi ghi JSON so sánh. Script đã sửa và có regression test. Surface recovery đã COMPLETE (validation mAP50–95 41,85% so baseline 43,05%; test mAP50 69,94%), không thay checkpoint app. Anomalies recovery v2 đã COMPLETE: validation mAP50–95 16,11% → 25,86%; test mAP50 24,87% → 40,51%, recall 27,42% → 37,44%. Split validation/test đã đối chiếu tên và SHA-256, không trùng giữa split. Chưa promote vì còn cần rà lỗi từng lớp và kiểm tra tích hợp; chi tiết trong backend/training/AI_IMPROVEMENT.md.

Bằng chứng: API 18/18, Vitest 25/25, regression serialization 1/1; E2E desktop/mobile-width có site/SOP/sessions/service và luồng AI–QC–sync–duyệt pass. Web/Android bundle build pass. Backup/restore v1/v2 và role PostgreSQL hạn chế được kiểm tra. Compose development/production validate pass. Cấu hình CI được thêm, chưa chạy trên GitHub; profile production chưa triển khai domain/TLS thật. Chi tiết trong [ENTERPRISE_RUNBOOK.md](ENTERPRISE_RUNBOOK.md).

Kiểm tra E10: browser hai tài khoản đã chạy tìm kiếm không có kết quả, xóa bộ lọc, chuyển Table/Board, mở chi tiết và toàn bộ luồng inference–ký–retry sync–duyệt–thông báo. Typecheck/lint và Android bundle pass.
