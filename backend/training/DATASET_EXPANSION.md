# Mở rộng dữ liệu InspectAI

Mục tiêu là tăng số mẫu thật có annotation ở hai lớp hiếm `structural_damage` và `connector_damage`, đồng thời giữ schema 26 lớp của ứng dụng. Các dataset bổ sung xuất theo YOLO, có nguồn, hash và split riêng. Chưa thay model phục vụ app.

## Nguồn đã kiểm tra

| Nguồn | Quy mô công bố/kiểm kê | Nội dung dùng cho InspectAI | Trạng thái |
|---|---:|---|---|
| [MVTec AD](https://www.mvtec.com/research-teaching/datasets/mvtec-ad) | 5.354 ảnh toàn bộ dataset | Cable, transistor, metal nut; mask → bbox đúng lớp | Ảnh + mask mẫu đã convert pass; Kaggle chuẩn hóa các nhóm đã chọn |
| [GC10-DET](https://github.com/lvxiaoming2019/GC10-DET-Metallic-Surface-Defect-Datasets) | Mirror kiểm kê 2.294 ảnh và 2.300 annotation JSON | Lỗi hở mép, biến dạng, lỗ, nhiễm bẩn; inclusion/pitting cho surface | Ảnh/annotation mẫu đã convert pass; Kaggle chuẩn hóa |
| [CableInspect-AD](https://mila-iqia.github.io/cableinspect-ad/) qua [MMR-AD](https://xcyao00.github.io/MMR-AD/) | 4.798 ảnh gốc, 6.023 annotation lỗi gốc; 2.081 ảnh có bbox đã tuyển trong MMR-AD | Dây đứt, sợi lỏng, biến dạng, móp, hư hỏng dây, nhiễm bẩn | Đã đọc archive và annotation; 9 ảnh thực tế convert pass. Job lấy tối đa 1.020 ảnh từ 3 sợi cáp |
| [CR7-DET](https://zenodo.org/records/14264153) | 4.140 ảnh, 11.020 box công bố | Nguồn bổ sung bề mặt thép (inclusion, pits, linear defects) | Nguồn dự phòng, truy cập Zenodo API timeout; chưa tải ảnh |
| [3CAD](https://github.com/ShuCvlab/3CAD) | 27.039 ảnh, 47 loại lỗi trên 8 nhóm chi tiết | Vỏ và khung nhôm, stator đồng/sắt; có mask lỗi thực tế | Nguồn mở rộng tiềm năng; chưa kiểm tra archive/điều khoản từng lớp |
| [Real-IAD](https://realiad4ad.github.io/Real-IAD/) | Khoảng 150.000 ảnh của 30 nhóm sản phẩm, 5 góc/chi tiết | Biến dạng, hư hỏng, thiếu chi tiết, rỗ, trầy và nhiễm bẩn | Nguồn mở rộng tiềm năng lớn; bản 1024 khoảng 53 GB, cần quyền truy cập dataset gốc và chia theo vật thể |

MVTec AD và CableInspect-AD có license CC BY-NC-SA 4.0, phù hợp phạm vi nghiên cứu phi thương mại của đồ án. CableInspect thuộc dữ liệu gốc của Hydro-Québec/Mila; cần giữ attribution và điều khoản dữ liệu gốc khi dùng bản đóng gói MMR-AD. GC10-DET tác giả cho sử dụng nghiên cứu với trích dẫn, bản Dataset Ninja ghi CC BY 4.0. Lấy mirror có cấu trúc công khai từ Kaggle, lưu nguồn gốc và ghi rõ chuyển đổi nhãn.

## Quy tắc chuyển đổi và chia dữ liệu

- MVTec AD: chỉ lấy label tương ứng trong cable, transistor và metal nut; loại các loại lỗi hỗn hợp/chưa ánh xạ. Bbox từ vùng mask dương tính với tọa độ chuẩn hóa. Ảnh bình thường lấy từ thư mục good.
- GC10-DET: chỉ lấy ảnh nếu tất cả đối tượng được gán nhãn phù hợp với model đích. Không biến đối tượng chưa hỗ trợ thành background. Chia group theo đoạn định danh trong tên ảnh (proxy nguồn/chuỗi, chưa có ID vật thể độc lập chính thức). Bỏ ảnh thiếu/mơ hồ annotation.
- CableInspect: pin revision MMR-AD `99f89fd9308c9c67c7a46c62e1873d9438e1cad0`; kiểm kê archive 12.953.061.009 byte bằng HTTP Range. Tải member cần dùng, kiểm tra CRC ZIP, chuyển bbox normalized và so mask (tối thiểu 70% pixel mask được bao phủ bởi hợp các bbox). Chỉ chọn ảnh có nhãn từ `test/anomaly` và ảnh bình thường từ `good`. Lấy mẫu rải theo danh sách, tối đa 240 ảnh lỗi và 100 ảnh bình thường mỗi cáp; cả Cable_1 chỉ train, Cable_2 chỉ val, Cable_3 chỉ test. Khung hình tương quan nên 1.020 ảnh không đồng nghĩa 1.020 lỗi vật lý độc lập.
- Manifest ghi số ảnh/box từng lớp và nguồn, hash ảnh gốc, group và tập chia; loại hash trùng trong dataset bổ sung. Khi tích hợp với baseline, giữ nguyên các holdout cũ và kiểm tra hash giữa mọi nguồn trước khi train. Báo cáo đánh giá riêng baseline và tập mới để đo khả năng khái quát hóa.

## Job chuẩn hóa

Hai job private, CPU, không huấn luyện YOLO:

- [MVTec AD + GC10-DET](https://www.kaggle.com/code/phuoctv123/inspectai-dataset-expansion-20261222). Đầu ra `expansion/{anomalies,surface}`, `expansion_manifest.json`, `expansion_membership.json`, `sources.json`.
- [CableInspect](https://www.kaggle.com/code/phuoctv123/inspectai-cableinspect-expansion-20261222). Đầu ra `cableinspect/images`, `labels`, `manifest.json`, `membership.json`, `data.yaml`.

Script nguồn `prepare_expansion.py` và `prepare_cableinspect.py`; metadata/script upload nằm dưới `backend/data/training/expansion`. Hai job đã RUNNING khi xác nhận. Thống kê thực tế cần đọc manifest khi Kaggle hoàn thành; các quy mô ở bảng là tổng nguồn hoặc giới hạn lấy mẫu, không phải số ảnh đã bổ sung thành công.

### Kết quả thực tế đã tải từ Kaggle

Cả hai job version 1 **COMPLETE**. MVTec AD 933 ảnh; GC10-DET 1.050 ảnh (853 anomalies, 197 surface); CableInspect 1.017/1.020 ảnh chọn, loại ba ảnh do mask/box không khớp ngưỡng 70%. Tổng **3.000 ảnh bổ sung** gồm 1.669 train, 715 validation, 616 test. 2.803 ảnh thuộc anomalies, 197 ảnh surface.

| Hạng mục | Base train | Bổ sung train | Sau khi ghép (dự kiến) |
|---|---:|---:|---:|
| Ảnh anomalies | 1.838 | 1.558 | 3.396 |
| Box structural_damage | 37 | 349 | 386 |
| Box connector_damage | 26 | 356 | 382 |
| Ảnh surface | 1.224 | 111 | 1.335 |
| Box surface_inclusion | 725 | 154 | 879 |
| Box surface_pitting | 299 | 35 | 334 |

Đã đối chiếu manifest và SHA-256 từ cả hai job với hash ảnh gốc. Không có hash giữa các tập của nguồn bổ sung, không trùng hash với baseline tương ứng, group của nguồn bổ sung không chia qua nhiều split. Baseline surface có một cặp ảnh trùng cùng tập train (`patches_101.jpg`, `patches_105.jpg`); cần xử lý khi dùng strict merge, không phải ảnh mới hoặc leakage giữa split. Manifest đã tải tại `backend/data/training/expansion/results`. Tất cả số liệu trên là dữ liệu, chưa có kết quả huấn luyện từ tập mới. Phải xử lý khác biệt domain: GC10 là biến dạng thép tấm; CableInspect là dây dẫn và nhiều frame trên 3 dây, không tự động đại diện mọi đầu nối công nghiệp.

## Ghép dữ liệu sau khi job xuất kết quả

`merge_expansion.py --base <dataset-goc> --supplement <thu-muc-bo-sung> --output <thu-muc-manifest>` chấp nhận nhiều `--supplement`. Base phải là dataset gốc chưa oversampling; script kiểm tra class order, label, hash ảnh nguyên bản khi producer có manifest và hash ảnh đầu ra, từ chối duplicate, tạo `combined.yaml`, `original_holdout.yaml` và `supplemental_holdout.yaml` nếu đủ split. Đã kiểm thử trên 11 ảnh thực từ ba nguồn bổ sung và xác nhận chặn dữ liệu trùng. Khi huấn luyện, dùng `combined.yaml`, đánh giá cả hai holdout riêng.

## Lượt mở rộng tiếp theo: 3CAD

Đã xác minh archive công khai `3cad.zip` (2.006.441.879 byte) của MMR-AD ở revision trên có 8 nhóm vật thể và 5.022 ảnh anomaly có bbox. Đọc đủ annotation trực tiếp bằng HTTP Range. Các loại nhãn phù hợp bao gồm hư hỏng, móp, biến dạng, gãy của khung/vỏ nhôm, biến dạng/gãy stator sắt, hư hỏng dây ở stator đồng, vết bẩn, rỗ và trầy xước. Copper_Stator chỉ dùng nhãn hư hỏng rõ ràng từ nhóm `wire_damage` cho lớp `connector_damage`; đây là phần dây quấn động cơ, không phải kiểm thử toàn bộ loại giắc cắm.

| Nhóm | Train | Validation | Test | Tổng chọn |
|---|---:|---:|---:|---:|
| Anomalies | 2.757 | 531 | 479 | 3.767 |
| Surface | 1.227 | 397 | 549 | 2.173 |
| Tổng | 3.984 | 928 | 1.028 | 5.940 |

Số liệu trên là danh sách ảnh chọn trước kiểm tra mask/hash, có cả ảnh bình thường. Loại 769 ảnh annotation không phù hợp/hỗn hợp. Chia theo cả nhóm sản phẩm: camera cover, iPad và new iPad, hai stator ở train; middle frame và new middle frame ở validation; aluminum PC ở test. Không khẳng định test có stator mới; holdout stator cần thêm thiết bị độc lập sau này. Giữ nguồn dữ liệu ảnh gốc 3CAD và annotation MMR-AD; 3CAD repo công bố cho cộng đồng nghiên cứu, chưa thấy điều khoản license ảnh độc lập rõ hơn. Chỉ dùng job private cho đồ án, giữ nguồn gốc và không phân phối công khai dữ liệu dẫn xuất.

`prepare_3cad.py` kiểm tra bbox-mask coverage 70%, loại ảnh trùng SHA-256, không đưa ảnh thiếu nhãn hay nhãn ngoài mapping thành negative. Kiểm thử 14 ảnh lỗi thật lấy chọn lọc từ archive, đủ 14 qua kiểm tra. Job [3CAD Expansion](https://www.kaggle.com/code/phuoctv123/inspectai-3cad-expansion-20261222) version 1 đã được gửi thành công, RUNNING khi xác nhận. CPU chuẩn hóa, không train. Đầu ra `3cad_expansion/{anomalies,surface}`, `manifest.json`, `expansion_membership.json`; metadata tại `backend/data/training/expansion/kaggle-3cad`. Cần đợi manifest thực tế để xác nhận số lượng cuối và kiểm tra trùng với các nguồn trước đó.

Nguồn tiếp theo cho việc mở rộng phạm vi: [Real-IAD](https://huggingface.co/datasets/Real-IAD/Real-IAD) cần người dùng đăng nhập/xin quyền Hugging Face (gated auto, CC BY-NC-SA 4.0, không có credential cục bộ); [MANTA](https://arxiv.org/abs/2412.04867) có các nhóm điện tử và cơ khí như Type-C, vít, ảnh 5 góc; [PCAD](https://github.com/tmdt-buw/pcad-dataset) có 1.440 ảnh bình thường, 4.744 ảnh lỗi thiếu/đổi linh kiện của thiết bị điều khiển điện, nhiều góc cùng sản phẩm. Hai nguồn sau chưa tải/ánh xạ nhãn, cần kiểm tra điều khoản và cách tách theo vật thể trước khi ghép.

### Sửa lỗi 3CAD version 1

Kaggle v1 đã tải hoàn chỉnh archive 2 GB, chọn 5.940 ảnh và xử lý trên 2.500 ảnh rồi dừng vì `PIL.UnidentifiedImageError` khi mở file ảnh. Log không ghi tên ảnh cụ thể. Đã xử lý ngoại lệ đọc ảnh/mask từng mẫu, ghi tên member và kiểu lỗi trong `invalid_files`, encode JPEG trong bộ nhớ trước khi ghi ảnh để tránh ảnh hỏng một phần. File lỗi bị loại, không nhân bản hoặc tạo nhãn giả. Regression từ mẫu 14 ảnh thật với 1 ảnh và 1 mask cố ý làm hỏng: bỏ đúng hai mẫu và giữ 12 ảnh hợp lệ, xuất manifest thành công. Đã gửi version 2 cùng notebook trên Kaggle, chưa có kết quả chuẩn hóa cuối.

### Kết quả 3CAD version 2

**COMPLETE**. Từ 5.940 ảnh chọn trước lọc, chấp nhận 5.820 ảnh (3.676 anomalies, 2.144 surface). Loại 31 ảnh trùng raw hash, 88 ảnh không đạt mask/box alignment và 1 ảnh hỏng `3cad/Copper_Stator/test/wire_damage/000187.png`; 769 ảnh annotation không phù hợp được loại trước khi chọn. Manifest và membership đã tải tại `backend/data/training/expansion/results/3cad`.

Tổng hai lượt mở rộng: 8.820 ảnh mới duy nhất (5.550 train, 1.633 validation, 1.637 test). Trùng SHA-256 giữa 3CAD với lượt trước và baseline tương ứng: 0. Group sản phẩm 3CAD thuộc đúng một split. Kết quả có thể ghép sau khi xử lý cặp duplicate train gốc NEU-DET.

| Hạng mục train | Base | Sau lượt 1 | Sau lượt 2 nếu ghép |
|---|---:|---:|---:|
| Anomalies (ảnh) | 1.838 | 3.396 | 6.073 |
| Structural damage (box) | 37 | 386 | 2.229 |
| Connector damage (box) | 26 | 382 | 1.191 |
| Surface (ảnh) | 1.224 | 1.335 | 2.539 |

Box connector mới từ 3CAD là hư hỏng dây quấn stator đồng (ở train), không chứng minh đã mở rộng độc lập số loại giắc cắm hoặc có stator holdout. Chưa train hoặc cập nhật model bằng tập mở rộng. Đánh giá trên holdout cũ và dữ liệu ngoài nguồn cần thực hiện trước khi chọn model mới.

## Mở rộng tập trung vào đầu nối và lắp ráp

Đã đọc archive gốc [PCAD](https://github.com/tmdt-buw/pcad-dataset) 3.913.423.718 byte từ Google Drive chính thức bằng HTTP Range; kiểm kê 4.526 ảnh lỗi có mask và 1.440 ảnh normal trong archive này. Bám theo bảng loại lỗi trong [paper PCAD](https://openaccess.thecvf.com/content/WACV2025W/ASTAD/papers/Maack_PCAD_A_Real-World_Dataset_for_6D_Pose_Industrial_Anomaly_Detection_WACVW_2025_paper.pdf): các defect thiếu connector/clipper/rail → `missing_component`; trao đổi rail → `incorrect_assembly`. Mask đổi rail có thể có nhiều thành phần rời, lấy bounding box theo thành phần liên thông. Bỏ mask rỗng/ảnh hỏng. Lấy tối đa 128 góc mỗi loại lỗi, 96 góc normal mỗi product; bus coppler gray/green train, switch 8/16 port validation, router test. Chia ở cấp họ thiết bị, không tách nhiều góc của cùng assembly qua train/test. Chỉ nhóm bus có lỗi exchange, nên không có test exchange độc lập từ PCAD; phải đánh giá nhóm đó cùng holdout khác.

[MANTA](https://grainnet.github.io/MANTA.html) qua archive MMR-AD 53.367.262.170 byte (revision đã pin) có dữ liệu từng góc riêng. Chỉ tải member cần dùng qua Range, không tải toàn bộ archive. Chọn Type-C, terminal, wire cap, block/power inductor, LED pad và LED. Chỉ ánh xạ nhãn rõ ràng về hư hỏng connector, cấu trúc, thiếu chi tiết, sai lắp, nhiễm bẩn; bỏ nhãn không tương ứng và kiểm tra bbox-mask coverage ≥70%. Chia theo ID vật thể (mọi view1–view5 cùng split), lấy một góc normal mỗi vật thể. Giữ nguồn gốc MANTA, PCAD và MMR-AD; thử nghiệm private phi thương mại, không công bố lại ảnh. Số góc chụp khác nhau không phải số vật thể độc lập.

| Nguồn | Train | Val | Test | Tổng chọn trước lọc |
|---|---:|---:|---:|---:|
| PCAD | 1.472 | 704 | 608 | 2.784 |
| MANTA | 1.535 | 327 | 371 | 2.233 |
| Tổng | 3.007 | 1.031 | 979 | 5.017 |

Kiểm thử trên ảnh/mask thật: PCAD 12/12 ảnh đạt, bao gồm box thiếu/thay đổi vị trí; MANTA 16/16, gồm hỏng connector, sai lắp, thiếu chi tiết, hỏng cấu trúc và nhiễm bẩn. Script `prepare_connector_assembly.py` xử lý lỗi mỗi ảnh và từ chối trùng hash, tái sử dụng HTTP Range reader đã kiểm chứng. Hai job CPU private version 1 [PCAD](https://www.kaggle.com/code/phuoctv123/inspectai-pcad-expansion-20261222) và [MANTA](https://www.kaggle.com/code/phuoctv123/inspectai-manta-expansion-20261222) hoàn tất. Đầu ra thư mục `pcad` hoặc `manta`, `manifest.json`, `membership.json`, `data.yaml`.

### Kết quả PCAD + MANTA

Cả hai COMPLETE. PCAD 2.784/2.784 ảnh hợp lệ, MANTA 1.668/2.233 ảnh chọn hợp lệ; loại 5 do lệch mask/box và 560 do `OSError` tải/đọc member. MANTA có 215 ảnh nhãn không phù hợp đã bỏ trước bước chọn. Tổng hai nguồn thêm 4.452 ảnh, 2.617 train, 927 validation, 908 test. Cộng các nguồn trước: **13.272 ảnh bổ sung duy nhất**, 8.167 train, 2.560 validation, 2.545 test. Hash giữa các nguồn và baseline không trùng; nhóm vật thể/họ sản phẩm không trải qua nhiều split.

| Hạng mục train | Base | Sau khi ghép các nguồn đã hoàn thành |
|---|---:|---:|
| Ảnh nhóm anomalies | 1.838 | 9.077 |
| Box structural_damage | 37 | 2.661 |
| Box connector_damage | 26 | 1.706 |
| Box missing_component | 50 | 886 |
| Box incorrect_assembly | 85 | 1.183 |
| Ảnh surface | 1.224 | 2.539 |

MANTA recovery hoàn tất: đã xử lý đúng 560 member `OSError` trong job [MANTA recovery](https://www.kaggle.com/code/phuoctv123/inspectai-manta-recovery-20261222), phục hồi 559 ảnh; một LED pad khác không giải mã được (`UnidentifiedImageError`). Trong 559 ảnh có 387 train, 102 validation, 70 test. Tất cả member lỗi ban đầu đều được tính đúng một lần giữa ảnh phục hồi và ảnh bị loại; không trùng SHA-256 với MANTA cũ hoặc các nguồn bổ sung khác. 35 group vật thể giao với MANTA cũ đều giữ nguyên split. Các ảnh mới bổ sung 240 box structural_damage, 22 missing_component, 2 incorrect_assembly và 34 surface_contamination cho train; không thêm box connector_damage. Nguồn là LED/LED pad/inductor, nên lượt khôi phục này tăng dữ liệu lỗi cấu trúc và bề mặt, chưa giải quyết thiếu dữ liệu đầu nối.

Tổng các nguồn bổ sung hiện tại là **13.831 ảnh duy nhất**: 8.554 train, 2.662 validation, 2.615 test. Khi ghép vào train anomalies có 9.077 ảnh; box structural_damage 2.661, connector_damage 1.706, missing_component 886 và incorrect_assembly 1.183. Manifest recovery lưu tại `backend/data/training/expansion/results/manta-recovery/`. Dữ liệu đã chuẩn bị, chưa train checkpoint mới và chưa thay model trong app.

## Huấn luyện với toàn bộ dữ liệu mở rộng

Ngày 22/12/2026, cấu hình hai GPU job riêng, có kiểm tra class mapping, hash ảnh, group split và tổng ảnh theo manifest trước train. Job anomalies dùng toàn bộ sáu notebook đầu ra mở rộng và hai dataset baseline; job surface dùng hai notebook mở rộng tương ứng và NEU-DET. Xử lý một cặp ảnh NEU-DET cùng hash trong train với annotation hơi khác nhau bằng cách giữ `patches_101.jpg` (không sửa test). Kiểm thử trực tiếp 1.800 ảnh NEU-DET cục bộ cho ra 1.223 train, 216 val, 360 test trước khi thêm dữ liệu mới.

| Mode | Train unique | Validation | Test | Kaggle |
|---|---:|---:|---:|---|
| Anomalies | 9.077 | 2.623 | 2.424 | [Anomaly expanded](https://www.kaggle.com/code/phuoctv123/inspectai-anomaly-exp1222-a1) |
| Surface | 2.538 | 653 | 949 | [Surface expanded](https://www.kaggle.com/code/phuoctv123/inspectai-surface-exp1222-s1) |

Mục tiêu AP50 ≥ 0,85 cho từng nhãn, không suy ra từ điểm trung bình hoặc confidence. Có checkpoint khởi tạo từ lượt train trước, oversampling train có giới hạn cho extra/wrong_component; checkpoint được chọn theo metric per-class trên validation. Mỗi job đánh giá test kết hợp, test baseline và test bổ sung riêng. Job surface đánh giá lại checkpoint linh kiện trên holdout MVTec Screws. Ngân sách tối đa vòng này 5 giờ train anomalies, 3 giờ train surface. Bộ monitor giãn ít nhất 300 giây giữa mọi thao tác với Kaggle, tải một ZIP duy nhất mỗi job thành công. AP50 85% cho mọi nhãn là mục tiêu thực nghiệm; các lớp extra/wrong_component vẫn ít dữ liệu độc lập (40/99 box train trước oversampling), cần xem kết quả để quyết định vòng cải tiến. Chưa cập nhật checkpoint ứng dụng.

- Theo yêu cầu mới của người dùng, đã dừng monitor cục bộ sau khi cả hai job được Kaggle xác nhận submit version 1. Giữ job Kaggle tiếp tục chạy, chưa truy vấn trạng thái hoặc tải kết quả tiếp. Người dùng sẽ báo khi train hoàn tất.

- 22/12/2026: kiểm tra job expanded: anomalies v1 RUNNING; surface v1 COMPLETE, 77 epoch, xác nhận đủ train/val/test 2.538/653/949, tải ZIP và kiểm tra hash best.pt pass. mAP50 validation ghép 29,76% → 51,74%; test ghép 54,20%, mAP50–95 27,39%, test gốc NEU-DET 71,07%, test bổ sung 11,32%. AP50 từng lớp test ghép: crack 40,05%, inclusion 63,49%, patch 91,24%, pitting 50,49%, rolled-in scale 59,02%, scratch 20,92%. Scratch test gốc 84,1%, bổ sung 6,6%, cho thấy khác biệt domain nghiêm trọng; chưa đạt target, chưa thay model. MVTec Screws đánh giá lại mAP50 98,39%, 13/13 lớp AP50 ≥85% (95,6–99,5%). Job output tại `backend/data/training/expanded-training/exp1222-s1/results/`. Dừng theo dõi theo yêu cầu, chưa submit thêm lượt train.

### Surface repair v2 (22/12/2026)

Vòng S1 làm rõ domain shift: scratch AP50 gốc 84,1% nhưng bổ sung 6,6%; 3CAD train thuộc Camera Cover/iPad/New iPad, validation thuộc hai Middle Frame, test thuộc PC. Kiểm tra ảnh thật 3CAD 1024px cho thấy hộp lỗi pitting 18,3 × 25,1px bị thu còn 7,4 × 10,2px khi dùng input 416. Nhãn crack/rolled scale không có thêm box train từ 3CAD/GC10 nên cần duy trì độ phủ NEU-DET.

Đã gửi private GPU job [Surface Exp1222 S2](https://www.kaggle.com/code/phuoctv123/inspectai-surface-exp1222-s2), Kaggle xác nhận version 1 và không báo input invalid. Giữ 2.538/653/949 ảnh gốc+nguồn mở rộng theo split S1. Warm start YOLO11s (9,43 triệu tham số, 499 state items tương thích), input train 768, 120 epoch tối đa/3,5 giờ, batch 12. Bổ sung crop detail 512/768px từ train 3CAD và MVTec scratch, kiểm tra toàn bộ box giao crop và bỏ crop cắt phần lớn lỗi; dùng thêm ảnh normal. MVTec AD metal_nut/scratch, screw/scratch_head và scratch_neck lấy từ mask gốc, dành 20% trong từng folder làm validation độc lập, kiểm tra hash toàn bộ tập cũ; số mẫu thực tế chờ audit. Lặp train NEU crack/rolled scale có giới hạn. Chọn checkpoint và resolution 768/1024 theo AP50 thấp nhất giữa lớp/nguồn có đủ support trên validation cũ và so với S1 (kể cả 416px). Test gốc và test mở rộng giữ đúng split; báo thêm validation metal scratch. Script `train_surface_expanded_repair.py`; kiểm thử crop trên ba ảnh 3CAD thật sinh sáu crop hợp lệ, kiểm thử clipping và mask/split bằng fixture dụng ý, guard nạp trọng số 499/499 pass. Chưa có kết quả S2, chưa promote. Theo yêu cầu, dừng gọi API sau khi submit.

- 22/12/2026: Anomalies A1 COMPLETE, 61 epoch, 9.077/2.623/2.424 ảnh unique train/val/test. Checkpoint ZIP đã tải và kiểm tra hash. mAP50 validation trước/sau 14,96% → 26,99%; test combined 22,92%, AP50–95 13,81%; test gốc 27,97%, test bổ sung 15,87%. AP50 combined: missing 3,45%, extra 17,17%, wrong 25,53%, incorrect assembly 38,27%, structural 17,98%, connector 24,49%, contamination 33,52%. Missing_component test tập bổ sung 3,1% (533 box), dấu hiệu domain shift giữa họ thiết bị PCAD train/test, chưa có kết quả ablation nhân quả. Chưa promote. Surface S2 v1 ERROR trước train do StopIteration tìm `surface-recovery.zip` dù dữ liệu đã chuẩn bị thành công: 2.538 train unique ban đầu +108 ảnh MVTec mới +1.713 crop +408 lặp train NEU =4.767 dòng train. 27 ảnh MVTec validation độc lập. Đã sửa loader hỗ trợ ZIP và checkpoint giải nén với SHA-256 xác nhận, dùng COCO YOLO11s làm fallback nếu không có artifact. Kiểm thử cả hai layout và trường hợp vắng file thành công.

- Surface S2 version 2 đã được Kaggle xác nhận submit sau bản sửa loader, input valid. Dừng theo dõi theo yêu cầu; chưa có kết quả huấn luyện S2.

## Anomalies specialist experiment — tiết kiệm GPU

Job [InspectAI Anomaly Specialists 1222](https://www.kaggle.com/code/phuoctv123/inspectai-anomaly-specialists-1222) version 1 đã được Kaggle xác nhận submit, input hợp lệ. Dựng hai detector chuyên biệt từ checkpoint A1 đã kiểm tra, tương thích 493/499 state items khi đổi head sang hai lớp. `train_anomaly_specialists.py` dựng lại đúng tổng 9.077/2.623/2.424 ảnh của A1, phân scope theo thông tin nguồn và họ thiết bị trong membership (không lấy dự đoán để route). Structure nhận MPDD, GC10, vỏ/khung/chi tiết 3CAD trừ stator đồng, nhóm MANTA cơ khí/linh kiện phù hợp; electrical nhận splicing connectors, cable/transistor, CableInspect, stator đồng và Type-C/terminal/wire cap MANTA. Các ảnh positive của target physical damage vẫn được giữ; giữ cả các ảnh normal/hư hỏng khác đã gán nhãn trong scope. PCAD dành cho kiểm tra logic lắp ráp, không đưa lượng lớn ảnh thiếu/đổi linh kiện thành nền cho model vật lý. Giới hạn negatives chỉ trong train, cân bằng lớp ít hơn bằng sampling, giữ nguyên các holdout trong scope; chọn checkpoint trên validation theo AP50 yếu nhất. So sánh với A1 trên đúng danh sách ảnh holdout tương ứng. Mỗi model 40 phút train, tối đa 45 epoch, batch 8, input 640, dùng một job GPU. Session timeout 150 phút gồm prep/đánh giá. Chưa có metric. Không suy diễn score scope mới là cải thiện trên toàn bộ test A1. Assembly dùng detector linh kiện đã đạt mục tiêu và rule theo mẫu; hiện hỗ trợ 13 loại fastener, không có benchmark AP50 cho lỗi logic trên mọi thiết bị PCAD.

- 22/12/2026: Surface S2 v2 COMPLETE, 92 epoch, verified YOLO11s warm start, input 768, checkpoint ZIP/hash pass. Test combined S1→S2 mAP50 54,20→56,59%, AP50–95 27,39→28,43%; val combined 51,74→57,69%; test gốc 71,07→69,93%, test bổ sung 11,32→19,08%. AP50 từng nhãn combined: crack 40,05→41,51%, inclusion 63,49→67,46%, patch 91,24→92,43%, pitting 50,49→40,43%, rolled scale 59,02→48,21%, scratch 20,92→49,51% (scratch bổ sung 6,64→39,76%). 4/6 lớp tăng, 2/6 giảm, chỉ patch đạt 85%. MVTec scratch validation mới AP50 69,59% (15 box). Chưa đạt mục tiêu, chưa promote. Anomalies Specialists v1 RUNNING lúc kiểm tra, chưa có metric cuối. Đã tải output Surface, dừng kiểm tra API.

- Audit CPU S1/S2 toàn bộ tập test gộp 949 ảnh (653 validation): ghép dự đoán cùng lớp đạt mAP50 60,46%, phương án chọn theo từng nhãn trên validation đạt 59,30%. Rỗ bề mặt theo NEU/GC10/3CAD có kích thước box trung vị rất khác (59,17%/1,06%/0,142% diện tích ảnh), AP50 S2 lần lượt 74,47%/32,33%/1,76%. Vảy cán có domain shift độ sáng và kích thước box, S2 có 73 khung lệch so với 48 của S1 trên NEU test ở confidence 0,25. Chi tiết phương pháp, kết quả từng nhãn và giới hạn ở `SURFACE_REGRESSION.md`. Chưa promote hoặc gửi job GPU mới.

- Anomaly Specialists v1: training/test hoàn tất 27 epoch structure và 16 epoch electrical. Kaggle báo lỗi export cuối vì dataset audit của structure đã bị xóa trước khi xây lại ZIP. Khôi phục cả hai best.pt qua partial ZIP và file riêng, SHA-256 đều khớp JSON metric trong log, chưa khôi phục đủ file audit. Trên test cùng scope, structure tăng mAP50 28,10→32,86% (damage 20,50→25,58%, contamination 35,70→40,15%); electrical giảm 28,82→27,16% (connector 25,63→24,19%, contamination 32,00→30,13%). Tất cả thấp hơn 85%. Chỉnh packager giữ các file audit tới khi ZIP hoàn tất và chỉ thay artifact sau khi ghi thành công. Cả hai checkpoint thuộc `recovered-artifacts/`, metric đã trích từ log ở `log-results/`; không trộn điểm giữa scope khác nhau. Chưa gửi job mới hoặc cập nhật weights phục vụ.
