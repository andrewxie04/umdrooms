// browse/AppHeader.tsx — 'Rooms' wordmark + subtitle, dark-mode toggle,
// legend button, and map overlay toggle chips.

import { AnimatePresence, motion } from 'framer-motion';
import { BookOpen, Car, Clock, GraduationCap, Info, MapPin, Moon, Star, Sun, UtensilsCrossed } from 'lucide-react';
import { APPLE_SPRING_QUICK } from '@/lib/motion';
import { useCampusStore } from '@/lib/store';
import { cn } from '@/lib/utils';
import type { OverlayKind } from '@/types/campus';
import { useMediaQuery } from '@/components/shell/useMediaQuery';
import { LANDSCAPE_SIDE_QUERY, SIDE_PANEL_QUERY } from '@/components/shell/layout';

const OVERLAY_CHIPS: { key: OverlayKind; label: string; icon: typeof GraduationCap; tint: string }[] = [
  { key: 'classrooms', label: 'Classrooms', icon: GraduationCap, tint: 'text-[#007AFF] dark:text-[#0A84FF]' },
  { key: 'library', label: 'Library', icon: BookOpen, tint: 'text-[#AF52DE] dark:text-[#BF5AF2]' },
  { key: 'dining', label: 'Dining', icon: UtensilsCrossed, tint: 'text-[#FF9500] dark:text-[#FF9F0A]' },
  { key: 'parking', label: 'Parking', icon: Car, tint: 'text-[#5856D6] dark:text-[#5E5CE6]' },
];

export function AppHeader() {
  const isLandscapeSidePanel = useMediaQuery(LANDSCAPE_SIDE_QUERY);
  const hasSidePanel = useMediaQuery(SIDE_PANEL_QUERY);
  const compactPointerControls = hasSidePanel && !isLandscapeSidePanel;
  const darkMode = useCampusStore((s) => s.darkMode);
  const darkModeAuto = useCampusStore((s) => s.darkModeAuto);
  const setTimePreference = useCampusStore((s) => s.setTimePreference);
  const setLegendOpen = useCampusStore((s) => s.setLegendOpen);
  const setFavoritesOpen = useCampusStore((s) => s.setFavoritesOpen);
  const activeOverlays = useCampusStore((s) => s.activeOverlays);
  const toggleOverlay = useCampusStore((s) => s.toggleOverlay);

  // 3-state time control: Realtime (follows the sun) -> Day -> Night ->
  // Realtime. Manual Day/Night never sticks forever — one more click always
  // brings realtime back without a refresh.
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

  return (
    <header className={cn(
      'apple-hairline shrink-0 border-b px-4 pb-3.5 pt-4 min-[360px]:px-5 min-[360px]:pb-3.5 min-[360px]:pt-4.5 sm:px-5',
      !hasSidePanel && '!pb-2.5 !pt-2',
      isLandscapeSidePanel && '!px-3 !pb-1.5 !pt-1.5',
    )}>
      <div className="flex items-start justify-between gap-2 min-[360px]:gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <span
            aria-hidden
            className={cn(
              'mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-gradient-to-b from-[#3395FF] to-[#007AFF] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.45),0_2px_8px_rgba(0,122,255,0.32)]',
              isLandscapeSidePanel && '!mt-0 !size-7 !rounded-[8px]'
            )}
          >
            <MapPin className={cn('size-[18px]', isLandscapeSidePanel && 'size-3.5')} strokeWidth={2.2} />
          </span>
          <div className="min-w-0">
            <p className={cn('hidden text-[10px] font-semibold uppercase tracking-[0.11em] text-muted-foreground min-[360px]:block', isLandscapeSidePanel && '!hidden')}>University of Maryland</p>
            <h1 className={cn('rooms-editorial-title mt-0.5 whitespace-nowrap text-[20px] leading-tight text-foreground min-[360px]:text-[22px]', isLandscapeSidePanel && '!mt-0 !text-[18px]')}>
              Campus Rooms
            </h1>
            <p className={cn('mt-0.5 hidden text-xs leading-snug text-muted-foreground min-[360px]:block', !hasSidePanel && '!hidden', isLandscapeSidePanel && '!hidden')}>Find your place on campus</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <motion.button
            type="button"
            whileTap={{ scale: 0.92 }}
            transition={APPLE_SPRING_QUICK}
            onClick={() => setFavoritesOpen(true)}
            aria-label="Open favorites"
            title="Favorites"
            className={cn('apple-recessed inline-flex items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/[0.08] hover:text-foreground', compactPointerControls ? 'size-8' : 'size-10')}
          >
            <Star className="size-3.5" />
          </motion.button>
          <motion.button
            type="button"
            whileTap={{ scale: 0.92 }}
            transition={APPLE_SPRING_QUICK}
            onClick={() => setLegendOpen(true)}
            aria-label="Open map legend"
            title="Map legend"
            className={cn('apple-recessed inline-flex items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/[0.08] hover:text-foreground', compactPointerControls ? 'size-8' : 'size-10')}
          >
            <Info className="size-3.5" />
          </motion.button>
          <motion.button
            type="button"
            whileTap={{ scale: 0.92 }}
            transition={APPLE_SPRING_QUICK}
            onClick={cycleTimePreference}
            aria-label={timeLabel}
            title={timeLabel}
            data-time-state={timeState}
            className={cn('apple-recessed relative inline-flex items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/[0.08] hover:text-foreground', compactPointerControls ? 'size-8' : 'size-10')}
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
                <TimeIcon className="size-3.5" />
              </motion.span>
            </AnimatePresence>
            {timeState === 'auto' && (
              <span
                aria-hidden
                className="absolute -right-0.5 -top-0.5 size-2 rounded-full bg-status-available ring-2 ring-background"
                title="Realtime sync on"
              />
            )}
          </motion.button>
        </div>
      </div>

      <div className={cn('-mx-1 mt-3.5 flex flex-nowrap gap-1.5 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden min-[900px]:max-[1023px]:grid min-[900px]:max-[1023px]:grid-cols-4 min-[900px]:max-[1023px]:gap-1', !hasSidePanel && '!mt-2', isLandscapeSidePanel && '!mt-1.5 !gap-1')} role="group" aria-label="Map layers">
        {OVERLAY_CHIPS.map(({ key, label, icon: Icon, tint }) => {
          const active = activeOverlays.includes(key);
          return (
            <motion.button
              key={key}
              type="button"
              whileTap={{ scale: 0.95 }}
              transition={APPLE_SPRING_QUICK}
              onClick={() => toggleOverlay(key)}
              aria-pressed={active}
              className={cn(
                'inline-flex shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full border px-2.5 text-[11px] font-semibold transition-[background-color,border-color,color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring min-[900px]:max-[1023px]:px-1.5 min-[900px]:max-[1023px]:text-[10px]',
                compactPointerControls ? 'h-7' : 'min-h-9',
                isLandscapeSidePanel && '!gap-0.5 !px-2 !text-[10px]',
                active
                  ? 'apple-segmented-thumb border-white/80 text-foreground dark:border-white/15'
                  : 'apple-recessed text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground'
              )}
            >
              <Icon className={cn('size-3', active ? tint : 'text-muted-foreground')} />
              {label}
            </motion.button>
          );
        })}
      </div>
    </header>
  );
}
