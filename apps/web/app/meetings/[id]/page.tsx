'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { ExternalLink, Loader2, RefreshCw, Trash2 } from 'lucide-react';
import type { AssistActionItem, MeetingAssistReport, MeetingLink, MeetingSummaryReport } from '@apotheosis/core';

import { Markdown } from '@/components/markdown';
import { PageShell } from '@/components/page-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  deleteMeetingAction,
  getMeetingAction,
  meetingCommitmentsAction,
  summarizeMeetingAction,
  type MeetingCommitment,
} from '../actions';

interface TranscriptLine {
  time: string;
  speaker: string;
  text: string;
}

interface Meeting {
  id: number;
  title: string | null;
  start: string;
  end: string | null;
  duration_seconds: number | null;
  platform: string | null;
  url: string | null;
  summary: string | null;
  summary_model: string | null;
  summary_generated_at: string | null;
  transcript_status: string;
  segment_count: number;
  has_summary: boolean;
  transcript?: TranscriptLine[];
}

/** Older summaries predate the assist pass and lack its extra fields. */
type Report = MeetingSummaryReport & Partial<MeetingAssistReport>;

function parseReport(raw: string | null): Report | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Report;
  } catch {
    return null;
  }
}

/** Same title the meeting detector writes, so a report item finds its to-do row. */
function commitmentTitle(text: string, ask: boolean): string {
  return `${ask ? 'Asked: ' : ''}${text.slice(0, 60)}${text.length > 60 ? '...' : ''}`;
}

function Section({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <Card className="gap-3 p-5">
      <h2 className="flex items-baseline gap-2 text-base font-semibold">
        {title}
        {count !== undefined && <span className="text-sm font-normal text-muted-foreground tabular-nums">{count}</span>}
      </h2>
      {children}
    </Card>
  );
}

function Bullets({ items }: { items: string[] }) {
  return (
    <ul className="list-disc space-y-1.5 pl-5 text-sm marker:text-muted-foreground">
      {items.map((item, i) => (
        <li key={i}>
          <Markdown text={item} className="inline [&>p]:inline" />
        </li>
      ))}
    </ul>
  );
}

function ItemRow({ item, todo }: { item: AssistActionItem; todo?: MeetingCommitment }) {
  const maybe = (item.confidence ?? 1) < 0.4;
  return (
    <li className="flex flex-col gap-1 border-b border-border/60 py-2.5 last:border-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{item.text}</span>
        {item.due_hint && <Badge variant="outline">{item.due_hint}</Badge>}
        {item.counterparty && <Badge variant="secondary">for {item.counterparty}</Badge>}
        {maybe && <Badge variant="outline">maybe</Badge>}
        {todo && (
          <Badge variant={todo.status === 'done' ? 'default' : 'outline'} className="capitalize">
            {todo.status === 'open' ? 'on Today' : todo.status}
          </Badge>
        )}
      </div>
      {item.quote && <p className="text-sm text-muted-foreground">&ldquo;{item.quote}&rdquo;</p>}
    </li>
  );
}

