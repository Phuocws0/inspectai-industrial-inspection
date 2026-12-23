import React, { useMemo, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Svg, {
  Circle,
  G,
  Line,
  Rect,
  Text as SvgText,
} from 'react-native-svg';
import { cn } from '../../lib/cn';
import { useI18n } from '../../i18n/I18nProvider';
import { useTheme } from '../../theme/ThemeProvider';
import {
  getStatusColors,
  RADIUS,
  type SemanticTone,
  TYPOGRAPHY,
} from '../../theme/tokens';

// ---------------------------------------------------------------------------
// 1. InspectionTrendChart (7-Day Stacked or Grouped Pass vs Fail Bar Chart)
// ---------------------------------------------------------------------------

export interface TrendDayPoint {
  label: string;
  pass: number;
  fail: number;
  review?: number;
}

export interface InspectionTrendChartProps {
  data: TrendDayPoint[];
  mode?: 'stacked' | 'grouped';
  height?: number;
  showLegend?: boolean;
  showReview?: boolean;
  emptyMessage?: string;
  onSelectDay?: (point: TrendDayPoint, index: number) => void;
  style?: StyleProp<ViewStyle>;
  className?: string;
}

function computeNiceMax(rawMax: number): number {
  if (rawMax <= 4) return 4;
  if (rawMax <= 8) return 8;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawMax)));
  const normalized = rawMax / magnitude;
  if (normalized <= 1.2) return Math.ceil(1.2 * magnitude);
  if (normalized <= 2) return 2 * magnitude;
  if (normalized <= 4) return 4 * magnitude;
  if (normalized <= 5) return 5 * magnitude;
  if (normalized <= 8) return 8 * magnitude;
  return 10 * magnitude;
}

const VI_DAY_LABELS: Record<string, string> = {
  Mon: 'T2',
  Tue: 'T3',
  Wed: 'T4',
  Thu: 'T5',
  Fri: 'T6',
  Sat: 'T7',
  Sun: 'CN',
  Today: 'Hôm nay',
};

function localizeDayLabel(label: string, vi: boolean): string {
  return vi ? VI_DAY_LABELS[label] ?? label : label;
}

