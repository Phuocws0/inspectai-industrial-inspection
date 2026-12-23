import { authenticatedFetch } from './workspaceApi';
/**
 * InspectAI 5-Why Root-Cause & 8D CAPA Copilot (v2.0)
 *
 * - Attempts live Backend AI CAPA endpoint (`POST ${backendUrl}/api/v1/capa/generate`) when
 *   `useLiveBackendSync` is enabled and online.
 * - Falls back cleanly to a domain-calibrated ISO 9001 / IPC-A-610 / AWS D1.1 / ISO 2768-f
 *   local 8D CAPA engine tailored to the record's detected defects, severity, and failed SOP gates.
 */

import type {
  AiEngineConfig,
  CapaReport,
  CapaSource,
  DefectCategory,
  DefectSeverity,
  DetectedDefect,
  InspectionRecord,
} from '../types/inspection';

const SEVERITY_PRIORITY: Record<DefectSeverity, number> = {
  critical: 3,
  major: 2,
  minor: 1,
};

interface DomainCapaTemplate {
  rootCauseCategory: string;
  isoClause: string;
  buildFiveWhys: (record: InspectionRecord, primary: DetectedDefect) => string[];
  correctiveBase: string[];
  preventiveBase: string[];
}

const CATEGORY_CAPA_TEMPLATES: Partial<Record<DefectCategory, DomainCapaTemplate>> = {
  surface_crack: {
    rootCauseCategory: 'Material / Thermomechanical Fatigue & Stress Concentration (6M: Material & Machine)',
    isoClause: 'ISO 9001:2015 §10.2 · ASTM E1417 §7.2',
    buildFiveWhys: (record, primary) => [
      `Why 1: ${primary.label} (${primary.isoCode}, ${(primary.confidence * 100).toFixed(1)}% AI conf) was detected on ${record.assetName} (${record.assetCode}).`,
      `Why 2: Cyclic thermal-mechanical stress exceeded local fatigue endurance limit near surface stress concentrators during operation on ${record.lineName}.`,
      `Why 3: Sub-surface micro-notches and peak thermal ramp transients accelerated intergranular crack initiation ahead of scheduled overhaul.`,
      `Why 4: Previous interval visual checks lacked calibrated optical macro-NDT thresholding to catch incipient micro-cracks under 0.5 mm.`,
      `Why 5: Preventive NDT inspection cadence and thermal ramp controller alarm limits were not dynamically coupled to cumulative operating load hours.`,
    ],
    correctiveBase: [
      'Perform 100% Fluorescent Penetrant Inspection (FPI) or ultrasonic shear-wave NDT across sister components from the same heat lot.',
      'Replace affected component and audit thermal/load ramp telemetry logs on the operating asset prior to return-to-service.',
    ],
    preventiveBase: [
      'Shorten macro-optical NDT inspection interval by 25% for high-cycle assets exceeding 3,500 operating hours.',
      'Export confirmed crack bounding boxes into the Active Learning retraining set to tighten early-stage crack sensitivity.',
      'Update Process FMEA (PFMEA) detection rating and lock PLC thermal ramp-rate interlocks.',
    ],
  },
  solder_bridge: {
    rootCauseCategory: 'Method & Machine / Stencil Paste Volume & Reflow Profile Drift (6M: Method)',
    isoClause: 'IPC-A-610H Class 3 §8.3.5.7 · ISO 9001:2015 §8.7',
    buildFiveWhys: (record, primary) => [
      `Why 1: ${primary.label} (${primary.isoCode}) shorted adjacent fine-pitch pins on ${record.assetName} (${record.assetCode}).`,
      `Why 2: Excess solder paste volume collapsed across the 0.5 mm lead pitch gap during reflow peak soak on ${record.lineName}.`,
      `Why 3: Stencil underside paste bleed accumulated after extended print cycles without automated solvent wipe verification.`,
      `Why 4: Solder Paste Inspection (SPI) upper volume alarm limit was set too wide (+35%) for Class 3 fine-pitch QFP apertures.`,
      `Why 5: Stencil cleaning frequency and squeegee pressure checks were time-based rather than tied to SPC paste-height trend drift.`,
    ],
    correctiveBase: [
      'Quarantine all PCB panels produced since last verified stencil clean; rework bridged leads under stereo microscope and verify continuity/isolation via ICT.',
      'Clean SMT stencil aperture underside, verify squeegee blade wear, and re-run 5-zone reflow thermal profiler verification.',
    ],
    preventiveBase: [
      'Tighten SPI volume upper control limit to ±20% on fine-pitch QFP/BGA footprints with automatic line-stop interlock.',
      'Reduce stencil aperture area ratio by 8% on next Gerber revision and add confirmed bridge crops to AOI Active Learning dataset.',
      'Institute shift-start SPI + AOI golden-board verification sign-off in SOP.',
    ],
  },
  weld_porosity: {
    rootCauseCategory: 'Environment & Method / Shielding Gas Turbulence & Base Prep (6M: Environment)',
    isoClause: 'AWS D1.1 Table 6.1 · ISO 5817 Level B · ISO 9001 §10.2',
    buildFiveWhys: (record, primary) => [
      `Why 1: ${primary.label} (${primary.isoCode}) formed along the weld crown of ${record.assetName} (${record.assetCode}).`,
      `Why 2: Entrapped gas pockets failed to escape the molten weld pool prior to solidification on ${record.lineName}.`,
      `Why 3: Ar/CO2 shielding gas coverage was disrupted by bay cross-drafts and residual mill scale / moisture along the bevel face.`,
      `Why 4: Gas regulator flowmeter drift and pre-weld joint degreasing/grinding verification were not recorded before arc strike.`,
      `Why 5: Welding Procedure Specification (WPS) setup sheet lacked a mandatory gas-flow and dew-point pre-weld hold point.`,
    ],
    correctiveBase: [
      'Air-carbon arc gouge defective weld segment to sound metal, re-prep bevel to bright steel, re-weld per qualified WPS, and verify 100% via UT/RT.',
      'Inspect shielding gas hoses for leaks, calibrate flowmeter to 18 L/min, and deploy portable wind screens around weld bay.',
    ],
    preventiveBase: [
      'Add mandatory digital pre-weld checklist gate verifying gas flow rate, nozzle spatter cleanliness, and joint dryness.',
      'Store filler wire spools in heated dry cabinets (RH < 40%) and audit WPS compliance weekly.',
      'Retrain edge vision model with confirmed porosity cluster labels for inline weld-cell monitoring.',
    ],
  },
  dimensional_burr: {
    rootCauseCategory: 'Machine / Cutting Tool Insert Wear & Deburring SOP Gap (6M: Machine)',
    isoClause: 'ISO 13715 · ISO 2768-f · ISO 9001:2015 §8.5.1',
    buildFiveWhys: (record, primary) => [
      `Why 1: ${primary.label} (${primary.isoCode}) protruded beyond edge-break tolerance on ${record.assetName} (${record.assetCode}).`,
      `Why 2: Plastic metal tear-out occurred during the final chamfering/boring exit pass on ${record.lineName}.`,
      `Why 3: Carbide finishing insert exceeded optimal flank-wear life (VB > 0.25 mm), increasing cutting forces on 6061-T6 alloy.`,
      `Why 4: CNC tool-life counter was not synchronized with actual part count after an intermediate batch changeover.`,
      `Why 5: Automated spindle-load monitoring and mandatory post-machining ceramic brush deburring verification were not enforced in the CNC program.`,
    ],
    correctiveBase: [
      'Quarantine machined lot back to last passing CMM first-article check; deburr affected bores via calibrated ceramic cross-hole brush and re-gauge sealing lands.',
      'Index/replace carbide finishing insert on affected spindle and verify surface finish + Ø datum tolerance on 3 consecutive test pieces.',
    ],
    preventiveBase: [
      'Enforce automatic CNC tool-life hard stop at 85% rated insert life with spindle torque spike alarm.',
      'Integrate automated chamfer-deburr toolpath into NC G-code and update First-Article Inspection (FAI) checklist.',
      'Feed confirmed burr annotations into Active Learning dataset to enhance telecentric vision recall.',
    ],
  },
  corrosion: {
    rootCauseCategory: 'Environment & Coating Integrity / Thermal Oxidation or Chemical Ingress (6M: Environment)',
    isoClause: 'ISO 8501-1 · ISO 14919 · ISO 9001:2015 §10.2',
    buildFiveWhys: (record, primary) => [
      `Why 1: ${primary.label} (${primary.isoCode}) degraded the protective surface of ${record.assetName} (${record.assetCode}).`,
      `Why 2: Localized breakdown of thermal/anti-corrosion barrier allowed oxidative/corrosive attack on the base substrate.`,
      `Why 3: Elevated operating humidity, trace sulfur/chloride ingress, or localized hot-spots exceeded coating design envelope.`,
      `Why 4: Routine environmental/coolant chemistry sampling did not flag contaminant concentration excursions in time.`,
      `Why 5: Coating thickness verification and corrosion-inhibitor titration limits were not integrated into preventive maintenance alerts.`,
    ],
    correctiveBase: [
      'Quantify pit depth via optical/laser profilometer; quarantine parts exceeding substrate wall-loss allowance for strip-and-recoat.',
      'Sample process media/atmosphere for sulfur, chloride, and pH deviations and restore chemical filtration immediately.',
    ],
    preventiveBase: [
      'Implement bi-weekly coating thickness (DFT) and process-fluid chemistry SPC charting with automated warning thresholds.',
      'Upgrade protective coating spec or corrosion inhibitor dosing schedule in asset maintenance plan.',
      'Retrain InspectAI corrosion classifier using confirmed pit/spallation images from this plant.',
    ],
  },
  misalignment: {
    rootCauseCategory: 'Machine & Method / Placement Calibration or Thermal Pad Asymmetry (6M: Machine)',
    isoClause: 'IPC-A-610H §8.3.2.1 · ISO 9001:2015 §8.5.1',
    buildFiveWhys: (record, primary) => [
      `Why 1: ${primary.label} (${primary.isoCode}) exceeded positional tolerance on ${record.assetName} (${record.assetCode}).`,
      `Why 2: Asymmetric wetting/clamping forces shifted the feature off its nominal datum axis during processing on ${record.lineName}.`,
      `Why 3: Feeder/fixture calibration drifted beyond ±0.05 mm repeatability window following recent product changeover.`,
      `Why 4: Post-changeover optical alignment verification relied on manual spot checks rather than closed-loop vision feedback.`,
      `Why 5: Standard setup procedure lacked a locked fiducial alignment calibration sign-off gate before full-rate production.`,
    ],
    correctiveBase: [
      'Sort lot 100% via AOI/optical gauge; rework misaligned components/assemblies and verify electrical or mechanical fit.',
      'Recalibrate placement nozzle / clamping datum fixture and run 5-piece capability verification (Cpk >= 1.33).',
    ],
    preventiveBase: [
      'Enforce mandatory optical fiducial calibration check after every line changeover.',
      'Review CAD/Gerber thermal pad symmetry or fixture locating pins to eliminate systematic skew.',
      'Add confirmed misalignment crops to Active Learning retraining queue.',
    ],
  },
  coating_void: {
    rootCauseCategory: 'Method / Surface Pre-Treatment & Degreasing Contamination (6M: Method)',
    isoClause: 'MIL-A-8625 Type III · ISO 9001:2015 §8.5.1',
    buildFiveWhys: (record, primary) => [
      `Why 1: ${primary.label} (${primary.isoCode}) exposed bare substrate on ${record.assetName} (${record.assetCode}).`,
      `Why 2: Protective anodizing/coating film failed to nucleate uniformly across the affected flange region.`,
      `Why 3: Residual CNC machining coolant film remained trapped on the surface entering the anodizing/coating bath.`,
      `Why 4: Alkaline degreasing tank concentration depleted below target titration range during high-throughput shifts.`,
      `Why 5: Pre-coat water-break cleanliness test and bath titration checks were performed daily instead of per-shift.`,
    ],
    correctiveBase: [
      'Segregate affected lot; evaluate sealing-face criticality and route non-conforming units for strip, re-clean, and re-anodize.',
      'Titrate and replenish alkaline degreasing + rinse baths immediately; verify water-break-free test on 5 sample coupons.',
    ],
    preventiveBase: [
      'Move degreasing tank titration and ultrasonic wash temperature logging to per-shift digital SOP checkpoints.',
      'Install automated conductivity/oil-skimmer sensors on pre-treatment rinse tanks.',
      'Include confirmed coating void labels in next InspectAI model retraining cycle.',
    ],
  },
};

