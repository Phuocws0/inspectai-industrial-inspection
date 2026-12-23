import { Platform, type TextStyle, type ViewStyle } from 'react-native';

export type ThemeMode = 'light' | 'dark';

export type SemanticTone = 'default' | 'success' | 'warning' | 'destructive' | 'info';

export interface StatusColorSet {
  background: string;
  foreground: string;
  border: string;
  solid: string;
  dot: string;
}

export interface ThemeColors {
  // Surfaces & Canvas
  background: string;
  canvasSubtle: string;
  card: string;
  cardElevated: string;
  popover: string;
  secondary: string;
  muted: string;
  accent: string;
  hover: string;
  overlay: string;

  // Borders & Rings
  border: string;
  borderStrong: string;
  input: string;
  ring: string;
  ringSubtle: string;

  // Typography
  foreground: string;
  secondaryForeground: string;
  mutedForeground: string;
  subtleForeground: string;

  // Primary Action
  primary: string;
  primaryForeground: string;
  primaryPressed: string;

  // Destructive Action
  destructive: string;
  destructiveForeground: string;
  destructivePressed: string;

  // Semantic Status Tokens
  status: Record<Exclude<SemanticTone, 'default'>, StatusColorSet>;

  // Chart Palette (refined industrial SaaS neutral + semantic accents)
  chart: {
    pass: string;
    fail: string;
    review: string;
    grid: string;
    axis: string;
    track: string;
    tooltipBg: string;
    tooltipBorder: string;
    tooltipText: string;
  };
}

export const LIGHT_COLORS: ThemeColors = {
  background: '#F3F6FA',
  canvasSubtle: '#F8FAFC',
  card: '#FFFFFF',
  cardElevated: '#FFFFFF',
  popover: '#FFFFFF',
  secondary: '#EEF2F7',
  muted: '#EEF2F7',
  accent: '#EBF1FA',
  hover: '#E4EAF2',
  overlay: 'rgba(15, 23, 42, 0.48)',

  border: '#DCE3EE',
  borderStrong: '#C3CEDE',
  input: '#CBD5E1',
  ring: '#1E40AF',
  ringSubtle: 'rgba(30, 64, 175, 0.14)',

  foreground: '#0F172A',
  secondaryForeground: '#1E293B',
  mutedForeground: '#526075',
  subtleForeground: '#7E8DA4',

  primary: '#1E40AF',
  primaryForeground: '#FFFFFF',
  primaryPressed: '#1E3A8A',

  destructive: '#DC2626',
  destructiveForeground: '#FFFFFF',
  destructivePressed: '#B91C1C',

  status: {
    success: {
      background: '#ECFDF5',
      foreground: '#047857',
      border: '#A7F3D0',
      solid: '#059669',
      dot: '#10B981',
    },
    warning: {
      background: '#FFFBEB',
      foreground: '#B45309',
      border: '#FDE68A',
      solid: '#D97706',
      dot: '#F59E0B',
    },
    destructive: {
      background: '#FFF1F2',
      foreground: '#BE123C',
      border: '#FECDD3',
      solid: '#E11D48',
      dot: '#F43F5E',
    },
    info: {
      background: '#EFF6FF',
      foreground: '#1D4ED8',
      border: '#BFDBFE',
      solid: '#2563EB',
      dot: '#3B82F6',
    },
  },

  chart: {
    pass: '#10B981',
    fail: '#F43F5E',
    review: '#F59E0B',
    grid: '#E4E4E7',
    axis: '#71717A',
    track: '#F4F4F5',
    tooltipBg: '#18181B',
    tooltipBorder: '#27272A',
    tooltipText: '#FAFAFA',
  },
};

export const DARK_COLORS: ThemeColors = {
  background: '#0B0F17',
  canvasSubtle: '#0F1520',
  card: '#131B28',
  cardElevated: '#182232',
  popover: '#182232',
  secondary: '#1E293B',
  muted: '#172030',
  accent: '#1E2D45',
  hover: '#243146',
  overlay: 'rgba(3, 7, 18, 0.74)',

  border: '#233044',
  borderStrong: '#33445E',
  input: '#29374D',
  ring: '#3B82F6',
  ringSubtle: 'rgba(59, 130, 246, 0.22)',

  foreground: '#F1F5F9',
  secondaryForeground: '#E2E8F0',
  mutedForeground: '#94A3B8',
  subtleForeground: '#64748B',

  primary: '#2563EB',
  primaryForeground: '#FFFFFF',
  primaryPressed: '#1D4ED8',

  destructive: '#E11D48',
  destructiveForeground: '#FFFFFF',
  destructivePressed: '#BE123C',

  status: {
    success: {
      background: 'rgba(16, 185, 129, 0.14)',
      foreground: '#6EE7B7',
      border: 'rgba(16, 185, 129, 0.32)',
      solid: '#10B981',
      dot: '#34D399',
    },
    warning: {
      background: 'rgba(245, 158, 11, 0.14)',
      foreground: '#FCD34D',
      border: 'rgba(245, 158, 11, 0.32)',
      solid: '#F59E0B',
      dot: '#FBBF24',
    },
    destructive: {
      background: 'rgba(244, 63, 94, 0.14)',
      foreground: '#FDA4AF',
      border: 'rgba(244, 63, 94, 0.32)',
      solid: '#F43F5E',
      dot: '#FB7185',
    },
    info: {
      background: 'rgba(59, 130, 246, 0.14)',
      foreground: '#93C5FD',
      border: 'rgba(59, 130, 246, 0.32)',
      solid: '#3B82F6',
      dot: '#60A5FA',
    },
  },

  chart: {
    pass: '#34D399',
    fail: '#FB7185',
    review: '#FBBF24',
    grid: '#27272A',
    axis: '#A1A1AA',
    track: '#27272A',
    tooltipBg: '#FAFAFA',
    tooltipBorder: '#E4E4E7',
    tooltipText: '#09090B',
  },
};

