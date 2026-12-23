import { encodeQrMatrix } from './qr';
/**
 * InspectAI Certificate & Report Exporter (v2.0)
 *
 * Generates print-ready ISO 9001 Quality Inspection Certificates (HTML with SVG/CSS
 * bounding box overlay, mm defect metrology, Inspector Digital Signature + RBAC role badge,
 * inline deterministic Verification QR Code SVG, and 5-Why / 8D CAPA Report section)
 * plus machine-readable JSON audit payloads across Web, iOS, and Android.
 */

import { Platform, Share } from 'react-native';
import type {
  CapaReport,
  DefectSeverity,
  DetectedDefect,
  InspectionDisposition,
  InspectionRecord,
  InspectionStatus,
  NcrStatus,
  UserRole,
} from '../types/inspection';

export type ReportExportFormat = 'html' | 'json';

export interface ReportExportResult {
  ok: boolean;
  message: string;
}

const DEFAULT_SCALE_MM_WIDTH = 120;
const SPECIMEN_ASPECT_RATIO = 540 / 800; // 0.675 calibrated 800x540 ratio

const SEVERITY_STYLES: Record<
  DefectSeverity,
  { stroke: string; fill: string; badgeBg: string; badgeText: string; badgeBorder: string; label: string }
> = {
  critical: {
    stroke: '#BE123C',
    fill: 'rgba(190, 18, 60, 0.14)',
    badgeBg: '#FFF1F2',
    badgeText: '#BE123C',
    badgeBorder: '#FECDD3',
    label: 'CRITICAL',
  },
  major: {
    stroke: '#B45309',
    fill: 'rgba(180, 83, 9, 0.14)',
    badgeBg: '#FFFBEB',
    badgeText: '#B45309',
    badgeBorder: '#FDE68A',
    label: 'MAJOR',
  },
  minor: {
    stroke: '#1D4ED8',
    fill: 'rgba(29, 78, 216, 0.12)',
    badgeBg: '#EFF6FF',
    badgeText: '#1D4ED8',
    badgeBorder: '#BFDBFE',
    label: 'MINOR',
  },
};

const STATUS_STYLES: Record<
  InspectionStatus,
  { bg: string; text: string; border: string; label: string }
> = {
  pass: {
    bg: '#ECFDF5',
    text: '#047857',
    border: '#A7F3D0',
    label: 'PASSED',
  },
  fail: {
    bg: '#FFF1F2',
    text: '#BE123C',
    border: '#FECDD3',
    label: 'FAILED — NON-CONFORMING',
  },
  review: {
    bg: '#FFFBEB',
    text: '#B45309',
    border: '#FDE68A',
    label: 'PENDING REVIEW',
  },
};

const DISPOSITION_LABELS: Record<InspectionDisposition, string> = {
  approve_lot: 'Approve Lot for Release',
  quarantine_ncr: 'Quarantine & Issue NCR',
  rework_required: 'Hold for Rework & Re-Inspection',
};

const NCR_LABELS: Record<NcrStatus, string> = {
  open: 'Open',
  in_progress: 'In Progress',
  resolved: 'Resolved',
  verified: 'Verified Closed',
};

const ROLE_STYLES: Record<UserRole, { label: string; bg: string; text: string; border: string }> = {
  qc_inspector: {
    label: 'QC Inspector',
    bg: '#EFF6FF',
    text: '#1D4ED8',
    border: '#BFDBFE',
  },
  qa_lead: {
    label: 'QA Lead',
    bg: '#ECFDF5',
    text: '#047857',
    border: '#A7F3D0',
  },
  plant_manager: {
    label: 'Plant Manager',
    bg: '#F4F4F5',
    text: '#18181B',
    border: '#D4D4D8',
  },
};

const PROVIDER_LABELS: Record<InspectionRecord['aiProvider'], string> = {
  edge_local: 'On-Device Edge CV (Offline)',
  custom_yolo: 'Custom YOLO / FastAPI Server',
  gemini_vision: 'Google Gemini Multimodal Vision',
  openai_vision: 'OpenAI Vision API',
};

const CAPA_SOURCE_LABELS: Record<CapaReport['source'], string> = {
  ai_backend: 'Live AI Backend',
  cloud_llm: 'Cloud Multimodal LLM',
  iso_engine: 'ISO 9001 Local 8D Engine',
};

