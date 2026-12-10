/**
 * Work references (tickets, PRs, docs) that came up in a meeting: said out loud in the
 * transcript, or visible on screen while it ran (window titles, URLs, OCR of shared screens).
 * Regex only, so these are unverified; the post-meeting pass and the copilot's links panel
 * hand them to Claude to confirm and title.
 */
import { getDb } from '../db.js';

export interface MeetingWorkRefs {
  /** Ticket keys, e.g. ABC-123. */
  jira: string[];
  /** GitHub PR and issue URLs. */
  github: string[];
  /** Confluence pages, Google Docs/Sheets/Slides. */
  docs: string[];
}

/** Tight on purpose: OCR is full of "UTF-8"-like noise. Same rule as triageSamples' OCR match. */
const TICKET = /\b[A-Z][A-Z0-9]{1,9}-\d{1,6}\b/g;
const TICKET_DENYLIST = new Set(['UTF', 'ISO', 'UTC', 'SHA', 'RFC', 'AES', 'RGB', 'HSL', 'CSS', 'SQL', 'XML', 'HTML', 'HTTP', 'HTTPS', 'DNS', 'API', 'SDK', 'URL', 'URI', 'PNG', 'JPG', 'GIF', 'SVG', 'PDF', 'CSV', 'JSON', 'YAML', 'TOML', 'COVID', 'MP3', 'MP4', 'H264', 'ES2020', 'GPT', 'CVE']);
const GITHUB = /https?:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:pull|issues)\/\d+/g;
const DOC = /https?:\/\/(?:[\w-]+\.atlassian\.net\/wiki\/[^\s"'<>)]+|[\w.-]+\/(?:wiki\/)?(?:spaces\/[\w~-]+\/pages|display)\/[^\s"'<>)]+|docs\.google\.com\/(?:document|spreadsheets|presentation)\/d\/[\w-]+)/g;

/** Pure extraction over arbitrary text, deduped in first-seen order. */
export function extractWorkRefs(texts: string[]): MeetingWorkRefs {
  const jira = new Set<string>();
  const github = new Set<string>();
  const docs = new Set<string>();
  for (const text of texts) {
    if (!text) continue;
    for (const [key] of text.matchAll(TICKET)) {
      const prefix = key.slice(0, key.lastIndexOf('-'));
      if (!TICKET_DENYLIST.has(prefix) && !/^\d+$/.test(prefix)) jira.add(key);
    }
    for (const [url] of text.matchAll(GITHUB)) github.add(url);
    for (const [url] of text.matchAll(DOC)) docs.add(url.replace(/[.,;:]+$/, ''));
  }
  return { jira: [...jira], github: [...github], docs: [...docs] };
}

interface MeetingWindow {
  started_at: number;
  ended_at: number | null;
}

/**
 * Refs from a meeting's transcript plus the screen samples taken while it ran. Spoken ticket
 * keys rarely survive speech-to-text, so the screen is the main source in practice.
 */
export function meetingWorkRefs(meetingId: number): MeetingWorkRefs {
  const db = getDb();
  const meeting = db.prepare('SELECT started_at, ended_at FROM meetings WHERE id = ?').get(meetingId) as
    | MeetingWindow
    | undefined;
  if (!meeting) return { jira: [], github: [], docs: [] };
  const transcript = db
    .prepare('SELECT text FROM meeting_segments WHERE meeting_id = ? ORDER BY started_ms')
    .all(meetingId) as { text: string }[];
  const samples = db
    .prepare(
      `SELECT window_title, url, ocr_text, visible_text FROM samples
       WHERE taken_at BETWEEN ? AND ? ORDER BY taken_at`
    )
    .all(meeting.started_at, meeting.ended_at ?? Math.floor(Date.now() / 1000)) as {
    window_title: string | null;
    url: string | null;
    ocr_text: string | null;
    visible_text: string | null;
  }[];
  return extractWorkRefs([
    ...transcript.map((t) => t.text),
    ...samples.flatMap((s) => [s.window_title ?? '', s.url ?? '', s.ocr_text ?? '', s.visible_text ?? '']),
  ]);
}