function InspectionTrendChartBase({
  data,
  mode = 'stacked',
  height = 210,
  showLegend = true,
  showReview,
  emptyMessage,
  onSelectDay,
  style,
  className,
}: InspectionTrendChartProps): React.JSX.Element {
  const { colors, shadows } = useTheme();
  const { lang } = useI18n();
  const vi = lang === 'vi';
  const resolvedEmpty = emptyMessage ?? (vi ? 'Chưa có dữ liệu thống kê kiểm định.' : 'No inspection telemetry recorded yet.');
  const [chartWidth, setChartWidth] = useState(340);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const hasReviewData = useMemo(
    () => showReview ?? data.some((d) => (d.review ?? 0) > 0),
    [data, showReview]
  );

  const handleLayout = (event: LayoutChangeEvent) => {
    const w = Math.floor(event.nativeEvent.layout.width);
    if (w > 40) {
      setChartWidth(w);
    }
  };

  const maxValue = useMemo(() => {
    if (data.length === 0) return 4;
    let peak = 0;
    for (const d of data) {
      const reviewCount = hasReviewData ? d.review ?? 0 : 0;
      const candidate =
        mode === 'stacked'
          ? d.pass + d.fail + reviewCount
          : Math.max(d.pass, d.fail, reviewCount);
      if (candidate > peak) peak = candidate;
    }
    return computeNiceMax(peak);
  }, [data, mode, hasReviewData]);

  if (data.length === 0) {
    return (
      <View className={cn(className)} style={[styles.emptyBox, { borderColor: colors.border }, style]}>
        <Text style={[TYPOGRAPHY.bodySm, { color: colors.mutedForeground }]}>
          {resolvedEmpty}
        </Text>
      </View>
    );
  }

  const paddingLeft = 32;
  const paddingRight = 10;
  const paddingTop = 12;
  const paddingBottom = 28;
  const plotWidth = Math.max(120, chartWidth - paddingLeft - paddingRight);
  const plotHeight = Math.max(90, height - paddingTop - paddingBottom);
  const slotWidth = plotWidth / data.length;

  const yTicks = [0, 0.25, 0.5, 0.75, 1];
  const selectedPoint = activeIndex !== null ? data[activeIndex] ?? null : null;

  const selectedTotal = selectedPoint
    ? selectedPoint.pass +
      selectedPoint.fail +
      (hasReviewData ? selectedPoint.review ?? 0 : 0)
    : 0;
  const selectedPassRate =
    selectedPoint && selectedTotal > 0
      ? Math.round((selectedPoint.pass / selectedTotal) * 100)
      : 0;

  return (
    <View className={cn(className)} style={[styles.trendContainer, style]}>
      <View style={styles.trendTopBar}>
        {showLegend ? (
          <View style={styles.legendRow}>
            <View style={styles.legendItem}>
              <View
                style={[styles.legendDot, { backgroundColor: colors.chart.pass }]}
              />
              <Text style={[TYPOGRAPHY.caption, { color: colors.mutedForeground }]}>
                {vi ? 'Đạt' : 'Pass'}
              </Text>
            </View>
            {hasReviewData ? (
              <View style={styles.legendItem}>
                <View
                  style={[
                    styles.legendDot,
                    { backgroundColor: colors.chart.review },
                  ]}
                />
                <Text
                  style={[TYPOGRAPHY.caption, { color: colors.mutedForeground }]}
                >
                  {vi ? 'Cần duyệt' : 'Review'}
                </Text>
              </View>
            ) : null}
            <View style={styles.legendItem}>
              <View
                style={[styles.legendDot, { backgroundColor: colors.chart.fail }]}
              />
              <Text style={[TYPOGRAPHY.caption, { color: colors.mutedForeground }]}>
                {vi ? 'Không đạt' : 'Fail'}
              </Text>
            </View>
          </View>
        ) : (
          <View />
        )}

        {selectedPoint ? (
          <View
            style={[
              styles.tooltipPill,
              shadows.xs,
              {
                backgroundColor: colors.cardElevated,
                borderColor: colors.border,
              },
            ]}
          >
            <Text
              style={[
                TYPOGRAPHY.micro,
                { color: colors.foreground, fontWeight: '600' },
              ]}
            >
              {localizeDayLabel(selectedPoint.label, vi)}
            </Text>
            <Text
              style={[
                TYPOGRAPHY.micro,
                {
                  color: colors.status.success.foreground,
                  fontVariant: ['tabular-nums'],
                },
              ]}
            >
              {`${selectedPoint.pass}P`}
            </Text>
            {hasReviewData ? (
              <Text
                style={[
                  TYPOGRAPHY.micro,
                  {
                    color: colors.status.warning.foreground,
                    fontVariant: ['tabular-nums'],
                  },
                ]}
              >
                {`${selectedPoint.review ?? 0}R`}
              </Text>
            ) : null}
            <Text
              style={[
                TYPOGRAPHY.micro,
                {
                  color: colors.status.destructive.foreground,
                  fontVariant: ['tabular-nums'],
                },
              ]}
            >
              {`${selectedPoint.fail}F`}
            </Text>
            <Text
              style={[
                TYPOGRAPHY.micro,
                {
                  color: colors.mutedForeground,
                  fontVariant: ['tabular-nums'],
                },
              ]}
            >
              {`(${selectedPassRate}%)`}
            </Text>
          </View>
        ) : (
          <Text style={[TYPOGRAPHY.micro, { color: colors.subtleForeground }]}>
            {vi ? 'Chạm vào từng ngày để xem chi tiết' : 'Tap a day for breakdown'}
          </Text>
        )}
      </View>

      <View onLayout={handleLayout} style={[styles.svgWrap, { height }]}>
        <Svg width={chartWidth} height={height}>
          {/* Horizontal dashed gridlines & Y-axis labels */}
          {yTicks.map((ratio) => {
            const y = paddingTop + plotHeight * (1 - ratio);
            const tickValue = Math.round(maxValue * ratio);
            return (
              <G key={ratio}>
                <Line
                  x1={paddingLeft}
                  y1={y}
                  x2={chartWidth - paddingRight}
                  y2={y}
                  stroke={colors.chart.grid}
                  strokeWidth={1}
                  strokeDasharray={ratio === 0 ? undefined : '3 4'}
                />
                <SvgText
                  x={paddingLeft - 7}
                  y={y + 3.5}
                  fontSize={10}
                  fill={colors.chart.axis}
                  textAnchor="end"
                >
                  {String(tickValue)}
                </SvgText>
              </G>
            );
          })}

          {/* Bar Columns */}
          {data.map((point, index) => {
            const slotX = paddingLeft + index * slotWidth;
            const centerX = slotX + slotWidth / 2;
            const isSelected = activeIndex === index;
            const reviewCount = hasReviewData ? point.review ?? 0 : 0;

            if (mode === 'grouped') {
              const seriesCount = hasReviewData ? 3 : 2;
              const gap = 3;
              const maxGroupWidth = Math.min(slotWidth * 0.68, 42);
              const singleBarWidth = Math.max(
                6,
                (maxGroupWidth - gap * (seriesCount - 1)) / seriesCount
              );
              const totalGroupWidth =
                singleBarWidth * seriesCount + gap * (seriesCount - 1);
              const startX = centerX - totalGroupWidth / 2;

              const bars: Array<{ value: number; fill: string }> = hasReviewData
                ? [
                    { value: point.pass, fill: colors.chart.pass },
                    { value: reviewCount, fill: colors.chart.review },
                    { value: point.fail, fill: colors.chart.fail },
                  ]
                : [
                    { value: point.pass, fill: colors.chart.pass },
                    { value: point.fail, fill: colors.chart.fail },
                  ];

              return (
                <G key={`${point.label}-${index}`}>
                  {isSelected ? (
                    <Rect
                      x={slotX + 3}
                      y={paddingTop}
                      width={Math.max(4, slotWidth - 6)}
                      height={plotHeight}
                      rx={6}
                      fill={colors.secondary}
                      opacity={0.75}
                    />
                  ) : null}

                  {bars.map((bar, bIdx) => {
                    const barHeight = Math.max(
                      bar.value > 0 ? 3 : 0,
                      (bar.value / maxValue) * plotHeight
                    );
                    const bx = startX + bIdx * (singleBarWidth + gap);
                    const by = paddingTop + plotHeight - barHeight;
                    return (
                      <Rect
                        key={bIdx}
                        x={bx}
                        y={by}
                        width={singleBarWidth}
                        height={barHeight}
                        rx={3}
                        fill={bar.fill}
                        opacity={activeIndex === null || isSelected ? 1 : 0.55}
                      />
                    );
                  })}

                  <SvgText
                    x={centerX}
                    y={height - 8}
                    fontSize={10.5}
                    fontWeight={isSelected ? '600' : '400'}
                    fill={isSelected ? colors.foreground : colors.chart.axis}
                    textAnchor="middle"
                  >
                    {localizeDayLabel(point.label, vi)}
                  </SvgText>
                </G>
              );
            }

            // Stacked mode
            const barWidth = Math.max(12, Math.min(slotWidth * 0.48, 28));
            const barX = centerX - barWidth / 2;
            const baselineY = paddingTop + plotHeight;

            const passH = (point.pass / maxValue) * plotHeight;
            const reviewH = (reviewCount / maxValue) * plotHeight;
            const failH = (point.fail / maxValue) * plotHeight;

            const passY = baselineY - passH;
            const reviewY = passY - reviewH;
            const failY = reviewY - failH;

            return (
              <G key={`${point.label}-${index}`}>
                {isSelected ? (
                  <Rect
                    x={slotX + 3}
                    y={paddingTop}
                    width={Math.max(4, slotWidth - 6)}
                    height={plotHeight}
                    rx={6}
                    fill={colors.secondary}
                    opacity={0.75}
                  />
                ) : null}

                {passH > 0 ? (
                  <Rect
                    x={barX}
                    y={passY}
                    width={barWidth}
                    height={Math.max(2, passH)}
                    rx={reviewH === 0 && failH === 0 ? 4 : 2}
                    fill={colors.chart.pass}
                    opacity={activeIndex === null || isSelected ? 1 : 0.55}
                  />
                ) : null}

                {reviewH > 0 ? (
                  <Rect
                    x={barX}
                    y={reviewY}
                    width={barWidth}
                    height={Math.max(2, reviewH)}
                    rx={failH === 0 ? 4 : 1}
                    fill={colors.chart.review}
                    opacity={activeIndex === null || isSelected ? 1 : 0.55}
                  />
                ) : null}

                {failH > 0 ? (
                  <Rect
                    x={barX}
                    y={failY}
                    width={barWidth}
                    height={Math.max(2, failH)}
                    rx={4}
                    fill={colors.chart.fail}
                    opacity={activeIndex === null || isSelected ? 1 : 0.55}
                  />
                ) : null}

                <SvgText
                  x={centerX}
                  y={height - 8}
                  fontSize={10.5}
                  fontWeight={isSelected ? '600' : '400'}
                  fill={isSelected ? colors.foreground : colors.chart.axis}
                  textAnchor="middle"
                >
                  {localizeDayLabel(point.label, vi)}
                </SvgText>
              </G>
            );
          })}
        </Svg>

        {/* Cross-platform interactive hit overlay (click/hover on Web, tap on iOS/Android) */}
        <View
          style={[
            styles.hitOverlay,
            {
              left: paddingLeft,
              right: paddingRight,
              top: paddingTop,
              bottom: 0,
            },
          ]}
        >
          {data.map((point, index) => (
            <Pressable
              key={`hit-${point.label}-${index}`}
              accessibilityRole="button"
              accessibilityLabel={`${point.label}: ${point.pass} pass, ${point.fail} fail`}
              onPress={() => {
                setActiveIndex((prev) => (prev === index ? null : index));
                onSelectDay?.(point, index);
              }}
              onHoverIn={() => setActiveIndex(index)}
              onHoverOut={() => setActiveIndex(null)}
              style={[
                styles.hitColumn,
                Platform.OS === 'web' ? styles.webPointer : undefined,
              ]}
            />
          ))}
        </View>
      </View>
    </View>
  );
}

