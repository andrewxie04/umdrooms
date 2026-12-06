// src/components/features/LegendSheet.tsx
//
// Map legend sheet, shown while the store's `legendOpen` flag is set.
// Explains the status colors, each marker overlay, and credits the data
// sources. Closes via setLegendOpen(false). Designed to sit inside the
// desktop panel / mobile bottom sheet (owns its own scrolling).

import { memo, useCallback } from 'react';
import { BookOpen, Car, GraduationCap, UtensilsCrossed } from 'lucide-react';
import { useCampusStore } from '@/lib/store';
import type { OverlayKind, Status } from '@/types/campus';
import { CloseButton, SectionHeader, StatusDot } from './ui-bits';
import { useEscapeDismiss } from './ui-bits.helpers';
import { cn } from '@/lib/utils';

const STATUS_ROWS: { status: Status; label: string; description: string }[] = [
  {
    status: 'available',
    label: 'Available',
    description: 'Free during the selected time window.',
  },
  {
    status: 'opening-soon',
    label: 'Opening Soon',
    description: 'Opening shortly; for parking, check visitor or payment restrictions.',
  },
  {
    status: 'unavailable',
    label: 'Unavailable',
    description: 'Closed, booked, or restricted during the selected time window.',
  },
  {
    status: 'unknown',
    label: 'Unknown',
    description: 'No data for the selected time yet.',
  },
];

const OVERLAY_ROWS: {
  kind: OverlayKind;
  label: string;
  description: string;
  icon: typeof GraduationCap;
  tint: string;
}[] = [
  {
    kind: 'classrooms',
    label: 'Classrooms',
    description: 'General-purpose classroom buildings with live room availability.',
    icon: GraduationCap,
    tint: 'text-[#0088FF] dark:text-[#0091FF]',
  },
  {
    kind: 'library',
    label: 'Study Rooms',
    description: 'Browse study-room times here, then reserve through UMD LibCal.',
    icon: BookOpen,
    tint: 'text-[#CB30E0] dark:text-[#DB34F2]',
  },
  {
    kind: 'dining',
    label: 'Dining',
    description: 'Dining halls, markets, and campus shops with hours and menus.',
    icon: UtensilsCrossed,
    tint: 'text-[#FF8D28] dark:text-[#FF9230]',
  },
  {
    kind: 'parking',
    label: 'Parking',
    description: 'Lots and garages with time-aware free / restricted status.',
    icon: Car,
    tint: 'text-[#6155F5] dark:text-[#6D7CFF]',
  },
];

const SHORTCUTS: { label: string; keys: string[] }[] = [
  { label: 'Search', keys: ['⌘K', '/'] },
  { label: 'Toggle sidebar', keys: ['⌘\\'] },
  { label: 'Back / Close', keys: ['Esc'] },
];

const CREDITS: { source: string; detail: string }[] = [
  { source: 'OpenStreetMap', detail: 'Campus map geometry and place data' },
  { source: 'UMD 25Live', detail: 'Classroom schedules and availability' },
  { source: 'LibCal (UMD Libraries)', detail: 'Study-room inventory and booking' },
  { source: 'UMD Dining Services', detail: 'Dining halls, menus, and shop hours' },
  { source: 'UMD Transportation (DOTS)', detail: 'Parking rules and restrictions' },
];

