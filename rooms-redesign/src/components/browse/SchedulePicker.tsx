import { useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, ArrowRight } from 'lucide-react';
import { DayPicker } from 'react-day-picker';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { useCampusStore } from '@/lib/store';
import { campusDateTime, campusFormat, scheduleEnd, validSchedule } from '@/lib/schedule';

export function SchedulePicker() {
  const start = useCampusStore(s => s.scheduleDate);
  const duration = useCampusStore(s => s.scheduleDurationMin);
  const apply = useCampusStore(s => s.setScheduleWindow);
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState(campusFormat(start, 'yyyy-MM-dd'));
  const [month, setMonth] = useState(new Date(`${day}T12:00:00`));
  const [time, setTime] = useState(campusFormat(start, 'HH:mm'));
  const [minutes, setMinutes] = useState(String(duration));
  const [hour, minute] = time.split(':').map(Number);
  const setClock = (h: number, m: number) => setTime(`${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}`);
  const proposed = campusDateTime(day, time);
  const valid = proposed && validSchedule(proposed, Number(minutes));
  const field = 'apple-recessed h-10 w-full rounded-xl px-3 text-sm text-foreground focus:border-primary/50 focus:ring-2 focus:ring-primary/20';
  function edit() {
    const date = campusFormat(start, 'yyyy-MM-dd');
    setDay(date); setMonth(new Date(`${date}T12:00:00`));
    setTime(campusFormat(start, 'HH:mm')); setMinutes(String(duration)); setOpen(true);
  }
  return <>
    <button onClick={edit} className="apple-glass-card flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-white/85 dark:hover:bg-white/[0.09]">
      <CalendarDays className="size-4 shrink-0 text-primary" />
      <span className="flex-1 text-sm"><span className="block font-semibold">{campusFormat(start, 'EEE, MMM d')}</span>
        <span className="text-xs text-muted-foreground">{campusFormat(start, 'h:mm a')} – {campusFormat(scheduleEnd(start, duration), 'h:mm a')} · {duration / 60}h</span>
      </span><span className="text-xs font-semibold text-primary">Edit</span>
    </button>
    <p className="text-[11px] text-muted-foreground">Availability for your whole visit · Eastern time</p>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="apple-glass-panel max-h-[90dvh] w-[calc(100%-2rem)] max-w-[420px] overflow-y-auto rounded-[22px] p-5 sm:max-w-[420px]">
        <div className="pr-5"><DialogTitle className="rooms-editorial-title text-2xl font-semibold tracking-tight">Plan your visit</DialogTitle>
          <DialogDescription className="mt-1.5 text-sm">Choose when you’ll arrive and how long you need.</DialogDescription></div>
        <div className="flex gap-2">{[0, 1].map(offset => {
          const today = new Date(`${campusFormat(new Date(), 'yyyy-MM-dd')}T12:00:00`);
          today.setDate(today.getDate() + offset);
          const key = `${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,'0')}-${String(today.getDate()).padStart(2,'0')}`;
          return <button key={offset} onClick={() => {setDay(key); setMonth(today);}} className="apple-recessed h-8 rounded-full px-4 text-xs font-semibold text-foreground transition-colors hover:bg-foreground/[0.08]">{offset ? 'Tomorrow' : 'Today'}</button>;
        })}</div>
        <DayPicker mode="single" required selected={new Date(`${day}T12:00:00`)} month={month} onMonthChange={setMonth}
          onSelect={date => {if(date) setDay(`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`);}}
          className="apple-glass-card relative w-full rounded-2xl p-3"
          classNames={{months:'relative', month:'w-full', month_caption:'flex h-10 items-center justify-center text-sm font-semibold',
            nav:'absolute inset-x-0 top-0 flex justify-between', button_previous:'flex size-9 items-center justify-center rounded-full hover:bg-foreground/[0.06]', button_next:'flex size-9 items-center justify-center rounded-full hover:bg-foreground/[0.06]',
            month_grid:'w-full table-fixed border-collapse', weekday:'h-8 text-[11px] font-medium text-muted-foreground', day:'p-0 text-center', day_button:'h-9 w-full rounded-full text-sm hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-primary',
            selected:'rounded-full bg-primary text-primary-foreground [&_button:hover]:bg-primary', today:'font-bold text-primary', outside:'text-muted-foreground/50', hidden:'invisible'}}
          components={{Chevron: ({orientation}) => orientation === 'left' ? <ChevronLeft className="size-4"/> : <ChevronRight className="size-4"/>}} />
        <div className="space-y-2">
          <p className="text-xs font-semibold text-muted-foreground">Arrive at</p>
          <div className="grid grid-cols-3 gap-2">
            <select aria-label="Arrival hour" value={hour % 12 || 12} onChange={e => setClock(Number(e.target.value) % 12 + (hour >= 12 ? 12 : 0), minute)} className={field}>
              {Array.from({length:12},(_,i)=>i+1).map(h=><option key={h} value={h}>{h}</option>)}
            </select>
            <select aria-label="Arrival minute" value={minute} onChange={e => setClock(hour, Number(e.target.value))} className={field}>
              {Array.from({length:60},(_,i)=>i).map(m=><option key={m} value={m}>{String(m).padStart(2,'0')}</option>)}
            </select>
            <select aria-label="Arrival AM or PM" value={hour >= 12 ? 'PM':'AM'} onChange={e=>setClock(hour % 12 + (e.target.value === 'PM' ? 12:0),minute)} className={field}><option>AM</option><option>PM</option></select>
          </div>
        </div>
        <label className="flex items-center justify-between gap-3 text-sm font-medium">I need a space for
          <span className="flex items-center gap-2"><input aria-label="Visit duration in hours" type="number" min="0.25" max="12" step="0.25" value={minutes === '' ? '' : Number(minutes)/60} onChange={e => setMinutes(e.target.value === '' ? '' : String(Number(e.target.value)*60))} className={`${field} !w-20 text-center`} /> hours</span>
        </label>
        <div className="flex gap-2" aria-label="Visit duration presets">{[30,60,120,180].map(n => <button key={n} aria-pressed={Number(minutes) === n} onClick={()=>setMinutes(String(n))} className="apple-recessed h-9 flex-1 rounded-full text-xs font-semibold transition-colors aria-pressed:border-primary/40 aria-pressed:bg-primary aria-pressed:text-primary-foreground">{n<60 ? '30 min' : `${n/60} ${n===60?'hour':'hours'}`}</button>)}</div>
        <p className="text-xs leading-relaxed text-muted-foreground" role="status">{valid && proposed ? `${campusFormat(proposed, 'EEE, MMM d')} · ${campusFormat(proposed, 'h:mm a')}–${campusFormat(scheduleEnd(proposed, Number(minutes)), 'h:mm a')} Eastern time` : 'Choose 0.25–12 hours, ending before midnight on the same day.'}</p>
        <button disabled={!valid} onClick={() => {if(valid && proposed) {apply(proposed, Number(minutes)); setOpen(false);}}} className="flex h-11 items-center justify-between rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-sm transition-opacity hover:opacity-90 disabled:opacity-40">Find a space <ArrowRight className="size-4"/></button>
        <p className="text-center text-[11px] text-muted-foreground">Checks the full time window. Does not reserve a room.</p>
      </DialogContent>
    </Dialog>
  </>;
}
