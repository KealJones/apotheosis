import { ListChecks } from "lucide-react";

import { listCommitments, COMMITMENT_SOURCES } from "@/lib/data";
import type { CommitmentSource, CommitmentStatus } from "@/lib/data";
import { PageShell } from "@/components/page-shell";
import { EmptyState } from "@/components/empty-state";
import { StatusBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { List, ListItem } from "@/components/ui/list";
import { CommitmentFilters } from "@/components/commitments/commitment-filters";
import { CommitmentRowActions } from "@/components/commitments/commitment-row-actions";

const STATUSES: readonly CommitmentStatus[] = ["open", "snoozed", "done", "dismissed"];

type Params = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function CommitmentsPage({ searchParams }: PageProps<"/commitments">) {
  const params = (await searchParams) as Params;
  const sourceParam = first(params.source);
  const statusParam = first(params.status);

  const source = sourceParam && (COMMITMENT_SOURCES as readonly string[]).includes(sourceParam)
    ? (sourceParam as CommitmentSource)
    : undefined;
  const status = statusParam && STATUSES.includes(statusParam as CommitmentStatus)
    ? (statusParam as CommitmentStatus)
    : undefined;

  const { commitments, total } = listCommitments({ source, status, limit: 200 });

  return (
    <PageShell
      title="Commitments"
      description="What you said you'd do, from every source"
      dateRange={false}
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CommitmentFilters
            sources={COMMITMENT_SOURCES}
            statuses={STATUSES}
            source={source ?? "all"}
            status={status ?? "all"}
          />
          <p className="text-xs text-muted-foreground tabular-nums">{total} matching</p>
        </div>

        {commitments.length === 0 ? (
          <EmptyState
            icon={ListChecks}
            title="Nothing matches this filter"
            description="Try another source or status."
          />
        ) : (
          <List>
            {commitments.map((c) => {
              const isActionable = c.status === "open" || c.status === "snoozed";
              const statusKey = c.status === "dismissed" && c.is_not_a_thing ? "not_a_thing" : c.status;

              return (
                <ListItem key={c.id}>
                  <div className="flex items-start justify-between gap-3">
                    <p className="min-w-0 text-sm font-medium">{c.title}</p>
                    <StatusBadge status={statusKey} />
                  </div>
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <Badge variant="outline">{c.source}</Badge>
                    {c.counterparty && <span>{c.counterparty}</span>}
                    {c.due_hint && <span>due {c.due_hint}</span>}
                    <span className="tabular-nums">
                      detected {new Date(c.detected_at * 1000).toLocaleDateString()}
                    </span>
                  </p>
                  {c.detail && <p className="max-w-4xl text-sm text-pretty text-muted-foreground">{c.detail}</p>}
                  {!isActionable && c.resolution_note && (
                    <p className="text-xs text-muted-foreground">Note: {c.resolution_note}</p>
                  )}
                  {isActionable && (
                    <div className="pt-1">
                      <CommitmentRowActions id={c.id} sourceUrl={c.source_url} />
                    </div>
                  )}
                </ListItem>
              );
            })}
          </List>
        )}
      </div>
    </PageShell>
  );
}
