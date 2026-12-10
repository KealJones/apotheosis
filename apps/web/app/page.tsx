import Link from "next/link";
import { AppWindow, CalendarX2 } from "lucide-react";

import {
  getRecentActivity,
  getTodoList,
  getMeetings,
  getLatestStandup,
  getCurrentProjectGuess,
} from "@/lib/data";
import { resolveDateRange } from "@/lib/date-range";
import { formatDateTime, formatDuration, formatRange, todayLocalDate } from "@/lib/date";
import { PageShell } from "@/components/page-shell";
import { EmptyState } from "@/components/empty-state";
import { StatCard } from "@/components/stat-card";
import { StatusBadge } from "@/components/status-badge";
import { StandupPanel } from "@/components/standup/standup-panel";
import { TodoPanel } from "@/components/commitments/todo-panel";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { List, ListItem } from "@/components/ui/list";

export default async function TodayPage({ searchParams }: PageProps<"/">) {
  const params = await searchParams;
  const { since, until } = resolveDateRange(params);

  // Pulled directly from the real Apotheosis SQLite DB via @apotheosis/core,
  // not a hardcoded placeholder. See lib/data.ts for the server-only guard.
  // getRecentActivity caps at 200 rows, so treat an exact 200 as "200+".
  const { samples } = getRecentActivity({ since, until });
  const sampleCountLabel = samples.length === 200 ? "200+" : String(samples.length);

  const appCounts = new Map<string, number>();
  for (const sample of samples) {
    const key = sample.app_name ?? "Unknown";
    appCounts.set(key, (appCounts.get(key) ?? 0) + 1);
  }
  const topApps = [...appCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  const topAppMax = topApps[0]?.[1] ?? 1;

  // Active hours: distinct clock hours (in the selected range) that have at least one sample.
  const activeHours = new Set(samples.map((s) => new Date(s.time).getHours())).size;

  const { todos, total_open } = getTodoList();
  const { meetings } = getMeetings({ since, until });
  const latestStandup = getLatestStandup();
  const projectGuess = getCurrentProjectGuess();

  // Today's To-Do (C6/C8) reads the ranked commitments table, which the scheduled
  // detector runner (packages/core/scripts/run-detectors.mjs) keeps fresh on its own
  // interval, so this page never blocks on `gh` or Ollama itself.
  const today = todayLocalDate();
  const standupInitial =
    latestStandup && latestStandup.date === today
      ? { yesterday: latestStandup.yesterday, today: latestStandup.today, blockers: latestStandup.blockers }
      : null;

  const projectHint =
    projectGuess == null
      ? "Nothing captured in the last 45 minutes."
      : projectGuess.matched
        ? `Matched via ${projectGuess.basis}`
        : `From the last active window${projectGuess.window_title ? `: ${projectGuess.window_title}` : ""}`;

  return (
    <PageShell
      title="Today"
      description={new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Samples captured" value={sampleCountLabel} hint={formatRange(since, until)} />
          <StatCard label="Active hours" value={activeHours} hint="Clock hours with at least one sample" />
          <StatCard
            label="Open commitments"
            value={total_open}
            hint={total_open === 0 ? "All caught up" : `${todos.length} ranked for today`}
          />
          <StatCard
            label={projectGuess?.matched ? "Current project" : "Current project guess"}
            value={
              projectGuess == null
                ? "None"
                : projectGuess.matched
                  ? projectGuess.project_name
                  : (projectGuess.app_name ?? "Unknown")
            }
            hint={<span title={projectHint}>{projectHint}</span>}
          />
        </div>

        <div className="grid items-start gap-4 lg:grid-cols-2">
          <TodoPanel todos={todos} totalOpen={total_open} />

          <Card>
            <CardHeader>
              <CardTitle>Standup</CardTitle>
              <CardDescription>{standupInitial ? "Logged for today" : "Not logged yet"}</CardDescription>
              <CardAction>
                <Link href="/standups" className={buttonVariants({ variant: "ghost", size: "xs" })}>
                  History
                </Link>
              </CardAction>
            </CardHeader>
            <CardContent>
              <StandupPanel today={today} initial={standupInitial} />
            </CardContent>
          </Card>
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Meetings</CardTitle>
              <CardDescription>In the selected range</CardDescription>
              <CardAction>
                <Link href="/meetings" className={buttonVariants({ variant: "ghost", size: "xs" })}>
                  View all
                </Link>
              </CardAction>
            </CardHeader>
            <CardContent>
              {meetings.length === 0 ? (
                <EmptyState
                  icon={CalendarX2}
                  title="No meetings in this range"
                  description="Meetings are recorded automatically when the capture daemon detects a call."
                  className="border-0 py-6"
                />
              ) : (
                <List variant="flush">
                  {meetings.map((m) => {
                    const duration = m.ended_at
                      ? formatDuration((Date.parse(m.ended_at) - Date.parse(m.started_at)) / 1000)
                      : null;
                    return (
                      <ListItem key={m.id} className="py-0">
                        <Link
                          href={`/meetings/${m.id}`}
                          className="-mx-2 flex items-center gap-3 rounded-md px-2 py-2.5 hover:bg-accent/60"
                        >
                          <span className="min-w-0 flex-1 truncate text-sm font-medium">
                            {m.title ?? m.platform ?? "Untitled meeting"}
                          </span>
                          <span className="hidden text-xs text-muted-foreground tabular-nums sm:inline">
                            {formatDateTime(m.started_at)}
                            {duration && ` · ${duration}`}
                          </span>
                          <StatusBadge status={m.transcript_status} />
                        </Link>
                      </ListItem>
                    );
                  })}
                </List>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Top apps</CardTitle>
              <CardDescription>By sample count in range</CardDescription>
            </CardHeader>
            <CardContent>
              {topApps.length === 0 ? (
                <EmptyState icon={AppWindow} title="No samples in this range" className="border-0 py-6" />
              ) : (
                <ul className="flex flex-col gap-3">
                  {topApps.map(([app, count]) => (
                    <li key={app} className="flex flex-col gap-1.5">
                      <div className="flex items-center justify-between gap-3 text-sm">
                        <span className="truncate">{app}</span>
                        <span className="text-muted-foreground tabular-nums">{count}</span>
                      </div>
                      <div className="h-1 overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-foreground/40"
                          style={{ width: `${(count / topAppMax) * 100}%` }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </PageShell>
  );
}
