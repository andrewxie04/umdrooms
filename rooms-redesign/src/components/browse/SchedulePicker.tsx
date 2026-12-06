import { memo, useState } from 'react';
import { ArrowRight, CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { DayPicker } from 'react-day-picker';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { useCampusStore } from '@/lib/store';
import { campusDateTime, campusFormat, scheduleEnd, validSchedule } from '@/lib/schedule';

function formatOffsetDayKey(offsetDays: number): { key: string; date: Date } {
  const base = new Date(`${campusFormat(new Date(), 'yyyy-MM-dd')}T12:00:00`);
  base.setDate(base.getDate() + offsetDays);
  const key = `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, '0')}-${String(base.getDate()).padStart(2, '0')}`;
  return { key, date: base };
}

export const SchedulePicker = memo(function SchedulePicker() {
  const start = useCampusStore((s) => s.scheduleDate);
  const duration = useCampusStore((s) => s.scheduleDurationMin);
  const apply = useCampusStore((s) => s.setScheduleWindow);
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState(() => campusFormat(start, 'yyyy-MM-dd'));
  const [month, setMonth] = useState(() => new Date(`${day}T12:00:00`));
  const [time, setTime] = useState(() => campusFormat(start, 'HH:mm'));
  const [minutes, setMinutes] = useState(() => String(duration));

  const [hour, minute] = time.split(':').map(Number);
  const isPM = hour >= 12;
  const setClock = (h: number, m: number) =>
    setTime(`${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`);

  const proposed = open ? campusDateTime(day, time) : null;
  const valid = open ? Boolean(proposed && validSchedule(proposed, Number(minutes))) : false;

  const selectClass =
    'apple-recessed h-9 min-w-0 flex-1 rounded-[10px] px-2.5 text-[13px] font-medium tabular-nums text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40';

  function edit() {
    const date = campusFormat(start, 'yyyy-MM-dd');
    setDay(date);
    setMonth(new Date(`${date}T12:00:00`));
    setTime(campusFormat(start, 'HH:mm'));
    setMinutes(String(duration));
    setOpen(true);
  }

  return (
    <>
      <button
        type="button"
        onClick={edit}
        className="apple-glass-card group flex w-full items-center gap-2.5 rounded-[12px] px-3 py-2 text-left transition-colors hover:bg-white/85 dark:hover:bg-white/[0.09]"
      >
        <CalendarDays className="size-4 shrink-0 text-primary" strokeWidth={1.75} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="mac-headline block truncate text-foreground">
            {campusFormat(start, 'EEE, MMM d')}
          </span>
          <span className="mac-subhead mt-0.5 block truncate tabular-nums text-muted-foreground">
            {campusFormat(start, 'h:mm a')} – {campusFormat(scheduleEnd(start, duration), 'h:mm a')} · {duration / 60}h
          </span>
        </span>
        <span className="mac-caption inline-flex h-6 shrink-0 items-center rounded-full bg-primary/[0.12] px-2.5 font-semibold text-primary transition-colors group-hover:bg-primary/[0.18] dark:bg-primary/[0.22]">
          Edit
        </span>
      </button>
      <p className="mac-subhead text-muted-foreground">
        Availability for your whole visit · Eastern time
      </p>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          glass
          className="apple-glass-panel flex max-h-[calc(100dvh-2rem)] max-w-[400px] flex-col gap-0 overflow-hidden rounded-[24px] p-0 sm:max-w-[400px]"
        >
          <div className="rooms-scroll flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto overscroll-contain p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:p-5">
            <div className="pr-8">
              <DialogTitle className="mac-title2 text-foreground">Plan your visit</DialogTitle>
              <DialogDescription className="mac-subhead mt-1 text-muted-foreground">
                Choose when you’ll arrive and how long you need.
              </DialogDescription>
            </div>

            {/* Today / Tomorrow segmented quick buttons */}
            <div
              className="apple-recessed flex rounded-full p-[2px]"
              role="group"
              aria-label="Quick date selection"
            >
              {[0, 1].map((offset) => {
                const { key, date } = formatOffsetDayKey(offset);
                const isSelected = day === key;
                return (
                  <button
                    key={offset}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => {
                      setDay(key);
                      setMonth(date);
                    }}
                    className={cn(
                      'h-7 flex-1 rounded-full text-[12px] leading-[15px] transition-colors',
                      isSelected
                        ? 'apple-segmented-thumb font-semibold text-foreground'
                        : 'font-medium text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {offset === 0 ? 'Today' : 'Tomorrow'}
                  </button>
                );
              })}
            </div>

            <DayPicker
              mode="single"
              required
              selected={new Date(`${day}T12:00:00`)}
              month={month}
              onMonthChange={setMonth}
              onSelect={(date) => {
                if (date) {
                  setDay(
                    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`,
                  );
                }
              }}
              className="apple-glass-card relative w-full rounded-[16px] p-2.5 sm:p-3"
              classNames={{
                months: 'relative',
                month: 'w-full',
                month_caption: 'flex h-8 items-center justify-center mac-headline text-foreground',
                nav: 'absolute inset-x-0 top-0 flex items-center justify-between',
                button_previous:
                  'apple-recessed inline-flex size-7 items-center justify-center rounded-full text-foreground/80 transition-colors hover:bg-foreground/[0.08] hover:text-foreground',
                button_next:
                  'apple-recessed inline-flex size-7 items-center justify-center rounded-full text-foreground/80 transition-colors hover:bg-foreground/[0.08] hover:text-foreground',
                month_grid: 'mt-1.5 w-full table-fixed border-collapse',
                weekday: 'h-7 text-center mac-caption text-muted-foreground',
                day: 'p-0 text-center sm:p-0.5',
                day_button:
                  'mx-auto flex size-8 items-center justify-center rounded-full text-[13px] font-medium tabular-nums transition-colors hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-primary',
                today:
                  '[&_button]:font-semibold [&_button]:text-primary [&_button]:ring-1 [&_button]:ring-inset [&_button]:ring-primary/60',
                selected:
                  '[&_button]:!bg-[#0088FF] [&_button]:!font-semibold [&_button]:!text-white [&_button]:!ring-0 [&_button]:shadow-[0_1px_4px_rgba(0,136,255,0.35)] [&_button:hover]:!bg-[#0088FF] dark:[&_button]:!bg-[#0091FF] dark:[&_button:hover]:!bg-[#0091FF]',
                outside: '[&_button]:text-muted-foreground/40',
                hidden: 'invisible',
              }}
              components={{
                Chevron: ({ orientation }) =>
                  orientation === 'left' ? (
                    <ChevronLeft className="size-4" strokeWidth={1.85} />
                  ) : (
                    <ChevronRight className="size-4" strokeWidth={1.85} />
                  ),
              }}
            />

            {/* Time controls with segmented AM/PM pill toggle */}
            <div className="space-y-1.5">
              <p className="mac-section-header text-muted-foreground">Arrive at</p>
              <div className="flex items-center gap-1.5 sm:gap-2">
                <select
                  aria-label="Arrival hour"
                  value={hour % 12 || 12}
                  onChange={(e) =>
                    setClock((Number(e.target.value) % 12) + (isPM ? 12 : 0), minute)
                  }
                  className={selectClass}
                >
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Arrival minute"
                  value={minute}
                  onChange={(e) => setClock(hour, Number(e.target.value))}
                  className={selectClass}
                >
                  {Array.from({ length: 60 }, (_, i) => i).map((m) => (
                    <option key={m} value={m}>
                      {String(m).padStart(2, '0')}
                    </option>
                  ))}
                </select>
                <div
                  className="apple-recessed inline-flex h-9 shrink-0 items-center rounded-full p-[2px]"
                  role="group"
                  aria-label="Arrival AM or PM"
                >
                  {(['AM', 'PM'] as const).map((period) => {
                    const active = (period === 'PM') === isPM;
                    return (
                      <button
                        key={period}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          setClock((hour % 12) + (period === 'PM' ? 12 : 0), minute)
                        }
                        className={cn(
                          'h-8 rounded-full px-2.5 text-[12px] leading-[15px] transition-colors sm:px-3',
                          active
                            ? 'apple-segmented-thumb font-semibold text-foreground'
                            : 'font-medium text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {period}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Duration input + cohesive presets */}
            <div className="space-y-2">
              <label className="mac-callout flex items-center justify-between gap-3 text-foreground">
                <span>I need a space for</span>
                <span className="flex items-center gap-2">
                  <input
                    aria-label="Visit duration in hours"
                    type="number"
                    min="0.25"
                    max="12"
                    step="0.25"
                    value={minutes === '' ? '' : Number(minutes) / 60}
                    onChange={(e) =>
                      setMinutes(
                        e.target.value === '' ? '' : String(Math.round(Number(e.target.value) * 60)),
                      )
                    }
                    className="apple-recessed h-9 w-20 rounded-[10px] px-2.5 text-center text-[13px] font-medium tabular-nums text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                  />
                  <span className="mac-subhead text-muted-foreground">hours</span>
                </span>
              </label>

              <div
                className="apple-recessed flex rounded-full p-[2px]"
                role="group"
                aria-label="Visit duration presets"
              >
                {[30, 60, 120, 180].map((n) => {
                  const active = Number(minutes) === n;
                  return (
                    <button
                      key={n}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setMinutes(String(n))}
                      className={cn(
                        'h-7 flex-1 rounded-full text-[12px] tabular-nums transition-colors',
                        active
                          ? 'apple-segmented-thumb font-semibold text-foreground'
                          : 'font-medium text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {n < 60 ? '30m' : `${n / 60}h`}
                    </button>
                  );
                })}
              </div>
            </div>

            <p
              className="mac-subhead text-center tabular-nums text-muted-foreground"
              role="status"
            >
              {valid && proposed
                ? `${campusFormat(proposed, 'EEE, MMM d')} · ${campusFormat(proposed, 'h:mm a')}–${campusFormat(scheduleEnd(proposed, Number(minutes)), 'h:mm a')} Eastern time`
                : 'Choose 0.25–12 hours, ending before midnight on the same day.'}
            </p>

            <button
              type="button"
              disabled={!valid}
              onClick={() => {
                if (valid && proposed) {
                  apply(proposed, Number(minutes));
                  setOpen(false);
                }
              }}
              className="flex h-10 shrink-0 w-full items-center justify-between rounded-[10px] bg-gradient-to-b from-[#2CA0FF] to-[#0088FF] px-4 text-[13px] font-semibold text-white shadow-[inset_0_0.5px_0_rgba(255,255,255,0.35),0_2px_8px_rgba(0,136,255,0.28)] transition-opacity hover:opacity-95 active:opacity-90 disabled:pointer-events-none disabled:opacity-40"
            >
              <span>Find a space</span>
              <ArrowRight className="size-4" strokeWidth={1.85} />
            </button>

            <p className="mac-caption text-center text-muted-foreground">
              Checks the full time window. Does not reserve a room.
            </p>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
});
