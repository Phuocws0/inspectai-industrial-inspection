# InspectAI — Cross-Platform AI-Powered Industrial Inspection System
## Kiến trúc cập nhật

Luồng chính hiện dùng một FastAPI và PostgreSQL cho web/mobile, có phiên đăng nhập và RBAC server, thiết bị, nhiệm vụ, hồ sơ ký, duyệt và thông báo. Xem [WORKSPACE_GUIDE.md](WORKSPACE_GUIDE.md) và [PROJECT_PLAN.md](PROJECT_PLAN.md) để biết trạng thái đã xác minh. Node/JSON-WAL và các mô tả enterprise dưới đây là thiết kế/demo cũ; không phải bằng chứng đã hỗ trợ mọi loại máy móc hay các tích hợp ERP.

```mermaid
flowchart LR
  WEB[Web quản lý] --> AUTH[FastAPI + phiên + quyền server]
  MOBILE[App điện thoại] --> AUTH
  AUTH --> DB[(PostgreSQL)]
  AUTH --> MODEL[YOLO11 trained inference]
```

## Tài liệu thiết kế ban đầu (tham khảo)

> **Platform Stack**: React Native (`0.76.6`) · Expo SDK 52 (`~52.0.25`) · Expo Router v4 · React Native Web · NativeWind v4 (`tailwindcss@3.4.17`) · TypeScript (Strict) · Lucide Icons · SVG Data Visualizations

---

## 1. Executive Summary & System Objectives

**InspectAI** is an enterprise-grade, cross-platform industrial visual quality inspection platform engineered to run natively on **iOS**, **Android**, and **Desktop/Tablet Web** from a single TypeScript codebase. Designed for aerospace turbine blades, Surface Mount Technology (SMT) PCBs, ASME/AWS structural welds, and 5-axis CNC machined housings, InspectAI bridges on-premise/edge computer vision models with **Human-in-the-Loop (HITL)** quality assurance workflows and ISO-traceable **Non-Conformance Report (NCR)** lifecycle management.

### Core Engineering Pillars
1. **True Cross-Platform Parity (iOS · Android · Web)**: Unified Expo Router navigation, adaptive responsive layouts, cross-platform image acquisition, and zero-native-crash UI primitives.
2. **Tri-Mode AI Vision Engine**: Seamless runtime switching between zero-dependency **On-Device Edge CV** (100% offline), **Self-Hosted YOLO / FastAPI** inference endpoints, and **Cloud Multimodal Vision** (Gemini / OpenAI Vision).
3. **Offline-First Factory Floor Resilience**: Local persistent storage (`AsyncStorage`) coupled with a deterministic sync queue so inspectors working inside RF-shielded cleanrooms, turbine bays, or subterranean utility loops never lose inspection evidence.
4. **Human-in-the-Loop Governance**: Normalized bounding-box defect verification (`confirm` / `reject` / manual annotation) with automatic asset health recalculation and audit-ready ISO/IPC/AWS inspection certificate exports.
5. **Calm Industrial SaaS Ergonomics (shadcn/ui Zinc)**: High-contrast light-first neutral surfaces (`#FAFAFA` / `#FFFFFF` / `#E4E4E7`) with toggleable Zinc Dark mode (`#09090B` / `#18181B`) optimized for bright shop-floor tablets and dim control rooms alike.

---

## 2. High-Level System Architecture

