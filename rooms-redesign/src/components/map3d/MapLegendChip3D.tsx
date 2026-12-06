// src/components/map3d/MapLegendChip3D.tsx
//
// Tiny collapsible status legend. Full data credits live in the info sheet.

import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, Info } from 'lucide-react';
import { APPLE_SPRING, APPLE_SPRING_GENTLE, APPLE_SPRING_QUICK } from '@/lib/motion';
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

  return (
    <div
      data-map-legend
      className={`absolute z-20 flex flex-col items-start gap-1.5 select-none transition-opacity duration-200 ${hasSidePanel ? 'bottom-4 right-4 items-end' : 'left-3 top-[max(0.75rem,env(safe-area-inset-top))]'} ${dimmed ? 'pointer-events-none opacity-20' : collapsed ? 'opacity-90 hover:opacity-100 focus-within:opacity-100' : 'opacity-100'}`}
    >
      {!legendOpen && (
        <motion.div
          layout
          transition={APPLE_SPRING}
          className={`apple-glass-hud overflow-hidden ${collapsed ? 'rounded-full' : `rounded-[16px] ${hasSidePanel ? '' : 'max-w-[calc(100vw-5.5rem)] sm:max-w-none'}`}`}
        >
          <motion.button
            type="button"
            whileTap={{ scale: 0.95 }}
            transition={APPLE_SPRING_QUICK}
            onClick={() => setCollapsed((c) => !c)}
            className={collapsed
              ? `flex items-center gap-1.5 text-foreground transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.09] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/75 ${hasSidePanel ? 'h-7 px-2.5' : 'h-9 px-3'}`
              : 'mac-section-header flex h-8 w-full items-center justify-between gap-3 px-3 text-foreground/95 transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/70'}
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Show map legend' : 'Hide map legend'}
            title={collapsed ? 'Map status legend' : 'Hide legend'}
          >
            {collapsed ? (
              <span className="flex items-center gap-1.5" aria-hidden>
                <span className="size-[7px] rounded-full bg-status-available ring-1 ring-black/[0.08] dark:ring-white/[0.16]" />
                <span className="size-[7px] rounded-full bg-status-opening-soon ring-1 ring-black/[0.08] dark:ring-white/[0.16]" />
                <span className="size-[7px] rounded-full bg-status-unavailable ring-1 ring-black/[0.08] dark:ring-white/[0.16]" />
              </span>
            ) : (
              <>
                <span>Legend</span>
                <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.75} aria-hidden />
              </>
            )}
          </motion.button>
          <AnimatePresence initial={false}>
            {!collapsed && (
              <motion.div
                key="legend-items"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={APPLE_SPRING_GENTLE}
                className="apple-hairline overflow-hidden border-t"
              >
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
        </motion.div>
      )}
    </div>
  );
}
