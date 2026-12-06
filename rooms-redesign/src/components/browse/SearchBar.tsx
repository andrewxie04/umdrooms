// browse/SearchBar.tsx — grouped search across buildings, rooms, classes,
// dining, parking, and residence halls. Keyboard navigable (arrows / enter / esc).
// Writes the raw query to the store so BuildingList can react to it too.

import { memo, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Building2, CarFront, Clock3, DoorOpen, House, Search, UtensilsCrossed, X } from 'lucide-react';
import { APPLE_SPRING_QUICK } from '@/lib/motion';
import { useCampusStore } from '@/lib/store';
import { useExpandMobileSheet } from '@/components/shell/MobileSheetContext';
import { cn } from '@/lib/utils';
import { playSelectionHaptic } from '@/lib/haptics.js';
import { useMediaQuery } from '@/components/shell/useMediaQuery';
import { RESIDENCE_HALLS, type ResidenceHall } from '@/lib/residenceHalls';
import type { MapBuildingPlace } from '@/lib/mapPlaces';
import { LANDSCAPE_SIDE_QUERY, SIDE_PANEL_QUERY } from '@/components/shell/layout';
import type { BuildingEntry, DiningHall, ParkingLot, RoomEntry } from '@/types/campus';
import {
  STATUS_DOT_CLASS,
  buildingMatchesQuery,
  matchRoom,
  normalizeSearchText,
  placeMatchesSearch,
  roomSelectionId,
  searchMapBuildings,
} from './utils';

const MAX_BUILDING_RESULTS = 6;
const MAX_ROOM_RESULTS = 8;
const MAX_PLACE_RESULTS = 6;
const MAX_MAP_RESULTS = 6;
const EMPTY_BUILDINGS: BuildingEntry[] = [];
const EMPTY_DINING: DiningHall[] = [];
const EMPTY_PARKING: ParkingLot[] = [];

interface BuildingResult {
  type: 'building';
  building: BuildingEntry;
}
interface RoomResult {
  type: 'room';
  building: BuildingEntry;
  room: RoomEntry;
  matchedEventName: string | null;
}
interface PlaceResult {
  type: 'dining' | 'parking';
  place: DiningHall | ParkingLot;
}
interface ResidenceResult {
  type: 'residence';
  hall: ResidenceHall;
}
interface MapBuildingResult {
  type: 'map-building';
  place: MapBuildingPlace;
}
type SearchResult = BuildingResult | RoomResult | PlaceResult | ResidenceResult | MapBuildingResult;

function resultKey(result: SearchResult): string {
  if (result.type === 'building') return `b:${result.building.code}`;
  if (result.type === 'room') return `r:${result.building.code}/${result.room.id}`;
  if (result.type === 'residence') return `h:${result.hall.id}`;
  if (result.type === 'map-building') return `m:${result.place.id}`;
  return `${result.type}:${result.place.id}`;
}

function placeResultRank(placeName: string, query: string): number {
  const name = normalizeSearchText(placeName);
  if (name === query) return 0;
  if (name.startsWith(query)) return 1;
  return 2;
}

function roomResultRank(roomName: string, matchedEventName: string | null, query: string): number {
  const name = normalizeSearchText(roomName);
  if (name === query) return 0;
  if (name.startsWith(query)) return 1;
  if (name.includes(query)) return 2;
  return matchedEventName ? 4 : 3;
}

function isApplePlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
}

