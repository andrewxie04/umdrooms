// browse/RoomTimeline.tsx — horizontal 6:00–24:00 availability bar for one
// room. Classroom rooms: green free-track with muted busy blocks from
// room.events. LibCal rooms: muted track with green bookable blocks from
// raw.libcal.available_blocks. A glowing Apple Blue "now" indicator line
// renders in Now mode and a scheduled-time indicator in Schedule mode, with
// hover/focus/tap tooltips clamped inside the card.

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useCampusStore } from '@/lib/store';
import type { RoomEntry } from '@/types/campus';
import { cn } from '@/lib/utils';
import {
  formatDecimalHourLabel,
  formatHourTick,
  getCampusDecimalHour,
  matchesDateKey,
  parseEventNames,
} from './utils';

const DAY_START = 6;
const DAY_END = 24;
const DAY_SPAN = DAY_END - DAY_START;
const TICKS = [6, 9, 12, 15, 18, 21, 24];
const MAJOR_TICK_SET = new Set([9, 12, 15, 18, 21]);
const HOURLY_LINES = Array.from({ length: DAY_SPAN - 1 }, (_, i) => DAY_START + 1 + i);

interface HourBlock {
  start: number;
  end: number;
  label: string | null;
}

interface ActiveTooltip {
  id: string;
  title: string;
  timeRange: string;
  centerPct: number;
}

function clampToDay(hour: number): number {
  return Math.min(DAY_END, Math.max(DAY_START, hour));
}

function toPct(hour: number): number {
  return ((hour - DAY_START) / DAY_SPAN) * 100;
}

/** Computer-lab feeds emit hourly 50-minute slices (11:00–11:50, 12:00–12:50,
 * …) — without merging, the bar renders comb-teeth stripes with fake
 * 10-minute "free" gaps. Same-label neighbors within this gap fuse into one
 * continuous block; distinct back-to-back classes stay separate (their gap is
 * 0, but different labels keep their own hover titles). */
const MERGE_GAP_HOURS = 0.25;

function useBusyBlocks(room: RoomEntry, activeDateKey: string): HourBlock[] {
  return useMemo(() => {
    const events = Array.isArray(room.events) ? room.events : [];
    const blocks: HourBlock[] = [];
    for (const ev of events) {
      if (!matchesDateKey(ev?.date, activeDateKey) || ev?.status !== 1) continue;
      const start = parseFloat(ev?.time_start ?? '');
      const end = parseFloat(ev?.time_end ?? '');
      if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
      const clampedStart = clampToDay(start);
      const clampedEnd = clampToDay(end);
      if (clampedEnd <= clampedStart) continue;
      blocks.push({
        start: clampedStart,
        end: clampedEnd,
        label: typeof ev?.event_name === 'string' && ev.event_name ? ev.event_name : null,
      });
    }
    blocks.sort((a, b) => a.start - b.start);
    // Fuse same-label slices separated by the feed's artificial gaps.
    const merged: HourBlock[] = [];
    for (const block of blocks) {
      const prev = merged[merged.length - 1];
      if (prev && prev.label === block.label && block.start - prev.end <= MERGE_GAP_HOURS) {
        prev.end = Math.max(prev.end, block.end);
      } else {
        merged.push({ ...block });
      }
    }
    return merged;
  }, [room.events, activeDateKey]);
}

function useLibCalAvailableBlocks(room: RoomEntry, activeDateKey: string): HourBlock[] {
  return useMemo(() => {
    const rawBlocks = room.raw?.libcal?.available_blocks;
    if (!Array.isArray(rawBlocks)) return [];
    const blocks: HourBlock[] = [];
    for (const block of rawBlocks) {
      if (!matchesDateKey(block?.date, activeDateKey)) continue;
      const start = Number(block?.time_start);
      const end = Number(block?.time_end);
      if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
      const clampedStart = clampToDay(start);
      const clampedEnd = clampToDay(end <= start ? end + 24 : end);
      if (clampedEnd <= clampedStart) continue;
      blocks.push({ start: clampedStart, end: clampedEnd, label: null });
    }
    blocks.sort((a, b) => a.start - b.start);
    return blocks;
  }, [room.raw, activeDateKey]);
}