```mermaid
flowchart TB
    subgraph Clients["Presentation Layer (Single React Native / Expo SDK 52 Codebase)"]
        IOS["iOS App (iPhone / iPad)<br/>Expo Camera + Native Share"]
        AND["Android App (Rugged Tablet)<br/>Expo Camera + Native Share"]
        WEB["Web Workspace (Desktop / Edge Kiosk)<br/>React Native Web + File Upload + Print"]
    end

    subgraph AppCore["Application & Domain Layer (Expo Router + TypeScript)"]
        UI["shadcn/ui RN Design System<br/>ThemeProvider (Light/Dark Zinc) + AppShell"]
        STORE["InspectionContext Store<br/>Optimistic State · Health Scoring · Analytics"]
        EXPORTER["Report Exporter<br/>ISO HTML Certificate · JSON Audit Payload"]
    end

    subgraph AIEngine["Tri-Mode AI Vision Pipeline"]
        ROUTER{"AI Provider Router<br/>Confidence & IoU Gate"}
        EDGE["Mode 1: Edge Local CV Engine<br/>Calibrated Specimens + Canvas Edge Scanner"]
        YOLO["Mode 2: Custom YOLO / FastAPI<br/>POST /v1/detect (On-Premise GPU)"]
        CLOUD["Mode 3: Cloud Multimodal Vision<br/>Gemini Vision / OpenAI Vision REST"]
    end

    subgraph Storage["Offline-First Persistence & Sync"]
        LOCAL[("AsyncStorage Local DB<br/>Inspections · Assets · Checklists · Config")]
        QUEUE["Sync Queue Engine<br/>Queued → Syncing → Synced / Retry"]
    end

    subgraph Enterprise["Plant Enterprise Systems (Target Integration)"]
        MES["MES / QMS / ERP Backend<br/>NCR Tracking · Lot Quarantine · Traceability"]
    end

    IOS & AND & WEB --> UI
    UI --> STORE
    STORE --> EXPORTER
    STORE --> ROUTER
    ROUTER -->|edge_local| EDGE
    ROUTER -->|custom_yolo| YOLO
    ROUTER -->|gemini / openai| CLOUD
    EDGE & YOLO & CLOUD --> STORE
    STORE <--> LOCAL
    STORE --> QUEUE
    QUEUE -.->|"Batch Sync (Online)"| MES
```

---

## 3. Cross-Platform Strategy (iOS · Android · Web)

InspectAI leverages **Expo SDK 52** with **Metro bundler** for all three targets (`web.bundler = "metro"`, `web.output = "single"`), guaranteeing identical TypeScript resolution (`@/*` via `tsconfigPaths`), identical asset handling, and zero Webpack/Metro divergence.

| Capability | iOS & Android (Native) | Web (Desktop / Kiosk) | Unified Abstraction |
| :--- | :--- | :--- | :--- |
| **Navigation** | Expo Router Tabs & Stack | Expo Router SPA + Responsive Shell (`maxWidth: 1280`) | `app/_layout.tsx` & `AppShell` |
| **Styling & Theme** | NativeWind v4 + `useTheme()` inline tokens | NativeWind v4 CSS + `useTheme()` inline tokens | Zero flicker Light/Dark switching |
| **Image Acquisition** | `expo-camera` & `expo-image-picker` | Browser `<input type="file">` via `expo-image-picker` + Built-in Macro Specimens | Unified `imageUri` contract |
| **On-Device Vision** | Calibrated specimen detection + deterministic CV fallback | Calibrated specimen detection + live HTML5 Canvas luminance/edge anomaly scanner | `aiInspectionEngine.ts` |
| **Vector Charts & Overlays** | `react-native-svg` | `react-native-svg` (DOM SVG) | `IndustrialCharts.tsx` & Bounding Box Overlay |
| **Report Export** | Native OS Share Sheet (`Share.share`) | Direct Blob download (`.html` / `.json`) & printable ISO view | `reportExporter.ts` |
| **Persistence** | SQLite / File-backed `AsyncStorage` | `localStorage`-backed `AsyncStorage` | `InspectionContext.tsx` |

### Adaptive Viewport Breakpoints
- **Compact Mobile (`< 768px`)**: Bottom tab bar navigation, stacked single-column KPI cards, full-bleed interactive bounding-box inspection canvas with bottom sheet defect drawer.
- **Tablet & Desktop (`>= 768px`)**: Centered `1280px` workspace container, multi-column KPI grid, side-by-side split-pane inspector (visual canvas left, defect verification & SOP checklist right).

---

## 4. AI Computer Vision Pipeline & HITL Workflow

