import React, { useEffect, useMemo, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  AlertOctagon,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ClipboardCheck,
  Clock,
  Cloud,
  CloudOff,
  Database,
  Download,
  ExternalLink,
  FileCheck2,
  FileCode2,
  FileSearch,
  History,
  Lock,
  Play,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  User,
  Wrench,
  X,
} from 'lucide-react-native';
import { AppShell } from '@/components/layout/AppShell';
import {
  Badge,
  type BadgeVariant,
  Button,
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  EmptyState,
  Input,
  RoleBadge,
  SegmentedTabs,
  Separator,
} from '@/components/ui';
import { useI18n } from '@/i18n/I18nProvider';
import {
  buildYoloDatasetBundle,
  exportActiveLearningDataset,
  type ActiveLearningFormat,
} from '@/services/activeLearningExporter';
import { useInspectionStore } from '@/store/InspectionContext';
import { useTheme } from '@/theme/ThemeProvider';
import { RADIUS, TYPOGRAPHY } from '@/theme/tokens';
import type {
  AppLanguage,
  AuditAction,
  AuditLogEntry,
  AuditTargetType,
  ChecklistTemplate,
  InspectionDisposition,
  InspectionRecord,
  InspectionStatus,
  NcrStatus,
} from '@/types/inspection';

type ReportsTab = 'reports' | 'ncrs' | 'checklists' | 'audit';
type StatusFilter = 'all' | InspectionStatus;
type NcrFilter = 'all' | 'active' | 'closed';
type AuditTargetFilter = 'all' | AuditTargetType;

const NCR_PRIORITY: Record<NcrStatus, number> = {
  open: 0,
  in_progress: 1,
  resolved: 2,
  verified: 3,
};

function formatDateTimeShort(iso: string, lang: AppLanguage): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  const diffHrs = Math.floor(diffMs / 3600000);

  if (diffMin >= 0 && diffMin < 60) {
    if (diffMin <= 1) return lang === 'vi' ? 'Vừa xong' : 'Just now';
    return lang === 'vi' ? `${diffMin} phút trước` : `${diffMin}m ago`;
  }
  if (diffHrs >= 0 && diffHrs < 24 && date.getDate() === now.getDate()) {
    return lang === 'vi' ? `${diffHrs} giờ trước` : `${diffHrs}h ago`;
  }

  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  if (lang === 'vi') {
    return `${String(date.getDate()).padStart(2, '0')}/${String(date.getMonth() + 1).padStart(2, '0')} ${hh}:${mm}`;
  }
  return `${months[date.getMonth()]} ${date.getDate()}, ${hh}:${mm}`;
}

function getStatusBadgeMeta(
  status: InspectionStatus,
  t: (key: string) => string
): { label: string; variant: BadgeVariant } {
  switch (status) {
    case 'pass':
      return { label: t('common.pass'), variant: 'success' };
    case 'fail':
      return { label: t('common.fail'), variant: 'destructive' };
    case 'review':
      return { label: t('common.review'), variant: 'warning' };
  }
}

function getNcrBadgeMeta(
  status: NcrStatus,
  t: (key: string) => string
): { label: string; variant: BadgeVariant } {
  switch (status) {
    case 'open':
      return { label: t('reports.ncr.open'), variant: 'destructive' };
    case 'in_progress':
      return { label: t('reports.ncr.in_progress'), variant: 'warning' };
    case 'resolved':
      return { label: t('reports.ncr.resolved'), variant: 'info' };
    case 'verified':
      return { label: t('reports.ncr.verified'), variant: 'success' };
  }
}

function getDispositionLabel(
  disposition: InspectionDisposition,
  t: (key: string) => string
): string {
  switch (disposition) {
    case 'approve_lot':
      return t('inspect.disposition.approve_lot');
    case 'quarantine_ncr':
      return t('inspect.disposition.quarantine_ncr');
    case 'rework_required':
      return t('inspect.disposition.rework_required');
  }
}

function getNextNcrAction(
  current: NcrStatus,
  lang: AppLanguage,
  t: (key: string) => string
): { nextStatus: NcrStatus; label: string; toastLabel: string } | null {
  switch (current) {
    case 'open':
      return {
        nextStatus: 'in_progress',
        label: lang === 'vi' ? 'Bắt đầu khắc phục' : 'Start Remediation',
        toastLabel: t('reports.ncr.in_progress'),
      };
    case 'in_progress':
      return {
        nextStatus: 'resolved',
        label: lang === 'vi' ? 'Đánh dấu đã xử lý' : 'Mark Resolved',
        toastLabel: t('reports.ncr.resolved'),
      };
    case 'resolved':
      return {
        nextStatus: 'verified',
        label: t('reports.ncr.verifyClose'),
        toastLabel: t('reports.ncr.verified'),
      };
    case 'verified':
      return null;
  }
}

function getAuditActionVariant(action: AuditAction): BadgeVariant {
  switch (action) {
    case 'inspection_created':
    case 'batch_completed':
    case 'sync_completed':
      return 'info';
    case 'defect_confirmed':
    case 'capa_generated':
    case 'dataset_exported':
      return 'success';
    case 'defect_rejected':
    case 'defect_bbox_edited':
    case 'defect_manual_added':
      return 'warning';
    case 'ncr_updated':
      return 'destructive';
    case 'role_switched':
      return 'secondary';
    default:
      return 'info';
  }
}

function formatShiftLabel(shift: string, lang: AppLanguage): string {
  if (lang === 'vi') {
    if (shift === 'morning') return 'Ca sáng';
    if (shift === 'afternoon') return 'Ca chiều';
    if (shift === 'night') return 'Ca đêm';
    return shift;
  }
  const cap = shift ? shift.charAt(0).toUpperCase() + shift.slice(1) : '';
  return `${cap} shift`;
}

interface DesktopTableRowProps {
  record: InspectionRecord;
  isLast: boolean;
  lang: AppLanguage;
  t: (key: string) => string;
  onPress: () => void;
}

function DesktopReportRow({
  record,
  isLast,
  lang,
  t,
  onPress,
}: DesktopTableRowProps): React.JSX.Element {
  const { colors } = useTheme();
  const [hovered, setHovered] = useState(false);

  const statusMeta = getStatusBadgeMeta(record.status, t);
  const activeDefects = record.defects.filter((d) => d.reviewState !== 'rejected');
  const criticalCount = activeDefects.filter((d) => d.severity === 'critical').length;
  const majorCount = activeDefects.filter((d) => d.severity === 'major').length;
  const confPct = `${(record.overallConfidence * 100).toFixed(1)}%`;

  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => [
        styles.tableRow,
        {
          backgroundColor: pressed
            ? colors.secondary
            : hovered
              ? colors.canvasSubtle
              : colors.card,
          borderBottomWidth: isLast ? 0 : 1,
          borderBottomColor: colors.border,
        },
        Platform.OS === 'web' ? styles.webPointer : undefined,
      ]}
    >
      {/* Code & Timestamp */}
      <View style={[styles.colCode, styles.cellCol]}>
        <Text
          numberOfLines={1}
          style={[
            TYPOGRAPHY.mono,
            { color: colors.foreground, fontWeight: '600' },
          ]}
        >
          {record.code}
        </Text>
        <Text
          numberOfLines={1}
          style={[TYPOGRAPHY.micro, { color: colors.mutedForeground, marginTop: 2 }]}
        >
          {formatDateTimeShort(record.createdAt, lang)}
        </Text>
      </View>

      {/* Asset & Line */}
      <View style={[styles.colAsset, styles.cellCol]}>
        <Text
          numberOfLines={1}
          style={[
            TYPOGRAPHY.bodySm,
            { color: colors.foreground, fontWeight: '500' },
          ]}
        >
          {record.assetName}
        </Text>
        <Text
          numberOfLines={1}
          style={[TYPOGRAPHY.caption, { color: colors.mutedForeground, marginTop: 2 }]}
        >
          {`${record.assetCode} · ${record.lineName}`}
        </Text>
      </View>

      {/* Status */}
      <View style={[styles.colStatus, styles.cellCol]}>
        <Badge label={statusMeta.label} variant={statusMeta.variant} size="sm" dot />
        {record.ncrStatus ? (
          <Text
            numberOfLines={1}
            style={[
              TYPOGRAPHY.micro,
              { color: colors.mutedForeground, marginTop: 3 },
            ]}
          >
            {`NCR: ${getNcrBadgeMeta(record.ncrStatus, t).label}`}
          </Text>
        ) : null}
      </View>

      {/* Defects */}
      <View style={[styles.colDefects, styles.cellCol]}>
        {activeDefects.length === 0 ? (
          <Badge
            label={lang === 'vi' ? '0 Sạch' : '0 Clean'}
            variant="success"
            size="sm"
            rounded="md"
          />
        ) : (
          <View style={styles.defectPillStack}>
            <Badge
              label={
                lang === 'vi'
                  ? `${activeDefects.length} lỗi`
                  : `${activeDefects.length} ${activeDefects.length === 1 ? 'defect' : 'defects'}`
              }
              variant={criticalCount > 0 ? 'destructive' : majorCount > 0 ? 'warning' : 'info'}
              size="sm"
              rounded="md"
            />
            {criticalCount > 0 ? (
              <Text
                numberOfLines={1}
                style={[
                  TYPOGRAPHY.micro,
                  { color: colors.status.destructive.foreground, marginTop: 2 },
                ]}
              >
                {lang === 'vi' ? `${criticalCount} nghiêm trọng` : `${criticalCount} critical`}
              </Text>
            ) : null}
          </View>
        )}
      </View>

      {/* AI Conf */}
      <View style={[styles.colConf, styles.cellCol]}>
        <Text
          style={[
            TYPOGRAPHY.mono,
            {
              color: colors.foreground,
              fontWeight: '600',
              fontVariant: ['tabular-nums'],
            },
          ]}
        >
          {confPct}
        </Text>
        <Text
          style={[
            TYPOGRAPHY.micro,
            { color: colors.mutedForeground, fontVariant: ['tabular-nums'], marginTop: 2 },
          ]}
        >
          {`${Math.round(record.inferenceMs)} ms`}
        </Text>
      </View>

      {/* Inspector & Shift */}
      <View style={[styles.colInspector, styles.cellCol]}>
        <Text
          numberOfLines={1}
          style={[TYPOGRAPHY.bodySm, { color: colors.foreground }]}
        >
          {record.inspectorName}
        </Text>
        <Text
          numberOfLines={1}
          style={[TYPOGRAPHY.caption, { color: colors.mutedForeground, marginTop: 2 }]}
        >
          {formatShiftLabel(record.shift, lang)}
        </Text>
      </View>

      {/* Sync */}
      <View style={[styles.colSync, styles.cellCol]}>
        {record.synced ? (
          <Badge
            label={lang === 'vi' ? 'Đã đồng bộ' : 'Synced'}
            variant="success"
            size="sm"
            icon={<Cloud size={11} color={colors.status.success.foreground} />}
          />
        ) : (
          <Badge
            label={lang === 'vi' ? 'Chờ gửi' : 'Pending'}
            variant="warning"
            size="sm"
            icon={<CloudOff size={11} color={colors.status.warning.foreground} />}
          />
        )}
      </View>

      {/* Action */}
      <View style={[styles.colAction, styles.cellAction]}>
        <View
          style={[
            styles.rowActionPill,
            {
              backgroundColor: hovered ? colors.secondary : 'transparent',
              borderColor: hovered ? colors.border : 'transparent',
            },
          ]}
        >
          <Text
            style={[
              TYPOGRAPHY.caption,
              { color: colors.foreground, fontWeight: '500' },
            ]}
          >
            {lang === 'vi' ? 'Mở' : 'Open'}
          </Text>
          <ChevronRight size={14} color={colors.mutedForeground} />
        </View>
      </View>
    </Pressable>
  );
}