function computeDueDateIso(daysAhead: number): string {
  const target = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
  return target.toISOString().slice(0, 10);
}

/**
 * Generates a rich, deterministic, domain-calibrated ISO 5-Why & 8D CAPA report locally offline.
 */
export function buildLocalIsoCapaReport(record: InspectionRecord): CapaReport {
  const activeDefects = [...record.defects]
    .filter((d) => d.reviewState !== 'rejected')
    .sort((a, b) => {
      const sevDiff = SEVERITY_PRIORITY[b.severity] - SEVERITY_PRIORITY[a.severity];
      if (sevDiff !== 0) return sevDiff;
      return b.confidence - a.confidence;
    });

  const failedChecklistItems = record.checklistResults.filter((c) => c.passed === false);
  const generatedAt = new Date().toISOString();

  if (activeDefects.length === 0) {
    return {
      generatedAt,
      fiveWhys: [
        `Why 1: Inspection ${record.code} on ${record.assetName} (${record.assetCode}) cleared all visual AI defect thresholds with zero active non-conformities.`,
        `Why 2: Optical edge inspection (${record.aiModelVersion}) and SOP checks on ${record.lineName} confirmed process stability within control limits.`,
        `Why 3: Upstream process parameters and preventive maintenance schedules kept tooling and surface finish within specification.`,
        `Why 4: Standard work instructions and calibrated illumination maintained high AI confidence (${(record.overallConfidence * 100).toFixed(1)}%).`,
        `Why 5: Continuous quality monitoring ensures early anomaly capture before defects propagate downstream.`,
      ],
      rootCauseCategory: 'Preventive Conformance Verification (No Non-Conformity Active)',
      immediateContainment: `No containment required. Lot associated with ${record.code} (${record.assetCode}) is approved for standard release under ${record.checklistName}.`,
      correctiveActions: [
        'Archive signed ISO Inspection Certificate and retain specimen evidence for full lot traceability.',
        ...(failedChecklistItems.length > 0
          ? failedChecklistItems.map(
              (c) => `Close advisory checklist item ${c.code} (${c.title}) prior to final shift handoff.`
            )
          : ['Continue standard sampling cadence per active plant quality plan.']),
      ],
      preventiveActions: [
        'Log passing inspection telemetry into 7-day SPC trend monitoring to track baseline asset health.',
        'Maintain periodic camera illumination and mm-scale calibration verification at shift start.',
        'Review quarterly asset maintenance window to preserve >90% fleet health index.',
      ],
      targetDueDate: computeDueDateIso(14),
      isoClause: `ISO 9001:2015 §8.6 · ${record.checklistName}`,
      source: 'iso_engine',
    };
  }

  const primary = activeDefects[0];
  const secondary = activeDefects[1];
  const template = CATEGORY_CAPA_TEMPLATES[primary.category] ?? {
    rootCauseCategory: 'Visual non-conformance — cause to be investigated',
    isoClause: 'Inspection specification / corrective action procedure',
    buildFiveWhys: () => [
      `Why 1: ${primary.label} was recorded on ${record.assetCode}.`,
      'Why 2: Verify the finding using a second view or appropriate measurement.',
      'Why 3: Identify the operation or material associated with the verified non-conformance.',
      'Why 4: Determine which process control failed to prevent or detect the defect.',
      'Why 5: Confirm the underlying cause through evidence and document the corrective action.',
    ],
    correctiveBase: ['Inspect and segregate affected items; verify the applicable acceptance criteria.'],
    preventiveBase: ['Review the inspection template and record confirmed findings for future evaluation.'],
  };

  const hasCritical = activeDefects.some((d) => d.severity === 'critical');
  const dueDays = hasCritical ? 3 : primary.severity === 'major' ? 7 : 14;

  const containmentPrefix = hasCritical
    ? `IMMEDIATE QUARANTINE (D3): Stop and segregate all units from ${record.lineName} (${record.assetCode}) produced since last passing inspection. Open NCR under ${record.code} and apply physical Red-Tag hold.`
    : `CONTAINMENT HOLD (D3): Segregate affected unit(s) for ${record.assetCode} (${record.code}) on ${record.lineName} and perform 100% visual sort on current shift batch.`;

  const correctiveActions: string[] = [
    primary.recommendedAction,
    ...(secondary ? [`Secondary finding (${secondary.label}): ${secondary.recommendedAction}`] : []),
    ...template.correctiveBase,
    ...failedChecklistItems
      .slice(0, 2)
      .map(
        (item) =>
          `Remediate failed SOP gate ${item.code} (${item.standard}): verify "${item.title}" passes re-inspection.`
      ),
  ];

  // Deduplicate cleanly while preserving order
  const uniqueCorrective = Array.from(new Set(correctiveActions)).slice(0, 5);

  return {
    generatedAt,
    fiveWhys: template.buildFiveWhys(record, primary),
    rootCauseCategory: template.rootCauseCategory,
    immediateContainment: containmentPrefix,
    correctiveActions: uniqueCorrective,
    preventiveActions: template.preventiveBase,
    targetDueDate: computeDueDateIso(dueDays),
    isoClause: template.isoClause,
    source: 'iso_engine',
  };
}