### 4.1 End-to-End Inference & Verification Sequence

```mermaid
sequenceDiagram
    actor Inspector as Quality Engineer
    participant UI as Inspect Workbench UI
    participant AI as AI Vision Engine
    participant HITL as HITL Review Layer
    participant Store as Inspection Store & Sync Queue

    Inspector->>UI: Select Asset + SOP Checklist + Capture/Load Image
    UI->>AI: analyzeSpecimen({ imageUri, specimenId, config })
    alt provider === "edge_local"
        AI->>AI: Run Calibrated Macro Detector / Canvas Gradient Scanner
    else provider === "custom_yolo"
        AI->>AI: POST { image_uri, conf, iou } to FastAPI/YOLO Endpoint
    else provider === "gemini_vision" or "openai_vision"
        AI->>AI: Request Strict JSON BBox & ISO Diagnostic Schema
    end
    AI-->>UI: AiInferenceResult (defects[], bbox[0..1], inferenceMs)
    UI->>Inspector: Render Normalized Bounding Boxes & ISO Codes
    Inspector->>HITL: Confirm / Reject AI Detections & Complete Checklist
    HITL->>Store: addInspection(record)
    Store->>Store: Recompute Asset HealthScore & Open Defects
    alt Offline Mode Active
        Store->>Store: Mark synced=false & Enqueue SyncQueueItem
    else Online Mode
        Store->>Store: Persist Synced Timestamp
    end
    Store-->>UI: Updated Fleet Metrics + Toast Confirmation
```

### 4.2 Inference Backend Comparison Matrix

| Provider Mode | Target Environment | Typical Latency | Offline Capability | Primary Use Case |
| :--- | :--- | :--- | :--- | :--- |
| **`edge_local`** | On-Device JS / Canvas | `80 – 160 ms` | **100% Offline** | Air-gapped shop floors, zero-API demos, instant edge pre-screening |
| **`custom_yolo`** | On-Premise GPU (FastAPI + YOLOv8/v11) | `45 – 180 ms` (LAN) | Plant LAN Only | High-throughput inline AOI / camera rig integration with proprietary weights |
| **`gemini_vision`** | Google Gemini Multimodal API | `600 – 1800 ms` | Requires WAN | Zero-shot rare defect classification & root-cause reasoning |
| **`openai_vision`** | OpenAI Vision Chat Completions | `700 – 2000 ms` | Requires WAN | Multimodal defect description, SOP auditing & CAPA drafting |

### 4.3 Resolution-Independent Coordinate Contract
All bounding boxes strictly use normalized floating-point coordinates in `[0.0, 1.0]` (`BoundingBox { x, y, width, height }`) relative to the top-left origin of the source frame. At render time:

$$\text{pixel}_x = x \cdot W_{\text{rendered}}, \quad \text{pixel}_y = y \cdot H_{\text{rendered}}, \quad \text{pixel}_w = \text{width} \cdot W_{\text{rendered}}, \quad \text{pixel}_h = \text{height} \cdot H_{\text{rendered}}$$

This invariant guarantees pixel-exact defect overlays across iPhone Retina screens, Android rugged tablets, desktop monitors, and exported HTML print certificates.

---

## 5. Offline-First Sync & NCR Lifecycle State Machines

Industrial plants frequently contain Faraday-shielded turbine test cells, reinforced concrete foundries, and restricted wireless zones. InspectAI treats offline operation as a first-class architectural invariant.

### 5.1 Offline Sync Queue State Machine

```mermaid
stateDiagram-v2
    [*] --> Queued: Inspection created while offlineMode=true
    Queued --> Syncing: Inspector triggers Batch Sync / Network Restored
    Syncing --> Synced: Server ACK 200 OK (set synced=true, syncedAt)
    Syncing --> Failed: Network Timeout / 5xx (increment retryCount)
    Failed --> Queued: Manual Retry or Backoff Timer
    Synced --> [*]
```

### 5.2 Non-Conformance Report (NCR) Lifecycle

