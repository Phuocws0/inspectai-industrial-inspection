# Cross-Platform AI-Powered Industrial Inspection System

InspectAI là đồ án React Native/Expo cho Android, iOS và Web. Web quản lý và điện thoại dùng chung **một backend FastAPI và PostgreSQL**. Phạm vi AI gồm bề mặt, cấu trúc nhìn thấy, lắp ráp và đầu nối điện.

## Nâng cấp điều hành

Phạm vi enterprise của đồ án là **giao diện chuyên nghiệp và luồng nghiệp vụ đầy đủ, demo local**. Màn nhiệm vụ có KPI, dạng thẻ/bảng/board, tìm kiếm và bộ lọc ưu tiên/nhà máy. Web và điện thoại dùng chung dữ liệu và phân quyền.

Mở **Tasks & management → Operations center** để quản lý nhà máy, SOP có phiên bản, lịch kiểm tra định kỳ và phiên đăng nhập. Xem [WORKSPACE_GUIDE.md](WORKSPACE_GUIDE.md) để demo; [ENTERPRISE_PLAN.md](ENTERPRISE_PLAN.md) ghi tiến độ. Các cấu hình triển khai trong [ENTERPRISE_RUNBOOK.md](ENTERPRISE_RUNBOOK.md) là tài liệu hỗ trợ tùy chọn, không phải điều kiện hoàn thành đồ án local.

## Nâng cấp sản phẩm

Màn **Bảo trì & AI** trong workspace kết nối kiểm định nhiều góc (1–4 ảnh), kiểm tra chất lượng ảnh, hiệu chỉnh/bổ sung lỗi YOLO, phê duyệt, giao sửa chữa và tái kiểm định. Có timeline/risk, dashboard AI/QC, PDF có chữ ký, xuất feedback YOLO/COCO đã duyệt và Demo Center cho bốn nhóm AI.

