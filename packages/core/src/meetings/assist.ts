/**
 * The post-meeting pass: turns a finished meeting into a record the user can act on. What was
 * decided, what they promised (with due hints, so it lands on Today), what was asked of them,
 * verified links to the work discussed, and a few coaching notes.
 *
 * On `model_provider: "claude"` this is one Opus call with read-only lookups (Jira, Confluence,
 * GitHub, Drive, Apotheosis) to confirm links. On "local" it is the Ollama map-reduce summary
 * plus unverified regex links, and no coaching.
 */
import { getDb } from '../db.js';
import { parseJsonObject, runClaude } from '../claude/run.js';
import { modelProvider } from '../llm/generate.js';
import { listStandups } from '../queries/listStandups.js';
import { getTodoList } from '../queries/todoList.js';
import { readableSegments } from './captions.js';
import {
  groupIntoTurns,
  summarizeTranscript,
  type MeetingActionItem,
  type MeetingSummaryReport,
  type TranscriptSegment,
} from './summarize.js';
import { meetingWorkRefs, type MeetingWorkRefs } from './workRefs.js';

export interface AssistActionItem extends MeetingActionItem {
  /** In the words used: "today or tomorrow", "by Friday". */
  due_hint?: string;
  /** Who it is for, by name if said. */
  counterparty?: string;
  /** 0..1. ~0.9 for an explicit promise, under 0.4 for a hedge (lands in the maybe tray). */
  confidence: number;
  /** Short transcript quote the item rests on. */
  quote?: string;
}

export interface MeetingLink {
  kind: 'jira' | 'github' | 'doc' | 'other';
  /** Ticket key, owner/repo#N, or page title. */
  ref: string;
  title: string;
  url: string;
  /** Ticket or PR state when known ("In Progress", "open", "merged"). */
  status?: string;
  /** Why it matters to this meeting, one line. */
  why: string;
  /** Confirmed by a lookup, vs. only pattern-matched from screen or transcript text. */
  verified: boolean;
}

export interface CoachingMoment {
  quote: string;
  what_happened: string;
  better: string;
}

/** Superset of MeetingSummaryReport, stored in the same `meetings.summary` column. */
export interface MeetingAssistReport extends Omit<MeetingSummaryReport, 'action_items'> {
  action_items: AssistActionItem[];
  /** Requests made of the user that they did not clearly accept: need a reply or a decision. */
  asks_of_me: AssistActionItem[];
  links: MeetingLink[];
  coaching: CoachingMoment[];
}

export interface MeetingAssistResult {
  report: MeetingAssistReport;
  model: string;
}

interface MeetingRow {
  id: number;
  title: string | null;
  started_at: number;
  ended_at: number | null;
  participants: string | null;
}

const MAX_TRANSCRIPT_CHARS = 80_000;

function clock(ms: number): string {
  return `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;
}

/** Echo-free transcript as `[m:ss] ME|THEM: text` turns, trimmed from the front if huge. */
export function renderTranscript(segments: TranscriptSegment[]): string {
  const lines = groupIntoTurns(segments).map(
    (t) => `[${clock(t.started_ms)}] ${t.speaker || (t.channel === 'me' ? 'ME' : 'THEM')}: ${t.text}`
  );
  let text = lines.join('\n');
  if (text.length > MAX_TRANSCRIPT_CHARS) text = '[...start trimmed...]\n' + text.slice(-MAX_TRANSCRIPT_CHARS);
  return text;
}

function workload(): string {
  const todos = getTodoList({ limit: 15 }).todos.map(
    (t) => `- ${t.title}${t.due_hint ? ` (due ${t.due_hint})` : ''}${t.counterparty ? ` for ${t.counterparty}` : ''}, open ${t.age_days}d`
  );
  const standups = listStandups({ limit: 5 }).standups.map(
    (s) => `### ${s.date}\nYesterday: ${s.yesterday ?? ''}\nToday: ${s.today ?? ''}`
  );
  return `Open to-dos:\n${todos.join('\n') || '- none'}\n\nRecent standups:\n${standups.join('\n')}`;
}