interface MobileReportCardProps {
  record: InspectionRecord;
  lang: AppLanguage;
  t: (key: string) => string;
  onPress: () => void;
}

function MobileReportCard({
  record,
  lang,
  t,
  onPress,
}: MobileReportCardProps): React.JSX.Element {
  const { colors } = useTheme();
  const statusMeta = getStatusBadgeMeta(record.status, t);
  const activeDefects = record.defects.filter((d) => d.reviewState !== 'rejected');
  const criticalCount = activeDefects.filter((d) => d.severity === 'critical').length;
  const majorCount = activeDefects.filter((d) => d.severity === 'major').length;
  const confPct = `${(record.overallConfidence * 100).toFixed(1)}%`;

  return (
    <Card variant="interactive" padding="md" onPress={onPress}>
      <View style={styles.mobileCardTop}>
        <View style={styles.mobileCodeGroup}>
          <Text
            style={[
              TYPOGRAPHY.mono,
              { color: colors.foreground, fontWeight: '700', fontSize: 13 },
            ]}
          >
            {record.code}
          </Text>
          <Badge label={statusMeta.label} variant={statusMeta.variant} size="sm" dot />
        </View>
        {record.synced ? (
          <Badge
            label={lang === 'vi' ? 'Đã đồng bộ' : 'Synced'}
            variant="success"
            size="sm"
            icon={<Cloud size={11} color={colors.status.success.foreground} />}
          />
        ) : (
          <Badge
            label={lang === 'vi' ? 'Chờ gửi' : 'Pending'}
            variant="warning"
            size="sm"
            icon={<CloudOff size={11} color={colors.status.warning.foreground} />}
          />
        )}
      </View>

      <Text
        numberOfLines={1}
        style={[TYPOGRAPHY.h4, { color: colors.foreground, marginTop: 10 }]}
      >
        {record.assetName}
      </Text>
      <Text
        numberOfLines={1}
        style={[TYPOGRAPHY.caption, { color: colors.mutedForeground, marginTop: 2 }]}
      >
        {`${record.assetCode} · ${record.plantName} · ${record.lineName}`}
      </Text>

      {record.summaryNote ? (
        <Text
          numberOfLines={2}
          style={[TYPOGRAPHY.bodySm, { color: colors.mutedForeground, marginTop: 8 }]}
        >
          {record.summaryNote}
        </Text>
      ) : null}

      <Separator style={{ marginVertical: 12 }} />

      <View style={styles.mobileCardMetaRow}>
        <View style={styles.mobilePillsRow}>
          <Badge
            label={
              activeDefects.length === 0
                ? lang === 'vi'
                  ? '0 Lỗi'
                  : '0 Defects'
                : lang === 'vi'
                  ? `${activeDefects.length} Lỗi`
                  : `${activeDefects.length} ${activeDefects.length === 1 ? 'Defect' : 'Defects'}`
            }
            variant={
              activeDefects.length === 0
                ? 'success'
                : criticalCount > 0
                  ? 'destructive'
                  : majorCount > 0
                    ? 'warning'
                    : 'info'
            }
            size="sm"
            rounded="md"
          />
          <Badge
            label={`AI ${confPct}`}
            variant="secondary"
            size="sm"
            rounded="md"
            textStyle={{ fontVariant: ['tabular-nums'] }}
          />
          {record.ncrStatus ? (
            <Badge
              label={`NCR ${getNcrBadgeMeta(record.ncrStatus, t).label}`}
              variant={getNcrBadgeMeta(record.ncrStatus, t).variant}
              size="sm"
              rounded="md"
            />
          ) : null}
        </View>

        <View style={styles.mobileTimeRow}>
          <Clock size={12} color={colors.mutedForeground} />
          <Text style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}>
            {formatDateTimeShort(record.createdAt, lang)}
          </Text>
          <ChevronRight size={14} color={colors.mutedForeground} />
        </View>
      </View>

      <View style={[styles.mobileInspectorRow, { marginTop: 8 }]}>
        <User size={12} color={colors.subtleForeground} />
        <Text style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}>
          {`${record.inspectorName} · ${formatShiftLabel(record.shift, lang)}`}
        </Text>
      </View>
    </Card>
  );
}

interface SopChecklistCardProps {
  template: ChecklistTemplate;
  expanded: boolean;
  lang: AppLanguage;
  onToggle: () => void;
  onInspect: () => void;
}

