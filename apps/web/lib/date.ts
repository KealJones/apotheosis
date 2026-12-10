/**
 * Local (server-machine) calendar date as YYYY-MM-DD - matches the convention
 * `@apotheosis/core`'s `getStandupDraft()` defaults to when no `date` is passed, so a
 * standup generated here for "today" lines up with what the standup panel checks against.
 */
export function todayLocalDate(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

const DATE_TIME: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" };

/** "Dec 10, 1:18 PM": compact enough for dense rows and headers. */
export function formatDateTime(value: string | number | Date): string {
  return new Date(value).toLocaleString(undefined, DATE_TIME);
}

/** "1:18 PM" */
export function formatTime(value: string | number | Date): string {
  return new Date(value).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

export function formatRange(since: string | number | Date, until: string | number | Date): string {
  return `${formatDateTime(since)} – ${formatDateTime(until)}`;
}

/** "45s", "12m", "1h 05m"; null for unknown. */
export function formatDuration(seconds: number | null | undefined): string | null {
  if (seconds == null || seconds <= 0) return null;
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins}m`;
  return `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, "0")}m`;
}
