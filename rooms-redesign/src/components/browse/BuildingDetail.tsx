import { useInteriorStore } from '@/components/interior/store';
import { prefetchIribeInterior } from '@/components/interior/prefetch';
// browse/BuildingDetail.tsx — detail view for a selected building (or a room
// selection, which resolves to its building). Header with back / favorite /
// navigate actions, then the building's full room list, available-first, each
// row expandable to a RoomTimeline. Reads the campus store directly (no props).

import { useCallback, useEffect, useMemo, useRef } from 'react';
import { motion } from 'framer-motion';
import { ChevronLeft, Footprints, MapPin, Navigation, RefreshCw, Star } from 'lucide-react';
import { APPLE_SPRING_QUICK } from '@/lib/motion';
import { Button } from '@/components/ui/button';
import { useCampusStore } from '@/lib/store';
import { cn } from '@/lib/utils';
import { playSelectionHaptic, playToggleHaptic } from '@/lib/haptics.js';
import { useFocusPlaceOnMap } from '@/components/common/useFocusPlaceOnMap';
import { RoomRow } from './RoomRow';
import { useUserLocation } from './useUserLocation';
import {
  STATUS_DOT_CLASS,
  STATUS_LABEL,
  STATUS_RANK,
  buildingDataIssueLabel,
  buildingFavKey,
  getNavigationUrl,
  getWalkingMinutes,
  resolveBuildingSelection,
  roomFavKey,
  roomSelectionId,
} from './utils';

