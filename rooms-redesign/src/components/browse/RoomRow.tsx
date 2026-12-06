import { scheduleEnd, campusFormat } from '@/lib/schedule';
// browse/RoomRow.tsx — one expandable room row inside BuildingDetail. Shows
// status (with a 'Free until' badge and time remaining in Now mode),
// capacity, a favorite star, a 'Book' badge for LibCal-sourced rooms (emits
// the room selection for the features agent's booking flow), and expands to
// reveal the RoomTimeline plus the macOS Inspector-style detail card: share
// action, grouped inset hairline metadata block, feature chips, and the day's
// event list with per-event expand/collapse.

import { memo, useCallback, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { BookOpen, ChevronDown, Clock3, ExternalLink, Share2, Star } from 'lucide-react';
import { APPLE_SPRING_GENTLE, APPLE_SPRING_QUICK } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useCampusStore } from '@/lib/store';
import {
  playErrorHaptic,
  playSelectionHaptic,
  playSuccessHaptic,
} from '@/lib/haptics.js';
import type { RoomEntry } from '@/types/campus';
import { getDateKey } from '@/lib/availabilityData.js';
import {
  STATUS_DOT_CLASS,
  STATUS_LABEL,
  copyTextToClipboard,
  formatDecimalHourLabel,
  getCampusDecimalHour,
  getRoomFeatureTags,
  getRoomFloor,
  getRoomNoteLines,
  getSupplementalHoursLines,
  matchesDateKey,
  parseEventNames,
} from './utils';
import { RoomTimeline } from './RoomTimeline';

interface RoomRowProps {
  room: RoomEntry;
  buildingCode: string;
  buildingName: string;
  expanded: boolean;
  selected: boolean;
  isFavorite: boolean;
  onToggleExpand: (roomId: string) => void;
  onToggleFavorite: (roomId: string) => void;
  onBook: (roomId: string) => void;
}

function areRoomRowPropsEqual(prev: RoomRowProps, next: RoomRowProps): boolean {
  if (
    prev.buildingCode !== next.buildingCode ||
    prev.buildingName !== next.buildingName ||
    prev.expanded !== next.expanded ||
    prev.selected !== next.selected ||
    prev.isFavorite !== next.isFavorite ||
    prev.onToggleExpand !== next.onToggleExpand ||
    prev.onToggleFavorite !== next.onToggleFavorite ||
    prev.onBook !== next.onBook
  ) {
    return false;
  }
  const a = prev.room;
  const b = next.room;
  if (a === b) return true;
  const aMins = Math.max(0, Math.floor((a.availableHours ?? 0) * 60 + 1e-6));
  const bMins = Math.max(0, Math.floor((b.availableHours ?? 0) * 60 + 1e-6));
  return (
    a.id === b.id &&
    a.name === b.name &&
    a.status === b.status &&
    a.displayStatus === b.displayStatus &&
    a.availableUntil === b.availableUntil &&
    aMins === bMins &&
    a.events === b.events &&
    a.raw === b.raw
  );
}

