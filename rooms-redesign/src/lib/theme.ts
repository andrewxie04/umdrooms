// src/lib/theme.ts
//
// Design-token bridge for non-CSS consumers (three.js scene, HTML markers,
// canvas, charts). Values match macOS 27.2 AppKit NSAppearance colors and are
// mirrored as CSS variables in src/index.css; keep the two in sync.

import type { Status } from '../types/campus';

/** Primary macOS 27.2 System Blue accent (#0088FF). */
export const UMD_RED = '#0088FF';

export const STATUS_COLORS: Record<'light' | 'dark', Record<Status, string>> = {
  light: {
    available: '#34C759', // Apple systemGreen
    'opening-soon': '#FF8D28', // Apple systemOrange (macOS 27.2)
    unavailable: '#FF383C', // Apple systemRed (macOS 27.2)
    unknown: '#8E8E93', // Apple systemGray
  },
  dark: {
    available: '#30D158',
    'opening-soon': '#FF9230',
    unavailable: '#FF4245',
    unknown: '#98989D',
  },
};

/** Status color palette for the active theme. */
export function getStatusColors(darkMode: boolean): Record<Status, string> {
  return darkMode ? STATUS_COLORS.dark : STATUS_COLORS.light;
}

/** Apple neutral surfaces, mirrored from index.css (for theme-color meta etc.). */
export const THEME_COLORS = {
  light: { background: '#F5F5F7', foreground: '#212121' },
  dark: { background: '#141416', foreground: '#EDEDED' },
} as const;
