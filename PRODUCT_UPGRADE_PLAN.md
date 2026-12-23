# Kế hoạch hoàn thiện InspectAI cho đồ án cuối kỳ

**Đề tài:** Cross-Platform AI-Powered Industrial Inspection System

**Ngày chốt:** 22/12/2026  
**Mục tiêu:** hoàn thiện trải nghiệm ứng dụng Android/iOS/Web và quy trình kiểm định công nghiệp từ giao việc, AI phân tích, QC hiệu chỉnh, QA phê duyệt, sửa chữa đến tái kiểm định. Hệ thống tạo được dữ liệu phản hồi có chất lượng để cải thiện AI về sau.

**Phạm vi:** một backend FastAPI, PostgreSQL dùng chung, demo local, không yêu cầu thiết bị công nghiệp hoặc QR thật. Duy trì bốn nhóm kiểm định (bề mặt, cấu trúc, lắp ráp, đầu nối điện) và cấu hình model đã chốt. Đợt này ưu tiên phần mềm và kiểm thử, không lên lịch huấn luyện Kaggle mới.

## 1. Hiện trạng và kết quả mong đợi

| Hạng mục đã thống nhất | Hiện trạng trong mã nguồn | Kết quả cần đạt | Ưu tiên |
|---|---|---|---|
| Human-in-the-loop | Màn trained inspection xác nhận/bác bỏ; màn chi tiết có công cụ khoanh vùng thủ công | Có thể thêm lỗi bị bỏ sót, hiệu chỉnh loại lỗi/vùng, lý do và chữ ký ngay trong luồng YOLO | P0 |
| AI Feedback | Có exporter YOLO/COCO; thiếu liên kết đầy đủ từ phản hồi trained AI đã duyệt đến dataset | Phản hồi truy vết được theo ảnh, model, người duyệt; xuất dataset có annotation đã kiểm chứng | P0 |
| Image Quality Check | Chuẩn hóa kích thước ảnh và kiểm tra decode ở FastAPI | Cảnh báo mờ, tối, quá sáng/chói, độ phân giải thấp trước inference; hướng dẫn chụp lại | P0 |
| Multi-angle Inspection | Hồ sơ có một imageUri | Một nhiệm vụ có nhiều ảnh, kết quả/QC từng ảnh và một kết luận chung | P0 |
| Maintenance Management | NCR/CAPA và quản lý nhiệm vụ đã có; thiếu work order có người phụ trách và liên kết tái kiểm định | Giao sửa chữa, ghi bằng chứng, duyệt tái kiểm định và đóng sự cố | P0 |
| Before/After Inspection | Có thành phần so sánh ảnh và heatmap; chưa có quy trình ghép hồ sơ tái kiểm định | So sánh đúng thiết bị, đúng góc, đúng lỗi trước và sau sửa chữa | P0 |
| AI Performance Dashboard | Có tỷ lệ AI/QC đồng thuận trên dữ liệu inspection | Thống kê phía server theo model/mode/nhà máy/thời gian, có mẫu số rõ ràng | P1 |
| Asset Timeline | Trang chi tiết có lịch sử kiểm định | Dòng thời gian kết hợp kiểm định, phê duyệt, bảo trì, tái kiểm định | P1 |
| Risk Scoring | Có healthScore và cảnh báo trong client | Điểm rủi ro được tính nhất quán tại backend, từ lỗi và nhu cầu xử lý đã xác nhận | P1 |
| Push Notification | Thông báo trong app cập nhật mỗi 15 giây và cảnh báo quá hạn | Điều hướng đến đúng hồ sơ, thông báo native và cơ chế nhận push nếu có cấu hình thiết bị | P2 |
| PDF Report | Có HTML/JSON và print preview | PDF tải/chia sẻ được từ hồ sơ đã ký, đủ ảnh và biên bản QC/QA | P1 |
| Demo Center | Có ảnh held-out và dữ liệu mẫu cục bộ; thiếu kịch bản demo tích hợp | Kho tình huống có nguồn ảnh, vai trò, bước thao tác và reset riêng dữ liệu demo | P0 |

P0 là luồng nghiệp vụ trung tâm cần hoàn thành trước. P1 là chức năng bổ sung giá trị quản lý, báo cáo. P2 là tính năng phụ thuộc thiết bị hoặc cấu hình dịch vụ. Tất cả 12 hạng mục thuộc kế hoạch đã chốt.

### Cấu hình AI tại thời điểm lập kế hoạch

| Chế độ | mAP50 đã đo | Tập đánh giá / cách sử dụng |
|---|---:|---|
| Surface steel | 72,98% | NEU-DET, 360 ảnh test; mặc định |
| Surface expanded S2 | 56,59% | 949 ảnh test kết hợp; thử nghiệm |
| Structure specialist | 32,86% | Tập test hai lớp structural damage và contamination; thử nghiệm |
| Assembly components | 98,39% | 60 ảnh MVTec Screws; nhận diện 13 loại linh kiện, dùng cùng quy tắc lắp ráp |
| Electrical | 24,87% | Điểm của model bất thường chung trên 398 ảnh LOCO/MPDD, chưa phải mAP riêng điện |

