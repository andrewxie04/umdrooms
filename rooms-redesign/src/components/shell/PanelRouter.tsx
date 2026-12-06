// shell/PanelRouter.tsx — routes the shell panel's content. Precedence:
//
//   1. legendOpen   -> LegendSheet (map legend, reference overlay)
//   2. favoritesOpen -> FavoritesView (header star button entry point)
//   3. selected dining  -> DiningPanel
//   4. selected parking -> ParkingPanel
//   5. selected LibCal room -> LibraryBookingSheet (booking state machine)
//   6. otherwise -> BrowsePanel (list, or BuildingDetail for building/room)
//
// All routed components read the campus store directly; this component only
// decides which one is mounted.

import { lazy, Suspense } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { APPLE_SPRING } from '@/lib/motion';
import { useCampusStore } from '@/lib/store';
import { BrowsePanel } from '../browse/BrowsePanel';
import { resolveBuildingSelection } from '../browse/utils';

const LegendSheet = lazy(() => import('../features/LegendSheet').then((m) => ({ default: m.LegendSheet })));
const FavoritesView = lazy(() => import('../features/FavoritesView').then((m) => ({ default: m.FavoritesView })));
const DiningPanel = lazy(() => import('../features/DiningPanel').then((m) => ({ default: m.DiningPanel })));
const ParkingPanel = lazy(() => import('../features/ParkingPanel').then((m) => ({ default: m.ParkingPanel })));
const ResidencePanel = lazy(() => import('../features/ResidencePanel').then((m) => ({ default: m.ResidencePanel })));
const MapBuildingPanel = lazy(() => import('../features/MapBuildingPanel').then((m) => ({ default: m.MapBuildingPanel })));
const LibraryBookingSheet = lazy(() => import('../features/LibraryBookingSheet').then((m) => ({ default: m.LibraryBookingSheet })));

function PanelFallback() {
  return (
    <div className="flex min-h-[220px] flex-1 flex-col gap-3 p-4" aria-busy="true" aria-label="Loading panel">
      <div className="h-3 w-20 animate-pulse rounded-full bg-foreground/[0.08]" />
      <div className="h-5 w-44 animate-pulse rounded-md bg-foreground/[0.1]" />
      <div className="mt-1 h-20 w-full animate-pulse rounded-[12px] bg-foreground/[0.06]" />
    </div>
  );
}

export function PanelRouter() {
  const selected = useCampusStore((s) => s.selected);
  const legendOpen = useCampusStore((s) => s.legendOpen);
  const favoritesOpen = useCampusStore((s) => s.favoritesOpen);
  const isSelectedLibCalRoom = useCampusStore((s) =>
    s.selected?.kind === 'room'
      ? resolveBuildingSelection(s.buildings, s.selected)?.room?.raw?.source === 'libcal'
      : false
  );

  let viewKey = 'browse';
  let content = <BrowsePanel />;
  let isLazy = false;
  if (legendOpen) {
    viewKey = 'legend';
    content = <LegendSheet />;
    isLazy = true;
  } else if (favoritesOpen) {
    viewKey = 'favorites';
    content = <FavoritesView />;
    isLazy = true;
  } else if (selected?.kind === 'dining') {
    viewKey = `dining:${selected.id}`;
    content = <DiningPanel />;
    isLazy = true;
  } else if (selected?.kind === 'parking') {
    viewKey = `parking:${selected.id}`;
    content = <ParkingPanel />;
    isLazy = true;
  } else if (selected?.kind === 'residence') {
    viewKey = `residence:${selected.id}`;
    content = <ResidencePanel />;
    isLazy = true;
  } else if (selected?.kind === 'map-building') {
    viewKey = `map:${selected.id}`;
    content = <MapBuildingPanel />;
    isLazy = true;
  } else if (isSelectedLibCalRoom) {
    viewKey = `libcal:${selected?.id ?? ''}`;
    content = <LibraryBookingSheet />;
    isLazy = true;
  }

  return (
    <AnimatePresence mode="popLayout" initial={false}>
      <motion.div
        key={viewKey}
        initial={{ opacity: 0, x: 14 }}
        animate={{ opacity: 1, x: 0 }}
        exit={{ opacity: 0, x: -10 }}
        transition={APPLE_SPRING}
        className="flex min-h-0 flex-1 flex-col"
      >
        {isLazy ? <Suspense fallback={<PanelFallback />}>{content}</Suspense> : content}
      </motion.div>
    </AnimatePresence>
  );
}

export default PanelRouter;