```mermaid
stateDiagram-v2
    [*] --> Open: AI + HITL Quarantine Disposition
    Open --> InProgress: Engineering CAPA / Rework Assigned
    InProgress --> Resolved: Rework Completed & Re-Inspected
    Resolved --> Verified: Level-II QA Lead Sign-Off (Close Open Defects)
    Verified --> [*]
```

### 5.3 Asset Health Score Formula
Whenever an inspection is recorded or an NCR transitions to `resolved`/`verified`, the store recalculates the target asset's composite health score (`0..100`) and operational status:
- **Healthy (`85 – 100`)**: Zero open critical/major defects; routine monitoring.
- **Warning (`65 – 84`)**: Minor/major open rework items or elevated defect recurrence.
- **Critical (`0 – 64`)**: Confirmed critical severity defects (e.g., turbine fatigue crack, pressure vessel gas porosity) requiring immediate quarantine.

---

## 6. Design System & Ergonomics (shadcn/ui Zinc)

InspectAI follows an authentic **shadcn/ui** neutral Zinc aesthetic tailored for visual clarity during high-stakes industrial defect analysis—avoiding distracting neon glow effects so colored bounding boxes and semantic status indicators immediately command inspector attention.

| Token Role | Light Mode (Default) | Dark Mode | Usage |
| :--- | :--- | :--- | :--- |
| **Canvas Background** | `#FAFAFA` / `#F8FAFC` | `#09090B` | Main application backdrop |
| **Card Surface** | `#FFFFFF` | `#111114` / `#18181B` | Elevated panels, KPI cards, dialogs |
| **Crisp 1px Border** | `#E4E4E7` | `#27272A` | Structural dividers & card hairlines |
| **Primary Foreground** | `#09090B` | `#FAFAFA` | Headings, metric figures, body text |
| **Muted Foreground** | `#71717A` | `#A1A1AA` | Metadata, ISO codes, timestamps |
| **Primary Action** | `#18181B` (fg `#FAFAFA`) | `#FAFAFA` (fg `#09090B`) | Primary buttons & active toggles |
| **Pass / Healthy** | `#ECFDF5` / `#047857` | `#052E16` / `#34D399` | Approved lots, passed checks |
| **Warning / Review** | `#FFFBEB` / `#B45309` | `#451A03` / `#FBBF24` | Major defects, pending HITL review |
| **Critical / Fail / NCR** | `#FFF1F2` / `#BE123C` | `#4C0519` / `#FB7185` | Critical defects, quarantined lots |
| **Info / AI Telemetry** | `#EFF6FF` / `#1D4ED8` | `#172554` / `#60A5FA` | Model metadata, sync notifications |

---

## 7. Canonical Data Model (Entity-Relationship Diagram)

All modules share a single source of truth defined in `src/types/inspection.ts`.

```mermaid
erDiagram
    PLANT_SITE ||--o{ INDUSTRIAL_ASSET : hosts
    PLANT_SITE ||--o{ INSPECTION_RECORD : scopes
    INDUSTRIAL_ASSET ||--o{ INSPECTION_RECORD : undergoes
    CHECKLIST_TEMPLATE ||--|{ CHECKLIST_ITEM : defines
    CHECKLIST_TEMPLATE ||--o{ INSPECTION_RECORD : governs
    INSPECTION_RECORD ||--o{ DETECTED_DEFECT : contains
    INSPECTION_RECORD ||--o{ SYNC_QUEUE_ITEM : queues
    INDUSTRIAL_ASSET ||--o{ SPECIMEN_SAMPLE : benchmarks

    PLANT_SITE {
        string id PK
        string code
        string name
        string location
        number activeLines
        string status
    }
    INDUSTRIAL_ASSET {
        string id PK
        string code
        string name
        string plantId FK
        number healthScore
        string status
        number openDefects
        string serialNumber
    }
    INSPECTION_RECORD {
        string id PK
        string code
        string assetId FK
        string plantId FK
        string checklistId FK
        string status
        string disposition
        string ncrStatus
        string aiProvider
        number inferenceMs
        boolean synced
    }
    DETECTED_DEFECT {
        string id PK
        string label
        string category
        string severity
        number confidence
        json bbox
        string isoCode
        string reviewState
    }
    SYNC_QUEUE_ITEM {
        string id PK
        string inspectionId FK
        string action
        string status
        number retryCount
    }
```

