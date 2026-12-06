// browse/AppHeader.tsx — compact Apple-style single-row masthead with a
// floating Liquid Glass Layers popover, Favorites trigger, and Solar theme switcher.
// Smoothly collapses on scroll so the list & search stay effortless.

import { memo, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  BookOpen,
  Car,
  Check,
  Clock,
  GraduationCap,
  Info,
  Layers,
  Moon,
  Star,
  Sun,
  UtensilsCrossed,
} from 'lucide-react';
import { APPLE_SPRING_GENTLE, APPLE_SPRING_QUICK } from '@/lib/motion';
import { useCampusStore } from '@/lib/store';
import { cn } from '@/lib/utils';
import type { OverlayKind } from '@/types/campus';
import { useMediaQuery } from '@/components/shell/useMediaQuery';
import { LANDSCAPE_SIDE_QUERY, SIDE_PANEL_QUERY } from '@/components/shell/layout';

const PRIMARY_LAYERS: { key: OverlayKind; label: string; icon: typeof GraduationCap; tint: string }[] = [
  { key: 'classrooms', label: 'Classrooms', icon: GraduationCap, tint: 'text-[#0088FF] dark:text-[#0091FF]' },
  { key: 'library', label: 'Library study', icon: BookOpen, tint: 'text-[#CB30E0] dark:text-[#DB34F2]' },
];

const EXTRA_LAYERS: { key: OverlayKind; label: string; icon: typeof GraduationCap; tint: string }[] = [
  { key: 'dining', label: 'Dining halls', icon: UtensilsCrossed, tint: 'text-[#FF8D28] dark:text-[#FF9230]' },
  { key: 'parking', label: 'Parking lots', icon: Car, tint: 'text-[#6155F5] dark:text-[#6D7CFF]' },
];

