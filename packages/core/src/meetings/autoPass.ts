/**
 * Runs the post-meeting pass on its own, so a meeting's summary, commitments and links show
 * up on Today whether or not the dashboard was open. The always-on MCP server calls
 * `summarizeEndedMeetings` once a minute.
 */
import { detectors, runDetectors } from '../commitments/index.js';
import { getDb } from '../db.js';
import { localModelBlockedReason } from '../llm/localGuard.js';
import { modelProvider } from '../llm/generate.js';
import { summarizeMeeting } from '../queries/summarizeMeeting.js';

/** Shorter calls are mostly mis-detections and test joins: nothing worth a model call. */
const MIN_SEGMENTS = 20;
/** Don't backfill old history the first time this runs. */
const MAX_AGE_SECONDS = 2 * 86_400;

/** One try per meeting per process: a failure is logged, not retried every minute. */
const attempted = new Set<number>();
let busy = false;

export interface AutoPassResult {
  meeting_id: number;
  ok: boolean;
  error?: string;
}

/** Ids of ended, fully transcribed meetings that have no summary yet. */
export function meetingsAwaitingSummary(now = Math.floor(Date.now() / 1000)): number[] {
  const rows = getDb()
    .prepare(
      `SELECT m.id FROM meetings m
       WHERE m.ended_at IS NOT NULL AND m.ended_at >= ? AND m.summary IS NULL
         AND m.transcript_status = 'done'
         AND (SELECT COUNT(*) FROM meeting_segments s WHERE s.meeting_id = m.id) >= ?
       ORDER BY m.ended_at`
    )
    .all(now - MAX_AGE_SECONDS, MIN_SEGMENTS) as { id: number }[];
  return rows.map((r) => r.id);
}

/** Summarizes each waiting meeting in turn, then refreshes meeting commitments. */
export async function summarizeEndedMeetings(log: (line: string) => void = () => {}): Promise<AutoPassResult[]> {
  if (busy) return [];
  const pending = meetingsAwaitingSummary().filter((id) => !attempted.has(id));
  if (pending.length === 0) return [];
  if (modelProvider() === 'local') {
    const blocked = localModelBlockedReason();
    if (blocked) {
      log(`post-meeting pass waiting (${blocked})`);
      return [];
    }
  }

  busy = true;
  const results: AutoPassResult[] = [];
  try {
    for (const id of pending) {
      attempted.add(id);
      log(`post-meeting pass: meeting ${id}`);
      const res = await summarizeMeeting({ meeting_id: id });
      const error = 'error' in res ? res.error : undefined;
      if (error) log(`post-meeting pass failed for meeting ${id}: ${error}`);
      results.push({ meeting_id: id, ok: !error, error });
    }
    if (results.some((r) => r.ok)) {
      await runDetectors({ detectors: detectors.filter((d) => d.id === 'meeting') });
    }
  } finally {
    busy = false;
  }
  return results;
}