Backend sử dụng schema PostgreSQL 4. Hướng dẫn chạy local, vận hành và tình trạng kiểm thử native ở [WORKSPACE_GUIDE.md](WORKSPACE_GUIDE.md#9-quy-trình-kiểm-định-và-bảo-trì-nâng-cấp). Kế hoạch và trạng thái 40 đầu việc được ghi trong [PRODUCT_UPGRADE_PLAN.md](PRODUCT_UPGRADE_PLAN.md).

## Luồng sử dụng

Quản lý đăng nhập → đăng ký thiết bị và QR → tạo tài khoản nhân viên → giao nhiệm vụ kèm checklist và hạn → nhân viên chụp/chọn ảnh, chạy YOLO, duyệt từng phát hiện và ký → đồng bộ hồ sơ → quản lý duyệt hoặc yêu cầu kiểm tra lại → nhân viên nhận thông báo trong app.

- Tài khoản: ba vai trò do backend kiểm soát; tạo/sửa/khóa tài khoản, đặt lại và đổi mật khẩu, đăng xuất và thu hồi phiên.
- Thiết bị: mã duy nhất, ảnh, serial, nhà máy/vị trí, sửa, ngừng sử dụng; chỉ xóa đăng ký chưa có lịch sử. Tem QR dùng encoder chuẩn; app có camera scanner, web có tìm mã.
- Nhiệm vụ: giao người thực hiện, nhóm AI, checklist, hướng dẫn, hạn, lọc việc của tôi/chờ duyệt/quá hạn, hủy có lý do. Mẫu số lượng lắp ráp được quản lý cấu hình và cố định theo nhiệm vụ.
- Hồ sơ: kiểm tra QC và chữ ký trước khi lưu; server gán danh tính, chặn sửa bằng chứng đã ký, đồng bộ theo ID không tạo trùng. Duyệt độc lập, không tự duyệt hồ sơ của mình. NCR/CAPA là metadata xử lý riêng có kiểm tra quyền và revision.
- Offline: lưu hồ sơ và hàng đợi theo tài khoản/backend, cache nhiệm vụ, thử đồng bộ lại khi mở app/có mạng và mỗi 15 giây khi app hoạt động. Inference YOLO cần kết nối backend; tác vụ duyệt/quản trị cần mạng.
- Thông báo: giao việc, yêu cầu duyệt, kết quả duyệt/kiểm tra lại, quá hạn; cập nhật trong app, chưa phải push notification của hệ điều hành.

## Chạy dự án

```bash
npm install
python3 -m venv .venv
. .venv/bin/activate
pip install -r backend/fastapi_yolo/requirements.txt
python backend/setup_local.py
docker compose up -d db
npm run backend
# Terminal riêng để chạy lịch/nhắc quá hạn:
npm run worker
```

Mở terminal khác và chạy `npm run web` hoặc `npm start` cho Expo Go. Đọc mã khởi tạo tại `backend/data/workspace.setup-key`, bấm **First-time setup / Check backend** ở màn hình đăng nhập để tạo quản lý đầu tiên. Đây là khóa khởi tạo cục bộ, không phải tài khoản/mật khẩu có sẵn trong mã nguồn.

Để chạy cả API trong Docker: `docker compose up -d --build`. Khi đó lấy setup key bằng `docker compose exec api cat /app/data/workspace.setup-key`. PostgreSQL và dữ liệu API dùng các named volume riêng; không xóa volume nếu muốn giữ dữ liệu.

Điện thoại cần cùng mạng với máy backend và dùng URL LAN, ví dụ `http://192.168.1.20:8000`. `127.0.0.1` trên điện thoại là chính điện thoại. Hướng dẫn chi tiết: [WORKSPACE_GUIDE.md](WORKSPACE_GUIDE.md).

## Kiến trúc hiện tại

```mermaid
flowchart LR
    WEB[Web quản lý] --> API[FastAPI: tài khoản, thiết bị, nhiệm vụ, hồ sơ]
    MOBILE[App Android / iOS] --> API
    API --> PG[(PostgreSQL)]
    API --> YOLO[YOLO11 weights]
    WEB --> CACHE[Cache và hàng đợi riêng theo tài khoản]
    MOBILE --> CACHE
```

`backend/server.mjs` là bản demo Node cũ, chỉ chạy riêng bằng `npm run backend:demo`; không dùng cho workspace có đăng nhập và giao việc. Chức năng AI mô phỏng cũ vẫn được đánh dấu demo. Chức năng nhận diện thật nằm ở **Trained AI inspection** và luồng nhiệm vụ.

## Trained AI Inspection

Open **Trained AI inspection** from the Inspection screen. The four modes use local YOLO11 weights: steel surface defects, structural/visual anomalies, MVTec fastener recognition with a configurable count/region template, and splicing connector anomalies. A successful inference does not create a pass by itself: the inspector reviews findings, confirms the image, signs, then saves and syncs the record.

### Held-out evaluation

| Mode / dataset | Metric | Deployment |
|---|---:|---|
| Surface · rolled steel (NEU-DET, 360 images) | **79.60%** unified mAP50 *(vs 77.37% baseline)* · single `yolo11s@512`: 74.44% Ultralytics mAP50 | Default steel profile (`surface_steel_wbf3`: n@320 + s@512 + m@512, ~261 ms CPU) |
| Surface · expanded S2 (NEU-DET + GC10 + 3CAD, 949 images) | 56.59% mAP50 | Experimental selectable profile |
| Assembly · MVTec Screws (60 images) | 98.39% mAP50 | Component detector and template rules |
| Electrical · PatchCore (4 fixed product lines) | **96.26%** mean Image AUROC · **90.65%** Pixel AUROC | Selectable fixed-line engine (`mpdd_connector` 100.0%, `transistor` 99.9%, `cable` 99.3%, `splicing_connectors` 85.9%, ~176 ms CPU) |
| Structure · PatchCore (7 fixed product lines) | **88.06%** mean Image AUROC · **93.29%** Pixel AUROC | Selectable fixed-line engine (`metal_plate` 100.0%, `metal_nut` 99.9%, `bracket_brown` 96.3%, `bracket_white` 94.6%) |
| Structure · YOLO specialist, product-family scoped test | 32.86% mAP50 | Experimental general detector fallback |
| Electrical · YOLO baseline curated LOCO + MPDD (398 images) | 24.87% mAP50 | Experimental general detector fallback |

> **Metric note:** YOLO `mAP50` (box detection), Steel `WBF3` unified VOC all-point `mAP50` (`predict(conf=0.001, iou=0.6)`), and PatchCore `Image/Pixel AUROC` (unsupervised anomaly detection on fixed product lines trained only on `train/good`) measure different tasks and should only be compared within the same evaluation protocol.

Choose **Surface type → Rolled steel (NEU-DET · WBF3)** or **Aluminum / expanded metals (experimental)** before scanning. If `backend/data/weights/surface_steel_highres/` companion checkpoints (`yolo11s_512_best.pt`, `yolo11m_512_best.pt`) are installed, `surface_profile=steel` automatically fuses all three models via Weighted Boxes Fusion (falling back cleanly to single `surface/best.pt` if absent). For **Structure** and **Electrical**, choose between **PatchCore (fixed product line)** — which renders a JET anomaly heatmap overlay, anomaly score vs calibrated threshold (with `0.85× / 1.00× / 1.15×` sensitivity presets), and localized contour boxes — and the **YOLO11** general detector. All AI findings require independent QC review.

PatchCore and WBF3 serving endpoints: `GET /api/v1/trained/patchcore/categories`, `GET /api/v1/trained/patchcore/samples/{category}`, `POST /api/v1/trained/patchcore/predict`. Training and packaging scripts live in `backend/training/train_patchcore.py`, `backend/training/launch_patchcore.py`, `backend/training/train_surface_steel_highres.py`, and `backend/training/launch_surface_steel_highres.py`.

The approved local demo checkpoints are installed by `python -m backend.training.install_demo_models --install` from the downloaded, SHA-verified artifacts. The structure specialist's checkpoint and metrics were recovered after a Kaggle packaging failure; its full dataset audit was unavailable. Both experimental models have explicit UI warnings.

The LOCO/MPDD experiment converts masks to boxes and creates new disjoint train/validation/test splits; its metrics are not the official unsupervised benchmark scores. Dataset manifests, CSV curves, metrics, training scripts, and Kaggle notebook links are documented in PROJECT_PLAN.md and backend/training/. MVTec assets are for non-commercial research under CC BY-NC-SA 4.0.

Model files are local runtime artifacts under backend/data/weights/ and are excluded from Git. The private Kaggle kernels are inspectai-surface-yolo11-20261221 and inspectai-assembly-yolo11-20261221. To fetch the checkpoints after authenticating the Kaggle CLI:

    python -m pip install kaggle
    python backend/training/download_kaggle_artifacts.py

Start FastAPI from the repository root:

    python3 -m venv .venv
    . .venv/bin/activate
    pip install -r backend/fastapi_yolo/requirements.txt
    uvicorn backend.fastapi_yolo.main:app --host 0.0.0.0 --port 8000

Then start the app with npm run web. Open Trained AI inspection and use Refresh models. For a phone on the same Wi-Fi, set the backend URL in Settings to the computer’s LAN address, such as http://192.168.1.20:8000; 127.0.0.1 on the phone points back to the phone itself.

The model API is GET /api/v1/trained/models, GET /api/v1/trained/samples/{mode}, and POST /api/v1/trained/predict. Missing weights are shown as unavailable and inference returns an error instead of a synthetic result.


## Kiểm tra

```bash
npm run typecheck
npm run lint
npm test
npm run export:web
# Trong Python virtualenv:
pip install -r backend/fastapi_yolo/requirements-dev.txt
python -m playwright install chromium
npm run test:api
npm run test:e2e
```

Bộ E2E workspace tạo database PostgreSQL test có tên riêng, chạy FastAPI tạm và hai phiên trình duyệt độc lập; tự xóa database test sau chạy. `PLAYWRIGHT_CHROMIUM_EXECUTABLE` chọn browser đã cài, `PLAYWRIGHT_PYTHON` chọn môi trường Python có Playwright. Không dùng database ứng dụng làm database test.

[PROJECT_PLAN.md](PROJECT_PLAN.md) ghi tiến độ, giới hạn và bằng chứng kiểm tra. Android/iOS runtime, camera và QR scanner vẫn cần kiểm tra trên thiết bị thật; build bundle và kiểm tra web ở kích thước điện thoại không thay thế bước này.
