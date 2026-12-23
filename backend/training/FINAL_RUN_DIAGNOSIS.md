# Điều tra lượt cuối 20261221-165537

## Kết luận đã xác minh

Không đủ căn cứ quy thất bại cho thiếu epoch. Surface đã chạy 108 epoch, dừng bởi early stopping sau epoch tốt nhất 100; thời gian train 569,42 giây (~9,5 phút), không phải hết 1 giờ. Validation mAP50–95 baseline 43,05%, epoch đầu 6,46%, candidate cuối 30,50%; test 40,47% → 24,75%.

### 1. Dùng lại model đã tối ưu inference để train — lỗi pipeline

`refinement_main` tải `starting`, gọi `validation_error_audit(starting, ...)`, sau đó gọi `starting.train(...)`. Prediction trong Ultralytics gộp Conv/BatchNorm trên chính model. Training dựng kiến trúc chưa gộp và nạp trạng thái từ object đã gộp, không còn tương thích đầy đủ. Sau đó freeze 10 tầng đầu làm việc phục hồi càng khó.

Bằng chứng log Kaggle surface: `Transferred 94/499 items from pretrained weights`.

Tái hiện bằng đúng Ultralytics 8.3.228 và checkpoint surface cục bộ:

| Thời điểm | Mục state tương thích kiến trúc train | BatchNorm |
|---|---:|---:|
| Vừa nạp checkpoint | 499/499 | 81 |
| Sau predict | 94/499 | 0 |
| Nạp mới từ checkpoint gốc | 499/499 | 81 |

Mục state bao gồm cả trọng số và buffer, không phải tỷ lệ tham số có thể suy trực tiếp. Tái hiện lưu tại `backend/data/training/diagnostics/fusion_reproduction.json`. Script pipeline có trách nhiệm tránh dùng object inference đã biến đổi làm khởi tạo training; checkpoint trên đĩa không bị thay.

### 2. `time` ghi đè ngân sách epoch — lỗi cách dùng API

Đã truyền `epochs=30, time=1.0`. Ultralytics 8.3.228 tự ước tính lại `self.epochs` theo thời gian trung bình mỗi epoch khi có `time`. Vì thế 30 không phải trần độc lập. Lượt này dừng early stopping ở 108 epoch, không phải 30.

### 3. Bias warmup không phù hợp fine-tune LR nhỏ — rủi ro được xác minh ở cấu hình

`lr0=0.00005`, nhưng `warmup_bias_lr` mặc định vẫn 0,1. CSV epoch đầu ghi nhóm bias 0,050025 trong khi nhóm khác 0,000025. Điều này trái ý định fine-tune LR nhỏ; chưa có ablation để tách mức ảnh hưởng khỏi lỗi khởi tạo ở mục 1.

## Dataset: những gì đã biết và còn hạn chế

- Surface: manifest ảnh/box tất cả split khớp baseline; chuẩn bị dữ liệu có kiểm tra hash trùng giữa split. Chưa có bằng chứng thay split gây cú tụt điểm. Chưa rà lại thủ công toàn bộ annotation.
- Anomalies: 1.838 train, 398 validation, 398 test; chỉ 37 box structural_damage và 26 connector_damage train. Mỗi holdout chỉ 8 và 5 box tương ứng. Chỉ vài box có thể làm metric biến động lớn.
- Oversampling tăng số lần model nhìn cùng ảnh, không tạo thêm trường hợp độc lập. Không thể khắc phục đầy đủ thiếu đa dạng bằng tăng epoch.
- LOCO/MPDD gồm các sản phẩm/nền ảnh khác nhau, khác với kiểm định máy móc tùy ý. NEU-DET là bề mặt thép. Phạm vi demo cần đúng các domain này.
- Pipeline chuyển mask cùng giá trị pixel thành bbox bao trùm. Mask rời rạc có thể tạo box lớn; đây là điểm cần rà nhãn, chưa kết luận nhãn hiện tại sai toàn bộ. Split anomaly là thí nghiệm giám sát riêng, không phải điểm benchmark unsupervised chính thức.
- Test đã được xem qua nhiều lượt, nên không còn là kiểm định độc lập hoàn toàn cho mọi quyết định phát triển. Cần giữ lại bộ ảnh độc lập mới nếu muốn chứng minh khả năng tổng quát hóa, không chỉ lặp lại trên cùng test.

Audit surface validation ở confidence 0,25, IoU 0,5: TP 349 → 266, FN 146 → 229, FP 194 → 154. Candidate ít dự đoán hơn và bỏ sót nhiều hơn; đây là số đếm theo ngưỡng cố định, không phải recall tự chọn trong báo cáo Ultralytics. Không coi là phân tích lỗi trên ảnh bình thường vì NEU-DET ở đây không có bộ âm tính riêng.

## Sửa trong mã nguồn, chưa gửi lại Kaggle

- Bỏ object dùng audit, nạp checkpoint mới trước training; kiểm tra đầy đủ tên/shape các mục state tương thích kiến trúc train, dừng sớm nếu thiếu.
- Đặt `time=None` để giữ trần epoch; callback riêng đặt cờ dừng khi hết ngân sách thời gian. Thời gian dừng được kiểm tra theo batch và epoch; trainer 8.3.228 có thể hoàn tất phần còn lại của epoch, validation và lưu checkpoint trước khi thoát. Đây không phải timeout cứng cho toàn notebook.
- Gán `warmup_bias_lr=lr0`.
- 9/9 regression test pass trên Ultralytics 8.3.228: dự đoán làm model fuse, nạp lại đầy đủ, từ chối checkpoint fused, ngân sách epoch/thời gian, JSON scalar và entry point. Script standalone/config sau sửa kiểm tra pass.
- Không promote model surface suy giảm; không gửi job mới hoặc thay trọng số app trong lần điều tra này. Anomalies cùng code path có cùng rủi ro; trạng thái mới nhất lúc kiểm tra là RUNNING, chưa có log kết quả cuối để kết luận mức ảnh hưởng cụ thể.