export function BuildingDetail() {
  const buildings = useCampusStore((s) => s.buildings);
  const selected = useCampusStore((s) => s.selected);
  const clearSelection = useCampusStore((s) => s.clearSelection);
  const select = useCampusStore((s) => s.select);
  const favorites = useCampusStore((s) => s.favorites);
  const toggleFavorite = useCampusStore((s) => s.toggleFavorite);
  const retryLibCal = useCampusStore((s) => s.retryLibCal);
  const retryDayData = useCampusStore((s) => s.retryDayData);
  const libcalStatus = useCampusStore((s) => s.libcalStatus);
  const dayFetchStatus = useCampusStore((s) => s.dayFetch.status);
  const viewMode = useCampusStore((s) => s.viewMode);
  const activeDateKey = useCampusStore((s) => s.activeDateKey);
  const availabilityFilter = useCampusStore((s) => s.availableOnlyFilter);
  const setAvailabilityFilter = useCampusStore((s) => s.setAvailableOnlyFilter);
  const roomExpansion = useCampusStore((s) => s.roomExpansion);
  const setRoomExpansion = useCampusStore((s) => s.setRoomExpansion);
  const focusPlaceOnMap = useFocusPlaceOnMap();
  const userLocation = useUserLocation();

  const resolved = useMemo(
    () => resolveBuildingSelection(buildings, selected),
    [buildings, selected]
  );

  const buildingCode = resolved?.building.code ?? null;
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [buildingCode]);
  // Iribe's panel offers "Enter building"; warm the walk-through meanwhile.
  useEffect(() => {
    if (buildingCode === 'IRB') prefetchIribeInterior();
  }, [buildingCode]);
  const selectedRoomId = resolved?.room?.id ?? null;

  const expansionKey = `${buildingCode ?? ''}:${selectedRoomId ?? ''}`;
  // A new building or selected room starts with that room open.
  const expandedRoomId = roomExpansion.key === expansionKey ? roomExpansion.roomId : selectedRoomId;
  const availabilityFilterKey = `${buildingCode ?? ''}:${viewMode}:${activeDateKey}`;

  const sortedRooms = useMemo(() => {
    if (!resolved) return [];
    const rooms = Array.isArray(resolved.building.rooms) ? resolved.building.rooms : [];
    return [...rooms].sort((a, b) => {
      const rankDiff = STATUS_RANK[a.status] - STATUS_RANK[b.status];
      if (rankDiff !== 0) return rankDiff;
      return a.name.localeCompare(b.name);
    });
  }, [resolved]);
  const availableRooms = sortedRooms.filter((room) => room.status === 'available');
  const canFilterAvailable = selectedRoomId == null && viewMode !== 'all' &&
    sortedRooms.length >= 12 && availableRooms.length > 0 && availableRooms.length < sortedRooms.length;
  const onlyAvailable = canFilterAvailable && availabilityFilter.key === availabilityFilterKey && availabilityFilter.enabled;
  const visibleRooms = onlyAvailable ? availableRooms : sortedRooms;

  const favoriteSet = useMemo(() => new Set(favorites), [favorites]);
  const handleToggleRoomExpand = useCallback(
    (roomId: string) => setRoomExpansion(expansionKey, expandedRoomId === roomId ? null : roomId),
    [setRoomExpansion, expansionKey, expandedRoomId]
  );
  const handleToggleRoomFavorite = useCallback(
    (roomId: string) => {
      if (!buildingCode) return;
      playToggleHaptic();
      toggleFavorite(roomFavKey(buildingCode, roomId));
    },
    [buildingCode, toggleFavorite]
  );
  const handleBookRoom = useCallback(
    (roomId: string) => {
      if (!buildingCode) return;
      playSelectionHaptic();
      select({ kind: 'room', id: roomSelectionId(buildingCode, roomId) });
    },
    [buildingCode, select]
  );

  if (!resolved) {
    return (
      <div className="flex min-h-0 flex-1 flex-col px-5 pt-4 sm:px-6">
        <BackRow onBack={clearSelection} />
        <div className="px-1 py-10 text-center">
          <p className="text-sm font-medium text-foreground">Building not found</p>
          <p className="mt-1 text-xs text-muted-foreground">
            This selection isn’t in the current dataset. It may belong to a different day.
          </p>
        </div>
      </div>
    );
  }

  const { building, room: selectedRoom } = resolved;
  const favKey = buildingFavKey(building.code);
  const isFavorite = favorites.includes(favKey);
  const completeRoomCount = !['library', 'both'].includes(building.dataIssueSource ?? '');
  const summary = viewMode === 'all' && completeRoomCount
    ? `${building.totalRooms} room${building.totalRooms === 1 ? '' : 's'}`
    : buildingDataIssueLabel(building) ?? `${building.availableRooms}/${building.totalRooms} available`;
  const walkMinutes = userLocation
    ? getWalkingMinutes(userLocation, { lat: building.lat, lng: building.lng })
    : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Only navigation stays fixed; building details scroll with the rooms. */}
      <div className="apple-hairline shrink-0 border-b px-3.5 py-2.5 sm:px-4">
        <div className="flex items-center justify-between gap-2">
          <BackRow onBack={clearSelection} />
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => {
                playToggleHaptic();
                toggleFavorite(favKey);
              }}
              aria-label={isFavorite ? `Remove ${building.name} from favorites` : `Add ${building.name} to favorites`}
              aria-pressed={isFavorite}
              title={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
              className={cn('apple-recessed size-8 rounded-full hover:bg-foreground/[0.08]', isFavorite && 'text-status-opening-soon')}
            >
              <Star className={cn('size-3.5', isFavorite && 'fill-current')} />
            </Button>
            <Button asChild variant="outline" size="sm" className="h-8 rounded-full border-primary/35 bg-primary/[0.12] px-3 text-xs font-semibold text-primary hover:bg-primary/[0.18] hover:text-primary dark:bg-primary/[0.22]">
              <a
                href={getNavigationUrl(building.lat, building.lng)}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Walking directions to ${building.name}`}
                title="Walking directions"
              >
                <Navigation className="size-3" />
                Directions
              </a>
            </Button>
          </div>
        </div>

      </div>

      <div ref={scrollRef} className="rooms-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain" role="region" aria-label={`Details and rooms for ${building.name}`} tabIndex={0}>
        <div className="apple-hairline border-b px-4 py-4 sm:px-5">
          {building.code === 'IRB' && (
            <motion.button
              type="button"
              whileTap={{ scale: 0.97 }}
              transition={APPLE_SPRING_QUICK}
              onClick={() => useInteriorStore.getState().enter()}
              className="mb-4 flex h-10 w-full items-center justify-between rounded-[13px] bg-primary px-4 text-[13.5px] font-semibold text-primary-foreground shadow-sm transition-opacity hover:opacity-90"
            >
              Enter 3D building <span aria-hidden>↗</span>
            </motion.button>
          )}
          <h2 className="rooms-editorial-title text-[22px] leading-tight text-foreground">
            {building.name}
          </h2>
          <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[11.5px] text-muted-foreground">
            <span className="apple-recessed rounded-full px-2.5 py-0.5 text-[11px] font-bold tracking-wide text-foreground">
              {building.code}
            </span>
            {building.kind === 'library' && (
              <span className="apple-recessed rounded-full px-2.5 py-0.5 text-[11px] font-medium text-foreground">
                Library
              </span>
            )}
            <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
              <span className={cn('size-2 rounded-full', STATUS_DOT_CLASS[building.status])} />
              {building.dataIssue ? 'Limited data' : STATUS_LABEL[building.status]}
            </span>
            <span className="font-medium tabular-nums text-foreground/80">{summary}</span>
            {walkMinutes != null && (
              <span className="apple-recessed inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium text-foreground/85">
                <Footprints className="size-3" />
                {walkMinutes} min walk
              </span>
            )}
          </div>
          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            transition={APPLE_SPRING_QUICK}
            onClick={() => focusPlaceOnMap(building.lat, building.lng, selectedRoomId ? 18.2 : 18)}
            className="apple-glass-card mt-3.5 inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-foreground transition-colors hover:border-primary/35 hover:bg-primary/[0.08] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <MapPin className="size-3 text-primary" aria-hidden />
            View on 3D map
          </motion.button>
        </div>

        {/* Full room list — all rooms stay visible, available first */}
        <div className="space-y-2.5 px-3.5 pb-5 pt-3 sm:px-4">
          {(building.dataIssueSource === 'classrooms' || building.dataIssueSource === 'both') && (
            <div role="status" className="flex items-center gap-3 rounded-xl border border-status-opening-soon/30 bg-status-opening-soon/10 px-3 py-2.5 text-xs text-foreground">
              <p className="min-w-0 flex-1">
                {dayFetchStatus === 'error'
                  ? 'Classroom availability could not load. These room statuses are unknown.'
                  : 'Checking classroom availability…'}
              </p>
              {dayFetchStatus === 'error' && (
                <button type="button" onClick={retryDayData} className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-full px-2.5 font-semibold text-primary hover:bg-primary/10">
                  <RefreshCw className="size-3.5" /> Retry
                </button>
              )}
            </div>
          )}
          {(building.dataIssueSource === 'library' || building.dataIssueSource === 'both') && (
            <div role="status" className="flex items-center gap-3 rounded-xl border border-status-opening-soon/30 bg-status-opening-soon/10 px-3 py-2.5 text-xs text-foreground">
              <p className="min-w-0 flex-1">
                {libcalStatus !== 'error'
                  ? 'Checking library study rooms…'
                  : 'Library study rooms could not load. The room list is incomplete.'}
              </p>
              {libcalStatus === 'error' && (
                <button type="button" onClick={retryLibCal} className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-full px-2.5 font-semibold text-primary hover:bg-primary/10">
                  <RefreshCw className="size-3.5" /> Retry
                </button>
              )}
            </div>
          )}
          <div className="flex items-center justify-between gap-2 px-1 pb-0.5 pt-1">
            <p className="text-[11px] font-semibold text-muted-foreground">Rooms in this building</p>
            {canFilterAvailable && (
              <button
                type="button"
                onClick={() => setAvailabilityFilter(availabilityFilterKey, !onlyAvailable)}
                aria-pressed={onlyAvailable}
                aria-label={onlyAvailable ? 'Show all rooms' : 'Show available rooms only'}
                className={cn(
                  'h-7 shrink-0 rounded-full border px-2.5 text-[11px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
                  onlyAvailable
                    ? 'border-primary/40 bg-primary/[0.13] text-primary dark:bg-primary/[0.22]'
                    : 'apple-recessed text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground',
                )}
              >
                {onlyAvailable ? `Show all ${sortedRooms.length}` : `Show ${availableRooms.length} available`}
              </button>
            )}
          </div>
          {sortedRooms.length === 0 ? (
            <div className="px-3 py-10 text-center">
              <p className="text-sm font-medium text-foreground">No room data yet</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {building.dataIssue === 'error'
                  ? 'Try loading the room feed again.'
                  : 'Rooms for this building will appear once availability loads.'}
              </p>
            </div>
          ) : (
            visibleRooms.map((room) => (
              <RoomRow
                key={room.id}
                room={room}
                buildingCode={building.code}
                buildingName={building.name}
                expanded={expandedRoomId === room.id}
                selected={selectedRoom?.id === room.id}
                isFavorite={favoriteSet.has(roomFavKey(building.code, room.id))}
                onToggleExpand={handleToggleRoomExpand}
                onToggleFavorite={handleToggleRoomFavorite}
                onBook={handleBookRoom}
              />
            ))
          )}
        </div>
      </div>
    </div>
  );
}

function BackRow({ onBack }: { onBack: () => void }) {
  return (
    <button
      type="button"
      onClick={onBack}
      className="apple-recessed inline-flex h-8 items-center gap-1 rounded-full px-3 text-xs font-semibold text-foreground transition-colors hover:bg-foreground/[0.08]"
    >
      <ChevronLeft className="size-3.5" />
      All buildings
    </button>
  );
}
