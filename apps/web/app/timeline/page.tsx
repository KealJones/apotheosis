import { History } from "lucide-react";

import { getTimelineSessions, listProjects } from "@/lib/data";
import { resolveDateRange } from "@/lib/date-range";
import { formatRange } from "@/lib/date";
import { PageShell } from "@/components/page-shell";
import { EmptyState } from "@/components/empty-state";
import { SessionItem } from "@/components/timeline/session-item";
import { List } from "@/components/ui/list";

export default async function TimelinePage({ searchParams }: PageProps<"/timeline">) {
  const params = await searchParams;
  const { since, until } = resolveDateRange(params);

  const { sessions, total_samples } = getTimelineSessions({ since, until });
  const { projects } = listProjects();

  return (
    <PageShell
      title="Timeline"
      description={
        <span className="tabular-nums">
          {sessions.length} session{sessions.length === 1 ? "" : "s"} &middot; {total_samples.toLocaleString()} sample
          {total_samples === 1 ? "" : "s"} &middot; {formatRange(since, until)}
        </span>
      }
    >
      {sessions.length === 0 ? (
        <EmptyState
          icon={History}
          title="No activity captured in this range"
          description="Pick a wider range, or check that the capture daemon is running."
        />
      ) : (
        <List>
          {sessions.map((session) => (
            <SessionItem key={session.sample_ids[0]} session={session} projects={projects} />
          ))}
        </List>
      )}
    </PageShell>
  );
}