function normalizeRemoteCapa(raw: unknown): CapaReport | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const fiveWhys = Array.isArray(obj.fiveWhys)
    ? obj.fiveWhys.map((w) => String(w ?? '').trim()).filter(Boolean)
    : [];
  const correctiveActions = Array.isArray(obj.correctiveActions)
    ? obj.correctiveActions.map((w) => String(w ?? '').trim()).filter(Boolean)
    : [];
  const preventiveActions = Array.isArray(obj.preventiveActions)
    ? obj.preventiveActions.map((w) => String(w ?? '').trim()).filter(Boolean)
    : [];

  if (fiveWhys.length === 0 || correctiveActions.length === 0) {
    return null;
  }

  const rawSource = String(obj.source ?? 'ai_backend');
  const source: CapaSource =
    rawSource === 'cloud_llm' || rawSource === 'iso_engine' || rawSource === 'ai_backend'
      ? rawSource
      : 'ai_backend';

  return {
    generatedAt:
      typeof obj.generatedAt === 'string' && obj.generatedAt.trim()
        ? obj.generatedAt
        : new Date().toISOString(),
    fiveWhys,
    rootCauseCategory:
      typeof obj.rootCauseCategory === 'string' && obj.rootCauseCategory.trim()
        ? obj.rootCauseCategory.trim()
        : 'Process & Equipment Root Cause Analysis',
    immediateContainment:
      typeof obj.immediateContainment === 'string' && obj.immediateContainment.trim()
        ? obj.immediateContainment.trim()
        : 'Quarantine affected lot and verify adjacent units under active NCR.',
    correctiveActions,
    preventiveActions:
      preventiveActions.length > 0
        ? preventiveActions
        : ['Update SOP inspection cadence and export confirmed defects to Active Learning pipeline.'],
    targetDueDate:
      typeof obj.targetDueDate === 'string' && obj.targetDueDate.trim()
        ? obj.targetDueDate.trim()
        : computeDueDateIso(7),
    isoClause:
      typeof obj.isoClause === 'string' && obj.isoClause.trim()
        ? obj.isoClause.trim()
        : 'ISO 9001:2015 §10.2',
    source,
  };
}

