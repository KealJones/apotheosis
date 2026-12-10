/**
 * Meet live captions as a transcript source. The apps/meet-captions extension reads the
 * captions Meet draws (speaker names, no echo, about a second behind speech) and posts them to
 * the MCP server, which calls `upsertCaptions`.
 */
import { getDb } from '../db.js';
import { dropEcho } from './echo.js';

export interface CaptionInput {
  /** The extension's stable id for one caption line; Meet rewrites lines as it refines them. */
  key: string;
  speaker: string;
  text: string;
  /** The Meet tab's URL, to make sure the caption belongs to the meeting being recorded. */
  url?: string;
  /** Epoch ms when the line first appeared. Defaults to now. */
  at?: number;
}

/** Meet labels the local user's own captions "You". */
const SELF = new Set(['you', 'you (presenting)']);

interface LiveMeet {
  id: number;
  started_at: number;
  external_id: string | null;
}

/**
 * Writes caption lines into the live Google Meet meeting. Returns the meeting id, or null when
 * no Meet meeting is recording (or the tab is a different call), in which case nothing is
 * written.
 */
export function upsertCaptions(items: CaptionInput[], now = Date.now()): { meeting_id: number | null; written: number } {
  const db = getDb();
  const meeting = db
    .prepare(
      `SELECT id, started_at, external_id FROM meetings
       WHERE ended_at IS NULL AND platform = 'google_meet' ORDER BY started_at DESC LIMIT 1`
    )
    .get() as LiveMeet | undefined;
  if (!meeting) return { meeting_id: null, written: 0 };
  const url = items.find((i) => i.url)?.url;
  if (url && meeting.external_id && !url.includes(meeting.external_id)) return { meeting_id: null, written: 0 };

  const upsert = db.prepare(
    `INSERT INTO meeting_segments (meeting_id, started_ms, ended_ms, channel, speaker, text, source, caption_key)
     VALUES (?, ?, ?, ?, ?, ?, 'captions', ?)
     ON CONFLICT(meeting_id, caption_key) WHERE caption_key IS NOT NULL
     DO UPDATE SET text = excluded.text, ended_ms = excluded.ended_ms
     WHERE text != excluded.text`
  );
  let written = 0;
  for (const item of items) {
    const text = item.text.trim();
    if (!item.key || !text) continue;
    const startedMs = Math.max(0, (item.at ?? now) - meeting.started_at * 1000);
    const endedMs = Math.max(startedMs, now - meeting.started_at * 1000);
    const speaker = item.speaker.trim().slice(0, 120) || 'Unknown';
    const channel = SELF.has(speaker.toLowerCase()) ? 'me' : 'them';
    written += Number(upsert.run(meeting.id, startedMs, endedMs, channel, speaker, text.slice(0, 4000), item.key.slice(0, 200)).changes);
  }
  return { meeting_id: meeting.id, written };
}

export interface SourcedSegment {
  started_ms: number;
  ended_ms: number;
  channel: string;
  text: string;
  source?: string | null;
}

/**
 * The transcript worth reading: caption rows when the meeting has any (real names, no echo),
 * otherwise speech-to-text with echo removed.
 */
export function readableSegments<T extends SourcedSegment>(segments: T[]): T[] {
  const captions = segments.filter((s) => s.source === 'captions');
  return captions.length > 0 ? captions : dropEcho(segments.filter((s) => s.source !== 'captions'));
}