export const InspectionTrendChart = React.memo(InspectionTrendChartBase);
InspectionTrendChart.displayName = 'InspectionTrendChart';

// ---------------------------------------------------------------------------
// 2. DefectParetoChart (Horizontal Category Breakdown with Severity Dots)
// ---------------------------------------------------------------------------

export interface DefectParetoItem {
  id?: string;
  label: string;
  count: number;
  percentage?: number;
  severity?: 'critical' | 'major' | 'minor';
}

export interface DefectParetoChartProps {
  data: DefectParetoItem[];
  maxItems?: number;
  emptyMessage?: string;
  onSelectItem?: (item: DefectParetoItem, index: number) => void;
  style?: StyleProp<ViewStyle>;
  className?: string;
}

function DefectParetoChartBase({
  data,
  maxItems = 6,
  emptyMessage,
  onSelectItem,
  style,
  className,
}: DefectParetoChartProps): React.JSX.Element {
  const { colors } = useTheme();
  const { lang } = useI18n();
  const vi = lang === 'vi';
  const resolvedEmpty = emptyMessage ?? (vi ? 'Chưa ghi nhận lỗi nào trong giai đoạn đã chọn.' : 'No defects recorded in the selected window.');
  const [barWidth, setBarWidth] = useState(260);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const visibleItems = useMemo(() => data.slice(0, maxItems), [data, maxItems]);

  const totalCount = useMemo(
    () => visibleItems.reduce((sum, item) => sum + item.count, 0),
    [visibleItems]
  );

  const maxCount = useMemo(
    () => visibleItems.reduce((max, item) => Math.max(max, item.count), 1),
    [visibleItems]
  );

  const handleTrackLayout = (event: LayoutChangeEvent) => {
    const w = Math.floor(event.nativeEvent.layout.width);
    if (w > 40) setBarWidth(w);
  };

  if (visibleItems.length === 0) {
    return (
      <View className={cn(className)} style={[styles.emptyBox, { borderColor: colors.border }, style]}>
        <Text style={[TYPOGRAPHY.bodySm, { color: colors.mutedForeground }]}>
          {resolvedEmpty}
        </Text>
      </View>
    );
  }

  const resolveSeverityColor = (severity?: DefectParetoItem['severity']) => {
    switch (severity) {
      case 'critical':
        return colors.status.destructive.solid;
      case 'major':
        return colors.status.warning.solid;
      case 'minor':
        return colors.status.info.solid;
      default:
        return colors.primary;
    }
  };

  return (
    <View className={cn(className)} style={[styles.paretoList, style]}>
      {visibleItems.map((item, idx) => {
        const share =
          item.percentage !== undefined
            ? Math.round(item.percentage)
            : totalCount > 0
              ? Math.round((item.count / totalCount) * 100)
              : 0;
        const relativeRatio = maxCount > 0 ? item.count / maxCount : 0;
        const fillWidth = Math.max(item.count > 0 ? 6 : 0, relativeRatio * barWidth);
        const accentColor = resolveSeverityColor(item.severity);
        const isHovered = hoveredIdx === idx;

        const rowBody = (
          <>
            <View style={styles.paretoHeader}>
              <View style={styles.paretoLabelGroup}>
                <View
                  style={[styles.severityDot, { backgroundColor: accentColor }]}
                />
                <Text
                  numberOfLines={1}
                  style={[
                    TYPOGRAPHY.bodySm,
                    { color: colors.foreground, fontWeight: '500', flexShrink: 1 },
                  ]}
                >
                  {item.label}
                </Text>
                {item.severity ? (
                  <Text
                    style={[
                      TYPOGRAPHY.micro,
                      {
                        color: colors.mutedForeground,
                        textTransform: 'capitalize',
                      },
                    ]}
                  >
                    {item.severity}
                  </Text>
                ) : null}
              </View>

              <View style={styles.paretoValues}>
                <Text
                  style={[
                    TYPOGRAPHY.bodySm,
                    {
                      color: colors.foreground,
                      fontWeight: '600',
                      fontVariant: ['tabular-nums'],
                    },
                  ]}
                >
                  {item.count}
                </Text>
                <Text
                  style={[
                    TYPOGRAPHY.caption,
                    {
                      color: colors.mutedForeground,
                      minWidth: 34,
                      textAlign: 'right',
                      fontVariant: ['tabular-nums'],
                    },
                  ]}
                >
                  {`${share}%`}
                </Text>
              </View>
            </View>

            <View
              onLayout={idx === 0 ? handleTrackLayout : undefined}
              style={styles.paretoSvgRow}
            >
              <Svg width="100%" height={8} viewBox={`0 0 ${barWidth} 8`}>
                <Rect
                  x={0}
                  y={0}
                  width={barWidth}
                  height={8}
                  rx={4}
                  fill={colors.chart.track}
                />
                <Rect
                  x={0}
                  y={0}
                  width={fillWidth}
                  height={8}
                  rx={4}
                  fill={accentColor}
                />
              </Svg>
            </View>
          </>
        );

        if (onSelectItem) {
          return (
            <Pressable
              key={item.id ?? `${item.label}-${idx}`}
              onPress={() => onSelectItem(item, idx)}
              onHoverIn={() => setHoveredIdx(idx)}
              onHoverOut={() => setHoveredIdx(null)}
              style={[
                styles.paretoItem,
                {
                  backgroundColor: isHovered ? colors.canvasSubtle : 'transparent',
                },
                Platform.OS === 'web' ? styles.webPointer : undefined,
              ]}
            >
              {rowBody}
            </Pressable>
          );
        }

        return (
          <View
            key={item.id ?? `${item.label}-${idx}`}
            style={styles.paretoItem}
          >
            {rowBody}
          </View>
        );
      })}
    </View>
  );
}