/**
 * Generates an 8D CAPA & 5-Why report for an inspection record.
 * Calls live backend `POST ${config.backendUrl}/api/v1/capa/generate` first when
 * `useLiveBackendSync` is enabled and online, with seamless local ISO engine fallback.
 */
export async function generateCapaReport(
  record: InspectionRecord,
  config: AiEngineConfig
): Promise<CapaReport> {
  const canCallBackend =
    Boolean(config.useLiveBackendSync) &&
    !config.offlineMode &&
    Boolean(config.backendUrl?.trim());

  if (canCallBackend) {
    const base = config.backendUrl.trim().replace(/\/+$/, '');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);

    try {
      // Omit oversized base64 image payload from CAPA JSON request to keep network call fast
      const lightweightRecord: InspectionRecord = {
        ...record,
        imageUri:
          record.imageUri.length > 2048 ? '[omitted-for-capa-analysis]' : record.imageUri,
      };
      const res = await authenticatedFetch(`${base}/api/v1/capa/generate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ record: lightweightRecord }),
        signal: controller.signal,
      });

      if (res.ok) {
        const json = (await res.json()) as { ok?: boolean; capa?: unknown };
        const parsed = normalizeRemoteCapa(json.capa ?? json);
        if (parsed) {
          return parsed;
        }
      }
    } catch {
      // Seamless fallback to offline ISO 5-Why / 8D CAPA engine below
    } finally {
      clearTimeout(timer);
    }
  }

  return buildLocalIsoCapaReport(record);
}
