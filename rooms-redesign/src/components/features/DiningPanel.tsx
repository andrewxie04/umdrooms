// src/components/features/DiningPanel.tsx
//
// Dining hall detail panel, shown when the store selection is
// { kind: 'dining' }. Ports the legacy Sidebar.js dining card behavior:
//   - live status badge + summary (getDiningStatusInfo)
//   - hall hours for the active reference time
//   - menu browsing by day (prev/next/today + date input) with per-day fetch
//     through /.netlify/functions/dining-status and a local cache
//   - meal tabs (Breakfast/Lunch/Dinner/Brunch) with station sections and
//     menu items (linked to nutrition pages when URLs exist)
//   - retail venues render their subvenue shops with per-shop status
//   - external full-menu page link + walking directions

import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { fromZonedTime } from 'date-fns-tz';
import { ExternalLink, Navigation, UtensilsCrossed } from 'lucide-react';
import { CAMPUS_ZONE, campusFormat } from '@/lib/schedule';
import { useCampusStore } from '@/lib/store';
import {
  fetchDiningHallsForDate,
  getDiningHoursLabel,
  getDiningStatusInfo,
  getRecommendedDiningMealName,
  getRetailSubvenueStatusInfo,
  isRetailDiningVenue,
} from '@/lib/diningData.js';
import { playSelectionHaptic } from '@/lib/haptics.js';
import { cn } from '@/lib/utils';
import type { Status } from '@/types/campus';
import {
  DaySwitcher,
  DetailBlock,
  EmptyState,
  ErrorNote,
  GhostButton,
  LoadingNote,
  PanelFrame,
  PrimaryButton,
  SectionHeader,
  StatusBadge,
  openWalkingDirections,
} from './ui-bits';

interface DiningItem {
  name?: string;
  url?: string;
}

interface DiningSection {
  name?: string;
  items?: DiningItem[];
}

interface DiningMeal {
  name?: string;
  sections?: DiningSection[];
}

interface DiningSubvenue {
  id?: string;
  name?: string;
  hoursLabel?: string;
}

interface DiningHallRecord {
  id?: string | number;
  name?: string;
  dateKey?: string;
  kind?: string;
  pageUrl?: string;
  description?: string;
  paymentNote?: string;
  meals?: DiningMeal[];
  subvenues?: DiningSubvenue[];
}

function isDiningHallRecord(value: unknown): value is DiningHallRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function diningHalls(value: unknown): DiningHallRecord[] {
  return Array.isArray(value) ? value.filter(isDiningHallRecord) : [];
}

function errorMessage(error: unknown, fallback: string): string {
  if (typeof error === 'object' && error !== null && 'message' in error) {
    const message = error.message;
    if (typeof message === 'string' && message) return message;
  }
  return fallback;
}

const EMPTY_MEALS: DiningMeal[] = [];

interface BrowseState {
  key: string;
  status: 'idle' | 'loading' | 'ready' | 'error';
  hall: DiningHallRecord | null;
  error: string | null;
}

const EMPTY_BROWSE: BrowseState = { key: '', status: 'idle', hall: null, error: null };

function toContractStatus(displayStatus: string | null | undefined): Status {
  if (displayStatus === 'Available') return 'available';
  if (displayStatus === 'Opening Soon') return 'opening-soon';
  return 'unavailable';
}