export const DefectParetoChart = React.memo(DefectParetoChartBase);
DefectParetoChart.displayName = 'DefectParetoChart';

// ---------------------------------------------------------------------------
// 3. HealthRingGauge (Minimal SVG Circular Ring for Asset Health / Pass Rate)
// ---------------------------------------------------------------------------

export interface HealthRingGaugeProps {
  value: number;
  size?: number;
  strokeWidth?: number;
  label?: string;
  sublabel?: string;
  tone?: 'auto' | SemanticTone;
  showPercent?: boolean;
  style?: StyleProp<ViewStyle>;
  className?: string;
}

function HealthRingGaugeBase({
  value,
  size = 124,
  strokeWidth = 10,
  label,
  sublabel,
  tone = 'auto',
  showPercent = true,
  style,
  className,
}: HealthRingGaugeProps): React.JSX.Element {
  const { colors } = useTheme();

  const clamped = Math.max(0, Math.min(100, value));
  const resolvedTone: SemanticTone =
    tone === 'auto'
      ? clamped >= 85
        ? 'success'
        : clamped >= 65
          ? 'warning'
          : 'destructive'
      : tone;

  const palette = getStatusColors(colors, resolvedTone);
  const center = size / 2;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference * (1 - clamped / 100);

  const fontSize = Math.max(15, Math.round(size * 0.21));

  return (
    <View className={cn(className)} style={[styles.gaugeContainer, style]}>
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        <Svg width={size} height={size}>
          <Circle
            cx={center}
            cy={center}
            r={radius}
            stroke={colors.chart.track}
            strokeWidth={strokeWidth}
            fill="none"
          />
          <Circle
            cx={center}
            cy={center}
            r={radius}
            stroke={palette.solid}
            strokeWidth={strokeWidth}
            strokeDasharray={`${circumference} ${circumference}`}
            strokeDashoffset={strokeDashoffset}
            strokeLinecap="round"
            fill="none"
            rotation={-90}
            origin={`${center}, ${center}`}
          />
        </Svg>

        <View pointerEvents="none" style={styles.gaugeCenter}>
          <Text
            style={[
              TYPOGRAPHY.h2,
              {
                fontSize,
                lineHeight: fontSize + 4,
                color: colors.foreground,
                fontVariant: ['tabular-nums'],
              },
            ]}
          >
            {showPercent ? `${Math.round(clamped)}%` : String(Math.round(clamped))}
          </Text>
          {sublabel ? (
            <Text
              numberOfLines={1}
              style={[
                TYPOGRAPHY.micro,
                { color: colors.mutedForeground, marginTop: 1 },
              ]}
            >
              {sublabel}
            </Text>
          ) : null}
        </View>
      </View>

      {label ? (
        <Text
          numberOfLines={1}
          style={[
            TYPOGRAPHY.label,
            { color: colors.foreground, marginTop: 8, textAlign: 'center' },
          ]}
        >
          {label}
        </Text>
      ) : null}
    </View>
  );
}

