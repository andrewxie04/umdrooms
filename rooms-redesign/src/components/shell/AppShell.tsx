// shell/AppShell.tsx — responsive application shell around the browse column.
//
//   Wide tablets and desktops: floating left panel (up to 420px, top-left offset, max-height
//             calc(100vh-2rem), rounded-2xl, warm translucent surface, elegant
//             shadow) — the map shows through around it.
//   Short landscape phones: compact scrollable side panel so search and map
//             are usable together.
//   Other portrait screens: map-first native iOS-style bottom sheet with
//             viewport-aware peek / half / full detents; auto-raises for selections.
//
// Mounted by the integration stage next to <CampusMap/>; reads the campus
// store directly and never calls init() itself. Panel content is provided by
// the integration stage as `children` (the PanelRouter).

import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { animate, motion, useMotionValue, useReducedMotion } from 'framer-motion';
import { PanelLeftClose, PanelLeftOpen, Search, X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { APPLE_SPRING_GENTLE, APPLE_SPRING_QUICK } from '@/lib/motion';
import { useCampusStore } from '@/lib/store';
import { STATUS_DOT_CLASS, buildingDataIssueLabel, resolveBuildingSelection } from '@/components/browse/utils';
import { getMapBuilding } from '@/lib/mapPlaces';
import { RESIDENCE_HALLS } from '@/lib/residenceHalls';
import type { Status } from '@/types/campus';
import { useMediaQuery } from './useMediaQuery';
import { MobileSheetContext } from './MobileSheetContext';
import { LANDSCAPE_SIDE_QUERY, WIDE_SIDE_QUERY, mobileMapPeek, mobileSheetSnapPoints } from './layout';

const MAP_STOP = 0;
const HALF_STOP = 1;
const FULL_STOP = 2;
// A full browse sheet leaves too little map visible on short phones. Start
// with the map and let the peek bar open search and building results.
const SHORT_PHONE_HEIGHT = 720;
const DRAG_ACTIVATION_PX = 6;
const SHEET_SPRING = { type: 'spring' as const, stiffness: 460, damping: 42, mass: 0.85 };

function subscribeViewportHeight(onChange: () => void): () => void {
  window.addEventListener('resize', onChange);
  return () => window.removeEventListener('resize', onChange);
}

function getViewportHeight(): number {
  return window.innerHeight;
}

const MobilePeekBar = memo(function MobilePeekBar({
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onOpenHalf,
}: {
  onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerMove: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerUp: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerCancel: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onOpenHalf: () => void;
}) {
  const peekData = useCampusStore(
    useShallow((s) => {
      const sel = s.selected;
      if (!sel) {
        let openCount = 0;
        for (const b of s.buildings) {
          if (b.status === 'available') openCount++;
        }
        return {
          hasSelection: false as const,
          openBuildingCount: openCount,
          selectedName: undefined,
          selectedRoomBuildingName: undefined,
          selectedBuildingStatus: undefined as Status | undefined,
          selectedSummary: undefined,
        };
      }
      let selectedName: string | undefined;
      let selectedRoomBuildingName: string | undefined;
      let selectedBuildingStatus: Status | undefined;
      let selectedSummary: string | undefined;
      switch (sel.kind) {
        case 'room': {
          const resolved = resolveBuildingSelection(s.buildings, sel);
          selectedName = resolved?.room?.name ?? resolved?.building.name;
          selectedRoomBuildingName = resolved?.building.name;
          selectedBuildingStatus = resolved?.room?.status ?? resolved?.building.status;
          break;
        }
        case 'building': {
          const b = resolveBuildingSelection(s.buildings, sel)?.building;
          selectedName = b?.name;
          selectedBuildingStatus = b?.status;
          if (b) {
            selectedSummary =
              buildingDataIssueLabel(b) ?? `${b.availableRooms} of ${b.totalRooms} rooms free`;
          }
          break;
        }
        case 'dining': {
          const p = s.dining.find((place) => place.id === sel.id);
          selectedName = p?.name;
          selectedBuildingStatus = p?.status;
          selectedSummary = p?.statusText;
          break;
        }
        case 'parking': {
          const p = s.parking.find((place) => place.id === sel.id);
          selectedName = p?.name;
          selectedBuildingStatus = p?.status;
          selectedSummary = p?.statusText;
          break;
        }
        case 'residence':
          selectedName = RESIDENCE_HALLS.find((place) => place.id === sel.id)?.name;
          break;
        case 'map-building':
          selectedName = getMapBuilding(sel.id)?.name;
          break;
      }
      return {
        hasSelection: true as const,
        openBuildingCount: 0,
        selectedName,
        selectedRoomBuildingName,
        selectedBuildingStatus,
        selectedSummary,
      };
    }),
  );

  return (
    <div
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      className="touch-none select-none px-4 pb-2"
    >
      {peekData.hasSelection ? (
        <div className="apple-glass-card flex w-full items-center gap-2 rounded-[14px] pr-2.5">
          <button
            type="button"
            onClick={onOpenHalf}
            aria-label={`Show details for ${peekData.selectedName ?? 'selected place'}`}
            className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pl-3.5 text-left transition-transform active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70"
          >
            {peekData.selectedBuildingStatus && (
              <span
                aria-hidden
                className={`size-2.5 shrink-0 rounded-full ${STATUS_DOT_CLASS[peekData.selectedBuildingStatus]}`}
              />
            )}
            <div className="min-w-0 flex-1">
              <p className="mac-title3 truncate text-foreground" title={peekData.selectedName}>
                {peekData.selectedName ?? 'Selected place'}
              </p>
              <p className="mac-subhead mt-0.5 truncate tabular-nums text-muted-foreground">
                {peekData.selectedRoomBuildingName ?? peekData.selectedSummary ?? 'Tap to view details'}
              </p>
            </div>
          </button>
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              useCampusStore.getState().clearSelection();
            }}
            aria-label="Clear selected place"
            className="apple-recessed inline-flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70"
          >
            <X className="size-3.5" strokeWidth={2} aria-hidden />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={onOpenHalf}
          aria-label="Search campus buildings, rooms, and classes"
          className="apple-recessed flex h-10 w-full items-center gap-2.5 rounded-full px-3.5 text-left transition-[background-color,transform] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70"
        >
          <Search className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.85} aria-hidden />
          <span className="min-w-0 flex-1 truncate text-[15px] text-muted-foreground">
            Search places, rooms, classes…
          </span>
          {peekData.openBuildingCount > 0 && (
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-status-available/[0.14] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-status-available">
              <span aria-hidden className="size-1.5 rounded-full bg-status-available" />
              {peekData.openBuildingCount} open
            </span>
          )}
        </button>
      )}
    </div>
  );
});

