import { Building2, MapPin, Navigation } from 'lucide-react';
import { useCampusStore } from '@/lib/store';
import { getMapBuilding } from '@/lib/mapPlaces';
import { playSelectionHaptic } from '@/lib/haptics.js';
import { useFocusPlaceOnMap } from '@/components/common/useFocusPlaceOnMap';
import { GhostButton, PanelFrame, PrimaryButton, openWalkingDirections } from './ui-bits';

export function MapBuildingPanel() {
  const selected = useCampusStore((state) => state.selected);
  const clearSelection = useCampusStore((state) => state.clearSelection);
  const focusPlaceOnMap = useFocusPlaceOnMap();
  if (selected?.kind !== 'map-building') return null;
  const place = getMapBuilding(selected.id);
  if (!place) return null;
  const isStadium = selected.id === 'way/980371045';

  return (
    <PanelFrame eyebrow="On the 3D map" title={place.name} onBack={clearSelection}>
      <div className="apple-glass-card flex items-start gap-3 rounded-[12px] p-3.5">
        <span
          aria-hidden
          className="apple-recessed flex size-8 shrink-0 items-center justify-center rounded-[8px] text-primary"
        >
          <Building2 className="size-4" strokeWidth={1.75} />
        </span>
        <div className="min-w-0">
          <div className="mac-headline text-foreground">
            {isStadium ? 'Athletics venue' : place.code ? `Campus building · ${place.code}` : 'Campus building'}
          </div>
          <p className="mac-subhead mt-0.5 leading-relaxed text-muted-foreground">
            No room availability listed.
          </p>
        </div>
      </div>
      <div className="mt-3.5 flex flex-wrap gap-2">
        <PrimaryButton
          onClick={() => focusPlaceOnMap(place.lat, place.lng, isStadium ? 16.9 : 18.45, isStadium ? 60 : 31)}
          aria-label={`View ${place.name} on the 3D map`}
        >
          <MapPin className="size-3.5" strokeWidth={1.85} aria-hidden />
          <span className="sm:hidden">3D map</span>
          <span className="hidden sm:inline">View on 3D map</span>
        </PrimaryButton>
        <GhostButton
          onClick={() => {
            playSelectionHaptic();
            openWalkingDirections(place.lat, place.lng);
          }}
          aria-label={`Walking directions to ${place.name}`}
        >
          <Navigation className="size-3.5" strokeWidth={1.75} aria-hidden />
          <span className="sm:hidden">Directions</span>
          <span className="hidden sm:inline">Walking directions</span>
        </GhostButton>
      </div>
    </PanelFrame>
  );
}
