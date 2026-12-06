// src/components/features/FavoritesView.tsx
//
// Favorites list. Reads the store's `favorites` keys ('b:CODE' for buildings,
// 'r:CODE/ROOMID' for rooms), resolves them against loaded buildings, and
// supports: tap to select + fly to the map location, per-row remove, and a
// warm empty state. Unresolvable keys (data not loaded yet or stale) stay
// visible but muted so they can still be removed.

import { memo, useCallback, useMemo } from 'react';
import { BookOpen, Building2, DoorOpen, Star, X } from 'lucide-react';
import { useCampusStore } from '@/lib/store';
import { playSelectionHaptic } from '@/lib/haptics.js';
import type { Status } from '@/types/campus';
import { buildingDataIssueLabel } from '@/components/browse/utils';
import { CloseButton, EmptyState, StatusDot } from './ui-bits';
import { useEscapeDismiss } from './ui-bits.helpers';

interface ResolvedFavorite {
  key: string;
  kind: 'building' | 'room';
  selectId: string;
  title: string;
  subtitle: string;
  status: Status;
  lat: number | null;
  lng: number | null;
  missing: boolean;
}

function resolveFavorites(
  favorites: string[],
  buildings: ReturnType<typeof useCampusStore.getState>['buildings']
): ResolvedFavorite[] {
  if (!favorites.length) return [];
  const buildingsByCode = new Map<string, (typeof buildings)[number]>();
  for (const building of buildings) {
    buildingsByCode.set(building.code, building);
  }
  const out: ResolvedFavorite[] = [];

  for (const key of favorites) {
    if (key.startsWith('b:')) {
      const code = key.slice(2);
      const building = buildingsByCode.get(code);
      out.push({
        key,
        kind: 'building',
        selectId: code,
        title: building?.name ?? code,
        subtitle: building
          ? buildingDataIssueLabel(building) ?? `${building.availableRooms}/${building.totalRooms} rooms available`
          : 'Building',
        status: building?.status ?? 'unknown',
        lat: building?.lat ?? null,
        lng: building?.lng ?? null,
        missing: !building,
      });
      continue;
    }

    if (key.startsWith('r:')) {
      const rest = key.slice(2);
      const slash = rest.indexOf('/');
      const code = slash > 0 ? rest.slice(0, slash) : '';
      const roomId = slash > 0 ? rest.slice(slash + 1) : rest;
      const building = buildingsByCode.get(code);
      const room = building?.rooms.find((r) => String(r.id) === roomId);
      out.push({
        key,
        kind: 'room',
        selectId: code ? `${code}/${roomId}` : roomId, // canonical 'CODE/ROOMID'
        title: room?.name ?? roomId,
        subtitle: building?.name ?? code,
        status: room?.status ?? 'unknown',
        lat: building?.lat ?? null,
        lng: building?.lng ?? null,
        missing: !room,
      });
    }
  }

  return out;
}

export const FavoritesView = memo(function FavoritesView() {
  const favorites = useCampusStore((s) => s.favorites);
  const buildings = useCampusStore((s) => s.buildings);
  const select = useCampusStore((s) => s.select);
  const toggleFavorite = useCampusStore((s) => s.toggleFavorite);
  const requestFlyTo = useCampusStore((s) => s.requestFlyTo);
  const setFavoritesOpen = useCampusStore((s) => s.setFavoritesOpen);

  const items = useMemo(() => resolveFavorites(favorites, buildings), [favorites, buildings]);

  const handleEscape = useCallback(() => {
    if (!useCampusStore.getState().legendOpen) setFavoritesOpen(false);
  }, [setFavoritesOpen]);
  useEscapeDismiss(true, handleEscape);

  const openItem = (item: ResolvedFavorite) => {
    playSelectionHaptic();
    if (item.missing) return;
    select({ kind: item.kind, id: item.selectId });
    setFavoritesOpen(false); // hand the panel over to the selection's view
    if (item.lat != null && item.lng != null) {
      requestFlyTo({ lat: item.lat, lng: item.lng, zoom: item.kind === 'room' ? 18.2 : 18, pitch: 37 });
    }
  };

  return (
    <div className="flex h-full w-full max-w-full flex-col overflow-hidden">
      <div className="apple-hairline flex shrink-0 items-center gap-2.5 border-b px-3.5 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="mac-subhead text-muted-foreground">Saved</div>
          <h2 className="mac-title3 text-foreground">Favorites</h2>
        </div>
        <CloseButton onClose={() => setFavoritesOpen(false)} label="Close favorites" />
      </div>
      <div className="rooms-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-3.5 pt-3.5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:px-4 sm:py-4">
        {!items.length ? (
          <EmptyState
            icon={<Star className="size-5" strokeWidth={1.75} />}
            title="No favorites yet"
            body="Star a building or room from its detail view and it will show up here for quick access."
          />
        ) : (
          <div className="space-y-0.5">
            {items.map((item) => (
              <div
                key={item.key}
                className="group flex items-center gap-1.5 rounded-[10px] px-2 py-2.5 transition-colors hover:bg-foreground/[0.045] active:bg-foreground/[0.08] sm:py-[7px] dark:hover:bg-white/[0.065] dark:active:bg-white/[0.10]"
              >
                <button
                  type="button"
                  onClick={() => openItem(item)}
                  disabled={item.missing}
                  className="flex min-w-0 flex-1 items-center gap-2.5 rounded-[8px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50"
                >
                  <span
                    aria-hidden
                    className="apple-recessed flex size-8 shrink-0 items-center justify-center rounded-[8px] text-muted-foreground transition-colors group-hover:text-foreground"
                  >
                    {item.kind === 'room' ? (
                      item.subtitle.toLowerCase().includes('library') ? (
                        <BookOpen className="size-4" strokeWidth={1.75} />
                      ) : (
                        <DoorOpen className="size-4" strokeWidth={1.75} />
                      )
                    ) : (
                      <Building2 className="size-4" strokeWidth={1.75} />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <StatusDot status={item.status} />
                      <span className="mac-headline truncate text-foreground">
                        {item.title}
                      </span>
                    </span>
                    <span className="mac-subhead mt-0.5 block truncate tabular-nums text-muted-foreground">
                      {item.missing ? 'Not available right now' : item.subtitle}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${item.title} from favorites`}
                  onClick={() => {
                    playSelectionHaptic();
                    toggleFavorite(item.key);
                  }}
                  className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-[background-color,color,opacity] hover:bg-foreground/[0.08] hover:text-foreground focus-visible:opacity-100 sm:size-7 sm:[@media(hover:hover)]:opacity-0 sm:[@media(hover:hover)]:group-hover:opacity-100 sm:[@media(hover:hover)]:group-focus-within:opacity-100 dark:hover:bg-white/[0.10]"
                >
                  <X className="size-3.5" strokeWidth={1.75} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
});

export default FavoritesView;