Các mAP50 có phạm vi đánh giá khác nhau. Chất lượng theo từng lớp, bỏ sót và báo nhầm vẫn cần trình bày trung thực. Kết luận kiểm định của người dùng phải bao gồm việc kiểm tra ảnh, kể cả khi YOLO không phát hiện box.

## 2. Kiến trúc và dữ liệu dự kiến

Tái sử dụng Expo Router, React Native, TypeScript, Zod, FastAPI, PostgreSQL, Session/Workspace/Inspection Context, worker, phân quyền theo nhà máy và sync queue hiện có.

- Luồng kiểm định chính tiếp tục mở từ `app/trained-inspection.tsx` (chọn từ nhiệm vụ hoặc kiểm định tự do). Bổ sung bộ chọn ảnh/góc chụp, đánh giá chất lượng, overlay chỉnh sửa và review theo ảnh.
- `src/types/inspection.ts` và `src/schemas/inspectionSchemas.ts` mở rộng hợp đồng dữ liệu có version; client cũ và hồ sơ một ảnh vẫn đọc được.
- `backend/fastapi_yolo/workspace.py` chịu trách nhiệm quyền truy cập, xác thực bằng chứng ký, lưu hồ sơ và chuyển trạng thái NCR. Bổ sung module nghiệp vụ theo chức năng, dùng transaction/revision/audit cùng hệ thống hiện tại.
- `backend/fastapi_yolo/trained_vision.py` dùng chung decoder OpenCV cho preflight và predict. Ghi nhận mode, profile, version model và ngưỡng inference chính xác trên từng ảnh.
- `app/workspace.tsx`, `app/enterprise.tsx`, `app/asset/[id].tsx` và `app/inspection/[id].tsx` hiển thị luồng bảo trì, timeline, phản hồi, báo cáo và thống kê theo quyền. Giữ bộ giao diện, theme và VI/EN hiện có.
- Tận dụng `src/services/activeLearningExporter.ts`, `src/services/reportExporter.ts`, `src/services/syncTransport.ts` và các component review/annotation. API exporter cũ cần được đối chiếu với hợp đồng mới trước khi dùng để tạo dữ liệu train.

### Hợp đồng dữ liệu cần thiết

| Dữ liệu | Nội dung dự kiến | Quy tắc |
|---|---|---|
| InspectionRecord v2 | Danh sách evidence (ID, góc chụp, ảnh, kích thước/hash, chất lượng, model snapshot, ngưỡng, kết quả AI/QC) | Duy trì imageUri đại diện và defects cho tương thích; phiên bản mới lưu đủ bằng chứng trước khi gửi duyệt |
| Phát hiện và hiệu chỉnh | evidenceId, detectionId ổn định, box/nhãn AI gốc, box/nhãn đã sửa, source, quyết định QC, note, độ nghiêm trọng | Tách kết quả gốc với annotation cuối; lỗi thủ công không có confidence AI; quy tắc thiếu linh kiện không có box thật phải được biểu diễn rõ, không đem box giả đi train |
| Phản hồi đã duyệt | inspectionId, evidenceId, loại phản hồi, annotation cuối, trạng thái duyệt, người duyệt, thời điểm, nguồn ảnh | Duy nhất theo hồ sơ/ảnh/phát hiện và revision; xuất train khi được QA xác nhận và không thuộc nguồn holdout/demo giữ riêng |
| Work order | ID, asset/site, inspection và NCR nguồn, lỗi cần khắc phục, người thực hiện, hạn, revision, trạng thái, bằng chứng, nhiệm vụ tái kiểm định liên kết | Một hồ sơ có thể có nhiều lỗi cần xử lý; chống tạo lệnh trùng, giữ nguyên hồ sơ kiểm định đã ký |
| Sự kiện timeline/rủi ro | ID bản ghi nghiệp vụ, actor, thời gian, sự kiện, điểm và các thành phần rủi ro | Truy vấn theo site scope, hiển thị lý do tính điểm; chưa có bằng chứng thì hiển thị chưa đủ dữ liệu |
| Notification device/delivery | User/device, loại token, quyền, trạng thái gửi/đọc, event ID, deep link | Token theo tài khoản, thu hồi khi logout, chống gửi trùng qua worker |
| Demo scenario | Nguồn ảnh, nhãn kỳ vọng, mode/profile, checklist, vai trò, bước thực hiện, cờ dữ liệu demo | Gắn nhãn demo khi xuất báo cáo/thống kê; không tự nhập vào workspace nghiệp vụ đang sử dụng |