## Nguồn đối chiếu

- Log/args/metrics/audit Kaggle tải về `backend/data/training/refinement/20261221-165537/results/surface`.
- [Ultralytics 8.3.228 Model.train](https://github.com/ultralytics/ultralytics/blob/v8.3.228/ultralytics/engine/model.py): dựng trainer model và nạp từ `self.model`.
- [AutoBackend](https://github.com/ultralytics/ultralytics/blob/v8.3.228/ultralytics/nn/autobackend.py): fuse model in-memory.
- [Trainer](https://github.com/ultralytics/ultralytics/blob/v8.3.228/ultralytics/engine/trainer.py): time mode tính lại epoch; warmup bias LR độc lập.

## Lượt chạy sửa lỗi 20261222-corrected

Theo yêu cầu tiếp theo, chạy lại đúng thử nghiệm cuối từ checkpoint khởi đầu, giữ split, kích thước ảnh, freeze/lr và lấy mẫu. Sửa khởi tạo, giới hạn epoch và bias warmup. Kiểm tra hai checkpoint 499/499 state items và một bước backward/optimizer thật trên bốn ảnh surface train bằng phiên bản 8.3.228. Full trainer cục bộ thiếu matplotlib/scipy, thử cài riêng không thành công do kết nối PyPI; chưa chạy trọn epoch cục bộ. Các regression test đều pass trên phiên bản local và phiên bản Kaggle.

- [Anomalies corrected](https://www.kaggle.com/code/phuoctv123/inspectai-anomalies-final-20261222-corrected): GPU, version 1, QUEUED khi xác nhận.
- [Surface corrected](https://www.kaggle.com/code/phuoctv123/inspectai-surface-final-20261222-corrected): Kaggle từ chối GPU do tối đa hai phiên GPU. Đã gửi version 1 trên CPU, RUNNING khi xác nhận. Có thể lâu hơn; giới hạn tối đa 30 epoch và callback đặt cờ dừng khi vượt 1 giờ train, sau đó hoàn tất epoch/lưu/đánh giá. Cấu hình huấn luyện khác giữ nguyên; CPU/GPU có sai khác số học.

Đã sửa launcher kiểm tra thông báo xác nhận push vì CLI có thể trả exit code 0 trong khi server từ chối. Lưu `jobs.json` và dừng theo dõi sau khi xác nhận. Job anomalies cũ còn RUNNING lúc kiểm tra, không xóa/cancel lịch sử của nó.

Hướng xử lý dữ liệu nếu model sau sửa vẫn chưa đủ: ưu tiên thêm ảnh độc lập có nhãn damage thật, ảnh bình thường cùng loại linh kiện và góc/ánh sáng khác nhau, rà mask rời rạc và bbox. Dành một holdout độc lập mới theo thiết bị/nguồn thu thập, tránh ảnh cùng vật thể xuất hiện ở train và test. Mục tiêu đầu tiên là tăng đa dạng thật cho 2 lớp hiếm, chưa ấn định số mẫu như cam kết độ chính xác. Vẫn giữ QC xác nhận cho bài cuối kỳ.

### Kết quả lượt sửa lỗi

Cả hai notebook COMPLETE. Log đều báo `Fresh training checkpoint: 499/499 compatible state items` và `Transferred 499/499 items from pretrained weights`. Surface 25 epoch, 2.047,53 giây train; anomalies 28 epoch, 608,61 giây train. Không vượt trần 30 epoch. Manifest validation/test khớp baseline; danh sách tên và SHA-256 của anomalies validation/test khớp recovery trước đó. Các JSON/CSV/log đã lưu dưới `backend/data/training/refinement/20261222-corrected/results`.

| Model | Metric test | Checkpoint khởi đầu | Lượt sửa |
|---|---|---:|---:|
| Surface | Precision | 66,90% | 68,77% |
| Surface | Recall | 67,52% | 66,04% |
| Surface | mAP50 | 72,98% | 72,04% |
| Surface | mAP50–95 | 40,47% | 39,43% |
| Anomalies | Precision | 61,66% | 58,21% |
| Anomalies | Recall | 37,44% | 40,14% |
| Anomalies | mAP50 | 40,51% | 42,50% |
| Anomalies | mAP50–95 | 27,16% | 29,54% |

Validation mAP50–95 surface 43,05% → 43,13%; anomalies 25,86% → 27,61%. Cả hai qua gate validation để rà thủ công; chưa triển khai. Surface test tổng vẫn hơi thấp hơn baseline. Anomalies test AP structural_damage tăng 17,72% → 25,42%, connector_damage giảm 19,06% → 14,69%; recall hai lớp lần lượt 33,90% và 40,00%. Audit validation confidence 0,25 cho thấy anomalies FP giảm 51 → 42, TP/FN giữ 28/52; ảnh bình thường có FP giảm 27 → 22 trên 322 ảnh, nhưng số TP lớp structural_damage 1/8 và connector_damage 2/5 giữ nguyên. Với lượng mẫu này, chưa thể khẳng định khả năng nhận diện ổn định. Khuyến nghị giữ surface baseline và rà thủ công candidate anomalies trước khi cập nhật app; không tiếp tục vòng train tự động.
