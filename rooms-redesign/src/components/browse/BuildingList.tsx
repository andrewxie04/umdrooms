// browse/BuildingList.tsx — flat, scrollable building list. Available-first
// ordering (alphabetical in All Rooms mode), status dot, availability counts,
// favorite stars with a pinned favorites section, and skeleton rows while the
// initial data load is in flight.

import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Building2, CarFront, ChevronDown, ChevronRight, House, RefreshCw, Star, UtensilsCrossed } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { Skeleton } from '@/components/ui/skeleton';
import { APPLE_SPRING_GENTLE } from '@/lib/motion';
import { useCampusStore } from '@/lib/store';
import { RESIDENCE_HALLS } from '@/lib/residenceHalls';
import { cn } from '@/lib/utils';
import { playSelectionHaptic, playToggleHaptic } from '@/lib/haptics.js';
import { useMediaQuery } from '@/components/shell/useMediaQuery';
import { LANDSCAPE_SIDE_QUERY, SIDE_PANEL_QUERY } from '@/components/shell/layout';
import type { BuildingEntry, DiningHall, ParkingLot, Status, ViewMode } from '@/types/campus';
import {
  STATUS_DOT_CLASS,
  STATUS_LABEL,
  STATUS_TEXT_CLASS,
  STATUS_RANK,
  buildingDataIssueLabel,
  buildingFavKey,
  buildingMatchesQuery,
  getCampusClosedSnapshot,
  matchRoom,
  normalizeSearchText,
  placeMatchesSearch,
  searchMapBuildings,
} from './utils';

const SKELETON_ROWS = 9;
const EMPTY_DINING: DiningHall[] = [];
const EMPTY_PARKING: ParkingLot[] = [];
const CHECKED_TIME_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hour: 'numeric',
  minute: '2-digit',
});

function buildingCountLabel(building: BuildingEntry, viewMode: ViewMode): string {
  // The classroom inventory already knows its room count before daily
  // availability finishes. Keep All Rooms useful during that fetch.
  if (viewMode === 'all' && !['library', 'both'].includes(building.dataIssueSource ?? '')) {
    return `${building.totalRooms} room${building.totalRooms === 1 ? '' : 's'}`;
  }
  const issueLabel = buildingDataIssueLabel(building);
  if (issueLabel) return issueLabel;
  return `${building.availableRooms}/${building.totalRooms} available`;
}

