import { ExternalLink, MapPin, Navigation } from 'lucide-react';
import { useCampusStore } from '@/lib/store';
import { RESIDENCE_HALLS, residenceHallDetailsUrl } from '@/lib/residenceHalls';
import { playSelectionHaptic } from '@/lib/haptics.js';
import { useFocusPlaceOnMap } from '@/components/common/useFocusPlaceOnMap';
import { GhostButton, PanelFrame, PrimaryButton, openWalkingDirections } from './ui-bits';

export function ResidencePanel() {
  const selected = useCampusStore((state) => state.selected);
  const clearSelection = useCampusStore((state) => state.clearSelection);
  const focusPlaceOnMap = useFocusPlaceOnMap();
  if (selected?.kind !== 'residence') return null;
  const hall = RESIDENCE_HALLS.find((place) => place.id === selected.id);
  if (!hall) return null;

  return (
    <PanelFrame eyebrow="Residence hall" title={hall.name} onBack={clearSelection}>
      <div className="apple-glass-card flex items-center gap-3 rounded-[12px] p-3.5">
        <span
          aria-hidden
          className="apple-recessed flex size-8 shrink-0 items-center justify-center rounded-[8px] text-primary"
        >
          <MapPin className="size-4" strokeWidth={1.75} />
        </span>
        <div className="min-w-0">
          <div className="mac-headline text-foreground">
            {hall.community} Community
          </div>
          <div className="mac-subhead mt-0.5 text-muted-foreground">
            On-campus residence hall
          </div>
        </div>
      </div>
      <div className="mt-3.5 flex flex-wrap gap-2">
        <PrimaryButton
          onClick={() => focusPlaceOnMap(hall.lat, hall.lng)}
          aria-label={`View ${hall.name} on the 3D map`}
        >
          <MapPin className="size-3.5" strokeWidth={1.85} aria-hidden />
          <span className="sm:hidden">3D map</span>
          <span className="hidden sm:inline">View on 3D map</span>
        </PrimaryButton>
        <GhostButton
          onClick={() => {
            playSelectionHaptic();
            openWalkingDirections(hall.lat, hall.lng);
          }}
          aria-label={`Walking directions to ${hall.name}`}
        >
          <Navigation className="size-3.5" strokeWidth={1.75} aria-hidden />
          <span className="sm:hidden">Directions</span>
          <span className="hidden sm:inline">Walking directions</span>
        </GhostButton>
        <a
          href={residenceHallDetailsUrl(hall)}
          target="_blank"
          rel="noopener noreferrer"
          className="apple-recessed inline-flex h-9 items-center justify-center gap-2 rounded-[10px] px-3.5 text-[13px] font-medium leading-none text-foreground transition-[background-color,transform] hover:bg-foreground/[0.08] active:scale-[0.98] dark:hover:bg-white/[0.11]"
        >
          UMD hall details <ExternalLink className="size-3.5" strokeWidth={1.75} aria-hidden />
        </a>
      </div>
    </PanelFrame>
  );
}
