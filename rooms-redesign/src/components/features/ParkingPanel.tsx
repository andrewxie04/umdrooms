// src/components/features/ParkingPanel.tsx
//
// Parking lot detail panel, shown when the store selection is
// { kind: 'parking' }. Ports the legacy Sidebar.js parking card behavior:
//   - time-aware status badge (Free / Visitor-paid / Permit-required) driven
//     by the store's derived ParkingLot (status + statusText)
//   - LOCATION / RULES info card (same visual language as the room detail
//     grid: rounded muted card with mini uppercase labels)
//   - "as of" note in schedule mode so the time-awareness stays honest
//   - walking directions + back, campus-wide fine print as a footnote

import { memo } from 'react';
import { ExternalLink, Info, Navigation } from 'lucide-react';
import { campusFormat } from '@/lib/schedule';
import { useCampusStore } from '@/lib/store';
import { playSelectionHaptic } from '@/lib/haptics.js';
import type { Status } from '@/types/campus';
import {
  GhostButton,
  LoadingNote,
  PanelFrame,
  PrimaryButton,
  StatusBadge,
  openWalkingDirections,
} from './ui-bits';

const RAW_STATUS_META: Record<string, { status: Status; label: string }> = {
  Free: { status: 'available', label: 'Free Now' },
  Visitor: { status: 'opening-soon', label: 'Visitor / Paid' },
  Restricted: { status: 'unavailable', label: 'Permit Required' },
};

function isParkingRecord(value: unknown): value is { status?: string; description?: string } {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export const ParkingPanel = memo(function ParkingPanel() {
  const isParking = useCampusStore((s) => s.selected?.kind === 'parking');
  const lot = useCampusStore((s) =>
    s.selected?.kind === 'parking'
      ? s.parking.find((l) => String(l.id) === String(s.selected!.id))
      : undefined,
  );
  const viewMode = useCampusStore((s) => s.viewMode);
  const scheduleDate = useCampusStore((s) => (s.viewMode === 'schedule' ? s.scheduleDate : null));
  const clearSelection = useCampusStore((s) => s.clearSelection);

  if (!isParking) return null;

  const rawValue: unknown = lot?.raw;
  const raw = isParkingRecord(rawValue) ? rawValue : null;
  const meta = RAW_STATUS_META[String(raw?.status ?? '')] ?? {
    status: lot?.status ?? 'unknown',
    label: 'Unknown',
  };
  const description = raw?.description || '';

  return (
    <PanelFrame eyebrow="Parking" title={lot?.name ?? 'Parking'} onBack={clearSelection}>
      {!lot ? (
        <LoadingNote>Loading parking details…</LoadingNote>
      ) : (
        <>
          {/* Time-aware status */}
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={meta.status} label={meta.label} />
            {viewMode === 'schedule' && scheduleDate ? (
              <span className="mac-subhead tabular-nums text-muted-foreground">
                as of {campusFormat(scheduleDate, 'EEE, MMM d h:mm a')}
              </span>
            ) : null}
          </div>

          {/* Actions */}
          <div className="mt-3 flex flex-wrap gap-2">
            <PrimaryButton
              onClick={() => {
                playSelectionHaptic();
                openWalkingDirections(lot.lat, lot.lng);
              }}
            >
              <Navigation className="size-3.5" strokeWidth={1.85} aria-hidden />
              Walking directions
            </PrimaryButton>
            <GhostButton
              onClick={() => {
                playSelectionHaptic();
                window.open(
                  'https://transportation.umd.edu/parking',
                  '_blank',
                  'noopener,noreferrer'
                );
              }}
            >
              UMD Parking Rules
              <ExternalLink className="size-3.5" strokeWidth={1.75} aria-hidden />
            </GhostButton>
          </div>

          {/* Info card — grouped hairline macOS Inspector */}
          {description || lot.statusText ? (
            <div className="apple-glass-card mt-4 divide-y divide-black/[0.06] rounded-[12px] dark:divide-white/[0.08]">
              {description ? (
                <div className="px-3.5 py-2.5">
                  <div className="mac-section-header text-muted-foreground">
                    Location
                  </div>
                  <div className="mac-body mt-1 break-words leading-relaxed text-foreground/90">
                    {description}
                  </div>
                </div>
              ) : null}
              {lot.statusText ? (
                <div className="px-3.5 py-2.5">
                  <div className="mac-section-header text-muted-foreground">
                    Rules
                  </div>
                  <div className="mac-body mt-1 break-words leading-relaxed tabular-nums text-foreground/90">
                    {lot.statusText}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Campus-wide fine print */}
          <div className="apple-recessed mac-subhead mt-3 flex gap-2.5 rounded-[12px] px-3.5 py-2.5 leading-relaxed tabular-nums text-muted-foreground">
            <Info className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/80" strokeWidth={1.75} aria-hidden />
            <p>
              Unrestricted lots are generally free weekdays 4 PM–7 AM and all day on weekends
              (Friday 4 PM–Monday 7 AM). Visitor garages are paid 24/7. Always confirm with
              posted signage — event days can change restrictions.
            </p>
          </div>
        </>
      )}
    </PanelFrame>
  );
});

export default ParkingPanel;
