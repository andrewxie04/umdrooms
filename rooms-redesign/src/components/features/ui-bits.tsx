// src/components/features/ui-bits.tsx
//
// Shared building blocks for the Features-owned panels (dining / parking /
// library booking / favorites / legend / boot loader). The Shell agent owns
// its own classroom equivalents — these are deliberately self-contained so
// Stage 2 stays race-free (integration may dedupe later).

import * as React from 'react';
import { ChevronLeft, ChevronRight, Loader2, X } from 'lucide-react';
import { useCampusStore } from '@/lib/store';
import { cn } from '@/lib/utils';
import type { Status } from '@/types/campus';
import {
  todayKey,
  shiftDateKey,
  formatDateKeyLabel,
  useEscapeDismiss,
  STATUS_TONE,
  STATUS_DOT,
} from './ui-bits.helpers';

// Keep the original feature API for existing consumers; utilities live in a non-component module.
// eslint-disable-next-line react-refresh/only-export-components -- Compatibility re-export for the panel helpers.
export { todayKey, parseDateKey, shiftDateKey, formatDateKeyLabel, formatLibCalDateTime, decimalToTimeString, openWalkingDirections, sanitizeHtml, STATUS_TONE, STATUS_DOT } from './ui-bits.helpers';

export function StatusDot({ status, className }: { status: Status; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn('inline-block h-2 w-2 shrink-0 rounded-full', STATUS_DOT[status], className)}
    />
  );
}

export function StatusBadge({
  status,
  label,
  className,
}: {
  status: Status;
  label: string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] font-medium leading-[15px] tabular-nums',
        STATUS_TONE[status],
        className
      )}
    >
      <StatusDot status={status} />
      {label}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Panel chrome
// ---------------------------------------------------------------------------

export function PanelFrame({
  eyebrow,
  title,
  onBack,
  backLabel = 'Back',
  headerActions,
  children,
}: {
  eyebrow: string;
  title: string;
  onBack?: () => void;
  backLabel?: string;
  headerActions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const handleEscape = React.useCallback(() => {
    const { legendOpen, favoritesOpen } = useCampusStore.getState();
    if (!legendOpen && !favoritesOpen) onBack?.();
  }, [onBack]);
  useEscapeDismiss(Boolean(onBack), handleEscape);

  return (
    <div className="flex h-full w-full max-w-full flex-col overflow-hidden">
      <div className="apple-hairline flex shrink-0 items-center gap-2.5 border-b px-3.5 py-2.5">
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            aria-label={backLabel}
            className="apple-recessed inline-flex size-9 shrink-0 items-center justify-center rounded-full text-foreground/85 transition-[background-color,color,transform] hover:bg-foreground/[0.08] hover:text-foreground active:scale-95 sm:size-7"
          >
            <ChevronLeft className="size-4" strokeWidth={1.85} />
          </button>
        ) : null}
        <div className="min-w-0 flex-1">
          <div className="mac-subhead text-muted-foreground">
            {eyebrow}
          </div>
          <h2 className="mac-title3 break-words text-foreground">{title}</h2>
        </div>
        {headerActions}
      </div>
      <div className="rooms-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-3.5 pt-3.5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:px-4 sm:py-4">{children}</div>
    </div>
  );
}

export function SectionHeader({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'mac-section-header mb-2 mt-5 text-muted-foreground first:mt-0',
        className
      )}
    >
      {children}
    </div>
  );
}

export function DetailBlock({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('mt-4 first:mt-0', className)}>
      <SectionHeader className="mb-1.5 mt-0 px-0.5">{label}</SectionHeader>
      <div className="apple-glass-card mac-body rounded-[12px] px-3.5 py-2.5 leading-relaxed text-foreground/90">
        {children}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Feedback bits
// ---------------------------------------------------------------------------

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('size-4 animate-spin text-muted-foreground', className)} strokeWidth={1.75} />;
}

export function LoadingNote({ children }: { children: React.ReactNode }) {
  return (
    <div className="apple-glass-card mac-callout flex items-center gap-2.5 rounded-[12px] px-3.5 py-2.5 text-muted-foreground">
      <Spinner />
      <span>{children}</span>
    </div>
  );
}

