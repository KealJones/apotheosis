import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { getDb, _resetDb } from '../../src/db.js';
import { readableSegments, upsertCaptions } from '../../src/meetings/captions.js';

let dataDir: string;
let original: string | undefined;

beforeEach(() => {
  original = process.env.DATA_DIR;
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apotheosis-captions-'));
  process.env.DATA_DIR = dataDir;
  _resetDb();
});

afterEach(() => {
  _resetDb();
  if (original === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = original;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

function liveMeet(startedAt: number, code = 'abc-defg-hij'): number {
  return Number(
    getDb()
      .prepare(`INSERT INTO meetings (started_at, platform, external_id, transcript_status) VALUES (?, 'google_meet', ?, 'recording')`)
      .run(startedAt, code).lastInsertRowid
  );
}

const rows = (id: number) =>
  getDb().prepare('SELECT channel, speaker, text, source, started_ms FROM meeting_segments WHERE meeting_id = ? ORDER BY id').all(id);

describe('upsertCaptions', () => {
  it('writes into the live Meet meeting and refines a line in place', () => {
    const id = liveMeet(1000);
    const now = 1_060_000; // 60s into the meeting
    upsertCaptions([{ key: 'b1:0', speaker: 'Pat Example', text: 'Can you size it', at: now - 2000 }], now);
    upsertCaptions([{ key: 'b1:0', speaker: 'Pat Example', text: 'Can you size it by Friday?' }], now + 1000);
    upsertCaptions([{ key: 'b2:0', speaker: 'You', text: 'Yes, I will.' }], now + 3000);
    expect(rows(id)).toEqual([
      { channel: 'them', speaker: 'Pat Example', text: 'Can you size it by Friday?', source: 'captions', started_ms: 58_000 },
      { channel: 'me', speaker: 'You', text: 'Yes, I will.', source: 'captions', started_ms: 63_000 },
    ]);
  });

  it('writes nothing without a live Meet meeting, or for a different call', () => {
    expect(upsertCaptions([{ key: 'k', speaker: 'Pat', text: 'hi' }])).toEqual({ meeting_id: null, written: 0 });
    const id = liveMeet(1000);
    const res = upsertCaptions([{ key: 'k', speaker: 'Pat', text: 'hi', url: 'https://meet.google.com/zzz-zzzz-zzz' }]);
    expect(res.written).toBe(0);
    expect(rows(id)).toHaveLength(0);
  });
});

describe('readableSegments', () => {
  const seg = (channel: string, text: string, source: string, started_ms = 0) => ({ channel, text, source, started_ms, ended_ms: started_ms + 2000 });

  it('prefers captions when the meeting has any', () => {
    const out = readableSegments([seg('them', 'asr line', 'asr'), seg('them', 'caption line', 'captions')]);
    expect(out.map((s) => s.text)).toEqual(['caption line']);
  });

  it('falls back to speech-to-text without echo', () => {
    const out = readableSegments([seg('them', 'ship it on friday', 'asr'), seg('me', 'ship it on friday', 'asr', 300)]);
    expect(out.map((s) => s.channel)).toEqual(['them']);
  });
});
