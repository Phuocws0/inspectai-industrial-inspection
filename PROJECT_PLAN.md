# InspectAI — Tiến độ dự án cuối kỳ

**Đề tài:** Cross-Platform AI-Powered Industrial Inspection System

**Mục tiêu:** ứng dụng React Native/Expo kiểm định bằng hình ảnh trên Android, iOS và Web, với model được huấn luyện và kết quả kiểm thử có thể tái hiện. Phạm vi đã thống nhất ngày 21/12/2026 gồm bốn nhóm: bề mặt kim loại, hư hỏng cấu trúc, lắp ráp cơ khí và đầu nối điện.

## Kế hoạch nâng cấp sản phẩm (Giai đoạn 4)

Đã chốt 12 hạng mục nâng cấp trải nghiệm và nghiệp vụ cùng người dùng. Theo dõi chi tiết tại [PRODUCT_UPGRADE_PLAN.md](PRODUCT_UPGRADE_PLAN.md).

| Giai đoạn | Phạm vi | Tiến độ nghiệm thu hiện tại |
|---|---|---:|
| A | Human-in-the-loop và AI feedback | 9/9 |
| B | Chất lượng ảnh và nhiều góc chụp | 5/6 |
| C | Bảo trì, before/after và tái kiểm định | 7/7 |
| D | AI dashboard, timeline, risk scoring | 6/6 |
| E | PDF, thông báo, Demo Center | 5/7 |
| F | UX, kiểm thử và bàn giao | 4/5 |
| **Tổng** | **40 đầu việc mới** | **36/40** |

Ưu tiên hoàn thành luồng YOLO–QC–phê duyệt–sửa chữa–tái kiểm định. Hệ thống chạy local, duy trì cấu hình AI demo đã tích hợp. Đây là tiến độ phần nâng cấp mới. 36/40 đã nghiệm thu; 4 công việc chờ thiết bị native hoặc cấu hình push. Xem bằng chứng và chi tiết trong kế hoạch sản phẩm.

## Phạm vi nghiệm thu

- Bề mặt: phát hiện vết nứt dạng crazing, trầy xước, rỗ, tạp chất, mảng khuyết tật và lớp oxit cán ép trên ảnh thép của miền dữ liệu NEU-DET.
- Cấu trúc: phát hiện hư hỏng nhìn thấy trên linh kiện thuộc miền dữ liệu huấn luyện.
- Lắp ráp: nhận diện linh kiện, đối chiếu số lượng và vị trí với mẫu kiểm định đã cấu hình.
- Đầu nối điện: phát hiện bất thường lắp ráp nhìn thấy trên cụm đầu nối và dây điện.
- Nghiệm thu: ảnh thật, model huấn luyện, kết quả đánh giá trên tập giữ riêng, API inference, luồng camera/tải ảnh, xác nhận QC, lưu và đồng bộ hồ sơ. Android và Web là các nền tảng trình diễn ưu tiên.

## Giai đoạn 1 — AI và ứng dụng ban đầu

| ID | Công việc | Trạng thái | Bằng chứng / tiêu chí hoàn thành |
|---|---|---|---|
| 01 | Đọc repo và đánh giá ứng dụng hiện tại | Hoàn thành | Typecheck, lint, unit 21/21, REST/SSE 9/9, browser E2E 9/9 trên bản gốc |
| 02 | Xác minh tài khoản Kaggle và GPU workflow | Hoàn thành | Kaggle CLI đọc danh sách notebook riêng thành công |
| 03 | Chốt phạm vi bốn nhóm và lập kế hoạch | Hoàn thành | Phạm vi được người dùng xác nhận |
| 04 | Thu thập và kiểm tra dataset bề mặt | Hoàn thành | NEU-DET tải về, 1.800 ảnh JPG và 1.800 XML |
| 05 | Chuẩn hóa nhãn và split NEU-DET | Hoàn thành | 1.224 train, 216 validation, 360 test; đối chiếu 1.800 XML và kiểm tra ảnh trùng |
| 06 | Huấn luyện và đánh giá model bề mặt trên Kaggle | Hoàn thành | YOLO11n best.pt đã tải về; test 360 ảnh mAP50 72,98%, mAP50–95 40,47%, precision 66,90%, recall 67,52% |
| 07 | Chuẩn hóa annotation và split MVTec Screws | Hoàn thành | 269 train, 55 validation, 60 test; 13 lớp, 3.119 box, chuyển oriented box sang axis-aligned box và rà soát mapping nhãn |
| 08 | Huấn luyện model nhận diện linh kiện | Hoàn thành | Kaggle YOLO11n; tập test MVTec Screws 60 ảnh: precision 98,26%, recall 97,97%, mAP50 98,39%, mAP50–95 88,08%; checkpoint đã tải và inference thật pass |
| 09 | Chuẩn hóa dữ liệu lỗi cấu trúc và đầu nối | Hoàn thành | Đọc mask LOCO và MPDD, tạo split giám sát mới: 1.838 train, 398 validation, 398 test; 7 nhãn lỗi |
| 10 | Huấn luyện model bất thường cấu trúc và đầu nối | Hoàn thành | Kaggle YOLO11n; tập test mới 398 ảnh: precision 44,88%, recall 27,42%, mAP50 24,87%, mAP50–95 16,21%; kết quả yếu, nhất là hai lớp damage |
| 11 | Tích hợp model vào FastAPI | Hoàn thành | Surface, components và anomalies checkpoint được xác minh class name; cả 4 chế độ API trả inference thật, ảnh lỗi trả 422 |
| 12 | Inspection Template và quy tắc đối chiếu linh kiện | Hoàn thành | Dò 16 linh kiện của ảnh test, 8 quy tắc theo số lượng/vùng ảnh đều pass; unit test bắt missing, extra và wrong component |
| 13 | Luồng camera và upload ảnh cross-platform | Đang làm | Web ImagePicker upload thật đã test; Android bundle build pass; runtime camera Android/iOS chưa xác minh trên thiết bị |
| 14 | UI bốn chế độ, kết quả AI và xác nhận QC | Hoàn thành | Browser test chạy đủ surface, structure, assembly, electrical bằng ảnh giữ riêng; hiện cảnh báo khi mAP50 dưới 50% |
| 15 | Kiểm soát lưu hồ sơ và QC disposition | Hoàn thành | Browser test chặn lưu trước review/chữ ký; lưu hồ sơ sau khi inspector xác nhận và ký |
| 16 | Đồng bộ thật và phục hồi lịch sử | Hoàn thành | Browser test xác minh POST sync ghi vào FastAPI và phiên trình duyệt thứ hai pull lại cùng inspection ID |
| 17 | Test API, typecheck, lint, unit và browser E2E | Hoàn thành | Typecheck/lint pass; Vitest 21/21; Python API 4/4; REST/SSE 9/9; browser E2E 9/9, không lỗi runtime |
| 18 | Kiểm thử Android/native theo tài nguyên máy | Chờ | Android bundle build được; máy không có thiết bị/AVD sẵn để xác minh runtime native |
| 19 | Hướng dẫn chạy, nguồn dataset, metrics và demo cuối kỳ | Hoàn thành | README có hướng dẫn FastAPI/app/Kaggle; downloader tải đúng checkpoint, metrics, manifest, đường cong và ảnh demo |