export const SearchBar = memo(function SearchBar() {
  const isLandscapeSidePanel = useMediaQuery(LANDSCAPE_SIDE_QUERY);
  const hasSidePanel = useMediaQuery(SIDE_PANEL_QUERY);
  const compactDesktop = hasSidePanel && !isLandscapeSidePanel;
  const isCoarsePointer = useMediaQuery('(pointer: coarse)');
  const buildings = useCampusStore((s) => (s.searchQuery.trim() ? s.buildings : EMPTY_BUILDINGS));
  const dining = useCampusStore((s) => (s.searchQuery.trim() ? s.dining : EMPTY_DINING));
  const parking = useCampusStore((s) => (s.searchQuery.trim() ? s.parking : EMPTY_PARKING));
  const loadingStatus = useCampusStore((s) => s.loading.status);
  const viewMode = useCampusStore((s) => (s.searchQuery.trim() ? s.viewMode : 'now'));
  const searchQuery = useCampusStore((s) => s.searchQuery);
  const setSearchQuery = useCampusStore((s) => s.setSearchQuery);
  const activeDateKey = useCampusStore((s) => (s.searchQuery.trim() ? s.activeDateKey : ''));
  const select = useCampusStore((s) => s.select);
  const expandMobileSheet = useExpandMobileSheet();

  const [open, setOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const [keyboardNav, setKeyboardNav] = useState(false);
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [activeResult, setActiveResult] = useState({ query: deferredSearchQuery, index: 0 });
  const rawActiveIndex = activeResult.query === deferredSearchQuery ? activeResult.index : 0;
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const ready = loadingStatus === 'ready';

  const {
    buildingResults,
    residenceResults,
    placeResults,
    mapResults,
    roomResults,
    flatResults,
    resultIndexMap,
  } = useMemo(() => {
    const normalized = normalizeSearchText(deferredSearchQuery);
    if (!normalized || !ready) {
      return {
        buildingResults: [] as BuildingResult[],
        residenceResults: [] as ResidenceResult[],
        placeResults: [] as PlaceResult[],
        mapResults: [] as MapBuildingResult[],
        roomResults: [] as RoomResult[],
        flatResults: [] as SearchResult[],
        resultIndexMap: new Map<SearchResult, number>(),
      };
    }

    const bResults: BuildingResult[] = [];
    const hResults: { item: ResidenceResult; exact: number }[] = [];
    const pResults: { item: PlaceResult; rank: number }[] = [];
    const mResults: MapBuildingResult[] = hasSidePanel
      ? searchMapBuildings(normalized, buildings, dining, parking)
          .slice(0, MAX_MAP_RESULTS)
          .map((place) => ({ type: 'map-building', place }))
      : [];
    const rResults: { item: RoomResult; rank: number }[] = [];

    for (const building of buildings) {
      if (hasSidePanel && bResults.length < MAX_BUILDING_RESULTS && buildingMatchesQuery(building, normalized)) {
        bResults.push({ type: 'building', building });
      }
      const rooms = Array.isArray(building.rooms) ? building.rooms : [];
      for (const room of rooms) {
        const matched = matchRoom(room, building, normalized, activeDateKey);
        if (matched) {
          rResults.push({
            item: {
              type: 'room',
              building,
              room,
              matchedEventName: matched.matchedEventName,
            },
            rank: roomResultRank(room.name, matched.matchedEventName, normalized),
          });
        }
      }
    }

    if (hasSidePanel) {
      for (const place of dining) {
        if (placeMatchesSearch(place.name, normalized)) {
          pResults.push({ item: { type: 'dining', place }, rank: placeResultRank(place.name, normalized) });
        }
      }
      for (const place of parking) {
        if (placeMatchesSearch(place.name, normalized)) {
          pResults.push({ item: { type: 'parking', place }, rank: placeResultRank(place.name, normalized) });
        }
      }
      for (const hall of RESIDENCE_HALLS) {
        const normHall = normalizeSearchText(hall.name);
        if (normHall.includes(normalized)) {
          hResults.push({ item: { type: 'residence', hall }, exact: Number(normHall !== normalized) });
        }
      }
      hResults.sort((a, b) => a.exact - b.exact || a.item.hall.name.localeCompare(b.item.hall.name));
      hResults.length = Math.min(hResults.length, MAX_PLACE_RESULTS);
      pResults.sort((a, b) => a.rank - b.rank || a.item.place.name.localeCompare(b.item.place.name));
      pResults.length = Math.min(pResults.length, MAX_PLACE_RESULTS);
    }

    // A direct room-number match must not disappear behind earlier class
    // section-code matches when the suggestion list reaches its limit.
    rResults.sort((a, b) => a.rank - b.rank);
    rResults.length = Math.min(rResults.length, MAX_ROOM_RESULTS);

    const suggestedResidences = hResults.map((entry) => entry.item);
    const suggestedPlaces = pResults.map((entry) => entry.item);
    const finalRooms = rResults.map((entry) => entry.item);
    const flat = [
      ...bResults,
      ...suggestedResidences,
      ...suggestedPlaces,
      ...mResults,
      ...finalRooms,
    ] as SearchResult[];
    const indexMap = new Map<SearchResult, number>();
    for (let i = 0; i < flat.length; i++) indexMap.set(flat[i], i);

    return {
      buildingResults: bResults,
      residenceResults: suggestedResidences,
      placeResults: suggestedPlaces,
      mapResults: mResults,
      roomResults: finalRooms,
      flatResults: flat,
      resultIndexMap: indexMap,
    };
  }, [buildings, dining, parking, deferredSearchQuery, activeDateKey, ready, hasSidePanel]);

  const activeIndex = flatResults.length > 0 ? Math.min(rawActiveIndex, flatResults.length - 1) : 0;
  const setActiveIndex = (next: number | ((previous: number) => number)) => {
    setActiveResult({
      query: deferredSearchQuery,
      index: typeof next === 'function' ? next(activeIndex) : next,
    });
  };
  const showActiveHighlight = !isCoarsePointer || keyboardNav;

  // Spotlight-grade global shortcut: Cmd/Ctrl+K or bare '/' (outside text inputs).
  useEffect(() => {
    const onGlobalKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !ready) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"], dialog[open]')) return;
      const isCmdOrCtrlK =
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        event.key.toLowerCase() === 'k';
      const target = event.target;
      const inEditable =
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT');
      const isBareSlash =
        event.key === '/' &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !inEditable;

      if (!isCmdOrCtrlK && !isBareSlash) return;

      event.preventDefault();
      const focusAndSelect = () => {
        const input = inputRef.current;
        if (!input || input.disabled) return;
        input.focus();
        input.select();
        setOpen(true);
        expandMobileSheet();
      };
      if (useCampusStore.getState().browsePanelHidden) {
        useCampusStore.getState().setBrowsePanelHidden(false);
        requestAnimationFrame(focusAndSelect);
        return;
      }
      focusAndSelect();
    };
    document.addEventListener('keydown', onGlobalKeyDown);
    return () => document.removeEventListener('keydown', onGlobalKeyDown);
  }, [ready, expandMobileSheet]);

  // Close the dropdown on outside pointer down.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  // Keep the highlighted row visible while arrow-navigating.
  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>(`[data-result-index="${activeIndex}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  function activate(result: SearchResult) {
    playSelectionHaptic();
    if (result.type === 'building') {
      const { building } = result;
      select({ kind: 'building', id: building.code });
    } else if (result.type === 'room') {
      const { building, room } = result;
      select({ kind: 'room', id: roomSelectionId(building.code, room.id) });
    } else if (result.type === 'residence') {
      select({ kind: 'residence', id: result.hall.id });
    } else if (result.type === 'map-building') {
      select({ kind: 'map-building', id: result.place.id });
    } else {
      select({ kind: result.type, id: result.place.id });
    }
    setOpen(false);
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!open && flatResults.length > 0) {
        setOpen(true);
        setKeyboardNav(true);
        return;
      }
      if (flatResults.length === 0) return;
      event.preventDefault();
      setKeyboardNav(true);
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      setActiveIndex((prev) => (prev + delta + flatResults.length) % flatResults.length);
      return;
    }
    if (event.key === 'Enter') {
      if (open && flatResults[activeIndex]) {
        event.preventDefault();
        activate(flatResults[activeIndex]);
      }
      return;
    }
    if (event.key === 'Escape') {
      if (showDropdown) {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
      } else if (searchQuery) {
        event.preventDefault();
        event.stopPropagation();
        setSearchQuery('');
      }
    }
  }

  const showDropdown = open && ready && normalizeSearchText(searchQuery).length > 0
    && (hasSidePanel || flatResults.length > 0);
  const showShortcutBadge = ready && compactDesktop && !searchQuery && !focused;
  const shortcutLabel = isApplePlatform() ? '⌘K' : 'Ctrl K';

  return (
    <div ref={rootRef} className={cn('relative shrink-0 px-3 pt-1.5 sm:px-3.5', !hasSidePanel && '!px-4 !pt-1.5', isLandscapeSidePanel && '!px-3 !pt-1.5')}>
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search
            className={cn(
              'pointer-events-none absolute top-1/2 -translate-y-1/2 text-muted-foreground',
              hasSidePanel ? 'left-3 size-3.5' : 'left-3.5 size-4',
            )}
            strokeWidth={1.85}
          />
          <input
            ref={inputRef}
            type="text"
            value={searchQuery}
            disabled={!ready}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setOpen(true);
              setKeyboardNav(false);
              expandMobileSheet();
            }}
            onFocus={() => {
              setFocused(true);
              setOpen(true);
              expandMobileSheet();
            }}
            onBlur={() => {
              setFocused(false);
            }}
            onKeyDown={onKeyDown}
            placeholder={ready ? 'Places, rooms, classes…' : 'Loading campus…'}
            aria-label="Search campus places, rooms, and classes"
            role="combobox"
            aria-expanded={showDropdown}
            aria-controls="rooms-search-results"
            aria-activedescendant={
              showDropdown && showActiveHighlight && flatResults[activeIndex] ? `search-result-${activeIndex}` : undefined
            }
            className={cn(
              'apple-recessed w-full rounded-full text-foreground outline-none transition-[border-color,box-shadow] placeholder:text-muted-foreground/80 focus:ring-2 focus:ring-primary/30 disabled:cursor-not-allowed disabled:opacity-60',
              hasSidePanel ? 'pl-8' : 'pl-9',
              compactDesktop
                ? 'h-[30px] text-[13px] leading-[16px] tracking-[-0.006em]'
                : hasSidePanel ? 'h-9 text-base' : 'h-10 text-base',
              showShortcutBadge ? 'pr-14' : hasSidePanel ? 'pr-9' : 'pr-10',
            )}
          />
          {showShortcutBadge && (
            <kbd
              aria-hidden
              className="pointer-events-none absolute right-2 top-1/2 hidden -translate-y-1/2 items-center rounded-[5px] border border-black/[0.08] bg-black/[0.045] px-1.5 py-[1px] font-sans text-[10.5px] font-medium leading-[14px] tracking-[0.01em] text-muted-foreground/75 dark:border-white/[0.11] dark:bg-white/[0.07] sm:inline-flex"
            >
              {shortcutLabel}
            </kbd>
          )}
          {searchQuery && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                setSearchQuery('');
                setOpen(false);
                setKeyboardNav(false);
                inputRef.current?.focus();
              }}
              className={cn(
                'group absolute top-1/2 inline-flex -translate-y-1/2 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-primary',
                compactDesktop ? 'right-1 size-7' : 'right-0.5 size-9',
              )}
            >
              <span className="inline-flex size-4 items-center justify-center rounded-full bg-foreground/25 text-background transition-colors group-hover:bg-foreground/40">
                <X className="size-2.5" strokeWidth={2.5} aria-hidden />
              </span>
            </button>
          )}
        </div>
        {!hasSidePanel && (focused || searchQuery) && (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setSearchQuery('');
              setOpen(false);
              setFocused(false);
              setKeyboardNav(false);
              inputRef.current?.blur();
            }}
            className="shrink-0 px-1 py-1.5 text-[15px] font-normal text-primary transition-opacity active:opacity-65"
          >
            Cancel
          </button>
        )}
      </div>

      <AnimatePresence>
        {showDropdown && (
          <motion.div
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={APPLE_SPRING_QUICK}
            className={cn(
              'apple-glass-hud absolute inset-x-3 top-full z-30 mt-2 flex max-h-[min(20rem,calc(100dvh-9.5rem))] flex-col overflow-hidden rounded-[16px] sm:inset-x-3.5',
              isLandscapeSidePanel && '!inset-x-3 !max-h-[calc(100dvh-9.5rem)]',
            )}
          >
            <div
              id="rooms-search-results"
              role="listbox"
              ref={listRef}
              className="rooms-scroll min-h-0 flex-1 overflow-y-auto p-[5px]"
            >
              {flatResults.length === 0 && (
                <p className="mac-callout px-3 py-6 text-center text-muted-foreground">
                  No matches for “{searchQuery.trim()}”
                </p>
              )}

              {buildingResults.length > 0 && (
                <div className="mb-1">
                  <p className="mac-section-header px-2.5 pb-1 pt-1.5 text-muted-foreground">
                    Buildings
                  </p>
                  {buildingResults.map((result) => {
                    const index = resultIndexMap.get(result) ?? -1;
                    const isActive = showActiveHighlight && index === activeIndex;
                    const countText =
                      viewMode === 'all'
                        ? `${result.building.code} · ${result.building.totalRooms}`
                        : result.building.dataIssue
                          ? result.building.code
                          : `${result.building.code} · ${result.building.availableRooms}/${result.building.totalRooms}`;
                    return (
                      <button
                        key={resultKey(result)}
                        id={`search-result-${index}`}
                        data-result-index={index}
                        role="option"
                        aria-selected={isActive}
                        onPointerEnter={(e) => {
                          if (e.pointerType !== 'touch') {
                            setKeyboardNav(false);
                            setActiveIndex(index);
                          }
                        }}
                        onClick={() => activate(result)}
                        className={cn(
                          'flex w-full items-center gap-2.5 rounded-[10px] px-2.5 text-left transition-colors',
                          hasSidePanel ? 'py-[7px] text-[13px] leading-[16px]' : 'min-h-[44px] py-2 text-[14.5px] leading-[18px]',
                          isActive
                            ? 'bg-primary text-primary-foreground'
                            : 'text-foreground active:bg-foreground/[0.06] dark:active:bg-white/[0.08]',
                        )}
                      >
                        <Building2
                          className={cn(
                            'size-4 shrink-0 transition-colors',
                            isActive ? 'text-primary-foreground' : 'text-muted-foreground',
                          )}
                          strokeWidth={1.75}
                        />
                        <span className="min-w-0 flex-1 truncate font-medium">{result.building.name}</span>
                        <span className="flex shrink-0 items-center gap-1.5">
                          <span
                            aria-hidden
                            className={cn(
                              'size-1.5 rounded-full',
                              isActive ? 'bg-primary-foreground/90' : STATUS_DOT_CLASS[result.building.status],
                            )}
                          />
                          <span
                            className={cn(
                              'text-xs tabular-nums transition-colors',
                              isActive ? 'text-primary-foreground/85' : 'text-muted-foreground',
                            )}
                          >
                            {countText}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {residenceResults.length > 0 && (
                <div className="mb-1">
                  <p className="mac-section-header px-2.5 pb-1 pt-1.5 text-muted-foreground">
                    Residence halls
                  </p>
                  {residenceResults.map((result) => {
                    const index = resultIndexMap.get(result) ?? -1;
                    const isActive = showActiveHighlight && index === activeIndex;
                    return (
                      <button
                        key={resultKey(result)}
                        id={`search-result-${index}`}
                        data-result-index={index}
                        role="option"
                        aria-selected={isActive}
                        onPointerEnter={(e) => {
                          if (e.pointerType !== 'touch') {
                            setKeyboardNav(false);
                            setActiveIndex(index);
                          }
                        }}
                        onClick={() => activate(result)}
                        className={cn(
                          'flex w-full items-center gap-2.5 rounded-[10px] px-2.5 text-left transition-colors',
                          hasSidePanel ? 'py-[7px] text-[13px] leading-[16px]' : 'min-h-[44px] py-2 text-[14.5px] leading-[18px]',
                          isActive
                            ? 'bg-primary text-primary-foreground'
                            : 'text-foreground active:bg-foreground/[0.06] dark:active:bg-white/[0.08]',
                        )}
                      >
                        <House
                          className={cn(
                            'size-4 shrink-0 transition-colors',
                            isActive ? 'text-primary-foreground' : 'text-muted-foreground',
                          )}
                          strokeWidth={1.75}
                        />
                        <span className="min-w-0 flex-1 truncate font-medium">{result.hall.name}</span>
                        <span
                          className={cn(
                            'shrink-0 text-xs transition-colors',
                            isActive ? 'text-primary-foreground/85' : 'text-muted-foreground',
                          )}
                        >
                          {result.hall.community}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {placeResults.length > 0 && (
                <div className="mb-1">
                  <p className="mac-section-header px-2.5 pb-1 pt-1.5 text-muted-foreground">
                    Dining & parking
                  </p>
                  {placeResults.map((result) => {
                    const index = resultIndexMap.get(result) ?? -1;
                    const isActive = showActiveHighlight && index === activeIndex;
                    const Icon = result.type === 'dining' ? UtensilsCrossed : CarFront;
                    return (
                      <button
                        key={resultKey(result)}
                        id={`search-result-${index}`}
                        data-result-index={index}
                        role="option"
                        aria-selected={isActive}
                        onPointerEnter={(e) => {
                          if (e.pointerType !== 'touch') {
                            setKeyboardNav(false);
                            setActiveIndex(index);
                          }
                        }}
                        onClick={() => activate(result)}
                        className={cn(
                          'flex w-full items-center gap-2.5 rounded-[10px] px-2.5 text-left transition-colors',
                          hasSidePanel ? 'py-[7px] text-[13px] leading-[16px]' : 'min-h-[44px] py-2 text-[14.5px] leading-[18px]',
                          isActive
                            ? 'bg-primary text-primary-foreground'
                            : 'text-foreground active:bg-foreground/[0.06] dark:active:bg-white/[0.08]',
                        )}
                      >
                        <Icon
                          className={cn(
                            'size-4 shrink-0 transition-colors',
                            isActive ? 'text-primary-foreground' : 'text-muted-foreground',
                          )}
                          strokeWidth={1.75}
                        />
                        <span className="min-w-0 flex-1 truncate font-medium">{result.place.name}</span>
                        <span className="flex shrink-0 items-center gap-1.5">
                          <span
                            aria-hidden
                            className={cn(
                              'size-1.5 rounded-full',
                              isActive ? 'bg-primary-foreground/90' : STATUS_DOT_CLASS[result.place.status],
                            )}
                          />
                          <span
                            className={cn(
                              'text-xs tabular-nums transition-colors',
                              isActive ? 'text-primary-foreground/85' : 'text-muted-foreground',
                            )}
                          >
                            {result.type === 'dining' ? 'Dining' : 'Parking'}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {mapResults.length > 0 && (
                <div className="mb-1">
                  <p className="mac-section-header px-2.5 pb-1 pt-1.5 text-muted-foreground">
                    On the map
                  </p>
                  {mapResults.map((result) => {
                    const index = resultIndexMap.get(result) ?? -1;
                    const isActive = showActiveHighlight && index === activeIndex;
                    return (
                      <button
                        key={resultKey(result)}
                        id={`search-result-${index}`}
                        data-result-index={index}
                        role="option"
                        aria-selected={isActive}
                        onPointerEnter={(e) => {
                          if (e.pointerType !== 'touch') {
                            setKeyboardNav(false);
                            setActiveIndex(index);
                          }
                        }}
                        onClick={() => activate(result)}
                        className={cn(
                          'flex w-full items-center gap-2.5 rounded-[10px] px-2.5 text-left transition-colors',
                          hasSidePanel ? 'py-[7px] text-[13px] leading-[16px]' : 'min-h-[44px] py-2 text-[14.5px] leading-[18px]',
                          isActive
                            ? 'bg-primary text-primary-foreground'
                            : 'text-foreground active:bg-foreground/[0.06] dark:active:bg-white/[0.08]',
                        )}
                      >
                        <Building2
                          className={cn(
                            'size-4 shrink-0 transition-colors',
                            isActive ? 'text-primary-foreground' : 'text-muted-foreground',
                          )}
                          strokeWidth={1.75}
                        />
                        <span className="min-w-0 flex-1 truncate font-medium">{result.place.name}</span>
                        <span
                          className={cn(
                            'shrink-0 text-xs tabular-nums transition-colors',
                            isActive ? 'text-primary-foreground/85' : 'text-muted-foreground',
                          )}
                        >
                          {result.place.code ?? 'Map'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {roomResults.length > 0 && (
                <div>
                  <p className="mac-section-header px-2.5 pb-1 pt-1.5 text-muted-foreground">
                    Rooms
                  </p>
                  {roomResults.map((result) => {
                    const index = resultIndexMap.get(result) ?? -1;
                    const isActive = showActiveHighlight && index === activeIndex;
                    return (
                      <button
                        key={resultKey(result)}
                        id={`search-result-${index}`}
                        data-result-index={index}
                        role="option"
                        aria-selected={isActive}
                        onPointerEnter={(e) => {
                          if (e.pointerType !== 'touch') {
                            setKeyboardNav(false);
                            setActiveIndex(index);
                          }
                        }}
                        onClick={() => activate(result)}
                        className={cn(
                          'flex w-full items-center gap-2.5 rounded-[10px] px-2.5 text-left transition-colors',
                          hasSidePanel ? 'py-[7px] text-[13px] leading-[16px]' : 'min-h-[44px] py-2 text-[14.5px] leading-[18px]',
                          isActive
                            ? 'bg-primary text-primary-foreground'
                            : 'text-foreground active:bg-foreground/[0.06] dark:active:bg-white/[0.08]',
                        )}
                      >
                        <DoorOpen
                          className={cn(
                            'size-4 shrink-0 transition-colors',
                            isActive ? 'text-primary-foreground' : 'text-muted-foreground',
                          )}
                          strokeWidth={1.75}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5 truncate font-medium tabular-nums">
                            <span className="truncate">{result.room.name}</span>
                            <span
                              aria-hidden
                              className={cn(
                                'size-1.5 shrink-0 rounded-full',
                                isActive ? 'bg-primary-foreground/90' : STATUS_DOT_CLASS[result.room.status],
                              )}
                            />
                            <span
                              className={cn(
                                'shrink-0 text-xs font-normal transition-colors',
                                isActive ? 'text-primary-foreground/85' : 'text-muted-foreground',
                              )}
                            >
                              {result.building.code}
                            </span>
                          </span>
                          {result.matchedEventName && (
                            <span
                              className={cn(
                                'mt-0.5 flex items-center gap-1 truncate text-xs transition-colors',
                                isActive ? 'text-primary-foreground/85' : 'text-muted-foreground',
                              )}
                            >
                              <Clock3 className="size-3 shrink-0" strokeWidth={1.85} />
                              {result.matchedEventName}
                            </span>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {flatResults.length > 0 && (
              <div className="apple-hairline hidden shrink-0 items-center justify-between gap-2 border-t px-2.5 py-1.5 text-[10.5px] leading-[13px] text-muted-foreground/85 sm:flex">
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex items-center gap-1">
                    <kbd className="rounded-[4px] border border-black/[0.08] bg-black/[0.045] px-1 font-sans text-[10px] font-medium dark:border-white/[0.11] dark:bg-white/[0.07]">
                      ↑↓
                    </kbd>
                    <span>move</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <kbd className="rounded-[4px] border border-black/[0.08] bg-black/[0.045] px-1 font-sans text-[10px] font-medium dark:border-white/[0.11] dark:bg-white/[0.07]">
                      ↵
                    </kbd>
                    <span>open</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <kbd className="rounded-[4px] border border-black/[0.08] bg-black/[0.045] px-1 font-sans text-[10px] font-medium dark:border-white/[0.11] dark:bg-white/[0.07]">
                      esc
                    </kbd>
                    <span>close</span>
                  </span>
                </div>
                <span className="tabular-nums text-muted-foreground/75">
                  {flatResults.length} result{flatResults.length === 1 ? '' : 's'}
                </span>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
});