function refsText(refs: MeetingWorkRefs): string {
  const all = [...refs.jira, ...refs.github, ...refs.docs];
  return all.length ? all.map((r) => `- ${r}`).join('\n') : '- none seen';
}

const SYSTEM = `You review a work meeting the user just had and turn it into a record they can act on.

You get the meeting title, the transcript (ME is the user, THEM is everyone else; speech-to-text is imperfect, so read for intent), work references pattern-matched from the transcript and from the user's screen during the call (unverified, may include noise), the user's open to-dos and recent standups (their current workload), and the meeting date.

Always use read-only lookups (Jira, Confluence, GitHub, Google Drive, Apotheosis) before answering: confirm the references that matter to what was discussed, and search Jira and Confluence for the main projects discussed by name only (an epic, a roadmap item, a migration). At most about 12 tool calls. links should cover every ticket, epic, PR, page or doc tied to an action item, a decision or a main topic, usually 3 to 10. Only include links you confirmed in a lookup result. For a Jira issue, use the browse URL of the site the lookup came from.

Rules:
- Ground everything in the transcript. Never invent names, numbers, dates, tickets or quotes.
- action_items: concrete next steps. owner "me" only for what the user said they would do. confidence about 0.9 for an explicit promise ("I'll have that today"), 0.3 for a hedge ("maybe I could look at it").
- asks_of_me: things someone asked the user to do or decide that the user did not clearly accept. confidence about 0.6.
- due_hint in the words used. counterparty is who it is for, by name when said.
- quote: the short transcript words an item rests on.
- coaching: 2 to 4 specific moments where the user could have communicated better, for example agreeing to a date their workload makes unrealistic, leaving scope vague, missing a clarifying question, or not asking for help. Say what happened and a concrete better move. One can be something that went well. Supportive and practical. No career or promotion agenda unless the meeting was about that.
- Never use em-dashes.

Reply with ONLY this JSON object, no prose, no code fence:
{"tldr": "2-3 sentences", "topics": ["..."], "decisions": ["..."],
 "action_items": [{"text": "...", "owner": "me|them|unknown", "due_hint": "...", "counterparty": "...", "confidence": 0.9, "quote": "..."}],
 "asks_of_me": [{"text": "...", "owner": "me", "counterparty": "...", "confidence": 0.6, "quote": "..."}],
 "open_questions": ["..."], "my_contributions": ["..."],
 "links": [{"kind": "jira|github|doc|other", "ref": "...", "title": "...", "url": "https://...", "status": "...", "why": "..."}],
 "coaching": [{"quote": "...", "what_happened": "...", "better": "..."}]}`;

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

function actionItems(v: unknown, defaultConfidence: number): AssistActionItem[] {
  if (!Array.isArray(v)) return [];
  return v
    .map(obj)
    .filter((it) => str(it.text))
    .map((it) => {
      const confidence = typeof it.confidence === 'number' ? Math.min(1, Math.max(0, it.confidence)) : defaultConfidence;
      return {
        text: str(it.text)!,
        owner: it.owner === 'me' || it.owner === 'them' ? it.owner : 'unknown',
        due_hint: str(it.due_hint),
        counterparty: str(it.counterparty),
        confidence,
        quote: str(it.quote),
      };
    });
}

const LINK_KINDS = new Set(['jira', 'github', 'doc', 'other']);

