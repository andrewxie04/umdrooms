// browse/BrowsePanel.tsx — composes the browse column: header, search, mode
// tabs, then either the building list or the building detail, with a
// full-panel error state (retry runs the store's init pipeline again).
// Rendered by AppShell inside the desktop panel or the mobile drawer.
//
// The building detail takes over the whole panel — the header /
// search / tabs / filter chrome would otherwise eat most of the panel height
// and leave a sliver for the rooms list. Back restores the browse chrome.

import { lazy, Suspense, useState } from 'react';
import { AnimatePresence, m } from 'framer-motion';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/motion';
import { Button } from '@/components/ui/button';
import { useCampusStore } from '@/lib/store';
import { cn } from '@/lib/utils';
import { useMediaQuery } from '@/components/shell/useMediaQuery';
import { LANDSCAPE_SIDE_QUERY, SIDE_PANEL_QUERY } from '@/components/shell/layout';
import { AppHeader } from './AppHeader';
import { SearchBar } from './SearchBar';
import { ModeTabs } from './ModeTabs';
import { BuildingList } from './BuildingList';

const BuildingDetail = lazy(() =>
  import('./BuildingDetail').then((mod) => ({ default: mod.BuildingDetail })),
);

function DetailFallback() {
  return (
    <div className="flex min-h-[220px] flex-1 flex-col gap-3 p-4" aria-busy="true" aria-label="Loading building details">
      <div className="h-3 w-24 animate-pulse rounded-full bg-foreground/[0.08]" />
      <div className="h-5 w-48 animate-pulse rounded-md bg-foreground/[0.1]" />
      <div className="mt-1 h-24 w-full animate-pulse rounded-[12px] bg-foreground/[0.06]" />
    </div>
  );
}

export function BrowsePanel() {
  const isLandscapeSidePanel = useMediaQuery(LANDSCAPE_SIDE_QUERY);
  const hasSidePanel = useMediaQuery(SIDE_PANEL_QUERY);
  const compactDesktop = hasSidePanel && !isLandscapeSidePanel;
  const loadingStatus = useCampusStore((s) => s.loading.status);
  const loadingError = useCampusStore((s) => s.loading.error);
  const showDetail = useCampusStore(
    (s) => s.selected?.kind === 'building' || s.selected?.kind === 'room',
  );
  const init = useCampusStore((s) => s.init);
  const [listScrolled, setListScrolled] = useState(false);

  const collapsed = listScrolled && !showDetail;

  return (
    <AnimatePresence mode="popLayout" initial={false}>
      {showDetail && loadingStatus !== 'error' ? (
        <m.div
          key="building-detail"
          initial={{ opacity: 0, x: 16 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: 16 }}
          transition={APPLE_SPRING}
          className="flex min-h-0 flex-1 flex-col"
        >
          <Suspense fallback={<DetailFallback />}>
            <BuildingDetail />
          </Suspense>
        </m.div>
      ) : (
        <m.div
          key="building-browse"
          initial={{ opacity: 0, x: -12 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -12 }}
          transition={APPLE_SPRING}
          className={cn(
            'flex min-h-0 flex-1 flex-col',
            compactDesktop && 'min-h-[min(28rem,calc(100dvh-2rem))]',
          )}
        >
          <AppHeader collapsed={collapsed} />
          {loadingStatus === 'error' ? (
            <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-12 text-center">
              <span className="flex size-10 items-center justify-center rounded-full bg-destructive/10">
                <AlertTriangle className="size-5 text-destructive" strokeWidth={1.75} />
              </span>
              <p className="mac-title2 mt-4 text-foreground">Couldn’t load campus data</p>
              <p className="mac-callout mt-1.5 max-w-[26rem] text-muted-foreground">
                {loadingError ?? 'Something went wrong while loading availability.'}
              </p>
              <Button onClick={() => void init()} size="sm" className="mt-4 rounded-full">
                <RefreshCw className="size-3.5" strokeWidth={1.8} />
                Retry
              </Button>
            </div>
          ) : (
            <>
              <div className={cn('shrink-0 transition-[padding] duration-200', collapsed && 'pt-1.5')}>
                <SearchBar />
              </div>
              <ModeTabs scrolled={listScrolled} />
              {showDetail ? (
                <Suspense fallback={<DetailFallback />}>
                  <BuildingDetail />
                </Suspense>
              ) : (
                <BuildingList onScrolledChange={setListScrolled} />
              )}
            </>
          )}
        </m.div>
      )}
    </AnimatePresence>
  );
}