const BuildingRow = memo(function BuildingRow({
  code,
  name,
  status,
  hasDataIssue,
  isFavorite,
  roomCountLabel,
  compact = false,
  mobileTouch = false,
  onOpen,
  onToggleFavorite,
}: {
  code: string;
  name: string;
  status: Status;
  hasDataIssue: boolean;
  isFavorite: boolean;
  roomCountLabel: string;
  compact?: boolean;
  mobileTouch?: boolean;
  onOpen: (code: string) => void;
  onToggleFavorite: (code: string) => void;
}) {
  // "3/16 available" reads better as a short count plus a meter; other labels
  // (room totals, data issues) stay as written.
  const match = /^(\d+)\/(\d+) available$/.exec(roomCountLabel);
  const counts = match ? { free: Number(match[1]), total: Number(match[2]) } : null;
  const hideStatusText = counts != null && (status === 'available' || status === 'unavailable');
  return (
    <div
      className={cn(
        'rooms-list-row group relative flex w-full select-none items-center gap-2.5 rounded-[10px] text-left transition-[colors,opacity,transform] hover:bg-foreground/[0.045] active:bg-foreground/[0.08] dark:hover:bg-white/[0.065] dark:active:bg-white/[0.10]',
        mobileTouch
          ? cn('min-h-[58px] px-2.5 py-2.5 active:scale-[0.99]', compact && 'min-h-[52px] py-2 opacity-70 hover:opacity-100')
          : cn('px-2', compact ? 'py-[5px] opacity-68 hover:opacity-100' : 'py-[7px]'),
      )}
    >
      <button
        type="button"
        onClick={() => onOpen(code)}
        aria-label={`Open ${name}. ${hasDataIssue ? 'Limited data' : STATUS_LABEL[status]}. ${roomCountLabel}`}
        className="absolute inset-0 cursor-pointer rounded-[10px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      />
      <span
        className={cn(
          'apple-recessed pointer-events-none flex shrink-0 items-center justify-center font-semibold tabular-nums text-muted-foreground transition-colors group-hover:text-foreground',
          mobileTouch
            ? compact ? 'size-9 rounded-[9px] text-[10.5px]' : 'size-10 rounded-[10px] text-[11px]'
            : cn('mac-caption rounded-[8px]', compact ? 'size-7' : 'size-8'),
        )}
        aria-hidden
      >
        {code.slice(0, 3)}
      </span>
      <span className="pointer-events-none min-w-0 flex-1">
        <span
          className={cn(
            'line-clamp-2 text-foreground',
            mobileTouch
              ? cn('text-[14.5px] leading-[19px] tracking-[-0.01em]', compact ? 'font-medium' : 'font-semibold')
              : cn('mac-headline', compact && 'font-medium'),
          )}
        >
          {name}
        </span>
        <span
          className={cn(
            'mt-0.5 flex items-center gap-1.5 truncate text-muted-foreground',
            mobileTouch ? 'text-[12px] leading-[16px]' : 'mac-subhead',
          )}
        >
          <span className={cn('size-1.5 shrink-0 rounded-full', STATUS_DOT_CLASS[status])} aria-hidden />
          {!hideStatusText && (
            <span className={cn('shrink-0 font-medium', !hasDataIssue && STATUS_TEXT_CLASS[status])}>
              {hasDataIssue ? 'Limited data' : STATUS_LABEL[status]}
            </span>
          )}
          {counts ? (
            <>
              {!hideStatusText && <span aria-hidden className="text-muted-foreground/45">·</span>}
              <span className="shrink-0 tabular-nums">{counts.free} of {counts.total} free</span>
              {counts.free > 0 && (
                <span aria-hidden className="ml-0.5 h-[3px] w-10 shrink-0 overflow-hidden rounded-full bg-foreground/[0.08] dark:bg-white/[0.10]">
                  <span className={cn('block h-full rounded-full', STATUS_DOT_CLASS[status])} style={{ width: `${Math.max(8, Math.round((counts.free / Math.max(1, counts.total)) * 100))}%` }} />
                </span>
              )}
            </>
          ) : (
            <span className="truncate"><span aria-hidden className="text-muted-foreground/45">· </span>{roomCountLabel}</span>
          )}
        </span>
      </span>
      <button
        type="button"
        aria-label={isFavorite ? `Remove ${name} from favorites` : `Add ${name} to favorites`}
        aria-pressed={isFavorite}
        onClick={() => onToggleFavorite(code)}
        className={cn(
          'relative z-10 inline-flex shrink-0 items-center justify-center rounded-full transition-[colors,opacity] hover:bg-foreground/[0.06] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
          mobileTouch ? 'size-10' : 'size-9 sm:size-8',
          isFavorite
            ? 'text-status-opening-soon'
            : 'text-muted-foreground/45 hover:text-muted-foreground [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100'
        )}
      >
        <Star className={cn('size-3.5', isFavorite && 'fill-current')} strokeWidth={1.65} />
      </button>
      <ChevronRight className="pointer-events-none size-3 shrink-0 text-muted-foreground/45 transition-[transform,opacity] group-hover:translate-x-0.5 group-hover:text-muted-foreground [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100" strokeWidth={2.0} aria-hidden />
    </div>
  );
});

