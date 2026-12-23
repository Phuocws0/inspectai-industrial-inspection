import React, { useEffect, useMemo, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  AlertCircle,
  Check,
  Crosshair,
  EyeOff,
  MessageSquare,
  Plus,
  Ruler,
  ShieldCheck,
  Wrench,
  X,
} from 'lucide-react-native';
import { useI18n } from '../../i18n/I18nProvider';
import { TRAINED_DEFECT_LABELS, VISUAL_REVIEW_ACTION } from '../../data/trainedDefectProfiles';
import { sanitizeBoundingBox } from '../../schemas/inspectionSchemas';
import { useTheme } from '../../theme/ThemeProvider';
import { RADIUS, TYPOGRAPHY } from '../../theme/tokens';
import type {
  BoundingBox,
  DefectCategory,
  DefectReviewState,
  DefectSeverity,
  DetectedDefect,
  UnitSystem,
} from '../../types/inspection';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Dialog,
  EmptyState,
  Input,
  Select,
  TextArea,
  type BadgeVariant,
  type SelectOption,
} from '../ui';
import { formatDefectDimensions } from './BoundingBoxCanvas';

export interface DefectReviewPanelProps {
  defects: DetectedDefect[];
  confidenceThreshold: number;
  selectedDefectId: string | null;
  onSelectDefect: (id: string) => void;
  onReviewDefect: (
    defectId: string,
    state: DefectReviewState,
    note?: string
  ) => void;
  onAddManualDefect: (
    defect: Omit<DetectedDefect, 'id' | 'reviewState'>
  ) => void;
  hasRunAi?: boolean;
  /** v2.0 Pre-filled bounding box from canvas drag-to-annotate */
  pendingDrawnBbox?: BoundingBox | null;
  onClearDrawnBbox?: () => void;
  /** v2.0 Optical frame calibration width in mm */
  scaleMmWidth?: number;
  unitSystem?: UnitSystem;
  aspectRatio?: number;
}

type RegionPresetKey =
  | 'center'
  | 'top_left'
  | 'top_right'
  | 'bottom_left'
  | 'bottom_right';

interface RegionPreset {
  key: RegionPresetKey;
  label: string;
  bbox: BoundingBox;
}

const REGION_PRESETS: RegionPreset[] = [
  {
    key: 'center',
    label: 'Center',
    bbox: { x: 0.38, y: 0.36, width: 0.24, height: 0.26 },
  },
  {
    key: 'top_left',
    label: 'Top Left',
    bbox: { x: 0.11, y: 0.14, width: 0.24, height: 0.24 },
  },
  {
    key: 'top_right',
    label: 'Top Right',
    bbox: { x: 0.65, y: 0.14, width: 0.24, height: 0.24 },
  },
  {
    key: 'bottom_left',
    label: 'Bottom Left',
    bbox: { x: 0.11, y: 0.6, width: 0.24, height: 0.24 },
  },
  {
    key: 'bottom_right',
    label: 'Bottom Right',
    bbox: { x: 0.65, y: 0.6, width: 0.24, height: 0.24 },
  },
];

const CATEGORY_OPTIONS: SelectOption<DefectCategory>[] = [
  {
    value: 'surface_crack',
    label: 'Surface Crack / Fracture',
    badge: 'ISO-9001',
    description: 'Linear fatigue cracks, weld toe fissures, stress fractures',
  },
  {
    value: 'weld_porosity',
    label: 'Weld Porosity / Cavity',
    badge: 'AWS-D1.1',
    description: 'Clustered surface blowholes, gas cavities, pinholes',
  },
  {
    value: 'solder_bridge',
    label: 'Solder Bridge / Short',
    badge: 'IPC-610',
    description: 'Fine-pitch lead bridging or excess reflow solder',
  },
  {
    value: 'corrosion',
    label: 'Corrosion / Thermal Pitting',
    badge: 'ISO-8501',
    description: 'Oxidation pitting, TBC spallation, chemical residue',
  },
  {
    value: 'misalignment',
    label: 'Component Misalignment',
    badge: 'IPC-610',
    description: 'Tombstoning, placement skew, fixture datum offset',
  },
  {
    value: 'coating_void',
    label: 'Coating Void / Delamination',
    badge: 'MIL-8625',
    description: 'Anodizing void, bare substrate patch, peeling film',
  },
  {
    value: 'dimensional_burr',
    label: 'Dimensional Burr / Edge Ridge',
    badge: 'ISO-13715',
    description: 'Machined bore burr, plastic tear-out, sharp ridge',
  },
  ...Object.entries(TRAINED_DEFECT_LABELS).map(([value, label]) => ({
    value: value as DefectCategory, label, description: 'Visual inspection finding',
  })),
];

