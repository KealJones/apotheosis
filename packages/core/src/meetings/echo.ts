/**
 * Drops "me" segments that are really call audio leaking from the speakers into the mic.
 *
 * TS port of `EchoFilter.echoIds` in apps/capture/Sources/Capture/EchoFilter.swift, same
 * constants. The Swift copy is the authority: it deletes echo rows when a meeting ends. This
 * copy only filters reads of a meeting that is still live (or ended before the daemon ran the
 * filter), so the copilot and the post-meeting pass never see the duplicates. Change both
 * together.
 */

export interface EchoSegment {
  started_ms: number;
  ended_ms: number;
  channel: string;
  text: string;
}

const WINDOW_MS = 5000;
const MATCH_THRESHOLD = 0.5;
const WORD_SIMILARITY = 0.75;

function words(text: string): string[] {
  return text.toLowerCase().split(/[^\p{L}\p{N}']+/u).filter(Boolean);
}

/** 1 - Levenshtein distance / longer length. */
function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return 1 - prev[b.length] / Math.max(a.length, b.length);
}

function isEcho(me: EchoSegment, them: { seg: EchoSegment; words: string[] }[]): boolean {
  const mine = words(me.text);
  if (mine.length === 0) return true;
  const pool = new Set(
    them
      .filter((t) => t.seg.started_ms <= me.ended_ms + WINDOW_MS && t.seg.ended_ms >= me.started_ms - WINDOW_MS)
      .flatMap((t) => t.words)
  );
  if (pool.size === 0) return false;
  const poolList = [...pool];
  const matched = mine.filter(
    (w) => pool.has(w) || (w.length > 2 && poolList.some((p) => similarity(w, p) >= WORD_SIMILARITY))
  );
  return matched.length / mine.length >= MATCH_THRESHOLD;
}

/** The segments with echoed "me" lines removed, order kept. */
export function dropEcho<T extends EchoSegment>(segments: T[]): T[] {
  const them = segments.filter((s) => s.channel === 'them').map((seg) => ({ seg, words: words(seg.text) }));
  return segments.filter((s) => s.channel !== 'me' || !isEcho(s, them));
}
