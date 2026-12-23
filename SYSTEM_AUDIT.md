# Audit lỗi và UX InspectAI

Ngày kiểm tra ban đầu 22/12/2026; **đã áp dụng và kiểm thử bản vá cho toàn bộ 18 mục (`A01–A18`) ngày 22–23/12/2026** theo `fix_plan.md`. Phạm vi là phiên bản demo local của đồ án lập trình ứng dụng di động đa nền tảng. Dữ liệu nghiệp vụ và trọng số đang sử dụng được giữ nguyên.

## 1. Kết quả kiểm thử (sau khi vá A01–A18)

| Kiểm tra | Kết quả |
|---|---|
| TypeScript (`tsc --noEmit`) | Đạt (0 lỗi) |
| ESLint toàn repo (`--max-warnings=0`) | Đạt (0 lỗi, 0 cảnh báo) |
| Vitest | **28/28** (gồm test hồi quy A01, A04, A08) |
| FastAPI + PostgreSQL | **24/24** (gồm test hồi quy A02, A03, A12, A14) |
| Python unit (`training_serialization`, `surface_regression`, `specialist_packaging`, `trained_vision`) | **21/21** |
| Browser E2E 2 tài khoản (`tests/e2e/run_workspace.py`) | Đạt toàn bộ, gồm A01 (2 lần refresh), A06 (390px), A09 (locked signed), A10, A13 (dialog xác nhận), A16 |
| Kiểm tra bố cục viewport (320 / 390 / 1440 px × 5 route) | **15/15 OK** (`scrollWidth <= clientWidth`), chụp minh chứng ở `test-results/fix-verify/` |
| Build bundle Web (`EXPO_PUBLIC_API_URL=http://127.0.0.1:8001`) & Android | Đạt cả hai |
| Android/iOS thật | Chưa kiểm tra; 4 mục native `B06/E02/E04/F03` giữ nguyên trạng thái `BLOCKED` |

## 2. Trạng thái xử lý 18 mục (`A01–A18`)