export const RoomRow = memo(function RoomRow({
  room,
  buildingCode,
  buildingName,
  expanded,
  selected,
  isFavorite,
  onToggleExpand,
  onToggleFavorite,
  onBook,
}: RoomRowProps) {
  const viewMode = useCampusStore((s) => s.viewMode);
  const [overflowVisible, setOverflowVisible] = useState(true);

  const isLibCal = room.raw?.source === 'libcal';
  const bookingAction = room.status === 'available' ? 'Book' : 'See times';
  const capacity = Number(room.raw?.capacity);
  // The availability engine's display status is richer than the 4-value
  // contract Status: surface 'Closed' (after hours/weekend/holiday) and
  // 'Bookable Later' (LibCal room free later today) verbatim, matching the
  // legacy label semantics. The contract status still drives map markers.
  const engineStatus =
    room.displayStatus === 'Closed' || room.displayStatus === 'Bookable Later'
      ? room.displayStatus
      : null;
  const openAllDay = room.raw?.source === 'supplemental' &&
    room.raw?.supplemental?.hours?.type === 'always' && room.availableUntil === '12:00 AM';
  const showFreeUntil = !openAllDay && viewMode === 'now' && room.status === 'available' && Boolean(room.availableUntil);
  const remainingMinutes = Math.max(0, Math.floor((room.availableHours ?? 0) * 60 + 1e-6));
  const remainingLabel = remainingMinutes >= 60
    ? `${Math.floor(remainingMinutes / 60)}h${remainingMinutes % 60 ? ` ${remainingMinutes % 60}m` : ''} left`
    : remainingMinutes > 0 ? `${remainingMinutes}m left` : 'Less than 1m left';
  const metaParts = [
    showFreeUntil
      ? `Free until ${room.availableUntil}`
      : (viewMode === 'now' && room.status === 'available' && openAllDay
        ? 'Open 24 hours' : engineStatus ?? STATUS_LABEL[room.status]),
  ];
  if (Number.isFinite(capacity) && capacity > 0) {
    metaParts.push(`${capacity} seat${capacity === 1 ? '' : 's'}`);
  }
  // Closed = neutral gray, bookable-later = Apple System Blue.
  const statusDotClass =
    engineStatus === 'Closed'
      ? STATUS_DOT_CLASS.unknown
      : engineStatus === 'Bookable Later'
        ? 'bg-primary'
        : STATUS_DOT_CLASS[room.status];

  // Ported from legacy handleShareRoom: navigator.share with clipboard
  // fallback; URL carries ?building=&room= (+ start= in schedule mode).
  const handleShare = async () => {
    playSelectionHaptic();
    const base = `${window.location.origin}${window.location.pathname}`;
    const params = new URLSearchParams();
    params.set('building', buildingCode);
    params.set('room', room.name);
    const { scheduleDate, scheduleDurationMin } = useCampusStore.getState();
    if (viewMode === 'schedule') {
      params.set('start', scheduleDate.toISOString());
      params.set('end', scheduleEnd(scheduleDate, scheduleDurationMin).toISOString());
    }
    const url = `${base}?${params.toString()}`;

    const lines = [`📍 ${buildingName} — ${room.name}`];
    if (viewMode === 'schedule') {
      lines.push(
        `📅 ${scheduleDate.toLocaleDateString('en-US', {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
        })}`
      );
      lines.push(
        `🕐 ${campusFormat(scheduleDate, 'h:mm a')}–${campusFormat(scheduleEnd(scheduleDate, scheduleDurationMin), 'h:mm a')} ET`
      );
    }
    lines.push('');
    lines.push(url);
    const text = lines.join('\n');

    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({ title: `${buildingName} — ${room.name}`, text });
        playSuccessHaptic();
      } catch {
        playErrorHaptic();
      }
    } else {
      try {
        await copyTextToClipboard(text);
        playSuccessHaptic();
      } catch {
        playErrorHaptic();
      }
    }
  };

  return (
    <div
      className={cn(
        'apple-glass-card group rounded-[12px] transition-[border-color,background-color,box-shadow,opacity]',
        !expanded && 'rooms-room-row',
        selected
          ? '!border-primary/40 bg-primary/[0.06]'
          : 'hover:bg-white/85 dark:hover:bg-white/[0.09]',
        expanded && !selected && 'bg-white/85 dark:bg-white/[0.09]',
        !expanded && !selected && room.status !== 'available' && room.status !== 'opening-soon' && 'opacity-75 hover:opacity-100',
      )}
    >
      <div
        className={cn(
          'relative flex w-full select-none flex-wrap items-center gap-2.5 rounded-[12px] px-3.5 py-3 text-left sm:gap-2.5 sm:px-3 sm:py-2',
          isLibCal && 'max-[359px]:grid max-[359px]:grid-cols-[10px_minmax(0,1fr)_44px_20px] max-[359px]:gap-x-2 max-[359px]:gap-y-1.5',
        )}
      >
        <button
          type="button"
          onClick={() => onToggleExpand(room.id)}
          aria-expanded={expanded}
          aria-label={`${expanded ? 'Hide' : 'Show'} details for ${room.name}. ${metaParts.join(' · ')}`}
          className="absolute inset-0 cursor-pointer rounded-[12px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        />
        <span
          className={cn('pointer-events-none size-2 shrink-0 rounded-full', statusDotClass)}
          aria-hidden
        />
        <span className={cn('pointer-events-none min-w-0 flex-1', isLibCal && 'max-[359px]:col-[2/5] max-[359px]:row-1')}>
          <span className="line-clamp-2 text-[14.5px] font-semibold leading-[19px] tracking-[-0.01em] text-foreground sm:text-[13px] sm:leading-[16px] sm:tracking-[-0.006em]">
            {room.name}
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] leading-[16px] tabular-nums text-muted-foreground sm:text-[11px] sm:leading-[14px]">
            {(showFreeUntil ? metaParts.slice(1) : metaParts).map((part) => (
              <span key={part} className="whitespace-nowrap">{part}</span>
            ))}
          </span>
        </span>

        <div
          className={cn(
            'flex shrink-0 items-center gap-1',
            isLibCal && 'max-[359px]:contents',
          )}
        >
          {isLibCal && (
            <motion.button
              type="button"
              whileTap={{ scale: 0.94 }}
              transition={APPLE_SPRING_QUICK}
              onClick={() => onBook(room.id)}
              aria-label={`${bookingAction} ${room.name}`}
              className="relative z-10 inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-primary/35 bg-primary/[0.12] px-3 text-[12px] font-semibold text-primary transition-colors hover:bg-primary/[0.18] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:h-7 sm:px-2.5 sm:text-[11px] dark:bg-primary/[0.22] max-[359px]:col-start-2 max-[359px]:row-start-2 max-[359px]:justify-self-start"
            >
              <BookOpen className="size-3" strokeWidth={1.75} />
              {bookingAction}
            </motion.button>
          )}

          <motion.button
            type="button"
            whileTap={{ scale: 0.85 }}
            transition={APPLE_SPRING_QUICK}
            aria-label={isFavorite ? `Remove ${room.name} from favorites` : `Add ${room.name} to favorites`}
            aria-pressed={isFavorite}
            onClick={() => onToggleFavorite(room.id)}
            className={cn(
              'relative z-10 inline-flex size-9 shrink-0 items-center justify-center rounded-full transition-[color,background-color,opacity] duration-150 hover:bg-foreground/[0.06] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:size-7',
              isLibCal && 'max-[359px]:col-start-3 max-[359px]:row-start-2',
              isFavorite
                ? 'text-status-opening-soon'
                : 'text-muted-foreground/60 hover:text-muted-foreground sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100',
              expanded && !isFavorite && 'sm:opacity-100',
            )}
          >
            <Star className={cn('size-3.5', isFavorite && 'fill-current')} strokeWidth={1.65} />
          </motion.button>

          <motion.span
            animate={{ rotate: expanded ? 180 : 0 }}
            transition={APPLE_SPRING_QUICK}
            className={cn(
              'pointer-events-none inline-flex size-5 shrink-0 items-center justify-center text-muted-foreground/75 transition-colors group-hover:text-foreground',
              isLibCal && 'max-[359px]:col-start-4 max-[359px]:row-start-2',
            )}
          >
            <ChevronDown className="size-3.5" strokeWidth={1.75} />
          </motion.span>
        </div>

        {showFreeUntil && (
          <span
            className="pointer-events-none flex basis-full flex-wrap items-center gap-x-2 gap-y-1 pl-4 max-[359px]:col-span-full max-[359px]:row-start-3"
            title={isLibCal ? 'Based on bookable times; reservation required.' : 'Based on the posted schedule and operating hours.'}
          >
            <span className="mac-caption inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-status-available/25 bg-status-available/[0.12] px-2 py-0.5 font-semibold tabular-nums text-status-available dark:border-status-available/30 dark:bg-status-available/[0.18]">
              <Clock3 className="size-3 shrink-0" strokeWidth={1.85} aria-hidden />
              Free until {room.availableUntil}
            </span>
            {room.availableHours != null && room.availableHours > 0 && (
              <span className="mac-caption tabular-nums text-muted-foreground">{remainingLabel}</span>
            )}
          </span>
        )}
      </div>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            key="room-expanded"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={APPLE_SPRING_GENTLE}
            onAnimationStart={() => setOverflowVisible(false)}
            onAnimationComplete={() => {
              if (expanded) setOverflowVisible(true);
            }}
            className={cn(
              'apple-hairline border-t',
              expanded && overflowVisible ? 'overflow-visible' : 'overflow-hidden',
            )}
          >
            <div className="px-3.5 pb-3.5 pt-3 sm:px-3 sm:pb-3">
              <RoomTimeline room={room} />
              <RoomDetailGrid room={room} isLibCal={isLibCal} capacity={capacity} />
              <RoomEventList room={room} isLibCal={isLibCal} />
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleShare}
                  className="apple-recessed inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-semibold text-foreground transition-colors hover:bg-foreground/[0.08] sm:h-7 sm:text-[12px]"
                >
                  <Share2 className="size-3" strokeWidth={1.75} />
                  {viewMode === 'schedule' ? 'Share Room & Time' : 'Share Room'}
                </button>
                {/* Supplemental source links (legacy Sidebar.js:3115-3130). */}
                {!isLibCal && typeof room.raw?.source_url === 'string' && room.raw.source_url && (
                  <a
                    href={room.raw.source_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    className="apple-recessed inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-semibold text-foreground transition-colors hover:bg-foreground/[0.08] sm:h-7 sm:text-[12px]"
                  >
                    <ExternalLink className="size-3" strokeWidth={1.75} />
                    {room.raw?.source_label || 'Official Source'}
                  </a>
                )}
                {!isLibCal &&
                  typeof room.raw?.source_secondary_url === 'string' &&
                  room.raw.source_secondary_url && (
                    <a
                      href={room.raw.source_secondary_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="apple-recessed inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-semibold text-foreground transition-colors hover:bg-foreground/[0.08] sm:h-7 sm:text-[12px]"
                    >
                      <ExternalLink className="size-3" strokeWidth={1.75} />
                      {room.raw?.source_secondary_label || 'More Info'}
                    </a>
                  )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}, areRoomRowPropsEqual);

function formatDisplayTypography(text: string): string {
  // Replace raw ASCII hyphens inside time/day ranges with typographic en dashes.
  return text
    .replace(/\b(\d{1,2}(?::\d{2})?\s*(?:AM|PM)?)\s*-\s*(\d{1,2}(?::\d{2})?\s*(?:AM|PM))\b/gi, '$1–$2')
    .replace(/\b(Mon(?:day)?|Tue(?:sday)?|Wed(?:nesday)?|Thu(?:rsday)?|Fri(?:day)?|Sat(?:urday)?|Sun(?:day)?)\s*-\s*(Mon(?:day)?|Tue(?:sday)?|Wed(?:nesday)?|Thu(?:rsday)?|Fri(?:day)?|Sat(?:urday)?|Sun(?:day)?)\b/gi, '$1–$2');
}

function cleanRoomNote(note: string, hasHoursSection: boolean): string {
  let cleaned = note.trim();
  if (hasHoursSection) {
    cleaned = cleaned.replace(/^open\s+[^;]+;\s*/i, '');
  }
  cleaned = formatDisplayTypography(cleaned);
  return cleaned ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1) : cleaned;
}