export const LegendSheet = memo(function LegendSheet() {
  const legendOpen = useCampusStore((s) => s.legendOpen);
  const activeOverlays = useCampusStore((s) => s.activeOverlays);
  const setLegendOpen = useCampusStore((s) => s.setLegendOpen);

  const handleEscape = useCallback(() => setLegendOpen(false), [setLegendOpen]);
  useEscapeDismiss(legendOpen, handleEscape);

  if (!legendOpen) return null;

  return (
    <div className="flex h-full w-full max-w-full flex-col overflow-hidden">
      <div className="apple-hairline flex shrink-0 items-center gap-2.5 border-b px-3.5 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="mac-subhead text-muted-foreground">Reference</div>
          <h2 className="mac-title3 text-foreground">Map Legend</h2>
        </div>
        <CloseButton onClose={() => setLegendOpen(false)} label="Close legend" />
      </div>

      <div className="rooms-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-3.5 pt-3.5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:px-4 sm:py-4">
        <SectionHeader className="mb-1.5 mt-0 px-0.5">Status Colors</SectionHeader>
        <div className="apple-glass-card divide-y divide-black/[0.06] rounded-[12px] dark:divide-white/[0.08]">
          {STATUS_ROWS.map((row) => (
            <div key={row.status} className="flex items-start gap-2.5 px-3 py-2.5">
              <StatusDot status={row.status} className="mt-1" />
              <div className="min-w-0 flex-1">
                <div className="mac-headline text-foreground">{row.label}</div>
                <div className="mac-subhead mt-0.5 leading-relaxed text-muted-foreground">
                  {row.description}
                </div>
              </div>
            </div>
          ))}
        </div>

        <SectionHeader className="mb-1.5 px-0.5">Map Layers</SectionHeader>
        <div className="apple-glass-card divide-y divide-black/[0.06] rounded-[12px] dark:divide-white/[0.08]">
          {OVERLAY_ROWS.map((row) => {
            const active = activeOverlays.includes(row.kind);
            const Icon = row.icon;
            return (
              <div
                key={row.kind}
                className={cn(
                  'flex items-start gap-2.5 px-3 py-2.5 transition-opacity',
                  !active && 'opacity-55'
                )}
              >
                <span
                  aria-hidden
                  className="apple-recessed flex size-8 shrink-0 items-center justify-center rounded-[8px]"
                >
                  <Icon className={cn('size-4', row.tint)} strokeWidth={1.75} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="mac-headline text-foreground">{row.label}</span>
                    <span
                      className={cn(
                        'mac-caption rounded-full px-2 py-0.5 font-semibold',
                        active
                          ? 'bg-status-available/[0.12] text-status-available ring-1 ring-inset ring-status-available/25 dark:bg-status-available/[0.18]'
                          : 'apple-recessed text-muted-foreground'
                      )}
                    >
                      {active ? 'On' : 'Off'}
                    </span>
                  </div>
                  <div className="mac-subhead mt-0.5 leading-relaxed text-muted-foreground">
                    {row.description}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <SectionHeader className="mb-1.5 px-0.5">Keyboard Shortcuts</SectionHeader>
        <div className="apple-glass-card divide-y divide-black/[0.06] rounded-[12px] dark:divide-white/[0.08]">
          {SHORTCUTS.map((shortcut) => (
            <div
              key={shortcut.label}
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
            >
              <span className="mac-callout min-w-0 text-foreground">{shortcut.label}</span>
              <span className="flex shrink-0 items-center gap-1">
                {shortcut.keys.map((key, idx) => (
                  <span key={key} className="inline-flex items-center gap-1">
                    {idx > 0 ? (
                      <span className="mac-caption text-muted-foreground/60">/</span>
                    ) : null}
                    <kbd className="apple-recessed inline-flex min-w-[22px] items-center justify-center rounded-[6px] px-1.5 py-0.5 font-sans text-[11px] font-medium tabular-nums text-foreground/85">
                      {key}
                    </kbd>
                  </span>
                ))}
              </span>
            </div>
          ))}
        </div>

        <SectionHeader className="mb-1.5 px-0.5">Data Sources</SectionHeader>
        <div className="apple-glass-card space-y-1.5 rounded-[12px] px-3.5 py-2.5">
          {CREDITS.map((credit) => (
            <div key={credit.source} className="mac-subhead leading-relaxed">
              {credit.source === 'OpenStreetMap' ? (
                <a
                  href="https://www.openstreetmap.org/copyright"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-foreground underline underline-offset-2 hover:text-primary"
                >
                  © OpenStreetMap contributors
                </a>
              ) : (
                <span className="font-medium text-foreground">{credit.source}</span>
              )}
              <span className="text-muted-foreground"> — {credit.detail}</span>
            </div>
          ))}
        </div>

        <p className="apple-recessed mac-subhead mt-4 rounded-[12px] px-3.5 py-2.5 leading-relaxed text-muted-foreground">
          Campus Rooms is an independent student-built project and is not an official University of
          Maryland service. Double-check time-sensitive details with the official source.
        </p>
      </div>
    </div>
  );
});

export default LegendSheet;