export const HealthRingGauge = React.memo(HealthRingGaugeBase);
HealthRingGauge.displayName = 'HealthRingGauge';

const styles = StyleSheet.create({
  emptyBox: {
    width: '100%',
    paddingVertical: 28,
    paddingHorizontal: 16,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
  },
  trendContainer: {
    width: '100%',
    gap: 10,
  },
  trendTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
    minHeight: 26,
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: RADIUS.xs - 1,
  },
  tooltipPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 9,
    paddingVertical: 3.5,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  svgWrap: {
    width: '100%',
    position: 'relative',
  },
  hitOverlay: {
    position: 'absolute',
    flexDirection: 'row',
  },
  hitColumn: {
    flex: 1,
    height: '100%',
  },
  paretoList: {
    width: '100%',
    gap: 10,
  },
  paretoItem: {
    gap: 6,
    paddingVertical: 4,
    paddingHorizontal: 4,
    borderRadius: RADIUS.md,
  },
  paretoHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  paretoLabelGroup: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  severityDot: {
    width: 7,
    height: 7,
    borderRadius: RADIUS.full,
    flexShrink: 0,
  },
  paretoValues: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  paretoSvgRow: {
    width: '100%',
    height: 8,
  },
  gaugeContainer: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  gaugeCenter: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  webPointer: {
    cursor: 'pointer',
  },
});