Phương án ưu tiên cho ảnh ở bản local là mở rộng JSON của inspection và lưu/đọc bằng chứng theo cơ chế đã có. Giới hạn ban đầu đề xuất tối đa 4 ảnh/hồ sơ, nén bằng service hiện hành, kiểm soát tổng payload theo giới hạn API/sync hiện có (sync client tối đa 18 MB/bản ghi hiện tại, ảnh đại diện tối đa 10 MB server). Nếu không thể đáp ứng giới hạn với chất lượng ảnh phù hợp, sử dụng upload evidence có ID/hash theo từng ảnh trước khi finalize hồ sơ trong transaction. Kiểm thử ngắt kết nối, tải lại, hủy bản nháp và dọn bằng chứng chưa sử dụng. Các danh sách chỉ lấy summary; khi mở chi tiết mới lấy nội dung ảnh cần thiết.

Migration PostgreSQL nối tiếp `001_workspace.sql`, `002_enterprise.sql` cho các bảng nghiệp vụ mới khi cần (work order, review/export, notification device/delivery). Xác minh backup/restore và đọc bản ghi cũ trên database test. Không bắt buộc sửa payload hash của hồ sơ lịch sử. Mọi thay đổi bằng chứng trước khi ký phải hủy chữ ký cũ; sau khi ký dùng hồ sơ hiệu chỉnh/tái kiểm định hoặc sự kiện workflow có audit.

### API dự kiến

Đường dẫn cụ thể được xác nhận khi triển khai để tránh trùng router hiện tại. Tất cả endpoint workspace mới dùng xác thực và site scope; thao tác cập nhật có revision/idempotency phù hợp.

| API dự kiến dưới /api/v1 | Mục đích |
|---|---|
| POST /trained/quality | Kiểm tra chất lượng một ảnh và trả gợi ý; có thể kiểm tra lại trong predict |
| POST /inspections/sync, GET /inspections/{id} | Gửi hồ sơ nhiều ảnh, kết quả hiệu chỉnh và tải bằng chứng đầy đủ; duy trì API cũ |
| GET /feedback, POST /feedback/{id}/review, POST /feedback/export | Danh sách phản hồi, duyệt tập annotation và tải dataset có manifest |
| GET/POST /work-orders, POST /work-orders/{id}/actions | Tạo, giao, cập nhật, gửi xác minh và đóng/mở lại công việc sửa chữa |
| GET /assets/{id}/timeline, GET /assets/{id}/risk | Lịch sử liên kết và lý do xếp hạng |
| GET /analytics/ai | Thống kê thật theo bộ lọc và version |
| GET /inspections/{id}/report.pdf | PDF từ hồ sơ đã lưu, có kiểm tra quyền đọc |
| POST /notifications/devices, DELETE /notifications/devices/{id} | Đăng ký/thu hồi token thiết bị nếu triển khai push |
| GET /demo/scenarios, POST /demo/setup | Danh mục ảnh mẫu và thiết lập dữ liệu demo riêng theo quyền quản lý |

## 3. Kế hoạch triển khai theo đầu việc

Trạng thái được cập nhật sau đợt triển khai đầu tiên. DONE là phần đã phát triển và có bằng chứng kiểm thử qua các môi trường khả dụng. BLOCKED là phần chưa thể nghiệm thu native do thiếu thiết bị hoặc cấu hình push. Code hỗ trợ các chức năng này đã được tích hợp.

### Giai đoạn A — Nền tảng và hoàn thiện QC (P0)

Mục tiêu là một ảnh đi hết luồng YOLO, QC sửa sai, ký, sync và QA duyệt. Các đầu việc A01–A09.

| ID | Công việc | Tiêu chí nghiệm thu | Trạng thái |
|---|---|---|---|
| A01 | Lập danh sách màn hình, luồng vai trò và mốc test baseline | Chạy typecheck, unit, API và browser E2E trên code hiện tại; ghi baseline | DONE |
| A02 | Chuẩn hóa contract dữ liệu và phiên bản schema | TS/Zod/Python đồng nhất; đọc hồ sơ cũ một ảnh; test thiếu field tùy chọn và enum không hợp lệ | DONE |
| A03 | Xây dựng annotation editor dùng chung | Vẽ/kéo chỉnh box bằng chuột và cảm ứng; zoom/pan hợp lệ, giới hạn bbox trong ảnh, mapping đúng khi letterbox | DONE |
| A04 | Tích hợp review vào trained inspection | Xác nhận/bác bỏ, bổ sung, sửa nhãn/vùng, note và severity; lọc nhãn theo mode; AI gốc còn nguyên | DONE |
| A05 | Kết luận và ký sau hiệu chỉnh | YOLO trả 0 box nhưng QC thêm lỗi thì FAIL; bác bỏ toàn bộ và QC xác nhận không có lỗi thì PASS; đổi ảnh/ngưỡng/model/bằng chứng làm mất chữ ký | DONE |
| A06 | Backend validation, sync và đọc lại | Validate nguồn, box, nhãn, trạng thái; server tính kết luận; mất mạng/retry không tạo bản ghi trùng, chữ ký đã lưu không bị thay | DONE |
| A07 | Lưu/hiện phản hồi QC ở trang hồ sơ | Quản lý xem được box gốc, box cuối, ảnh, lý do, source và người ký; quyền đọc phù hợp site | DONE |
| A08 | Review dataset và xuất dữ liệu | QA duyệt annotation trước export; ZIP YOLO/COCO + class mapping và manifest; không gán bbox giả, không coi vùng thiếu nhãn là ảnh clean, không xuất holdout/demo vào train | DONE |
| A09 | Nghiệm thu mốc A | E2E hai tài khoản tạo một hồ sơ có lỗi AI xác nhận, bác bỏ và lỗi thủ công; tải lại, đồng bộ và kiểm tra dataset | DONE |

