import React, { useMemo, useState } from 'react';
import {
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Svg, { Rect } from 'react-native-svg';
import { Check, Copy, Printer, QrCode } from 'lucide-react-native';
import { cn } from '../../lib/cn';
import { useTheme } from '../../theme/ThemeProvider';
import { RADIUS, TYPOGRAPHY } from '../../theme/tokens';
import { Button } from './Button';

/** QR payloads use an established encoder and can be scanned by standard readers. */
export { encodeQrMatrix as buildQrMatrix } from '../../services/qr';
import { encodeQrMatrix } from '../../services/qr';

export interface QrCodeSvgProps {
  payload: string;
  size?: number;
  foreground?: string;
  background?: string;
}

export function QrCodeSvg({
  payload,
  size = 112,
  foreground = '#09090B',
  background = '#FFFFFF',
}: QrCodeSvgProps): React.JSX.Element {
  const matrix = useMemo(() => encodeQrMatrix(payload), [payload]);
  const quiet = 4;
  const totalCells = matrix.length + quiet * 2;

  return (
    <Svg
      testID="qr-code"
      accessibilityLabel={`QR code for ${payload}`}
      width={size}
      height={size}
      viewBox={`0 0 ${totalCells} ${totalCells}`}
    >
      <Rect
        x={0}
        y={0}
        width={totalCells}
        height={totalCells}
        fill={background}
      />
      {matrix.map((row, r) =>
        row.map((dark, c) =>
          dark ? (
            <Rect
              key={`${r}-${c}`}
              x={c + quiet}
              y={r + quiet}
              width={1}
              height={1}
              fill={foreground}
            />
          ) : null
        )
      )}
    </Svg>
  );
}

export interface QrCodeCardProps {
  payload: string;
  title: string;
  subtitle?: string;
  codeLabel: string;
  size?: number;
  compact?: boolean;
  onCopyLink?: () => void;
  onPrintTag?: () => void;
  style?: StyleProp<ViewStyle>;
  className?: string;
}

export function QrCodeCard({
  payload,
  title,
  subtitle,
  codeLabel,
  size,
  compact = false,
  onCopyLink,
  onPrintTag,
  style,
  className,
}: QrCodeCardProps): React.JSX.Element {
  const { colors, shadows } = useTheme();
  const [copied, setCopied] = useState(false);

  const qrSize = size ?? (compact ? 76 : 112);

  const handleCopy = () => {
    onCopyLink?.();
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <View
      className={cn(className)}
      style={[
        styles.card,
        shadows.xs,
        {
          backgroundColor: colors.card,
          borderColor: colors.border,
          padding: compact ? 12 : 16,
          gap: compact ? 12 : 16,
        },
        style,
      ]}
    >
      {/* Always-white quiet zone frame for maximum scanner contrast */}
      <View
        style={[
          styles.qrFrame,
          {
            borderColor: colors.border,
            padding: compact ? 5 : 7,
          },
        ]}
      >
        <QrCodeSvg payload={payload} size={qrSize} />
      </View>

      <View style={styles.infoColumn}>
        <View style={styles.tagHeaderRow}>
          <QrCode size={13} color={colors.mutedForeground} />
          <Text
            numberOfLines={1}
            style={[
              TYPOGRAPHY.micro,
              {
                color: colors.mutedForeground,
                letterSpacing: 0.6,
                fontWeight: '600',
              },
            ]}
          >
            ASSET VERIFICATION TAG
          </Text>
        </View>

        <Text
          numberOfLines={1}
          style={[
            compact ? TYPOGRAPHY.h4 : TYPOGRAPHY.h3,
            { color: colors.foreground, marginTop: 3 },
          ]}
        >
          {title}
        </Text>

        {subtitle ? (
          <Text
            numberOfLines={2}
            style={[
              TYPOGRAPHY.caption,
              { color: colors.mutedForeground, marginTop: 2 },
            ]}
          >
            {subtitle}
          </Text>
        ) : null}

        <View
          style={[
            styles.codePill,
            {
              backgroundColor: colors.secondary,
              borderColor: colors.border,
            },
          ]}
        >
          <Text
            selectable
            numberOfLines={1}
            style={[
              TYPOGRAPHY.mono,
              { color: colors.foreground, fontSize: 11.5 },
            ]}
          >
            {codeLabel}
          </Text>
        </View>

        {!compact ? (
          <Text
            numberOfLines={1}
            style={[
              TYPOGRAPHY.micro,
              { color: colors.subtleForeground, marginTop: 4 },
            ]}
          >
            {payload}
          </Text>
        ) : null}

        {onCopyLink || onPrintTag ? (
          <View style={styles.actionsRow}>
            {onCopyLink ? (
              <Button
                variant="outline"
                size="sm"
                leftIcon={
                  copied ? (
                    <Check size={13} color={colors.status.success.solid} />
                  ) : (
                    <Copy size={13} color={colors.foreground} />
                  )
                }
                onPress={handleCopy}
              >
                {copied ? 'Copied' : 'Copy Link'}
              </Button>
            ) : null}

            {onPrintTag ? (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Printer size={13} color={colors.secondaryForeground} />}
                onPress={onPrintTag}
              >
                Print Tag
              </Button>
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    flexWrap: 'wrap',
  },
  qrFrame: {
    backgroundColor: '#FFFFFF',
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  infoColumn: {
    flex: 1,
    minWidth: 170,
  },
  tagHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  codePill: {
    alignSelf: 'flex-start',
    marginTop: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 10,
  },
});
