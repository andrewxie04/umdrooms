// src/lib/theme.ts
//
// Design-token bridge for non-CSS consumers (three.js scene, HTML markers,
// canvas, charts). The same values are mirrored as CSS variables in
// src/index.css (--status-available etc.); keep the two in sync.

import type { Status } from '../types/campus';

/** Primary Apple System Blue accent across both themes. */
export const UMD_RED = '#007AFF';

export const STATUS_COLORS: Record<'light' | 'dark', Record<Status, string>> = {
  light: {
    available: '#34C759', // Apple green
    'opening-soon': '#FF9500', // Apple orange
    unavailable: '#FF3B30', // Apple red
    unknown: '#8E8E93', // Apple systemGray
  },
  dark: {
    available: '#30D158',
    'opening-soon': '#FF9F0A',
    unavailable: '#FF453A',
    unknown: '#8E8E93',
  },
};

/** Status color palette for the active theme. */
export function getStatusColors(darkMode: boolean): Record<Status, string> {
  return darkMode ? STATUS_COLORS.dark : STATUS_COLORS.light;
}

/** Apple neutral surfaces, mirrored from index.css (for theme-color meta etc.). */
export const THEME_COLORS = {
  light: { background: '#F5F5F7', foreground: '#1D1D1F' },
  dark: { background: '#141416', foreground: '#F5F5F7' },
} as const;
