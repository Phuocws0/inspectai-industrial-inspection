# Điều tra Surface S1 và S2 ngày 22/12/2026

## Phạm vi

Đo lại trên CPU với Ultralytics 8.3.228, S1 ở 416 px và S2 ở 768 px. Đối chiếu SHA-256 của hai checkpoint với kết quả Kaggle. Ảnh NEU-DET lấy từ split cục bộ, 3CAD và GC10-DET dựng lại theo danh sách đã lưu, khớp SHA-256 ảnh nguồn. Có 653 ảnh validation và 949 ảnh test. Dùng toàn bộ dự đoán của validator để tính AP50. Chỉ dùng ngưỡng confidence 0,25 cho bảng đếm lỗi. Con số trong app có thể khác vì API sử dụng predict với NMS và cách đệm ảnh riêng.

Các phép đo thăm dò dùng lại bộ test đã xem trước đây. Cần một đợt ảnh độc lập mới trước khi kết luận về khả năng tổng quát hóa. Chưa thay trọng số phục vụ, chưa gửi thêm job GPU.

## Vảy cán

- NEU-DET cung cấp toàn bộ 416 box train, 80 box validation, 132 box test. S2 tăng số lần thấy ảnh train, không có mẫu vảy cán độc lập mới. Tỷ lệ diện tích box trung vị so với ảnh lần lượt là 12,0%, 11,0% và 19,4%.
- Trung vị độ sáng trung bình theo ảnh trên thang 0–255 là 130,0 ở train, 132,8 ở validation và 84,5 ở test. Nếu quy ước ảnh tối có trung bình dưới 100 thì số ảnh tối là 23/204, 1/36 và 60/60. Độ tương phản cũng khác.
- Thử riêng 36 ảnh validation có vảy cán, giữ nguyên hình học, nhân cường độ vùng ảnh với 0,6172 (trung vị nhóm tối train chia trung vị train). AP50 của S1 từ 61,21% xuống 59,17%, S2 từ 63,66% xuống 63,04%. Đây là thí nghiệm làm tối có kiểm soát trên ảnh dương tính. Nó không mô phỏng được mọi thay đổi về camera, hình thái hay cách gán nhãn.
- Trên 360 ảnh test NEU, khung đúng của S1/S2 là 79/77. Dự đoán trùng là 10/10, nhầm nền 16/21, khoanh lệch 48/73. Khoanh lệch nghĩa là dự đoán cùng nhãn có IoU cao nhất từ 0,10 đến dưới 0,50. Ví dụ ở `rolled-in_scale_268.jpg`, hai vùng chuẩn lớn nhận sáu dự đoán S2 ở ngưỡng 0,25, năm khung chồng lấn chưa đủ. Không thể xác định từ số đếm rằng toàn bộ chênh lệch AP chỉ do một loại lỗi.
- S2 thay đồng thời kiến trúc, độ phân giải, phép tăng cường và dữ liệu. Không thể quy nguyên nhân cho một thay đổi duy nhất. Khi giữ nguyên checkpoint S2 đã chọn và đổi 768 lên 1024, AP50 validation vảy cán từ 63,48% xuống 42,95%, rỗ từ 53,24% xuống 35,41%.

## Rỗ bề mặt

| Nguồn | Box train / val / test | Diện tích box trung vị trên test | Quy ước |
|---|---:|---:|---|
| NEU-DET | 299 / 46 / 87 | 59,17% | Cụm rỗ trên bề mặt thép |
| GC10-DET | 35 / 8 / 24 | 1,06% | Rolled pit, có thể lồi hoặc lõm do cán |
| 3CAD | 368 / 57 / 31 | 0,142% | Pit, pits, large/small pit, pinhole trên nhôm |