export function ErrorNote({
  message,
  onRetry,
  retryLabel = 'Try again',
}: {
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
}) {
  return (
    <div className="mac-callout rounded-[12px] border border-status-unavailable/30 bg-status-unavailable/[0.10] px-3.5 py-2.5 text-status-unavailable">
      <p>{message}</p>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="mac-subhead mt-1.5 font-semibold underline underline-offset-2 hover:opacity-80"
        >
          {retryLabel}
        </button>
      ) : null}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  body,
}: {
  icon?: React.ReactNode;
  title: string;
  body?: string;
}) {
  return (
    <div className="apple-glass-card flex flex-col items-center gap-2 rounded-[12px] px-6 py-9 text-center">
      {icon ? (
        <div className="apple-recessed flex size-9 items-center justify-center rounded-[10px] text-muted-foreground">
          {icon}
        </div>
      ) : null}
      <div className="mac-headline text-foreground">{title}</div>
      {body ? <p className="mac-subhead max-w-[260px] leading-relaxed text-muted-foreground">{body}</p> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------

export function PrimaryButton({
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={cn(
        'inline-flex h-10 items-center justify-center gap-2 rounded-[10px] bg-gradient-to-b from-[#2CA0FF] to-[#0088FF] px-3.5 text-[14px] font-semibold leading-none text-white shadow-[inset_0_0.5px_0_rgba(255,255,255,0.35),0_1.5px_4px_rgba(0,136,255,0.28)] transition-[opacity,transform] hover:opacity-95 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 sm:h-9 sm:text-[13px]',
        className
      )}
      {...props}
    />
  );
}

export function GhostButton({
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={cn(
        'apple-recessed inline-flex h-10 items-center justify-center gap-2 rounded-[10px] px-3.5 text-[14px] font-medium leading-none text-foreground transition-[background-color,transform] hover:bg-foreground/[0.08] active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 sm:h-9 sm:text-[13px] dark:hover:bg-white/[0.11]',
        className
      )}
      {...props}
    />
  );
}

// ---------------------------------------------------------------------------
// Day switcher (ported from the legacy libcal-date-browser pattern)
// ---------------------------------------------------------------------------

export function DaySwitcher({
  label,
  dateKey,
  onChange,
  disabled,
}: {
  label: string;
  dateKey: string;
  onChange: (nextKey: string) => void;
  disabled?: boolean;
}) {
  const isToday = dateKey === todayKey();
  const btnClass =
    'apple-recessed inline-flex size-9 shrink-0 items-center justify-center rounded-[10px] text-foreground/80 transition-[background-color,color,transform] hover:bg-foreground/[0.08] hover:text-foreground active:scale-95 disabled:pointer-events-none disabled:opacity-40 sm:size-8';

  return (
    <div>
      <SectionHeader className="mb-1.5 mt-0 px-0.5">{label}</SectionHeader>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          className={btnClass}
          aria-label="Previous day"
          disabled={disabled || !dateKey}
          onClick={() => onChange(shiftDateKey(dateKey, -1))}
        >
          <ChevronLeft className="size-4" strokeWidth={1.85} />
        </button>
        <label className="apple-recessed mac-callout relative flex h-8 min-w-0 flex-1 cursor-pointer items-center justify-center rounded-[10px] px-3 text-center font-medium tabular-nums text-foreground transition-colors hover:bg-foreground/[0.08] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/50">
          <input
            type="date"
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            value={dateKey}
            disabled={disabled}
            onChange={(e) => {
              if (e.target.value) onChange(e.target.value);
            }}
            aria-label={`Choose ${label.toLowerCase()}`}
          />
          <span>{formatDateKeyLabel(dateKey)}</span>
        </label>
        <button
          type="button"
          className={btnClass}
          aria-label="Next day"
          disabled={disabled || !dateKey}
          onClick={() => onChange(shiftDateKey(dateKey, 1))}
        >
          <ChevronRight className="size-4" strokeWidth={1.85} />
        </button>
        {!isToday ? (
          <button
            type="button"
            className="mac-callout h-8 rounded-[10px] px-2.5 font-semibold text-primary transition-colors hover:bg-primary/10 disabled:pointer-events-none disabled:opacity-40"
            disabled={disabled}
            onClick={() => onChange(todayKey())}
          >
            Today
          </button>
        ) : null}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Close button (sheet headers)
// ---------------------------------------------------------------------------

export function CloseButton({ onClose, label = 'Close' }: { onClose: () => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClose}
      aria-label={label}
      className="apple-recessed inline-flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-[background-color,color,transform] hover:bg-foreground/[0.09] hover:text-foreground active:scale-95 sm:size-7"
    >
      <X className="size-3.5" strokeWidth={1.85} />
    </button>
  );
}