function SopChecklistCard({
  template,
  expanded,
  lang,
  onToggle,
  onInspect,
}: SopChecklistCardProps): React.JSX.Element {
  const { colors } = useTheme();
  const requiredCount = template.items.filter((i) => i.required).length;
  const advisoryCount = template.items.length - requiredCount;

  return (
    <Card variant="default" padding="none">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={onToggle}
        style={({ pressed }) => [
          styles.sopHeaderPress,
          {
            backgroundColor: pressed ? colors.canvasSubtle : colors.card,
          },
          Platform.OS === 'web' ? styles.webPointer : undefined,
        ]}
      >
        <View style={styles.sopHeaderMain}>
          <View
            style={[
              styles.sopIconBox,
              {
                backgroundColor: colors.secondary,
                borderColor: colors.border,
              },
            ]}
          >
            <ClipboardCheck size={18} color={colors.foreground} />
          </View>

          <View style={styles.sopTitleCol}>
            <View style={styles.sopTitleRow}>
              <Text style={[TYPOGRAPHY.h3, { color: colors.foreground }]}>
                {template.name}
              </Text>
              <Badge label={template.standard} variant="outline" size="sm" rounded="md" />
              <Badge label={template.category} variant="secondary" size="sm" />
            </View>

            <Text
              style={[
                TYPOGRAPHY.bodySm,
                { color: colors.mutedForeground, marginTop: 5 },
              ]}
            >
              {template.description}
            </Text>

            <View style={styles.sopCountsRow}>
              <Text style={[TYPOGRAPHY.caption, { color: colors.mutedForeground }]}>
                {lang === 'vi'
                  ? `${template.items.length} hạng mục · ${requiredCount} bắt buộc · ${advisoryCount} khuyến nghị`
                  : `${template.items.length} checkpoints · ${requiredCount} mandatory · ${advisoryCount} advisory`}
              </Text>
            </View>
          </View>
        </View>

        <View
          style={[
            styles.expandChevronBox,
            {
              backgroundColor: colors.secondary,
              borderColor: colors.border,
            },
          ]}
        >
          {expanded ? (
            <ChevronUp size={16} color={colors.foreground} />
          ) : (
            <ChevronDown size={16} color={colors.foreground} />
          )}
        </View>
      </Pressable>

      {expanded ? (
        <View
          style={[
            styles.sopItemsWrapper,
            {
              borderTopWidth: 1,
              borderTopColor: colors.border,
              backgroundColor: colors.canvasSubtle,
            },
          ]}
        >
          {template.items.map((item, index) => (
            <View
              key={item.id}
              style={[
                styles.sopItemRow,
                {
                  borderBottomWidth: index === template.items.length - 1 ? 0 : 1,
                  borderBottomColor: colors.border,
                },
              ]}
            >
              <View
                style={[
                  styles.sopCodeChip,
                  {
                    backgroundColor: colors.card,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Text
                  style={[
                    TYPOGRAPHY.mono,
                    { color: colors.foreground, fontSize: 11.5, fontWeight: '600' },
                  ]}
                >
                  {item.code}
                </Text>
              </View>

              <View style={styles.sopItemBody}>
                <Text style={[TYPOGRAPHY.bodySm, { color: colors.foreground, fontWeight: '500' }]}>
                  {item.title}
                </Text>
                <Text
                  style={[
                    TYPOGRAPHY.micro,
                    { color: colors.mutedForeground, marginTop: 2 },
                  ]}
                >
                  {lang === 'vi'
                    ? `Tiêu chuẩn: ${item.standard}`
                    : `Standard Ref: ${item.standard}`}
                </Text>
              </View>

              <Badge
                label={
                  item.required
                    ? lang === 'vi'
                      ? 'Bắt buộc'
                      : 'Required'
                    : lang === 'vi'
                      ? 'Khuyến nghị'
                      : 'Advisory'
                }
                variant={item.required ? 'warning' : 'secondary'}
                size="sm"
                rounded="md"
              />
            </View>
          ))}
        </View>
      ) : null}

      <CardFooter bordered>
        <Text style={[TYPOGRAPHY.caption, { color: colors.mutedForeground }]}>
          {expanded
            ? lang === 'vi'
              ? 'Nhấn tiêu đề để thu gọn'
              : 'Click header to collapse checks'
            : lang === 'vi'
              ? `Mở rộng để xem ${template.items.length} tiêu chí SOP`
              : `Expand to view ${template.items.length} SOP criteria`}
        </Text>
        <Button
          variant="default"
          size="sm"
          leftIcon={<Play size={13} color={colors.primaryForeground} />}
          onPress={onInspect}
        >
          {lang === 'vi' ? 'Kiểm tra theo mẫu này' : 'Inspect with Template'}
        </Button>
      </CardFooter>
    </Card>
  );
}

interface AuditDesktopRowProps {
  entry: AuditLogEntry;
  isLast: boolean;
  lang: AppLanguage;
  t: (key: string) => string;
  onNavigateTarget?: () => void;
}

function AuditDesktopRow({
  entry,
  isLast,
  lang,
  t,
  onNavigateTarget,
}: AuditDesktopRowProps): React.JSX.Element {
  const { colors } = useTheme();
  const [hovered, setHovered] = useState(false);

  const actionLabel = t(`audit.${entry.action}`);
  const actionVariant = getAuditActionVariant(entry.action);
  const canJump = Boolean(onNavigateTarget);

  return (
    <View
      style={[
        styles.tableRow,
        {
          backgroundColor: hovered ? colors.canvasSubtle : colors.card,
          borderBottomWidth: isLast ? 0 : 1,
          borderBottomColor: colors.border,
        },
      ]}
    >
      {/* Timestamp */}
      <View style={[styles.colAuditTime, styles.cellCol]}>
        <Text
          numberOfLines={1}
          style={[
            TYPOGRAPHY.mono,
            { color: colors.foreground, fontSize: 11.5, fontVariant: ['tabular-nums'] },
          ]}
        >
          {formatDateTimeShort(entry.timestamp, lang)}
        </Text>
      </View>

      {/* Actor + RoleBadge */}
      <View style={[styles.colAuditActor, styles.cellCol]}>
        <Text
          numberOfLines={1}
          style={[TYPOGRAPHY.bodySm, { color: colors.foreground, fontWeight: '500' }]}
        >
          {entry.actorName}
        </Text>
        <View style={{ marginTop: 4 }}>
          <RoleBadge
            role={entry.actorRole}
            size="sm"
            labelOverride={t(`roles.${entry.actorRole}`)}
          />
        </View>
      </View>

      {/* Action */}
      <View style={[styles.colAuditAction, styles.cellCol]}>
        <Badge label={actionLabel} variant={actionVariant} size="sm" dot />
      </View>

      {/* Target Code */}
      <View style={[styles.colAuditTarget, styles.cellCol]}>
        {canJump ? (
          <Pressable
            accessibilityRole="link"
            onPress={onNavigateTarget}
            onHoverIn={() => setHovered(true)}
            onHoverOut={() => setHovered(false)}
            style={({ pressed }) => [
              styles.auditTargetLink,
              {
                backgroundColor: pressed ? colors.hover : colors.secondary,
                borderColor: colors.border,
              },
              Platform.OS === 'web' ? styles.webPointer : undefined,
            ]}
          >
            <Text
              numberOfLines={1}
              style={[
                TYPOGRAPHY.mono,
                { color: colors.foreground, fontWeight: '600', fontSize: 11.5 },
              ]}
            >
              {entry.targetCode}
            </Text>
            <ExternalLink size={11} color={colors.mutedForeground} />
          </Pressable>
        ) : (
          <Badge
            label={entry.targetCode}
            variant="outline"
            size="sm"
            rounded="md"
            textStyle={TYPOGRAPHY.mono}
          />
        )}
      </View>

      {/* Summary */}
      <View style={[styles.colAuditSummary, styles.cellCol]}>
        <Text style={[TYPOGRAPHY.bodySm, { color: colors.mutedForeground }]}>
          {entry.summary}
        </Text>
      </View>
    </View>
  );
}

export default function InspectionsScreen(): React.JSX.Element {
  const router = useRouter();
  const params = useLocalSearchParams<{
    tab?: string | string[];
    status?: string | string[];
    sync?: string | string[];
  }>();
  const { width } = useWindowDimensions();
  const { colors } = useTheme();
  const { lang, t } = useI18n();
  const {
    inspections,
    checklists,
    auditLogs,
    aiConfig,
    permissions,
    updateNcrStatus,
    appendAuditLog,
    showToast,
  } = useInspectionStore();

  const isDesktopTable = width >= 900;

  const [activeTab, setActiveTab] = useState<ReportsTab>('reports');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [pendingSyncOnly, setPendingSyncOnly] = useState(false);
  const [ncrFilter, setNcrFilter] = useState<NcrFilter>('all');
  const [auditSearch, setAuditSearch] = useState('');
  const [auditTargetFilter, setAuditTargetFilter] = useState<AuditTargetFilter>('all');
  const [exportingDataset, setExportingDataset] =
    useState<ActiveLearningFormat | null>(null);
  const [expandedChecklistIds, setExpandedChecklistIds] = useState<Record<string, boolean>>(() => {
    const firstId = checklists[0]?.id;
    return firstId ? { [firstId]: true } : {};
  });

  // Sync deep-link query params cleanly (?tab=audit|reports|ncrs|checklists, ?status=..., ?sync=pending)
  useEffect(() => {
    const rawTab = Array.isArray(params.tab) ? params.tab[0] : params.tab;
    if (
      rawTab === 'reports' ||
      rawTab === 'ncrs' ||
      rawTab === 'checklists' ||
      rawTab === 'audit'
    ) {
      setActiveTab(rawTab);
    }
    const rawStatus = Array.isArray(params.status) ? params.status[0] : params.status;
    if (
      rawStatus === 'all' ||
      rawStatus === 'pass' ||
      rawStatus === 'fail' ||
      rawStatus === 'review'
    ) {
      setStatusFilter(rawStatus);
    }
    const rawSync = Array.isArray(params.sync) ? params.sync[0] : params.sync;
    if (rawSync === 'pending') {
      setPendingSyncOnly(true);
    }
  }, [params.tab, params.status, params.sync]);

  const statusFilters = useMemo<{ value: StatusFilter; label: string }[]>(
    () => [
      { value: 'all', label: t('common.all') },
      { value: 'pass', label: t('common.pass') },
      { value: 'fail', label: t('common.fail') },
      { value: 'review', label: t('common.review') },
    ],
    [t]
  );

  const sortedInspections = useMemo(
    () =>
      [...inspections].sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      ),
    [inspections]
  );

  const yoloStats = useMemo(
    () => buildYoloDatasetBundle(inspections).stats,
    [inspections]
  );

  const pendingSyncCount = useMemo(
    () => inspections.filter((r) => !r.synced).length,
    [inspections]
  );

  const ncrRecords = useMemo(() => {
    return sortedInspections
      .filter((r) => r.disposition !== 'approve_lot' || Boolean(r.ncrStatus))
      .sort((a, b) => {
        const statusA: NcrStatus = a.ncrStatus ?? 'open';
        const statusB: NcrStatus = b.ncrStatus ?? 'open';
        const rankDiff = NCR_PRIORITY[statusA] - NCR_PRIORITY[statusB];
        if (rankDiff !== 0) return rankDiff;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });
  }, [sortedInspections]);

  const openNcrBadgeCount = useMemo(
    () =>
      ncrRecords.filter((r) => {
        const st: NcrStatus = r.ncrStatus ?? 'open';
        return st === 'open' || st === 'in_progress';
      }).length,
    [ncrRecords]
  );

  const filteredNcrs = useMemo(() => {
    if (ncrFilter === 'active') {
      return ncrRecords.filter((r) => {
        const st: NcrStatus = r.ncrStatus ?? 'open';
        return st === 'open' || st === 'in_progress';
      });
    }
    if (ncrFilter === 'closed') {
      return ncrRecords.filter((r) => {
        const st: NcrStatus = r.ncrStatus ?? 'open';
        return st === 'resolved' || st === 'verified';
      });
    }
    return ncrRecords;
  }, [ncrRecords, ncrFilter]);

  const ncrStageCounts = useMemo(() => {
    const counts = { open: 0, in_progress: 0, resolved: 0, verified: 0 };
    for (const r of ncrRecords) {
      const st: NcrStatus = r.ncrStatus ?? 'open';
      counts[st] += 1;
    }
    return counts;
  }, [ncrRecords]);

  const statusCounts = useMemo(() => {
    const base = pendingSyncOnly
      ? sortedInspections.filter((r) => !r.synced)
      : sortedInspections;
    return {
      all: base.length,
      pass: base.filter((r) => r.status === 'pass').length,
      fail: base.filter((r) => r.status === 'fail').length,
      review: base.filter((r) => r.status === 'review').length,
    };
  }, [sortedInspections, pendingSyncOnly]);

  const filteredReports = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sortedInspections.filter((rec) => {
      if (statusFilter !== 'all' && rec.status !== statusFilter) return false;
      if (pendingSyncOnly && rec.synced) return false;
      if (!q) return true;
      return (
        rec.code.toLowerCase().includes(q) ||
        rec.assetName.toLowerCase().includes(q) ||
        rec.assetCode.toLowerCase().includes(q) ||
        rec.inspectorName.toLowerCase().includes(q) ||
        rec.plantName.toLowerCase().includes(q) ||
        rec.lineName.toLowerCase().includes(q) ||
        rec.summaryNote.toLowerCase().includes(q)
      );
    });
  }, [sortedInspections, searchQuery, statusFilter, pendingSyncOnly]);

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditLogs.filter((entry) => {
      if (auditTargetFilter !== 'all' && entry.targetType !== auditTargetFilter) {
        return false;
      }
      if (!q) return true;
      const actionLabel = t(`audit.${entry.action}`).toLowerCase();
      const roleLabel = t(`roles.${entry.actorRole}`).toLowerCase();
      return (
        entry.actorName.toLowerCase().includes(q) ||
        entry.targetCode.toLowerCase().includes(q) ||
        entry.summary.toLowerCase().includes(q) ||
        entry.action.toLowerCase().includes(q) ||
        actionLabel.includes(q) ||
        roleLabel.includes(q)
      );
    });
  }, [auditLogs, auditSearch, auditTargetFilter, t]);

  const hasActiveReportFilters =
    searchQuery.trim().length > 0 || statusFilter !== 'all' || pendingSyncOnly;

  const handleResetFilters = () => {
    setSearchQuery('');
    setStatusFilter('all');
    setPendingSyncOnly(false);
  };

  const handleOpenCertificate = (id: string) => {
    router.push(`/inspection/${id}`);
  };

  const handleExportDataset = async (format: ActiveLearningFormat) => {
    setExportingDataset(format);
    try {
      const result = await exportActiveLearningDataset(inspections, format, aiConfig);
      if (result.ok) {
        appendAuditLog({
          action: 'dataset_exported',
          targetType: 'system',
          targetId: `dataset-${format}`,
          targetCode: format === 'yolo' ? 'YOLO-TXT' : 'COCO-JSON',
          summary: `Exported ${format.toUpperCase()} Active Learning dataset (${result.exportedBoxes} confirmed boxes across ${result.exportedImages} images).`,
        });
      }
      showToast(
        result.ok
          ? lang === 'vi'
            ? `Đã xuất tập dữ liệu ${format.toUpperCase()}`
            : `${format.toUpperCase()} Dataset Exported`
          : lang === 'vi'
            ? 'Không thể xuất tập dữ liệu'
            : 'Dataset Export Failed',
        result.message,
        result.ok ? 'success' : 'warning'
      );
    } finally {
      setExportingDataset(null);
    }
  };

  const handleAdvanceNcr = (record: InspectionRecord) => {
    const currentStatus: NcrStatus = record.ncrStatus ?? 'open';
    const nextAction = getNextNcrAction(currentStatus, lang, t);
    if (!nextAction) return;

    // RBAC Guard: Closing / verifying an NCR requires QA Lead or Plant Manager
    if (nextAction.nextStatus === 'verified' && !permissions.canVerifyCloseNcr) {
      showToast(
        lang === 'vi' ? 'Yêu cầu quyền Trưởng nhóm QA' : 'QA Lead Approval Required',
        t('roles.permissionDenied', { role: t(`roles.${aiConfig.activeRole}`) }),
        'warning'
      );
      return;
    }

    updateNcrStatus(record.id, nextAction.nextStatus);
    showToast(
      `NCR · ${nextAction.toastLabel}`,
      lang === 'vi'
        ? `${record.code} (${record.assetCode}) đã chuyển sang trạng thái ${nextAction.toastLabel}.`
        : `${record.code} (${record.assetCode}) moved to ${nextAction.toastLabel}.`,
      nextAction.nextStatus === 'verified' ? 'success' : 'info'
    );
  };

  const toggleChecklistExpand = (id: string) => {
    setExpandedChecklistIds((prev) => ({
      ...prev,
      [id]: !prev[id],
    }));
  };

  return (
    <AppShell
      title={t('reports.title')}
      subtitle={t('reports.subtitle')}
      showHeaderBorder
      rightActions={
        <Button
          variant="default"
          size="md"
          leftIcon={<Plus size={15} color={colors.primaryForeground} />}
          onPress={() => router.push('/inspect')}
        >
          {t('dashboard.quickInspect')}
        </Button>
      }
      headerBottom={
        <SegmentedTabs<ReportsTab>
          value={activeTab}
          onValueChange={setActiveTab}
          scrollable={width < 760}
          options={[
            {
              value: 'reports',
              label: lang === 'vi' ? t('reports.tab.inspections') : 'All Reports',
              badge: inspections.length,
              icon: (
                <FileCheck2
                  size={14}
                  color={
                    activeTab === 'reports' ? colors.foreground : colors.mutedForeground
                  }
                />
              ),
            },
            {
              value: 'ncrs',
              label: lang === 'vi' ? t('reports.tab.ncr') : 'Open NCRs',
              badge: openNcrBadgeCount,
              icon: (
                <ShieldAlert
                  size={14}
                  color={
                    activeTab === 'ncrs'
                      ? colors.status.destructive.solid
                      : colors.mutedForeground
                  }
                />
              ),
            },
            {
              value: 'checklists',
              label: t('reports.tab.checklists'),
              badge: checklists.length,
              icon: (
                <ClipboardCheck
                  size={14}
                  color={
                    activeTab === 'checklists'
                      ? colors.foreground
                      : colors.mutedForeground
                  }
                />
              ),
            },
            {
              value: 'audit',
              label: t('reports.tab.audit'),
              badge: auditLogs.length,
              icon: (
                <History
                  size={14}
                  color={
                    activeTab === 'audit' ? colors.foreground : colors.mutedForeground
                  }
                />
              ),
            },
          ]}
        />
      }
    >
      {/* ================================================================= */}
      {/* TAB 1: ALL REPORTS + ACTIVE LEARNING QUICK BAR                    */}
      {/* ================================================================= */}
      {activeTab === 'reports' ? (
        <View style={styles.sectionStack}>
          {/* Active Learning Quick Bar */}
          <Card variant="subtle" padding="md">
            <View style={styles.activeLearningRow}>
              <View style={styles.activeLearningLeft}>
                <View
                  style={[
                    styles.alIconBox,
                    {
                      backgroundColor: colors.status.success.background,
                      borderColor: colors.status.success.border,
                    },
                  ]}
                >
                  <Database size={16} color={colors.status.success.solid} />
                </View>
                <View style={styles.alTextCol}>
                  <View style={styles.alTitleLine}>
                    <Text style={[TYPOGRAPHY.h4, { color: colors.foreground }]}>
                      {t('settings.section.activeLearning')}
                    </Text>
                    <Badge
                      label={
                        lang === 'vi'
                          ? `${yoloStats.exportedBoxes} khung xác nhận`
                          : `${yoloStats.exportedBoxes} confirmed boxes`
                      }
                      variant="success"
                      size="sm"
                      dot
                    />
                  </View>
                  <Text style={[TYPOGRAPHY.caption, { color: colors.mutedForeground, marginTop: 2 }]}>
                    {t('settings.confirmedBoxes', {
                      boxes: yoloStats.exportedBoxes,
                      images: yoloStats.exportedImages,
                    })}
                    {yoloStats.skippedRejected > 0
                      ? lang === 'vi'
                        ? ` · Đã loại ${yoloStats.skippedRejected} báo giả`
                        : ` · ${yoloStats.skippedRejected} rejected FP excluded`
                      : ''}
                  </Text>
                </View>
              </View>

              <View style={styles.alActionsRow}>
                <Button
                  variant="outline"
                  size="sm"
                  loading={exportingDataset === 'yolo'}
                  disabled={exportingDataset !== null}
                  leftIcon={<Download size={13} color={colors.foreground} />}
                  onPress={() => void handleExportDataset('yolo')}
                >
                  {lang === 'vi' ? 'Xuất YOLO .txt' : 'Export YOLO .txt'}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  loading={exportingDataset === 'coco'}
                  disabled={exportingDataset !== null}
                  leftIcon={<FileCode2 size={13} color={colors.foreground} />}
                  onPress={() => void handleExportDataset('coco')}
                >
                  {lang === 'vi' ? 'Xuất COCO .json' : 'Export COCO .json'}
                </Button>
              </View>
            </View>
          </Card>

          {/* Filter Bar Card */}
          <Card variant="default" padding="md">
            <View
              style={[
                styles.filterToolbar,
                isDesktopTable ? styles.filterToolbarRow : styles.filterToolbarCol,
              ]}
            >
              <View style={isDesktopTable ? styles.searchFlexDesktop : styles.fullWidth}>
                <Input
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  placeholder={
                    lang === 'vi'
                      ? 'Tìm mã biên bản, thiết bị, kỹ sư hoặc ghi chú...'
                      : 'Search code, asset, inspector, or summary note...'
                  }
                  leftIcon={<Search size={15} color={colors.mutedForeground} />}
                  rightElement={
                    searchQuery.length > 0 ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Clear search"
                        onPress={() => setSearchQuery('')}
                        hitSlop={6}
                        style={Platform.OS === 'web' ? styles.webPointer : undefined}
                      >
                        <X size={14} color={colors.mutedForeground} />
                      </Pressable>
                    ) : undefined
                  }
                />
              </View>

              <View style={styles.chipsWrapRow}>
                {statusFilters.map((item) => {
                  const selected = statusFilter === item.value;
                  const count = statusCounts[item.value];
                  return (
                    <Pressable
                      key={item.value}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      onPress={() => setStatusFilter(item.value)}
                      style={({ pressed }) => [
                        styles.filterChip,
                        {
                          backgroundColor: selected
                            ? colors.primary
                            : pressed
                              ? colors.hover
                              : colors.card,
                          borderColor: selected ? colors.primary : colors.border,
                        },
                        Platform.OS === 'web' ? styles.webPointer : undefined,
                      ]}
                    >
                      <Text
                        style={[
                          TYPOGRAPHY.caption,
                          {
                            color: selected
                              ? colors.primaryForeground
                              : colors.foreground,
                            fontWeight: selected ? '600' : '500',
                          },
                        ]}
                      >
                        {item.label}
                      </Text>
                      <Text
                        style={[
                          TYPOGRAPHY.micro,
                          {
                            color: selected
                              ? colors.primaryForeground
                              : colors.mutedForeground,
                            opacity: selected ? 0.85 : 1,
                            fontVariant: ['tabular-nums'],
                          },
                        ]}
                      >
                        {count}
                      </Text>
                    </Pressable>
                  );
                })}

                <Pressable
                  accessibilityRole="switch"
                  accessibilityState={{ checked: pendingSyncOnly }}
                  onPress={() => setPendingSyncOnly((prev) => !prev)}
                  style={({ pressed }) => [
                    styles.filterChip,
                    {
                      backgroundColor: pendingSyncOnly
                        ? colors.status.warning.background
                        : pressed
                          ? colors.hover
                          : colors.card,
                      borderColor: pendingSyncOnly
                        ? colors.status.warning.border
                        : colors.border,
                    },
                    Platform.OS === 'web' ? styles.webPointer : undefined,
                  ]}
                >
                  <CloudOff
                    size={13}
                    color={
                      pendingSyncOnly
                        ? colors.status.warning.foreground
                        : colors.mutedForeground
                    }
                  />
                  <Text
                    style={[
                      TYPOGRAPHY.caption,
                      {
                        color: pendingSyncOnly
                          ? colors.status.warning.foreground
                          : colors.foreground,
                        fontWeight: pendingSyncOnly ? '600' : '500',
                      },
                    ]}
                  >
                    {lang === 'vi' ? 'Chỉ chờ đồng bộ' : 'Pending Sync Only'}
                  </Text>
                  <Text
                    style={[
                      TYPOGRAPHY.micro,
                      {
                        color: pendingSyncOnly
                          ? colors.status.warning.foreground
                          : colors.mutedForeground,
                        fontVariant: ['tabular-nums'],
                      },
                    ]}
                  >
                    {pendingSyncCount}
                  </Text>
                </Pressable>
              </View>
            </View>

            <View style={styles.filterMetaBar}>
              <View style={styles.filterMetaLeft}>
                <SlidersHorizontal size={13} color={colors.mutedForeground} />
                <Text
                  style={[
                    TYPOGRAPHY.caption,
                    { color: colors.mutedForeground, fontVariant: ['tabular-nums'] },
                  ]}
                >
                  {lang === 'vi'
                    ? `Đang hiển thị ${filteredReports.length} / ${inspections.length} biên bản kiểm định`
                    : `Showing ${filteredReports.length} of ${inspections.length} inspection certificates`}
                </Text>
              </View>

              {hasActiveReportFilters ? (
                <Button variant="ghost" size="sm" onPress={handleResetFilters}>
                  {lang === 'vi' ? 'Xóa bộ lọc' : 'Reset filters'}
                </Button>
              ) : null}
            </View>
          </Card>

          {/* Results: Empty vs Desktop Data Table vs Mobile Cards */}
          {filteredReports.length === 0 ? (
            <EmptyState
              title={
                inspections.length === 0 && !hasActiveReportFilters
                  ? lang === 'vi'
                    ? 'Chưa có biên bản kiểm định nào'
                    : 'No inspection certificates issued yet'
                  : lang === 'vi'
                    ? 'Không có biên bản nào khớp bộ lọc'
                    : 'No inspection reports match your filters'
              }
              description={
                inspections.length === 0 && !hasActiveReportFilters
                  ? lang === 'vi'
                    ? 'Thực hiện lượt kiểm định AI thực tế và ký xác nhận QC để phát hành chứng nhận truy vết đầu tiên.'
                    : 'Run a trained AI visual inspection and complete QC sign-off to issue your first traceable certificate.'
                  : lang === 'vi'
                    ? 'Hãy xóa từ khóa tìm kiếm, đổi trạng thái lọc hoặc tạo lượt kiểm tra thị giác mới.'
                    : 'Try clearing your search terms, changing the status filter, or start a new visual inspection.'
              }
              icon={<FileSearch size={20} color={colors.mutedForeground} />}
              action={
                <View style={styles.emptyActionRow}>
                  {hasActiveReportFilters ? (
                    <Button variant="outline" size="sm" onPress={handleResetFilters}>
                      {lang === 'vi' ? 'Xóa bộ lọc' : 'Clear Filters'}
                    </Button>
                  ) : null}
                  <Button
                    variant="default"
                    size="sm"
                    onPress={() => router.push('/trained-inspection')}
                  >
                    {t('dashboard.quickInspect')}
                  </Button>
                </View>
              }
            />
          ) : isDesktopTable ? (
            <Card variant="default" padding="none">
              {/* Crisp shadcn Data Table Header */}
              <View
                style={[
                  styles.tableHeaderRow,
                  {
                    backgroundColor: colors.canvasSubtle,
                    borderBottomColor: colors.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.colCode,
                    styles.tableHeaderText,
                    { color: colors.mutedForeground },
                  ]}
                >
                  {lang === 'vi' ? 'MÃ SỐ' : 'CODE'}
                </Text>
                <Text
                  style={[
                    styles.colAsset,
                    styles.tableHeaderText,
                    { color: colors.mutedForeground },
                  ]}
                >
                  {lang === 'vi' ? 'THIẾT BỊ & DÂY CHUYỀN' : 'ASSET & LINE'}
                </Text>
                <Text
                  style={[
                    styles.colStatus,
                    styles.tableHeaderText,
                    { color: colors.mutedForeground },
                  ]}
                >
                  {lang === 'vi' ? 'TRẠNG THÁI' : 'STATUS'}
                </Text>
                <Text
                  style={[
                    styles.colDefects,
                    styles.tableHeaderText,
                    { color: colors.mutedForeground },
                  ]}
                >
                  {lang === 'vi' ? 'LỖI' : 'DEFECTS'}
                </Text>
                <Text
                  style={[
                    styles.colConf,
                    styles.tableHeaderText,
                    { color: colors.mutedForeground },
                  ]}
                >
                  {lang === 'vi' ? 'ĐỘ TIN CẬY' : 'AI CONF.'}
                </Text>
                <Text
                  style={[
                    styles.colInspector,
                    styles.tableHeaderText,
                    { color: colors.mutedForeground },
                  ]}
                >
                  {lang === 'vi' ? 'KỸ SƯ & CA' : 'INSPECTOR & SHIFT'}
                </Text>
                <Text
                  style={[
                    styles.colSync,
                    styles.tableHeaderText,
                    { color: colors.mutedForeground },
                  ]}
                >
                  {lang === 'vi' ? 'ĐỒNG BỘ' : 'SYNC'}
                </Text>
                <Text
                  style={[
                    styles.colAction,
                    styles.tableHeaderText,
                    styles.textRight,
                    { color: colors.mutedForeground },
                  ]}
                >
                  {lang === 'vi' ? 'THAO TÁC' : 'ACTION'}
                </Text>
              </View>

              {filteredReports.map((rec, index) => (
                <DesktopReportRow
                  key={rec.id}
                  record={rec}
                  isLast={index === filteredReports.length - 1}
                  lang={lang}
                  t={t}
                  onPress={() => handleOpenCertificate(rec.id)}
                />
              ))}
            </Card>
          ) : (
            <View style={styles.mobileCardsList}>
              {filteredReports.map((rec) => (
                <MobileReportCard
                  key={rec.id}
                  record={rec}
                  lang={lang}
                  t={t}
                  onPress={() => handleOpenCertificate(rec.id)}
                />
              ))}
            </View>
          )}
        </View>
      ) : null}

      {/* ================================================================= */}
      {/* TAB 2: OPEN NCRs & CORRECTIVE ACTION TRACKER (WITH RBAC GUARD)    */}
      {/* ================================================================= */}
      {activeTab === 'ncrs' ? (
        <View style={styles.sectionStack}>
          {/* NCR Lifecycle Summary Bar */}
          <Card variant="default" padding="md">
            <View style={styles.ncrSummaryRow}>
              <View style={styles.ncrCountsGroup}>
                <Badge
                  label={`${t('reports.ncr.open')} · ${ncrStageCounts.open}`}
                  variant="destructive"
                  dot
                />
                <Badge
                  label={`${t('reports.ncr.in_progress')} · ${ncrStageCounts.in_progress}`}
                  variant="warning"
                  dot
                />
                <Badge
                  label={`${t('reports.ncr.resolved')} · ${ncrStageCounts.resolved}`}
                  variant="info"
                  dot
                />
                <Badge
                  label={`${t('reports.ncr.verified')} · ${ncrStageCounts.verified}`}
                  variant="success"
                  dot
                />
              </View>

              <SegmentedTabs<NcrFilter>
                value={ncrFilter}
                onValueChange={setNcrFilter}
                options={[
                  {
                    value: 'all',
                    label: lang === 'vi' ? 'Tất cả NCR' : 'All NCRs',
                    badge: ncrRecords.length,
                  },
                  {
                    value: 'active',
                    label: lang === 'vi' ? 'Đang mở' : 'Active',
                    badge: openNcrBadgeCount,
                  },
                  {
                    value: 'closed',
                    label: lang === 'vi' ? 'Đã đóng' : 'Closed',
                    badge: ncrStageCounts.resolved + ncrStageCounts.verified,
                  },
                ]}
              />
            </View>
          </Card>

          {filteredNcrs.length === 0 ? (
            <EmptyState
              title={
                ncrFilter === 'active'
                  ? lang === 'vi'
                    ? 'Không còn NCR nào đang mở'
                    : 'Zero Active Non-Conformances'
                  : lang === 'vi'
                    ? 'Không có bản ghi NCR'
                    : 'No NCR Records Found'
              }
              description={
                lang === 'vi'
                  ? 'Tất cả các lô hàng trong bộ lọc này đều đạt chuẩn hoặc đã hoàn tất nghiệm thu đóng NCR.'
                  : 'All inspected lots in this filter view are compliant or have completed corrective verification.'
              }
              icon={<ShieldCheck size={20} color={colors.status.success.solid} />}
              actionLabel={
                ncrFilter !== 'all'
                  ? lang === 'vi'
                    ? 'Xem tất cả NCR'
                    : 'Show All NCRs'
                  : undefined
              }
              onAction={ncrFilter !== 'all' ? () => setNcrFilter('all') : undefined}
            />
          ) : (
            <View style={styles.ncrList}>
              {filteredNcrs.map((rec) => {
                const ncrStatus: NcrStatus = rec.ncrStatus ?? 'open';
                const ncrMeta = getNcrBadgeMeta(ncrStatus, t);
                const nextAction = getNextNcrAction(ncrStatus, lang, t);
                const isVerifyLocked =
                  nextAction?.nextStatus === 'verified' && !permissions.canVerifyCloseNcr;
                const activeDefects = rec.defects.filter(
                  (d) => d.reviewState !== 'rejected'
                );
                const criticalCount = activeDefects.filter(
                  (d) => d.severity === 'critical'
                ).length;
                const majorCount = activeDefects.filter(
                  (d) => d.severity === 'major'
                ).length;
                const minorCount = activeDefects.filter(
                  (d) => d.severity === 'minor'
                ).length;

                return (
                  <Card key={rec.id} variant="default" padding="none">
                    <CardHeader
                      bordered
                      right={
                        <View style={styles.ncrHeaderBadges}>
                          <Badge label={ncrMeta.label} variant={ncrMeta.variant} dot />
                          <Badge
                            label={getDispositionLabel(rec.disposition, t)}
                            variant="outline"
                            size="sm"
                            rounded="md"
                          />
                        </View>
                      }
                    >
                      <View style={styles.ncrTitleRow}>
                        <Text
                          style={[
                            TYPOGRAPHY.mono,
                            {
                              color: colors.foreground,
                              fontWeight: '700',
                              fontSize: 13.5,
                            },
                          ]}
                        >
                          {rec.code}
                        </Text>
                        <Text
                          style={[
                            TYPOGRAPHY.caption,
                            { color: colors.mutedForeground },
                          ]}
                        >
                          {`· ${formatDateTimeShort(rec.createdAt, lang)}`}
                        </Text>
                      </View>
                      <Text
                        style={[
                          TYPOGRAPHY.h3,
                          { color: colors.foreground, marginTop: 4 },
                        ]}
                      >
                        {rec.assetName}
                      </Text>
                      <Text
                        style={[
                          TYPOGRAPHY.caption,
                          { color: colors.mutedForeground, marginTop: 2 },
                        ]}
                      >
                        {`${rec.assetCode} · ${rec.plantName} · ${rec.lineName} · ${rec.inspectorName}`}
                      </Text>
                    </CardHeader>

                    <CardContent style={{ paddingTop: 14, gap: 12 }}>
                      {/* Severity Findings Summary Pills */}
                      <View style={styles.ncrFindingsHeader}>
                        <View style={styles.ncrSeverityPills}>
                          {criticalCount > 0 ? (
                            <Badge
                              label={
                                lang === 'vi'
                                  ? `${criticalCount} Nghiêm trọng`
                                  : `${criticalCount} Critical`
                              }
                              variant="destructive"
                              size="sm"
                              rounded="md"
                              icon={
                                <AlertOctagon
                                  size={11}
                                  color={colors.status.destructive.foreground}
                                />
                              }
                            />
                          ) : null}
                          {majorCount > 0 ? (
                            <Badge
                              label={
                                lang === 'vi'
                                  ? `${majorCount} Lớn`
                                  : `${majorCount} Major`
                              }
                              variant="warning"
                              size="sm"
                              rounded="md"
                            />
                          ) : null}
                          {minorCount > 0 ? (
                            <Badge
                              label={
                                lang === 'vi'
                                  ? `${minorCount} Nhỏ`
                                  : `${minorCount} Minor`
                              }
                              variant="info"
                              size="sm"
                              rounded="md"
                            />
                          ) : null}
                          {activeDefects.length === 0 ? (
                            <Badge
                              label={
                                lang === 'vi'
                                  ? 'NCR Quy trình / SOP'
                                  : 'Checklist / Procedural NCR'
                              }
                              variant="secondary"
                              size="sm"
                              rounded="md"
                            />
                          ) : null}
                        </View>

                        <Text
                          style={[
                            TYPOGRAPHY.micro,
                            {
                              color: colors.mutedForeground,
                              fontVariant: ['tabular-nums'],
                            },
                          ]}
                        >
                          {`AI ${(rec.overallConfidence * 100).toFixed(1)}%`}
                        </Text>
                      </View>

                      {/* Defect Highlights */}
                      {activeDefects.length > 0 ? (
                        <View
                          style={[
                            styles.ncrDefectBox,
                            {
                              backgroundColor: colors.canvasSubtle,
                              borderColor: colors.border,
                            },
                          ]}
                        >
                          {activeDefects.map((defect, idx) => (
                            <View
                              key={defect.id}
                              style={[
                                styles.ncrDefectLine,
                                idx < activeDefects.length - 1
                                  ? {
                                      borderBottomWidth: 1,
                                      borderBottomColor: colors.border,
                                      paddingBottom: 8,
                                    }
                                  : undefined,
                              ]}
                            >
                              <View style={styles.ncrDefectTop}>
                                <Text
                                  style={[
                                    TYPOGRAPHY.label,
                                    { color: colors.foreground, flex: 1 },
                                  ]}
                                >
                                  {defect.label}
                                </Text>
                                <Text
                                  style={[
                                    TYPOGRAPHY.mono,
                                    { color: colors.mutedForeground, fontSize: 11 },
                                  ]}
                                >
                                  {`${defect.isoCode} · ${Math.round(defect.confidence * 100)}%`}
                                </Text>
                              </View>
                              <Text
                                numberOfLines={2}
                                style={[
                                  TYPOGRAPHY.caption,
                                  { color: colors.mutedForeground, marginTop: 2 },
                                ]}
                              >
                                {defect.recommendedAction}
                              </Text>
                            </View>
                          ))}
                        </View>
                      ) : null}

                      {rec.summaryNote ? (
                        <Text
                          style={[
                            TYPOGRAPHY.bodySm,
                            { color: colors.mutedForeground },
                          ]}
                        >
                          {rec.summaryNote}
                        </Text>
                      ) : null}
                    </CardContent>

                    <CardFooter bordered style={styles.ncrFooterWrap}>
                      <View style={styles.ncrFooterLeft}>
                        {nextAction ? (
                          <>
                            <Button
                              variant={isVerifyLocked ? 'outline' : 'default'}
                              size="sm"
                              leftIcon={
                                isVerifyLocked ? (
                                  <Lock size={13} color={colors.status.warning.solid} />
                                ) : nextAction.nextStatus === 'in_progress' ? (
                                  <Wrench size={13} color={colors.primaryForeground} />
                                ) : nextAction.nextStatus === 'resolved' ? (
                                  <CheckCircle2
                                    size={13}
                                    color={colors.primaryForeground}
                                  />
                                ) : (
                                  <ShieldCheck
                                    size={13}
                                    color={colors.primaryForeground}
                                  />
                                )
                              }
                              onPress={() => handleAdvanceNcr(rec)}
                            >
                              {nextAction.label}
                            </Button>
                            {isVerifyLocked ? (
                              <Badge
                                label={
                                  lang === 'vi'
                                    ? 'Yêu cầu Trưởng nhóm QA'
                                    : 'QA Lead Required'
                                }
                                variant="warning"
                                size="sm"
                                icon={
                                  <Lock
                                    size={10}
                                    color={colors.status.warning.foreground}
                                  />
                                }
                              />
                            ) : null}
                          </>
                        ) : (
                          <View style={styles.verifiedTagRow}>
                            <CheckCircle2
                              size={15}
                              color={colors.status.success.solid}
                            />
                            <Text
                              style={[
                                TYPOGRAPHY.caption,
                                {
                                  color: colors.status.success.foreground,
                                  fontWeight: '600',
                                },
                              ]}
                            >
                              {t('reports.ncr.verified')}
                            </Text>
                          </View>
                        )}
                      </View>

                      <Button
                        variant="outline"
                        size="sm"
                        rightIcon={<ArrowRight size={13} color={colors.foreground} />}
                        onPress={() => handleOpenCertificate(rec.id)}
                      >
                        {lang === 'vi' ? 'Mở chứng nhận' : 'Open Certificate'}
                      </Button>
                    </CardFooter>
                  </Card>
                );
              })}
            </View>
          )}
        </View>
      ) : null}

      {/* ================================================================= */}
      {/* TAB 3: SOP CHECKLISTS                                             */}
      {/* ================================================================= */}
      {activeTab === 'checklists' ? (
        <View style={styles.sectionStack}>
          {checklists.length === 0 ? (
            <EmptyState
              title={
                lang === 'vi'
                  ? 'Chưa có quy trình SOP nào'
                  : 'No SOP Checklists Available'
              }
              description={
                lang === 'vi'
                  ? 'Khôi phục dữ liệu mẫu trong Cài đặt để nạp lại 4 bộ tiêu chuẩn công nghiệp.'
                  : 'Restore the default dataset in Settings to load standard industrial templates.'
              }
              actionLabel={t('nav.settings')}
              onAction={() => router.push('/settings')}
            />
          ) : (
            <View style={styles.sopList}>
              {checklists.map((tpl) => (
                <SopChecklistCard
                  key={tpl.id}
                  template={tpl}
                  expanded={Boolean(expandedChecklistIds[tpl.id])}
                  lang={lang}
                  onToggle={() => toggleChecklistExpand(tpl.id)}
                  onInspect={() =>
                    router.push({
                      pathname: '/inspect',
                      params: { checklistId: tpl.id },
                    })
                  }
                />
              ))}
            </View>
          )}
        </View>
      ) : null}

      {/* ================================================================= */}
      {/* TAB 4: IMMUTABLE AUDIT TRAIL                                      */}
      {/* ================================================================= */}
      {activeTab === 'audit' ? (
        <View style={styles.sectionStack}>
          <Card variant="default" padding="md">
            <View
              style={[
                styles.filterToolbar,
                isDesktopTable ? styles.filterToolbarRow : styles.filterToolbarCol,
              ]}
            >
              <View style={isDesktopTable ? styles.searchFlexDesktop : styles.fullWidth}>
                <Input
                  value={auditSearch}
                  onChangeText={setAuditSearch}
                  placeholder={
                    lang === 'vi'
                      ? 'Tìm người thao tác, hành động, mã biên bản hoặc tóm tắt...'
                      : 'Search actor, action, target code, or audit summary...'
                  }
                  leftIcon={<Search size={15} color={colors.mutedForeground} />}
                  rightElement={
                    auditSearch.length > 0 ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Clear audit search"
                        onPress={() => setAuditSearch('')}
                        hitSlop={6}
                        style={Platform.OS === 'web' ? styles.webPointer : undefined}
                      >
                        <X size={14} color={colors.mutedForeground} />
                      </Pressable>
                    ) : undefined
                  }
                />
              </View>

              <View style={styles.chipsWrapRow}>
                {(
                  [
                    { value: 'all', label: t('common.all') },
                    {
                      value: 'inspection',
                      label: lang === 'vi' ? 'Biên bản' : 'Inspection',
                    },
                    {
                      value: 'batch',
                      label: lang === 'vi' ? 'Lô AQL' : 'Batch',
                    },
                    {
                      value: 'system',
                      label: lang === 'vi' ? 'Hệ thống' : 'System',
                    },
                  ] as const
                ).map((item) => {
                  const selected = auditTargetFilter === item.value;
                  return (
                    <Pressable
                      key={item.value}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      onPress={() => setAuditTargetFilter(item.value)}
                      style={({ pressed }) => [
                        styles.filterChip,
                        {
                          backgroundColor: selected
                            ? colors.primary
                            : pressed
                              ? colors.hover
                              : colors.card,
                          borderColor: selected ? colors.primary : colors.border,
                        },
                        Platform.OS === 'web' ? styles.webPointer : undefined,
                      ]}
                    >
                      <Text
                        style={[
                          TYPOGRAPHY.caption,
                          {
                            color: selected
                              ? colors.primaryForeground
                              : colors.foreground,
                            fontWeight: selected ? '600' : '500',
                          },
                        ]}
                      >
                        {item.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.filterMetaBar}>
              <View style={styles.filterMetaLeft}>
                <History size={13} color={colors.mutedForeground} />
                <Text style={[TYPOGRAPHY.caption, { color: colors.mutedForeground }]}>
                  {`${t('reports.audit.title')} · ${filteredAuditLogs.length} / ${auditLogs.length}`}
                </Text>
              </View>
              {auditSearch.trim().length > 0 || auditTargetFilter !== 'all' ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onPress={() => {
                    setAuditSearch('');
                    setAuditTargetFilter('all');
                  }}
                >
                  {lang === 'vi' ? 'Xóa bộ lọc' : 'Reset filters'}
                </Button>
              ) : null}
            </View>
          </Card>

          {filteredAuditLogs.length === 0 ? (
            <EmptyState
              title={t('reports.audit.empty')}
              description={
                lang === 'vi'
                  ? 'Mọi thay đổi kiểm định, xác nhận lỗi, CAPA, phân quyền và đồng bộ sẽ được ghi bất biến tại đây.'
                  : 'All inspection sign-offs, HITL reviews, CAPA reports, role switches, and sync events appear here immutably.'
              }
              icon={<History size={20} color={colors.mutedForeground} />}
            />
          ) : isDesktopTable ? (
            <Card variant="default" padding="none">
              <View
                style={[
                  styles.tableHeaderRow,
                  {
                    backgroundColor: colors.canvasSubtle,
                    borderBottomColor: colors.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.colAuditTime,
                    styles.tableHeaderText,
                    { color: colors.mutedForeground },
                  ]}
                >
                  {lang === 'vi' ? 'THỜI GIAN' : 'TIMESTAMP'}
                </Text>
                <Text
                  style={[
                    styles.colAuditActor,
                    styles.tableHeaderText,
                    { color: colors.mutedForeground },
                  ]}
                >
                  {lang === 'vi' ? 'NGƯỜI THAO TÁC & VAI TRÒ' : 'ACTOR & ROLE'}
                </Text>
                <Text
                  style={[
                    styles.colAuditAction,
                    styles.tableHeaderText,
                    { color: colors.mutedForeground },
                  ]}
                >
                  {lang === 'vi' ? 'HÀNH ĐỘNG' : 'ACTION'}
                </Text>
                <Text
                  style={[
                    styles.colAuditTarget,
                    styles.tableHeaderText,
                    { color: colors.mutedForeground },
                  ]}
                >
                  {lang === 'vi' ? 'ĐỐI TƯỢNG' : 'TARGET'}
                </Text>
                <Text
                  style={[
                    styles.colAuditSummary,
                    styles.tableHeaderText,
                    { color: colors.mutedForeground },
                  ]}
                >
                  {lang === 'vi' ? 'CHI TIẾT KIỂM TOÁN' : 'SUMMARY'}
                </Text>
              </View>

              {filteredAuditLogs.map((entry, idx) => {
                const onNavigateTarget =
                  entry.targetType === 'inspection'
                    ? () => router.push(`/inspection/${entry.targetId}`)
                    : entry.targetType === 'asset'
                      ? () => router.push(`/asset/${entry.targetId}`)
                      : undefined;
                return (
                  <AuditDesktopRow
                    key={entry.id}
                    entry={entry}
                    isLast={idx === filteredAuditLogs.length - 1}
                    lang={lang}
                    t={t}
                    onNavigateTarget={onNavigateTarget}
                  />
                );
              })}
            </Card>
          ) : (
            <View style={styles.mobileCardsList}>
              {filteredAuditLogs.map((entry) => {
                const actionLabel = t(`audit.${entry.action}`);
                const actionVariant = getAuditActionVariant(entry.action);
                const canJumpInspection = entry.targetType === 'inspection';
                const canJumpAsset = entry.targetType === 'asset';
                return (
                  <Card key={entry.id} variant="default" padding="md">
                    <View style={styles.mobileCardTop}>
                      <Badge label={actionLabel} variant={actionVariant} size="sm" dot />
                      <View style={styles.mobileTimeRow}>
                        <Clock size={11} color={colors.mutedForeground} />
                        <Text
                          style={[
                            TYPOGRAPHY.micro,
                            { color: colors.mutedForeground, fontVariant: ['tabular-nums'] },
                          ]}
                        >
                          {formatDateTimeShort(entry.timestamp, lang)}
                        </Text>
                      </View>
                    </View>

                    <View style={[styles.auditMobileActorRow, { marginTop: 10 }]}>
                      <Text
                        style={[
                          TYPOGRAPHY.label,
                          { color: colors.foreground, fontWeight: '600' },
                        ]}
                      >
                        {entry.actorName}
                      </Text>
                      <RoleBadge
                        role={entry.actorRole}
                        size="sm"
                        labelOverride={t(`roles.${entry.actorRole}`)}
                      />
                    </View>

                    <Text
                      style={[
                        TYPOGRAPHY.bodySm,
                        { color: colors.mutedForeground, marginTop: 8 },
                      ]}
                    >
                      {entry.summary}
                    </Text>

                    <View style={[styles.auditMobileFooter, { marginTop: 10 }]}>
                      {canJumpInspection || canJumpAsset ? (
                        <Pressable
                          accessibilityRole="link"
                          onPress={() =>
                            router.push(
                              canJumpInspection
                                ? `/inspection/${entry.targetId}`
                                : `/asset/${entry.targetId}`
                            )
                          }
                          style={({ pressed }) => [
                            styles.auditTargetLink,
                            {
                              backgroundColor: pressed
                                ? colors.hover
                                : colors.secondary,
                              borderColor: colors.border,
                            },
                            Platform.OS === 'web' ? styles.webPointer : undefined,
                          ]}
                        >
                          <Text
                            style={[
                              TYPOGRAPHY.mono,
                              { color: colors.foreground, fontWeight: '600', fontSize: 11.5 },
                            ]}
                          >
                            {entry.targetCode}
                          </Text>
                          <ExternalLink size={11} color={colors.mutedForeground} />
                        </Pressable>
                      ) : (
                        <Badge
                          label={entry.targetCode}
                          variant="outline"
                          size="sm"
                          rounded="md"
                          textStyle={TYPOGRAPHY.mono}
                        />
                      )}
                    </View>
                  </Card>
                );
              })}
            </View>
          )}
        </View>
      ) : null}
    </AppShell>
  );
}

const styles = StyleSheet.create({
  sectionStack: {
    gap: 16,
  },

  // Active Learning Quick Bar
  activeLearningRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 12,
  },
  activeLearningLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
    minWidth: 220,
  },
  alIconBox: {
    width: 36,
    height: 36,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  alTextCol: {
    flex: 1,
    minWidth: 0,
  },
  alTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  alActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },

  filterToolbar: {
    gap: 12,
  },
  filterToolbarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
  },
  filterToolbarCol: {
    flexDirection: 'column',
    alignItems: 'stretch',
  },
  searchFlexDesktop: {
    flex: 1,
    minWidth: 280,
    maxWidth: 460,
  },
  fullWidth: {
    width: '100%',
  },
  chipsWrapRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  filterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 6.5,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  filterMetaBar: {
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: 'rgba(161, 161, 170, 0.2)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    flexWrap: 'wrap',
  },
  filterMetaLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  emptyActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
    justifyContent: 'center',
  },

  // Desktop Data Table
  tableHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderBottomWidth: 1,
    gap: 12,
  },
  tableHeaderText: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600',
    letterSpacing: 0.6,
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 13,
    gap: 12,
  },
  cellCol: {
    minWidth: 0,
    justifyContent: 'center',
  },
  cellAction: {
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  colCode: {
    width: 136,
    flexShrink: 0,
  },
  colAsset: {
    flex: 2.2,
    minWidth: 180,
  },
  colStatus: {
    width: 100,
    flexShrink: 0,
  },
  colDefects: {
    width: 104,
    flexShrink: 0,
  },
  colConf: {
    width: 82,
    flexShrink: 0,
  },
  colInspector: {
    flex: 1.2,
    minWidth: 125,
  },
  colSync: {
    width: 96,
    flexShrink: 0,
  },
  colAction: {
    width: 78,
    flexShrink: 0,
  },
  defectPillStack: {
    alignItems: 'flex-start',
  },
  rowActionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
  },
  textRight: {
    textAlign: 'right',
  },

  // Audit Table Columns
  colAuditTime: {
    width: 124,
    flexShrink: 0,
  },
  colAuditActor: {
    width: 168,
    flexShrink: 0,
  },
  colAuditAction: {
    width: 184,
    flexShrink: 0,
  },
  colAuditTarget: {
    width: 144,
    flexShrink: 0,
  },
  colAuditSummary: {
    flex: 2,
    minWidth: 200,
  },
  auditTargetLink: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
  },
  auditMobileActorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  auditMobileFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },

  // Mobile Inspection Cards
  mobileCardsList: {
    gap: 12,
  },
  mobileCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  mobileCodeGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  mobileCardMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  mobilePillsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  mobileTimeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  mobileInspectorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },

  // Open NCRs Tab
  ncrSummaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    flexWrap: 'wrap',
  },
  ncrCountsGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  ncrList: {
    gap: 14,
  },
  ncrHeaderBadges: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: 6,
  },
  ncrTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  ncrFindingsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  ncrSeverityPills: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  ncrDefectBox: {
    borderWidth: 1,
    borderRadius: RADIUS.lg,
    padding: 12,
    gap: 8,
  },
  ncrDefectLine: {
    gap: 2,
  },
  ncrDefectTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  ncrFooterWrap: {
    flexWrap: 'wrap',
  },
  ncrFooterLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  verifiedTagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },

  // SOP Checklists Tab
  sopList: {
    gap: 14,
  },
  sopHeaderPress: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
    padding: 18,
  },
  sopHeaderMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 14,
  },
  sopIconBox: {
    width: 38,
    height: 38,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginTop: 1,
  },
  sopTitleCol: {
    flex: 1,
    minWidth: 0,
  },
  sopTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  sopCountsRow: {
    marginTop: 8,
  },
  expandChevronBox: {
    width: 30,
    height: 30,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  sopItemsWrapper: {
    paddingHorizontal: 18,
    paddingVertical: 4,
  },
  sopItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 11,
  },
  sopCodeChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    minWidth: 68,
    alignItems: 'center',
    flexShrink: 0,
  },
  sopItemBody: {
    flex: 1,
    minWidth: 0,
  },
  webPointer: {
    cursor: 'pointer',
  },
});
