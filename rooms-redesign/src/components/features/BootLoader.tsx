// src/components/features/BootLoader.tsx
//
// Full-screen warm boot screen shown while the store's initial data pipeline
// runs (loading.status === 'loading') and a retry-able error state when it
// fails. Progress is driven by loading.progress (0..1); when progress stalls
// (chunked download reporting pauses), the bar switches to an indeterminate
// shimmer so the app never looks frozen.

import { useEffect, useRef, useState } from 'react';
import { CloudOff, MapPin, RefreshCw } from 'lucide-react';
import { useCampusStore } from '@/lib/store';
import { PrimaryButton } from './ui-bits';

const STALL_MS = 1400;
const TICK_MS = 300;

const TAGLINES = [
  'Find a room. Grab a meal. Park easy.',
  'Every open space on campus, live.',
  'Classrooms, study rooms, dining, parking.',
];

export function BootLoader() {
  const loading = useCampusStore((s) => s.loading);
  const init = useCampusStore((s) => s.init);

  const [stalled, setStalled] = useState(false);
  const lastProgressRef = useRef(loading.progress);
  const lastChangeAtRef = useRef(0);

  // Watch for progress stalls -> indeterminate shimmer.
  useEffect(() => {
    if (loading.status !== 'loading') {
      lastChangeAtRef.current = 0;
      return;
    }
    if (lastChangeAtRef.current === 0 || loading.progress !== lastProgressRef.current) {
      lastProgressRef.current = loading.progress;
      lastChangeAtRef.current = Date.now();
    }
    const timer = window.setInterval(() => {
      setStalled(Date.now() - lastChangeAtRef.current > STALL_MS);
    }, TICK_MS);
    return () => window.clearInterval(timer);
  }, [loading.status, loading.progress]);

  if (loading.status !== 'loading' && loading.status !== 'error') return null;

  const isStalled = stalled && loading.status === 'loading';
  const percent = Math.round(Math.min(1, Math.max(0, loading.progress)) * 100);
  const tagline = TAGLINES[0];

  return (
    <div className="fixed inset-0 z-[100] flex flex-col items-center overflow-y-auto bg-background px-6 pt-6 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
      <style>{`
        @keyframes rooms-shimmer {
          0% { transform: translateX(-100%); }
          100% { transform: translateX(250%); }
        }
        @media (prefers-reduced-motion: reduce) {
          .rooms-shimmer-bar { animation: none !important; }
        }
      `}</style>

      <div className="my-auto flex w-full flex-col items-center py-4">
        {/* Authentic Campus Rooms macOS app icon + title */}
        <div
          aria-hidden
          className="flex size-14 select-none items-center justify-center rounded-[15px] bg-gradient-to-b from-[#2CA0FF] to-[#0088FF] text-white shadow-[inset_0_0.5px_0_rgba(255,255,255,0.45),0_10px_28px_-4px_rgba(0,136,255,0.44),0_2px_6px_rgba(0,136,255,0.22)]"
        >
          <MapPin className="size-7" strokeWidth={1.75} />
        </div>
        <h1 className="mac-title1 mt-4 select-none text-center text-foreground">Campus Rooms</h1>
        <p className="mac-body mt-1.5 text-center text-muted-foreground">{tagline}</p>

        {loading.status === 'loading' ? (
          <>
            <div
              className="apple-recessed relative mt-7 h-[3.5px] w-56 max-w-full overflow-hidden rounded-full"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              aria-label="Loading campus data"
            >
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-300 ease-out"
                style={{ width: `${Math.max(4, percent)}%` }}
              />
              {isStalled ? (
                <div
                  className="rooms-shimmer-bar absolute inset-y-0 w-2/5 rounded-full bg-primary/40"
                  style={{ animation: 'rooms-shimmer 1.4s ease-in-out infinite' }}
                />
              ) : null}
            </div>
            <p className="mac-subhead mt-2.5 tabular-nums text-muted-foreground">
              {isStalled && percent === 0 ? 'Warming up campus data…' : `Loading campus data… ${percent}%`}
            </p>
          </>
        ) : (
          <div className="apple-glass-panel mt-7 flex w-full max-w-xs flex-col items-center gap-3 rounded-[22px] p-5 text-center">
            <CloudOff className="size-6 text-status-unavailable" strokeWidth={1.75} />
            <div>
              <p className="mac-headline text-foreground">Couldn&rsquo;t load campus data</p>
              <p className="mac-subhead mt-1 leading-relaxed text-muted-foreground">
                {loading.error || 'Something went wrong while loading room availability.'}
              </p>
            </div>
            <PrimaryButton onClick={() => void init()} className="w-full">
              <RefreshCw className="size-3.5" strokeWidth={1.85} />
              Retry
            </PrimaryButton>
          </div>
        )}
      </div>

      <p className="mac-subhead shrink-0 pt-3 text-center text-muted-foreground/75">
        University of Maryland · not an official UMD service
      </p>
    </div>
  );
}

export default BootLoader;
