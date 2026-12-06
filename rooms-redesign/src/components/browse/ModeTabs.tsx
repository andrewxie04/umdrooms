// browse/ModeTabs.tsx — Now / Schedule / All Rooms segmented control, inline
// Filters trigger + dismissible active filter chips, and Schedule date+time
// picker (with per-day fetch progress).

import { lazy, memo, Suspense, useState } from 'react';
import { AnimatePresence, m } from 'framer-motion';
import { Loader2, RefreshCw, SlidersHorizontal, X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Progress } from '@/components/ui/progress';
import { APPLE_SPRING_GENTLE, APPLE_SPRING_QUICK } from '@/lib/motion';
import { useCampusStore } from '@/lib/store';
import { cn } from '@/lib/utils';
import type { ViewMode } from '@/types/campus';
import { useMediaQuery } from '@/components/shell/useMediaQuery';
import { LANDSCAPE_SIDE_QUERY, SIDE_PANEL_QUERY } from '@/components/shell/layout';

const SchedulePicker = lazy(() => import('./SchedulePicker').then(m => ({default: m.SchedulePicker})));

const MODE_OPTIONS: { value: ViewMode; label: string }[] = [
  { value: 'now', label: 'Now' },
  { value: 'schedule', label: 'Schedule' },
  { value: 'all', label: 'All Rooms' },
];

const DURATION_OPTIONS: { value: number; label: string }[] = [
  { value: 0, label: 'Any' },
  { value: 60, label: '1h+' },
  { value: 120, label: '2h+' },
  { value: 180, label: '3h+' },
];

// Minimum-seat filter (legacy CAPACITY_FILTER_OPTIONS, sidebarUtils.js).
const CAPACITY_OPTIONS: { value: number; label: string }[] = [
  { value: 0, label: 'All' },
  { value: 20, label: '20+' },
  { value: 50, label: '50+' },
  { value: 100, label: '100+' },
  { value: 150, label: '150+' },
];