export const AppHeader = memo(function AppHeader({ collapsed = false }: { collapsed?: boolean }) {
  const isLandscapeSidePanel = useMediaQuery(LANDSCAPE_SIDE_QUERY);
  const hasSidePanel = useMediaQuery(SIDE_PANEL_QUERY);
  const compactPointerControls = hasSidePanel && !isLandscapeSidePanel;
  const darkMode = useCampusStore((s) => s.darkMode);
  const darkModeAuto = useCampusStore((s) => s.darkModeAuto);
  const setTimePreference = useCampusStore((s) => s.setTimePreference);
  const setLegendOpen = useCampusStore((s) => s.setLegendOpen);
  const setFavoritesOpen = useCampusStore((s) => s.setFavoritesOpen);
  const hasFavorites = useCampusStore((s) => s.favorites.length > 0);
  const activeOverlays = useCampusStore((s) => s.activeOverlays);
  const toggleOverlay = useCampusStore((s) => s.toggleOverlay);

  const [layersOpen, setLayersOpen] = useState(false);
  const layersRef = useRef<HTMLDivElement>(null);
  const layersBtnRef = useRef<HTMLButtonElement>(null);
  const menuOpen = layersOpen && !collapsed;

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (layersRef.current && !layersRef.current.contains(e.target as Node)) {
        setLayersOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setLayersOpen(false);
        layersBtnRef.current?.focus();
      }
    };
    const onScroll = () => setLayersOpen(false);
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('scroll', onScroll, true);
    };
  }, [menuOpen]);

  // 3-state time control: Realtime (follows the sun) -> Day -> Night -> Realtime.
  const timeState: 'auto' | 'day' | 'night' = darkModeAuto
    ? 'auto'
    : darkMode
      ? 'night'
      : 'day';
  const cycleTimePreference = () => {
    setTimePreference(timeState === 'auto' ? 'day' : timeState === 'day' ? 'night' : 'auto');
  };
  const timeLabel =
    timeState === 'auto'
      ? 'Realtime (follows the sun) — switch to Day'
      : timeState === 'day'
        ? 'Day (manual) — switch to Night'
        : 'Night (manual) — switch back to Realtime';
  const TimeIcon = timeState === 'auto' ? Clock : timeState === 'day' ? Sun : Moon;

  const hasCustomLayers =
    activeOverlays.includes('dining') ||
    activeOverlays.includes('parking') ||
    !activeOverlays.includes('classrooms') ||
    !activeOverlays.includes('library');

  const btnSize = compactPointerControls ? 'size-7' : 'size-9';

  return (
    <motion.header
      initial={false}
      animate={{
        height: collapsed ? 0 : 'auto',
        opacity: collapsed ? 0 : 1,
      }}
      transition={APPLE_SPRING_GENTLE}
      className={cn(
        'relative z-30 shrink-0',
        collapsed ? 'pointer-events-none overflow-hidden' : 'overflow-visible',
      )}
    >
      <div className={cn(
        'flex items-center justify-between gap-2 px-3 pb-1 pt-3 sm:px-3.5',
        !hasSidePanel && '!px-4 !pb-1 !pt-0.5',
        isLandscapeSidePanel && '!px-3 !pb-1 !pt-2',
      )}>
        <div className="flex min-w-0 items-center">
          <h1 className={cn('mac-title2 truncate whitespace-nowrap text-foreground', isLandscapeSidePanel && '!text-[15.5px]')}>
            Campus Rooms
          </h1>
        </div>

        <div className={cn('flex shrink-0 items-center', hasSidePanel ? 'gap-0.5' : 'gap-1')}>
          <div ref={layersRef} className="relative">
            <motion.button
              ref={layersBtnRef}
              type="button"
              whileTap={{ scale: 0.90 }}
              transition={APPLE_SPRING_QUICK}
              onClick={() => setLayersOpen((o) => !o)}
              aria-label="Map layers"
              aria-expanded={menuOpen}
              aria-haspopup="true"
              title="Map layers"
              className={cn(
                'relative inline-flex items-center justify-center rounded-full text-foreground/65 transition-colors hover:bg-foreground/[0.07] hover:text-foreground',
                btnSize,
                menuOpen && 'bg-foreground/[0.08] text-foreground',
              )}
            >
              <Layers className={cn(hasSidePanel ? 'size-[15px]' : 'size-[17px]')} strokeWidth={1.65} />
              {hasCustomLayers && (
                <span aria-hidden className="absolute right-0.5 top-0.5 size-1.5 rounded-full bg-primary" />
              )}
            </motion.button>

            <AnimatePresence>
              {menuOpen && (
                <motion.div
                  role="dialog"
                  aria-label="Map layers menu"
                  initial={{ opacity: 0, y: -6, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -4, scale: 0.97 }}
                  transition={APPLE_SPRING_QUICK}
                  className={cn(
                    'apple-glass-hud absolute right-0 top-full z-40 mt-1.5 origin-top-right rounded-[16px] p-[5px]',
                    hasSidePanel ? 'w-52' : 'w-56',
                  )}
                >
                  <div className="space-y-0.5">
                    {PRIMARY_LAYERS.map(({ key, label, icon: Icon, tint }) => {
                      const active = activeOverlays.includes(key);
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => toggleOverlay(key)}
                          aria-pressed={active}
                          className={cn(
                            'group flex w-full items-center gap-2.5 rounded-[11px] px-2.5 text-left font-medium text-foreground transition-colors hover:bg-primary hover:text-primary-foreground',
                            hasSidePanel ? 'h-7 text-[12.5px]' : 'h-10 text-[14px]',
                          )}
                        >
                          <Icon className={cn('size-3.5 shrink-0 transition-colors group-hover:text-primary-foreground', active ? tint : 'text-muted-foreground')} strokeWidth={1.75} />
                          <span className="flex-1">{label}</span>
                          {active && <Check className="size-3.5 text-primary group-hover:text-primary-foreground" strokeWidth={2.0} aria-hidden />}
                        </button>
                      );
                    })}
                  </div>
                  <div className="apple-hairline my-1.5 border-t pt-1.5">
                    <p className="mac-section-header px-2.5 pb-1 text-muted-foreground">
                      More on map
                    </p>
                    <div className="space-y-0.5">
                      {EXTRA_LAYERS.map(({ key, label, icon: Icon, tint }) => {
                        const active = activeOverlays.includes(key);
                        return (
                          <button
                            key={key}
                            type="button"
                            onClick={() => toggleOverlay(key)}
                            aria-pressed={active}
                            className={cn(
                              'group flex w-full items-center gap-2.5 rounded-[11px] px-2.5 text-left font-medium text-foreground transition-colors hover:bg-primary hover:text-primary-foreground',
                              hasSidePanel ? 'h-7 text-[12.5px]' : 'h-10 text-[14px]',
                            )}
                          >
                            <Icon className={cn('size-3.5 shrink-0 transition-colors group-hover:text-primary-foreground', active ? tint : 'text-muted-foreground')} strokeWidth={1.75} />
                            <span className="flex-1">{label}</span>
                            {active && <Check className="size-3.5 text-primary group-hover:text-primary-foreground" strokeWidth={2.0} aria-hidden />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="apple-hairline mt-1.5 border-t pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setLayersOpen(false);
                        setLegendOpen(true);
                      }}
                      className={cn(
                        'group flex w-full items-center gap-2.5 rounded-[11px] px-2.5 text-left font-medium text-muted-foreground transition-colors hover:bg-primary hover:text-primary-foreground',
                        hasSidePanel ? 'h-7 text-[12px]' : 'h-10 text-[13.5px]',
                      )}
                    >
                      <Info className="size-3.5 shrink-0 transition-colors group-hover:text-primary-foreground" strokeWidth={1.75} />
                      <span>Map guide & credits</span>
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <motion.button
            type="button"
            whileTap={{ scale: 0.90 }}
            transition={APPLE_SPRING_QUICK}
            onClick={() => setFavoritesOpen(true)}
            aria-label="Open favorites"
            title="Favorites"
            className={cn('relative inline-flex items-center justify-center rounded-full text-foreground/65 transition-colors hover:bg-foreground/[0.07] hover:text-foreground', btnSize)}
          >
            <Star className={cn(hasSidePanel ? 'size-[15px]' : 'size-[17px]', hasFavorites && 'text-status-opening-soon')} strokeWidth={1.65} />
          </motion.button>

          <motion.button
            type="button"
            whileTap={{ scale: 0.90 }}
            transition={APPLE_SPRING_QUICK}
            onClick={cycleTimePreference}
            aria-label={timeLabel}
            title={timeLabel}
            data-time-state={timeState}
            className={cn('relative inline-flex items-center justify-center rounded-full text-foreground/65 transition-colors hover:bg-foreground/[0.07] hover:text-foreground', btnSize)}
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={timeState}
                initial={{ opacity: 0, scale: 0.7, rotate: -20 }}
                animate={{ opacity: 1, scale: 1, rotate: 0 }}
                exit={{ opacity: 0, scale: 0.7, rotate: 20 }}
                transition={{ duration: 0.16 }}
                className="inline-flex items-center justify-center"
              >
                <TimeIcon className={cn(hasSidePanel ? 'size-[15px]' : 'size-[17px]')} strokeWidth={1.65} />
              </motion.span>
            </AnimatePresence>
            {timeState === 'auto' && (
              <span
                aria-hidden
                className="absolute right-0.5 top-0.5 size-1.5 rounded-full bg-status-available ring-1 ring-background"
              />
            )}
          </motion.button>
        </div>
      </div>
    </motion.header>
  );
});