export default function AppShell({ children }: { children: ReactNode }) {
  const isWideSidePanel = useMediaQuery(WIDE_SIDE_QUERY);
  const isLandscapeSidePanel = useMediaQuery(LANDSCAPE_SIDE_QUERY);
  const hasSelection = useCampusStore((s) => s.selected != null);
  const briefKind = useCampusStore((s) =>
    s.selected?.kind === 'map-building'
      ? 'map'
      : s.selected?.kind === 'residence'
        ? 'residence'
        : null,
  );
  const browsePanelHidden = useCampusStore((s) => s.browsePanelHidden);
  const setBrowsePanelHidden = useCampusStore((s) => s.setBrowsePanelHidden);
  const legendOpen = useCampusStore((s) => s.legendOpen);
  const favoritesOpen = useCampusStore((s) => s.favoritesOpen);
  // Read the current height during the breakpoint render. A delayed resize
  // effect could mount Vaul with desktop snap points on a newly narrow screen.
  const viewportHeight = useSyncExternalStore(subscribeViewportHeight, getViewportHeight, () => 800);
  const prefersReducedMotion = useReducedMotion();
  const compactDetail = hasSelection;
  const landscapeBriefKind = !legendOpen && !favoritesOpen ? briefKind : null;
  const snapPoints = useMemo(() => {
    const [half, , full] = mobileSheetSnapPoints(viewportHeight, compactDetail, briefKind);
    return [mobileMapPeek(viewportHeight), half, full] as const;
  }, [viewportHeight, compactDetail, briefKind]);
  const [snapIndex, setSnapIndexState] = useState(() =>
    hasSelection ? HALF_STOP
      : legendOpen || favoritesOpen ? FULL_STOP
        : viewportHeight < SHORT_PHONE_HEIGHT ? MAP_STOP : HALF_STOP,
  );
  const snapIndexRef = useRef(snapIndex);
  const returnSnapIndexRef = useRef(HALF_STOP);
  const setSnapIndex = useCallback((next: number) => {
    const clamped = Math.max(MAP_STOP, Math.min(FULL_STOP, next));
    snapIndexRef.current = clamped;
    setSnapIndexState(clamped);
  }, []);
  const mobileSheetValue = useMemo(() => ({
    expand: () => setSnapIndex(FULL_STOP),
    showMap: () => setSnapIndex(MAP_STOP),
  }), [setSnapIndex]);
  const getDetentY = useCallback(
    (index: number) => Math.round(viewportHeight * (1 - snapPoints[index])),
    [viewportHeight, snapPoints],
  );
  const sheetY = useMotionValue(Math.round(viewportHeight * (1 - snapPoints[snapIndex])));
  const [isDragging, setIsDragging] = useState(false);
  const dragStateRef = useRef<{
    pointerId: number;
    startY: number;
    startSheetY: number;
    lastY: number;
    lastTime: number;
    vy: number;
    moved: boolean;
    captured: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);

  const isBrowseMode = !hasSelection && !legendOpen && !favoritesOpen;

  const isSidePanel = isWideSidePanel || isLandscapeSidePanel;

  useEffect(() => {
    if (isSidePanel || isDragging) return;
    const targetY = getDetentY(snapIndex);
    if (prefersReducedMotion) {
      sheetY.set(targetY);
      return;
    }
    const controls = animate(sheetY, targetY, SHEET_SPRING);
    return () => controls.stop();
  }, [isSidePanel, isDragging, snapIndex, getDetentY, prefersReducedMotion, sheetY]);

  const handleSheetPointerDown = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    sheetY.stop();
    suppressClickRef.current = false;
    dragStateRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startSheetY: sheetY.get(),
      lastY: e.clientY,
      lastTime: performance.now(),
      vy: 0,
      moved: false,
      captured: false,
    };
  }, [sheetY]);

  const handleSheetPointerMove = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dy = e.clientY - drag.startY;
    if (!drag.moved) {
      if (Math.abs(dy) < DRAG_ACTIVATION_PX) return;
      drag.moved = true;
      setIsDragging(true);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.captured = true;
      } catch {
        /* pointer already gone */
      }
    }
    const now = performance.now();
    const dt = now - drag.lastTime;
    if (dt > 0) {
      const instantVy = (e.clientY - drag.lastY) / dt;
      drag.vy = drag.vy === 0 ? instantVy : drag.vy * 0.4 + instantVy * 0.6;
    }
    drag.lastY = e.clientY;
    drag.lastTime = now;

    const minY = getDetentY(FULL_STOP);
    const maxY = getDetentY(MAP_STOP);
    const rawY = drag.startSheetY + dy;
    let nextY = rawY;
    if (rawY < minY) {
      const over = minY - rawY;
      nextY = minY - over / (1 + over / 28);
    } else if (rawY > maxY) {
      const over = rawY - maxY;
      nextY = maxY + over / (1 + over / 28);
    }
    sheetY.set(nextY);
  }, [getDetentY, sheetY]);

  const finishSheetDrag = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragStateRef.current = null;
    if (drag.captured) {
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        /* already released */
      }
    }
    if (!drag.moved) return;
    suppressClickRef.current = true;
    window.setTimeout(() => {
      suppressClickRef.current = false;
    }, 60);

    const currentY = sheetY.get();
    let nextIndex: number;
    if (drag.vy < -0.35) {
      nextIndex = Math.min(FULL_STOP, snapIndexRef.current + 1);
    } else if (drag.vy > 0.35) {
      nextIndex = Math.max(MAP_STOP, snapIndexRef.current - 1);
    } else {
      nextIndex = MAP_STOP;
      let bestDist = Infinity;
      for (let i = MAP_STOP; i <= FULL_STOP; i++) {
        const dist = Math.abs(currentY - getDetentY(i));
        if (dist < bestDist) {
          bestDist = dist;
          nextIndex = i;
        }
      }
    }
    setIsDragging(false);
    setSnapIndex(nextIndex);
  }, [getDetentY, setSnapIndex, sheetY]);

  const handlePeekOpenHalf = useCallback(() => {
    if (!suppressClickRef.current) setSnapIndex(HALF_STOP);
  }, [setSnapIndex]);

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
      setSnapIndex(state.selected ? HALF_STOP : FULL_STOP);
    } else if (state.selected && state.selected !== previous.selected) {
      setSnapIndex(HALF_STOP);
    } else if (wasPanelOpen && !isPanelOpen) {
      setSnapIndex(returnSnapIndexRef.current);
    }
  }), [setSnapIndex]);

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

  const handleGrabberTap = () => {
    if (suppressClickRef.current) return;
    if (snapIndex === MAP_STOP) setSnapIndex(HALF_STOP);
    else if (snapIndex === FULL_STOP) setSnapIndex(HALF_STOP);
    else setSnapIndex(MAP_STOP);
  };

  const mobileSheet = (
    <motion.section
      role="region"
      aria-label="Campus availability browser"
      style={{ y: sheetY }}
      className="fixed inset-x-0 top-0 z-30 flex h-[calc(100lvh+120px)] flex-col overflow-hidden rounded-t-[24px] border-t border-black/[0.08] bg-[#F2F2F7] shadow-[inset_0_0.5px_0_rgba(255,255,255,0.65),0_-10px_36px_rgba(0,0,0,0.18)] will-change-transform dark:border-white/[0.12] dark:bg-[#1C1C1E] dark:shadow-[inset_0_0.5px_0_rgba(255,255,255,0.14),0_-14px_44px_rgba(0,0,0,0.62)]"
    >
      <div
        onPointerDown={handleSheetPointerDown}
        onPointerMove={handleSheetPointerMove}
        onPointerUp={finishSheetDrag}
        onPointerCancel={finishSheetDrag}
        className="relative flex h-8 shrink-0 touch-none select-none items-center justify-center px-3"
      >
        <button
          type="button"
          onClick={handleGrabberTap}
          aria-label={snapIndex === MAP_STOP ? 'Expand sheet' : snapIndex === FULL_STOP ? 'Restore sheet to half height' : 'Collapse sheet to map'}
          className="flex h-8 w-24 items-center justify-center focus-visible:outline-none"
        >
          <span aria-hidden className="h-[5px] w-9 rounded-full bg-black/[0.22] dark:bg-white/[0.32]" />
        </button>
      </div>

      {snapIndex === MAP_STOP && (
        <MobilePeekBar
          onPointerDown={handleSheetPointerDown}
          onPointerMove={handleSheetPointerMove}
          onPointerUp={finishSheetDrag}
          onPointerCancel={finishSheetDrag}
          onOpenHalf={handlePeekOpenHalf}
        />
      )}

      {/* Keep local dates and room state when temporarily exploring the map.
          Bound scrolling to the visible detent (or FULL_STOP while dragging) so
          the scroll container never fights sheet gestures or clips mid-drag. */}
      <div
        className="flex min-h-0 shrink-0 flex-col overflow-hidden"
        style={{
          display: snapIndex === MAP_STOP && !isDragging ? 'none' : undefined,
          height: `calc(100dvh * ${isDragging ? snapPoints[FULL_STOP] : snapPoints[snapIndex]} - 2rem)`,
        }}
      >
        {children}
      </div>
    </motion.section>
  );

  return (
    <MobileSheetContext.Provider value={mobileSheetValue}>
      {typeof document !== 'undefined' ? createPortal(mobileSheet, document.body) : mobileSheet}
    </MobileSheetContext.Provider>
  );
}