### Giai đoạn B — Chất lượng ảnh và kiểm định nhiều góc (P0)

Phụ thuộc A02–A06. Các đầu việc B01–B06.

| ID | Công việc | Tiêu chí nghiệm thu | Trạng thái |
|---|---|---|---|
| B01 | Backend phân tích chất lượng ảnh OpenCV | Dựa trên sắc nét (Laplacian), phân bố độ sáng, vùng bão hòa và kích thước; trả chỉ số/gợi ý theo ảnh; thử trên ảnh rõ/mờ/tối/chói mẫu | DONE |
| B02 | UI preflight và chụp lại | Sau capture/upload kiểm tra chất lượng, hiện cảnh báo cụ thể; cho thay ảnh hoặc tiếp tục có lý do đối với cảnh báo; ảnh không decode được chặn | DONE |
| B03 | Multi-angle capture và quản lý bản nháp | 1–4 ảnh với tên góc, xem thumbnail, thay/xóa/đổi thứ tự; tình trạng từng ảnh hiển thị rõ; không mất các ảnh còn lại khi sửa một góc | DONE |
| B04 | Inference và QC theo ảnh | Giữ mode/profile của nhiệm vụ; có trạng thái tiến độ, retry riêng từng ảnh; lưu version và ngưỡng từng kết quả; không khóa toàn bộ phiên vì một ảnh lỗi | DONE |
| B05 | Lưu hồ sơ nhiều ảnh và hiển thị chi tiết | Mỗi ảnh có annotation, kết luận tổng hợp sau khi review đủ; phân biệt số phát hiện theo ảnh và sự cố vật lý khi trùng góc; sync và tải lại đúng ID ảnh trên thiết bị khác | DONE |
| B06 | Kiểm thử chất lượng, bộ nhớ và offline | Kiểm tra 1 ảnh cũ/4 ảnh mới, payload lớn, mạng ngắt khi đang gửi, permission camera bị từ chối, đổi màn hình/ảnh khi inference đang chạy; không ghi nhầm kết quả sang ảnh khác | BLOCKED |

Ngưỡng chất lượng là heuristics cần hiệu chỉnh trên dữ liệu đại diện. Chỉ số ảnh không thay thế việc QC kiểm tra thực tế. Giới hạn góc chụp và ngưỡng có thể điều chỉnh qua thử nghiệm.

### Giai đoạn C — Bảo trì và tái kiểm định (P0)

Phụ thuộc hồ sơ có dữ liệu QC chính xác ở A và B. Các đầu việc C01–C07.

| ID | Công việc | Tiêu chí nghiệm thu | Trạng thái |
|---|---|---|---|
| C01 | Định nghĩa schema/migration work order | Liên kết asset, hồ sơ FAIL, NCR và lỗi nguồn; lưu audit, revision, người chịu trách nhiệm, deadline | DONE |
| C02 | API lifecycle và quyền hạn | Tạo/giao bởi QA/manager thuộc site; người được giao cập nhật; kiểm tra quyền theo từng hành động, revision cũ trả 409; retry không tạo lệnh trùng | DONE |
| C03 | Web điều phối bảo trì | Danh sách/board theo trạng thái, ưu tiên, quá hạn, site, thiết bị; mở hồ sơ gốc để giao sửa chữa và theo dõi | DONE |
| C04 | Mobile thực hiện sửa chữa | Người thực hiện xem lỗi/vị trí, ghi chú công việc, thời gian và ảnh sau sửa; gửi chờ tái kiểm định | DONE |
| C05 | Tạo nhiệm vụ tái kiểm định | Từ work order tạo nhiệm vụ mới với cùng asset, mode, checklist/phạm vi phù hợp; liên kết về work order và hồ sơ nguồn | DONE |
| C06 | Before/After review | So sánh song song và overlay trên ảnh trước/sau cùng góc được chọn; zoom, hiển thị QC từng lần, phiên bản, lỗi còn lại và hành động | DONE |
| C07 | Kiểm định lại và đóng/mở sự cố | Tái kiểm định PASS + QA phê duyệt và xác nhận xử lý đủ lỗi liên quan mới được verify/đóng; nếu FAIL quay về xử lý; giữ lịch sử xuyên suốt | DONE |