function escapeHtml(value: string | number | undefined | null): string {
  if (value === undefined || value === null) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeImageUri(uri: string | undefined | null): string {
  if (!uri) return '';
  const trimmed = uri.trim();
  if (
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('file://')
  ) {
    return escapeHtml(trimmed);
  }
  return '';
}

function formatDateTime(iso: string | undefined): string {
  if (!iso) return 'N/A';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

function formatPercent(value: number): string {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
  return `${(clamped * 100).toFixed(1)}%`;
}

function formatCategory(category: string): string {
  return category
    .split('_')
    .map((part) => (part.length > 0 ? part[0].toUpperCase() + part.slice(1) : ''))
    .join(' ');
}

function computeDefectDimensionsMm(
  defect: DetectedDefect,
  scaleMmWidth: number
): { widthMm: number; heightMm: number; diagonalMm: number; areaMm2: number } {
  const fovW = Math.max(10, Number.isFinite(scaleMmWidth) ? scaleMmWidth : DEFAULT_SCALE_MM_WIDTH);
  const fovH = fovW * SPECIMEN_ASPECT_RATIO;
  const widthMm = Math.round(Math.max(0, defect.bbox.width) * fovW * 10) / 10;
  const heightMm = Math.round(Math.max(0, defect.bbox.height) * fovH * 10) / 10;
  const diagonalMm = Math.round(Math.hypot(widthMm, heightMm) * 10) / 10;
  const areaMm2 = Math.round(widthMm * heightMm * 10) / 10;
  return { widthMm, heightMm, diagonalMm, areaMm2 };
}

function hasPhysicalScale(record: InspectionRecord): boolean {
  return record.inspectionMode
    ? Number.isFinite(record.scaleMmWidth) && (record.scaleMmWidth ?? 0) > 0
    : true;
}

function getReportScaleMmWidth(record: InspectionRecord): number {
  return record.scaleMmWidth && record.scaleMmWidth > 0
    ? record.scaleMmWidth
    : DEFAULT_SCALE_MM_WIDTH;
}

/**
 * Deterministic audit fingerprint (FNV-1a dual 32-bit hex) for traceability.
 */
function computeCertificateFingerprint(record: InspectionRecord): string {
  const payload = [
    record.id,
    record.code,
    record.assetCode,
    record.createdAt,
    record.status,
    record.disposition,
    record.aiModelVersion,
    String(record.defects.length),
    record.signedByRole ?? 'qc_inspector',
    record.defects.map((d) => `${d.isoCode}:${d.reviewState}:${d.confidence.toFixed(3)}`).join('|'),
  ].join('::');

  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < payload.length; i += 1) {
    const ch = payload.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (ch + i) & 0xff;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0').toUpperCase();
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0').toUpperCase();
  return `CERT-${part1}-${part2}`;
}

/**
 * Generates a self-contained inline 21x21 Finder-Pattern Verification QR SVG deterministically
 * from the certificate payload (100% offline, zero external URL dependencies).
 */
function buildVerificationQrSvg(payload: string, sizePx = 88): string {
  const matrix = encodeQrMatrix(payload);
  const quiet = 4;
  const size = matrix.length + 2 * quiet;
  const rectangles = matrix.flatMap((row, y) => row.flatMap((dark, x) => dark
    ? [`<rect x="${x + quiet}" y="${y + quiet}" width="1" height="1" fill="#09090B" />`]
    : [])).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${sizePx}" height="${sizePx}" viewBox="0 0 ${size} ${size}" role="img" aria-label="Certificate Verification QR Code"><rect width="${size}" height="${size}" fill="#FFFFFF" />${rectangles}</svg>`;
}


function renderBoundingBoxOverlays(
  defects: DetectedDefect[],
  scaleMmWidth: number,
  calibrated: boolean
): string {
  if (defects.length === 0) return '';

  return defects
    .map((defect, index) => {
      const style = SEVERITY_STYLES[defect.severity];
      const left = Math.max(0, Math.min(98, defect.bbox.x * 100));
      const top = Math.max(0, Math.min(98, defect.bbox.y * 100));
      const width = Math.max(2, Math.min(100 - left, defect.bbox.width * 100));
      const height = Math.max(2, Math.min(100 - top, defect.bbox.height * 100));
      const isRejected = defect.reviewState === 'rejected';
      const borderStyle = isRejected ? 'dashed' : 'solid';
      const opacity = isRejected ? '0.45' : '1';
      const tagTop = top < 8 ? '2px' : '-22px';
      const physicalDims = calibrated ? computeDefectDimensionsMm(defect, scaleMmWidth) : null;
      const dims = physicalDims
        ? `${physicalDims.widthMm}×${physicalDims.heightMm}mm`
        : `${(defect.bbox.width * 100).toFixed(1)}×${(defect.bbox.height * 100).toFixed(1)}% image`;

      return `
        <div
          class="bbox"
          style="
            left: ${left.toFixed(2)}%;
            top: ${top.toFixed(2)}%;
            width: ${width.toFixed(2)}%;
            height: ${height.toFixed(2)}%;
            border: 2px ${borderStyle} ${style.stroke};
            background: ${style.fill};
            opacity: ${opacity};
          "
        >
          <span
            class="bbox-tag"
            style="background: ${style.stroke}; top: ${tagTop};"
          >
            #${index + 1} ${escapeHtml(defect.label)} (${formatPercent(defect.confidence)} · ${dims})${isRejected ? ' [REJECTED]' : ''}
          </span>
        </div>
      `;
    })
    .join('\n');
}

function renderDefectRows(
  defects: DetectedDefect[],
  scaleMmWidth: number,
  calibrated: boolean
): string {
  if (defects.length === 0) {
    return `
      <tr>
        <td colspan="7" class="empty-cell">
          No surface, dimensional, or structural non-conformities were detected above the active confidence threshold.
        </td>
      </tr>
    `;
  }

  return defects
    .map((defect, idx) => {
      const sev = SEVERITY_STYLES[defect.severity];
      const reviewLabel =
        defect.reviewState === 'confirmed'
          ? 'Confirmed'
          : defect.reviewState === 'rejected'
          ? 'Rejected (FP)'
          : 'Pending Review';
      const reviewColor =
        defect.reviewState === 'confirmed'
          ? '#047857'
          : defect.reviewState === 'rejected'
          ? '#71717A'
          : '#B45309';

      const dims = calibrated ? computeDefectDimensionsMm(defect, scaleMmWidth) : null;
      const coords = `x:${(defect.bbox.x * 100).toFixed(0)}% y:${(defect.bbox.y * 100).toFixed(0)}%`;
      const imageRelativeSize = `${(defect.bbox.width * 100).toFixed(1)} × ${(defect.bbox.height * 100).toFixed(1)}% of image`;

      return `
        <tr>
          <td class="mono center">#${idx + 1}</td>
          <td>
            <div class="cell-primary">${escapeHtml(defect.label)}${defect.isManual ? ' <span class="tag-inline">MANUAL</span>' : ''}</div>
            <div class="cell-sub">${escapeHtml(formatCategory(defect.category))}</div>
          </td>
          <td class="mono">${escapeHtml(defect.isoCode)}</td>
          <td>
            <span class="pill" style="background:${sev.badgeBg};color:${sev.badgeText};border-color:${sev.badgeBorder};">
              ${sev.label}
            </span>
          </td>
          <td class="mono">
            <div>${formatPercent(defect.confidence)}</div>
            ${dims
              ? `<div class="cell-sub"><strong>${dims.widthMm.toFixed(1)} × ${dims.heightMm.toFixed(1)} mm</strong> (Ø ${dims.diagonalMm.toFixed(1)} mm)</div>
            <div class="cell-sub">${coords} · ${dims.areaMm2.toFixed(1)} mm²</div>`
              : `<div class="cell-sub"><strong>${imageRelativeSize}</strong></div>
            <div class="cell-sub">${coords} · not physically calibrated</div>`}
          </td>
          <td>
            <span class="review-text" style="color:${reviewColor};">${reviewLabel}</span>
            ${
              defect.inspectorNote
                ? `<div class="cell-sub">Note: ${escapeHtml(defect.inspectorNote)}</div>`
                : ''
            }
          </td>
          <td>
            <div class="cell-primary"><strong>Root Cause:</strong> ${escapeHtml(defect.rootCause)}</div>
            <div class="cell-sub"><strong>Action:</strong> ${escapeHtml(defect.recommendedAction)}</div>
          </td>
        </tr>
      `;
    })
    .join('\n');
}

function renderChecklistRows(record: InspectionRecord): string {
  if (!record.checklistResults || record.checklistResults.length === 0) {
    return `
      <tr>
        <td colspan="5" class="empty-cell">No SOP checklist verification items attached to this record.</td>
      </tr>
    `;
  }

  return record.checklistResults
    .map((item) => {
      const resultBadge =
        item.passed === true
          ? `<span class="pill" style="background:#ECFDF5;color:#047857;border-color:#A7F3D0;">PASS</span>`
          : item.passed === false
          ? `<span class="pill" style="background:#FFF1F2;color:#BE123C;border-color:#FECDD3;">FAIL</span>`
          : `<span class="pill" style="background:#F4F4F5;color:#52525B;border-color:#E4E4E7;">N/A</span>`;

      return `
        <tr>
          <td class="mono">${escapeHtml(item.code)}</td>
          <td>
            <div class="cell-primary">${escapeHtml(item.title)}</div>
            ${item.required ? '<span class="cell-sub">Mandatory Gate</span>' : '<span class="cell-sub">Advisory Check</span>'}
          </td>
          <td class="mono">${escapeHtml(item.standard)}</td>
          <td>${resultBadge}</td>
          <td>${item.note ? escapeHtml(item.note) : '<span class="cell-sub">—</span>'}</td>
        </tr>
      `;
    })
    .join('\n');
}

function renderCapaSection(capa: CapaReport | undefined, sectionNumber: number): string {
  if (!capa) return '';

  const whyItems = capa.fiveWhys
    .map(
      (step, idx) => `
      <li class="why-item">
        <span class="why-badge">WHY ${idx + 1}</span>
        <span>${escapeHtml(step.replace(/^Why\s*\d+\s*:\s*/i, ''))}</span>
      </li>
    `
    )
    .join('\n');

  const correctiveItems = capa.correctiveActions
    .map((item) => `<li>${escapeHtml(item)}</li>`)
    .join('\n');

  const preventiveItems = capa.preventiveActions
    .map((item) => `<li>${escapeHtml(item)}</li>`)
    .join('\n');

  return `
    <section class="section">
      <h2 class="section-title">${sectionNumber}. 5-Why Root Cause &amp; 8D CAPA Report</h2>
      <div class="capa-meta-row">
        <div><span class="cell-sub">ISO Reference:</span> <strong class="mono">${escapeHtml(capa.isoClause)}</strong></div>
        <div><span class="cell-sub">Target Due Date:</span> <strong class="mono">${escapeHtml(capa.targetDueDate)}</strong></div>
        <div><span class="pill" style="background:#EFF6FF;color:#1D4ED8;border-color:#BFDBFE;">${escapeHtml(CAPA_SOURCE_LABELS[capa.source])}</span></div>
      </div>
      <div class="capa-containment">
        <div class="kpi-label" style="color:#B45309;margin-bottom:4px;">D3 Immediate Containment &amp; Root Cause Classification</div>
        <div class="cell-primary">${escapeHtml(capa.immediateContainment)}</div>
        <div class="cell-sub" style="margin-top:4px;"><strong>Classification:</strong> ${escapeHtml(capa.rootCauseCategory)}</div>
      </div>
      <div class="capa-whys">
        <div class="kpi-label" style="margin-bottom:8px;">D4 5-Why Root Cause Analysis Chain</div>
        <ol class="why-list">
          ${whyItems}
        </ol>
      </div>
      <div class="capa-actions-grid">
        <div class="capa-action-card">
          <div class="kpi-label" style="margin-bottom:6px;">D5 Permanent Corrective Actions</div>
          <ul class="action-list">${correctiveItems}</ul>
        </div>
        <div class="capa-action-card">
          <div class="kpi-label" style="margin-bottom:6px;">D7 Systemic Preventive Actions</div>
          <ul class="action-list">${preventiveItems}</ul>
        </div>
      </div>
    </section>
  `;
}

/**
 * Builds an executive, print-ready ISO 9001 Quality Inspection Certificate in self-contained HTML.
 */
export function buildInspectionHtmlReport(record: InspectionRecord): string {
  const statusStyle = STATUS_STYLES[record.status];
  const fingerprint = computeCertificateFingerprint(record);
  const safeImageUri = sanitizeImageUri(record.imageUri);
  const safeSignatureUri = sanitizeImageUri(record.signatureDataUri);
  const calibrated = hasPhysicalScale(record);
  const scaleMmWidth = getReportScaleMmWidth(record);
  const roleKey: UserRole = record.signedByRole ?? 'qc_inspector';
  const roleStyle = ROLE_STYLES[roleKey];

  const activeDefects = record.defects.filter((d) => d.reviewState !== 'rejected');
  const criticalCount = activeDefects.filter((d) => d.severity === 'critical').length;
  const majorCount = activeDefects.filter((d) => d.severity === 'major').length;
  const minorCount = activeDefects.filter((d) => d.severity === 'minor').length;
  const checklistPassed = record.checklistResults.filter((c) => c.passed === true).length;
  const checklistTotal = record.checklistResults.length;
  const shiftLabel = record.shift.charAt(0).toUpperCase() + record.shift.slice(1);

  const qrPayload = `inspectai://certificate/${record.code}?hash=${fingerprint}&asset=${record.assetCode}&status=${record.status}`;
  const verificationQrSvg = buildVerificationQrSvg(qrPayload, 84);
  const hasCapa = Boolean(record.capaReport);
  const signoffSectionNum = hasCapa ? 6 : 5;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>InspectAI Certificate — ${escapeHtml(record.code)}</title>
  <style>
    :root {
      --bg: #F8FAFC;
      --surface: #FFFFFF;
      --border: #E4E4E7;
      --text: #09090B;
      --muted: #71717A;
      --subtle: #F4F4F5;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 28px 20px;
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, Helvetica, Arial, sans-serif;
      font-size: 13px;
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
    }
    .page {
      max-width: 960px;
      margin: 0 auto;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 32px 36px;
      box-shadow: 0 1px 3px rgba(9, 9, 11, 0.05);
    }
    .toolbar {
      max-width: 960px;
      margin: 0 auto 14px auto;
      display: flex;
      justify-content: flex-end;
      gap: 10px;
    }
    .btn-print {
      background: #18181B;
      color: #FAFAFA;
      border: 1px solid #18181B;
      border-radius: 8px;
      padding: 8px 16px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    .btn-print:hover { background: #27272A; }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 20px;
      padding-bottom: 20px;
      border-bottom: 1px solid var(--border);
      margin-bottom: 24px;
    }
    .brand-eyebrow {
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: var(--muted);
      margin-bottom: 4px;
    }
    .cert-title {
      margin: 0;
      font-size: 22px;
      font-weight: 700;
      letter-spacing: -0.02em;
      color: var(--text);
    }
    .cert-subtitle {
      margin: 4px 0 0 0;
      color: var(--muted);
      font-size: 12.5px;
    }
    .header-right {
      display: flex;
      align-items: flex-start;
      gap: 14px;
    }
    .header-meta {
      text-align: right;
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 6px;
    }
    .qr-header-box {
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 4px;
      background: #FFFFFF;
      line-height: 0;
      flex-shrink: 0;
    }
    .cert-code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 15px;
      font-weight: 700;
      color: var(--text);
    }
    .pill {
      display: inline-block;
      padding: 3px 10px;
      border-radius: 9999px;
      border: 1px solid var(--border);
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.04em;
      white-space: nowrap;
    }
    .kpi-strip {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 12px;
      margin-bottom: 24px;
    }
    .kpi-box {
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 12px 14px;
      background: #FAFAFA;
    }
    .kpi-label {
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--muted);
    }
    .kpi-value {
      font-size: 18px;
      font-weight: 700;
      margin-top: 4px;
      color: var(--text);
    }
    .kpi-sub {
      font-size: 11px;
      color: var(--muted);
      margin-top: 2px;
    }
    .section {
      margin-bottom: 26px;
      page-break-inside: avoid;
    }
    .section-title {
      font-size: 13px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--text);
      margin: 0 0 12px 0;
      padding-bottom: 6px;
      border-bottom: 1px solid var(--border);
    }
    .meta-table {
      width: 100%;
      border-collapse: collapse;
      border: 1px solid var(--border);
      border-radius: 8px;
      overflow: hidden;
    }
    .meta-table th,
    .meta-table td {
      padding: 9px 12px;
      border-bottom: 1px solid var(--border);
      border-right: 1px solid var(--border);
      text-align: left;
      vertical-align: top;
    }
    .meta-table tr:last-child th,
    .meta-table tr:last-child td { border-bottom: none; }
    .meta-table td:last-child { border-right: none; }
    .meta-table th {
      width: 18%;
      background: var(--subtle);
      color: var(--muted);
      font-size: 11.5px;
      font-weight: 600;
    }
    .meta-table td { width: 32%; font-weight: 500; }
    .specimen-frame {
      border: 1px solid var(--border);
      border-radius: 10px;
      background: #09090B;
      padding: 12px;
      text-align: center;
    }
    .specimen-stage {
      position: relative;
      display: inline-block;
      width: 100%;
      max-width: 720px;
      line-height: 0;
      overflow: hidden;
      border-radius: 6px;
    }
    .specimen-stage img {
      width: 100%;
      height: auto;
      display: block;
    }
    .bbox {
      position: absolute;
      border-radius: 4px;
      pointer-events: none;
    }
    .bbox-tag {
      position: absolute;
      left: -2px;
      color: #FFFFFF;
      font-size: 10px;
      font-weight: 700;
      line-height: 1.2;
      padding: 2px 6px;
      border-radius: 4px;
      white-space: nowrap;
      max-width: 280px;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .specimen-caption {
      margin-top: 8px;
      color: #A1A1AA;
      font-size: 11.5px;
      display: flex;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px;
    }
    .data-table {
      width: 100%;
      border-collapse: collapse;
      border: 1px solid var(--border);
      font-size: 12px;
    }
    .data-table th {
      background: var(--subtle);
      color: var(--muted);
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      padding: 9px 10px;
      text-align: left;
      border-bottom: 1px solid var(--border);
    }
    .data-table td {
      padding: 10px;
      border-bottom: 1px solid var(--border);
      vertical-align: top;
    }
    .data-table tr:last-child td { border-bottom: none; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 11.5px; }
    .center { text-align: center; }
    .cell-primary { font-weight: 600; color: var(--text); }
    .cell-sub { font-size: 11px; color: var(--muted); margin-top: 2px; }
    .tag-inline {
      display: inline-block;
      font-size: 9.5px;
      padding: 1px 5px;
      border-radius: 4px;
      background: #F4F4F5;
      border: 1px solid #D4D4D8;
      color: #3F3F46;
      vertical-align: middle;
    }
    .review-text { font-weight: 700; font-size: 11.5px; }
    .empty-cell { text-align: center; color: var(--muted); padding: 18px !important; font-style: italic; }
    .capa-meta-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 10px;
      margin-bottom: 12px;
      padding: 8px 12px;
      background: var(--subtle);
      border-radius: 8px;
      border: 1px solid var(--border);
    }
    .capa-containment {
      border: 1px solid #FDE68A;
      background: #FFFBEB;
      border-radius: 8px;
      padding: 12px 14px;
      margin-bottom: 14px;
    }
    .capa-whys {
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 12px 14px;
      margin-bottom: 14px;
      background: #FFFFFF;
    }
    .why-list {
      margin: 0;
      padding: 0;
      list-style: none;
      display: flex;
      flex-direction: column;
      gap: 7px;
    }
    .why-item {
      display: flex;
      align-items: flex-start;
      gap: 8px;
      font-size: 12px;
    }
    .why-badge {
      display: inline-block;
      flex-shrink: 0;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 10px;
      font-weight: 700;
      padding: 2px 6px;
      border-radius: 4px;
      background: #18181B;
      color: #FAFAFA;
      margin-top: 1px;
    }
    .capa-actions-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 12px;
    }
    .capa-action-card {
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 12px 14px;
      background: #FAFAFA;
    }
    .action-list {
      margin: 0;
      padding-left: 18px;
      font-size: 12px;
    }
    .action-list li { margin-bottom: 5px; }
    .summary-box {
      border: 1px solid var(--border);
      border-radius: 8px;
      background: #FAFAFA;
      padding: 14px 16px;
      font-size: 12.5px;
      color: var(--text);
      white-space: pre-line;
    }
    .signoff-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 16px;
      margin-top: 12px;
    }
    .signoff-card {
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 14px;
      background: #FFFFFF;
    }
    .signoff-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }
    .signoff-role {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--muted);
    }
    .signoff-line {
      min-height: 48px;
      border-bottom: 1px dashed #D4D4D8;
      margin: 10px 0 8px 0;
      display: flex;
      align-items: flex-end;
      font-style: italic;
      color: #3F3F46;
      font-size: 13px;
    }
    .signature-img {
      max-height: 46px;
      max-width: 100%;
      object-fit: contain;
      display: block;
    }
    .seal-row {
      display: flex;
      align-items: center;
      gap: 10px;
      margin-top: 8px;
    }
    .footer {
      margin-top: 24px;
      padding-top: 14px;
      border-top: 1px solid var(--border);
      display: flex;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px;
      font-size: 11px;
      color: var(--muted);
    }
    @media (max-width: 720px) {
      .page { padding: 20px; }
      .kpi-strip { grid-template-columns: repeat(2, 1fr); }
      .signoff-grid, .capa-actions-grid { grid-template-columns: 1fr; }
      .header { flex-direction: column; }
      .header-right { width: 100%; justify-content: space-between; }
      .header-meta { align-items: flex-start; text-align: left; }
    }
    @media print {
      body { background: #FFFFFF; padding: 0; }
      .toolbar { display: none; }
      .page { border: none; box-shadow: none; padding: 12px; max-width: 100%; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <button class="btn-print" onclick="window.print()">Print / Save as PDF</button>
  </div>
  <main class="page">
    <header class="header">
      <div>
        <div class="brand-eyebrow">InspectAI v2.0 · Automated Industrial Quality Assurance</div>
        <h1 class="cert-title">ISO Quality Inspection Certificate</h1>
        <p class="cert-subtitle">
          Standard Operating Procedure: ${escapeHtml(record.checklistName)} · Plant: ${escapeHtml(record.plantName)}
        </p>
      </div>
      <div class="header-right">
        <div class="header-meta">
          <div class="cert-code">${escapeHtml(record.code)}</div>
          <span class="pill" style="background:${statusStyle.bg};color:${statusStyle.text};border-color:${statusStyle.border};">
            ${statusStyle.label}
          </span>
          <div class="cell-sub">Issued: ${escapeHtml(formatDateTime(record.createdAt))}</div>
        </div>
        <div class="qr-header-box" title="Verify Certificate ${escapeHtml(record.code)}">
          ${verificationQrSvg}
        </div>
      </div>
    </header>

    <section class="kpi-strip">
      <div class="kpi-box">
        <div class="kpi-label">Disposition</div>
        <div class="kpi-value" style="font-size:14px;">${escapeHtml(DISPOSITION_LABELS[record.disposition])}</div>
        <div class="kpi-sub">${record.ncrStatus ? `NCR Status: ${escapeHtml(NCR_LABELS[record.ncrStatus])}` : 'No NCR Raised'}</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">Active Defects</div>
        <div class="kpi-value">${activeDefects.length}</div>
        <div class="kpi-sub">${criticalCount} Critical · ${majorCount} Major · ${minorCount} Minor</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">AI Confidence</div>
        <div class="kpi-value">${formatPercent(record.overallConfidence)}</div>
        <div class="kpi-sub">Threshold ≥ ${formatPercent(record.confidenceThreshold)} · ${Math.round(record.inferenceMs)} ms</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">${calibrated ? 'Optical Scale &amp; SOP' : 'Image Coordinates &amp; SOP'}</div>
        <div class="kpi-value">${checklistPassed} / ${checklistTotal}</div>
        <div class="kpi-sub">${calibrated ? `FOV ${scaleMmWidth.toFixed(0)} mm` : 'Image-relative · Not calibrated'} · ${record.synced ? 'Cloud Synced' : 'Queued Offline'}</div>
      </div>
    </section>

    <section class="section">
      <h2 class="section-title">1. Asset &amp; Inspection Metadata</h2>
      <table class="meta-table">
        <tr>
          <th>Inspection Code</th>
          <td class="mono">${escapeHtml(record.code)}${record.batchLotCode ? ` · Lot <span class="tag-inline">${escapeHtml(record.batchLotCode)}</span>` : ''}</td>
          <th>Asset</th>
          <td>${escapeHtml(record.assetName)} <span class="mono">(${escapeHtml(record.assetCode)})</span></td>
        </tr>
        <tr>
          <th>Plant / Site</th>
          <td>${escapeHtml(record.plantName)}</td>
          <th>Production Line</th>
          <td>${escapeHtml(record.lineName)}</td>
        </tr>
        <tr>
          <th>Inspector &amp; Role</th>
          <td>
            ${escapeHtml(record.inspectorName)} (${escapeHtml(shiftLabel)} Shift)
            <span class="pill" style="margin-left:6px;background:${roleStyle.bg};color:${roleStyle.text};border-color:${roleStyle.border};">${roleStyle.label}</span>
          </td>
          <th>Inspection Date</th>
          <td class="mono">${escapeHtml(formatDateTime(record.createdAt))}</td>
        </tr>
        <tr>
          <th>AI Engine</th>
          <td>${escapeHtml(PROVIDER_LABELS[record.aiProvider])}</td>
          <th>Model Version</th>
          <td class="mono">${escapeHtml(record.aiModelVersion)}</td>
        </tr>
        <tr>
          <th>${calibrated ? 'Calibrated FOV Scale' : 'Measurement Basis'}</th>
          <td class="mono">${calibrated ? `${scaleMmWidth.toFixed(1)} mm × ${(scaleMmWidth * SPECIMEN_ASPECT_RATIO).toFixed(1)} mm` : 'Image-relative coordinates · no physical scale'}</td>
          <th>Sync Traceability</th>
          <td>${record.synced ? `Synced (${escapeHtml(formatDateTime(record.syncedAt ?? record.createdAt))})` : 'Pending Offline Sync Queue'}</td>
        </tr>
      </table>
    </section>

    <section class="section">
      <h2 class="section-title">2. Annotated Visual Specimen Evidence</h2>
      <div class="specimen-frame">
        ${
          safeImageUri
            ? `
          <div class="specimen-stage">
            <img src="${safeImageUri}" alt="Inspected specimen for ${escapeHtml(record.assetCode)}" />
            ${renderBoundingBoxOverlays(record.defects.filter(d=>d.localized!==false && (!record.evidence || d.evidenceId===record.evidence[0]?.id)), scaleMmWidth, calibrated)}
          </div>
          `
            : `<div style="padding:32px;color:#A1A1AA;">Specimen image not embedded.</div>`
        }
        <div class="specimen-caption">
          <span>Model: ${escapeHtml(record.aiModelVersion)} · Inference: ${Math.round(record.inferenceMs)} ms · ${calibrated ? `Calibrated FOV: ${scaleMmWidth.toFixed(0)} mm` : 'Image-relative coordinates · not calibrated'}</span>
          <span>Detections Overlay: ${record.defects.length} total (${activeDefects.length} active)</span>
        </div>
      </div>
      ${(record.evidence ?? []).slice(1).map(item => `<div class="specimen-frame">
        <div class="specimen-stage"><img src="${sanitizeImageUri(item.imageUri)}" alt="${escapeHtml(item.angle)}" />
        ${renderBoundingBoxOverlays(record.defects.filter(d=>d.evidenceId===item.id && d.localized!==false), scaleMmWidth, false)}</div>
        <div class="specimen-caption">${escapeHtml(item.angle)} · ${escapeHtml(item.modelVersion)}</div></div>`).join('')}
    </section>

    <section class="section">
      <h2 class="section-title">3. Detected Non-Conformities, ${calibrated ? 'Metrology (mm)' : 'Image-relative Coordinates'} &amp; HITL Disposition</h2>
      <table class="data-table">
        <thead>
          <tr>
            <th style="width:4%;">#</th>
            <th style="width:18%;">Defect &amp; Category</th>
            <th style="width:11%;">ISO / Standard</th>
            <th style="width:9%;">Severity</th>
            <th style="width:17%;">Confidence &amp; ${calibrated ? 'Size (mm)' : 'Box in Image'}</th>
            <th style="width:13%;">Human Review</th>
            <th style="width:28%;">Root Cause &amp; Corrective Action</th>
          </tr>
        </thead>
        <tbody>
          ${renderDefectRows(record.defects, scaleMmWidth, calibrated)}
        </tbody>
      </table>
    </section>

    <section class="section">
      <h2 class="section-title">4. SOP Checklist Verification (${escapeHtml(record.checklistName)})</h2>
      <table class="data-table">
        <thead>
          <tr>
            <th style="width:12%;">Item Code</th>
            <th style="width:34%;">Inspection Criterion</th>
            <th style="width:16%;">Standard</th>
            <th style="width:10%;">Result</th>
            <th style="width:28%;">Notes</th>
          </tr>
        </thead>
        <tbody>
          ${renderChecklistRows(record)}
        </tbody>
      </table>
    </section>

    ${renderCapaSection(record.capaReport, 5)}

    <section class="section">
      <h2 class="section-title">${signoffSectionNum}. Engineering Summary, Digital Signature &amp; Verification Seal</h2>
      <div class="summary-box">
        ${escapeHtml(record.summaryNote || 'Automated visual inspection completed in compliance with active plant SOP.')}
      </div>
      <div class="signoff-grid">
        <div class="signoff-card">
          <div class="signoff-header">
            <span class="signoff-role">Inspecting Engineer</span>
            <span class="pill" style="font-size:10px;padding:1px 7px;background:${roleStyle.bg};color:${roleStyle.text};border-color:${roleStyle.border};">${roleStyle.label}</span>
          </div>
          <div class="signoff-line">
            ${
              safeSignatureUri
                ? `<img class="signature-img" src="${safeSignatureUri}" alt="Digital signature of ${escapeHtml(record.inspectorName)}" />`
                : `<span>${escapeHtml(record.inspectorName)}</span>`
            }
          </div>
          <div class="cell-primary" style="font-size:12px;">${escapeHtml(record.inspectorName)}</div>
          <div class="cell-sub">${safeSignatureUri ? 'Digitally Signed · ' : ''}Shift: ${escapeHtml(shiftLabel)} · ${escapeHtml(formatDateTime(record.createdAt))}</div>
        </div>
        <div class="signoff-card">
          <div class="signoff-role">Quality Assurance Lead</div>
          <div class="signoff-line">${record.ncrStatus === 'verified' ? 'Verified &amp; Countersigned' : ''}</div>
          <div class="cell-primary" style="font-size:12px;">${escapeHtml(DISPOSITION_LABELS[record.disposition])}</div>
          <div class="cell-sub">${record.ncrStatus ? `NCR Lifecycle: ${escapeHtml(NCR_LABELS[record.ncrStatus])}` : 'Release Authorized'}</div>
        </div>
        <div class="signoff-card">
          <div class="signoff-role">Digital Verification Seal</div>
          <div class="seal-row">
            <div style="border:1px solid #E4E4E7;border-radius:6px;padding:2px;line-height:0;flex-shrink:0;">
              ${buildVerificationQrSvg(qrPayload, 56)}
            </div>
            <div>
              <div class="mono" style="font-weight:700;font-size:11.5px;color:#09090B;">${fingerprint}</div>
              <div class="cell-sub">InspectAI Audit Hash</div>
              <div class="cell-sub">ID: ${escapeHtml(record.id)}</div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <footer class="footer">
      <span>Generated by InspectAI v2.0 Industrial Inspection Platform</span>
      <span class="mono">Fingerprint: ${fingerprint} · Exported: ${escapeHtml(formatDateTime(new Date().toISOString()))}</span>
    </footer>
  </main>
</body>
</html>`;
}

/**
 * Builds a structured, machine-readable JSON certificate report for ERP/MES ingestion.
 */
export function buildInspectionJsonReport(record: InspectionRecord): string {
  const calibrated = hasPhysicalScale(record);
  const scaleMmWidth = getReportScaleMmWidth(record);
  const activeDefects = record.defects.filter((d) => d.reviewState !== 'rejected');
  const confirmedDefects = record.defects.filter((d) => d.reviewState === 'confirmed').length;
  const rejectedDefects = record.defects.filter((d) => d.reviewState === 'rejected').length;
  const pendingDefects = record.defects.filter((d) => d.reviewState === 'pending').length;
  const checklistPassed = record.checklistResults.filter((c) => c.passed === true).length;

  const payload = {
    schemaVersion: 'inspectai.certificate.v2',
    exportedAt: new Date().toISOString(),
    certificateFingerprint: computeCertificateFingerprint(record),
    summary: {
      code: record.code,
      status: record.status,
      disposition: record.disposition,
      ncrStatus: record.ncrStatus ?? null,
      signedByRole: record.signedByRole ?? 'qc_inspector',
      hasDigitalSignature: Boolean(record.signatureDataUri),
      hasCapaReport: Boolean(record.capaReport),
      measurementBasis: calibrated ? 'physical_mm' : 'image_relative',
      scaleMmWidth: calibrated ? scaleMmWidth : null,
      batchLotCode: record.batchLotCode ?? null,
      totalDefects: record.defects.length,
      activeDefects: activeDefects.length,
      criticalDefects: activeDefects.filter((d) => d.severity === 'critical').length,
      majorDefects: activeDefects.filter((d) => d.severity === 'major').length,
      minorDefects: activeDefects.filter((d) => d.severity === 'minor').length,
      confirmedDefects,
      rejectedDefects,
      pendingDefects,
      checklistPassed,
      checklistTotal: record.checklistResults.length,
    },
    metrologyMm: calibrated
      ? record.defects.map((defect) => ({
          defectId: defect.id,
          label: defect.label,
          ...computeDefectDimensionsMm(defect, scaleMmWidth),
        }))
      : null,
    imageCoordinates: record.defects.filter(defect => defect.localized !== false).map((defect) => ({
      defectId: defect.id,
      evidenceId: defect.evidenceId ?? null,
      localized: defect.localized !== false,
      label: defect.label,
      x: defect.bbox.x,
      y: defect.bbox.y,
      width: defect.bbox.width,
      height: defect.bbox.height,
    })),
    record,
  };

  return JSON.stringify(payload, null, 2);
}

function buildMobileShareTextSummary(record: InspectionRecord): string {
  const fingerprint = computeCertificateFingerprint(record);
  const calibrated = hasPhysicalScale(record);
  const scaleMmWidth = getReportScaleMmWidth(record);
  const activeDefects = record.defects.filter((d) => d.reviewState !== 'rejected');
  const defectLines =
    activeDefects.length === 0
      ? '  - None detected'
      : activeDefects
          .map((d, i) => {
            const size = calibrated
              ? (() => {
                  const dims = computeDefectDimensionsMm(d, scaleMmWidth);
                  return `${dims.widthMm}x${dims.heightMm}mm`;
                })()
              : `${(d.bbox.width * 100).toFixed(1)}x${(d.bbox.height * 100).toFixed(1)}% image`;
            return `  ${i + 1}. [${d.severity.toUpperCase()}] ${d.label} (${d.isoCode}) — ${formatPercent(d.confidence)} · ${size} (${d.reviewState})`;
          })
          .join('\n');

  const checklistPassed = record.checklistResults.filter((c) => c.passed === true).length;
  const capaLine = record.capaReport
    ? `CAPA 5-Why (${record.capaReport.isoClause}): Due ${record.capaReport.targetDueDate} — ${record.capaReport.immediateContainment}`
    : 'CAPA Report: Not attached';

  return [
    `InspectAI v2.0 ISO Quality Inspection Certificate`,
    `==========================================`,
    `Certificate: ${record.code}${record.batchLotCode ? ` (Lot ${record.batchLotCode})` : ''}`,
    `Status: ${record.status.toUpperCase()} | Disposition: ${DISPOSITION_LABELS[record.disposition]}`,
    `Asset: ${record.assetName} (${record.assetCode})`,
    `Plant / Line: ${record.plantName} · ${record.lineName}`,
    `Inspector: ${record.inspectorName} [${ROLE_STYLES[record.signedByRole ?? 'qc_inspector'].label}] (${record.shift} shift)`,
    `Date: ${formatDateTime(record.createdAt)}`,
    `AI Model: ${record.aiModelVersion} (${Math.round(record.inferenceMs)} ms, conf ${formatPercent(record.overallConfidence)}, ${calibrated ? `FOV ${scaleMmWidth}mm` : 'image-relative coordinates; not calibrated'})`,
    ``,
    `Detected Non-Conformities (${activeDefects.length} active / ${record.defects.length} total):`,
    defectLines,
    ``,
    `SOP Checklist (${record.checklistName}): ${checklistPassed}/${record.checklistResults.length} passed`,
    capaLine,
    `Notes: ${record.summaryNote || 'N/A'}`,
    `Verification Seal: ${fingerprint}`,
  ].join('\n');
}

function sanitizeFilename(code: string): string {
  return code.replace(/[^a-zA-Z0-9_-]/g, '_');
}

/**
 * Exports an inspection certificate cross-platform:
 * - Web: Triggers a real browser file download (Blob + anchor download), with printable window fallback.
 * - iOS / Android: Opens the native OS Share sheet via React Native `Share.share`.
 */
export async function exportInspectionReport(
  record: InspectionRecord,
  format: ReportExportFormat
): Promise<ReportExportResult> {
  try {
    const content =
      format === 'html' ? buildInspectionHtmlReport(record) : buildInspectionJsonReport(record);
    const extension = format === 'html' ? 'html' : 'json';
    const mimeType =
      format === 'html' ? 'text/html;charset=utf-8' : 'application/json;charset=utf-8';
    const filename = `InspectAI_${sanitizeFilename(record.code)}.${extension}`;

    if (Platform.OS === 'web' && typeof document !== 'undefined' && typeof window !== 'undefined') {
      try {
        const blob = new Blob([content], { type: mimeType });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = filename;
        anchor.style.display = 'none';
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        setTimeout(() => {
          URL.revokeObjectURL(url);
        }, 1500);

        return {
          ok: true,
          message: `Downloaded ${filename} (${Math.max(1, Math.round(content.length / 1024))} KB)`,
        };
      } catch {
        const popup = window.open('', '_blank', 'noopener,noreferrer');
        if (popup) {
          popup.document.open();
          popup.document.write(
            format === 'html'
              ? content
              : `<pre style="font-family:monospace;white-space:pre-wrap;padding:24px;">${escapeHtml(content)}</pre>`
          );
          popup.document.close();
          return {
            ok: true,
            message: `Opened ${filename} in a new printable tab.`,
          };
        }
        return {
          ok: false,
          message: 'Browser blocked file download and popup window. Please allow downloads for this site.',
        };
      }
    }

    let shareMessage = content;
    if (format === 'html') {
      shareMessage = buildMobileShareTextSummary(record);
    } else if (content.length > 180_000) {
      const lightweightRecord: InspectionRecord = {
        ...record,
        imageUri:
          record.imageUri.length > 4096
            ? `[embedded-image-omitted-for-mobile-share:${record.imageUri.length}-bytes]`
            : record.imageUri,
      };
      shareMessage = buildInspectionJsonReport(lightweightRecord);
    }

    const shareResult = await Share.share({
      title: `InspectAI Certificate ${record.code}`,
      message: shareMessage,
    });

    if (shareResult.action === Share.dismissedAction) {
      return {
        ok: true,
        message: 'Share sheet closed before sending.',
      };
    }

    return {
      ok: true,
      message: `Shared ${format.toUpperCase()} certificate for ${record.code}.`,
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'Unexpected export error';
    return {
      ok: false,
      message: `Failed to export ${format.toUpperCase()} report: ${detail}`,
    };
  }
}

/**
 * Optional Web print helper: opens the ISO certificate HTML in a dedicated print preview window.
 */
export async function printInspectionReport(record: InspectionRecord): Promise<ReportExportResult> {
  if (Platform.OS !== 'web' || typeof window === 'undefined') {
    return exportInspectionReport(record, 'html');
  }
  try {
    const html = buildInspectionHtmlReport(record);
    const printWindow = window.open('', '_blank', 'width=1024,height=840');
    if (!printWindow) {
      return exportInspectionReport(record, 'html');
    }
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => {
      try {
        printWindow.print();
      } catch {
        // User can trigger Print from the certificate toolbar
      }
    }, 350);
    return {
      ok: true,
      message: `Opened print preview for ${record.code}.`,
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'Print preview failed';
    return { ok: false, message: detail };
  }
}