export const BuildingList = memo(function BuildingList({ onScrolledChange }: { onScrolledChange?: (scrolled: boolean) => void }) {
  const isLandscapeSidePanel = useMediaQuery(LANDSCAPE_SIDE_QUERY);
  const hasSidePanel = useMediaQuery(SIDE_PANEL_QUERY);
  const buildings = useCampusStore((s) => s.buildings);
  const dining = useCampusStore((s) => (s.searchQuery.trim() ? s.dining : EMPTY_DINING));
  const parking = useCampusStore((s) => (s.searchQuery.trim() ? s.parking : EMPTY_PARKING));
  const loadingStatus = useCampusStore((s) => s.loading.status);
  const viewMode = useCampusStore((s) => s.viewMode);
  const searchQuery = useCampusStore((s) => s.searchQuery);
  const activeDateKey = useCampusStore((s) => s.activeDateKey);
  const favoriteBuildingKeys = useCampusStore(
    useShallow((s) => s.favorites.filter((key) => key.startsWith('b:'))),
  );
  const toggleFavorite = useCampusStore((s) => s.toggleFavorite);
  const select = useCampusStore((s) => s.select);
  const libcalStatus = useCampusStore((s) => s.libcalStatus);
  const retryLibCal = useCampusStore((s) => s.retryLibCal);
  const dayFetchStatus = useCampusStore((s) => s.dayFetch.status);
  const dayFetchUpdatedAt = useCampusStore((s) => s.dayFetch.updatedAt);
  const refreshDayData = useCampusStore((s) => s.refreshDayData);

  const scrolledRef = useRef(false);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const scrollContentRef = useRef<HTMLDivElement>(null);
  const [closedExpandedOverride, setClosedExpandedOverride] = useState<boolean | null>(null);

  const syncScrolled = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const scrollSlack = el.scrollHeight - el.clientHeight;
    // Require enough scroll slack (> 72px) before collapsing AppHeader so
    // collapsing the ~48px header doesn't snap scrollTop straight back to 0.
    const nextScrolled = scrolledRef.current
      ? el.scrollTop > 8 && scrollSlack > 16
      : el.scrollTop > 36 && scrollSlack > 72;
    if (nextScrolled !== scrolledRef.current) {
      scrolledRef.current = nextScrolled;
      onScrolledChange?.(nextScrolled);
    }
  }, [onScrolledChange]);

  useEffect(() => {
    return () => {
      if (scrolledRef.current) onScrolledChange?.(false);
    };
  }, [onScrolledChange]);

  useEffect(() => {
    const container = scrollContainerRef.current;
    const content = scrollContentRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => {
      syncScrolled();
    });
    observer.observe(container);
    if (content) observer.observe(content);
    return () => observer.disconnect();
  }, [syncScrolled, loadingStatus]);

  const deferredSearchQuery = useDeferredValue(searchQuery);
  const normalizedQuery = normalizeSearchText(deferredSearchQuery);
  const searching = normalizedQuery.length > 0;

  // Live 'now' tick (30s, like the legacy app) so the campus-closed
  // countdown stays current while the panel is open, without re-rendering
  // when campus is open.
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    if (viewMode !== 'now') return undefined;
    const syncClosedTick = () => {
      const now = Date.now();
      const next = getCampusClosedSnapshot(new Date(now));
      setNowTick((prevTick) => {
        const prev = getCampusClosedSnapshot(new Date(prevTick));
        if (prev === null && next === null) return prevTick;
        if (
          prev &&
          next &&
          prev.countdown === next.countdown &&
          prev.message === next.message &&
          prev.opensLabel === next.opensLabel &&
          prev.isWeekend === next.isWeekend &&
          prev.isHoliday === next.isHoliday
        ) {
          return prevTick;
        }
        return now;
      });
    };
    const rafId = window.requestAnimationFrame(syncClosedTick);
    const intervalId = window.setInterval(syncClosedTick, 30000);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearInterval(intervalId);
    };
  }, [viewMode]);

  // Campus-closed snapshot (ported from legacy Sidebar.js:1506): non-null in
  // Now mode after hours / on weekends / on holidays.
  const campusClosed = useMemo(
    () => (viewMode === 'now' ? getCampusClosedSnapshot(new Date(nowTick)) : null),
    [viewMode, nowTick]
  );

  const favoriteSet = useMemo(() => new Set(favoriteBuildingKeys), [favoriteBuildingKeys]);

  const { favoriteBuildings, otherBuildings } = useMemo(() => {
    const normalized = normalizedQuery;

    const filtered = normalized
      ? buildings.filter((b) => {
          if (buildingMatchesQuery(b, normalized)) return true;
          const rooms = Array.isArray(b.rooms) ? b.rooms : [];
          return rooms.some((room) => matchRoom(room, b, normalized, activeDateKey) !== null);
        })
      : buildings;

    const sorted = [...filtered].sort((a, b) => {
      if (viewMode !== 'all') {
        const rankDiff = STATUS_RANK[a.status] - STATUS_RANK[b.status];
        if (rankDiff !== 0) return rankDiff;
      }
      return a.name.localeCompare(b.name);
    });

    if (normalized) {
      // Flat list while searching — no pinned favorites section.
      return { favoriteBuildings: [] as BuildingEntry[], otherBuildings: sorted };
    }

    const favs: BuildingEntry[] = [];
    const rest: BuildingEntry[] = [];
    for (const building of sorted) {
      if (favoriteSet.has(buildingFavKey(building.code))) favs.push(building);
      else rest.push(building);
    }
    return { favoriteBuildings: favs, otherBuildings: rest };
  }, [buildings, normalizedQuery, activeDateKey, viewMode, favoriteSet]);

  const needNonBuildingPlaceSearch =
    searching && (!hasSidePanel || (favoriteBuildings.length === 0 && otherBuildings.length === 0));

  const matchingPlaces = useMemo(() => {
    if (!needNonBuildingPlaceSearch) return [];
    return [
      ...dining.map((place) => ({ ...place, kind: 'dining' as const })),
      ...parking.map((place) => ({ ...place, kind: 'parking' as const })),
    ].filter((place) => placeMatchesSearch(place.name, normalizedQuery))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [dining, parking, normalizedQuery, needNonBuildingPlaceSearch]);
  const visiblePlaces = hasSidePanel ? [] : matchingPlaces;
  const matchingResidences = useMemo(
    () =>
      needNonBuildingPlaceSearch
        ? RESIDENCE_HALLS.filter((hall) => normalizeSearchText(hall.name).includes(normalizedQuery))
        : [],
    [needNonBuildingPlaceSearch, normalizedQuery],
  );
  const visibleResidences = hasSidePanel ? [] : matchingResidences;
  const matchingMapBuildings = useMemo(
    () => (needNonBuildingPlaceSearch ? searchMapBuildings(normalizedQuery, buildings, dining, parking) : []),
    [needNonBuildingPlaceSearch, normalizedQuery, buildings, dining, parking],
  );
  const visibleMapBuildings = hasSidePanel ? [] : matchingMapBuildings;
  const hasMatchingPlace = matchingPlaces.length > 0 || matchingResidences.length > 0 || matchingMapBuildings.length > 0;

  const openBuilding = useCallback((code: string) => {
    playSelectionHaptic();
    select({ kind: 'building', id: code });
  }, [select]);

  const onToggleFavorite = useCallback((code: string) => {
    playToggleHaptic();
    toggleFavorite(buildingFavKey(code));
  }, [toggleFavorite]);

  const isEmpty = favoriteBuildings.length === 0 && otherBuildings.length === 0 &&
    visiblePlaces.length === 0 && visibleResidences.length === 0 && visibleMapBuildings.length === 0;

  // Campus-closed empty state (legacy Sidebar.js:2858-2876): in Now mode,
  // when campus is closed and nothing is open, replace the list with the
  // turtle banner + live countdown to doors-open.
  const nothingOpen = useMemo(
    () => buildings.length === 0 || buildings.every((b) => (b.availableRooms ?? 0) === 0),
    [buildings],
  );
  const closedSnapshot = !searching && campusClosed &&
    libcalStatus === 'ready' && dayFetchStatus === 'ready' &&
    (isEmpty || nothingOpen) ? campusClosed : null;
  const isCampusClosedView = closedSnapshot !== null;

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (el) el.scrollTop = 0;
    const rafId = window.requestAnimationFrame(syncScrolled);
    return () => window.cancelAnimationFrame(rafId);
  }, [viewMode, normalizedQuery, isCampusClosedView, syncScrolled]);

  const {
    openOtherBuildings,
    closedOtherBuildings,
    totalBuildingsCount,
    availabilitySummary,
  } = useMemo(() => {
    const groupUnavailable = !searching && viewMode !== 'all';
    const openOther = groupUnavailable
      ? otherBuildings.filter((b) => b.status !== 'unavailable')
      : otherBuildings;
    const closedOther = groupUnavailable
      ? otherBuildings.filter((b) => b.status === 'unavailable')
      : [];
    const total = favoriteBuildings.length + otherBuildings.length;
    let openCount = 0;
    for (const b of favoriteBuildings) {
      if (b.status === 'available') openCount++;
    }
    for (const b of otherBuildings) {
      if (b.status === 'available') openCount++;
    }
    const summary =
      viewMode === 'all'
        ? `${total} ${total === 1 ? 'building' : 'buildings'}`
        : `${openCount} open · ${total} total`;
    return {
      openOtherBuildings: openOther,
      closedOtherBuildings: closedOther,
      totalBuildingsCount: total,
      availabilitySummary: summary,
    };
  }, [searching, viewMode, favoriteBuildings, otherBuildings]);

  if (loadingStatus === 'idle' || loadingStatus === 'loading') {
    return (
      <div className="min-h-0 flex-1 space-y-1 overflow-hidden px-4 pb-4 pt-4 sm:px-5" aria-busy="true">
        {Array.from({ length: SKELETON_ROWS }, (_, i) => (
          <div key={i} className="flex items-center gap-3 rounded-lg px-3 py-3">
            <Skeleton className="size-9 shrink-0 rounded-md" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <Skeleton className="h-3.5 w-3/5 rounded-md" />
              <Skeleton className="h-3 w-2/5 rounded-md" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  const autoExpandClosed = openOtherBuildings.length + favoriteBuildings.length < 4;
  const closedExpanded = closedExpandedOverride ?? autoExpandClosed;

  const showFreshnessFooter = viewMode === 'now' && dayFetchStatus === 'ready' && typeof dayFetchUpdatedAt === 'number';
  const checkedTime = showFreshnessFooter ? CHECKED_TIME_FORMATTER.format(dayFetchUpdatedAt) : '';

  return (
    <div
      ref={scrollContainerRef}
      onScroll={syncScrolled}
      className={cn('rooms-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-2 sm:px-2.5 sm:pb-4', hasSidePanel ? 'px-2' : 'px-3', isLandscapeSidePanel && '!px-2 !pt-1')}
    >
      <div ref={scrollContentRef}>
      {libcalStatus === 'error' && (
        <div role="status" className="mb-3 flex items-center gap-3 rounded-[12px] border border-status-opening-soon/30 bg-status-opening-soon/10 px-3 py-2.5 text-xs text-foreground">
          <p className="min-w-0 flex-1">Library study-room counts are temporarily unavailable.</p>
          <button type="button" onClick={retryLibCal} className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-full px-2.5 font-semibold text-primary hover:bg-primary/10">
            <RefreshCw className="size-3.5" strokeWidth={1.8} /> Retry
          </button>
        </div>
      )}
      {closedSnapshot ? (
        <div className="px-1.5 py-5">
          <div className="apple-glass-card rounded-[16px] p-5 text-center">
            <div className="apple-recessed mx-auto flex size-11 items-center justify-center rounded-[12px] text-2xl" aria-hidden>
              🐢
            </div>
            <p className="mac-title3 mt-3 text-foreground">{closedSnapshot.message}</p>
            <p className="mac-callout mt-1 text-muted-foreground">
              Regular classroom hours have ended{' '}
              {closedSnapshot.isHoliday
                ? 'for the holiday'
                : closedSnapshot.isWeekend
                  ? 'for the weekend'
                  : 'for the night'}
            </p>
            <div className="apple-recessed mt-4 flex flex-col items-center rounded-[12px] px-4 py-3">
              <span className="text-[22px] font-semibold leading-[26px] tracking-[-0.02em] tabular-nums text-foreground">
                {closedSnapshot.countdown}
              </span>
              <span className="mac-subhead mt-1 text-muted-foreground">
                until regular classroom hours {closedSnapshot.opensLabel}
              </span>
            </div>
            <p className="mac-subhead mt-3.5 text-muted-foreground/85">
              Switch to Schedule or All Rooms to keep browsing
            </p>
          </div>
        </div>
      ) : isEmpty ? (
        <div className="px-4 py-10 text-center">
          <p className="mac-headline text-foreground">
            {hasMatchingPlace ? 'Place found' : searching ? 'No places or rooms match' : 'No buildings to show'}
          </p>
          <p className="mac-callout mt-1 text-muted-foreground">
            {hasMatchingPlace
              ? 'Open the search field above to choose the matching place.'
              : searching
                ? `Nothing found for “${searchQuery.trim()}”. Try a different name or room number.`
                : 'Building data will appear here once it loads.'}
          </p>
        </div>
      ) : (
        <>
          {visiblePlaces.length > 0 && (
            <section className="mb-3">
              <h2 className="mac-section-header px-2.5 pb-1.5 pt-1 text-muted-foreground">
                Dining & parking
              </h2>
              <div className="space-y-0.5">
                {visiblePlaces.map((place) => {
                  const Icon = place.kind === 'dining' ? UtensilsCrossed : CarFront;
                  return (
                    <button
                      key={`${place.kind}:${place.id}`}
                      type="button"
                      onClick={() => {
                        playSelectionHaptic();
                        select({ kind: place.kind, id: place.id });
                      }}
                      aria-label={`Open ${place.name}. ${place.kind === 'dining' ? 'Dining' : 'Parking'}. ${place.statusText}`}
                      className="group flex w-full min-h-13 items-center gap-2.5 rounded-[10px] px-2.5 py-2.5 text-left transition-colors hover:bg-foreground/[0.045] dark:hover:bg-white/[0.065] focus-visible:outline-2 focus-visible:outline-primary"
                    >
                      <span className="apple-recessed flex size-9 shrink-0 items-center justify-center rounded-[10px] text-muted-foreground">
                        <Icon className="size-4" strokeWidth={1.75} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13.5px] font-semibold text-foreground">{place.name}</span>
                        <span className="mt-0.5 block truncate text-[11px] tabular-nums text-muted-foreground">
                          {place.kind === 'dining' ? 'Dining' : 'Parking'} · {place.statusText}
                        </span>
                      </span>
                      <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/45 transition-transform group-hover:translate-x-0.5" strokeWidth={2.0} aria-hidden />
                    </button>
                  );
                })}
              </div>
            </section>
          )}
          {visibleResidences.length > 0 && (
            <section className="mb-3">
              <h2 className="mac-section-header px-2.5 pb-1.5 pt-1 text-muted-foreground">
                Residence halls
              </h2>
              <div className="space-y-0.5">
                {visibleResidences.map((hall) => (
                  <button
                    key={hall.id}
                    type="button"
                    onClick={() => {
                      playSelectionHaptic();
                      select({ kind: 'residence', id: hall.id });
                    }}
                    aria-label={`Open ${hall.name}. ${hall.community} Community residence hall`}
                    className="group flex w-full min-h-13 items-center gap-2.5 rounded-[10px] px-2.5 py-2.5 text-left transition-colors hover:bg-foreground/[0.045] dark:hover:bg-white/[0.065] focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    <span className="apple-recessed flex size-9 shrink-0 items-center justify-center rounded-[10px] text-muted-foreground">
                      <House className="size-4" strokeWidth={1.75} aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13.5px] font-semibold text-foreground">{hall.name}</span>
                      <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">{hall.community} Community · Residence hall</span>
                    </span>
                    <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/45 transition-transform group-hover:translate-x-0.5" strokeWidth={2.0} aria-hidden />
                  </button>
                ))}
              </div>
            </section>
          )}
          {visibleMapBuildings.length > 0 && (
            <section className="mb-3">
              <h2 className="mac-section-header px-2.5 pb-1.5 pt-1 text-muted-foreground">
                On the map
              </h2>
              <div className="space-y-0.5">
                {visibleMapBuildings.map((place) => (
                  <button
                    key={place.id}
                    type="button"
                    onClick={() => {
                      playSelectionHaptic();
                      select({ kind: 'map-building', id: place.id });
                    }}
                    aria-label={`Open ${place.name} on the 3D map`}
                    className="group flex w-full min-h-13 items-center gap-2.5 rounded-[10px] px-2.5 py-2.5 text-left transition-colors hover:bg-foreground/[0.045] dark:hover:bg-white/[0.065] focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    <span className="apple-recessed flex size-9 shrink-0 items-center justify-center rounded-[10px] text-muted-foreground">
                      <Building2 className="size-4" strokeWidth={1.75} aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13.5px] font-semibold text-foreground">{place.name}</span>
                      <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                        {place.id === 'way/980371045' ? 'Athletics venue' : '3D campus building'}
                        {place.code ? ` · ${place.code}` : ''}
                      </span>
                    </span>
                    <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/45 transition-transform group-hover:translate-x-0.5" strokeWidth={2.0} aria-hidden />
                  </button>
                ))}
              </div>
            </section>
          )}
          {totalBuildingsCount > 0 && (
            <div className="flex items-center justify-between px-2 pb-1.5 pt-1.5">
              <h2 className="mac-section-header text-muted-foreground">Buildings</h2>
              <span className="mac-subhead font-medium tabular-nums text-muted-foreground/80">
                {availabilitySummary}
              </span>
            </div>
          )}
          {favoriteBuildings.length > 0 && (
            <section
              className={cn(
                'mb-2.5',
                (openOtherBuildings.length > 0 || closedOtherBuildings.length > 0) && 'apple-hairline border-b pb-2.5',
              )}
            >
              <p className="mac-section-header flex items-center gap-1.5 px-2 pb-1 pt-0.5 text-muted-foreground">
                <Star className="size-3 fill-current text-status-opening-soon" strokeWidth={1.75} aria-hidden />
                <span>Favorites</span>
              </p>
              <div className="space-y-0.5">
                {favoriteBuildings.map((building) => (
                  <BuildingRow
                    key={`fav-${building.code}`}
                    code={building.code}
                    name={building.name}
                    status={building.status}
                    hasDataIssue={Boolean(building.dataIssue)}
                    isFavorite
                    mobileTouch={!hasSidePanel}
                    roomCountLabel={buildingCountLabel(building, viewMode)}
                    onOpen={openBuilding}
                    onToggleFavorite={onToggleFavorite}
                  />
                ))}
              </div>
            </section>
          )}
          <div className="space-y-0.5">
            {openOtherBuildings.map((building) => (
              <BuildingRow
                key={building.code}
                code={building.code}
                name={building.name}
                status={building.status}
                hasDataIssue={Boolean(building.dataIssue)}
                mobileTouch={!hasSidePanel}
                isFavorite={favoriteSet.has(buildingFavKey(building.code))}
                roomCountLabel={buildingCountLabel(building, viewMode)}
                onOpen={openBuilding}
                onToggleFavorite={onToggleFavorite}
              />
            ))}
          </div>
          {closedOtherBuildings.length > 0 && (
            <section className="mt-2.5">
              <button
                type="button"
                onClick={() => setClosedExpandedOverride(!closedExpanded)}
                aria-expanded={closedExpanded}
                className={cn(
                  'mac-section-header flex w-full items-center justify-between rounded-[10px] px-2 text-muted-foreground/85 transition-colors hover:bg-foreground/[0.04] hover:text-foreground',
                  !hasSidePanel ? 'min-h-[42px] py-2.5' : 'py-1.5',
                )}
              >
                <span className="tabular-nums">Unavailable · {closedOtherBuildings.length}</span>
                <ChevronDown className={cn('size-3.5 transition-transform duration-200', closedExpanded && 'rotate-180')} strokeWidth={1.8} aria-hidden />
              </button>
              <AnimatePresence initial={false}>
                {closedExpanded && (
                  <motion.div
                    key="unavailable-buildings"
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={APPLE_SPRING_GENTLE}
                    className="-mx-0.5 overflow-hidden px-0.5 pb-0.5"
                  >
                    <div className="mt-0.5 space-y-0.5">
                      {closedOtherBuildings.map((building) => (
                        <BuildingRow
                          key={building.code}
                          code={building.code}
                          name={building.name}
                          status={building.status}
                          hasDataIssue={Boolean(building.dataIssue)}
                          compact
                          mobileTouch={!hasSidePanel}
                          isFavorite={favoriteSet.has(buildingFavKey(building.code))}
                          roomCountLabel={buildingCountLabel(building, viewMode)}
                          onOpen={openBuilding}
                          onToggleFavorite={onToggleFavorite}
                        />
                      ))}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </section>
          )}
          {showFreshnessFooter && (
            <div className="mt-3 flex items-center justify-center gap-1.5 px-2.5 pt-1 text-[11px] text-muted-foreground/75">
              <span>Checked <time className="tabular-nums" dateTime={new Date(dayFetchUpdatedAt!).toISOString()}>{checkedTime}</time></span>
              <span aria-hidden>·</span>
              <button
                type="button"
                onClick={refreshDayData}
                aria-label="Refresh classroom availability"
                className="inline-flex items-center gap-1 font-medium text-primary/85 transition-colors hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                <RefreshCw className="size-2.5" strokeWidth={1.8} aria-hidden />
                Refresh
              </button>
            </div>
          )}
        </>
      )}
      </div>
    </div>
  );
});
