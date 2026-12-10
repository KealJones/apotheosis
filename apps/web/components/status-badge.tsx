import type { ComponentType, SVGProps } from "react";
import { cn } from "cn";
import { Check, Minus, X } from "lucide-react";

import { Badge } from "@/components/ui/badge";

type Tone = "success" | "warning" | "info" | "danger" | "neutral" | "live";

const TONE_DOT: Record<Tone, string> = {
  success: "bg-success",
  warning: "bg-warning",
  info: "bg-info",
  danger: "bg-destructive",
  neutral: "bg-muted-foreground/50",
  live: "bg-destructive animate-pulse",
};

/**
 * The one place a status string maps to a color, so "done" reads the same on
 * every page. Unknown statuses fall back to neutral with a humanized label.
 */
const STATUS: Record<string, { tone: Tone; label: string }> = {
  // Meetings
  recording: { tone: "live", label: "Recording" },
  pending: { tone: "neutral", label: "Pending" },
  transcribing: { tone: "info", label: "Transcribing" },
  done: { tone: "success", label: "Done" },
  failed: { tone: "danger", label: "Failed" },
  // Commitments
  open: { tone: "info", label: "Open" },
  snoozed: { tone: "warning", label: "Snoozed" },
  dismissed: { tone: "neutral", label: "Dismissed" },
  not_a_thing: { tone: "neutral", label: "Not a thing" },
  // Review criteria
  met: { tone: "success", label: "Met" },
  partial: { tone: "warning", label: "Partial" },
  gap: { tone: "danger", label: "Gap" },
  unscored: { tone: "neutral", label: "Not scored" },
  not_applicable: { tone: "neutral", label: "N/A" },
  // Review statements (one line of a criterion's bar); "met"/"partial" are shared above
  unmet: { tone: "danger", label: "Not met" },
  // Projects
  active: { tone: "success", label: "Active" },
  paused: { tone: "warning", label: "Paused" },
  archived: { tone: "neutral", label: "Archived" },
};

const TONE_TEXT: Record<Tone, string> = {
  success: "text-success",
  warning: "text-warning",
  info: "text-info",
  danger: "text-destructive",
  neutral: "text-muted-foreground",
  live: "text-destructive",
};

/** lucide has no tilde glyph; this one matches its 24px grid and round strokes. */
function Tilde(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M4 14c1.6-3.2 4-4 6.5-2s4.9 1.2 6.5-2" />
    </svg>
  );
}

const TONE_ICON: Partial<Record<Tone, ComponentType<SVGProps<SVGSVGElement>>>> = { success: Check, warning: Tilde, danger: X };

function humanize(status: string) {
  const s = status.replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function StatusBadge({
  status,
  label,
  className,
}: {
  status: string;
  /** Overrides the default label for this status. */
  label?: string;
  className?: string;
}) {
  const entry = STATUS[status] ?? { tone: "neutral" as const, label: humanize(status) };
  return (
    <Badge
      variant="outline"
      data-status={status}
      className={cn(entry.tone === "danger" && "text-destructive", className)}
    >
      <span aria-hidden className={cn("size-1.5 rounded-full", TONE_DOT[entry.tone])} />
      {label ?? entry.label}
    </Badge>
  );
}

/**
 * A bare icon for a status, for inline lists where a badge per line is too heavy: check for
 * success, tilde for warning, x for danger, in the same tone colors as StatusBadge.
 */
export function StatusMark({ status, className }: { status: string; className?: string }) {
  const entry = STATUS[status] ?? { tone: "neutral" as const, label: humanize(status) };
  const Icon = TONE_ICON[entry.tone] ?? Minus;
  return (
    <span data-status={status} title={entry.label} className={cn("inline-flex shrink-0", TONE_TEXT[entry.tone], className)}>
      <Icon aria-hidden className="size-4" strokeWidth={2.5} />
      <span className="sr-only">{entry.label}</span>
    </span>
  );
}