const DEFAULT_ISO_BY_CATEGORY: Partial<Record<DefectCategory, string>> & { surface_crack: string } = {
  surface_crack: 'ISO-9001-NDT-04',
  weld_porosity: 'AWS-D1.1-6.1-POR',
  solder_bridge: 'IPC-A-610-8.3.5.7',
  corrosion: 'ISO-8501-1-COR',
  misalignment: 'IPC-A-610-8.3.2.1',
  coating_void: 'MIL-A-8625-VOID',
  dimensional_burr: 'ISO-13715-BURR',
};

const DEFAULT_ACTION_BY_CATEGORY: Partial<Record<DefectCategory, string>> = {
  surface_crack:
    'Quarantine unit under NCR and verify discontinuity depth via FPI / ultrasonic NDT.',
  weld_porosity:
    'Gouge porous weld segment to sound metal, verify shielding gas flow, and re-weld per WPS.',
  solder_bridge:
    'Hold PCB assembly; rework bridged leads with fine desoldering braid and inspect isolation.',
  corrosion:
    'Measure pit depth via optical profilometer and schedule surface passivation or recoating.',
  misalignment:
    'Verify placement against CAD datum and rework component alignment before release.',
  coating_void:
    'Inspect degreasing pre-treatment logs and perform spot passivation or batch recoat.',
  dimensional_burr:
    'Deburr affected chamfer using calibrated ceramic brush and inspect tool insert wear.',
};

const SEVERITY_ACCENT: Record<DefectSeverity, string> = {
  critical: '#E11D48',
  major: '#D97706',
  minor: '#2563EB',
};

function severityToBadgeVariant(severity: DefectSeverity): BadgeVariant {
  if (severity === 'critical') return 'destructive';
  if (severity === 'major') return 'warning';
  return 'info';
}

function severityLabel(severity: DefectSeverity): string {
  if (severity === 'critical') return 'Critical';
  if (severity === 'major') return 'Major';
  return 'Minor';
}