Quy trình dự kiến: Hồ sơ FAIL đã duyệt → Open NCR → Work order (open → assigned → in_progress → awaiting_reinspection) → nhiệm vụ tái kiểm định → QA xác minh → closed; nếu không đạt thì chuyển lại in_progress. Hồ sơ cũ bất biến. Dùng ba vai trò đã có; người thực hiện sửa chữa demo là tài khoản được QA/manager giao work order, không cần mở rộng quản lý nhân sự. Quyền giao việc sửa chữa và kiểm định lại được kiểm tra trên server.

### Giai đoạn D — Thống kê, timeline và điểm rủi ro (P1)

Phụ thuộc A và C. Các đầu việc D01–D06.

| ID | Công việc | Tiêu chí nghiệm thu | Trạng thái |
|---|---|---|---|
| D01 | Tính chỉ số QC/AI tại backend | Chỉ lấy kết quả đã ký, có filter approval; loại template rule và manual khỏi mẫu số prediction; thống kê AI gốc, QC accepted/rejected/corrected, bổ sung lỗi thủ công | DONE |
| D02 | AI Dashboard | Web có KPI, trend, breakdown theo mode/profile/model/nhãn, site, thời gian; mở danh sách hồ sơ từ số liệu; Mobile có tóm tắt; dữ liệu rỗng hiện N/A | DONE |
| D03 | Asset Timeline | Trộn sự kiện kiểm định, duyệt, NCR, sửa chữa, tái kiểm định; thứ tự ổn định, lọc thời gian, phân trang và link tới nguồn | DONE |
| D04 | Thuật toán Risk Scoring | Backend tính quy tắc giải thích được, chỉ sử dụng hồ sơ/lỗi đã xác nhận và trạng thái work order/NCR; điểm và lý do thay đổi đúng sau verify hoặc quá hạn | DONE |
| D05 | Giao diện cảnh báo và danh sách ưu tiên | Đưa danh sách tài sản rủi ro cao, SLA, NCR quá hạn lên dashboard/asset detail; trạng thái chưa kiểm định rõ ràng | DONE |
| D06 | Kiểm thử quyền và số liệu | Hai site, hai vai trò, dữ liệu rỗng, lọc model/date; đối chiếu các count, timeline và điểm rủi ro với fixture biết trước | DONE |

Chỉ số theo dõi dự kiến:
- Tỷ lệ dự đoán AI khớp QC = số prediction AI được xác nhận đúng / số prediction AI đã QC, hiển thị mẫu số. Prediction cần sửa nhãn được tính riêng.
- Số phát hiện AI bị bác bỏ, số được hiệu chỉnh, số lỗi QC thêm thủ công theo ảnh. Mức bao phủ lỗi theo QC chỉ là đo xấp xỉ trên ảnh đã kiểm tra đầy đủ, không đồng nhất với recall/mAP của tập test độc lập.
- Mốc đánh giá mAP/AP50 độc lập vẫn lấy từ metadata model hiện hành. Hiển thị phạm vi test, ngưỡng IoU và nhãn thử nghiệm khi có.
- Đề xuất quy tắc rủi ro 0–100: tối đa 60 điểm cho lỗi NCR còn mở (critical 30, major 15, minor 5, dùng mức cao nhất theo nhãn trong mỗi hồ sơ NCR để hạn chế tính trùng nhiều góc), 20 điểm nếu có nhiệm vụ hoặc work order quá hạn, tối đa 20 điểm cho sự cố lặp lại có xác nhận trong 30 ngày (10 mỗi sự cố lặp). Low < 30, Medium 30–59, High ≥ 60; critical đang mở buộc mức High và có lý do. Chỉ số chưa đủ dữ liệu nếu thiết bị chưa từng có hồ sơ QC được duyệt. Cần kiểm chứng bằng fixture; đây là quy tắc ưu tiên xử lý của demo, không phải xác suất hỏng máy hoặc chứng nhận kỹ thuật.

### Giai đoạn E — Báo cáo, thông báo và kho demo (P0/P1/P2)

Phụ thuộc A–D tương ứng; E05–E06 có thể chuẩn bị sớm sau A/B. Các đầu việc E01–E07.

