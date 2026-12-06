// src/components/map3d/MapLegendChip3D.tsx
//
// Tiny collapsible status legend. Full data credits live in the info sheet.

import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { APPLE_SPRING_GENTLE, APPLE_SPRING_QUICK } from '@/lib/motion';
import { useCampusStore } from '@/lib/store';
import { useMediaQuery } from '@/components/shell/useMediaQuery';
import { SIDE_PANEL_QUERY } from '@/components/shell/layout';

const ITEMS = [
  { key: 'available', label: 'Available', dot: 'bg-status-available' },
  { key: 'opening-soon', label: 'Opening soon', dot: 'bg-status-opening-soon' },
  { key: 'unavailable', label: 'Unavailable', dot: 'bg-status-unavailable' },
] as const;

export default function MapLegendChip3D() {
  const legendOpen = useCampusStore((s) => s.legendOpen);
  const hasSidePanel = useMediaQuery(SIDE_PANEL_QUERY);
  const [collapsed, setCollapsed] = useState(true);

  return (
    <div
      data-map-legend
      className={`absolute z-10 flex flex-col items-start gap-1.5 select-none ${hasSidePanel ? 'bottom-4 right-4 items-end' : 'left-3 top-3'}`}
    >
      {!legendOpen && (
        <motion.div
          layout
          transition={APPLE_SPRING_GENTLE}
          className="apple-glass-hud overflow-hidden rounded-[18px]"
        >
          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            transition={APPLE_SPRING_QUICK}
            onClick={() => setCollapsed((c) => !c)}
            className="flex h-9 w-full items-center justify-between gap-2.5 px-3.5 text-[11px] font-semibold tracking-tight text-foreground transition-colors hover:bg-foreground/[0.05] focus-visible:outline-2 focus-visible:outline-primary max-[379px]:h-10 max-[379px]:w-[62px] max-[379px]:justify-center max-[379px]:gap-0 max-[379px]:px-0"
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Show map legend' : 'Hide map legend'}
          >
            <span>Legend</span>
            {collapsed ? (
              <ChevronUp className="h-3.5 w-3.5 text-muted-foreground max-[379px]:hidden" aria-hidden />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 text-muted-foreground max-[379px]:hidden" aria-hidden />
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
                className="apple-hairline overflow-hidden border-t max-[379px]:mt-4"
              >
                <div className="space-y-2 px-3.5 pb-3 pt-2.5">
                  {ITEMS.map((item) => (
                    <div key={item.key} className="flex items-center gap-2">
                      <span className={`h-2 w-2 shrink-0 rounded-full ${item.dot}`} />
                      <span className="text-[11px] font-medium leading-none text-foreground/80">
                        {item.label}
                      </span>
                    </div>
                  ))}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      )}
    </div>
  );
}