Các số đo trên tính theo nhãn trong từng box, không suy ra nhãn từ tên ảnh. Có 19 ảnh GC10 train và 3 ảnh GC10 validation chứa rỗ. 3CAD dùng Camera Cover/iPad/New iPad để train, Middle Frame/New Middle Frame để validation, PC để test. S2 thêm 703 box rỗ qua crop train, không thêm 703 lỗi độc lập. Xem định nghĩa của [nhóm tác giả GC10-DET](https://www.mdpi.com/1424-8220/20/6/1562) và [nghiên cứu 3CAD](https://arxiv.org/abs/2502.05761).

AP50 gộp xếp hạng mọi dự đoán theo confidence trên tất cả nguồn. Dự đoán sai có điểm cao ở một nguồn có thể đẩy các dự đoán đúng ở nguồn khác xuống dưới. Do đó không thể lấy trung bình có trọng số của AP từng nguồn để giải thích AP gộp.

## Cách kiểm tra không cần huấn luyện

- Ghép hai dự đoán cùng lớp ở IoU ≥ 0,50 theo thứ tự IoU giảm dần, mỗi khung chỉ dùng một lần. Lấy trung bình tọa độ theo confidence, trung bình điểm của hai model, khung đơn lẻ nhận nửa điểm. Đây là biến thể hai model lấy ý tưởng từ [Weighted Boxes Fusion](https://arxiv.org/abs/1910.13302).
- Cách thứ hai giữ nguyên khung S2, nhân điểm với 0,5 + 0,5 × confidence cao nhất của khung S1 cùng lớp và đủ IoU, dùng 0 khi S1 không xác nhận. Cần hiệu chỉnh lại ngưỡng khi triển khai.
- Chọn riêng theo nhãn trên validation. Chỉ đổi từ S2 nếu AP50 gộp tăng ít nhất 1 điểm phần trăm và không nguồn nào có từ 10 box giảm quá 2 điểm. Giữa các lựa chọn đạt điều kiện, dùng AP50 gộp cao nhất. Quy tắc suy luận không đọc tên file, nguồn ảnh hoặc nhãn thật. Đây là quy tắc thăm dò, không thay cổng triển khai.
- Phân loại lỗi theo IoU, tham khảo [TIDE](https://arxiv.org/abs/2008.08115). Các số đếm ở đây không phải phân rã dAP chính thức của TIDE. Bootstrap lấy lại mẫu ảnh trong từng nguồn, dùng cùng ảnh giữa các model, không đo được bất định khi sang một họ sản phẩm mới.

## Kết quả kiểm chứng toàn bộ test (949 ảnh)

| AP50 (%) | S1 | S2 | Ghép khung | Xếp hạng theo đồng thuận | Chính sách theo validation |
|---|---:|---:|---:|---:|---:|
| Crack | 40,05 | 41,51 | 50,69 | 43,95 | 43,95 |
| Inclusion | 63,49 | 67,46 | 68,32 | 68,35 | 67,46 |
| Patch | 91,24 | 92,43 | 93,44 | 92,97 | 92,97 |
| Pitting | 50,48 | 40,46 | 48,03 | 45,99 | 40,46 |
| Rolled scale | 59,02 | 48,21 | 59,59 | 52,72 | 59,59 |
| Scratch | 20,92 | 49,53 | 42,65 | 51,37 | 51,37 |
| mAP50 | 54,20 | 56,60 | 60,46 | 59,22 | 59,30 |

Sai khác nhỏ với JSON Kaggle do tính lại thứ tự/tọa độ dự đoán từ cache cục bộ. Chính sách chọn trên 653 ảnh validation gồm đồng thuận cho crack, patch và scratch, S2 cho inclusion và pitting, ghép khung cho rolled scale. Ghép khung thuần cho điểm trung bình test cao nhất, giảm scratch 6,88 điểm so với S2. Chính sách validation tăng hoặc giữ nguyên cả sáu lớp so với S2 nhưng rỗ vẫn thấp hơn S1. Ghép khung phục hồi phần lớn mức tụt AP rỗ, vẫn còn rất thấp trên 3CAD.

| AP50 rỗ theo nguồn (%) | S1 | S2 | Ghép khung |
|---|---:|---:|---:|
| NEU-DET (87 box) | 75,75 | 74,47 | 77,40 |
| GC10 (24 box) | 45,66 | 32,33 | 44,13 |
| 3CAD (31 box) | 1,46 | 1,76 | 1,34 |

Bootstrap 500 lần trên ảnh test cho khoảng 95% của thay đổi ghép khung so với S2: crack +2,50 tới +14,71 điểm, inclusion -1,66 tới +3,62, patch -1,30 tới +3,74, pitting +3,73 tới +12,04, rolled scale +4,64 tới +17,83, scratch -9,98 tới -4,24. Các khoảng này phản ánh biến thiên khi lấy mẫu ảnh trong các nguồn hiện có.

Tiếp theo nếu ưu tiên ngân sách GPU, xử lý lại quy ước nhãn và kích thước vùng rỗ theo domain bằng CPU, rà các khung vảy cán lớn và khung bị chia nhỏ. Lấy thêm các lỗi cùng loại từ nguồn có xác nhận thực tế, giữ holdout theo vật thể. Fine-tune có giới hạn từ checkpoint sẵn có ở độ phân giải phù hợp từng domain sau khi kiểm thử dữ liệu. So sánh các kỹ thuật trên cùng validation đã định trước, giữ thêm test độc lập cho lần đánh giá cuối. Chỉ 1/6 nhãn đang đạt AP50 ≥ 85% trên test gộp. Chưa thay model đang phục vụ.
 
Kết quả chi tiết, chính sách, lỗi theo từng nguồn và bootstrap lưu ở `backend/data/training/surface-audit/comparison.json`. Script `backend/training/audit_surface_regression.py`, ba unit test ghép khung, đếm lỗi và chọn chính sách đều đạt. Toàn bộ phép đo thực hiện CPU, không sử dụng GPU Kaggle.

## Thử nghiệm CPU tiếp theo và phương án sửa

Thử chia ảnh 3CAD theo ô 640 px chồng lấn 160 px, dùng S2 inference 768 px. Chọn 116 ảnh validation theo quy tắc xác định trước gồm toàn bộ 52 ảnh có rỗ (57 box), 32 ảnh trầy và 32 ảnh bình thường. Dùng cùng predictor và cùng số ảnh cho tất cả lựa chọn. Kết quả chỉ phản ánh pilot validation, chưa phải điểm của toàn bộ 394 ảnh 3CAD validation hoặc test.

| AP50 (%) | Toàn ảnh | Chia ảnh | Toàn ảnh + chia ảnh |
|---|---:|---:|---:|
| Rỗ | 48,63 | 51,21 | 51,33 |
| Trầy xước | 10,56 | 14,14 | 14,79 |

377 ô, 116 ảnh. Ghép thêm ô giúp rỗ +2,70 điểm, trầy +4,23 điểm, tăng số khung rỗ đúng ở confidence 0,25 từ 26 lên 31 và báo nền từ 8 lên 15. Lợi ích nhỏ so với chênh lệch giữa các domain. Chưa đủ căn cứ ưu tiên inference nhiều ô trên toàn ảnh. Script `audit_surface_tiles.py`, kết quả `backend/data/training/surface-audit/tile_validation_pilot.json`.

Thử thay dự đoán vảy cán bằng hợp hình chữ nhật của hai khung liền nhau và tương đồng theo một trục. Hai khoảng cách tối đa 5% và 20% kích cỡ khung. Trên validation NEU, S1+S2 65,57% giảm còn 58,74% và 57,75%. S2 riêng 63,59% giảm còn 52,65% và 55,54%. Giữ cách ghép khung đã đánh giá trước đây.

Hướng huấn luyện tiết kiệm GPU:
- Model thép cán giữ sáu lớp NEU-DET. Ưu tiên crop nguyên ảnh 200 px, kiểm tra nhãn crack/scale theo vùng lớn, bổ sung trường hợp ánh sáng và texture trong train, chọn checkpoint dựa theo validation gốc và đánh giá đủ sáu lớp. Có thể fine-tune 416 px trên CPU Kaggle từ checkpoint NEU sẵn có. Ghép S1/S2 là một baseline cạnh tranh trên cùng holdout.
- Model chi tiết nhôm dùng hai lớp rỗ/trầy xước, 3CAD theo họ sản phẩm đã giữ split. Tách GC10 rolled pit nếu không xác nhận đúng loại rỗ. Sửa quy ước gán nhãn, chọn crop có đủ ngữ cảnh và giữ ảnh tốt thật trong train. Phải đánh giá cả full-frame và tiled inference trên toàn validation. Ưu tiên GPU còn lại cho nhánh này, kế hoạch 30–60 phút fine-tune từ S2 sau khi rà dữ liệu, kiểm tra trần ngân sách và dừng sớm theo validation. Không đảm bảo đạt 85% với lượng dữ liệu hiện tại.
- App chọn loại bề mặt khi kiểm tra hoặc lấy từ hồ sơ thiết bị, backend route model theo đó. Đánh giá theo phạm vi vật liệu và theo cả các nguồn cũ; loại lỗi ngoài phạm vi được ghi rõ. Giữ 949 ảnh test gộp cũ để theo dõi, thêm holdout sản phẩm độc lập cho tuyên bố kết quả cuối. 
- Nguồn tham khảo bổ sung X-SDD là dataset phân loại có nhóm oxide scale, cần bounding box đã xác minh trước khi dùng cho detector. SSP2000 là bề mặt trong ống thép, cần kiểm tra phạm vi, nhãn và giấy phép trước khi gộp. Không tự suy ra bounding box từ tên lớp. [Bài X-SDD](https://www.mdpi.com/2073-8994/13/4/706), [SSP2000](https://github.com/VDT-2048/SRPCNet), [SAHI](https://arxiv.org/abs/2202.06934).

Chưa gửi thêm job GPU, chưa thay model phục vụ.

## Đối chiếu từng vùng rỗ với ảnh và mask gốc 3CAD

Đã kiểm tra cache S2 của 394 ảnh validation và 546 ảnh test trên nhôm. Trong 31 vùng rỗ test Aluminum PC, ở IoU 0,50 và confidence 0,25 có 3 vùng đúng và 88 khung rỗ báo sai. Trong 28 vùng còn lại, 21 vùng không có khung của bất kỳ lớp nào đạt IoU 0,10 kể cả khi lấy hết dự đoán đã lưu (confidence từ 0,001). Bốn vùng có khung rỗ đúng vị trí nhưng điểm thấp, hai vùng có khung rỗ chồng lấn một phần, một vùng được khoanh đúng nhưng gọi là trầy xước (confidence 0,636, IoU 0,659). Cạnh ngắn trung vị của box rỗ trên lưới đầu vào là 24,7 px ở test và 19,2 px ở validation. Kích thước chỉ giải thích được một phần khác biệt.

| Confidence S2 | Rỗ đúng / 31 | Khung rỗ báo sai trên 546 ảnh |
|---|---:|---:|
| 0,25 | 3 | 88 |
| 0,10 | 4 | 113 |
| 0,05 | 5 | 134 |
| 0,001 | 7 | 431 |

Rà trực quan cả 88 khung sai theo thứ tự giảm dần confidence. Ít nhất 49 khung trên 39 ảnh phủ giấy, băng dán hoặc vùng có chữ đánh dấu rõ ràng. Có 48 khung thuộc ảnh có lỗi khác và 1 thuộc ảnh có rỗ. Các ví dụ khác gồm cạnh sáng và khe của chi tiết. Đây là nhận xét thủ công một người, không có nhãn giấy được nguồn xác nhận. Nếu xóa bằng tay đúng 49 khung đã biết sai rồi tính lại, AP50 rỗ 3CAD test từ 1,76% lên 3,63%; 3/31 vùng đúng giữ nguyên. Phép tính giả định này chỉ đo tác động của các báo nhầm đã nhận diện.

Lấy đúng 404 mask gốc của các ảnh có nhãn rỗ (321 train, 52 validation, 31 test), kiểm tra định dạng PNG, quy đổi box sang kích thước mask và đo tỷ lệ pixel mask nằm trong hợp các box đã gán nhãn. Trung vị đạt 96,5%, 97,8% và 96,9% tương ứng. Trong test có hai mask có hai vùng tách biệt đáng kể trong khi annotation chỉ có một box. Kiểm tra hình học không xác minh được bản chất vật lý của từng khuyết tật. Đoạn kiểm tra ảnh gần trùng dùng cùng kích thước và tương quan toàn ảnh >0,99 trên ảnh thu nhỏ 128 px không phát hiện cặp nào trong 31 ảnh test dương tính; ảnh chụp đổi góc hoặc cắt khung có thể thoát phép so sánh này.

Thí nghiệm riêng dùng predictor S2 từng ảnh, so sánh ảnh nguyên với crop tối đa 512×512 đặt vào vị trí nhãn thật cho từng vùng rỗ test. Ở ngưỡng 0,25, bắt đúng 2→3/31, ở ngưỡng 0,001 là 7→11/31. Predictor chạy từng ảnh có cách đệm và hậu xử lý khác validator theo batch. Crop biết trước vị trí chỉ dùng chẩn đoán và bỏ qua mọi vùng ngoài crop, không phải kết quả ứng dụng.

Ưu tiên trước khi dùng GPU là lấy ảnh train có băng dán/chữ, mép sáng và khe, xác nhận đó là nền tại vùng model báo rỗ, giữ nguyên các box lỗi thật trong cùng ảnh. Bổ sung dương tính có rỗ trên cạnh nhôm và vật liệu tương đồng từ vật thể độc lập, xác minh từng vùng với mask. Giữ riêng dữ liệu đã dùng để chẩn đoán test. Với lần fine-tune kiểm soát ngân sách, so sánh AP50, recall rỗ và số báo nhầm trên mỗi ảnh tại cùng ngưỡng, đồng thời đo lại trầy xước. Kết quả chi tiết và mã tái lập ở `backend/data/training/surface-audit/`: `pitting_forensics.json`, `pitting_manual_review.json`, `pitting_oracle_512.json`, `diagnosis-scripts/`. Ảnh đối chiếu gồm `pitting_examples.jpg` và hai bảng toàn bộ FP `pit_fp_1.jpg`, `pit_fp_2.jpg`.

## Chuẩn bị và gửi hai thí nghiệm tách vật liệu

Tái dựng 3CAD train theo manifest ảnh gốc bằng SHA-256 và giữ group split cũ. Script `prepare_surface_specialists.py` sinh hai bộ dữ liệu trong `backend/data/training/surface-specialists/`.

| Dataset | Train gốc | Validation | Test cũ | Tăng cường chỉ train |
|---|---:|---:|---:|---:|
| Thép NEU-DET | 1.223 | 216 | 360 | 408 ảnh gamma/độ sáng/tương phản |
| Nhôm 3CAD | 1.204 | 394 | 546 | 1.217 crop 512/768 px |

Bộ thép loại trùng ảnh đã biết patches_105 và loại hai box giống hoàn toàn trong train (crazing_120, inclusion_62). Giữ nguyên tất cả tọa độ và ảnh holdout gốc. Rà 204 ảnh train mỗi lớp crack/scale theo kích thước và chồng lấn box, xem trực quan 32 ảnh outlier. Nhiều vùng lỗi lan tỏa có ranh giới khó xác định, giữ annotation gốc khi chưa có nhãn chuẩn độc lập.

Bộ nhôm có 368/57/31 box pitting và 608/270/431 box scratch train/val/test. Giữ 1 ảnh test crack ở dạng ngoài phạm vi hai nhãn. 1217 crop detail tạo 702 box pitting, 738 scratch theo giới hạn coverage 70%, giữ đủ anchor. Bộ GC10 gồm 43 ảnh test bổ sung vẫn nằm trong kết quả benchmark cũ, nằm ngoài hai specialist mới do khác phạm vi. 

Rà hard negatives 216 ảnh train phân tầng theo 3 họ sản phẩm và nhãn, thu được 2 đề xuất pitting không giao vùng đã gán nhãn. Thấy dấu trên mép ảnh và đường vạch có thể là lỗi thật nên giữ trạng thái ứng viên, chưa tự gán âm tính. Không dùng ảnh test để làm train. Tìm được nguồn độc lập [Fraunhofer Aluminum Plates Dual Dataset](https://fordatis.fraunhofer.de/handle/fordatis/412), metadata ghi license MIT. Mask semantic class 4 = scratch, 5 = sticker. Chuẩn hóa từng instance theo mask nguồn, giữ 192 ảnh thật theo 8 tấm, cả hai mặt của một tấm trong cùng split. Tấm 0–3 dành cho train (96 ảnh, 256 box scratch, 15 instance sticker trên 8 ảnh); tấm 4–7 giữ riêng test (96 ảnh, 232 box scratch, 20 instance sticker trên 11 ảnh). Thêm 10 crop train có sticker, giữ annotation trầy intersect crop theo coverage. Dữ liệu không có nhãn pitting dương tính, không suy diễn dent/bump thành pitting. Các lỗi khác và sticker được lưu metadata để kiểm tra false positive. S2 trên holdout độc lập 96 ảnh có 100 khung báo rỗ ở conf 0,25, 1 khung nằm trên sticker, AP50 scratch 28,76%. Chỉ AP50 scratch có support, không tính AP50 pitting trên holdout này. Nguồn giúp đánh giá nhầm nền kim loại ngoài 3CAD, dù các sticker ở đây khác giấy đánh dấu Aluminum PC. Lưu tại `surface-specialists/external/fraunhofer-aluminum`. Chưa tìm được bộ pit mới phù hợp có thể tải và xác minh nhãn; cần thêm lỗi rỗ thật từ vật thể độc lập nếu kết quả vẫn thấp.

Kaggle:
- [Steel control](https://www.kaggle.com/code/phuoctv123/inspectai-steel-control-1222) v1 lỗi trước train vì 2 file checkpoint SHA-256 giống hệt nhau. Đã sửa chọn đường dẫn ổn định và gửi v2 CPU thành công; mỗi arm 12 epoch, tối đa 25 phút train (0 giờ GPU). So sánh cùng YOLO11n baseline 320px, seed và số dòng train với phụ mẫu là ảnh gốc lặp đối chứng hoặc 408 ảnh photometric. Nếu thời gian giới hạn khác số epoch thì ghi rõ. Chọn checkpoint trên validation, báo các arm trên cùng test NEU.
- [Aluminum specialist](https://www.kaggle.com/code/phuoctv123/inspectai-aluminum-specialist-1222) v1 đã gửi thành công, dữ liệu private Fraunhofer version 1 READY. Train tối đa 40 phút (trần theo epoch end, chưa bao gồm prep, evaluation và export), max 45 epoch, patience 12. Dùng S2 YOLO11s ở 768, chuyển 2 hàng đầu ra của classification head tương ứng lớp 3 và 5 qua head mới. Kiểm tra shape thực tế 3 nhánh đều pass. Training 1204 ảnh gốc + 1217 ảnh detail + 96 ảnh mới + 10 crop = 2527 dòng. So sánh cùng predictor/size/confidence, AP50, recall@0,25, FP/ảnh trên 394 val và 546 test 3CAD, và holdout mới 96 ảnh Fraunhofer. Chọn checkpoint theo validation, ưu tiên bảo toàn AP từng lớp trong 2 điểm so với baseline trước khi tối đa lớp yếu nhất.
- Dừng theo dõi Kaggle sau khi xác nhận version submit. Chưa thay weights của app; không tốn GPU cho linh kiện. 

## Bổ sung ứng viên pitting sau khi submit Aluminum v1

Script `recover_aluminum_pitting.py` rà 58 ảnh từ các họ train 3CAD từng bị loại do annotation chứa nhiều loại lỗi hoặc nhãn ngoài phạm vi. Chỉ lấy bbox pit/pinhole và scratch có nhãn nguyên bản, kiểm tra pixel mask phủ tối thiểu 10% mỗi bbox mục tiêu và hợp các bbox nguồn phủ tối thiểu 90% mask; lưu tất cả nhãn nguồn. Loại 20 ảnh vì mask không được các bbox bao phủ đủ. Kết quả 38 ảnh mới (37 New Ipad, 1 Ipad), 44 bbox pitting và 3 scratch. Kiểm tra SHA-256 và identity trên toàn manifest 3CAD cũ, kiểm tra tất cả 38 file ảnh/label và tọa độ YOLO. Tăng nguồn 3CAD train định danh từ 321 lên 359 ảnh có pitting và 368 lên 412 bbox (+12,0%) nếu thêm trong lần train kế tiếp. Không bổ sung họ sản phẩm mới. Lưu bộ dữ liệu, audit, manifest và contact sheet trong `surface-specialists/external/3cad-pit-recovery/`. Các ảnh này chưa có trong job Aluminum v1 đã submit.

Khảo sát nguồn độc lập:

| Nguồn | Kết quả xác minh | Quyết định |
|---|---|---|
| [Real-IAD](https://realiad4ad.github.io/Real-IAD/) | Mã AK là pit; bản MMR-AD cho xem 21 ảnh và mask (7 nhóm). Các mẫu gồm nhựa, vỏ pin, vật liệu chưa xác định, khác bề mặt nhôm gia công. | Chưa thêm. |
| [MSDD](https://doi.org/10.57760/sciencedb.10794) | Vật đúc nhôm, nhãn Pockmarks, nhiều kiểu chiếu sáng; bài báo xác nhận pockmarks hiếm. | Ưu tiên xác minh tải ảnh, nhãn và tách theo chi tiết vật lý trước khi dùng. |
| [Tianchi Aluminum Profiles](https://tianchi.aliyun.com/competition/entrance/231682/information) | Nguồn ảnh thanh nhôm có nhãn pit/scratch; chưa xác minh tải được ảnh và annotation từ nguồn chính thức. | Ứng viên nguồn độc lập. |
| [VISION Datasets](https://huggingface.co/datasets/VISION-Workshop/VISION-Datasets) | Nguồn Cylinder có nhãn Porosity theo bài báo; kho HF cần quyền truy cập. | Chờ xác minh vật liệu, ảnh và polygon gốc. |
| [Endoscopic dataset](https://zenodo.org/records/12568603) | Đã tải 302 ảnh RGB lỗ gia công nhôm, ZIP MD5 khớp nguồn, CC BY 4.0, chưa có nhãn bbox; ảnh mẫu cho thấy mặt trong lỗ khoan. | Giữ riêng vì khác góc chụp và chưa có nhãn địa phương. |

Kế hoạch: cần thêm mẫu pitting đã xác minh trên bề mặt/cạnh nhôm từ họ chi tiết ngoài 3CAD; giữ nguyên val/test cũ và chốt một holdout theo chi tiết vật lý khi nguồn mới đủ lớn. Sau khi có kết quả Aluminum v1, quyết định fine-tune có giới hạn từ checkpoint tốt nhất, bổ sung ảnh recovery và nguồn độc lập đạt audit vào train. Đánh giá AP50, recall và FP/ảnh riêng trên aluminum, đồng thời kiểm tra scratch. Không sử dụng GPU hoặc gọi API Kaggle trong đợt khảo sát này.

## Chuẩn bị follow-up pitting và nguồn vít me bi

Tianchi dataset 140666: API công khai trả metadata chính thức và danh sách 5 file. Train sơ loại có 1.228 ảnh lỗi gán nhãn cấp ảnh và 1.018 ảnh bình thường; trang mô tả CC BY-NC 4.0. Endpoint lấy file yêu cầu đăng nhập (`user not login`). Bản vòng sau có bbox theo các bài báo nhưng chưa có ảnh/nhãn tải được. MSDD DOI 10.57760/sciencedb.10794 xác nhận đúng source nhôm đúc; API dataset trả `PERMISSION NO ACCESS`. Hai nguồn này vẫn chờ ảnh/nhãn gốc, không ghi nhận là ảnh đã bổ sung.

Tìm được [BSData](https://github.com/2Obe/BSData), [bài báo nguồn](https://publikationen.bibliothek.kit.edu/1000142507), CC BY-SA 4.0, ảnh công nghiệp thật trên vít me bi. Tải archive revision 7204b28a621733c01cd75899ed9ea27f6ea0b9e3, kiểm tra CRC và Git blob SHA-1 cho mọi ảnh/annotation được sử dụng. 394 ảnh thực có 485 polygon Pitting; 710 ảnh chuỗi thời gian chưa gán polygon được loại. Chuyển polygon thành bbox, kiểm tra kích thước ảnh và tọa độ, lưu polygon gốc trong manifest. Dùng type-2 cho train/validation và giữ toàn bộ type-1 làm test, tách theo 14 vị trí đo của type-2 (11 train, 3 validation). Vì nhiều ảnh là diễn biến theo thời gian của cùng một vị trí, tập train thử giới hạn tối đa 10 ảnh mỗi vị trí.

| BSData | Ảnh | Box rỗ |
|---|---:|---:|
| Train type-2 | 253 | 283 |
| Train giới hạn dưới mẫu | 110 | 123 |
| Validation type-2 | 72 | 74 |
| Test type-1 giữ riêng | 69 | 128 |

Đã xem 16 ảnh mẫu train và kiểm tra cả 394 ảnh/label khớp manifest. S2 trên 72 ảnh validation vô hiệu ở domain này (AP50 = 0%, recall@0,25 = 0/74, 0 FP tại ngưỡng 0,25). Chưa chạy test type-1. Do ảnh vít me bi khác nhôm 3CAD và nhiều ảnh cùng vị trí đo, BSData giữ làm nguồn độc lập cho thử nghiệm pitting trên bộ phận cơ khí, chưa trộn vào specialist nhôm. Chuẩn bị bằng `prepare_bsdata_pitting.py`, dữ liệu tại `surface-specialists/external/bsdata-pitting/`, điểm tại `s2_validation_baseline.json`.

Nhôm follow-up: `prepare_pitting_followup.py` dùng 38 ảnh recovery đã kiểm chứng cùng 195 crop từ các ảnh train gốc/recovery. Crop giữ đầy đủ bbox rỗ mục tiêu, dùng kiểm tra coverage 70% với các lỗi giao crop; tối đa 40 crop nhỏ 384px từ mỗi họ train gốc để tăng tỷ lệ vùng rỗ nhỏ. Các ảnh toàn khung và crop trầy từ v1 đều được giữ trong danh sách.

| Dữ liệu thực tế đưa vào train | Aluminum v1 | Follow-up |
|---|---:|---:|
| Dòng ảnh train | 2.527 | 2.760 |
| Bbox rỗ (bao gồm crop) | 1.070 | 1.337 |
| Bbox trầy (bao gồm crop) | 1.605 | 1.612 |
| Bbox rỗ gốc 3CAD | 368 | 412 |

Tỷ lệ bbox rỗ trong hai lớp tăng từ 40,0% lên 45,3%. Đây là số dữ liệu train, chưa có điểm AP sau thay đổi. Giữ cả 394 val/546 test 3CAD và 96 test Fraunhofer; kiểm thử danh sách và loader ZIP pass. `train_surface_aluminum_specialist.py` hỗ trợ nạp ZIP follow-up nếu mount trong lần train sau, kiểm tra parent thuộc train, hash, lớp/box và số dòng trước khi thêm. File YAML local `surface_aluminum/data_pitting_followup.yaml`, artifact `external/pitting-followup/pitting-followup.zip`. Không ghi đè dataset v1, chưa upload hay submit job mới vì cần kết quả v1 để chọn checkpoint. Không gọi API Kaggle, không tốn thêm GPU trong đợt này.

## Kết quả steel controlled v2 và aluminum specialist v1

Cả hai job đã COMPLETE, tải results_bundle.zip đầy đủ và kiểm tra CRC, SHA-256 checkpoint khớp metrics. Kết quả này thuộc dữ liệu trước khi có follow-up 38 ảnh recovery và 195 crop.

Steel CPU: hai arm đều chạy 9 epoch với cùng 1.631 dòng train, chọn checkpoint theo validation; arm control tốt hơn validation (74,13% mAP50) so với lighting (71,98%). Test NEU 360 ảnh:

| Nhãn | Starting | Control (được chọn) | Lighting |
|---|---:|---:|---:|
| Crack | 45,15 | 43,35 | 46,67 |
| Inclusion | 83,26 | 79,67 | 85,22 |
| Patch | 92,66 | 93,42 | 92,87 |
| Pitting | 81,17 | 77,67 | 78,57 |
| Rolled scale | 55,71 | 57,91 | 51,97 |
| Scratch | 81,13 | 80,39 | 75,47 |
| mAP50 | 73,18 | 72,07 | 71,80 |

Fine-tune control cải thiện validation crack nhưng giảm test crack và mAP50. Lighting có AP50 test crack/inclusion tăng, đồng thời giảm pitting/scale/scratch; không dùng test để đổi phương án chọn checkpoint. Không đạt 85% mọi nhãn.

Aluminum: 15 epoch, cùng predictor 768px; test 3CAD 546 ảnh mAP50 18,51→18,00%, pitting 1,60→2,96%, scratch 35,42→33,03%. Pitting tại conf 0,25 có 2/31 TP ở cả hai, FP 78→32; scratch TP 150→182, FP 87→199. Validation 394 ảnh pitting 31,92→27,14%, scratch 22,83→25,88%, mAP50 27,37→26,51%. Holdout Fraunhofer 96 ảnh: scratch 28,81→58,13%, pitting FP 100→52; không có box pitting thật ở nguồn này để tính AP50. Kết quả mới giúp giảm báo nhầm pit và tăng nhận diện trầy trên Fraunhofer, chưa khắc phục recall thấp của pit trên 3CAD PC. Không đủ căn cứ thay toàn bộ checkpoint phục vụ. Hai bundle lưu ở `expanded-training/exp1222-steel-control/results` và `expanded-training/exp1222-aluminum-specialist/results`. Dừng gọi API sau khi tải, chưa submit thêm GPU.

## Kiểm tra dữ liệu và thử nghiệm CPU sau kết quả Aluminum v1

Tìm được bản mirror [Tianchi Aluminum Profile](https://www.kaggle.com/datasets/weihaoreal/aluminum-profile-surface-defects-data-set), tham chiếu nguồn [Tianchi 140666](https://tianchi.aliyun.com/dataset/140666). Đã tải ZIP 1,77 GiB, đọc đủ 2.065 JPEG thuộc 11 lớp, 54 ảnh nhãn ảnh pitting (起坑), 1.018 ảnh clean. Kho chỉ có ảnh, không có annotation bbox/polygon. 40/13/1 ảnh pitting chụp ngày 05/06/07-09-2018 và clean chụp ngày 11–15-09; khác phiên chụp và có ít biến thể hình học. Xem contact sheet 54 ảnh và một số crop nguyên độ phân giải 2560×1920: ranh giới vùng rỗ không đủ rõ để tạo bbox đúng từ nhãn ảnh. Không tự suy diễn vùng rỗ bằng model. Bản này đủ dùng chẩn đoán image-level, chưa thêm ảnh dương tính vào train YOLO. Tệp nguồn, `pit-index.json`, contact sheet và audit tại `surface-specialists/external/tianchi-source/`.

Script `audit_aluminum_labels.py` đối chiếu toàn bộ 2.144 ảnh 3CAD specialist và 38 recovery, các tọa độ và lớp của bbox target khớp annotation nguồn và manifest. Nhãn pit/pits/large pit/small pit/pinhole được xem là nhóm lỗi rỗ trong nguồn 3CAD; scratch giữ lớp riêng. Không gộp nhãn Tianchi cấp ảnh hay BSData polygon vào bbox nhôm. 175/368 bbox pit train gốc có cạnh ngắn <16px khi letterbox về 768; test PC chỉ 5/31, validation 15/57. Recovery có 3/44 bbox ngắn <16px, còn 223 bbox crop follow-up không có cạnh ngắn <16px. Khác biệt hình thái và vật thể vẫn quan trọng; riêng kích cỡ không giải thích được recall thấp ở PC.

Script `pilot_pitting_cpu.py`: 208 dòng train/arm, cùng checkpoint Aluminum v1 đã verify (2 lớp), 2 epoch CPU, 416 px, freeze 23 lớp feature/neck, chỉ tinh chỉnh Detect. Cả hai arm có 144 ảnh dùng chung, khác 64 dòng (38 full và 26 detail từ follow-up đối với arm dữ liệu mới; arm control khớp họ chi tiết và dạng crop từ train cũ). Không dùng test. Dùng predictor giống nhau ở 768px cho 116 validation 3CAD (57 pit, 36 scratch).

| AP50 validation pilot (%) | Bắt đầu | Control | Follow-up |
|---|---:|---:|---:|
| Pitting | 34,79 | 37,41 | 37,38 |
| Scratch | 27,91 | 29,54 | 27,38 |
| mAP50 | 31,35 | 33,47 | 32,38 |
| Pitting TP/FP @0,25 | 22/20 | 24/22 | 22/18 |

Cả hai checkpoint mới cải thiện AP50 pit so với bắt đầu trên pilot, chưa chứng minh phần dữ liệu mới giúp hơn control. Follow-up giảm 4 FP nhưng mất 2 TP so với control. Không suy ra hiệu quả train đầy đủ từ 2 epoch head-only. Báo cáo `surface-specialists/pitting-cpu-pilot/results.json`, danh sách `plan.json`.

Chẩn đoán Tianchi cấp ảnh qua `audit_tianchi_pitting.py`: ghép 54 pitting với 54 clean có appearance thô gần nhất, xác minh hash và không tự tạo bbox. Dùng max confidence pitting ở mỗi ảnh, cùng input 768. Image-level AUC S2 32,82%, Aluminum v1 55,47%, CPU control 80,01%, CPU follow-up 78,09%; số ảnh pitting được flag tại 0,25 tương ứng 0/54, 0/54, 2/54, 1/54, 0 ảnh clean bị flag cho cả bốn checkpoint. AUC có thể bị ảnh hưởng khác ngày/kiểu profile, không có AP50 bbox ở nguồn này. Không chọn checkpoint theo Tianchi. Chi tiết `tianchi-source/image-level-audit/image_level_metrics.json`. Chưa submit GPU.

Đánh giá lại cả ba checkpoint trên toàn bộ 394 ảnh validation 3CAD (cùng predictor CPU 768px; số điểm local có thể lệch nhẹ số Kaggle vì khác thiết bị). Không chạy test để lựa chọn model.

| AP50 (%) | Bắt đầu (CPU) | Control | Follow-up |
|---|---:|---:|---:|
| Pitting | 25,59 | 29,72 | 31,04 |
| Scratch | 25,71 | 25,34 | 24,10 |
| mAP50 | 25,65 | 27,53 | 27,57 |
| Pitting TP/FP @0,25 | 22/38 | 24/47 | 22/35 |

Follow-up tăng 1,32 điểm AP50 pitting so với control, giảm 12 FP và 2 TP; scratch thấp hơn 1,24 điểm. Chỉ là kết quả chẩn đoán 2 epoch, head-only; chưa đủ căn cứ cho một lượt GPU dài. Cần thêm dương tính pit có bbox/mask từ chi tiết nhôm độc lập để giải quyết recall, và giữ checkpoint mới ở dạng ứng viên. Kết quả `pitting-cpu-pilot/full-validation.json` và có thể tái đánh giá bằng `python -m backend.training.pilot_pitting_cpu --full-validation`. Không thay model phục vụ, không tạo thêm GPU job.