| ID | Công việc | Tiêu chí nghiệm thu | Trạng thái |
|---|---|---|---|
| E01 | Mẫu biên bản PDF chuyên nghiệp (P1) | Header InspectAI, ID tài sản, nhiệm vụ, ảnh từng góc và box QC, kết quả AI theo version, cảnh báo, bảng lỗi, chữ ký, QA review, lịch sử sửa chữa/tái kiểm định; hỗ trợ tiếng Việt | DONE |
| E02 | Tải/chia sẻ PDF (P1) | Web tải/in; Android lưu/chia sẻ file thật với tên rõ; API xác quyền site và trạng thái hồ sơ, không lộ dữ liệu từ hồ sơ khác; font, bố cục và trang ảnh kiểm tra trực quan | BLOCKED |
| E03 | Thông báo nghiệp vụ và deep link (P1) | Event giao việc/lỗi nghiêm trọng/work order/chờ QA/quá hạn/retest; click mở đúng hồ sơ có quyền; mark-read và chống thông báo trùng | DONE |
| E04 | Native và push notification (P2) | Tận dụng thông báo in-app; bổ sung quyền native, local reminder khi phù hợp, đăng ký/thu hồi token và gửi push thực tế trong môi trường có thiết bị + cấu hình Expo/FCM/APNs tương ứng; test từ trạng thái đóng app nếu điều kiện sẵn sàng | BLOCKED |
| E05 | Tạo catalog Demo Center (P0) | Có ảnh mẫu thuộc đủ bốn mode và profile mở rộng, nguồn/giấy phép/nhãn kỳ vọng, trường hợp AI nhận đúng và bỏ sót; phân biệt ảnh mẫu thật với dữ liệu minh họa | DONE |
| E06 | Setup và chạy kịch bản demo riêng (P0) | Tạo site, tài khoản vai trò, asset, task, timeline demo một cách idempotent và có thể reset riêng dữ liệu demo đã tạo; không đụng dữ liệu người dùng; không phụ thuộc QR | DONE |
| E07 | Kiểm tra đầu-cuối báo cáo/thông báo/demo | Demo Web và Mobile dùng một backend; báo cáo PDF trùng hồ sơ server; thông báo xuất hiện theo sự kiện và ghi nhận mức hỗ trợ từng nền tảng | DONE |

Push từ backend đến app đóng phụ thuộc token hợp lệ, build native, quyền hệ điều hành và dịch vụ gửi. Hệ thống chạy local vẫn có in-app notification và hỗ trợ nhắc lịch native trong khả năng đã xác minh. Ghi trạng thái thực nghiệm riêng cho push Android/iOS nếu chưa có thiết bị/credentials để kiểm tra, không đánh dấu đã nghiệm thu push từ xa bằng kết quả local notification.

### Giai đoạn F — Hoàn thiện giao diện, kiểm thử và bàn giao

Các đầu việc F01–F05.

| ID | Công việc | Tiêu chí nghiệm thu | Trạng thái |
|---|---|---|---|
| F01 | Đồng bộ UX và navigation | Web sidebar/table/board, mobile bottom tabs/card/stepper; VI/EN, light/dark, loading/error/empty, thao tác cảm ứng, bàn phím, modal và responsive không tràn | DONE |
| F02 | Kiểm thử toàn bộ TS/Python/API | Typecheck, ESLint phạm vi dự án, Vitest, trained vision và PostgreSQL API test; migration nâng cấp DB cũ, quyền từng site, retry, audit, dữ liệu lịch sử; xử lý phạm vi lint runtime sinh tự động | DONE |
| F03 | Browser E2E và chuẩn bị native | E2E desktop/mobile viewport, export Web/Android; chạy Android thật nếu có ADB/thiết bị (camera, gallery, annotation, mạng LAN, offline/retry, PDF, thông báo); xác minh iOS nếu môi trường hỗ trợ | BLOCKED |
| F04 | Bộ tài liệu và dữ liệu chấm | README, PROJECT_PLAN, WORKSPACE_GUIDE, hướng dẫn khởi động local tránh cổng 8000 đang được app khác dùng, mô hình dữ liệu/API, vai trò, dataset và metric, kịch bản demo và báo cáo kết quả kiểm thử; hướng dẫn cài/bundle Android | DONE |
| F05 | Tổng duyệt và đóng kế hoạch | Chạy kịch bản ở mục 5 với workspace demo riêng; lưu ảnh màn hình/kết quả test, kiểm tra PDF và dashboard, cập nhật trạng thái từng hạng mục và các hạn chế thực nghiệm | DONE |

## 4. Thứ tự, phụ thuộc và dự kiến thời gian

| Mốc | Đầu việc | Sản phẩm chạy được khi hoàn thành | Ước lượng công sức |
|---|---|---|---|
| M1 | A01–A09 | YOLO + QC hiệu chỉnh + phản hồi/dataset | 2–3 ngày |
| M2 | B01–B06 | Kiểm tra chất lượng, kiểm định nhiều ảnh và sync | 2–3 ngày |
| M3 | C01–C07 | Giao sửa chữa và tái kiểm định trước/sau | 3–4 ngày |
| M4 | D01–D06 | Dashboard AI/QC, lịch sử và rủi ro | 2–3 ngày |
| M5 | E01–E07 | PDF, thông báo, dữ liệu và luồng demo | 2–4 ngày |
| M6 | F01–F05 | Bản local demo ổn định, kiểm thử và tài liệu chấm | 2–3 ngày |

Tổng ước tính 13–20 ngày công triển khai/kiểm thử, dựa trên độ lớn thay đổi dữ liệu và luồng nghiệp vụ hiện tại. Có thể chuẩn bị catalog demo/PDF khi contract ổn định. Đây là ước lượng công sức, sẽ cập nhật theo kết quả từng mốc và khả năng kiểm thử native. Ưu tiên hoàn thành M1–M3 và E05–E06 trước khi đầu tư thêm vào giao diện nâng cao.

