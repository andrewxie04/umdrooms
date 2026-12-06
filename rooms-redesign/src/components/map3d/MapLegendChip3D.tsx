// src/components/map3d/MapLegendChip3D.tsx
//
// Tiny collapsible status legend. Full data credits live in the info sheet.

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Info, X } from 'lucide-react';
import { APPLE_SPRING_QUICK } from '@/lib/motion';
import { useCampusStore } from '@/lib/store';
import { useMediaQuery } from '@/components/shell/useMediaQuery';
import { SIDE_PANEL_QUERY } from '@/components/shell/layout';

const ITEMS = [
  { key: 'available', label: 'Available', dot: 'bg-status-available' },
  { key: 'opening-soon', label: 'Opening soon', dot: 'bg-status-opening-soon' },
  { key: 'unavailable', label: 'Unavailable', dot: 'bg-status-unavailable' },
] as const;

export default function MapLegendChip3D({ dimmed = false }: { dimmed?: boolean }) {
  const legendOpen = useCampusStore((s) => s.legendOpen);
  const setLegendOpen = useCampusStore((s) => s.setLegendOpen);
  const hasSidePanel = useMediaQuery(SIDE_PANEL_QUERY);
  const [collapsed, setCollapsed] = useState(true);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (collapsed) return;
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && e.target instanceof Node && !wrapRef.current.contains(e.target)) {
        setCollapsed(true);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCollapsed(true);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [collapsed]);

  return (
    <div
      ref={wrapRef}
      data-map-legend
      className={`absolute z-20 flex touch-none select-none flex-col items-start gap-1.5 transition-opacity duration-200 ${hasSidePanel ? 'bottom-4 right-4 items-end' : 'left-3 top-[max(0.75rem,env(safe-area-inset-top))]'} ${dimmed ? 'pointer-events-none opacity-20' : collapsed ? 'opacity-90 hover:opacity-100 focus-within:opacity-100' : 'opacity-100'}`}
    >
      {!legendOpen && (
        <div className="relative">
          <motion.button
            type="button"
            whileTap={{ scale: 0.94 }}
            transition={APPLE_SPRING_QUICK}
            onClick={() => setCollapsed((c) => !c)}
            className={`apple-glass-hud flex items-center gap-1.5 rounded-full text-foreground transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.09] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/75 ${hasSidePanel ? 'h-7 px-2.5' : 'h-9 px-3'}`}
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Show map legend' : 'Hide map legend'}
            title={collapsed ? 'Map status legend' : 'Hide legend'}
          >
            <span className="flex items-center gap-1.5" aria-hidden>
              <span className="size-[7px] rounded-full bg-status-available ring-1 ring-black/[0.08] dark:ring-white/[0.16]" />
              <span className="size-[7px] rounded-full bg-status-opening-soon ring-1 ring-black/[0.08] dark:ring-white/[0.16]" />
              <span className="size-[7px] rounded-full bg-status-unavailable ring-1 ring-black/[0.08] dark:ring-white/[0.16]" />
            </span>
          </motion.button>

          <AnimatePresence>
            {!collapsed && (
              <motion.div
                key="legend-popover"
                role="dialog"
                aria-label="Map status legend"
                initial={{ opacity: 0, scale: 0.95, y: hasSidePanel ? 4 : -4 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: hasSidePanel ? 4 : -4 }}
                transition={APPLE_SPRING_QUICK}
                className={`apple-glass-hud absolute z-30 w-48 overflow-hidden rounded-[16px] ${hasSidePanel ? 'bottom-full right-0 mb-1.5 origin-bottom-right' : 'left-0 top-full mt-1.5 max-w-[calc(100vw-5.5rem)] origin-top-left'}`}
              >
                <div className="apple-hairline flex h-8 items-center justify-between border-b px-3">
                  <span className="mac-section-header text-foreground/95">Legend</span>
                  <button
                    type="button"
                    onClick={() => setCollapsed(true)}
                    aria-label="Close legend"
                    className="-mr-1 inline-flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-black/[0.06] hover:text-foreground dark:hover:bg-white/[0.10] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70"
                  >
                    <X className="size-3.5" strokeWidth={1.9} aria-hidden />
                  </button>
                </div>
                <div className="space-y-1.5 px-3 pb-2.5 pt-2">
                  {ITEMS.map((item) => (
                    <div key={item.key} className="flex items-center gap-2">
                      <span className={`size-2 shrink-0 rounded-full ${item.dot} ring-1 ring-black/[0.08] dark:ring-white/[0.16]`} />
                      <span className="mac-subhead font-medium text-foreground/90">
                        {item.label}
                      </span>
                    </div>
                  ))}
                  <div className="apple-hairline mt-2 border-t pt-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setCollapsed(true);
                        setLegendOpen(true);
                      }}
                      className="mac-subhead -mx-1.5 flex w-[calc(100%+0.75rem)] items-center gap-1.5 rounded-[8px] px-1.5 py-1 font-medium text-primary transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70"
                    >
                      <Info className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden />
                      Map guide & credits
                    </button>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}