// --- Inspector metadata block: uniform Apple Settings-style inset rows ---

const RoomDetailGrid = memo(function RoomDetailGrid({
  room,
  isLibCal,
  capacity,
}: {
  room: RoomEntry;
  isLibCal: boolean;
  capacity: number;
}) {
  const { type, showCapacity, featureTags, hoursLines, noteLines, floor } = useMemo(() => {
    const resolvedType = isLibCal ? 'Study Room' : room.raw?.type || 'Classroom';
    const showCap = Number.isFinite(capacity) && capacity > 0 && !isLibCal;
    const rawTags = isLibCal
      ? [
          ...(Number.isFinite(capacity) && capacity > 0 ? [`Capacity ${capacity}`] : []),
          'Reservable',
          'LibCal',
        ]
      : getRoomFeatureTags(room);
    const filteredTags = rawTags.filter((tag) => tag.toLowerCase() !== resolvedType.toLowerCase());
    const hLines = getSupplementalHoursLines(room).map(formatDisplayTypography);
    const nLines = getRoomNoteLines(room)
      .map((line) => cleanRoomNote(line, hLines.length > 0))
      .filter(Boolean);
    return {
      type: resolvedType,
      showCapacity: showCap,
      featureTags: filteredTags,
      hoursLines: hLines,
      noteLines: nLines,
      floor: getRoomFloor(room),
    };
  }, [room, isLibCal, capacity]);

  return (
    <div className="apple-hairline mt-3 divide-y divide-black/[0.08] rounded-[12px] border bg-black/[0.025] sm:rounded-[10px] dark:divide-white/[0.09] dark:bg-white/[0.035]">
      <div className="flex items-baseline justify-between gap-4 px-3.5 py-2.5 sm:px-3 sm:py-2">
        <span className="shrink-0 text-[13px] font-normal text-muted-foreground sm:text-[12px]">
          Type
        </span>
        <span className="min-w-0 truncate text-right text-[13.5px] font-medium text-foreground sm:text-[12.5px]">
          {type}
        </span>
      </div>

      <div className="flex items-baseline justify-between gap-4 px-3.5 py-2.5 sm:px-3 sm:py-2">
        <span className="shrink-0 text-[13px] font-normal text-muted-foreground sm:text-[12px]">
          Floor
        </span>
        <span className="text-right text-[13.5px] font-medium tabular-nums text-foreground sm:text-[12.5px]">
          {floor}
        </span>
      </div>

      {showCapacity && (
        <div className="flex items-baseline justify-between gap-4 px-3.5 py-2.5 sm:px-3 sm:py-2">
          <span className="shrink-0 text-[13px] font-normal text-muted-foreground sm:text-[12px]">
            Capacity
          </span>
          <span className="text-right text-[13.5px] font-medium tabular-nums text-foreground sm:text-[12.5px]">
            {capacity} {capacity === 1 ? 'seat' : 'seats'}
          </span>
        </div>
      )}

      {featureTags.length > 0 && (
        <div className="px-3.5 py-2.5 sm:px-3 sm:py-2">
          <span className="block text-[13px] font-normal text-muted-foreground sm:text-[12px]">
            {isLibCal ? 'Details' : 'Features'}
          </span>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {featureTags.map((tag) => (
              <span
                key={tag}
                className="rounded-full bg-black/[0.045] px-2.5 py-0.5 text-[12px] font-medium tabular-nums text-foreground/85 sm:text-[11px] dark:bg-white/[0.075]"
              >
                {tag}
              </span>
            ))}
          </div>
        </div>
      )}

      {hoursLines.length > 0 && (
        <div className="px-3.5 py-2.5 sm:px-3 sm:py-2">
          <span className="block text-[13px] font-normal text-muted-foreground sm:text-[12px]">
            Hours
          </span>
          <div className="mt-1 space-y-0.5">
            {hoursLines.map((line) => (
              <p
                key={line}
                className={cn(
                  'text-[13px] leading-[1.45] tabular-nums sm:text-[12px]',
                  /^closed\b/i.test(line)
                    ? 'font-normal text-muted-foreground'
                    : 'font-medium text-foreground',
                )}
              >
                {line}
              </p>
            ))}
          </div>
        </div>
      )}

      {noteLines.length > 0 && (
        <div className="px-3.5 py-2.5 sm:px-3 sm:py-2">
          <span className="block text-[13px] font-normal text-muted-foreground sm:text-[12px]">
            Notes
          </span>
          <div className="mt-1 space-y-1.5">
            {noteLines.map((line) => (
              <p
                key={line}
                className="text-pretty text-[12.5px] leading-[1.5] text-foreground/80 sm:text-[11.5px]"
              >
                {line}
              </p>
            ))}
          </div>
        </div>
      )}
    </div>
  );
});