### Supported Quality & NDT Standards (Built-in Seed Templates)
1. **ISO 9001:2015 / ASTM E1417** — Surface Integrity & Optical NDT (Turbine Airfoils & Rotating Superalloys).
2. **IPC-A-610H Class 3** — High-Reliability Industrial SMT PCB Solder Assembly QA.
3. **AWS D1.1 / ISO 5817 Level B** — Carbon Steel Pressure Vessel & Structural Weld Visual Inspection.
4. **ISO 2768-f / ASME Y14.5 / MIL-A-8625** — 5-Axis CNC Aluminum Dimensional & Anodizing Inspection.

---

## 8. Repository Folder Map & Clean Architecture Boundaries

```text
industrial-inspection-app/
├── app/                              # Expo Router v4 file-based screens & layouts
│   ├── _layout.tsx                   # Root providers (ErrorBoundary, Theme, I18n, Inspection, Toast)
│   ├── (tabs)/                       # Adaptive navigation tabs
│   │   ├── _layout.tsx               # Tab bar / responsive sidebar layout + Ctrl+K Command Palette
│   │   ├── index.tsx                 # Executive Operations Dashboard & 7-Day Analytics
│   │   ├── inspect.tsx               # AI Vision Studio (Single + Batch AQL + Zoom/Draw + Signature)
│   │   ├── inspections.tsx           # Compliance Ledger, NCR Queue, SOP Checklists, Audit & Batches
│   │   ├── assets.tsx                # Plant Fleet, Asset Registry, QR Tags & Quality Analytics
│   │   └── settings.tsx              # AI Engine, Live Backend, Active Learning, RBAC, i18n & Storage
│   ├── asset/[id].tsx                # Asset Health Telemetry, QR Tag, History & Maintenance Detail
│   └── inspection/[id].tsx           # ISO Certificate, 5-Why CAPA Copilot, Signature, QR & Export
├── backend/                          # InspectAI v2.0 Live Full-Stack AI Vision & Sync Backend
│   ├── server.mjs                    # Zero-dependency Node 22 HTTP + SSE realtime server (:8000)
│   ├── database.mjs                  # Atomic JSON-WAL persistent datastore (backend/data/)
│   ├── cvAnalyzer.mjs                # Server-side CV analyzer, IoU NMS & 5-Why CAPA generator
│   ├── datasetExporter.mjs           # Active Learning YOLOv8/v11 & COCO 1.0 dataset packager
│   ├── fastapi_yolo/                 # Production FastAPI + Ultralytics YOLOv11 GPU mirror (Docker)
│   └── README.md                     # Node quickstart & FastAPI GPU deployment guide
├── src/
│   ├── types/
│   │   └── inspection.ts             # Canonical v1/v2 domain types (RBAC, Audit, CAPA, Batch AQL)
│   ├── schemas/
│   │   └── inspectionSchemas.ts      # Zero-Bug Layer 1 Zod schemas, clamp01, sanitizeBoundingBox
│   ├── i18n/
│   │   ├── translations.ts           # Bilingual EN / VI industrial QA dictionary
│   │   └── I18nProvider.tsx          # Persistent AsyncStorage/localStorage i18n context
│   ├── data/
│   │   ├── sampleSpecimens.ts        # 4 calibrated high-detail SVG macro industrial specimens
│   │   └── seedData.ts               # Plants, Assets, SOPs, Records (with CAPA), Sync & Audit Logs
│   ├── theme/
│   │   ├── tokens.ts                 # Light & Dark shadcn Zinc design tokens
│   │   └── ThemeProvider.tsx         # Persistent theme state context
│   ├── lib/
│   │   └── cn.ts                     # clsx + tailwind-merge utility
│   ├── components/
│   │   ├── common/                   # ErrorBoundary (crash-isolation fallback card)
│   │   ├── ui/                       # shadcn/ui RN primitives + CommandPalette, SignaturePad, QrCodeCard, RoleBadge
│   │   ├── layout/                   # Adaptive AppShell container
│   │   ├── charts/                   # Memoized react-native-svg Trend, Pareto & Health Ring gauges
│   │   └── inspection/               # Interactive BoundingBoxCanvas (Zoom/Draw/Heatmap/mm) & DefectReviewPanel
│   ├── services/
│   │   ├── aiInspectionEngine.ts     # Tri-mode CV engine + Batch AQL + Live Backend health ping
│   │   ├── capaGenerator.ts          # Live-first / ISO-offline 5-Why & 8D CAPA generator
│   │   ├── activeLearningExporter.ts # Confirmed-defect YOLOv8/v11 & COCO 1.0 exporter
│   │   ├── imageCompressor.ts        # Canvas JPEG downscaler & localStorage budget monitor
│   │   └── reportExporter.ts         # ISO HTML/JSON certificates with Signature, QR, CAPA & mm scale
│   └── store/
│       └── InspectionContext.tsx     # Zod-hydrated store, RBAC permissions, Audit Trail & Live HTTP sync
├── tests/
│   ├── unit/                         # Vitest Layer 2 unit & invariant tests (schemas, AQL, YOLO/COCO, CAPA)
│   └── e2e/                          # Playwright Layer 3 headless Chromium E2E test suite
├── ARCHITECTURE_PLAN.md              # This engineering & thesis blueprint
├── package.json                      # Expo SDK 52 + NativeWind v4 + Zod/Vitest/ESLint manifest
├── vitest.config.ts                  # Vitest Node runner with @/* alias
├── eslint.config.mjs                 # ESLint 9 flat config (TypeScript + React Hooks, 0-warning policy)
├── app.json                          # Expo multi-platform config (iOS/Android/Web)
├── tsconfig.json                     # Strict TypeScript + @/* path aliases
├── babel.config.js                   # babel-preset-expo + nativewind/babel
├── metro.config.js                   # withNativeWind Metro integration
├── tailwind.config.js                # Tailwind 3.4.17 + shadcn semantic colors
├── global.css                        # Tailwind directives + Web base polish
└── nativewind-env.d.ts               # NativeWind TypeScript ambient definitions
```