/** Validates the model's JSON into a report. Links without an http(s) URL are dropped. */
export function parseAssistReport(raw: Record<string, unknown>): MeetingAssistReport {
  return {
    tldr: str(raw.tldr) ?? '',
    topics: strings(raw.topics),
    decisions: strings(raw.decisions),
    action_items: actionItems(raw.action_items, 0.9),
    asks_of_me: actionItems(raw.asks_of_me, 0.6).map((a) => ({ ...a, owner: 'me' as const })),
    open_questions: strings(raw.open_questions),
    my_contributions: strings(raw.my_contributions),
    links: (Array.isArray(raw.links) ? raw.links : [])
      .map(obj)
      .filter((l) => /^https?:\/\//.test(String(l.url ?? '')))
      .map((l) => ({
        kind: (LINK_KINDS.has(String(l.kind)) ? l.kind : 'other') as MeetingLink['kind'],
        ref: str(l.ref) ?? String(l.url),
        title: str(l.title) ?? str(l.ref) ?? String(l.url),
        url: String(l.url),
        status: str(l.status),
        why: str(l.why) ?? '',
        verified: true,
      })),
    coaching: (Array.isArray(raw.coaching) ? raw.coaching : [])
      .map(obj)
      .filter((c) => str(c.what_happened) && str(c.better))
      .map((c) => ({ quote: str(c.quote) ?? '', what_happened: str(c.what_happened)!, better: str(c.better)! })),
  };
}

/** Regex refs as unverified links, for the local path (no lookups). */
function unverifiedLinks(refs: MeetingWorkRefs): MeetingLink[] {
  return [
    ...refs.jira.map((k) => ({ kind: 'jira' as const, ref: k, title: k, url: '', why: 'Seen during the meeting', verified: false })),
    ...refs.github.map((u) => ({ kind: 'github' as const, ref: u.replace(/^https?:\/\/github\.com\//, ''), title: u, url: u, why: 'Seen during the meeting', verified: false })),
    ...refs.docs.map((u) => ({ kind: 'doc' as const, ref: u, title: u, url: u, why: 'Seen during the meeting', verified: false })),
  ].filter((l) => l.url || l.kind === 'jira');
}

export function loadMeetingSegments(meetingId: number): TranscriptSegment[] {
  const rows = getDb()
    .prepare(
      'SELECT started_ms, ended_ms, channel, speaker, text, source FROM meeting_segments WHERE meeting_id = ? ORDER BY started_ms, id'
    )
    .all(meetingId) as unknown as (TranscriptSegment & { ended_ms: number; source: string })[];
  return readableSegments(rows);
}

/** Runs the pass on the configured provider. Does not persist; summarizeMeeting does. */
export async function runMeetingAssist(
  meetingId: number,
  opts: { onToolUse?: (name: string, input: unknown) => void } = {}
): Promise<MeetingAssistResult> {
  const meeting = getDb()
    .prepare('SELECT id, title, started_at, ended_at, participants FROM meetings WHERE id = ?')
    .get(meetingId) as MeetingRow | undefined;
  if (!meeting) throw new Error(`Meeting ${meetingId} not found.`);
  const segments = loadMeetingSegments(meetingId);
  if (segments.length === 0) throw new Error(`Meeting ${meetingId} has no transcript segments.`);
  const refs = meetingWorkRefs(meetingId);

  if (modelProvider() === 'local') {
    const summary = await summarizeTranscript(segments);
    return {
      model: 'local',
      report: {
        ...summary,
        action_items: summary.action_items.map((a) => ({ ...a, confidence: 0.9 })),
        asks_of_me: [],
        links: unverifiedLinks(refs),
        coaching: [],
      },
    };
  }

  const date = new Date(meeting.started_at * 1000).toLocaleString('en-US', {
    weekday: 'long', year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
  const prompt = [
    `<meeting>\nTitle: ${meeting.title ?? 'Untitled'}\nWhen: ${date}${meeting.participants ? `\nParticipants: ${meeting.participants}` : ''}\n</meeting>`,
    `<work_refs>\n${refsText(refs)}\n</work_refs>`,
    `<workload>\n${workload()}\n</workload>`,
    `<transcript>\n${renderTranscript(segments)}\n</transcript>`,
  ].join('\n\n');

  const text = await runClaude({ system: SYSTEM, prompt, model: 'opus', effort: 'medium', lookups: true, onToolUse: opts.onToolUse });
  const report = parseAssistReport(parseJsonObject(text));
  // The model sometimes skips its lookups. Unverified refs beat an empty panel.
  if (report.links.length === 0) report.links = unverifiedLinks(refs);
  return { model: 'claude-opus', report };
}
