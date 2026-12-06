// src/components/map3d/MapLegendChip3D.tsx
//
// Tiny collapsible status legend. Full data credits live in the info sheet.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, Info } from 'lucide-react';
import { useCampusStore } from '@/lib/store';
import { useMediaQuery } from '@/components/shell/useMediaQuery';
import { SIDE_PANEL_QUERY } from '@/components/shell/layout';

const ITEMS = [
  { key: 'available', label: 'Available', dot: 'bg-status-available' },
  { key: 'opening-soon', label: 'Opening soon', dot: 'bg-status-opening-soon' },
  { key: 'unavailable', label: 'Unavailable', dot: 'bg-status-unavailable' },
] as const;

const COLLAPSED_WIDTH_MOBILE = 58;
const COLLAPSED_HEIGHT_MOBILE = 36;
const COLLAPSED_RADIUS_MOBILE = 18;
const COLLAPSED_WIDTH_DESKTOP = 54;
const COLLAPSED_HEIGHT_DESKTOP = 28;
const COLLAPSED_RADIUS_DESKTOP = 14;
const EXPANDED_WIDTH = 176;
const EXPANDED_RADIUS = 16;

export default function MapLegendChip3D({ dimmed = false }: { dimmed?: boolean }) {
  const legendOpen = useCampusStore((s) => s.legendOpen);
  const setLegendOpen = useCampusStore((s) => s.setLegendOpen);
  const hasSidePanel = useMediaQuery(SIDE_PANEL_QUERY);
  const [collapsed, setCollapsed] = useState(true);
  const [expandedHeight, setExpandedHeight] = useState(152);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const expandedRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const el = expandedRef.current;
    if (!el) return;
    const measure = () => {
      const h = el.offsetHeight;
      if (h > 0) setExpandedHeight(h);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasSidePanel, legendOpen]);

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

  const collapsedWidth = hasSidePanel ? COLLAPSED_WIDTH_DESKTOP : COLLAPSED_WIDTH_MOBILE;
  const collapsedHeight = hasSidePanel ? COLLAPSED_HEIGHT_DESKTOP : COLLAPSED_HEIGHT_MOBILE;
  const collapsedRadius = hasSidePanel ? COLLAPSED_RADIUS_DESKTOP : COLLAPSED_RADIUS_MOBILE;

  return (
    <div
      ref={wrapRef}
      data-map-legend
      className={`absolute z-20 flex touch-none select-none flex-col gap-1.5 transition-opacity duration-200 ${hasSidePanel ? 'bottom-4 right-4 items-end' : 'left-3 top-[max(0.75rem,env(safe-area-inset-top))] items-start'} ${dimmed ? 'pointer-events-none opacity-20' : collapsed ? 'opacity-90 hover:opacity-100 focus-within:opacity-100' : 'opacity-100'}`}
    >
      {!legendOpen && (
        <div
          className="apple-glass-hud relative overflow-hidden transition-[width,height,border-radius] duration-300"
          style={{
            width: collapsed ? collapsedWidth : EXPANDED_WIDTH,
            maxWidth: hasSidePanel ? undefined : 'calc(100vw - 5.5rem)',
            height: collapsed ? collapsedHeight : expandedHeight,
            borderRadius: collapsed ? collapsedRadius : EXPANDED_RADIUS,
            transitionTimingFunction: 'cubic-bezier(0.32, 0.72, 0, 1)',
          }}
        >
          <button
            type="button"
            tabIndex={collapsed ? 0 : -1}
            aria-hidden={!collapsed || undefined}
            aria-expanded={!collapsed}
            aria-label="Show map legend"
            title="Map status legend"
            onClick={() => setCollapsed(false)}
            className={`absolute inset-0 flex items-center justify-center rounded-full text-foreground transition-opacity hover:bg-black/[0.05] dark:hover:bg-white/[0.09] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/75 ${collapsed ? 'pointer-events-auto opacity-100 duration-150 delay-100' : 'pointer-events-none opacity-0 duration-100 delay-0'}`}
          >
            <span className="flex items-center gap-1.5" aria-hidden>
              <span className="size-[7px] rounded-full bg-status-available ring-1 ring-black/[0.08] dark:ring-white/[0.16]" />
              <span className="size-[7px] rounded-full bg-status-opening-soon ring-1 ring-black/[0.08] dark:ring-white/[0.16]" />
              <span className="size-[7px] rounded-full bg-status-unavailable ring-1 ring-black/[0.08] dark:ring-white/[0.16]" />
            </span>
          </button>

          <div
            ref={expandedRef}
            inert={collapsed || undefined}
            aria-hidden={collapsed || undefined}
            className={`absolute w-[176px] transition-[opacity,transform] ${hasSidePanel ? 'bottom-0 right-0' : 'left-0 top-0 max-w-[calc(100vw-5.5rem)]'} ${collapsed ? `pointer-events-none opacity-0 duration-100 delay-0 ease-in ${hasSidePanel ? 'translate-y-1' : '-translate-y-1'}` : 'pointer-events-auto translate-y-0 opacity-100 duration-200 delay-75 ease-out'}`}
          >
            <button
              type="button"
              tabIndex={collapsed ? -1 : 0}
              onClick={() => setCollapsed(true)}
              className="mac-section-header flex h-8 w-full items-center justify-between gap-3 px-3 text-foreground/95 transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/70"
              aria-expanded={!collapsed}
              aria-label="Hide map legend"
              title="Hide legend"
            >
              <span>Legend</span>
              <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.75} aria-hidden />
            </button>
            <div className="apple-hairline border-t">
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
                    tabIndex={collapsed ? -1 : 0}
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
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