### Dependency Direction Invariant
`app/` (Screens) → `src/components/` & `src/store/` → `src/services/`, `src/schemas/`, `src/i18n/` & `src/data/` → `src/types/` (Pure Domain Core, zero upward imports).

---

## 9. InspectAI v2.0 Upgrade Architecture (Full-Stack AI, Active Learning, RBAC & 4-Layer Zero-Bug QA Fortress)

InspectAI v2.0 elevates the platform from a standalone offline-first inspection client into a full-stack industrial quality intelligence ecosystem featuring live inference & sync, closed-loop Active Learning, enterprise governance, a high-ergonomics Pro Workbench, and a 4-layer automated verification fortress.

### 9.1 Full-Stack AI Vision, Live Sync & Active Learning Loop

```mermaid
flowchart LR
    subgraph Client["InspectAI Client (iOS / Android / Web)"]
        STUDIO["Pro Inspection Workbench<br/>Zoom · Draw Box · Heatmap · Batch AQL"]
        HITL["HITL Verification + Digital Signature<br/>Confirm / Reject / Adjust BBox"]
        STORE["Zod-Validated Store + Image Compressor<br/>AsyncStorage · Offline Sync Queue"]
        EXPORTER["Active Learning Exporter<br/>YOLOv8/v11 & COCO 1.0"]
    end

    subgraph Backend["Live Vision & Sync Backend (Node 22 :8000 / FastAPI YOLOv11 Mirror)"]
        API["REST + SSE Gateway<br/>/api/v1/health · /predict · /sync · /capa · /datasets · /events"]
        CV["CV Analyzer + IoU NMS<br/>+ 5-Why 8D CAPA Engine"]
        WAL[("Atomic JSON-WAL DB<br/>Inspections · Audit Logs · Exports")]
    end

    subgraph MLOps["Continuous Model Retraining"]
        TRAIN["Ultralytics YOLOv11 Fine-Tuning<br/>(Confirmed Boxes Only, Zero False Positives)"]
    end

    STUDIO --> HITL --> STORE
    STORE -->|"POST /api/v1/predict & /sync"| API
    API --> CV
    API <--> WAL
    API -.->|"SSE /api/v1/events"| STORE
    STORE --> EXPORTER -->|"YOLOv8/v11 / COCO 1.0"| TRAIN
    WAL -->|"GET /api/v1/datasets/export"| TRAIN
    TRAIN -.->|"Deploy Improved Weights"| CV
```

