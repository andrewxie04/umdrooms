// shell/AppShell.tsx — responsive application shell around the browse column.
//
//   Wide tablets and desktops: floating left panel (up to 420px, top-left offset, max-height
//             calc(100vh-2rem), rounded-2xl, warm translucent surface, elegant
//             shadow) — the map shows through around it.
//   Short landscape phones: compact scrollable side panel so search and map
//             are usable together.
//   Other portrait screens: map-first vaul bottom sheet with viewport-aware peek /
//             detail / expanded snap points; auto-raises for selections.
//
// Mounted by the integration stage next to <CampusMap/>; reads the campus
// store directly and never calls init() itself. Panel content is provided by
// the integration stage as `children` (the PanelRouter).

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { motion } from 'framer-motion';
import { Drawer, DrawerContent, DrawerTitle } from '@/components/ui/drawer';
import { ChevronDown, ChevronUp, PanelLeftClose, PanelLeftOpen, Search } from 'lucide-react';
import { APPLE_SPRING_GENTLE, APPLE_SPRING_QUICK } from '@/lib/motion';
import { useCampusStore } from '@/lib/store';
import { STATUS_DOT_CLASS, buildingDataIssueLabel, resolveBuildingSelection } from '@/components/browse/utils';
import { getMapBuilding } from '@/lib/mapPlaces';
import { RESIDENCE_HALLS } from '@/lib/residenceHalls';
import { useMediaQuery } from './useMediaQuery';
import { MobileSheetContext } from './MobileSheetContext';
import { LANDSCAPE_SIDE_QUERY, WIDE_SIDE_QUERY, mobileMapPeek, mobileSheetSnapPoints } from './layout';

const MAP_STOP = 0;
const BROWSE_STOP = 1;
const DETAIL_STOP = 2;
const EXPANDED_STOP = 3;
// A full browse sheet leaves too little map visible on short phones. Start
// with the map and let the large bottom cue open search and building results.
const SHORT_PHONE_HEIGHT = 720;

function subscribeViewportHeight(onChange: () => void): () => void {
  window.addEventListener('resize', onChange);
  return () => window.removeEventListener('resize', onChange);
}

function getViewportHeight(): number {
  return window.innerHeight;
}

