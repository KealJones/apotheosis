import type { ReactNode } from "react";

import { Card } from "@/components/ui/card";

/** A single headline number: label, value, and an optional one-line hint. */
export function StatCard({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <Card size="sm" className="gap-1 px-4">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="truncate text-2xl font-semibold tracking-tight tabular-nums">{value}</p>
      {hint && <p className="truncate text-xs text-muted-foreground">{hint}</p>}
    </Card>
  );
}