export function DefectReviewPanel({
  defects,
  confidenceThreshold,
  selectedDefectId,
  onSelectDefect,
  onReviewDefect,
  onAddManualDefect,
  hasRunAi = false,
  pendingDrawnBbox = null,
  onClearDrawnBbox,
  scaleMmWidth = 120,
  unitSystem = 'mm',
  aspectRatio = 800 / 540,
}: DefectReviewPanelProps): React.JSX.Element {
  const { colors, shadows, isDark } = useTheme();
  const { t } = useI18n();

  // Inline note drafts keyed by defect id
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});

  // Manual Defect Dialog state
  const [dialogOpen, setDialogOpen] = useState(false);
  const [manualLabel, setManualLabel] = useState('');
  const [manualCategory, setManualCategory] =
    useState<DefectCategory>('surface_crack');
  const [manualSeverity, setManualSeverity] =
    useState<DefectSeverity>('major');
  const [manualIsoCode, setManualIsoCode] = useState(
    DEFAULT_ISO_BY_CATEGORY.surface_crack
  );
  const [isoTouched, setIsoTouched] = useState(false);
  const [manualRegion, setManualRegion] = useState<RegionPresetKey>('center');
  const [customDrawnBbox, setCustomDrawnBbox] = useState<BoundingBox | null>(
    null
  );
  const [manualRootCause, setManualRootCause] = useState('');
  const [manualAction, setManualAction] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  // Sync note drafts when defect list changes
  useEffect(() => {
    setNoteDrafts((prev) => {
      const next: Record<string, string> = { ...prev };
      for (const defect of defects) {
        if (next[defect.id] === undefined) {
          next[defect.id] = defect.inspectorNote ?? '';
        }
      }
      return next;
    });
  }, [defects]);

  // Auto-open Manual Defect Dialog pre-filled with drawn box coordinates from canvas
  useEffect(() => {
    if (!pendingDrawnBbox) return;
    setManualLabel('');
    setManualCategory('surface_crack');
    setManualSeverity('major');
    setManualIsoCode(DEFAULT_ISO_BY_CATEGORY.surface_crack);
    setIsoTouched(false);
    setManualRegion('center');
    setCustomDrawnBbox(sanitizeBoundingBox(pendingDrawnBbox));
    setManualRootCause('');
    setManualAction('');
    setFormError(null);
    setDialogOpen(true);
  }, [pendingDrawnBbox]);

  const { visibleDefects, hiddenCount, confirmedCount, rejectedCount } =
    useMemo(() => {
      const visible: DetectedDefect[] = [];
      let hidden = 0;
      let confirmed = 0;
      let rejected = 0;

      for (const d of defects) {
        if (d.isManual || d.confidence >= confidenceThreshold) {
          visible.push(d);
          if (d.reviewState === 'confirmed') confirmed += 1;
          if (d.reviewState === 'rejected') rejected += 1;
        } else {
          hidden += 1;
        }
      }
      return {
        visibleDefects: visible,
        hiddenCount: hidden,
        confirmedCount: confirmed,
        rejectedCount: rejected,
      };
    }, [defects, confidenceThreshold]);

  const thresholdPct = Math.round(confidenceThreshold * 100);

  const resetManualDialog = () => {
    setManualLabel('');
    setManualCategory('surface_crack');
    setManualSeverity('major');
    setManualIsoCode(DEFAULT_ISO_BY_CATEGORY.surface_crack);
    setIsoTouched(false);
    setManualRegion('center');
    setCustomDrawnBbox(null);
    setManualRootCause('');
    setManualAction('');
    setFormError(null);
  };

  const handleCloseDialog = () => {
    setDialogOpen(false);
    setFormError(null);
    setCustomDrawnBbox(null);
    onClearDrawnBbox?.();
  };

  const handleOpenManualDialog = () => {
    resetManualDialog();
    setDialogOpen(true);
  };

  const handleCategoryChange = (nextCategory: DefectCategory) => {
    setManualCategory(nextCategory);
    if (!isoTouched) {
      setManualIsoCode(DEFAULT_ISO_BY_CATEGORY[nextCategory] ?? 'VISUAL-QC');
    }
  };

  const activePreset =
    REGION_PRESETS.find((r) => r.key === manualRegion) ?? REGION_PRESETS[0];
  const effectiveDialogBbox = customDrawnBbox ?? activePreset.bbox;

  const handleSubmitManualDefect = () => {
    const trimmedLabel = manualLabel.trim();
    if (!trimmedLabel) {
      setFormError('Please enter a concise defect label before adding.');
      return;
    }

    const trimmedIso =
      manualIsoCode.trim() || DEFAULT_ISO_BY_CATEGORY[manualCategory] || 'VISUAL-QC';
    const trimmedCause =
      manualRootCause.trim() ||
      'Manually identified by quality inspector during visual optical verification.';
    const trimmedAction =
      manualAction.trim() || DEFAULT_ACTION_BY_CATEGORY[manualCategory] || VISUAL_REVIEW_ACTION;

    onAddManualDefect({
      label: trimmedLabel,
      category: manualCategory,
      severity: manualSeverity,
      confidence: 1,
      bbox: sanitizeBoundingBox(effectiveDialogBbox),
      isoCode: trimmedIso,
      rootCause: trimmedCause,
      recommendedAction: trimmedAction,
      inspectorNote: manualRootCause.trim() || undefined,
      isManual: true,
    });

    setDialogOpen(false);
    resetManualDialog();
    onClearDrawnBbox?.();
  };

  return (
    <Card>
      <CardHeader
        bordered
        right={
          <Button
            variant="outline"
            size="sm"
            leftIcon={<Plus size={14} color={colors.foreground} />}
            onPress={handleOpenManualDialog}
          >
            {t('inspect.addManualDefect')}
          </Button>
        }
      >
        <CardTitle>{t('inspect.defectReview')}</CardTitle>
        <CardDescription>
          Confirm true findings or reject false positives directly against the
          canvas.
        </CardDescription>

        {/* Filtered vs Hidden Telemetry Pills */}
        <View style={styles.summaryRow}>
          <Badge variant="secondary" size="sm">
            {`${visibleDefects.length} Visible`}
          </Badge>

          {hiddenCount > 0 ? (
            <Badge
              variant="outline"
              size="sm"
              icon={<EyeOff size={11} color={colors.mutedForeground} />}
            >
              {`${hiddenCount} Hidden (<${thresholdPct}%)`}
            </Badge>
          ) : null}

          {confirmedCount > 0 ? (
            <Badge variant="success" size="sm" dot>
              {`${confirmedCount} Confirmed`}
            </Badge>
          ) : null}

          {rejectedCount > 0 ? (
            <Badge variant="secondary" size="sm">
              {`${rejectedCount} Rejected`}
            </Badge>
          ) : null}
        </View>
      </CardHeader>

      <CardContent style={styles.contentPad}>
        {defects.length === 0 ? (
          <EmptyState
            compact
            icon={
              <ShieldCheck
                size={20}
                color={
                  hasRunAi ? colors.status.success.solid : colors.mutedForeground
                }
              />
            }
            title={
              hasRunAi
                ? 'Zero anomalies detected'
                : 'Awaiting AI vision inspection'
            }
            description={
              hasRunAi
                ? 'No defect regions exceeded detection thresholds. You may still log a manual finding or draw directly on the canvas.'
                : 'Click "Run AI Vision Scan" to detect surface anomalies, or draw a manual annotation.'
            }
            actionLabel={`+ ${t('inspect.addManualDefect')}`}
            onAction={handleOpenManualDialog}
          />
        ) : visibleDefects.length === 0 ? (
          <EmptyState
            compact
            icon={<EyeOff size={20} color={colors.mutedForeground} />}
            title={`All ${defects.length} detections filtered out`}
            description={`Lower the confidence threshold below ${thresholdPct}% to inspect lower-confidence candidate regions.`}
          />
        ) : (
          <View style={styles.list}>
            {visibleDefects.map((defect) => {
              const isSelected = defect.id === selectedDefectId;
              const isConfirmed = defect.reviewState === 'confirmed';
              const isRejected = defect.reviewState === 'rejected';
              const accentColor = isRejected
                ? colors.borderStrong
                : SEVERITY_ACCENT[defect.severity];
              const noteValue =
                noteDrafts[defect.id] ?? defect.inspectorNote ?? '';
              const physicalSize = formatDefectDimensions(
                defect.bbox,
                scaleMmWidth,
                aspectRatio,
                unitSystem
              );

              return (
                <Pressable
                  key={defect.id}
                  onPress={() => onSelectDefect(defect.id)}
                  style={[
                    styles.defectCard,
                    isSelected ? shadows.xs : undefined,
                    {
                      backgroundColor: isSelected
                        ? isDark
                          ? colors.cardElevated
                          : colors.canvasSubtle
                        : colors.card,
                      borderColor: isSelected ? accentColor : colors.border,
                      borderWidth: isSelected ? 1.5 : 1,
                      opacity: isRejected && !isSelected ? 0.78 : 1,
                    },
                    Platform.OS === 'web' ? styles.webPointer : undefined,
                  ]}
                >
                  {/* Crisp Left Severity Indicator Bar */}
                  <View
                    style={[
                      styles.severityStripe,
                      { backgroundColor: accentColor },
                    ]}
                  />

                  <View style={styles.defectBody}>
                    {/* Title & Confidence Row */}
                    <View style={styles.defectTopRow}>
                      <Text
                        style={[
                          TYPOGRAPHY.h4,
                          styles.defectTitle,
                          {
                            color: isRejected
                              ? colors.mutedForeground
                              : colors.foreground,
                            textDecorationLine: isRejected
                              ? 'line-through'
                              : 'none',
                          },
                        ]}
                      >
                        {defect.label}
                      </Text>

                      <View
                        style={[
                          styles.confPill,
                          {
                            backgroundColor: colors.secondary,
                            borderColor: colors.border,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            TYPOGRAPHY.mono,
                            {
                              color: colors.foreground,
                              fontSize: 11.5,
                              fontWeight: '600',
                              fontVariant: ['tabular-nums'],
                            },
                          ]}
                        >
                          {defect.isManual
                            ? 'MANUAL'
                            : `${Math.round(defect.confidence * 100)}%`}
                        </Text>
                      </View>
                    </View>

                    {/* Semantic Badges + Calibrated Dimensions Row */}
                    <View style={styles.badgeRow}>
                      <Badge
                        variant={severityToBadgeVariant(defect.severity)}
                        size="sm"
                        dot
                      >
                        {severityLabel(defect.severity)}
                      </Badge>

                      <Badge
                        variant="outline"
                        size="sm"
                        rounded="md"
                        textStyle={TYPOGRAPHY.mono}
                      >
                        {defect.isoCode}
                      </Badge>

                      <Badge
                        variant="secondary"
                        size="sm"
                        rounded="md"
                        icon={<Ruler size={10} color={colors.mutedForeground} />}
                        textStyle={TYPOGRAPHY.mono}
                      >
                        {physicalSize}
                      </Badge>

                      {isConfirmed ? (
                        <Badge
                          variant="success"
                          size="sm"
                          icon={
                            <Check
                              size={10}
                              color={colors.status.success.foreground}
                              strokeWidth={2.5}
                            />
                          }
                        >
                          Confirmed
                        </Badge>
                      ) : isRejected ? (
                        <Badge variant="secondary" size="sm">
                          Rejected
                        </Badge>
                      ) : (
                        <Badge variant="warning" size="sm">
                          Pending Review
                        </Badge>
                      )}
                    </View>

                    {/* Root Cause & Corrective Action */}
                    <View
                      style={[
                        styles.metaBlock,
                        {
                          backgroundColor: isDark
                            ? 'rgba(255,255,255,0.03)'
                            : colors.canvasSubtle,
                          borderColor: colors.border,
                        },
                      ]}
                    >
                      <View style={styles.metaRow}>
                        <AlertCircle
                          size={13}
                          color={colors.mutedForeground}
                          style={styles.metaIcon}
                        />
                        <Text
                          style={[
                            TYPOGRAPHY.caption,
                            styles.metaText,
                            { color: colors.foreground },
                          ]}
                        >
                          <Text
                            style={{
                              fontWeight: '600',
                              color: colors.mutedForeground,
                            }}
                          >
                            Root cause:{' '}
                          </Text>
                          {defect.rootCause}
                        </Text>
                      </View>

                      <View style={styles.metaRow}>
                        <Wrench
                          size={13}
                          color={colors.mutedForeground}
                          style={styles.metaIcon}
                        />
                        <Text
                          style={[
                            TYPOGRAPHY.caption,
                            styles.metaText,
                            { color: colors.foreground },
                          ]}
                        >
                          <Text
                            style={{
                              fontWeight: '600',
                              color: colors.mutedForeground,
                            }}
                          >
                            Action:{' '}
                          </Text>
                          {defect.recommendedAction}
                        </Text>
                      </View>
                    </View>

                    {/* Saved Inspector Note Preview when card is not expanded */}
                    {!isSelected && defect.inspectorNote ? (
                      <View style={styles.notePreviewRow}>
                        <MessageSquare
                          size={12}
                          color={colors.mutedForeground}
                        />
                        <Text
                          numberOfLines={1}
                          style={[
                            TYPOGRAPHY.caption,
                            { color: colors.mutedForeground, flex: 1 },
                          ]}
                        >
                          {defect.inspectorNote}
                        </Text>
                      </View>
                    ) : null}

                    {/* Quick Inline Inspector Note Input when Selected */}
                    {isSelected ? (
                      <View style={styles.inlineNoteWrap}>
                        <Input
                          value={noteValue}
                          onChangeText={(text) =>
                            setNoteDrafts((prev) => ({
                              ...prev,
                              [defect.id]: text,
                            }))
                          }
                          onBlur={() => {
                            if (noteValue !== (defect.inspectorNote ?? '')) {
                              onReviewDefect(
                                defect.id,
                                defect.reviewState,
                                noteValue.trim()
                              );
                            }
                          }}
                          onSubmitEditing={() =>
                            onReviewDefect(
                              defect.id,
                              defect.reviewState,
                              noteValue.trim()
                            )
                          }
                          placeholder="Add inspector verification note (e.g. verified via 10x loupe)..."
                          leftIcon={
                            <MessageSquare
                              size={14}
                              color={colors.mutedForeground}
                            />
                          }
                          inputWrapperStyle={styles.inlineNoteInputWrapper}
                        />
                      </View>
                    ) : null}

                    {/* Confirm / Reject HITL Action Buttons */}
                    <View style={styles.actionRow}>
                      <Button
                        size="sm"
                        variant={isConfirmed ? 'default' : 'outline'}
                        onPress={() => {
                          onSelectDefect(defect.id);
                          onReviewDefect(
                            defect.id,
                            'confirmed',
                            noteValue.trim() || undefined
                          );
                        }}
                        leftIcon={
                          <Check
                            size={14}
                            color={
                              isConfirmed
                                ? '#FFFFFF'
                                : colors.status.success.solid
                            }
                            strokeWidth={2.5}
                          />
                        }
                        style={[
                          styles.hitlBtn,
                          isConfirmed
                            ? {
                                backgroundColor: colors.status.success.solid,
                                borderColor: colors.status.success.solid,
                              }
                            : {
                                borderColor: colors.border,
                              },
                        ]}
                        textStyle={
                          isConfirmed ? { color: '#FFFFFF' } : undefined
                        }
                      >
                        {isConfirmed ? 'Confirmed' : t('common.confirm')}
                      </Button>

                      <Button
                        size="sm"
                        variant={isRejected ? 'destructive' : 'outline'}
                        onPress={() => {
                          onSelectDefect(defect.id);
                          onReviewDefect(
                            defect.id,
                            'rejected',
                            noteValue.trim() || undefined
                          );
                        }}
                        leftIcon={
                          <X
                            size={14}
                            color={
                              isRejected
                                ? '#FFFFFF'
                                : colors.status.destructive.solid
                            }
                            strokeWidth={2.5}
                          />
                        }
                        style={styles.hitlBtn}
                      >
                        {isRejected ? 'Rejected' : t('common.reject')}
                      </Button>
                    </View>
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
      </CardContent>

      {/* + Manual Defect Annotation Dialog */}
      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          if (!open) {
            handleCloseDialog();
          } else {
            setDialogOpen(true);
          }
        }}
        title={t('inspect.addManualDefect')}
        description="Log a human-verified anomaly onto the specimen canvas with ISO code and bounding region."
        maxWidth={540}
        footer={
          <>
            <Button variant="outline" size="sm" onPress={handleCloseDialog}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="default"
              size="sm"
              leftIcon={<Plus size={14} color={colors.primaryForeground} />}
              onPress={handleSubmitManualDefect}
            >
              Add to Inspection
            </Button>
          </>
        }
      >
        <View style={styles.dialogForm}>
          {/* Drawn Region Highlight Banner when triggered from Canvas Draw Mode */}
          {customDrawnBbox ? (
            <View
              style={[
                styles.drawnBanner,
                {
                  backgroundColor: colors.status.info.background,
                  borderColor: colors.status.info.border,
                },
              ]}
            >
              <Badge
                variant="info"
                size="sm"
                icon={
                  <Crosshair size={11} color={colors.status.info.foreground} />
                }
              >
                {`Drawn Region: ${Math.round(customDrawnBbox.width * 100)}% × ${Math.round(customDrawnBbox.height * 100)}%`}
              </Badge>
              <Text
                style={[
                  TYPOGRAPHY.mono,
                  { color: colors.status.info.foreground, fontSize: 11 },
                ]}
              >
                {formatDefectDimensions(
                  customDrawnBbox,
                  scaleMmWidth,
                  aspectRatio,
                  unitSystem
                )}
              </Text>
            </View>
          ) : null}

          <Input
            label="Defect Label"
            required
            value={manualLabel}
            onChangeText={(text) => {
              setManualLabel(text);
              if (formError) setFormError(null);
            }}
            placeholder="e.g. Rim Micro-Scratch near Bolt Bore #2"
            error={formError ?? undefined}
          />

          <Select<DefectCategory>
            label="Defect Category"
            modalTitle="Select Defect Category"
            value={manualCategory}
            onValueChange={handleCategoryChange}
            options={CATEGORY_OPTIONS}
          />

          {/* Severity Selector Pills */}
          <View style={styles.fieldGroup}>
            <Text style={[TYPOGRAPHY.label, { color: colors.foreground }]}>
              Severity Level
            </Text>
            <View style={styles.pillGroup}>
              {(['critical', 'major', 'minor'] as DefectSeverity[]).map(
                (sev) => {
                  const active = manualSeverity === sev;
                  const toneColor = SEVERITY_ACCENT[sev];
                  return (
                    <Pressable
                      key={sev}
                      accessibilityRole="button"
                      onPress={() => setManualSeverity(sev)}
                      style={[
                        styles.selectorPill,
                        {
                          backgroundColor: active
                            ? toneColor
                            : colors.secondary,
                          borderColor: active ? toneColor : colors.border,
                        },
                        Platform.OS === 'web' ? styles.webPointer : undefined,
                      ]}
                    >
                      <View
                        style={[
                          styles.pillDot,
                          {
                            backgroundColor: active ? '#FFFFFF' : toneColor,
                          },
                        ]}
                      />
                      <Text
                        style={[
                          TYPOGRAPHY.label,
                          {
                            color: active
                              ? '#FFFFFF'
                              : colors.secondaryForeground,
                            fontSize: 12.5,
                          },
                        ]}
                      >
                        {severityLabel(sev)}
                      </Text>
                    </Pressable>
                  );
                }
              )}
            </View>
          </View>

          <Input
            label="ISO / Standard Defect Code"
            value={manualIsoCode}
            onChangeText={(text) => {
              setIsoTouched(true);
              setManualIsoCode(text);
            }}
            placeholder="e.g. ISO-9001-NDT-04"
          />

          {/* Region Preset Selector + Mini Spatial Preview */}
          <View style={styles.fieldGroup}>
            <View style={styles.regionHeaderRow}>
              <Text style={[TYPOGRAPHY.label, { color: colors.foreground }]}>
                {customDrawnBbox ? 'Drawn Box Coordinates' : 'Canvas Region Preset'}
              </Text>
              <Text
                style={[TYPOGRAPHY.mono, { color: colors.mutedForeground }]}
              >
                {`x:${effectiveDialogBbox.x.toFixed(2)} y:${effectiveDialogBbox.y.toFixed(2)} · ${formatDefectDimensions(
                  effectiveDialogBbox,
                  scaleMmWidth,
                  aspectRatio,
                  unitSystem
                )}`}
              </Text>
            </View>

            <View style={styles.pillGroup}>
              {REGION_PRESETS.map((preset) => {
                const active = !customDrawnBbox && manualRegion === preset.key;
                return (
                  <Pressable
                    key={preset.key}
                    accessibilityRole="button"
                    onPress={() => {
                      setCustomDrawnBbox(null);
                      setManualRegion(preset.key);
                    }}
                    style={[
                      styles.regionChip,
                      {
                        backgroundColor: active
                          ? colors.primary
                          : colors.secondary,
                        borderColor: active ? colors.primary : colors.border,
                      },
                      Platform.OS === 'web' ? styles.webPointer : undefined,
                    ]}
                  >
                    <Text
                      style={[
                        TYPOGRAPHY.caption,
                        {
                          color: active
                            ? colors.primaryForeground
                            : colors.secondaryForeground,
                          fontWeight: active ? '600' : '500',
                        },
                      ]}
                    >
                      {preset.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {/* Spatial placement preview */}
            <View
              style={[
                styles.miniCanvasPreview,
                {
                  backgroundColor: colors.canvasSubtle,
                  borderColor: colors.border,
                },
              ]}
            >
              <View
                style={[styles.miniCrossV, { backgroundColor: colors.border }]}
              />
              <View
                style={[styles.miniCrossH, { backgroundColor: colors.border }]}
              />
              <View
                style={[
                  styles.miniRegionBox,
                  {
                    left: `${effectiveDialogBbox.x * 100}%`,
                    top: `${effectiveDialogBbox.y * 100}%`,
                    width: `${effectiveDialogBbox.width * 100}%`,
                    height: `${effectiveDialogBbox.height * 100}%`,
                    borderColor: SEVERITY_ACCENT[manualSeverity],
                    backgroundColor: `${SEVERITY_ACCENT[manualSeverity]}24`,
                  },
                ]}
              />
            </View>
          </View>

          <TextArea
            label="Root Cause / Inspector Observation"
            value={manualRootCause}
            onChangeText={setManualRootCause}
            placeholder="Describe visual evidence, depth estimate, or suspected process cause..."
            minHeight={76}
          />

          <Input
            label="Recommended Corrective Action (Optional)"
            value={manualAction}
            onChangeText={setManualAction}
            placeholder="Leave blank to apply ISO default corrective action"
          />
        </View>
      </Dialog>
    </Card>
  );
}

const styles = StyleSheet.create({
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 10,
  },
  contentPad: {
    paddingTop: 14,
  },
  list: {
    gap: 12,
  },
  defectCard: {
    flexDirection: 'row',
    borderRadius: RADIUS.lg,
    overflow: 'hidden',
  },
  severityStripe: {
    width: 3.5,
  },
  defectBody: {
    flex: 1,
    padding: 13,
    gap: 9,
    minWidth: 0,
  },
  defectTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  defectTitle: {
    flex: 1,
    minWidth: 0,
  },
  confPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    flexShrink: 0,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  metaBlock: {
    padding: 10,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    gap: 6,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
  },
  metaIcon: {
    marginTop: 2,
    flexShrink: 0,
  },
  metaText: {
    flex: 1,
    lineHeight: 17,
  },
  notePreviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  inlineNoteWrap: {
    marginTop: 2,
  },
  inlineNoteInputWrapper: {
    minHeight: 34,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 2,
  },
  hitlBtn: {
    flex: 1,
  },
  dialogForm: {
    gap: 14,
  },
  drawnBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  fieldGroup: {
    gap: 8,
  },
  pillGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  selectorPill: {
    flex: 1,
    minWidth: 90,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  pillDot: {
    width: 6,
    height: 6,
    borderRadius: RADIUS.full,
  },
  regionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  regionChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  miniCanvasPreview: {
    height: 74,
    width: '100%',
    borderRadius: RADIUS.md,
    borderWidth: 1,
    position: 'relative',
    overflow: 'hidden',
  },
  miniCrossV: {
    position: 'absolute',
    left: '50%',
    top: 0,
    bottom: 0,
    width: 1,
    opacity: 0.65,
  },
  miniCrossH: {
    position: 'absolute',
    top: '50%',
    left: 0,
    right: 0,
    height: 1,
    opacity: 0.65,
  },
  miniRegionBox: {
    position: 'absolute',
    borderWidth: 1.5,
    borderRadius: RADIUS.xs,
  },
  webPointer: {
    cursor: 'pointer',
  },
});
