// src/components/map3d/MapLegendChip3D.tsx
//
// Tiny collapsible status legend. Full data credits live in the info sheet.

import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, Info } from 'lucide-react';
import { APPLE_SPRING_GENTLE, APPLE_SPRING_QUICK } from '@/lib/motion';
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
      className={`absolute z-10 flex flex-col items-start gap-1.5 select-none transition-opacity duration-200 ${hasSidePanel ? 'bottom-4 right-4 items-end' : 'left-3 top-3'} ${dimmed ? 'pointer-events-none opacity-20' : collapsed ? 'opacity-70 hover:opacity-100 focus-within:opacity-100' : 'opacity-100'}`}
    >
      {!legendOpen && (
        <motion.div
          layout
          transition={APPLE_SPRING_GENTLE}
          className={`apple-glass-hud overflow-hidden ${collapsed ? 'rounded-full' : 'rounded-[16px]'}`}
        >
          <motion.button
            type="button"
            whileTap={{ scale: 0.95 }}
            transition={APPLE_SPRING_QUICK}
            onClick={() => setCollapsed((c) => !c)}
            className={collapsed
              ? 'flex h-7 items-center gap-1.5 px-2.5 text-foreground transition-colors hover:bg-foreground/[0.05] focus-visible:outline-2 focus-visible:outline-primary'
              : 'mac-section-header flex h-8 w-full items-center justify-between gap-3 px-3 text-foreground transition-colors hover:bg-foreground/[0.05] focus-visible:outline-2 focus-visible:outline-primary'}
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Show map legend' : 'Hide map legend'}
            title={collapsed ? 'Map status legend' : 'Hide legend'}
          >
            {collapsed ? (
              <span className="flex items-center gap-1.5" aria-hidden>
                <span className="size-1.5 rounded-full bg-status-available" />
                <span className="size-1.5 rounded-full bg-status-opening-soon" />
                <span className="size-1.5 rounded-full bg-status-unavailable" />
              </span>
            ) : (
              <>
                <span>Legend</span>
                <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.8} aria-hidden />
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
                      <span className={`h-2 w-2 shrink-0 rounded-full ${item.dot}`} />
                      <span className="mac-subhead font-medium text-foreground/85">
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
                      className="flex w-full items-center gap-1.5 rounded-lg py-0.5 text-[10.5px] font-semibold text-primary hover:underline"
                    >
                      <Info className="size-3" aria-hidden />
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
