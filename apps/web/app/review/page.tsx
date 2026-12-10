import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";

import {
  loadRubric,
  scoreReview,
  type CriterionScore,
  type ReviewResult,
  type Rubric,
  type StatementScore,
} from "@/lib/data";
import { Markdown } from "@/components/markdown";
import { PageShell } from "@/components/page-shell";
import { LevelPickers, ReviewActions } from "@/components/review/review-controls";
import { StatCard } from "@/components/stat-card";
import { StatusBadge, StatusMark } from "@/components/status-badge";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

type Params = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

function Expectation({ label, text }: { label: string; text: string | null }) {
  return (
    <div className="flex flex-col gap-1">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      {text ? <Markdown text={text} /> : <p className="text-sm text-muted-foreground">No expectation at this level.</p>}
    </div>
  );
}

/** The target bar, one judged statement per line: marker, statement, and the records behind it. */
function JudgedStatements({ label, bullets, cited }: { label: string; bullets: StatementScore[]; cited: CriterionScore["cited"] }) {
  const byRef = new Map(cited.map((i) => [i.ref, i]));
  return (
    <div className="flex flex-col gap-1">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <ul className="flex flex-col gap-2 text-sm">
        {bullets.map((b, n) => (
          <li key={n} className="flex gap-2" data-statement-status={b.status}>
            <StatusMark status={b.status} className="mt-0.5" />
            <div className="flex min-w-0 flex-col gap-0.5">
              <span>{b.text}</span>
              {b.refs.length > 0 && (
                <span className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                  {b.refs.map((ref) => {
                    const i = byRef.get(ref);
                    return i ? (
                      <Link key={ref} href={i.href} className="truncate underline-offset-4 hover:underline" data-evidence-ref={ref}>
                        {i.title.length > 60 ? `${i.title.slice(0, 60)}...` : i.title}
                      </Link>
                    ) : null;
                  })}
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CriterionCard({ c, review }: { c: CriterionScore; review: ReviewResult }) {
  const targetLabel = `Target: ${review.target_level.code} ${review.target_level.title}`;
  return (
    <Card id={`criterion-${c.criterion_id}`}>
      <CardHeader>
        <CardTitle>{c.title}</CardTitle>
        {c.prompt && <CardDescription>{c.prompt}</CardDescription>}
        <CardAction>
          <StatusBadge status={c.status} />
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="grid gap-4 rounded-lg bg-muted/40 p-3 md:grid-cols-2">
          {c.bullets ? (
            <JudgedStatements label={targetLabel} bullets={c.bullets} cited={c.cited} />
          ) : (
            <Expectation label={targetLabel} text={c.target_expectation} />
          )}
          <Expectation label={`Current: ${review.current_level.code} ${review.current_level.title}`} text={c.current_expectation} />
        </div>

        <div className="flex flex-col gap-1">
          <p className="text-sm">{c.rationale}</p>
          {c.error && <p className="text-xs text-destructive">{c.error}</p>}
          {c.status !== "met" && c.missing && (
            <p className="text-sm text-muted-foreground">
              <span className="font-medium text-foreground">Missing:</span> {c.missing}
            </p>
          )}
        </div>

        {c.cited.length > 0 && (
          <div className="flex flex-col gap-1">
            <p className="text-xs font-medium text-muted-foreground">Evidence ({c.cited.length})</p>
            <ul className="flex flex-col gap-1 text-sm">
              {c.cited.map((i) => (
                <li key={i.ref}>
                  <Link href={i.href} className="underline-offset-4 hover:underline" data-evidence-ref={i.ref}>
                    <span className="text-muted-foreground tabular-nums">{i.date.slice(0, 10)}</span> &middot; {i.title}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}

        {c.rejected_citations.length > 0 && (
          <p className="text-xs text-destructive">
            Dropped {c.rejected_citations.length} citation{c.rejected_citations.length === 1 ? "" : "s"} the model
            invented: {c.rejected_citations.join(", ")}
          </p>
        )}
        {c.writing_violations.length > 0 && (
          <p className="text-xs text-warning">
            Writing rules: {c.writing_violations.map((v) => v.message).join(" ")}
          </p>
        )}

        <p className="text-xs text-muted-foreground">
          {c.sources.length === 0
            ? "No captured source feeds this criterion."
            : c.sources.map((src) => `${src.source} ${src.count}`).join(" · ")}
          {c.evidence_total > c.evidence_considered && c.decided_by === "model" &&
            ` · model saw ${c.evidence_considered} of ${c.evidence_total} (busiest projects and repos first, records spread across the range)`}
          {c.cached && " · cached"}
        </p>
        {c.sources.filter((src) => src.note).map((src) => (
          <p key={src.source} className="text-xs text-muted-foreground">
            {src.source}: {src.note}
          </p>
        ))}
      </CardContent>
    </Card>
  );
}

function Summary({ review }: { review: ReviewResult }) {
  const { summary } = review;
  const pct = summary.coverage == null ? "n/a" : `${Math.round(summary.coverage * 100)}%`;
  const ofTotal = `of ${review.criteria.length} criteria`;
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Coverage"
          value={pct}
          hint={summary.complete ? "All criteria scored" : `Incomplete, ${summary.unscored} not scored`}
        />
        <StatCard label="Met" value={summary.met} hint={ofTotal} />
        <StatCard label="Partial" value={summary.partial} hint={ofTotal} />
        <StatCard
          label="Gap"
          value={summary.gap}
          hint={summary.not_applicable > 0 ? `${ofTotal}, ${summary.not_applicable} n/a` : ofTotal}
        />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Strongest evidence</CardTitle>
          <CardDescription>
            {review.range.since.slice(0, 10)} to {review.range.until.slice(0, 10)} &middot; scored against{" "}
            {review.target_level.code} {review.target_level.title} &middot; model {review.model}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {review.llm_error && <p className="text-sm text-destructive">{review.llm_error}</p>}
          {review.top_evidence.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing cited yet.</p>
          ) : (
            <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm marker:text-muted-foreground">
              {review.top_evidence.map(({ item, cited_by }) => (
                <li key={item.ref}>
                  <Link href={item.href} className="underline-offset-4 hover:underline" data-evidence-ref={item.ref}>
                    <span className="text-muted-foreground tabular-nums">{item.date.slice(0, 10)}</span> &middot;{" "}
                    {item.title}
                  </Link>{" "}
                  <span className="text-muted-foreground">({cited_by.length} criteria)</span>
                </li>
              ))}
            </ol>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default async function ReviewPage({ searchParams }: PageProps<"/review">) {
  const params = (await searchParams) as Params;

  let rubric: Rubric;
  try {
    rubric = loadRubric();
  } catch (err) {
    return (
      <PageShell title="Review">
        <pre className="whitespace-pre-wrap text-sm text-destructive">
          {err instanceof Error ? err.message : String(err)}
        </pre>
      </PageShell>
    );
  }

  // Year to date by default. Written into the URL so the range picker shows it.
  if (!first(params.since)) {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (first(v)) next.set(k, first(v)!);
    // Local-time bounds so the picker reads Jan 1 to today; the scorer widens them to whole UTC days.
    const now = new Date();
    next.set("since", new Date(now.getFullYear(), 0, 1).toISOString());
    next.set(
      "until",
      first(params.until) ?? new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999).toISOString()
    );
    redirect(`/review?${next.toString()}`);
  }

  const reviewParams = {
    current_level: first(params.current) ?? rubric.defaults.current_level,
    target_level: first(params.target) ?? rubric.defaults.target_level,
    since: first(params.since)!,
    until: first(params.until) ?? new Date().toISOString(),
  };

  let review: ReviewResult;
  try {
    review = await scoreReview({ ...reviewParams, rubric, cacheOnly: true });
  } catch (err) {
    return (
      <PageShell title="Review">
        <p className="text-sm text-destructive">{err instanceof Error ? err.message : String(err)}</p>
      </PageShell>
    );
  }

  return (
    <PageShell title="Review" description="Captured evidence scored against your level rubric">
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Suspense>
            <LevelPickers
              levels={rubric.levels}
              current={review.current_level.id}
              target={review.target_level.id}
            />
          </Suspense>
          <ReviewActions params={reviewParams} unscored={review.summary.unscored} />
        </div>
        <Summary review={review} />
        <div className="flex flex-col gap-4">
          {review.criteria.map((c) => (
            <CriterionCard key={c.criterion_id} c={c} review={review} />
          ))}
        </div>
      </div>
    </PageShell>
  );
}
