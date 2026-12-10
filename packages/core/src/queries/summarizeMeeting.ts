import { getDb } from '../db.js';
import { modelUnavailableReason } from '../llm/generate.js';
import { runMeetingAssist, type MeetingAssistReport } from '../meetings/assist.js';
import type { MeetingSummaryReport } from '../meetings/summarize.js';

/** Meetings with a pass in flight in this process, so the poller and a manual run don't overlap. */
const running = new Set<number>();

export interface SummarizeMeetingArgs {
  meeting_id: number;
  /** Regenerate even if a cached summary already exists. Default false. */
  force?: boolean;
}

export type SummarizeMeetingResult =
  | { error: string }
  | {
      meeting_id: number;
      /** A MeetingAssistReport for summaries written since the assist pass; older rows lack its extra fields. */
      summary: MeetingSummaryReport & Partial<MeetingAssistReport>;
      model: string;
      generated_at: string;
      cached: boolean;
    };

interface MeetingCacheRow {
  summary: string | null;
  summary_model: string | null;
  summary_generated_at: number | null;
}

/**
 * Generate (or return a cached) structured summary for a meeting, via the configured
 * model (`model_provider`). Caches the result on the meetings row (summary,
 * summary_model, summary_generated_at, action_items) so repeat calls without
 * `force` don't re-run the LLM. Never caches a failure — if Ollama is
 * unreachable or the request fails, the meetings row is left untouched and a
 * clear error is returned instead.
 */
export async function summarizeMeeting(args: SummarizeMeetingArgs): Promise<SummarizeMeetingResult> {
  const db = getDb();

  const meetingRow = db
    .prepare('SELECT summary, summary_model, summary_generated_at FROM meetings WHERE id = ?')
    .get(args.meeting_id) as MeetingCacheRow | undefined;

  if (!meetingRow) {
    return { error: `Meeting ${args.meeting_id} not found.` };
  }

  if (!args.force && meetingRow.summary) {
    return {
      meeting_id: args.meeting_id,
      summary: JSON.parse(meetingRow.summary) as MeetingSummaryReport & Partial<MeetingAssistReport>,
      model: meetingRow.summary_model ?? '',
      generated_at:
        meetingRow.summary_generated_at != null
          ? new Date(meetingRow.summary_generated_at * 1000).toISOString()
          : '',
      cached: true,
    };
  }

  const unavailable = await modelUnavailableReason();
  if (unavailable) return { error: unavailable };

  if (running.has(args.meeting_id)) return { error: `Meeting ${args.meeting_id} is already being summarized.` };
  running.add(args.meeting_id);
  let summary: MeetingAssistReport;
  let model: string;
  try {
    ({ report: summary, model } = await runMeetingAssist(args.meeting_id));
  } catch (err) {
    return { error: `Summarization failed: ${err instanceof Error ? err.message : String(err)}` };
  } finally {
    running.delete(args.meeting_id);
  }

  const generatedAtUnix = Math.floor(Date.now() / 1000);

  db.prepare(
    'UPDATE meetings SET summary = ?, summary_model = ?, summary_generated_at = ?, action_items = ? WHERE id = ?'
  ).run(
    JSON.stringify(summary),
    model,
    generatedAtUnix,
    JSON.stringify(summary.action_items),
    args.meeting_id
  );

  return {
    meeting_id: args.meeting_id,
    summary,
    model,
    generated_at: new Date(generatedAtUnix * 1000).toISOString(),
    cached: false,
  };
}