function LinkRow({ link }: { link: MeetingLink }) {
  const label = link.title && link.title !== link.ref ? `${link.ref} · ${link.title}` : link.ref;
  return (
    <li className="flex flex-col gap-0.5 border-b border-border/60 py-2.5 last:border-0">
      <div className="flex flex-wrap items-center gap-2">
        {link.url ? (
          <a
            href={link.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-sm font-medium underline decoration-border underline-offset-2 hover:decoration-foreground"
          >
            {label}
            <ExternalLink className="size-3.5 text-muted-foreground" />
          </a>
        ) : (
          <span className="text-sm font-medium">{label}</span>
        )}
        {link.status && <Badge variant="outline">{link.status}</Badge>}
        {!link.verified && <Badge variant="secondary">seen on screen</Badge>}
      </div>
      {link.why && <p className="text-sm text-muted-foreground">{link.why}</p>}
    </li>
  );
}

function fetchMeeting(id: number) {
  return Promise.all([getMeetingAction(id), meetingCommitmentsAction(id)]);
}

export default function MeetingDetailPage() {
  const params = useParams();
  const router = useRouter();
  const meetingId = parseInt(params.id as string);

  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [todos, setTodos] = useState<MeetingCommitment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [summarizing, setSummarizing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [transcriptSearch, setTranscriptSearch] = useState('');

  const apply = ([result, commitments]: Awaited<ReturnType<typeof fetchMeeting>>) => {
    if (result.success && result.data) setMeeting(result.data as Meeting);
    else setError(result.error || 'Failed to load meeting');
    setTodos(commitments);
  };

  useEffect(() => {
    let cancelled = false;
    fetchMeeting(meetingId)
      .then((data) => !cancelled && apply(data))
      .catch((err) => !cancelled && setError(err instanceof Error ? err.message : 'Unknown error'))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [meetingId]);

  const load = async () => apply(await fetchMeeting(meetingId));

  const handleSummarize = async (force: boolean) => {
    setSummarizing(true);
    setError('');
    try {
      const result = await summarizeMeetingAction(meetingId, force);
      if (result.success) await load();
      else setError(result.error || 'Failed to summarize meeting');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setSummarizing(false);
    }
  };

  const handleDelete = async () => {
    if (!confirm('Delete this meeting, its transcript and its audio?')) return;
    setDeleting(true);
    const result = await deleteMeetingAction(meetingId);
    if (result.success) router.push('/meetings');
    else {
      setError(result.error || 'Failed to delete meeting');
      setDeleting(false);
    }
  };

  if (loading || !meeting) {
    return (
      <PageShell title="Meeting" dateRange={false}>
        {loading ? (
          <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label="Loading" />
        ) : (
          <p className="text-sm text-destructive">{error || 'Meeting not found'}</p>
        )}
      </PageShell>
    );
  }

  const report = parseReport(meeting.summary);
  const byTitle = new Map(todos.map((t) => [t.title, t]));
  const mine = (report?.action_items ?? []).filter((a) => a.owner === 'me') as AssistActionItem[];
  const theirs = (report?.action_items ?? []).filter((a) => a.owner !== 'me') as AssistActionItem[];
  const asks = report?.asks_of_me ?? [];
  const start = new Date(meeting.start);
  const q = transcriptSearch.toLowerCase();
  const transcript = (meeting.transcript ?? []).filter(
    (line) => !q || line.text.toLowerCase().includes(q) || line.speaker.toLowerCase().includes(q)
  );

  return (
    <PageShell
      title={meeting.title || 'Untitled meeting'}
      description={`${start.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} · ${start.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}${meeting.duration_seconds ? ` · ${Math.round(meeting.duration_seconds / 60)} min` : ''}`}
      dateRange={false}
      actions={
        <>
          <Button size="sm" variant="outline" onClick={() => handleSummarize(meeting.has_summary)} disabled={summarizing}>
            {summarizing ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
            {summarizing ? 'Working...' : meeting.has_summary ? 'Regenerate' : 'Summarize'}
          </Button>
          <Button size="sm" variant="ghost" onClick={handleDelete} disabled={deleting} aria-label="Delete meeting">
            <Trash2 className="size-4" />
          </Button>
        </>
      }
    >
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <div className="flex min-w-0 flex-col gap-6">
          {error && <p className="text-sm text-destructive">{error}</p>}

          {!report ? (
            <Card className="gap-2 p-5">
              <p className="text-sm text-muted-foreground">
                {summarizing
                  ? 'Reading the transcript and looking up the work discussed. This takes a minute or two.'
                  : 'No summary yet. Meetings are summarized automatically a minute after they end.'}
              </p>
            </Card>
          ) : (
            <>
              <Section title="Summary">
                <Markdown text={report.tldr} className="text-[0.95rem]" />
                {report.decisions.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <h3 className="text-sm font-medium text-muted-foreground">Decisions</h3>
                    <Bullets items={report.decisions} />
                  </div>
                )}
              </Section>

              {(mine.length > 0 || asks.length > 0) && (
                <Section title="You committed to" count={mine.length + asks.length}>
                  <ul>
                    {mine.map((item, i) => (
                      <ItemRow key={`m${i}`} item={item} todo={byTitle.get(commitmentTitle(item.text, false))} />
                    ))}
                    {asks.map((item, i) => (
                      <ItemRow
                        key={`a${i}`}
                        item={{ ...item, text: `Asked of you: ${item.text}` }}
                        todo={byTitle.get(commitmentTitle(item.text, true))}
                      />
                    ))}
                  </ul>
                </Section>
              )}

              {theirs.length > 0 && (
                <Section title="Others will do" count={theirs.length}>
                  <ul>
                    {theirs.map((item, i) => (
                      <ItemRow key={i} item={item} />
                    ))}
                  </ul>
                </Section>
              )}

              {report.coaching && report.coaching.length > 0 && (
                <Section title="How it went">
                  <ul className="flex flex-col gap-4">
                    {report.coaching.map((c, i) => (
                      <li key={i} className="flex flex-col gap-1.5">
                        {c.quote && <p className="border-l-2 border-border pl-3 text-sm text-muted-foreground">&ldquo;{c.quote}&rdquo;</p>}
                        <Markdown text={c.what_happened} />
                        <Markdown text={`**Try:** ${c.better}`} />
                      </li>
                    ))}
                  </ul>
                </Section>
              )}

              {report.open_questions.length > 0 && (
                <Section title="Open questions" count={report.open_questions.length}>
                  <Bullets items={report.open_questions} />
                </Section>
              )}
            </>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          {report?.links && report.links.length > 0 && (
            <Section title="Related work" count={report.links.length}>
              <ul>
                {report.links.map((link, i) => (
                  <LinkRow key={i} link={link} />
                ))}
              </ul>
            </Section>
          )}

          {report && report.topics.length > 0 && (
            <Section title="Topics">
              <Bullets items={report.topics} />
            </Section>
          )}

          {meeting.segment_count > 0 && (
            <Section title="Transcript" count={meeting.segment_count}>
              <Input
                placeholder="Search transcript..."
                value={transcriptSearch}
                onChange={(e) => setTranscriptSearch(e.target.value)}
              />
              <div className="flex max-h-[32rem] flex-col gap-2.5 overflow-y-auto pr-1">
                {transcript.length > 0 ? (
                  transcript.map((line, i) => (
                    <p key={i} className="text-sm leading-relaxed">
                      <span className="mr-2 font-mono text-xs text-muted-foreground tabular-nums">{line.time}</span>
                      <span className={line.speaker === 'me' ? 'font-medium text-primary' : 'font-medium text-muted-foreground'}>
                        {line.speaker === 'me' ? 'You' : line.speaker === 'them' ? 'Them' : line.speaker}
                      </span>{' '}
                      {line.text}
                    </p>
                  ))
                ) : (
                  <p className="text-sm text-muted-foreground">No matching lines.</p>
                )}
              </div>
            </Section>
          )}

          {meeting.summary_generated_at && (
            <p className="text-xs text-muted-foreground">
              Summarized {new Date(meeting.summary_generated_at).toLocaleString()} with {meeting.summary_model}
              {meeting.url && (
                <>
                  {' · '}
                  <a href={meeting.url} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                    meeting link
                  </a>
                </>
              )}
            </p>
          )}
        </div>
      </div>
    </PageShell>
  );
}