- **Dual-Stack Server Parity**: A zero-dependency **Node.js 22** HTTP/SSE backend (`backend/server.mjs`) boots in `<200ms` with atomic temp-file-rename WAL persistence (`backend/data/inspectai_db.json`), while `backend/fastapi_yolo/` provides an OpenAPI-identical **Python FastAPI + Ultralytics YOLOv11 + OpenCV** GPU microservice ready for plant server containers.
- **Active Learning Loop**: Every HITL `confirm` / `reject` / manual annotation decision feeds directly into `activeLearningExporter.ts` and `/api/v1/datasets/export`. Rejected false positives are strictly excluded; confirmed boxes are clamped to `[0, 1]` and exported as standard **YOLOv8/v11** (`classes.txt`, `data.yaml`, `class_id cx cy w h`) or **COCO 1.0 JSON** bundles.
- **Image Compression & Storage Protection**: `imageCompressor.ts` leaves compact calibrated SVG specimens untouched while downscaling large uploaded raster photos (`maxDim: 1280`, JPEG `0.78`) and monitoring storage quota usage to prevent `QuotaExceededError`.

### 9.2 Enterprise Governance: RBAC, Immutable Audit Trail, CAPA Copilot & Bilingual i18n

| Persona (`UserRole`) | Create / Scan | Approve / Advance NCR | Verify & Close NCR | AI & Backend Config | Dataset Export | Reset Seed Data |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **`qc_inspector`** | Yes | No | No | No | No | No |
| **`qa_lead`** | Yes | Yes | Yes | Yes | Yes | Yes |
| **`plant_manager`** | Read-Only Oversight | Read-Only Oversight | No | No | Yes (Audit/Reports) | No |

- **Immutable Audit Trail (`AuditLogEntry`)**: Every critical lifecycle mutation (`inspection_created`, `defect_confirmed`, `defect_rejected`, `defect_manual_added`, `defect_bbox_edited`, `ncr_updated`, `capa_generated`, `sync_completed`, `dataset_exported`, `role_switched`, `batch_completed`) is timestamped, attributed to `actorName` + `actorRole`, persisted locally, and synced to `/api/v1/audit-logs`.
- **8D CAPA & 5-Why Copilot**: `capaGenerator.ts` attempts live generation via `POST /api/v1/capa/generate` when live sync is active and seamlessly falls back to an offline ISO 9001 §10.2 / IPC-A-610 / AWS D1.1 5-Why engine tailored to the record's exact defect categories and severities.
- **Bilingual EN / VI Localization**: `I18nProvider` persists user language choice under `@inspectai:v2:lang` with SSR-safe hydration and instant runtime switching across all screens and command actions.