// --- Event list: today's events with course names + expand/collapse --------

interface EventRowData {
  key: string;
  startLabel: string;
  endLabel: string;
  names: string[];
  isActive: boolean;
}

const RoomEventList = memo(function RoomEventList({ room, isLibCal }: { room: RoomEntry; isLibCal: boolean }) {
  const activeDateKey = useCampusStore((s) => s.activeDateKey);
  const viewMode = useCampusStore((s) => s.viewMode);
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set());

  const rows = useMemo<EventRowData[]>(() => {
    const nowHour = getCampusDecimalHour(new Date());
    const isToday = activeDateKey === getDateKey(new Date());
    const out: EventRowData[] = [];

    if (isLibCal) {
      const blocks = Array.isArray(room.raw?.libcal?.available_blocks)
        ? room.raw.libcal.available_blocks
        : [];
      blocks.forEach((block: { date?: unknown; time_start?: unknown; time_end?: unknown }, idx: number) => {
        if (!matchesDateKey(block?.date, activeDateKey)) return;
        const start = Number(block?.time_start);
        const rawEnd = Number(block?.time_end);
        if (!Number.isFinite(start) || !Number.isFinite(rawEnd)) return;
        const end = rawEnd <= start ? rawEnd + 24 : rawEnd;
        const effectiveNowHour = end > 24 && nowHour < start ? nowHour + 24 : nowHour;
        out.push({
          key: `libcal-${idx}`,
          startLabel: formatDecimalHourLabel(start),
          endLabel: formatDecimalHourLabel(end),
          names: ['Available to reserve'],
          isActive: isToday && effectiveNowHour >= start && effectiveNowHour < end,
        });
      });
    } else {
      const events = Array.isArray(room.events) ? room.events : [];
      events.forEach((ev, idx: number) => {
        if (!matchesDateKey(ev?.date, activeDateKey) || ev?.status !== 1) return;
        const start = parseFloat(ev?.time_start ?? '');
        const end = parseFloat(ev?.time_end ?? '');
        if (!Number.isFinite(start) || !Number.isFinite(end)) return;
        out.push({
          key: `ev-${idx}`,
          startLabel: formatDecimalHourLabel(start),
          endLabel: formatDecimalHourLabel(end),
          names: parseEventNames(ev?.event_name),
          isActive: isToday && nowHour >= start && nowHour < end,
        });
      });
    }

    return out;
  }, [room, isLibCal, activeDateKey]);

  const toggle = useCallback((key: string) =>
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    }), []);

  return (
    <div className="mt-3">
      <span className="mac-section-header block text-muted-foreground">
        {isLibCal ? 'Available blocks' : viewMode === 'now' ? 'Today’s events' : 'Events'}
      </span>
      {rows.length === 0 ? (
        <p className="mac-subhead mt-1 italic text-muted-foreground">
          {isLibCal ? 'No bookable times on this date' : 'No events scheduled'}
        </p>
      ) : (
        <div className="mt-1.5 space-y-1">
          {rows.map((row) => {
            const isExpanded = expandedKeys.has(row.key);
            const visibleNames = isExpanded ? row.names : row.names.slice(0, 3);
            const overflow = Math.max(0, row.names.length - visibleNames.length);
            const canToggle = row.names.length > 3;

            return (
              <div
                key={row.key}
                className={cn(
                  'mac-callout flex items-baseline gap-2.5 rounded-[8px] px-2.5 py-2 sm:py-1.5',
                  row.isActive
                    ? 'border border-status-available/25 bg-status-available/[0.10]'
                    : 'bg-black/[0.03] dark:bg-white/[0.04]',
                )}
              >
                <span className="shrink-0 font-medium tabular-nums text-foreground/90">
                  {row.startLabel} – {row.endLabel}
                </span>
                <span className="min-w-0 flex-1 text-pretty font-normal text-muted-foreground">
                  {visibleNames.join(', ') || 'Busy'}
                  {canToggle && (
                    <button
                      type="button"
                      onClick={() => toggle(row.key)}
                      className="ml-1 font-medium text-primary hover:underline"
                    >
                      {isExpanded ? 'Show less' : `+${overflow} more`}
                    </button>
                  )}
                </span>
                {row.isActive && (
                  <span className="mac-caption shrink-0 rounded-full bg-status-available/15 px-1.5 py-0.5 font-semibold text-status-available">
                    Now
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
});