| Nhóm | Số việc | DONE | DOING | TODO | BLOCKED |
|---|---:|---:|---:|---:|---:|
| A | 9 | 9 | 0 | 0 | 0 |
| B | 6 | 5 | 0 | 0 | 1 |
| C | 7 | 7 | 0 | 0 | 0 |
| D | 6 | 6 | 0 | 0 | 0 |
| E | 7 | 5 | 0 | 0 | 2 |
| F | 5 | 4 | 0 | 0 | 1 |
| **Tổng** | **40** | **36** | **0** | **0** | **4** |

Tiến độ tính theo các đầu việc mới đã nghiệm thu (DONE/40); không phải tỷ lệ toàn bộ dự án. Kết quả tính năng nền ở các kế hoạch trước vẫn được giữ. Đợt hiện tại 36/40 đầu việc đã nghiệm thu (90% phần mở rộng); 4 đầu việc đã có code nhưng chờ điều kiện nghiệm thu trên thiết bị thật.

## 5. Kịch bản nghiệm thu cuối kỳ

Chuẩn bị hai hoặc ba tài khoản (plant manager, QA lead, QC inspector) trong site demo và các ảnh mẫu có nguồn. Thiết bị dùng asset ảo. Kết quả AI hiển thị từ inference thực của checkpoint đang cài, người thao tác thực hiện QC dựa trên ảnh và annotation nguồn.

| Bước | Nền tảng/vai trò | Thao tác | Kỳ vọng kiểm thử |
|---|---|---|---|
| 1 | Web · Manager | Đăng ký thiết bị, giao nhiệm vụ với checklist và hạn | Mobile thấy nhiệm vụ và thông báo |
| 2 | Mobile · QC | Mở nhiệm vụ, tải/chụp ảnh theo góc | Preflight cảnh báo ảnh xấu, thay ảnh thành công |
| 3 | Mobile · QC | Chạy inference, duyệt box, bổ sung lỗi AI bỏ sót, ký | Kết luận theo tổng lỗi đã QC; lưu nguyên AI gốc |
| 4 | Mobile · QC | Tạm mất mạng, mở lại mạng, đồng bộ | Không mất ảnh/chữ ký, không tạo bản ghi trùng |
| 5 | Web · QA | Xem ảnh/góc và kết quả, duyệt hồ sơ FAIL | Notification đúng người, hồ sơ có audit, tạo NCR |
| 6 | Web · QA / Mobile · người thực hiện | Giao lệnh bảo trì, ghi chú và bằng chứng sau sửa | Lệnh theo dõi được, có liên kết hồ sơ lỗi |
| 7 | Mobile · QC / Web · QA | Tái kiểm định, đối chiếu trước/sau và phê duyệt | PASS được xác minh mới đóng NCR; FAIL tiếp tục xử lý |
| 8 | Web · Manager | Mở timeline, risk score, AI dashboard; duyệt/xuất feedback | Count khớp hồ sơ, điểm có lý do; ảnh held-out demo không vào train |
| 9 | Web/Mobile | Tải/chia sẻ biên bản PDF | Nội dung đúng hồ sơ server, ảnh/annotation/chữ ký rõ |
| 10 | Web/Mobile | Đổi tài khoản hoặc site, thử truy cập ID ngoài quyền | API trả 403/404, UI không lộ bằng chứng |

Ngoài luồng chính, trình diễn assembly dùng quy tắc số lượng/vị trí ở ảnh phù hợp và một ca structure/electrical với model còn yếu để minh họa QC kiểm soát bỏ sót. Ảnh không có phát hiện chỉ được kết luận sau review của kiểm định viên.

### Ma trận nghiệm thu nền tảng

| Phạm vi | Web desktop | Web mobile-width | Android thật | iOS thật |
|---|---|---|---|---|
| Đăng nhập, quyền và sync | Bắt buộc | Bắt buộc | Bắt buộc nếu có thiết bị | Kiểm chứng nếu môi trường hỗ trợ |
| Ảnh và annotation | Upload, chuột | Upload, cảm ứng nếu có | Camera/gallery, cảm ứng | Camera/gallery, cảm ứng |
| Bảo trì, timeline, PDF | Đầy đủ | Đầy đủ | Xem/cập nhật theo quyền, chia sẻ PDF | Tương ứng Android |
| Thông báo | In-app | In-app | In-app, local; push nếu cấu hình | In-app, local; push nếu cấu hình |
| Build | Export Web | Cùng bundle Web | Export Android và cài/chạy nếu có thiết bị | Kiểm tra build/run khi có môi trường iOS |

Các test baseline đã có được giữ làm regression suite. Test mới tập trung các lỗi mà suite hiện tại chưa bao phủ (multi-evidence, sửa lỗi QC, export holdout, work order lifecycle, thống kê và phân quyền). Đánh dấu rõ đã chạy bundle, đã chạy browser hay đã chạy thiết bị thật.