export default function AppShell({ children }: { children: ReactNode }) {
  const isWideSidePanel = useMediaQuery(WIDE_SIDE_QUERY);
  const isLandscapeSidePanel = useMediaQuery(LANDSCAPE_SIDE_QUERY);
  const selected = useCampusStore((s) => s.selected);
  const browsePanelHidden = useCampusStore((s) => s.browsePanelHidden);
  const setBrowsePanelHidden = useCampusStore((s) => s.setBrowsePanelHidden);
  const legendOpen = useCampusStore((s) => s.legendOpen);
  const favoritesOpen = useCampusStore((s) => s.favoritesOpen);
  const selectedName = useCampusStore((s) => {
    const sel = s.selected;
    if (!sel) return undefined;
    switch (sel.kind) {
      case 'room': {
        const resolved = resolveBuildingSelection(s.buildings, sel);
        return resolved?.room?.name ?? resolved?.building.name;
      }
      case 'building':
        return resolveBuildingSelection(s.buildings, sel)?.building.name;
      case 'dining':
        return s.dining.find((place) => place.id === sel.id)?.name;
      case 'parking':
        return s.parking.find((place) => place.id === sel.id)?.name;
      case 'residence':
        return RESIDENCE_HALLS.find((place) => place.id === sel.id)?.name;
      case 'map-building':
        return getMapBuilding(sel.id)?.name;
    }
  });
  const selectedRoomBuildingName = useCampusStore((s) =>
    s.selected?.kind === 'room'
      ? resolveBuildingSelection(s.buildings, s.selected)?.building.name
      : undefined
  );
  const openBuildingCount = useCampusStore(
    (s) => s.buildings.filter((b) => b.status === 'available').length,
  );
  const selectedBuildingStatus = useCampusStore((s) => {
    const sel = s.selected;
    if (!sel) return undefined;
    if (sel.kind === 'building' || sel.kind === 'room') {
      const resolved = resolveBuildingSelection(s.buildings, sel);
      return resolved?.room?.status ?? resolved?.building.status;
    }
    if (sel.kind === 'dining') return s.dining.find((p) => p.id === sel.id)?.status;
    if (sel.kind === 'parking') return s.parking.find((p) => p.id === sel.id)?.status;
    return undefined;
  });
  const selectedSummary = useCampusStore((s) => {
    const sel = s.selected;
    if (!sel) return undefined;
    if (sel.kind === 'building') {
      const b = resolveBuildingSelection(s.buildings, sel)?.building;
      if (!b) return undefined;
      return buildingDataIssueLabel(b) ?? `${b.availableRooms} of ${b.totalRooms} rooms free`;
    }
    if (sel.kind === 'dining') return s.dining.find((p) => p.id === sel.id)?.statusText;
    if (sel.kind === 'parking') return s.parking.find((p) => p.id === sel.id)?.statusText;
    return undefined;
  });
  // Read the current height during the breakpoint render. A delayed resize
  // effect could mount Vaul with desktop snap points on a newly narrow screen.
  const viewportHeight = useSyncExternalStore(subscribeViewportHeight, getViewportHeight, () => 800);
  const compactDetail = selected != null;
  const briefKind = selected?.kind === 'map-building' ? 'map'
    : selected?.kind === 'residence' ? 'residence' : null;
  const landscapeBriefKind = !legendOpen && !favoritesOpen ? briefKind : null;
  const snapPoints = useMemo(() => [
    mobileMapPeek(viewportHeight),
    ...mobileSheetSnapPoints(viewportHeight, compactDetail, briefKind),
  ], [viewportHeight, compactDetail, briefKind]);
  const [snapIndex, setSnapIndexState] = useState(() =>
    selected ? BROWSE_STOP
      : legendOpen || favoritesOpen ? DETAIL_STOP
        : viewportHeight < SHORT_PHONE_HEIGHT ? MAP_STOP : BROWSE_STOP,
  );
  const snapIndexRef = useRef(snapIndex);
  const returnSnapIndexRef = useRef(BROWSE_STOP);
  const setSnapIndex = (next: number) => {
    snapIndexRef.current = next;
    setSnapIndexState(next);
  };
  const mobileSheetValue = useMemo(() => ({
    expand: () => setSnapIndex(EXPANDED_STOP),
    showMap: () => setSnapIndex(MAP_STOP),
  }), []);
  const setActiveSnapPoint: Dispatch<SetStateAction<number | string | null>> = (next) => {
    const value = typeof next === 'function' ? next(snapPoints[snapIndex]) : next;
    const index = snapPoints.indexOf(Number(value));
    if (index >= 0) setSnapIndex(index);
  };

  const isBrowseMode = !selected && !legendOpen && !favoritesOpen;

  const isSidePanel = isWideSidePanel || isLandscapeSidePanel;

  // Global ⌘\ / Ctrl+\ shortcut to toggle the desktop/landscape sidebar.
  useEffect(() => {
    if (!isSidePanel) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat) return;
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      if (e.key !== '\\' && e.code !== 'Backslash') return;
      const target = e.target;
      if (target instanceof HTMLElement) {
        if (
          target.isContentEditable ||
          target.closest('input, select, textarea, [contenteditable="true"], [contenteditable=""], [role="dialog"], dialog')
        ) {
          return;
        }
      }
      if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
      e.preventDefault();
      const s = useCampusStore.getState();
      s.setBrowsePanelHidden(!s.browsePanelHidden);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isSidePanel]);

  // Give details and secondary panels room, then return to the browse height
  // the user had chosen (peek, middle, or expanded) when they close.
  useEffect(() => useCampusStore.subscribe((state, previous) => {
    const wasPanelOpen = Boolean(previous.selected || previous.legendOpen || previous.favoritesOpen);
    const isPanelOpen = Boolean(state.selected || state.legendOpen || state.favoritesOpen);
    if (!wasPanelOpen && isPanelOpen) {
      returnSnapIndexRef.current = snapIndexRef.current;
      setSnapIndex(state.selected ? BROWSE_STOP : DETAIL_STOP);
    } else if (state.selected && state.selected !== previous.selected) {
      setSnapIndex(BROWSE_STOP);
    } else if (wasPanelOpen && !isPanelOpen) {
      setSnapIndex(returnSnapIndexRef.current);
    }
  }), []);

  if (isSidePanel) {
    return (
      <div className="pointer-events-none fixed inset-0 z-20">
        <motion.button
          type="button"
          whileTap={{ scale: 0.94 }}
          transition={APPLE_SPRING_QUICK}
          onClick={() => setBrowsePanelHidden(!browsePanelHidden)}
          aria-label={browsePanelHidden ? 'Show room browser' : 'Hide room browser'}
          title={browsePanelHidden ? 'Show rooms (⌘\\)' : 'Hide sidebar (⌘\\)'}
          aria-controls="campus-browse-panel"
          aria-expanded={!browsePanelHidden}
          className={browsePanelHidden
            ? 'apple-glass-hud pointer-events-auto absolute z-10 inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[12px] font-medium text-foreground opacity-95 transition-[left,opacity] duration-200 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70'
            : 'apple-glass-hud pointer-events-auto absolute z-10 inline-flex size-8 items-center justify-center rounded-full text-foreground/80 opacity-85 transition-[left,opacity] duration-200 ease-out hover:text-foreground hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70'}
          style={{
            top: isLandscapeSidePanel ? '0.5rem' : '1rem',
            left: browsePanelHidden
              ? isLandscapeSidePanel ? '0.5rem' : '1rem'
              : isLandscapeSidePanel
                ? 'calc(0.5rem + min(340px, 50vw) + 0.5rem)'
                : 'calc(1rem + min(352px, 34vw) + 0.5rem)',
          }}
        >
          {browsePanelHidden ? (
            <>
              <PanelLeftOpen className="size-3.5" strokeWidth={1.7} aria-hidden />
              <span>Rooms</span>
            </>
          ) : (
            <PanelLeftClose className="size-3.5" strokeWidth={1.7} aria-hidden />
          )}
        </motion.button>
        <motion.aside
          id="campus-browse-panel"
          aria-label="Campus availability browser"
          aria-hidden={browsePanelHidden || undefined}
          inert={browsePanelHidden || undefined}
          initial={false}
          animate={{
            x: browsePanelHidden ? -18 : 0,
            opacity: browsePanelHidden ? 0 : 1,
            scale: browsePanelHidden ? 0.985 : 1,
          }}
          transition={APPLE_SPRING_GENTLE}
          className={`${isLandscapeSidePanel
            ? `apple-glass-panel pointer-events-auto absolute left-2 top-2 flex w-[min(340px,50vw)] flex-col overflow-hidden rounded-[22px] ${landscapeBriefKind === 'map'
              ? 'h-[min(275px,calc(100dvh-1rem))]'
              : landscapeBriefKind === 'residence'
                ? 'h-[min(340px,calc(100dvh-1rem))]'
                : 'h-[calc(100dvh-1rem)]'}`
            : `apple-glass-panel pointer-events-auto absolute left-4 top-4 flex ${isBrowseMode ? 'min-h-[min(460px,calc(100dvh-2rem))] ' : ''}max-h-[calc(100dvh-2rem)] w-[min(352px,34vw)] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-[24px]`}${browsePanelHidden ? ' pointer-events-none' : ''}`}
        >
          {children}
        </motion.aside>
      </div>
    );
  }

  return (
    <MobileSheetContext.Provider value={mobileSheetValue}>
      <Drawer
        key={briefKind ? `${briefKind}-detail` : compactDetail ? 'place-detail' : 'campus-browse'}
        open
        modal={false}
        dismissible={false}
        snapPoints={snapPoints}
        activeSnapPoint={snapPoints[snapIndex]}
        setActiveSnapPoint={setActiveSnapPoint}
      >
        <DrawerContent
          aria-describedby={undefined}
          className="mt-0 h-[100dvh] rounded-t-[24px] border-t border-black/[0.08] bg-[#F2F2F7] shadow-[inset_0_0.5px_0_rgba(255,255,255,0.65),0_-10px_36px_rgba(0,0,0,0.18)] data-[vaul-drawer-direction=bottom]:max-h-[100dvh] dark:border-white/[0.12] dark:bg-[#1C1C1E] dark:shadow-[inset_0_0.5px_0_rgba(255,255,255,0.14),0_-14px_44px_rgba(0,0,0,0.62)]"
          handle={
            <div className="relative flex h-7 shrink-0 items-center justify-center px-3">
              <button
                type="button"
                onClick={() => setSnapIndex(snapIndex === MAP_STOP ? BROWSE_STOP : MAP_STOP)}
                aria-label={snapIndex === MAP_STOP ? 'Expand sheet' : 'Collapse sheet'}
                className="flex h-7 w-24 items-center justify-center focus-visible:outline-none"
              >
                <span aria-hidden className="h-[4.5px] w-9 rounded-full bg-black/[0.22] dark:bg-white/[0.30]" />
              </button>
              <button
                type="button"
                onClick={() => setSnapIndex(snapIndex === MAP_STOP ? BROWSE_STOP : MAP_STOP)}
                className="absolute right-3 top-0 inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[12px] font-semibold text-primary transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70"
                aria-label={snapIndex === MAP_STOP
                  ? selected ? `Show details for ${selectedName ?? 'selected place'}` : 'Browse campus places'
                  : 'Explore campus map'}
              >
                {snapIndex === MAP_STOP ? <ChevronUp className="size-3.5" strokeWidth={1.85} /> : <ChevronDown className="size-3.5" strokeWidth={1.85} />}
                {snapIndex === MAP_STOP ? selected ? 'Details' : 'Browse' : 'Map'}
              </button>
            </div>
          }
        >
          <DrawerTitle className="sr-only">Campus availability browser</DrawerTitle>
          {snapIndex === MAP_STOP && (
            <div className="px-4 pb-2 pt-0.5">
              {selected ? (
                <button
                  type="button"
                  onClick={() => setSnapIndex(BROWSE_STOP)}
                  aria-label={`Show details for ${selectedName ?? 'selected place'}`}
                  className="apple-glass-card flex w-full items-center gap-3 rounded-[14px] px-3.5 py-2.5 text-left transition-[background-color,transform] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70"
                >
                  {selectedBuildingStatus && (
                    <span
                      aria-hidden
                      className={`size-2.5 shrink-0 rounded-full ${STATUS_DOT_CLASS[selectedBuildingStatus]}`}
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="mac-title3 truncate text-foreground" title={selectedName}>
                      {selectedName ?? 'Selected place'}
                    </p>
                    <p className="mac-subhead mt-0.5 truncate tabular-nums text-muted-foreground">
                      {selectedRoomBuildingName ?? selectedSummary ?? 'Tap to view details'}
                    </p>
                  </div>
                  <span
                    aria-hidden
                    className="apple-recessed inline-flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground"
                  >
                    <ChevronUp className="size-4" strokeWidth={1.85} />
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setSnapIndex(BROWSE_STOP)}
                  aria-label="Search campus buildings, rooms, and classes"
                  className="apple-recessed flex h-10 w-full items-center gap-2.5 rounded-full px-3.5 text-left transition-[background-color,transform] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70"
                >
                  <Search className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.85} aria-hidden />
                  <span className="min-w-0 flex-1 truncate text-[15px] text-muted-foreground">
                    Search places, rooms, classes…
                  </span>
                  {openBuildingCount > 0 && (
                    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-status-available/[0.14] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-status-available">
                      <span aria-hidden className="size-1.5 rounded-full bg-status-available" />
                      {openBuildingCount} open
                    </span>
                  )}
                </button>
              )}
            </div>
          )}
          {/* Keep local dates and room state when temporarily exploring the map.
              Bound scrolling to the visible sheet, not its translated full height. */}
          <div
            className="flex min-h-0 shrink-0 flex-col overflow-hidden"
            style={{
              display: snapIndex === MAP_STOP ? 'none' : undefined,
              height: `calc(100dvh * ${snapPoints[snapIndex]} - 1.75rem)`,
            }}
          >
            {children}
          </div>
        </DrawerContent>
      </Drawer>
    </MobileSheetContext.Provider>
  );
}
