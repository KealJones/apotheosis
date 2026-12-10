import { cn } from "cn";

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
  // Projects
  active: { tone: "success", label: "Active" },
  paused: { tone: "warning", label: "Paused" },
  archived: { tone: "neutral", label: "Archived" },
};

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