| ID | Mức | Trạng thái | Bản vá & bằng chứng |
|---|---|---|---|
| A01 | P1 | **Đã sửa** | Thêm helper `mergeSummaryInspection` trong `src/store/InspectionContext.tsx` (dùng ở cả `applyWorkspaceData` và `syncOfflineQueue`); `app/inspection/[id].tsx` fetch full evidence khi thiếu bất kỳ ảnh góc nào. Pass Vitest (2 vòng merge) và E2E (2 lần refresh cả QC & Manager). |
| A02 | P1 | **Đã sửa** | `backend/fastapi_yolo/workspace.py` tự chuyển `work_orders` đang `reinspection` về `awaiting_reinspection` khi hủy task retest (giữ `retestHistory`, ghi event `retest_cancelled`); `product.py` gắn `retestTaskStatus` và cho phép `reinspect` lại. Pass API test full recovery lifecycle → close NCR. |
| A03 | P1 | **Đã sửa** | `app/trained-inspection.tsx` tách `photoRequest` token, chỉ cập nhật atomically `photo` + `sampleName` khi load thành công; `product.py` thêm `is_heldout_image` (SHA-256 + 16×16 thumbnail MAD < 3.0) chặn duyệt/xuất ảnh `demo_images`. Pass API test với ảnh re-encoded JPEG q=80. |
| A04 | P1 | **Đã sửa** | `addInspection` thành `async` qua `persistInspectionWrite`, await ghi `AsyncStorage` trước khi commit state và rollback `inspections` nếu ghi `syncQueue` lỗi; bỏ `.catch(() => {})` im lặng ở các persist effect. Pass Vitest `QuotaExceededError` & rollback. |
| A05 | P1 | **Đã sửa** | `src/components/ui/Card.tsx` xếp dọc `CardHeader` khi `width < 640` và có `right`. Xác nhận trực quan qua `test-results/fix-verify/inspect-390.png`. |
| A06 | P1 | **Đã sửa** | `src/components/layout/AppShell.tsx` & `app/workspace.tsx` cho phép `actionsRow` co/xuống dòng (`flexShrink: 1, minWidth: 0, maxWidth: '100%'`). Xác nhận không cắt nút ở 320px (`[16,146]`) & 390px (`[238,368]`). |
| A07 | P2 | **Đã sửa** | Tập trung `DEFAULT_BACKEND_URL` ở `src/lib/backendUrl.ts` (dùng bởi `workspaceApi`, `SessionContext`, `seedData`, `inspectionSchemas`), gợi ý cổng `8001` khi sai service ở `SessionGate.tsx`, và export `dist/` với `EXPO_PUBLIC_API_URL=http://127.0.0.1:8001`. |
| A08 | P2 | **Đã sửa** | Thêm `computePassRateDelta7d` trong `InspectionContext.tsx`; dashboard ẩn trend và hiện `— / No data yet` khi rỗng hoặc thiếu kỳ trước. Pass Vitest + xác nhận `home-390.png`. |
| A09 | P2 | **Đã sửa** | `updateDefectReview` trả `boolean`; `app/inspection/[id].tsx` ẩn nút `Confirm`/`Reject`, hiện badge `Locked (signed)` và bỏ toast thành công giả khi hồ sơ đã ký. Pass E2E trên cả phone & manager. |
| A10 | P2 | **Đã sửa** | `app/product.tsx` tách riêng `reinspectAssignee`, hiển thị `retestTaskStatus`, điều hướng thẳng tới `taskId` ở `/workspace` và disable `close`/`reopen` khi retest chưa `approved`. |
| A11 | P2 | **Đã sửa** | Hợp nhất load timeline vào 1 `useEffect` kèm token `timelineReq` chống stale response khi đổi thiết bị. |
| A12 | P2 | **Đã sửa** | `app/product.tsx` thêm empty state + nút xóa bộ lọc khi lọc work order ra 0; thêm `GET /api/v1/tasks/{task_id}` (có kiểm tra quyền) và fetch theo ID trong `app/workspace.tsx` khi task nằm ngoài trang đã tải. Pass API test quyền 200/404. |
| A13 | P2 | **Đã sửa** | `app/trained-inspection.tsx` bỏ qua khi chọn lại cùng mode, tách effect `task.id` khỏi `assets.length`, và mở `Dialog` xác nhận trước khi hủy bản nháp khi đổi mode/profile. Pass E2E (`Discard & switch`). |
| A14 | P2 | **Đã sửa** | `ai_analytics` trong `product.py` loại cả ảnh có `sampleName` trên thiết bị thường khi `include_demo=false`; cập nhật nhãn công tắc trên `app/product.tsx`. Pass API test. |
| A15 | P2 | **Đã sửa** | Chuyển CTA chính ở Dashboard & Asset Detail sang `/trained-inspection`; đổi nhãn `edge_local` sang `Demo CV (Simulated)` / `Simulated` và hiện `AI: Trained YOLO11` khi kết nối live backend. Xác nhận qua `inspect-390.png` và `home-390.png`. |
| A16 | P2 | **Đã sửa** | Thu gọn card cấu hình khóa trên mobile (`trained-inspection.tsx`), bỏ `numberOfLines={1}` cắt tiêu đề `StatCard`, xếp 1 cột KPI dưới 390px và compact top bar ở 320px (`topbar_y=[ws:8,out:8]`). |
| A17 | P3 | **Đã sửa** | Việt hóa placeholder/empty state ở `Select.tsx`, `EvidencePhoto.tsx` và các nhãn trạng thái/KPI/rủi ro ở `app/product.tsx`; `nativeNotifications.native.ts` trả `NotificationEnableResult` tách bạch local/remote push và xử lý cold-start qua `getLastNotificationResponseAsync`. |
| A18 | P3 | **Đã sửa** | Loại trừ `.github/modernize/.runtime/**` trong `eslint.config.mjs` và `.gitignore`; bổ sung đủ 4 file Python unit test vào `.github/workflows/ci.yml`. `npm run lint` đạt 0 lỗi. |

## 3. Lưu ý còn lại

- Trọng số AI trong `backend/data/weights/` và 4 mục kiểm thử native thiết bị thật (`B06`, `E02`, `E04`, `F03`) không thuộc phạm vi bản vá phần mềm này và giữ nguyên trạng thái.
- Cổng API mặc định trong code giữ `http://127.0.0.1:8000` để tương thích Docker Compose/cài mới; bản demo local trên máy này chạy ở cổng `8001` nên cần truyền `EXPO_PUBLIC_API_URL=http://127.0.0.1:8001` khi chạy/export Web (`dist/` hiện đã export với biến này).
- Ảnh minh chứng trước vá nằm ở `test-results/system-audit-20261222`; ảnh minh chứng sau vá nằm ở `test-results/fix-verify` và `test-results/workspace`.