### 9.3 Pro Industrial Workbench Capabilities
- **Interactive Optical Canvas**: Smooth zoom/pan controls, direct drag-to-draw manual bounding box creation, confidence heatmap overlay toggle, and calibrated `scaleMmWidth` millimeter dimension telemetry (`W × H mm`).
- **Batch Lot Sampling (ISO 2859-1 AQL)**: Multi-image lot execution with `0.65` / `1.0` / `2.5` AQL strictness levels, deterministic accept (`Ac`) / reject (`Re`) thresholds, and automatic `ACCEPT` / `REJECT` lot verdicts.
- **Digital Sign-Off & Equipment QR Tagging**: Cross-platform `react-native-svg` `SignaturePad` (embedded into ISO HTML print certificates), offline deterministic 21×21 `QrCodeCard` asset/certificate verification tags, and global `Ctrl+K` `CommandPalette`.

### 9.4 Four-Layer Zero-Bug QA Fortress

```mermaid
flowchart TB
    L1["Layer 1: Static & Runtime Guardrails<br/>TypeScript Strict · ESLint 9 (--max-warnings=0) · Zod Schemas · ErrorBoundary"]
    L2["Layer 2: Deterministic Unit & Invariant Tests (Vitest)<br/>sanitizeBoundingBox · Corrupted Storage · AQL Limits · YOLO/COCO Math · CAPA · RBAC"]
    L3["Layer 3: Full-Stack Live E2E Verification (Playwright + Live Backend)<br/>Desktop & Mobile · Light/Dark · EN/VI · Batch AQL · Draw Box · Signature · Backend Sync"]
    L4["Layer 4: Production Web Bundle Integrity<br/>npx expo export --platform web (0 Metro errors, clean dist/ static bundle)"]

    L1 --> L2 --> L3 --> L4
```

- **Layer 1 (Compile & Runtime Contracts)**: Strict `tsc --noEmit`, ESLint 9 flat config with React Hooks rules (`npm run lint`), Zod boundary validation (`src/schemas/inspectionSchemas.ts`) with `safeParseStoredArray` / `safeParseStoredObject` against corrupted storage, and React `ErrorBoundary` crash isolation.
- **Layer 2 (Unit & Math Invariants)**: `npm test` (`vitest run`) verifies bounding-box clamping invariants, storage corruption recovery, ISO 2859-1 AQL math, YOLO/COCO export exclusion of rejected boxes, CAPA generation, and RBAC permission matrices.
- **Layer 3 (Live Full-Stack E2E)**: `npm run test:e2e` spins up the live Node backend + exported web app in headless Chromium and asserts zero console/page errors across all v1.0 & v2.0 workflows.
- **Layer 4 (Production Bundle Gate)**: `npm run export:web` verifies Metro bundles all native/web modules cleanly into `dist/`.

---

## 10. Security, Governance & Production Deployment Roadmap

### 9.1 Security & Traceability Controls
- **Zero Hardcoded Secrets**: Cloud Vision API keys (`gemini_vision`, `openai_vision`) and custom YOLO Bearer tokens are never committed; in production enterprise rollouts, client requests terminate at an authenticated Backend-for-Frontend (BFF) gateway over TLS 1.3 / mTLS.
- **Audit Trail Immutability**: Every defect override records `reviewState`, `inspectorNote`, `inspectorName`, `aiModelVersion`, `confidenceThreshold`, and ISO timestamps to support **ISO 9001 §8.6** product release evidence.
- **Air-Gapped Support**: `edge_local` and LAN `custom_yolo` modes transmit zero imagery outside the factory VLAN.

### 9.2 Build & Release Channels
1. **Web Production Build**: `npm run export:web` (`expo export --platform web`) generates an optimized static bundle deployable to Nginx, Cloudflare Pages, or an on-premise factory intranet server.
2. **iOS & Android Enterprise Distribution**: Built via **Expo Application Services (EAS Build)** with native camera/photo permissions configured in `app.json`, supporting Apple Enterprise / TestFlight and Android MDM APK distribution onto rugged industrial tablets (Zebra / Samsung Galaxy Tab Active).
3. **Continuous Quality Verification**: `npm run typecheck` (`tsc --noEmit`) enforces strict type safety across domain types, AI adapters, store mutations, and UI components prior to release.