export const DiningPanel = memo(function DiningPanel() {
  const selectedId = useCampusStore((s) => (s.selected?.kind === 'dining' ? String(s.selected.id) : null));
  const storeHall = useCampusStore((s) =>
    s.selected?.kind === 'dining'
      ? s.dining.find((h) => String(h.id) === String(s.selected!.id))
      : undefined,
  );
  const viewMode = useCampusStore((s) => s.viewMode);
  const scheduleDate = useCampusStore((s) => (s.viewMode === 'schedule' ? s.scheduleDate : null));
  const activeDateKey = useCampusStore((s) => s.activeDateKey);
  const clearSelection = useCampusStore((s) => s.clearSelection);

  const isDining = selectedId !== null;

  // The store's hall record is only valid for its own dateKey (the active day).
  const storeDateKey: string = storeHall?.raw?.dateKey || activeDateKey;

  const [browseSelection, setBrowseSelection] = useState<{ selectionId: string | null; key: string }>({
    selectionId: selectedId,
    key: storeDateKey,
  });
  const browseKey =
    browseSelection.selectionId === selectedId ? browseSelection.key : storeDateKey;
  const browseContextKey = `${selectedId ?? ''}:${browseKey}`;

  const [cachedByDate, setCachedByDate] = useState<Record<string, DiningHallRecord[]>>({});
  const [fetchError, setFetchError] = useState<{ key: string; message: string } | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [mealSelection, setMealSelection] = useState<{ key: string; name: string }>({
    key: '',
    name: '',
  });
  const requestRef = useRef(0);

  const browsingStoreDay = !browseKey || browseKey === storeDateKey;
  const cachedList = !browsingStoreDay && browseKey ? cachedByDate[browseKey] : undefined;

  // Fetch menus when browsing a day other than the one backing the store hall.
  useEffect(() => {
    if (!isDining || !selectedId || browsingStoreDay || !browseKey || cachedList) {
      return;
    }
    const targetKey = `${selectedId}:${browseKey}`;
    const requestId = ++requestRef.current;
    fetchDiningHallsForDate(browseKey)
      .then((halls: unknown) => {
        if (requestRef.current !== requestId) return;
        const list = diningHalls(halls);
        setCachedByDate((prev) => ({ ...prev, [browseKey]: list }));
        setFetchError((prev) => (prev?.key === targetKey ? null : prev));
      })
      .catch((err: unknown) => {
        if (requestRef.current !== requestId) return;
        setFetchError({
          key: targetKey,
          message: errorMessage(err, 'Could not load menus for that day.'),
        });
      });
  }, [browseKey, browsingStoreDay, cachedList, isDining, retryCount, selectedId]);

  const browse: BrowseState = useMemo(() => {
    if (!isDining || browsingStoreDay || !selectedId) return EMPTY_BROWSE;
    if (cachedList) {
      const hall = cachedList.find((h) => String(h.id ?? h.name) === selectedId) || null;
      return {
        key: browseContextKey,
        status: 'ready',
        hall,
        error: hall ? null : 'No dining data for this date.',
      };
    }
    if (fetchError?.key === browseContextKey) {
      return {
        key: browseContextKey,
        status: 'error',
        hall: null,
        error: fetchError.message,
      };
    }
    return { key: browseContextKey, status: 'loading', hall: null, error: null };
  }, [browseContextKey, browsingStoreDay, cachedList, fetchError, isDining, selectedId]);
  const storeRawHall: unknown = storeHall?.raw;
  const rawHall: DiningHallRecord | null = browsingStoreDay
    ? isDiningHallRecord(storeRawHall) ? storeRawHall : null
    : browse.hall;

  // Reference time: "now" in Now mode, scheduleDate in Schedule mode for the
  // active store day, or noon when browsing another date.
  const referenceDate = useMemo(() => {
    if (viewMode === 'now' && browsingStoreDay && storeDateKey === activeDateKey) {
      return new Date();
    }
    if (viewMode === 'schedule' && browsingStoreDay && scheduleDate) {
      return scheduleDate;
    }
    return fromZonedTime(`${browseKey || activeDateKey}T12:00:00`, CAMPUS_ZONE);
  }, [viewMode, browsingStoreDay, storeDateKey, activeDateKey, browseKey, scheduleDate]);

  const statusInfo = useMemo(
    () => (rawHall ? getDiningStatusInfo(rawHall, referenceDate) : null),
    [rawHall, referenceDate]
  );
  const hoursLabel = useMemo(
    () => (rawHall ? getDiningHoursLabel(rawHall, referenceDate) : ''),
    [rawHall, referenceDate]
  );

  const isRetail = rawHall ? isRetailDiningVenue(rawHall) : false;
  const meals = useMemo(
    () => (Array.isArray(rawHall?.meals) ? rawHall.meals : EMPTY_MEALS),
    [rawHall]
  );

  const recommendedMealName = useMemo(() => {
    if (!rawHall || isRetail) return '';
    return getRecommendedDiningMealName(rawHall, referenceDate) || meals[0]?.name || '';
  }, [rawHall, isRetail, referenceDate, meals]);

  const mealName =
    mealSelection.key === browseContextKey && meals.some((m) => m?.name === mealSelection.name)
      ? mealSelection.name
      : recommendedMealName;

  const selectedMeal = meals.find((m) => m?.name === mealName) || null;

  if (!isDining) return null;

  return (
    <PanelFrame eyebrow="Dining" title={storeHall?.name ?? 'Dining'} onBack={clearSelection}>
      {!storeHall ? (
        <LoadingNote>Loading dining details…</LoadingNote>
      ) : (
        <>
          {/* Live status */}
          {statusInfo ? (
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge
                status={toContractStatus(statusInfo.status)}
                label={statusInfo.badgeLabel || 'Unknown'}
              />
              {viewMode === 'schedule' && browsingStoreDay && scheduleDate ? (
                <span className="mac-subhead tabular-nums text-muted-foreground">
                  as of {campusFormat(scheduleDate, 'EEE, MMM d h:mm a')}
                </span>
              ) : null}
              {statusInfo.summary ? (
                <span className="mac-callout tabular-nums text-muted-foreground">{statusInfo.summary}</span>
              ) : null}
            </div>
          ) : null}

          {/* Actions */}
          <div className="mt-3 flex flex-wrap gap-2">
            <PrimaryButton
              onClick={() => {
                playSelectionHaptic();
                openWalkingDirections(storeHall.lat, storeHall.lng);
              }}
            >
              <Navigation className="size-3.5" strokeWidth={1.85} aria-hidden />
              Walking directions
            </PrimaryButton>
            {rawHall?.pageUrl ? (
              <GhostButton
                onClick={() => {
                  playSelectionHaptic();
                  window.open(rawHall.pageUrl, '_blank', 'noopener,noreferrer');
                }}
              >
                {isRetail ? 'View Hours Page' : 'View Full Menu'}
                <ExternalLink className="size-3.5" strokeWidth={1.75} aria-hidden />
              </GhostButton>
            ) : null}
          </div>

          {/* Day browser (residential halls only, matches legacy behavior) */}
          {!isRetail ? (
            <div className="mt-5">
              <DaySwitcher
                label="Dining Date"
                dateKey={browseKey}
                onChange={(key) => {
                  playSelectionHaptic();
                  setFetchError(null);
                  setBrowseSelection({ selectionId: selectedId, key });
                }}
              />
              <div className="mt-2 space-y-2">
                {browse.status === 'loading' ? (
                  <LoadingNote>Loading menu…</LoadingNote>
                ) : null}
                {browse.status === 'error' && browse.error ? (
                  <ErrorNote
                    message={browse.error}
                    onRetry={() => {
                      setFetchError(null);
                      setRetryCount((c) => c + 1);
                    }}
                  />
                ) : null}
              </div>
            </div>
          ) : null}

          {browse.status === 'ready' && !rawHall ? (
            <div className="mt-4">
              <EmptyState
                icon={<UtensilsCrossed className="size-5" strokeWidth={1.75} />}
                title="No menu posted"
                body="This hall has no posted dining data for the selected date."
              />
            </div>
          ) : null}

          {/* Hours */}
          {!isRetail && hoursLabel ? (
            <DetailBlock label="Hours">
              <span className="tabular-nums">{hoursLabel}</span>
            </DetailBlock>
          ) : null}

          {/* Retail venue: shops + per-shop status */}
          {isRetail && rawHall ? (
            <>
              <DetailBlock label="Location">
                <p>{rawHall.description || 'Retail dining venue on campus.'}</p>
                {rawHall.paymentNote ? (
                  <p className="mac-subhead mt-1.5 text-muted-foreground">{rawHall.paymentNote}</p>
                ) : null}
              </DetailBlock>
              <SectionHeader className="mb-1.5 px-0.5">Shops</SectionHeader>
              {(Array.isArray(rawHall.subvenues) ? rawHall.subvenues : []).length ? (
                <div className="apple-glass-card divide-y divide-black/[0.06] rounded-[12px] dark:divide-white/[0.08]">
                  {rawHall.subvenues!.map((sub) => {
                    const subInfo = getRetailSubvenueStatusInfo(rawHall, sub, referenceDate);
                    return (
                      <div
                        key={sub.id || sub.name}
                        className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                      >
                        <div className="min-w-0">
                          <div className="mac-headline truncate text-foreground">
                            {sub.name}
                          </div>
                          <div className="mac-subhead mt-0.5 tabular-nums text-muted-foreground">
                            {sub.hoursLabel || 'Closed'}
                          </div>
                        </div>
                        <StatusBadge
                          status={toContractStatus(subInfo.status)}
                          label={subInfo.badgeLabel}
                          className="shrink-0"
                        />
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="apple-glass-card mac-callout rounded-[12px] px-3.5 py-2.5 text-muted-foreground">
                  No posted hours for this date yet.
                </p>
              )}
            </>
          ) : null}

          {/* Residential hall: meal tabs + menu sections */}
          {!isRetail && rawHall ? (
            <>
              {meals.length ? (
                <div className="mt-5">
                  <SectionHeader className="mb-1.5 mt-0 px-0.5">Meals</SectionHeader>
                  <div className="apple-recessed flex w-fit max-w-full flex-wrap gap-1 rounded-[12px] p-1">
                    {meals.map((meal) => {
                      const active = selectedMeal?.name === meal?.name;
                      return (
                        <button
                          key={meal?.name}
                          type="button"
                          aria-pressed={active}
                          onClick={() => {
                            playSelectionHaptic();
                            setMealSelection({ key: browseContextKey, name: meal?.name || '' });
                          }}
                          className={cn(
                            'mac-callout rounded-[8px] px-3 py-1.5 transition-all',
                            active
                              ? 'apple-segmented-thumb font-semibold text-foreground'
                              : 'text-muted-foreground hover:text-foreground'
                          )}
                        >
                          {meal?.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {selectedMeal ? (
                <div className="mt-4">
                  <SectionHeader className="mb-1.5 mt-0 px-0.5">{selectedMeal.name} Menu</SectionHeader>
                  <div className="space-y-2.5">
                    {(Array.isArray(selectedMeal.sections) ? selectedMeal.sections : []).map(
                      (section) => (
                        <div key={section?.name} className="apple-glass-card rounded-[12px] p-3">
                          <div className="mac-headline mb-2 flex items-center gap-2 text-foreground">
                            <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-primary" />
                            {section?.name}
                          </div>
                          <div className="flex flex-wrap gap-1.5 pl-3.5">
                            {(Array.isArray(section?.items) ? section.items : []).map(
                              (item, itemIdx) =>
                                item?.url ? (
                                  <a
                                    key={`${section?.name}-${item?.name}-${itemIdx}`}
                                    href={item.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="apple-recessed mac-subhead max-w-full break-words rounded-[8px] px-2.5 py-1 font-medium text-foreground/90 transition-colors hover:bg-primary/[0.12] hover:text-primary"
                                  >
                                    {item?.name}
                                  </a>
                                ) : (
                                  <span
                                    key={`${section?.name}-${item?.name}-${itemIdx}`}
                                    className="apple-recessed mac-subhead max-w-full break-words rounded-[8px] px-2.5 py-1 text-foreground/85"
                                  >
                                    {item?.name}
                                  </span>
                                )
                            )}
                          </div>
                        </div>
                      )
                    )}
                  </div>
                </div>
              ) : meals.length ? null : browse.status !== 'loading' ? (
                <div className="mt-4">
                  <EmptyState
                    icon={<UtensilsCrossed className="size-5" strokeWidth={1.75} />}
                    title="No meal details posted"
                    body="No meal details are posted for this date yet."
                  />
                </div>
              ) : null}
            </>
          ) : null}
        </>
      )}
    </PanelFrame>
  );
});

export default DiningPanel;