## 6. Phân công vai trò và giới hạn

| Vai trò | Phạm vi |
|---|---|
| Plant manager | Quản lý site/user/asset, lịch, KPI, giao việc, quyền xem và duyệt theo phạm vi server |
| QA lead | Duyệt hồ sơ/feedback, tạo lệnh sửa chữa, giao tái kiểm định, xác minh NCR trong phạm vi được cấp |
| QC inspector | Nhận nhiệm vụ, chụp ảnh, inference, hiệu chỉnh và ký; thực hiện work order được giao, nhận thông báo |

Điều kiện hiện biết khi lập kế hoạch: máy chưa có Android/AVD được xác minh; native iOS cần môi trường phù hợp. Demo database đang chạy local và cổng 8000 từng bị backend dự án khác chiếm; dùng cổng riêng (ví dụ 8001) sau khi kiểm tra. Trọng số đã chọn và ảnh mẫu lưu cục bộ cần kiểm tra khả dụng khi cài trên máy khác. Push từ xa cần cấu hình thiết bị/dịch vụ, còn các luồng core hoạt động với FastAPI/PostgreSQL local.

Kế hoạch giữ phạm vi bốn nhóm AI, không dùng thêm GPU trong đợt hoàn thiện nghiệp vụ. Feedback đủ chất lượng có thể phục vụ một đợt huấn luyện sau khi có dataset và tài nguyên. Mọi KPI hiệu quả AI phải phân biệt thống kê vận hành với metric holdout; không đưa điểm model mới hoặc kết quả mô phỏng vào báo cáo như kết quả đo thật.

## 7. Nhật ký triển khai

| Ngày | Mốc / ID | Thay đổi và bằng chứng | Vấn đề còn mở |
|---|---|---|---|
| 22/12/2026 | Lập kế hoạch | Chốt 12 hạng mục, 6 giai đoạn, 40 đầu việc; rà code, kế hoạch enterprise và contract sync hiện tại | Chưa bắt đầu triển khai các đầu việc mới; M1 bắt đầu từ A01 |

### Bằng chứng triển khai 22/12/2026

- A/B: UI YOLO có tối đa bốn ảnh, preflight OpenCV, draw/zoom, chỉnh nhãn/vùng và ghi lý do, lưu gốc prediction, xác nhận và ký. Server kiểm tra ID ảnh, kích thước thực, bbox, nguồn và giới hạn payload. E2E Web mobile-width vẽ box thủ công bằng chuột, thêm góc thứ hai, đồng bộ mất mạng/retry. API test 1–4 ảnh, chặn ảnh thứ năm và ID evidence không hợp lệ.
- C/D: PostgreSQL work order, kiểm soát site và người được giao, ảnh sửa chữa, lifecycle có revision; API test retest PASS đã phê duyệt mới đóng NCR, timeline và risk. Dashboard lấy số liệu thật, có trend và filter, loại demo mặc định; các prediction bị chuẩn hóa tọa độ kỹ thuật không bị tính nhầm là QC sửa nhãn.
- E: QA duyệt export feedback, ZIP có ảnh, YOLO và COCO, hash/manifest, bỏ trùng xung đột và cờ held-out/demo. PDF có ảnh/box/chữ ký, đã tải qua browser và kiểm tra trực quan. Demo setup 4 nhiệm vụ idempotent, lượt mới giữ audit cũ. Thông báo in-app/deep link và worker; code local/push native có cấu hình.
- F: Typecheck, lint source, Vitest 25/25, PostgreSQL API 21/21, trained vision 8/8, browser E2E đầy đủ đến tạo nhiệm vụ retest và AI dashboard; API xác minh retest đóng NCR. Web/Android/iOS export thành công. Kiểm thử native camera/push/share chưa thực hiện được. Snapshot minh chứng tại `test-results/workspace`.
- Database local đã backup `backend/data/backups/pre-product-20261222.dump`, apply migration 003 và 004, cấp quyền đúng bốn bảng cho runtime role hiện tại, readiness schema 4 xác minh port 8001. API test backup/restore trên DB riêng pass.
- Các đầu việc BLOCKED: B06 (permission camera/gesture trên thiết bị), E02 (chia sẻ PDF native), E04 (push khi app đóng, cần device token + cấu hình EAS/backend), F03 (cài và chạy trên Android/iOS thực). Các API/UI tương ứng đã có, các bundle đã build. Chưa dùng GPU/Kaggle.

Các kế hoạch đã có:
- [PROJECT_PLAN.md](PROJECT_PLAN.md) — tiến độ tổng, AI và tích hợp.
- [ENTERPRISE_PLAN.md](ENTERPRISE_PLAN.md) — workspace và điều hành hiện tại.
- [WORKSPACE_GUIDE.md](WORKSPACE_GUIDE.md) — cách chạy và demo hiện tại.
