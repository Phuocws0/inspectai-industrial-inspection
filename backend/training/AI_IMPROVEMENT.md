# Lượt cải thiện AI 21/12/2026

Hai job riêng tư đã gửi lên Kaggle. Chưa thay checkpoint đang phục vụ trong app.

| Job | Notebook | Trạng thái khi gửi |
|---|---|---|
| Cấu trúc và đầu nối | [anomalies improvement](https://www.kaggle.com/code/phuoctv123/inspectai-anomalies-improvement-20261221-1152) | Train xong, ERROR lúc ghi JSON |
| Bề mặt | [surface improvement](https://www.kaggle.com/code/phuoctv123/inspectai-surface-improvement-20261221-1152) | 101 epoch, best epoch 76; ERROR lúc ghi JSON |

## Thay đổi thực nghiệm

- Anomalies: train trước có 1.838 ảnh, chỉ 37 box structural_damage và 26 box connector_damage. Lặp ảnh dương tính tối đa 6 lần, giới hạn số ảnh âm tính bằng số ảnh dương tính gốc; chỉ thao tác trên train. Đây là lấy mẫu lại dữ liệu hiện có, không phải thu thập thêm dữ liệu độc lập.
- Dùng YOLO11s thay YOLO11n, tối đa 120 epoch, early stopping 25 epoch và giới hạn 1,5 giờ huấn luyện mỗi job. AdamW, lr0 0,001, giảm mosaic/scale; tránh đổi màu và lật ảnh không phù hợp với lỗi đầu nối.
- Bề mặt: tăng imgsz từ 320 lên 416; anomalies giữ 640 để đo tác dụng của cân bằng train và model lớn hơn.
- Thành phần linh kiện giữ checkpoint hiện tại, không huấn luyện lại.
- Tái tạo cùng split bằng seed 42 và thuật toán chia hiện tại. Ảnh validation/test không tham gia lấy mẫu lại hay augmentation train. Anomalies xuất split_membership.json kèm SHA-256 để kiểm tra trùng ảnh giữa các split.
- Baseline checkpoint được gắn qua kernel_sources; cả baseline và candidate được đánh giá trên cùng validation split. Candidate xuất kết quả test sau huấn luyện; không dùng test để chọn epoch.

## Kiểm tra sau khi hoàn thành

```bash
kaggle kernels status phuoctv123/inspectai-anomalies-improvement-20261221-1152
kaggle kernels status phuoctv123/inspectai-surface-improvement-20261221-1152
```

Tải artifact sang thư mục riêng, tránh ghi đè backend/data/weights. Đọc validation_comparison.json, metrics.json, dataset_manifest.json, results.csv và balance_audit.json (anomalies). Kiểm tra recall từng lớp, ảnh dự đoán và false positive trên ảnh bình thường. Việc tăng mAP tổng không bảo đảm hai lớp damage tốt hơn. Surface còn cần kiểm tra recall lớp crack.

Chỉ cân nhắc triển khai khi candidate tốt hơn trên validation, không suy giảm nghiêm trọng lớp mục tiêu, và kiểm tra inference/API đạt yêu cầu. Khi cập nhật surface phải đồng bộ imgsz inference theo cấu hình đã đánh giá. Không tự suy ra độ chính xác mới trước khi job hoàn thành.

## Tái tạo job

```bash
python backend/training/launch_improvement.py --push --kaggle /path/to/kaggle
```

Launcher tạo script độc lập, metadata notebook riêng tư và jobs.json dưới backend/data/training/improvement/<timestamp> (đã ignore Git). Hai job của lượt này ở thư mục 20261221-1152. Tài khoản Kaggle đọc qua CLI đã xác thực, không lưu token trong repo.

## Kiểm tra cục bộ trước khi gửi

Cú pháp ba script pass; kiểm tra lấy mẫu lại xác nhận validation/test giữ nguyên, train gốc không bị sửa và tên bản lặp không trùng. Ultralytics cục bộ chấp nhận tham số train mới. Kết quả GPU, metric và chất lượng ảnh thật chờ Kaggle hoàn thành.

## Kiểm tra và phục hồi lỗi

Cả hai script so sánh `candidate.box.map > previous.box.map` trả NumPy boolean, không phải Python bool, nên `json.dumps` lỗi sau khi train và validation đã xong. Đã sửa `validation_improves` chuyển scalar bằng float/bool và thêm `tests/unit/training_serialization_test.py` (pass cho cả hai pipeline và recovery). Checkpoint không mất; model đang phục vụ không bị ảnh hưởng.

Kaggle không cho gắn output kernel ERROR làm input kernel khác. Checkpoint được tải bằng SDK, giữ riêng; surface dùng private recovery archive với cùng split đã kiểm tra manifest, anomalies dùng checkpoint và tái tạo cùng split từ các nguồn gốc. Private dataset ghi nguồn và giữ hạn chế license, không công bố dữ liệu. Lượt phục hồi chỉ chạy đánh giá, không huấn luyện lại.

- [Surface recovery](https://www.kaggle.com/code/phuoctv123/inspectai-surface-recovery-20261221), version 2: COMPLETE. Validation candidate mAP50–95 **41,85%**, baseline **43,05%**; test candidate precision **64,31%**, recall **66,52%**, mAP50 **69,94%**, mAP50–95 **36,35%**. Không thay baseline vì chưa tốt hơn về validation tổng thể. Artifact JSON lưu riêng ở backend/data/training/recovered/surface.
- [Anomalies recovery](https://www.kaggle.com/code/phuoctv123/inspectai-anomalies-recovery-20261221), version 2: **COMPLETE** khi kiểm tra theo yêu cầu tiếp theo. Chỉ đánh giá lại checkpoint, không retrain. Đã tải metric và kiểm tra split; chưa promote vào app.

Lịch sử job gốc vẫn hiện ERROR; kết quả phục hồi nằm ở notebook mới phía trên. Không đổi trạng thái lịch sử thành thành công.

### Lần gửi lại anomalies recovery v2

Log version 1: `ValueError: Expected one candidate and baseline, found 0, 0`.
Script ghép có hai khối `__main__`; lần gọi đầu dùng mặc định `surface` trước khi khối thứ hai thêm `--mode anomalies`. Vì vậy job tìm nhầm loại checkpoint, chưa chạy đánh giá anomalies.

Đã thêm `launch_recovery.py` để bỏ entry point của các nguồn bằng AST và tạo đúng một entry point chọn mode trước khi gọi `main`. Regression test kiểm tra cả surface/anomalies chỉ gọi main một lần với đúng tham số; cùng test JSON scalar, **2/2 pass**.

Tái tạo và gửi lại cùng notebook riêng tư:

```bash
python backend/training/launch_recovery.py --mode anomalies \
  --directory backend/data/training/kaggle-anomalies-recovery \
  --push --kaggle /path/to/kaggle
```

Không có vòng poll hoặc tác vụ theo dõi được tạo. Kaggle tự xử lý hàng đợi; trọng số phục vụ app giữ nguyên.

### Kết quả anomalies recovery v2

Validation cùng split: mAP50–95 baseline **16,11%**, candidate **25,86%**; mAP50 **24,16% → 35,66%**. Candidate thắng chỉ số validation tổng.

| Chỉ số test (398 ảnh) | Baseline đang dùng | Candidate |
|---|---:|---:|
| Precision | 44,88% | 61,66% |
| Recall | 27,42% | 37,44% |
| mAP50 | 24,87% | 40,51% |
| mAP50–95 | 16,21% | 27,16% |
| Structural damage mAP50–95 | 4,68% | 17,72% |
| Connector damage mAP50–95 | 4,32% | 19,06% |

Đối chiếu `(tên ảnh, SHA-256)` xác nhận 398 ảnh validation và 398 ảnh test khớp chính xác lượt huấn luyện improvement. Không có hash ảnh trùng giữa train/validation/test. Manifest số ảnh/box khớp baseline. Artifact và bản tóm tắt lưu riêng ở `backend/data/training/recovered/anomalies`.

Chất lượng vẫn còn hạn chế: test recall chung 37,44%; recall structural damage 35,89%, connector damage 40%; mỗi tập test/validation chỉ có 8 box structural damage và 5 box connector damage. Validation recall structural damage giảm 25% → 20,46%; surface contamination validation mAP50–95 giảm 0,40% → 0%. Vì mẫu ít và kết quả khác nhau theo lớp, chưa xác nhận đạt tiêu chí không suy giảm lớp mục tiêu; cần rà ảnh bỏ sót/false positive và inference/API trước khi thay checkpoint. Không diễn giải mAP50 thành tỷ lệ ảnh nhận diện đúng.

## Lượt refinement tiếp theo — 20261221-142548

Người dùng yêu cầu tiếp tục cải thiện và gửi Kaggle rồi dừng theo dõi. Hai notebook riêng tư đã push version 1 thành công:

| Job | Trạng thái xác nhận sau gửi | Điểm bắt đầu |
|---|---|---|
| [Anomalies refine](https://www.kaggle.com/code/phuoctv123/inspectai-anomalies-refine-20261221-142548) | QUEUED | Checkpoint YOLO11s vừa được recovery v2 đánh giá, gắn từ private recovery dataset |
| [Surface refine](https://www.kaggle.com/code/phuoctv123/inspectai-surface-refine-20261221-142548) | RUNNING | YOLO11n baseline đang phục vụ, không dùng candidate surface kém hơn |

- Fine-tune với AdamW lr0 0,0002, tối đa 80 epoch hoặc 1,5 giờ train mỗi job, patience 20. Thời gian chờ GPU, chuẩn bị dữ liệu và đánh giá không tính trong giới hạn train.
- Anomalies: tăng ảnh từ 640 lên 768, batch 8; lặp mẫu dương tính tối đa 3 lần thay 6, giữ tối đa 2 ảnh bình thường trên mỗi ảnh lỗi duy nhất. Mục tiêu là thử cân bằng bớt cực đoan và giữ chi tiết lỗi nhỏ; chưa có bằng chứng chất lượng sẽ tăng.
- Surface: fine-tune baseline từ 320 lên 416, batch 24, augmentation nhẹ. Không thêm dataset hoặc ảnh độc lập mới.
- Giữ seed 42 và nguyên cách chia validation/test. Chọn best epoch theo validation; xuất metric test để báo cáo, không chọn epoch bằng test.
- So sánh anomalies với checkpoint cải thiện trước (không phải baseline cũ trong app), surface với baseline đang phục vụ. Xuất class recall, class mAP, split/manifest, checkpoint SHA-256 và JSON scalar chuẩn.
- Có đúng một entry point chọn mode trước khi chạy; 5/5 regression test pass, cấu hình Ultralytics kiểm tra cục bộ pass.

Script nguồn: `train_refinement.py`, launcher: `launch_refinement.py`. Metadata/script độc lập/jobs.json ở `backend/data/training/refinement/20261221-142548` (ignored). Có thể tái tạo lượt mới bằng:

```bash
python backend/training/launch_refinement.py --push --kaggle /path/to/kaggle
```

Đã dừng theo dõi sau lần xác nhận trạng thái ban đầu. Không tạo vòng poll, lịch kiểm tra hoặc tự promote; model đang phục vụ giữ nguyên.

## Phân tích lượt refinement và lượt cuối

Hai job refinement COMPLETE. Anomalies: test mAP50 40,51% → 41,03%, nhưng precision 61,66% → 47,01%, recall 37,44% → 35,37%; validation mAP50–95 25,86% → 25,43%. Test AP structural_damage 17,72% → 13,31%, connector_damage 19,06% → 12,67%. Surface: validation mAP50–95 43,05% → 43,81%, nhưng test 40,47% → 37,51%; test recall crack tăng lên 39,75% nhưng scratch AP giảm 42,82% → 34,51%. Không promote cả hai.

CSV surface có 40 epoch, validation tốt nhất epoch 20; train box loss giảm 1,4256 → 0,8235 trong khi val box loss từ mức 1,4980 ở epoch tốt nhất lên 1,5774 cuối lượt. Anomalies có 64 epoch, validation tốt nhất epoch 44; train classification loss cuối 0,2592 so val 2,8066. Đây là dấu hiệu khoảng cách train/validation, không chứng minh một nguyên nhân duy nhất. Thay cùng lúc độ phân giải và tỷ lệ lấy mẫu làm khó phân biệt nguyên nhân. Các lớp damage chỉ có 37/26 box train và 8/5 box test; lặp ảnh không bổ sung thông tin độc lập.

Người dùng yêu cầu một lượt cuối. Chốt trước khi chạy:

- Dùng lại checkpoint anomalies tốt trước refinement và baseline surface đang phục vụ, không tiếp tục checkpoint suy giảm.
- Giữ 640 cho anomalies, 320 cho surface; anomalies phục hồi cách lấy mẫu của checkpoint khởi đầu (lặp tối đa 6, số ảnh bình thường tối đa số ảnh lỗi duy nhất), không đổi validation/test.
- Fine-tune bảo thủ: tối đa 30 epoch hoặc 1 giờ train, patience 8, AdamW lr0 0,00005, freeze 10 tầng đầu, không mosaic/flip, scale 0,05; xuất toàn bộ cấu hình và hash checkpoint.
- Xuất thống kê validation cho cả model khởi đầu và candidate ở confidence 0,1/0,25/0,5: TP/FP/FN theo lớp, ảnh bình thường báo nhầm và danh sách ảnh lỗi. Ghép box cùng lớp theo confidence, IoU ≥ 0,5. Đây là recall theo ngưỡng cố định, khác recall Ultralytics tự chọn điểm vận hành. Không dùng test để chọn ngưỡng.
- Gate validation yêu cầu tăng mAP50–95 và không giảm recall lớp trọng tâm quá 3 điểm phần trăm, AP quá 2 điểm. Gate chỉ đề xuất rà thủ công, không tự triển khai; dữ liệu ít khiến đánh giá vẫn có độ bất định cao.
- 7 regression test pass; kiểm tra entry point/cấu hình Ultralytics pass; smoke test error audit chạy checkpoint thật trên một ảnh validation bằng CPU pass.

Tái tạo bằng `python backend/training/launch_refinement.py --final-trial --push --kaggle /path/to/kaggle`. Đây là lượt thử cuối theo yêu cầu, không tạo tìm kiếm tham số hay tự gửi thêm lượt. Giới hạn 1 giờ chỉ tính train, không tính hàng đợi, chuẩn bị và đánh giá. Sau xác nhận job, dừng theo dõi và giữ model trong app.

Lượt cuối đã gửi thành công version 1, xác nhận cả hai **QUEUED** rồi dừng theo dõi:

- [Anomalies final](https://www.kaggle.com/code/phuoctv123/inspectai-anomalies-final-20261221-165537)
- [Surface final](https://www.kaggle.com/code/phuoctv123/inspectai-surface-final-20261221-165537)

Metadata/script và jobs.json: `backend/data/training/refinement/20261221-165537`.

### Điều tra sau lượt cuối

Surface COMPLETE nhưng giảm chất lượng, anomalies còn RUNNING khi kiểm tra. Đã tìm thấy lỗi pipeline audit dùng predict làm fuse model in-place trước khi train, log chỉ transfer 94/499 state items. Tái hiện đúng 8.3.228 xác nhận trước predict 499/499, sau predict 94/499, nạp lại checkpoint 499/499. Đồng thời `time` ghi đè trần 30 epoch (surface thực tế 108), warmup bias mặc định 0,1 quá lớn so với lr0 0,00005. Đã sửa mã nguồn và kiểm tra 9/9 regression trên phiên bản Kaggle, **chưa gửi lại job**. Phân tích dataset và bằng chứng chi tiết trong [FINAL_RUN_DIAGNOSIS.md](FINAL_RUN_DIAGNOSIS.md).
