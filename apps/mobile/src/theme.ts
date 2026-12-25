/**
 * Max-Scope mobile light science-lab design tokens.
 */
export const theme = {
  colors: {
    background: '#F8FAFC',
    surface: '#FFFFFF',
    surfaceMuted: '#F1F5F9',
    slate: '#0F172A',
    text: '#0F172A',
    textSecondary: '#475569',
    textMuted: '#64748B',
    border: '#E2E8F0',
    teal: '#0D9488',
    tealLight: '#CCFBF1',
    tealDark: '#0F766E',
    indigo: '#4F46E5',
    indigoLight: '#EEF2FF',
    amber: '#F59E0B',
    amberLight: '#FEF3C7',
    danger: '#DC2626',
    dangerLight: '#FEE2E2',
    success: '#16A34A',
    successLight: '#DCFCE7',
    overlay: 'rgba(15, 23, 42, 0.72)'
  },
  spacing: {
    xs: 4,
    sm: 8,
    md: 16,
    lg: 24,
    xl: 32
  },
  radii: {
    sm: 8,
    md: 12,
    lg: 16,
    xl: 24,
    pill: 999
  },
  typography: {
    title: {
      fontSize: 24,
      fontWeight: '700' as const,
      lineHeight: 30
    },
    heading: {
      fontSize: 18,
      fontWeight: '700' as const,
      lineHeight: 24
    },
    body: {
      fontSize: 15,
      fontWeight: '400' as const,
      lineHeight: 22
    },
    caption: {
      fontSize: 13,
      fontWeight: '500' as const,
      lineHeight: 18
    }
  }
} as const;

export type Theme = typeof theme;