**Giai đoạn 1:** 19 đầu việc · 17 hoàn thành · 1 đang làm · 1 chờ thiết bị. Kết quả test 21/21 và E2E 9/9 trong bảng này là mốc trước khi bổ sung đăng nhập/PostgreSQL; bằng chứng bản mới ở giai đoạn 2 bên dưới.

## Giai đoạn 2 — Workspace dùng chung (yêu cầu bổ sung)

| ID | Công việc | Trạng thái | Bằng chứng |
|---|---|---|---|
| W01 | Một FastAPI và PostgreSQL cho web/mobile | Hoàn thành | PostgreSQL 16 container đã healthy; tất cả API workspace dùng PostgreSQL; Compose, env generator, schema version 1 |
| W02 | Đăng nhập và quyền server | Hoàn thành | Setup key một lần; ba vai trò, scrypt, phiên 12 giờ, logout/thu hồi phiên; kiểm tra 401/403 và chặn tự duyệt |
| W03 | Quản lý tài khoản | Hoàn thành | Tạo, sửa, đổi quyền, khóa, reset/đổi mật khẩu; bảo vệ quản lý cuối cùng và tài khoản còn nhiệm vụ |
| W04 | Registry thiết bị và QR thật | Hoàn thành phần web | CRUD có revision, ảnh, ngừng sử dụng, bảo vệ lịch sử; QR giải mã độc lập bằng OpenCV pass; native scanner cần W10 |
| W05 | Giao việc và checklist | Hoàn thành | Giao thiết bị/người thực hiện/mode/hạn/checklist; mẫu lắp ráp do quản lý cấu hình; lọc nhiệm vụ và quá hạn |
| W06 | Hồ sơ ký, quyền sở hữu và đồng bộ | Hoàn thành | Định danh từ server, checklist/signature bắt buộc, chống ghi trùng và sửa bằng chứng; lỗi trong batch rollback toàn bộ |
| W07 | Duyệt, yêu cầu làm lại, thông báo | Hoàn thành | Hai phiên browser chạy xuyên suốt; kết quả duyệt xuất hiện trên máy nhân viên; thông báo trong app mỗi 15 giây |
| W08 | Offline và cách ly cache tài khoản | Hoàn thành phần web | Browser chặn sync để mô phỏng mất mạng: hồ sơ giữ lại, gửi lại thành công; cache namespace theo tài khoản/backend |
| W09 | Kiểm thử và hướng dẫn bản mới | Hoàn thành | Typecheck/lint; Vitest 22/22; PostgreSQL API 9/9 gồm tranh chấp duyệt đồng thời; browser E2E toàn luồng pass; web và Android bundle build pass |
| W10 | Android/iOS trên thiết bị thật | Chờ thiết bị | Chưa xác minh camera, QR, SecureStore và mạng LAN trên runtime native; bundle không thay thế bước này |

**Còn cần nghiệm thu:** thiết bị Android/iOS thật và kết quả lượt AI cải thiện trên Kaggle. Thông báo hiện trong ứng dụng; chưa có push khi app đóng. Hướng dẫn vận hành: [WORKSPACE_GUIDE.md](WORKSPACE_GUIDE.md). Bộ E2E chính nay là workspace có đăng nhập, không dùng bài kiểm tra UI ẩn danh cũ.

## Dataset và model

