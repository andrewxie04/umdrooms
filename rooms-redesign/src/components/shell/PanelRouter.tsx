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

import { AnimatePresence, motion } from 'framer-motion';
import { APPLE_SPRING } from '@/lib/motion';
import { useCampusStore } from '@/lib/store';
import { BrowsePanel } from '../browse/BrowsePanel';
import { resolveBuildingSelection } from '../browse/utils';
import {
  DiningPanel,
  FavoritesView,
  LegendSheet,
  LibraryBookingSheet,
  MapBuildingPanel,
  ParkingPanel,
  ResidencePanel,
} from '../features';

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
  if (legendOpen) {
    viewKey = 'legend';
    content = <LegendSheet />;
  } else if (favoritesOpen) {
    viewKey = 'favorites';
    content = <FavoritesView />;
  } else if (selected?.kind === 'dining') {
    viewKey = `dining:${selected.id}`;
    content = <DiningPanel />;
  } else if (selected?.kind === 'parking') {
    viewKey = `parking:${selected.id}`;
    content = <ParkingPanel />;
  } else if (selected?.kind === 'residence') {
    viewKey = `residence:${selected.id}`;
    content = <ResidencePanel />;
  } else if (selected?.kind === 'map-building') {
    viewKey = `map:${selected.id}`;
    content = <MapBuildingPanel />;
  } else if (isSelectedLibCalRoom) {
    viewKey = `libcal:${selected?.id ?? ''}`;
    content = <LibraryBookingSheet />;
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
        {content}
      </motion.div>
    </AnimatePresence>
  );
}

export default PanelRouter;