export const ModeTabs = memo(function ModeTabs({ scrolled = false }: { scrolled?: boolean }) {
  const isLandscapeSidePanel = useMediaQuery(LANDSCAPE_SIDE_QUERY);
  const hasSidePanel = useMediaQuery(SIDE_PANEL_QUERY);
  const compactPointerControls = hasSidePanel && !isLandscapeSidePanel;
  const [filtersOpen, setFiltersOpen] = useState(false);
  const viewMode = useCampusStore((s) => s.viewMode);
  const setViewMode = useCampusStore((s) => s.setViewMode);
  const minDurationMin = useCampusStore((s) => s.minDurationMin);
  const setMinDuration = useCampusStore((s) => s.setMinDuration);
  const minCapacity = useCampusStore((s) => s.minCapacity);
  const setMinCapacity = useCampusStore((s) => s.setMinCapacity);
  const dayFetch = useCampusStore(
    useShallow((s) => ({
      status: s.dayFetch.status,
      dateKey: s.dayFetch.dateKey,
      progress: s.dayFetch.progress,
      indeterminate: s.dayFetch.indeterminate,
      completedRooms: s.dayFetch.completedRooms,
      totalRooms: s.dayFetch.totalRooms,
    })),
  );
  const fetchErrorLabel = useCampusStore((s) => {
    if (s.dayFetch.status !== 'error') return null;
    let singleName: string | null = null;
    for (const building of s.buildings) {
      if (
        building.dataIssue === 'error' &&
        (building.dataIssueSource === 'classrooms' || building.dataIssueSource === 'both')
      ) {
        if (singleName !== null) {
          return s.dayFetch.error ?? 'Classroom availability could not load for this day.';
        }
        singleName = building.name;
      }
    }
    return singleName
      ? `${singleName} availability could not load.`
      : s.dayFetch.error ?? 'Classroom availability could not load for this day.';
  });
  const retryDayData = useCampusStore((s) => s.retryDayData);

  const showDayFetch = dayFetch.status === 'loading' || dayFetch.status === 'error';
  const hasActiveFilters = minDurationMin > 0 || minCapacity > 0;

  return (
    <div className={cn(
      'apple-hairline relative z-10 shrink-0 space-y-2 border-b px-3 pb-2.5 pt-2 transition-[border-color,box-shadow] duration-200 sm:px-3.5',
      scrolled && 'border-black/[0.13] shadow-[0_6px_16px_-8px_rgba(0,0,0,0.12)] dark:border-white/[0.16] dark:shadow-[0_8px_18px_-8px_rgba(0,0,0,0.45)]',
      !hasSidePanel && '!space-y-2 !px-4 !pb-2.5 !pt-1.5',
      isLandscapeSidePanel && '!space-y-1.5 !px-3 !pb-2 !pt-1.5',
    )}>
      <div className="flex items-center gap-1.5">
        <ToggleGroup
          type="single"
          value={viewMode}
          onValueChange={(value) => {
            if (value) setViewMode(value as ViewMode);
          }}
          aria-label="Availability view mode"
          spacing={0}
          className={cn('apple-recessed relative min-w-0 flex-1 rounded-full', compactPointerControls ? 'p-[2px]' : 'p-[3px]')}
        >
          <m.span
            aria-hidden
            initial={false}
            animate={{ x: `${Math.max(0, MODE_OPTIONS.findIndex((option) => option.value === viewMode)) * 100}%` }}
            transition={APPLE_SPRING_QUICK}
            className={cn(
              'apple-segmented-thumb pointer-events-none absolute z-0 rounded-full',
              compactPointerControls
                ? 'inset-y-[2px] left-[2px] w-[calc((100%-4px)/3)]'
                : 'inset-y-[3px] left-[3px] w-[calc((100%-6px)/3)]',
            )}
          />
          {MODE_OPTIONS.map((option) => {
            const active = viewMode === option.value;
            return (
              <ToggleGroupItem
                key={option.value}
                value={option.value}
                className={cn(
                  'relative z-10 flex-1 whitespace-nowrap rounded-full border-0 !bg-transparent shadow-none transition-colors hover:!bg-transparent data-[state=on]:!bg-transparent data-[state=on]:!shadow-none',
                  compactPointerControls
                    ? 'h-6 text-[12px] leading-[15px]'
                    : 'h-[30px] text-[13px] leading-[16px]',
                  active ? 'font-semibold text-foreground' : 'font-medium text-muted-foreground hover:text-foreground'
                )}
              >
                {option.label}
              </ToggleGroupItem>
            );
          })}
        </ToggleGroup>

        {viewMode === 'now' && (
          <button
            type="button"
            onClick={() => setFiltersOpen((open) => !open)}
            aria-expanded={filtersOpen}
            aria-controls="availability-filters"
            aria-label="Filter rooms by duration and capacity"
            title="Filters"
            className={cn(
              'relative inline-flex shrink-0 items-center justify-center rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
              compactPointerControls ? 'size-7' : 'size-9',
              filtersOpen || hasActiveFilters
                ? 'border-primary/35 bg-primary/[0.13] text-primary dark:bg-primary/[0.22]'
                : 'apple-recessed border-transparent text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground',
            )}
          >
            <SlidersHorizontal className={cn(compactPointerControls ? 'size-3.5' : 'size-4')} strokeWidth={1.65} aria-hidden />
            {hasActiveFilters && !filtersOpen && (
              <span aria-hidden className="absolute right-1 top-1 size-1.5 rounded-full bg-primary" />
            )}
          </button>
        )}
      </div>

      <AnimatePresence initial={false}>
        {viewMode === 'now' && !filtersOpen && hasActiveFilters && (
          <m.div
            key="active-filter-chips"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={APPLE_SPRING_GENTLE}
            className="-mx-0.5 overflow-hidden px-0.5 py-0.5"
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <AnimatePresence initial={false}>
                {minDurationMin > 0 && (
                  <m.button
                    key="chip-duration"
                    initial={{ opacity: 0, scale: 0.88 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.85 }}
                    transition={APPLE_SPRING_QUICK}
                    type="button"
                    onClick={() => setMinDuration(0)}
                    aria-label={`Clear ${minDurationMin / 60}h+ minimum duration filter`}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full border border-primary/35 bg-primary/[0.11] font-semibold tabular-nums text-primary transition-colors hover:bg-primary/[0.18]',
                      compactPointerControls ? 'h-6 px-2.5 text-[11px]' : 'h-8 px-3 text-[12px]',
                    )}
                  >
                    {minDurationMin / 60}h+ free
                    <X className="size-3 opacity-80" strokeWidth={2.0} aria-hidden />
                  </m.button>
                )}
                {minCapacity > 0 && (
                  <m.button
                    key="chip-capacity"
                    initial={{ opacity: 0, scale: 0.88 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.85 }}
                    transition={APPLE_SPRING_QUICK}
                    type="button"
                    onClick={() => setMinCapacity(0)}
                    aria-label={`Clear ${minCapacity}+ minimum seats filter`}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full border border-primary/35 bg-primary/[0.11] font-semibold tabular-nums text-primary transition-colors hover:bg-primary/[0.18]',
                      compactPointerControls ? 'h-6 px-2.5 text-[11px]' : 'h-8 px-3 text-[12px]',
                    )}
                  >
                    {minCapacity}+ seats
                    <X className="size-3 opacity-80" strokeWidth={2.0} aria-hidden />
                  </m.button>
                )}
              </AnimatePresence>
            </div>
          </m.div>
        )}
      </AnimatePresence>

      <AnimatePresence initial={false}>
        {viewMode === 'schedule' && (
          <m.div
            key="schedule-picker"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={APPLE_SPRING_GENTLE}
            className="-mx-0.5 overflow-hidden px-0.5 pb-0.5"
          >
            <Suspense fallback={<p className="text-xs text-muted-foreground">Loading planner…</p>}>
              <div className="space-y-2 pt-0.5"><SchedulePicker /></div>
            </Suspense>
          </m.div>
        )}
      </AnimatePresence>

      {showDayFetch && (
        <div
          role={dayFetch.status === 'error' ? 'alert' : 'status'}
          className="apple-glass-card rounded-xl px-3 py-2"
        >
          {dayFetch.status === 'loading' ? (
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" strokeWidth={1.85} />
                <span className="tabular-nums">
                  Loading {dayFetch.dateKey ?? 'day'}
                  {dayFetch.totalRooms > 0
                    ? ` — ${dayFetch.completedRooms}/${dayFetch.totalRooms} rooms`
                    : '…'}
                </span>
              </div>
              {dayFetch.indeterminate ? (
                <div className="h-1.5 w-full animate-pulse rounded-full bg-muted" />
              ) : (
                <Progress value={Math.round(dayFetch.progress * 100)} className="h-1.5" />
              )}
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <p className="min-w-0 flex-1 text-xs leading-snug text-muted-foreground">
                {fetchErrorLabel}
              </p>
              <button
                type="button"
                onClick={retryDayData}
                className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/10"
              >
                <RefreshCw className="size-3" strokeWidth={1.85} />
                Retry
              </button>
            </div>
          )}
        </div>
      )}

      <AnimatePresence initial={false}>
        {viewMode === 'now' && filtersOpen && (
          <m.div
            id="availability-filters"
            key="availability-filters"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={APPLE_SPRING_GENTLE}
            className="-mx-0.5 space-y-2 overflow-hidden px-0.5 pb-0.5 pt-0.5"
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 min-w-12 text-[11px] font-semibold text-muted-foreground">Free for</span>
              {DURATION_OPTIONS.map((option) => {
                const active = minDurationMin === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => setMinDuration(option.value)}
                    aria-pressed={active}
                    className={cn(
                      'rounded-full border font-semibold tabular-nums transition-colors',
                      compactPointerControls ? 'h-7 px-2.5 text-[11px]' : 'min-h-9 px-3.5 text-[12.5px]',
                      active
                        ? 'border-primary/40 bg-primary/[0.13] text-primary dark:bg-primary/[0.22]'
                        : 'apple-recessed border-transparent text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground'
                    )}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Minimum seats filter">
              <span className="mr-1 min-w-12 text-[11px] font-semibold text-muted-foreground">Seats</span>
              {CAPACITY_OPTIONS.map((option) => {
                const active = minCapacity === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => setMinCapacity(option.value)}
                    aria-pressed={active}
                    className={cn(
                      'rounded-full border font-semibold tabular-nums transition-colors',
                      compactPointerControls ? 'h-7 px-2.5 text-[11px]' : 'min-h-9 px-3.5 text-[12.5px]',
                      active
                        ? 'border-primary/40 bg-primary/[0.13] text-primary dark:bg-primary/[0.22]'
                        : 'apple-recessed border-transparent text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground'
                    )}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
});
