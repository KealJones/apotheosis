import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { setupTestDb, teardownTestDb } from '../helpers/setup.js';
import { DAY_START_ISO } from '../fixtures/seed-test-db.js';

// Mock gh CLI
vi.mock('../../src/integrations/github.js', () => ({
  getPendingReviews: () => [
    { number: 2350, title: 'WID-4582: code connect unit test', url: 'https://github.com/acme/widgets/pull/2350', updatedAt: '2026-05-18T20:00:00Z' },
  ],
}));

import { getInbox } from '../../src/queries/getInbox.js';

const DAY_START = Math.floor(new Date(DAY_START_ISO).getTime() / 1000);

beforeAll(() => {
  const db = setupTestDb();
  // On top of the fixture's Morgan Lee DM (unanswered) and Sam Patel's @supportsquad post (not me):
  const insert = db.prepare(`
    INSERT INTO slack_messages (captured_at, channel, sender, text, date_bucket, time_label, permalink, dedupe_hash)
    VALUES (?, ?, ?, ?, 'Today', NULL, NULL, ?)
  `);
  // A channel @mention I answered afterwards.
  insert.run(DAY_START + 1000, 'frontend', 'Riley Chen (They/Them)', '@testuser can you look at the build?', 'inbox-1');
  insert.run(DAY_START + 1100, 'frontend', 'Test User', 'on it', 'inbox-2');
  // My own name in my own message, and a bot ping: neither is a mention.
  insert.run(DAY_START + 1200, 'frontend', 'Test User', 'Test User here, shipping now', 'inbox-3');
  insert.run(DAY_START + 1300, 'GitHub (DM)', 'GitHub', 'Review requested from @testuser', 'inbox-4');
  insert.run(DAY_START + 1310, 'GitHub (DM)', '(unknown)', 'github-advanced-security[bot] commented', 'inbox-5');
  insert.run(DAY_START + 1320, 'Activity', 'Slackbot mentioned you in #general', 'Reminder: @testuser', 'inbox-6');
});
afterAll(() => { teardownTestDb(); });

describe('get_inbox', () => {
  it('returns all three sections', () => {
    const data = getInbox({ mentions_since: DAY_START_ISO });
    expect(data).toHaveProperty('mentions');
    expect(data).toHaveProperty('pending_reviews');
    expect(data).toHaveProperty('open_commitments');
    expect(data).toHaveProperty('summary');
  });

  it('lists Slack DMs and @mentions from other people, unanswered first', () => {
    const data = getInbox({ mentions_since: DAY_START_ISO });
    expect(data.mentions.map((m) => [m.via, m.from, m.replied])).toEqual([
      ['dm', ['Morgan Lee'], false],
      ['mention', ['Riley Chen'], true],
    ]);
    expect(data.mentions[1].latest.text).toBe('@testuser can you look at the build?');
  });

  it('includes pending reviews from mocked gh', () => {
    const data = getInbox({ mentions_since: DAY_START_ISO });
    expect(data.pending_reviews.length).toBe(1);
    expect(data.pending_reviews[0].number).toBe(2350);
  });

  it('includes open follow-ups', () => {
    const data = getInbox({ mentions_since: DAY_START_ISO });
    expect(data.open_commitments.length).toBeGreaterThanOrEqual(1);
    expect(data.open_commitments[0]).toHaveProperty('source');
    expect(data.open_commitments[0]).toHaveProperty('detected_at');
  });

  it('summary has correct totals', () => {
    const data = getInbox({ mentions_since: DAY_START_ISO });
    expect(data.summary.total_mentions).toBeGreaterThanOrEqual(1);
    expect(data.summary.total_prs).toBe(1);
    expect(data.summary.total_commitments).toBeGreaterThanOrEqual(1);
  });

  it('response fits in LLM context (small size)', () => {
    const data = getInbox({ mentions_since: DAY_START_ISO });
    const size = JSON.stringify(data, null, 2).length;
    console.log(`get_inbox: ${size} chars`);
    // Should be well under 10K
    expect(size).toBeLessThan(10000);
  });
});