export const SPACING = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  base: 16,
  lg: 20,
  xl: 24,
  xxl: 32,
  xxxl: 40,
} as const;

export const RADIUS = {
  xs: 4,
  sm: 5,
  md: 6,
  lg: 8,
  xl: 10,
  xxl: 12,
  full: 9999,
} as const;

const FONT_SANS = Platform.select({
  ios: 'System',
  android: 'Roboto',
  default: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
});

const FONT_MONO = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
});

export const TYPOGRAPHY: Record<
  'display' | 'h1' | 'h2' | 'h3' | 'h4' | 'body' | 'bodySm' | 'label' | 'caption' | 'micro' | 'mono',
  TextStyle
> = {
  display: {
    fontFamily: FONT_SANS,
    fontSize: 30,
    lineHeight: 36,
    fontWeight: '700',
    letterSpacing: -0.6,
  },
  h1: {
    fontFamily: FONT_SANS,
    fontSize: 24,
    lineHeight: 32,
    fontWeight: '700',
    letterSpacing: -0.5,
  },
  h2: {
    fontFamily: FONT_SANS,
    fontSize: 19,
    lineHeight: 26,
    fontWeight: '600',
    letterSpacing: -0.35,
  },
  h3: {
    fontFamily: FONT_SANS,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  h4: {
    fontFamily: FONT_SANS,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
    letterSpacing: -0.1,
  },
  body: {
    fontFamily: FONT_SANS,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '400',
  },
  bodySm: {
    fontFamily: FONT_SANS,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '400',
  },
  label: {
    fontFamily: FONT_SANS,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
  },
  caption: {
    fontFamily: FONT_SANS,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '400',
  },
  micro: {
    fontFamily: FONT_SANS,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '500',
    letterSpacing: 0.2,
  },
  mono: {
    fontFamily: FONT_MONO,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
  },
};

export interface ShadowTokens {
  none: ViewStyle;
  xs: ViewStyle;
  sm: ViewStyle;
  md: ViewStyle;
  lg: ViewStyle;
}

export function getShadows(mode: ThemeMode): ShadowTokens {
  const isDark = mode === 'dark';
  const shadowColor = isDark ? '#000000' : '#09090B';

  return {
    none: {
      shadowColor: 'transparent',
      shadowOffset: { width: 0, height: 0 },
      shadowOpacity: 0,
      shadowRadius: 0,
      elevation: 0,
    },
    xs: {
      shadowColor,
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: isDark ? 0.25 : 0.04,
      shadowRadius: 2,
      elevation: 1,
    },
    sm: {
      shadowColor,
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: isDark ? 0.35 : 0.06,
      shadowRadius: 3,
      elevation: 2,
    },
    md: {
      shadowColor,
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: isDark ? 0.45 : 0.08,
      shadowRadius: 10,
      elevation: 4,
    },
    lg: {
      shadowColor,
      shadowOffset: { width: 0, height: 10 },
      shadowOpacity: isDark ? 0.55 : 0.12,
      shadowRadius: 24,
      elevation: 8,
    },
  };
}

/**
 * Resolves a semantic status color bundle from the active palette.
 */
export function getStatusColors(
  colors: ThemeColors,
  tone: SemanticTone
): StatusColorSet {
  if (tone === 'default') {
    return {
      background: colors.secondary,
      foreground: colors.secondaryForeground,
      border: colors.border,
      solid: colors.primary,
      dot: colors.mutedForeground,
    };
  }
  return colors.status[tone];
}

/**
 * Maps common industrial domain statuses (inspection result, asset health,
 * defect severity, NCR status) to canonical semantic UI tones.
 */
export function mapDomainStatusToTone(status: string): SemanticTone {
  switch (status.toLowerCase()) {
    case 'pass':
    case 'passed':
    case 'healthy':
    case 'operational':
    case 'verified':
    case 'resolved':
    case 'confirmed':
    case 'approve_lot':
    case 'synced':
      return 'success';
    case 'review':
    case 'warning':
    case 'attention':
    case 'major':
    case 'in_progress':
    case 'rework_required':
    case 'pending':
    case 'maintenance':
      return 'warning';
    case 'fail':
    case 'failed':
    case 'critical':
    case 'quarantine_ncr':
    case 'open':
    case 'rejected':
      return 'destructive';
    case 'minor':
    case 'info':
      return 'info';
    default:
      return 'default';
  }
}

export const DESIGN_TOKENS = {
  spacing: SPACING,
  radius: RADIUS,
  typography: TYPOGRAPHY,
  maxContentWidth: 1340,
} as const;