| Dataset | Vai trò | Nguồn |
|---|---|---|
| NEU-DET | Lỗi bề mặt thép | [Northeastern University](https://faculty.neu.edu.cn/songkechen/zh_CN/zdylm/263270/list/index.htm), [Kaggle mirror](https://www.kaggle.com/datasets/kaustubhdikshit/neu-surface-defect-database) |
| MVTec Screws | Nhận diện linh kiện cơ khí | [MVTec](https://www.mvtec.com/research-teaching/datasets/mvtec-screws), CC BY-NC-SA 4.0 |
| MVTec LOCO AD | Lỗi cấu trúc/lắp ráp và đầu nối điện | [MVTec](https://www.mvtec.com/research-teaching/datasets/mvtec-loco-ad), CC BY-NC-SA 4.0 |
| MPDD | Hư hỏng cấu trúc trên chi tiết kim loại | [Brno University of Technology](https://github.com/stepanje/MPDD), [Kaggle mirror](https://www.kaggle.com/datasets/lephonghao/metal-parts-defect-detection-dataset-mpdd) |

Các nguồn dữ liệu chỉ phục vụ thực nghiệm môn học. Metric trong bảng lấy từ đánh giá trên test split đã giữ riêng. Mỗi model chỉ được trình bày trong phạm vi dữ liệu đã đánh giá.

## Kết quả đánh giá held-out

| Model | Cỡ test | Precision | Recall | mAP50 | mAP50–95 |
|---|---:|---:|---:|---:|---:|
| Surface / NEU-DET | 360 | 66,90% | 67,52% | 72,98% | 40,47% |
| Components / MVTec Screws | 60 | 98,26% | 97,97% | 98,39% | 88,08% |
| Anomalies / LOCO + MPDD curated split | 398 | 44,88% | 27,42% | 24,87% | 16,21% |

Model anomalies dùng chung cho hai chế độ structure/electrical. mAP50–95 theo lớp: structural_damage 4,68%; connector_damage 4,32%. Surface crack recall 28,4%. App đánh dấu anomalies là thử nghiệm và yêu cầu QC xem thủ công. Các con số chỉ áp dụng trên những tập dữ liệu tương ứng.

## Nhật ký cập nhật

- 21/12/2026: theo yêu cầu cải thiện AI, đã gửi hai job Kaggle riêng tư cho surface và anomalies; trạng thái ban đầu queued. Chi tiết cấu hình, link job và bước đánh giá sau chạy trong [AI_IMPROVEMENT.md](backend/training/AI_IMPROVEMENT.md). Checkpoint app hiện tại chưa thay; chưa có metric mới.
- 21/12/2026: review bản gốc, chốt phạm vi, xác minh Kaggle CLI, tải và kiểm tra NEU-DET. Bắt đầu chuẩn hóa dataset và tìm nguồn linh kiện/đầu nối.
- 21/12/2026: notebook [surface](https://www.kaggle.com/code/phuoctv123/inspectai-surface-yolo11-20261221) hoàn thành; checkpoint được đánh giá trên 360 ảnh test. Recall crazing là 28,4%, cần trình bày hạn chế.
- 21/12/2026: notebook [assembly](https://www.kaggle.com/code/phuoctv123/inspectai-assembly-yolo11-20261221) hoàn thành; model components và anomalies được huấn luyện, tải checkpoint và ghi metric test vào repo dưới dạng artifact cục bộ.
- 21/12/2026: đủ bốn chế độ inference chạy trên ảnh test giữ riêng qua browser. Luồng QC xác nhận, ký, lưu, đồng bộ FastAPI và tải lại lịch sử ở phiên trình duyệt thứ hai đã chạy thành công.
- 21/12/2026: model anomalies có mAP50 24,87%; app hiện cảnh báo và yêu cầu QC kiểm tra thủ công. Typecheck, lint, Vitest 21/21, Python API 4/4, REST/SSE 9/9 và browser E2E 9/9 đã pass ở lần rà soát gần nhất. Android JS bundle build được; chưa có thiết bị hoặc AVD để xác minh runtime native.
- 21/12/2026: sửa export HTML/JSON/chia sẻ để hồ sơ trained AI không hiệu chuẩn chỉ xuất tọa độ tương đối trong ảnh, không gán kích thước mm; typecheck sau chỉnh sửa pass. Chưa chạy lại toàn bộ test suite sau thay đổi export này.

- 21/12/2026: hoàn thiện workspace FastAPI/PostgreSQL theo yêu cầu mới. API 9/9, Vitest 22/22, E2E hai tài khoản quản lý/nhân viên pass, có inference surface thật, offline retry, duyệt và thông báo; web/Android bundle build pass. QR chuẩn giải mã bằng OpenCV; thông tin mật khẩu database không xuất hiện trong client bundle.

## Giai đoạn 3 — Điều hành doanh nghiệp

Phạm vi chốt lại: enterprise về giao diện và tính năng, chạy demo local. Không yêu cầu triển khai hạ tầng thực tế. Bổ sung màn công việc dạng thẻ/bảng/board, KPI, tìm kiếm và bộ lọc ưu tiên/nhà máy; hướng dẫn demo không cần máy thật hoặc QR trong WORKSPACE_GUIDE.md.

Theo yêu cầu nâng cấp toàn diện: đã bổ sung scope nhà máy, site registry, SOP versioning, lịch/worker/SLA, session management, lockout DB, pagination/summary evidence, migration v2, runtime DB role, telemetry, backup/restore và profile triển khai/CI. Xem [ENTERPRISE_PLAN.md](ENTERPRISE_PLAN.md) và [ENTERPRISE_RUNBOOK.md](ENTERPRISE_RUNBOOK.md). API 18/18, unit 25/25, E2E hai tài khoản pass, build web/Android pass. Các mốc test của giai đoạn trước là lịch sử, không thay thế số liệu bản mới.

- 21/12/2026: database v1 được backup và restore thử trước nâng cấp; schema v2 đã áp dụng, role runtime hạn chế và worker đã chạy cục bộ. Không có tài khoản mặc định; quản lý đầu tiên vẫn cần thiết lập qua UI.
- 21/12/2026: kiểm tra Kaggle theo yêu cầu; xác định lỗi xuất NumPy boolean trong cả hai pipeline, bảo toàn checkpoint, sửa script và phục hồi đánh giá riêng. Surface recovery hoàn thành nhưng không thắng baseline tổng thể; không promote. Anomalies recovery chờ chạy.

- 21/12/2026: bổ sung UI task KPI/thẻ/bảng/board, tìm kiếm và lọc ưu tiên/nhà máy; E2E desktop/mobile-width xác minh tìm kiếm, đổi view, mở chi tiết và duyệt hồ sơ. Ngừng theo dõi Kaggle theo yêu cầu; không dừng job từ xa.

- Kiểm tra kết quả Kaggle theo yêu cầu mới: anomalies recovery v2 COMPLETE; test mAP50 40,51%, mAP50–95 27,16%, recall 37,44%; validation mAP50–95 tăng 16,11% → 25,86%. Đối chiếu split/hash pass. Chưa thay checkpoint trong app; surface candidate vẫn kém baseline. Xem backend/training/AI_IMPROVEMENT.md.

- Gửi lượt refinement 20261221-142548 theo yêu cầu: anomalies warm-start checkpoint cải thiện, ảnh 768 và cân bằng train nhẹ hơn; surface fine-tune baseline YOLO11n ảnh 416. Hai job riêng tư push thành công; anomalies QUEUED, surface RUNNING lúc xác nhận. Giới hạn mỗi job 80 epoch/1,5 giờ train; dừng theo dõi ngay sau xác nhận. Chưa có metric mới, chưa promote.

- Lượt cuối 20261221-165537: phân tích gap train/validation và AP/recall từng lớp; gửi anomalies/surface final, cả hai QUEUED. Giữ độ phân giải gốc, fine-tune lr thấp/freeze, tối đa 30 epoch/1 giờ train; xuất audit bỏ sót/báo nhầm trên validation. 7 regression test và real checkpoint audit smoke pass. Dừng theo dõi sau gửi, chưa thay model app.

- Điều tra sau lượt cuối: surface COMPLETE, test mAP50 54,19%, mAP50–95 24,75%, không promote. Tái hiện lỗi predict làm fuse model trước train (94/499 state items transfer); sửa reload/guard. Sửa time-mode ghi đè epoch và warmup bias LR. 9 regression test pass trên Ultralytics 8.3.228; chưa gửi job mới. Anomalies còn RUNNING khi kiểm tra. Chi tiết `backend/training/FINAL_RUN_DIAGNOSIS.md`.

- Lượt sửa lỗi 20261222-corrected: kiểm tra checkpoint 499/499 state, backward/optimizer thật trên 4 ảnh train surface, 9 regression pass trên hai phiên bản. Gửi anomalies GPU (QUEUED) và surface CPU (RUNNING; GPU bị từ chối vì 2 phiên đồng thời). Giữ split và cấu hình thử nghiệm, sửa các lỗi pipeline đã xác minh. Dừng theo dõi Kaggle, chờ metric. Kế hoạch dữ liệu bổ sung và kiểm tra độc lập ghi trong FINAL_RUN_DIAGNOSIS.md.

- Kiểm tra lượt sửa lỗi: cả hai COMPLETE, log nạp 499/499 state. Surface 25 epoch, test mAP50 72,04%, mAP50–95 39,43%. Anomalies 28 epoch, test mAP50 42,50%, mAP50–95 29,54%, recall 40,14%. So với checkpoint trước, structural AP tăng nhưng connector AP giảm; chưa promote. Holdout manifest khớp, anomalies hash khớp. Chi tiết FINAL_RUN_DIAGNOSIS.md.

- Mở rộng dữ liệu theo yêu cầu: khảo sát MVTec AD, GC10-DET, CableInspect-AD/MMR-AD, CR7-DET, 3CAD, Real-IAD. Đã convert ảnh/annotation thực của MVTec, GC10 và 9 ảnh CableInspect; gửi hai job private CPU chuẩn hóa MVTec+GC10 và CableInspect (tối đa 1.020 ảnh), không train. Ghép manifest YOLO với kiểm tra class/hash và giữ original holdout; thử trên 11 ảnh pass. Xem `backend/training/DATASET_EXPANSION.md`.

- Kiểm tra kết quả mở rộng: cả hai job COMPLETE, 3.000 ảnh bổ sung (2.803 anomalies, 197 surface), 1.669 ảnh train mới. Box structural_damage train 37 + 349; connector_damage 26 + 356. Đối chiếu hash mới/cũ và group split pass. CableInspect loại 3 ảnh lệch mask/box. Đang ở bước chuẩn hóa, chưa train bằng dataset mở rộng và chưa thay model app.

- Mở rộng tiếp 3CAD qua MMR-AD: kiểm tra 5.022 ảnh lỗi có box trong archive 2 GB, chọn 5.940 ảnh lỗi + bình thường phù hợp trước lọc mask/hash (3.984 train, 928 validation, 1.028 test); 14 ảnh lỗi thực qua smoke test. Gửi private CPU job `inspectai-3cad-expansion-20261222`, RUNNING lúc xác nhận. Chưa có số ảnh cuối, chưa train. Real-IAD cần yêu cầu quyền Hugging Face; ghi nguồn MANTA/PCAD cho lắp ráp và đầu nối.

- 3CAD v1 ERROR do file ảnh không decode được sau hơn 2.500 ảnh xử lý. Sửa xử lý ảnh/mask hỏng theo từng mẫu, ghi tên file bị loại, regression 12/14 ảnh hợp lệ khi cố ý làm hỏng 2 mẫu pass. Đã gửi version 2, chờ kết quả.

- 3CAD v2 COMPLETE. 5.820 ảnh hợp lệ, bỏ 31 ảnh trùng, 88 mask/box thiếu khớp, 1 file ảnh stator hỏng. Tổng bổ sung 8.820 ảnh duy nhất, hash không trùng nguồn cũ, group split pass. Khi ghép train anomalies 6.073 ảnh, 2.229 box structural_damage, 1.191 box connector_damage (gồm dây quấn stator); surface 2.539 ảnh. Chưa train với dữ liệu mở rộng. Xem `DATASET_EXPANSION.md`.

- Mở rộng tập trung đầu nối/lắp ráp theo yêu cầu: tìm PCAD (thiết bị điều khiển điện, thiếu/đổi linh kiện) và MANTA (Type-C, terminal, wire cap, điện tử). Kiểm kê archive mở, chọn tổng 5.017 ảnh trước lọc (PCAD 2.784, MANTA 2.233); preflight 12/12 và 16/16 ảnh thật pass, chia theo họ assembly/vật thể. Gửi hai CPU job private `inspectai-pcad-expansion-20261222` và `inspectai-manta-expansion-20261222` — RUNNING lúc xác nhận. Dừng theo dõi; chưa train/model chưa cập nhật.

- Kết quả PCAD/MANTA: COMPLETE, 2.784 và 1.668 ảnh hợp lệ; tổng lúc đó 13.272 ảnh bổ sung unique. Anomalies train có 8.690 ảnh, 2.421 box cấu trúc, 1.706 box đầu nối/dây, 864 box thiếu linh kiện, 1.181 box sai lắp. MANTA có 560 OSError; ba mẫu đọc lại cục bộ thành công, gửi job recovery chỉ 560 member.
- Kết quả MANTA recovery COMPLETE: 559/560 ảnh được khôi phục, gồm 387 train, 102 validation, 70 test; một ảnh LED pad không giải mã được. Kiểm tra đúng toàn bộ danh sách member OSError, không có SHA trùng nguồn cũ/nguồn mở rộng khác, 35 group giao nhau vẫn cùng split. Tổng bổ sung 13.831 ảnh unique (8.554 train, 2.662 validation, 2.615 test). Ghép train anomalies: 9.077 ảnh, 2.661 box structural_damage, 1.706 connector_damage, 886 missing_component, 1.183 incorrect_assembly. Lượt phục hồi không bổ sung box connector_damage. Dữ liệu đã chuẩn bị, chưa train và chưa cập nhật model app. Xem `DATASET_EXPANSION.md`.

- 22/12/2026: Bắt đầu huấn luyện trên toàn bộ 13.831 ảnh bổ sung và baseline, giữ các tập validation/test gốc và split theo vật thể. Anomalies `inspectai-anomaly-exp1222-a1` v1 được Kaggle xác nhận submit, dự kiến 9.077 train/2.623 validation/2.424 test. Surface `inspectai-surface-exp1222-s1` v1 được Kaggle xác nhận submit, dự kiến dùng 2.538 train/653 validation/949 test (loại một ảnh NEU-DET trùng trong train có box khác nhau, giữ `patches_101.jpg`). Job surface đánh giá lại 13 lớp linh kiện MVTec Screws. Mục tiêu từng lớp AP50 ≥ 85% trên tập giữ riêng, lưu kết quả AP50–95, precision, recall và số box hỗ trợ. Monitor `backend/training/monitor_expanded_training.py` thực hiện tối đa một thao tác Kaggle mỗi 5 phút và tải ZIP khi hoàn tất. Checkpoint được chọn dựa trên validation. Script `install_expanded_checkpoints.py` kiểm tra hash, lớp, các metric, kiểm thử API bốn chế độ rồi mới cài vào app. Chưa có metric từ job mới và chưa thay checkpoint. API unit 4/4, Vitest 25/25, smoke API bốn chế độ bằng checkpoint hiện tại đều chạy thành công (smoke chỉ xác nhận contract, không chứng nhận độ chính xác).

- Theo yêu cầu mới của người dùng, đã dừng monitor cục bộ sau khi cả hai job được Kaggle xác nhận submit version 1. Giữ job Kaggle tiếp tục chạy, chưa truy vấn trạng thái hoặc tải kết quả tiếp. Người dùng sẽ báo khi train hoàn tất.

- 22/12/2026: kiểm tra job expanded: anomalies v1 RUNNING; surface v1 COMPLETE, 77 epoch, xác nhận đủ train/val/test 2.538/653/949, tải ZIP và kiểm tra hash best.pt pass. mAP50 validation ghép 29,76% → 51,74%; test ghép 54,20%, mAP50–95 27,39%, test gốc NEU-DET 71,07%, test bổ sung 11,32%. AP50 từng lớp test ghép: crack 40,05%, inclusion 63,49%, patch 91,24%, pitting 50,49%, rolled-in scale 59,02%, scratch 20,92%. Scratch test gốc 84,1%, bổ sung 6,6%, cho thấy khác biệt domain nghiêm trọng; chưa đạt target, chưa thay model. MVTec Screws đánh giá lại mAP50 98,39%, 13/13 lớp AP50 ≥85% (95,6–99,5%). Job output tại `backend/data/training/expanded-training/exp1222-s1/results/`. Dừng theo dõi theo yêu cầu, chưa submit thêm lượt train.

- Surface S2: phân tích lỗi domain shift, mất chi tiết tại input 416 (box thật 3CAD thu còn 7–15px), và thiếu tăng cường cho crack/rolled scale. Dựng job YOLO11s input 768, train crop detail hợp lệ, thêm metal scratch có mask MVTec AD (train/validation riêng), oversample NEU crack/rolled scale từ train, chọn checkpoint và resolution trên validation theo lớp/nguồn yếu nhất. Giữ holdout S1, đánh giá test cũ/mới riêng. Kaggle `inspectai-surface-exp1222-s2` version 1 đã submit thành công, invalid inputs none. Các smoke test crop/box và khởi tạo checkpoint pass. Chưa biết metric hoặc số mẫu MVTec thực tế, chưa cập nhật model phục vụ. Xem `backend/training/DATASET_EXPANSION.md`. Dừng monitor theo yêu cầu.

- 22/12/2026: Anomalies A1 COMPLETE, 61 epoch, 9.077/2.623/2.424 ảnh unique train/val/test. Checkpoint ZIP đã tải và kiểm tra hash. mAP50 validation trước/sau 14,96% → 26,99%; test combined 22,92%, AP50–95 13,81%; test gốc 27,97%, test bổ sung 15,87%. AP50 combined: missing 3,45%, extra 17,17%, wrong 25,53%, incorrect assembly 38,27%, structural 17,98%, connector 24,49%, contamination 33,52%. Missing_component test tập bổ sung 3,1% (533 box), dấu hiệu domain shift giữa họ thiết bị PCAD train/test, chưa có kết quả ablation nhân quả. Chưa promote. Surface S2 v1 ERROR trước train do StopIteration tìm `surface-recovery.zip` dù dữ liệu đã chuẩn bị thành công: 2.538 train unique ban đầu +108 ảnh MVTec mới +1.713 crop +408 lặp train NEU =4.767 dòng train. 27 ảnh MVTec validation độc lập. Đã sửa loader hỗ trợ ZIP và checkpoint giải nén với SHA-256 xác nhận, dùng COCO YOLO11s làm fallback nếu không có artifact. Kiểm thử cả hai layout và trường hợp vắng file thành công.

- Surface S2 version 2 đã được Kaggle xác nhận submit sau bản sửa loader, input valid. Dừng theo dõi theo yêu cầu; chưa có kết quả huấn luyện S2.

- Anomalies specialist plan (22/12/2026): A1 22,92% combined mAP50 cho thấy cần chia scope theo sản phẩm và phân biệt lỗi vật lý với lỗi logic. Đã submit private GPU job `inspectai-anomaly-specialists-1222` v1, giới hạn 40 phút train mỗi model (80 phút tổng, timeout session 9.000 giây gồm prep/eval), warm start từ A1 (493/499 state items tương thích khi đổi head 7→2 lớp). Hai specialist structure (structural_damage, surface_contamination) và electrical (connector_damage, surface_contamination) dùng manifest A1, giữ nguyên tất cả ảnh validation/test thuộc scope sản phẩm, giới hạn âm tính dư train, cân bằng lớp và chọn checkpoint theo AP50 lớp yếu nhất trên validation. So sánh A1 trên đúng tập scope để tránh diễn giải điểm khác population. PCAD thuộc logical assembly; không dùng làm negative vật lý một cách tràn lan. Tập component MVTec Screws đã đạt 98,39% mAP50 nên không tốn GPU train lại. Backend/API lắp ráp thêm reference_positions và matching một-một với các vị trí chuẩn; app tạo template từ ảnh mẫu có nhãn hoặc ảnh đã kiểm tra do QC chọn, lưu đúng schema và yêu cầu cùng góc/khung hình. Phân loại sai vị trí khi đủ số lượng; vẫn kiểm tra thiếu/thừa/sai loại bằng count/template. 7/7 Python unit, 25/25 Vitest, typecheck/lint pass. Smoke 12 ảnh linh kiện thật (132 box chuẩn, 129 box detect, 9 ảnh không cảnh báo, 195/204 check pass) ghi `backend/data/training/expanded-training/exp1222-anomaly-specialists/assembly_reference_smoke.json`. Kết quả này là kiểm tra ảnh mẫu chuẩn, không phải AP50 của bốn lỗi lắp ráp. Chưa cài specialist vì job chưa có kết quả; API chuẩn bị routing theo checkpoint, installer kiểm tra metrics/hash/class và smoke. Dừng theo dõi Kaggle theo yêu cầu, không submit thêm.

- 22/12/2026: Surface S2 v2 COMPLETE, 92 epoch, verified YOLO11s warm start, input 768, checkpoint ZIP/hash pass. Test combined S1→S2 mAP50 54,20→56,59%, AP50–95 27,39→28,43%; val combined 51,74→57,69%; test gốc 71,07→69,93%, test bổ sung 11,32→19,08%. AP50 từng nhãn combined: crack 40,05→41,51%, inclusion 63,49→67,46%, patch 91,24→92,43%, pitting 50,49→40,43%, rolled scale 59,02→48,21%, scratch 20,92→49,51% (scratch bổ sung 6,64→39,76%). 4/6 lớp tăng, 2/6 giảm, chỉ patch đạt 85%. MVTec scratch validation mới AP50 69,59% (15 box). Chưa đạt mục tiêu, chưa promote. Anomalies Specialists v1 RUNNING lúc kiểm tra, chưa có metric cuối. Đã tải output Surface, dừng kiểm tra API.

- Audit Surface S1/S2 trên CPU: 653 val và 949 test, khớp checkpoint/split, dựng lại ảnh GC10/3CAD theo SHA-256. AP50 vảy cán giảm chủ yếu kèm tăng lỗi định vị (48→73 khung lệch ở confidence 0,25 trên NEU), rỗ khác hình thái/kích cỡ giữa NEU, GC10 và 3CAD. Ghép khung S1+S2 đạt 60,46% mAP50 test gộp (crack 50,69%, inclusion 68,32%, patch 93,44%, pitting 48,03%, scale 59,59%, scratch 42,65%). Chính sách theo từng nhãn chọn trên validation đạt 59,30%, giữ hoặc tăng từng lớp so với S2, pitting 40,46%, scale 59,59%, scratch 51,37%. Cả hai chỉ patch đạt mục tiêu 85%; chưa promote. Xem `backend/training/SURFACE_REGRESSION.md` và audit JSON; không tốn GPU Kaggle.

- Thử CPU trên 116 ảnh validation 3CAD, 377 ô 640px chồng lấn: whole+tile cải thiện AP50 rỗ 48,63→51,33% và trầy 10,56→14,79% so với toàn ảnh trên cùng pilot. Tự nối các box vảy cán liền kề làm giảm AP validation; bỏ phương án này. Hướng kế tiếp là specialist thép cán sáu lớp (có thể fine-tune CPU) và specialist nhôm rỗ/trầy (GPU còn lại, thời lượng giới hạn), sau audit mapping/annotation. Xem `backend/training/SURFACE_REGRESSION.md`. Chưa submit job mới.

- 22/12/2026: Anomaly Specialists v1 báo ERROR sau khi hoàn tất **cả hai** lượt train và đánh giá. Log xác nhận Structure 27 epoch (0,674h), Electrical 16 epoch (0,239h), warm start 493/499. So sánh trên cùng phạm vi test: Structure A1→specialist mAP50 28,10→32,86%, structural_damage 20,50→25,58%, surface_contamination 35,70→40,15%. Electrical 28,82→27,16%, connector_damage 25,63→24,19%, surface_contamination 32,00→30,13%. Recall connector tăng 15,92→34,75% và precision giảm 61,25→30,73% (điểm vận hành do validator chọn). Không nhãn nào đạt 85%. Lỗi đóng gói vì xóa dataset Structure trước khi tạo ZIP lần hai, không mất kết quả train: tải partial ZIP chứa Structure checkpoint và tải trực tiếp Electrical checkpoint, cả hai SHA-256 khớp log. Khôi phục tại `backend/data/training/expanded-training/exp1222-anomaly-specialists/recovered-artifacts/`; metric log tại `log-results/`. Chưa đủ toàn bộ audit của ZIP. Sửa `backend/training/train_anomaly_specialists.py` để giữ audit đến khi đóng gói xong và thay ZIP nguyên tử; regression test pass. Dừng kiểm tra Kaggle, chưa submit thêm và chưa promote.

- 22/12/2026: Chuẩn bị tách surface steel/nhôm. Steel NEU 1223/216/360, 408 biến thể ánh sáng chỉ train, loại 2 box trùng tuyệt đối train. Aluminum 3CAD 1204/394/546, 1217 crop train với coverage >=70%. Bổ sung nguồn Fraunhofer 192 ảnh thật/8 tấm có mask, split 96 train (4 tấm)/96 holdout (4 tấm độc lập), 10 crop sticker train. 256 box scratch train/232 test, không có dương tính pit; S2 trên Fraunhofer holdout scratch AP50 28,76%, 100 FP pit ở conf 0,25, 1 FP trên sticker. Train-only hard negative mining 216 ảnh có 2 đề xuất chưa xác nhận. Kaggle steel CPU v1 lỗi 2 checkpoint byte-identical, sửa và submit v2 thành công (2 x 25 phút CPU, không GPU). Aluminum v1 submit thành công (40 phút train GPU, S2 warm start và chuyển class head, 2527 dòng train, private Fraunhofer dataset v1 READY). Giữ các holdout, dừng monitoring; chưa có kết quả mới hoặc promote. Chi tiết `backend/training/SURFACE_REGRESSION.md`.

- 22/12/2026: Bổ sung ứng viên train pitting sau submit Aluminum v1: khôi phục 38 ảnh 3CAD chưa sử dụng (44 bbox pit, 3 scratch), kiểm tra SHA-256 và identity toàn manifest cũ, mask và label; loại 20/58 ứng viên thiếu coverage. Có thể tăng số bbox pitting gốc 368→412 (+12,0%) trong lần train sau, vẫn thuộc hai họ iPad. Rà Real-IAD (21 ảnh/mask) và tải 302 ảnh endoscopy nhôm chưa gán nhãn, giữ riêng vì khác domain. Ưu tiên nguồn MSDD/Tianchi có nhãn pit/pockmark nếu xác minh truy cập và kiểm tra ảnh/annotation. Chưa thêm vào job đã submit, chưa dùng thêm GPU. Chi tiết `backend/training/SURFACE_REGRESSION.md`.

- 22/12/2026: Đã chuẩn bị follow-up aluminum 2.760 dòng train từ 2.527 dòng v1, thêm 38 ảnh 3CAD thật + 195 crop train-only (pitting 1.070→1.337 bbox tính cả crop, scratch 1.605→1.612; pitting gốc 368→412). Giữ holdout, loader ZIP kiểm tra parent/hash/label và smoke pass. MSDD API từ chối truy cập, Tianchi download yêu cầu đăng nhập; chưa thêm ảnh nhôm từ hai nguồn. Tìm và chuyển BSData CC BY-SA 4.0 (394 ảnh thật, 485 polygon pitting) sang bbox, 253/72/69 ảnh train/val/test theo vị trí và loại vít me; giới hạn 110 train để giảm lặp chuỗi. S2 AP50 validation BSData = 0%, giữ nguồn riêng để thử nghiệm domain cơ khí. Không gọi Kaggle/submit/GPU thêm, chưa promote. Chi tiết `backend/training/SURFACE_REGRESSION.md`.

- 22/12/2026: Steel control v2 và Aluminum specialist v1 COMPLETE, cả hai bundle đã tải và xác minh SHA-256. Steel CPU (2 arm 9 epoch) test NEU mAP50 starting 73,18%, control 72,07%, lighting 71,80%; control chọn theo val, scale 55,71→57,91 nhưng pitting 81,17→77,67. Aluminum 15 epoch test 3CAD pitting 1,60→2,96%, scratch 35,42→33,03%; 2/31 pit đúng ở conf 0,25 với FP 78→32. Fraunhofer scratch 28,81→58,13%, pit FP 100→52. Chưa đạt 85%, chưa promote. Follow-up 38 ảnh và 195 crop chưa có trong v1. Dừng gọi API, xem `backend/training/SURFACE_REGRESSION.md`.

- 22/12/2026: Đã tải bản mirror Tianchi 2.065 ảnh (54 nhãn pitting cấp ảnh, 1.018 clean, không có bbox); giữ chẩn đoán riêng vì ngày chụp/kiểu profile khác nhau, không tạo bbox từ nhãn ảnh. Kiểm tra mapping/tọa độ YOLO của toàn bộ 2.144 ảnh 3CAD và 38 recovery khớp annotation nguồn. Pilot CPU 2 epoch, 208 dòng mỗi arm, freeze 23 lớp, cùng warm start Aluminum v1. Toàn bộ 394 validation cùng predictor CPU: starting→control→follow-up AP50 pit 25,59→29,72→31,04%, scratch 25,71→25,34→24,10%, mAP50 25,65→27,53→27,57%. Follow-up không cải thiện số pit đúng ở conf 0,25 so với starting (22/57), FP 38→35. Tianchi chẩn đoán image-level 54 pit/54 clean, cả hai checkpoint Kaggle S2/v1 flag 0/54 pit; CPU control/follow-up flag 2/54 và 1/54. Cần bổ sung nhãn bbox/mask độc lập, chưa dùng GPU hoặc thay model. Báo cáo `backend/training/SURFACE_REGRESSION.md`.

- 22/12/2026: Rà mức sẵn sàng chấm đồ án. Kiểm tra mới trên mã hiện tại: TypeScript typecheck pass, Vitest 25/25, API PostgreSQL trên database test riêng 18/18, trained vision 7/7 (gồm inference surface thật), browser E2E 8 bước pass không lỗi runtime, export Web và Android đều pass. ESLint phạm vi `app src backend tests` pass; lệnh toàn repo đang báo 18 lỗi trong runtime tool `.github/modernize/.runtime/agent-hooks/guardModernizeDelegation.mjs`, cần loại thư mục runtime sinh tự động khỏi phạm vi lint. PostgreSQL demo healthy nhưng các bảng user/asset/task/inspection còn trống, cổng API mặc định 8000 đang được dịch vụ của ứng dụng khác sử dụng. Cần thống nhất cổng demo, chuẩn bị tài khoản/thiết bị/nhiệm vụ mẫu và kiểm thử native Android thực tế (ADB chưa có thiết bị, chưa có AVD). Checkpoint đang phục vụ vẫn là baseline Surface 72,98% mAP50 NEU, Components 98,39% mAP50 MVTec Screws và Anomalies 24,87% mAP50 curated LOCO/MPDD; các lượt mở rộng chưa promote.

- Chốt cấu hình AI demo: giữ checkpoint thép 72,98%, thêm profile bề mặt nhôm/kim loại mở rộng S2 (56,59% mAP50 trên 949 ảnh combined), mặc định cấu trúc dùng specialist 32,86% trên test cùng phạm vi hai lớp (structural_damage 25,58%, contamination 40,15%); electrical và components giữ checkpoint baseline. Model metadata hiện số liệu đúng scope và trạng thái experimental. Cả hai trọng số mới được xác minh SHA-256, test inference API trên 5 lựa chọn pass; có ảnh held-out theo profile và lựa chọn vật liệu web/mobile. Smoke nhận diện 3 box thép, 16 linh kiện lắp ráp; một ảnh mẫu mỗi profile S2/structure/electrical không có dự đoán vượt ngưỡng 0,25, phản ánh giới hạn model. Không đổi điểm số thử nghiệm thành mục tiêu 85%. Cài lại bằng `python -m backend.training.install_demo_models --install`; kết quả tại `backend/data/training/expanded-training/demo-model-deployment.json`.

- Kiểm thử lại sau tích hợp: typecheck, lint phạm vi app/src/backend/tests, Vitest 25/25, trained vision 7/7, Web/Android export pass. Browser E2E trên mobile-width chạy qua chuyển profile thép → S2 → thép, xác minh phiên bản trả về, xóa kết quả khi đổi profile và hoàn tất luồng giao việc–QC–ký–sync–duyệt. Kiểm tra tất cả ảnh mẫu mới: S2 trả bốn dự đoán pitting trên GC10 ở confidence ≥0,25, hai ảnh 3CAD không có phát hiện; structure không có box trên hai ảnh mẫu. Demo cần trình bày giới hạn recall, các số liệu này là smoke chứ không phải phép đo AP. Không tốn GPU.

- 22/12/2026: Hoàn thiện phần nâng cấp nghiệp vụ 12 hạng mục, gồm QC annotation và multi-view, loop bảo trì/tái kiểm định, analytics, timeline/risk, export feedback, PDF và Demo Center. PostgreSQL local schema 4. Kiểm thử TS/lint/Vitest 25/25, API 21/21, trained 8/8 và Web E2E, export Web/Android/iOS pass ở môi trường hiện có. Mốc 36/40 (native/push còn cần nghiệm thu); không huấn luyện thêm AI.