/** Campus-time decimal hour, re-ticked every minute while `live`. */
function useCampusNowHour(live: boolean): number {
  const [nowHour, setNowHour] = useState(() => getCampusDecimalHour(new Date()));
  useEffect(() => {
    if (!live) return;
    const update = () => setNowHour(getCampusDecimalHour(new Date()));
    update();
    const timer = setInterval(update, 60_000);
    return () => clearInterval(timer);
  }, [live]);
  return nowHour;
}

export const RoomTimeline = memo(function RoomTimeline({ room }: { room: RoomEntry }) {
  const activeDateKey = useCampusStore((s) => s.activeDateKey);
  const viewMode = useCampusStore((s) => s.viewMode);
  const scheduleDurationMin = useCampusStore((s) => (s.viewMode === 'schedule' ? s.scheduleDurationMin : 0));
  const scheduleDateMs = useCampusStore((s) => (s.viewMode === 'schedule' ? s.scheduleDate.getTime() : 0));

  const isLibCal = room.raw?.source === 'libcal';
  const busyBlocks = useBusyBlocks(room, activeDateKey);
  const libcalBlocks = useLibCalAvailableBlocks(room, activeDateKey);
  const nowHour = useCampusNowHour(viewMode === 'now');

  const showNowLine = viewMode === 'now' && nowHour >= DAY_START && nowHour <= DAY_END;
  const scheduleHour = useMemo(
    () => (viewMode === 'schedule' ? getCampusDecimalHour(new Date(scheduleDateMs)) : 0),
    [viewMode, scheduleDateMs],
  );
  const scheduleEndHour = scheduleHour + scheduleDurationMin / 60;
  const visibleScheduleStart = clampToDay(scheduleHour);
  const visibleScheduleEnd = clampToDay(scheduleEndHour);
  const showScheduleBand =
    viewMode === 'schedule' && visibleScheduleEnd > visibleScheduleStart;
  const showScheduleLine =
    viewMode === 'schedule' && scheduleHour >= DAY_START && scheduleHour <= DAY_END;

  const trackRef = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const activeIdRef = useRef<string | null>(null);
  const openedAtRef = useRef<number>(0);
  const [activeTooltip, setActiveTooltip] = useState<ActiveTooltip | null>(null);

  const clearTooltip = () => {
    activeIdRef.current = null;
    setActiveTooltip(null);
  };

  // Dismiss touch/click-opened tooltip when tapping outside or pressing Escape
  // (without letting BuildingDetail step back while closing the tooltip).
  useEffect(() => {
    if (!activeTooltip) return;
    const onPointerDown = (event: PointerEvent) => {
      if (trackRef.current && !trackRef.current.contains(event.target as Node)) {
        activeIdRef.current = null;
        setActiveTooltip(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (
        document.querySelector(
          '[role="dialog"][aria-modal="true"], dialog[open], [role="alertdialog"], [data-slot="dialog-content"]',
        )
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      activeIdRef.current = null;
      setActiveTooltip(null);
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [activeTooltip]);

  // Clamp the floating tooltip horizontally inside the track bounds without setState.
  useLayoutEffect(() => {
    const track = trackRef.current;
    const tip = tooltipRef.current;
    if (!track || !tip || !activeTooltip) return;
    const trackWidth = track.offsetWidth;
    const tipWidth = tip.offsetWidth;
    if (trackWidth <= 0 || tipWidth <= 0) return;
    const idealLeft = (activeTooltip.centerPct / 100) * trackWidth - tipWidth / 2;
    const clampedLeft = Math.max(0, Math.min(trackWidth - tipWidth, idealLeft));
    tip.style.left = `${clampedLeft}px`;
    tip.style.transform = 'translateX(0)';
  }, [activeTooltip]);

  const blocks = isLibCal ? libcalBlocks : busyBlocks;
  const renderedBlocks = useMemo(
    () =>
      blocks.map((block, i) => {
        const id = `${isLibCal ? 'libcal' : 'busy'}-${i}`;
        const title = isLibCal
          ? 'Bookable slot'
          : block.label
            ? parseEventNames(block.label).join(', ')
            : 'Busy';
        const timeRange = `${formatDecimalHourLabel(block.start)} – ${formatDecimalHourLabel(block.end)}`;
        const leftPct = toPct(block.start);
        const widthPct = toPct(block.end) - leftPct;
        return {
          id,
          title,
          timeRange,
          leftPct,
          widthPct,
          start: block.start,
          end: block.end,
        };
      }),
    [blocks, isLibCal],
  );

  const showBlockTooltip = (
    id: string,
    title: string,
    start: number,
    end: number,
    timeStamp: number,
  ) => {
    if (activeIdRef.current !== id) {
      activeIdRef.current = id;
      openedAtRef.current = timeStamp;
    }
    setActiveTooltip({
      id,
      title,
      timeRange: `${formatDecimalHourLabel(start)} – ${formatDecimalHourLabel(end)}`,
      centerPct: toPct((start + end) / 2),
    });
  };

  const handleBlockClick = (
    id: string,
    title: string,
    start: number,
    end: number,
    timeStamp: number,
  ) => {
    if (activeIdRef.current === id && timeStamp - openedAtRef.current >= 300) {
      clearTooltip();
    } else {
      showBlockTooltip(id, title, start, end, timeStamp);
    }
  };

  return (
    <div className="select-none">
      <div
        ref={trackRef}
        className="relative"
        onMouseLeave={clearTooltip}
      >
        {/* Interactive floating tooltip (anchored above the track, horizontally clamped) */}
        {activeTooltip && (
          <div
            ref={tooltipRef}
            role="tooltip"
            data-timeline-tooltip=""
            style={{
              left: `${Math.min(72, Math.max(28, activeTooltip.centerPct))}%`,
              transform: 'translateX(-50%)',
            }}
            className="pointer-events-none absolute bottom-full z-30 mb-2 w-max max-w-[min(220px,100%)] rounded-[10px] border border-black/[0.08] bg-popover/95 px-2.5 py-1.5 shadow-[0_6px_20px_-4px_rgba(0,0,0,0.18),0_1px_4px_rgba(0,0,0,0.08)] backdrop-blur-xl dark:border-white/[0.14] dark:shadow-[0_10px_28px_-4px_rgba(0,0,0,0.55)]"
          >
            <p className="mac-callout line-clamp-2 font-semibold text-foreground">
              {activeTooltip.title}
            </p>
            <p className="mac-caption mt-0.5 tabular-nums text-muted-foreground">
              {activeTooltip.timeRange}
            </p>
          </div>
        )}

        {/* Concentric pill track */}
        <div
          className={cn(
            'relative h-[24px] overflow-hidden rounded-full border border-black/[0.06] sm:h-[20px] dark:border-white/[0.10]',
            isLibCal
              ? 'bg-foreground/[0.06] dark:bg-white/[0.07]'
              : 'bg-status-available/[0.16] dark:bg-status-available/[0.19]',
          )}
          role="group"
          aria-label={
            isLibCal
              ? `${room.name} bookable blocks between 6 AM and midnight`
              : `${room.name} bookings between 6 AM and midnight`
          }
        >
          {/* Subtle hourly tick hairlines */}
          <div aria-hidden className="pointer-events-none absolute inset-0">
            {HOURLY_LINES.map((hour) => (
              <span
                key={hour}
                className={cn(
                  'absolute inset-y-0 w-px',
                  MAJOR_TICK_SET.has(hour)
                    ? 'bg-black/[0.085] dark:bg-white/[0.11]'
                    : 'bg-black/[0.04] dark:bg-white/[0.055]',
                )}
                style={{ left: `${toPct(hour)}%` }}
              />
            ))}
          </div>

          {/* Scheduled visit window band */}
          {showScheduleBand && (
            <button
              type="button"
              onMouseEnter={(e) =>
                showBlockTooltip('schedule-window', 'Your visit', scheduleHour, Math.min(DAY_END, scheduleEndHour), e.timeStamp)
              }
              onFocus={(e) =>
                showBlockTooltip('schedule-window', 'Your visit', scheduleHour, Math.min(DAY_END, scheduleEndHour), e.timeStamp)
              }
              onBlur={() => {
                if (activeIdRef.current === 'schedule-window') clearTooltip();
              }}
              onClick={(e) =>
                handleBlockClick('schedule-window', 'Your visit', scheduleHour, Math.min(DAY_END, scheduleEndHour), e.timeStamp)
              }
              aria-label={`Your visit ${formatDecimalHourLabel(scheduleHour)} – ${formatDecimalHourLabel(Math.min(DAY_END, scheduleEndHour))}`}
              className="absolute inset-y-0 z-[5] border-r border-primary/45 bg-primary/[0.16] transition-colors hover:bg-primary/[0.24] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary dark:bg-primary/[0.24]"
              style={{
                left: `${toPct(visibleScheduleStart)}%`,
                width: `${Math.max(0.5, toPct(visibleScheduleEnd) - toPct(visibleScheduleStart))}%`,
              }}
            />
          )}

          {/* Concentric bookable / busy blocks */}
          {renderedBlocks.map((block) => {
            const isHovered = activeTooltip?.id === block.id;

            return (
              <button
                key={block.id}
                type="button"
                onMouseEnter={(e) => showBlockTooltip(block.id, block.title, block.start, block.end, e.timeStamp)}
                onFocus={(e) => showBlockTooltip(block.id, block.title, block.start, block.end, e.timeStamp)}
                onBlur={() => {
                  if (activeIdRef.current === block.id) clearTooltip();
                }}
                onClick={(e) => handleBlockClick(block.id, block.title, block.start, block.end, e.timeStamp)}
                aria-label={`${block.title} · ${block.timeRange}`}
                className={cn(
                  'absolute inset-y-[2px] z-10 rounded-[6px] transition-[background-color,box-shadow,transform] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/80',
                  isLibCal
                    ? 'bg-status-available/65 hover:bg-status-available/85 dark:bg-status-available/60 dark:hover:bg-status-available/80'
                    : 'bg-muted-foreground/30 hover:bg-muted-foreground/45 dark:bg-muted-foreground/40 dark:hover:bg-muted-foreground/55',
                  isHovered && 'ring-1 ring-black/15 dark:ring-white/25',
                )}
                style={{
                  left: `${block.leftPct}%`,
                  width: `max(4px, ${block.widthPct}%)`,
                }}
              />
            );
          })}
        </div>

        {/* Glowing Apple Blue live "now" / scheduled indicator line + dot cap (outside overflow-hidden track) */}
        {(showNowLine || showScheduleLine) && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-y-0 z-20"
            style={{
              left: `calc(${Math.min(98.5, Math.max(1.5, toPct(showNowLine ? nowHour : scheduleHour)))}% - 1px)`,
            }}
          >
            <span className="absolute -top-[3px] left-1/2 size-[7px] -translate-x-1/2 rounded-full bg-primary shadow-[0_0_6px_rgba(0,136,255,0.75)] ring-[1.5px] ring-background dark:shadow-[0_0_8px_rgba(0,145,255,0.85)]" />
            <span className="block h-full w-[2px] rounded-full bg-primary shadow-[0_0_8px_rgba(0,136,255,0.65)] dark:shadow-[0_0_10px_rgba(0,145,255,0.75)]" />
          </div>
        )}
      </div>

      {/* Axis labels */}
      <div className="mac-caption mt-1.5 flex items-center justify-between tabular-nums text-muted-foreground">
        {TICKS.map((tick) => (
          <span key={tick} className="w-7 text-center first:text-left last:text-right">
            {formatHourTick(tick)}
          </span>
        ))}
      </div>

      {/* Concise legend */}
      <div className="mac-caption mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
        {isLibCal ? (
          <>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-status-available/75" aria-hidden />
              Bookable
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-muted-foreground/35" aria-hidden />
              Unavailable
            </span>
          </>
        ) : (
          <>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-status-available/75" aria-hidden />
              Free
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-muted-foreground/35" aria-hidden />
              Busy
            </span>
          </>
        )}
        {(showNowLine || showScheduleLine || showScheduleBand) && (
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-primary" aria-hidden />
            {showNowLine ? 'Now' : 'Visit'}
          </span>
        )}
        {!isLibCal && busyBlocks.length === 0 && (
          <span className="italic text-muted-foreground/80">No bookings this day</span>
        )}
      </div>
    </div>
  );
});
