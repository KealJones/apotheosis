import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach, vi } from 'vitest';
import { execSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { DatabaseSync } from 'node:sqlite';
import { setupTestDb, teardownTestDb } from '../helpers/setup.js';
import { ensureReviewScoreCache } from '../../src/db.js';
import {
  checkWriting,
  collectEvidence,
  expectationStatements,
  getEvidenceItem,
  getLevel,
  loadRubric,
  renderPacketMarkdown,
  scoreReview,
  type Rubric,
} from '../../src/review/index.js';
import type { MergedPr } from '../../src/integrations/github.js';
import type { OllamaChatMessage } from '../../src/llm/ollama.js';

// Never shell out to the real gh: merged PRs come from these.
const gh = vi.hoisted(() => ({ getMergedPrs: vi.fn(), getMergedPr: vi.fn() }));
vi.mock('../../src/integrations/github.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/integrations/github.js')>()),
  getMergedPrs: gh.getMergedPrs,
  getMergedPr: gh.getMergedPr,
}));

// The committed example rubric, never the user's own config in the data dir.
const REPO_CONFIG = path.resolve(__dirname, '../../../../config');
// A year the shared fixture has no rows in, so every review row here is ours.
const RANGE = { since: '2024-01-01T00:00:00Z', until: '2024-12-31T23:59:59Z' };
const at = (iso: string) => Math.floor(new Date(iso).getTime() / 1000);

let db: DatabaseSync;
let rubric: Rubric;
let aiLogDir: string;

beforeAll(() => {
  db = setupTestDb();
  ensureReviewScoreCache(db);
  rubric = loadRubric(REPO_CONFIG);
  aiLogDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apotheosis-ailog-'));
  process.env.APOTHEOSIS_AI_USAGE_LOG_DIR = aiLogDir;
});
afterAll(() => {
  teardownTestDb();
  fs.rmSync(aiLogDir, { recursive: true, force: true });
  delete process.env.APOTHEOSIS_AI_USAGE_LOG_DIR;
});
beforeEach(() => {
  gh.getMergedPrs.mockReset().mockReturnValue([]);
  gh.getMergedPr.mockReset().mockReturnValue(null);
});
afterEach(() => {
  vi.unstubAllGlobals();
  db.exec('DELETE FROM review_score_cache');
});

function pr(fields: Partial<MergedPr> & Pick<MergedPr, 'nwo' | 'number'>): MergedPr {
  return {
    title: `Change ${fields.number}`,
    url: `https://github.com/${fields.nwo}/pull/${fields.number}`,
    mergedAt: '2024-03-04T10:00:00Z',
    body: '',
    ...fields,
  };
}

function insertProject(slug: string, name: string, createdIso: string): number {
  return Number(
    db.prepare('INSERT INTO projects (slug, name, description, status, created_at) VALUES (?, ?, NULL, ?, ?)')
      .run(slug, name, 'active', new Date(createdIso).getTime()).lastInsertRowid
  );
}

function insertSample(iso: string, fields: { window_title?: string; url?: string; document_path?: string }): number {
  return Number(
    db.prepare('INSERT INTO samples (taken_at, window_title, url, document_path, screenshot_path) VALUES (?, ?, ?, ?, ?)')
      .run(at(iso), fields.window_title ?? null, fields.url ?? null, fields.document_path ?? null, 'none.png').lastInsertRowid
  );
}

/** The example rubric with one criterion's P4 bar replaced. */
function withTarget(id: string, text: string): Rubric {
  return {
    ...rubric,
    criteria: rubric.criteria.map((c) => (c.id === id ? { ...c, expectations: { ...c.expectations, p4: text } } : c)),
  };
}

const gapVerdict = JSON.stringify({ status: 'gap', cited_refs: [], rationale: 'Nothing at the bar.', missing: 'More.' });

function insertStandup(date: string, yesterday: string): number {
  return Number(
    db.prepare('INSERT INTO standups (date, yesterday, today, blockers, generated_at) VALUES (?, ?, NULL, NULL, ?)')
      .run(date, yesterday, at(date)).lastInsertRowid
  );
}

/** Pulls every `[ref]` the scorer showed the model out of the user message. */
function shownRefs(messages: OllamaChatMessage[]): string[] {
  return [...messages[1].content.matchAll(/^\[([^\]]+)\]/gm)].map((m) => m[1]);
}

function criterionOf(messages: OllamaChatMessage[]): string {
  return messages[1].content.match(/^Criterion: ([^\n(]+)/)![1].trim();
}

// ── rubric ────────────────────────────────────────────────────────────────────

describe('loadRubric', () => {
  function tempConfig(mutateLadder: (s: string) => string, mutatePacket: (s: string) => string = (s) => s): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apotheosis-rubric-'));
    for (const f of ['promo-packet.yaml', 'leveling-example.yaml']) {
      const raw = fs.readFileSync(path.join(REPO_CONFIG, f), 'utf8');
      fs.writeFileSync(path.join(dir, f), f.startsWith('promo') ? mutatePacket(raw) : mutateLadder(raw));
    }
    return dir;
  }

  it('loads the example config, resolving ladder_ref', () => {
    expect(rubric.levels.map((l) => l.id)).toEqual(['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7']);
    expect(rubric.criteria).toHaveLength(7);
    expect(rubric.defaults).toEqual({ current_level: 'p3', target_level: 'p4' });
    // Legitimately empty cells survive as null.
    expect(rubric.criteria.find((c) => c.id === 'software_design')!.expectations.p1).toBeNull();
  });

  it('throws on an evidence source the evidence layer does not produce', () => {
    const dir = tempConfig((s) => s.replace('evidence_sources: [projects, standups]', 'evidence_sources: [projects, jira_tickets]'));
    expect(() => loadRubric(dir)).toThrow(/"jira_tickets", which the evidence layer does not produce/);
  });

  it('throws on an unknown default level', () => {
    const dir = tempConfig((s) => s, (s) => s.replace('target_level: p4', 'target_level: p9'));
    expect(() => loadRubric(dir)).toThrow(/defaults.target_level is "p9"/);
  });

  it('throws when a criterion is missing a level', () => {
    const dir = tempConfig((s) => s.replace(/      p1: \|-\n        I ship well-scoped tasks with guidance from teammates\n/, ''));
    expect(() => loadRubric(dir)).toThrow(/"role_focus" is missing level "p1"/);
  });

  it('getLevel throws on an unknown level instead of defaulting', async () => {
    expect(() => getLevel(rubric, 'p10')).toThrow(/Unknown level "p10"/);
    await expect(scoreReview({ rubric, target_level: 'staff', ...RANGE })).rejects.toThrow(/Unknown level "staff"/);
  });
});

// ── writing rules ─────────────────────────────────────────────────────────────

describe('checkWriting', () => {
  it('flags every banned intensifier, case-insensitively, on word boundaries', () => {
    const v = checkWriting('This Significantly cut build time and was very well received. Everybody agreed.', rubric.writing_rules);
    expect(v.filter((x) => x.rule_id === 'banned_intensifiers').map((x) => x.match)).toEqual(['Significantly', 'very']);
  });

  it('flags bare output counts under outcome_not_output', () => {
    const v = checkWriting('Merged 14 PRs and closed 30 tickets.', rubric.writing_rules);
    expect(v.filter((x) => x.rule_id === 'outcome_not_output').map((x) => x.match)).toEqual(['14 PRs', '30 tickets']);
  });

  it('passes clean, quantified prose', () => {
    expect(checkWriting('Cut CI time from 22 to 9 minutes for 6 teams.', rubric.writing_rules)).toEqual([]);
  });
});

// ── evidence + scoring ────────────────────────────────────────────────────────

describe('scoreReview integrity', () => {
  it('scores every applicable criterion as a rule-decided gap when there is no evidence, without calling the model', async () => {
    const chatFn = vi.fn();
    const r = await scoreReview({ rubric, ...RANGE, chatFn });
    expect(chatFn).not.toHaveBeenCalled();
    for (const c of r.criteria) {
      expect(c.status).toBe('gap');
      expect(c.decided_by).toBe('rule');
      expect(c.cited).toEqual([]);
    }
    expect(r.criteria.find((c) => c.criterion_id === 'required_experience')!.manual_input_required).toBe(true);
    expect(r.summary.coverage).toBe(0);
  });

  it('flip test: a met criterion drops as its cited rows are deleted', async () => {
    const leadA = insertStandup('2024-02-05', 'Led the cross-team migration to the new build system for 4 teams.');
    const leadB = insertStandup('2024-06-10', 'Led the cross-team rollout of the release checklist for 3 teams.');
    const otherId = insertStandup('2024-03-05', 'Fixed a typo in the README.');

    // A model that calls role_focus "met" on any leadership standup it sees, and cites all of them.
    const chatFn = vi.fn(async (messages: OllamaChatMessage[]) => {
      const leads = shownRefs(messages).filter((r) => r === `standups:${leadA}` || r === `standups:${leadB}`);
      if (criterionOf(messages) === 'Role Focus' && leads.length) {
        return JSON.stringify({ status: 'met', cited_refs: leads, rationale: 'Led cross-team rollouts.', missing: '' });
      }
      return JSON.stringify({ status: 'gap', cited_refs: [], rationale: 'Nothing at the bar.', missing: 'More.' });
    });
    const role = async () => (await scoreReview({ rubric, ...RANGE, chatFn })).criteria.find((c) => c.criterion_id === 'role_focus')!;

    const before = await role();
    expect(before.status).toBe('met');
    expect(before.cited.map((i) => i.ref).sort()).toEqual([`standups:${leadA}`, `standups:${leadB}`].sort());
    // Each citation resolves to the real row.
    for (const i of before.cited) expect(getEvidenceItem(i.ref)!.text).toMatch(/^Done: Led the cross-team/);

    // Delete one cited row: the remaining citation no longer shows sustained behavior.
    db.prepare('DELETE FROM standups WHERE id = ?').run(leadB);
    expect(getEvidenceItem(`standups:${leadB}`)).toBeNull();
    const mid = await role();
    expect(mid.cached).toBe(false); // evidence fingerprint changed, so the cached "met" was not reused
    expect(mid.status).toBe('partial');
    expect(mid.rationale).toMatch(/^Held at partial/);

    // Delete the other: nothing left to cite.
    db.prepare('DELETE FROM standups WHERE id = ?').run(leadA);
    const after = await role();
    expect(after.status).toBe('gap');
    expect(after.cited).toEqual([]);

    db.prepare('DELETE FROM standups WHERE id = ?').run(otherId);
  });

  it('holds a met at partial when citations do not span the sustained-behavior window', async () => {
    const a = insertStandup('2024-02-01', 'Led the incident review.');
    const b = insertStandup('2024-02-20', 'Led the follow-up.');
    const r = await scoreReview({
      rubric,
      ...RANGE,
      chatFn: async (m) => JSON.stringify({ status: 'met', cited_refs: shownRefs(m), rationale: 'Led reviews.', missing: '' }),
    });
    const c = r.criteria.find((x) => x.criterion_id === 'role_focus')!;
    expect(rubric.sustained_behavior_months).toBe(3);
    expect(c.status).toBe('partial');
    expect(c.rationale).toMatch(/spans 19 days/);
    db.prepare('DELETE FROM standups WHERE id IN (?, ?)').run(a, b);
  });

  it('matches refs echoed with header text or run together, but never a near-miss id', async () => {
    const id1 = insertStandup('2024-04-15', 'Wrote the design doc for the queue.');
    const id2 = insertStandup('2024-04-16', 'Reviewed the queue design with the platform team.');
    const r = await scoreReview({
      rubric,
      ...RANGE,
      chatFn: async () =>
        JSON.stringify({
          status: 'partial',
          cited_refs: [
            `[standups:${id1}] 2024-04-15 Standup 2024-04-15`,
            `standups:${id2}][standups:${id2}0`,
            'unrelated prose with no ref',
          ],
          rationale: 'Some.',
          missing: ['a', 'b'],
        }),
    });
    const c = r.criteria.find((x) => x.criterion_id === 'role_focus')!;
    expect(c.status).toBe('partial');
    expect(c.cited.map((i) => i.ref).sort()).toEqual([`standups:${id1}`, `standups:${id2}`].sort());
    expect(c.rejected_citations).toEqual([`standups:${id2}0`, 'unrelated prose with no ref']);
    expect(c.missing).toBe('a; b');
    db.prepare('DELETE FROM standups WHERE id IN (?, ?)').run(id1, id2);
  });

  it('drops fabricated citations and downgrades an uncited met to gap', async () => {
    const id = insertStandup('2024-04-01', 'Paired with a new hire on the release checklist.');
    const chatFn = vi.fn(async () =>
      JSON.stringify({ status: 'met', cited_refs: ['standups:987654', 'slack_signals:1'], rationale: 'Clearly met.', missing: '' })
    );
    const r = await scoreReview({ rubric, ...RANGE, chatFn });
    const c = r.criteria.find((x) => x.criterion_id === 'role_focus')!;
    expect(c.status).toBe('gap');
    expect(c.cited).toEqual([]);
    expect(c.rejected_citations).toEqual(['standups:987654', 'slack_signals:1']);
    expect(c.rationale).toMatch(/^Downgraded from "met" to "gap"/);
    db.prepare('DELETE FROM standups WHERE id = ?').run(id);
  });

  it('caches by evidence fingerprint: reuses on no change, rescores when evidence is added', async () => {
    const id = insertStandup('2024-05-01', 'Wrote the on-call runbook.');
    const chatFn = vi.fn(async (messages: OllamaChatMessage[]) =>
      JSON.stringify({ status: 'partial', cited_refs: shownRefs(messages).slice(0, 1), rationale: 'Some.', missing: 'More.' })
    );
    await scoreReview({ rubric, ...RANGE, chatFn });
    const firstCalls = chatFn.mock.calls.length;
    expect(firstCalls).toBeGreaterThan(0);

    const again = await scoreReview({ rubric, ...RANGE, chatFn });
    expect(chatFn.mock.calls.length).toBe(firstCalls);
    expect(again.criteria.find((c) => c.criterion_id === 'role_focus')!.cached).toBe(true);

    // Same days, different clock time: ranges are whole UTC days, so still a cache hit.
    await scoreReview({ rubric, since: '2024-01-01T15:00:00Z', until: '2024-12-31T08:00:00Z', chatFn });
    expect(chatFn.mock.calls.length).toBe(firstCalls);

    const id2 = insertStandup('2024-05-02', 'Ran the incident review.');
    await scoreReview({ rubric, ...RANGE, chatFn });
    expect(chatFn.mock.calls.length).toBeGreaterThan(firstCalls);

    // A different target level is a different cache entry.
    const callsBefore = chatFn.mock.calls.length;
    await scoreReview({ rubric, ...RANGE, chatFn, target_level: 'p5' });
    expect(chatFn.mock.calls.length).toBeGreaterThan(callsBefore);

    db.prepare('DELETE FROM standups WHERE id IN (?, ?)').run(id, id2);
  });

  it('never guesses when Ollama is unreachable: criteria with evidence are unscored', async () => {
    const id = insertStandup('2024-06-01', 'Shipped the thing.');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));
    const r = await scoreReview({ rubric, ...RANGE });
    expect(r.llm_error).toMatch(/Ollama is not reachable/);
    const c = r.criteria.find((x) => x.criterion_id === 'role_focus')!;
    expect(c.status).toBe('unscored');
    expect(c.cited).toEqual([]);
    expect(r.summary.complete).toBe(false);
    db.prepare('DELETE FROM standups WHERE id = ?').run(id);
  });

  it('marks a criterion unscored (not defaulted) when the model returns junk', async () => {
    const id = insertStandup('2024-07-01', 'Did work.');
    const r = await scoreReview({ rubric, ...RANGE, chatFn: async () => '{"status":"excellent"}' });
    const c = r.criteria.find((x) => x.criterion_id === 'role_focus')!;
    expect(c.status).toBe('unscored');
    expect(c.error).toMatch(/did not match the verdict shape/);
    db.prepare('DELETE FROM standups WHERE id = ?').run(id);
  });

  it('flags banned intensifiers in the model rationale', async () => {
    const id = insertStandup('2024-08-01', 'Led the design review for the payments API.');
    const r = await scoreReview({
      rubric,
      ...RANGE,
      chatFn: async (m) =>
        JSON.stringify({ status: 'partial', cited_refs: shownRefs(m).slice(0, 1), rationale: 'Significantly improved design.', missing: 'More.' }),
    });
    const c = r.criteria.find((x) => x.criterion_id === 'role_focus')!;
    expect(c.writing_violations.map((v) => v.match)).toEqual(['Significantly']);
    db.prepare('DELETE FROM standups WHERE id = ?').run(id);
  });
});

describe('collectEvidence', () => {
  it('only returns records in range, each resolvable by ref', () => {
    const inRange = insertStandup('2024-09-01', 'In range.');
    const outOfRange = insertStandup('2023-12-31', 'Out of range.');
    db.prepare('INSERT INTO slack_messages (captured_at, channel, sender, text, dedupe_hash) VALUES (?, ?, ?, ?, ?)')
      .run(at('2024-09-02'), 'eng', 'Pat Lee', 'Thanks for unblocking the release!', 'review-test-1');
    const ev = collectEvidence(RANGE).items;
    expect(ev.standups.map((i) => i.key)).toEqual([String(inRange)]);
    expect(ev.slack_signals).toHaveLength(1);
    expect(ev.slack_signals[0].text).toMatch(/^From Pat Lee \(not me\)/);
    for (const i of [...ev.standups, ...ev.slack_signals]) expect(getEvidenceItem(i.ref)?.ref).toBe(i.ref);
    db.prepare('DELETE FROM standups WHERE id IN (?, ?)').run(inRange, outOfRange);
    db.prepare("DELETE FROM slack_messages WHERE dedupe_hash = 'review-test-1'").run();
  });

  it('refuses path traversal through an ai_usage_wins ref', () => {
    expect(getEvidenceItem('ai_usage_wins:../../etc/passwd')).toBeNull();
  });

  it('reads merged PRs from GitHub as the configured user, cleaned and resolvable by ref', () => {
    const merged = [
      pr({ nwo: 'example-org/widget-studio', number: 12, title: 'Add the widget cache', body: '<!-- template -->\n## What\nCaches widgets.\n![shot](x.png)' }),
      pr({ nwo: 'example-org/widget.tools', number: 7, mergedAt: '2024-05-01T09:00:00Z' }),
    ];
    gh.getMergedPrs.mockReturnValue(merged);
    gh.getMergedPr.mockImplementation((nwo: string, n: number) => merged.find((p) => p.nwo === nwo && p.number === n) ?? null);

    const { items, notes } = collectEvidence(RANGE, ['prs']);
    expect(gh.getMergedPrs).toHaveBeenCalledWith('2024-01-01', '2024-12-31', 'testuser');
    expect(notes.prs).toBeUndefined();
    expect(items.prs.map((i) => i.ref)).toEqual(['prs:example-org.widget-studio.12', 'prs:example-org.widget.tools.7']);
    const first = items.prs[0];
    expect(first.title).toBe('PR example-org/widget-studio#12: Add the widget cache');
    expect(first.text).toMatch(/^Merged 2024-03-04 in example-org\/widget-studio, authored by me: Add the widget cache\n/);
    expect(first.text).toContain('Caches widgets.');
    expect(first.text).not.toMatch(/template|!\[/);
    expect(first.external_url).toBe('https://github.com/example-org/widget-studio/pull/12');

    // A dotted repo name parses back, and a PR that is gone does not resolve.
    for (const i of items.prs) expect(getEvidenceItem(i.ref)?.text).toBe(i.text);
    expect(getEvidenceItem('prs:example-org.widget-studio.13')).toBeNull();
  });

  it('says why PRs are missing when gh fails, instead of scoring as if there were none to find', async () => {
    gh.getMergedPrs.mockImplementation(() => {
      throw new Error('gh: not logged in');
    });
    const r = await scoreReview({ rubric, ...RANGE, chatFn: async () => gapVerdict });
    const prs = r.criteria.find((c) => c.criterion_id === 'scope')!.sources.find((s) => s.source === 'prs')!;
    expect(prs.count).toBe(0);
    expect(prs.note).toMatch(/could not be read from GitHub \(gh: not logged in\)/);
  });

  it('rolls a project up from linked and name-matched samples, Slack, standups and PRs', () => {
    const pid = insertProject('widget-studio', 'Widget Studio', '2023-06-01');
    const samples = [
      insertSample('2024-02-01T10:00:00Z', { window_title: 'Widget Studio - Editor - Google Chrome - Work' }),
      insertSample('2024-02-01T10:00:15Z', { window_title: 'Widget Studio - Editor' }),
      insertSample('2024-05-01T10:00:00Z', { window_title: 'Widget Studio - Editor', url: 'https://example.com/widget-studio/settings?tab=1' }),
      insertSample('2024-03-01T10:00:00Z', { window_title: 'Scratch notes' }),
      insertSample('2024-03-02T10:00:00Z', { window_title: 'Inbox' }),
    ];
    db.prepare("INSERT INTO project_links (project_id, kind, external_id, created_at) VALUES (?, 'sample', ?, ?)")
      .run(pid, String(samples[3]), Date.now());
    db.prepare('INSERT INTO slack_messages (captured_at, channel, sender, text, reply_count, dedupe_hash) VALUES (?, ?, ?, ?, ?, ?)')
      .run(at('2024-04-02'), 'widgets', 'Pat Lee', 'Shipped the widget-studio export flow behind a flag; can someone on the platform team review the API shape?', 4, 'review-test-rollup');
    const standup = insertStandup('2024-04-03', 'Paired on Widget Studio onboarding.');
    gh.getMergedPrs.mockReturnValue([pr({ nwo: 'example-org/widget_studio', number: 3, title: 'Export flow' })]);

    const { items } = collectEvidence(RANGE, ['projects', 'slack_signals']);
    const p = items.projects.find((i) => i.key === String(pid))!;
    expect(p.ref).toBe(`projects:${pid}`);
    expect(p.store).toBe('rollup');
    expect(p.date).toBe('2024-02-01T10:00:00.000Z');
    expect(p.date_end).toBe('2024-05-01T10:00:00.000Z');
    expect(p.weight).toBeGreaterThan(0);
    expect(p.text).toContain('Captured activity 2024-01-01 to 2024-12-31:');
    expect(p.text).toContain('about 1 min on 3 days (2024-02-01 to 2024-05-01), 80% of all captured screen time');
    expect(p.text).toContain('4 screen samples: 1 linked to the project by hand');
    expect(p.text).toContain('Most-seen windows: "Widget Studio - Editor" (3), "Scratch notes" (1)');
    expect(p.text).toContain('Most-visited pages: example.com/widget-studio/settings (1)');
    expect(p.text).toMatch(/Slack: 1 captured message mentioning it \(0 sent by me\), mostly in widgets \(1\)\. Busiest threads: "Shipped the widget-studio export flow.*" \(4 replies\)/);
    expect(p.text).toMatch(/Standups mentioning it: 1\. 2024-04-03: "Paired on Widget Studio onboarding\."/);
    expect(p.text).toContain('Merged PRs that match it: 1, for example example-org/widget_studio#3 "Export flow"');
    expect(items.slack_signals.find((i) => i.text.includes('export flow'))?.text).toMatch(/About project: Widget Studio$/);
    // Re-reading the ref recomputes the rollup over all captured time.
    expect(getEvidenceItem(p.ref)?.title).toBe('Project: Widget Studio');

    db.prepare('DELETE FROM project_links WHERE project_id = ?').run(pid);
    db.prepare('DELETE FROM projects WHERE id = ?').run(pid);
    for (const id of samples) db.prepare('DELETE FROM samples WHERE id = ?').run(id);
    db.prepare("DELETE FROM slack_messages WHERE dedupe_hash = 'review-test-rollup'").run();
    db.prepare('DELETE FROM standups WHERE id = ?').run(standup);
  });

  it('rolls up commits and screen time per repo found among captured file paths, once per rebased copy', () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'apotheosis-repo-'));
    const env = { ...process.env, GIT_AUTHOR_DATE: '2024-03-01T12:00:00Z', GIT_COMMITTER_DATE: '2024-03-01T12:00:00Z' };
    const run = (cmd: string, extra: Record<string, string> = {}) =>
      execSync(`git -c commit.gpgsign=false ${cmd}`, { cwd: repo, env: { ...env, ...extra }, stdio: 'ignore' });
    run('init -q');
    run('config user.email dev@example.com');
    run('config user.name Dev');
    fs.writeFileSync(path.join(repo, 'cache.ts'), 'export {};\n');
    run('add cache.ts');
    run('commit -qm "Add the widget cache"');
    // A rebased copy keeps its author date and subject: one commit, not two.
    run('checkout -qb copy');
    run('commit -q --amend --no-edit', { GIT_COMMITTER_DATE: '2024-03-02T12:00:00Z' });
    const sample = insertSample('2024-03-01T12:05:00Z', { window_title: 'cache.ts', document_path: path.join(repo, 'cache.ts') });

    const { items } = collectEvidence(RANGE, ['code_time']);
    const c = items.code_time.find((i) => i.key === path.basename(repo))!;
    expect(c.ref).toBe(`code_time:${path.basename(repo)}`);
    expect(c.text).toContain('- 1 commit authored by me');
    expect(c.text).toContain('Commit subjects: Add the widget cache');
    expect(c.text).toContain('about 0 min on 1 day in files inside the checkout');

    db.prepare('DELETE FROM samples WHERE id = ?').run(sample);
    fs.rmSync(repo, { recursive: true, force: true });
  });
});

describe('expectationStatements', () => {
  it('splits list items, else paragraphs, and leaves a single statement whole', () => {
    expect(expectationStatements('- I lead rollouts\n- I mentor\n  engineers on other teams')).toEqual([
      'I lead rollouts',
      'I mentor engineers on other teams',
    ]);
    expect(expectationStatements('I lead rollouts.\n\n\nI mentor\nengineers.')).toEqual(['I lead rollouts.', 'I mentor engineers.']);
    expect(expectationStatements('I lead rollouts.')).toEqual([]);
    expect(expectationStatements(null)).toEqual([]);
  });
});

describe('per-statement scoring', () => {
  const BAR = 'I lead cross-team rollouts.\n\nI mentor engineers on other teams.';

  it('judges each statement under the citation rules, and holds the criterion below met unless all are', async () => {
    const r2 = withTarget('role_focus', BAR);
    const a = insertStandup('2024-02-05', 'Led the cross-team migration to the new build system for 4 teams.');
    const b = insertStandup('2024-07-10', 'Led the cross-team rollout of the release checklist for 3 teams.');
    const chatFn = vi.fn(async (m: OllamaChatMessage[]) => {
      if (criterionOf(m) !== 'Role Focus') return gapVerdict;
      expect(m[1].content).toContain('1. I lead cross-team rollouts.\n2. I mentor engineers on other teams.');
      expect(m[0].content).toContain('"statements": [{"n": 1');
      return JSON.stringify({
        status: 'met',
        cited_refs: [],
        rationale: 'Led rollouts across teams.',
        missing: 'Mentoring outside the team.',
        statements: [
          { n: 1, status: 'met', cited_refs: [`standups:${a}`, `standups:${b}`] },
          { n: 2, status: 'partial', cited_refs: ['standups:999999'] },
        ],
      });
    });
    const role = async () => (await scoreReview({ rubric: r2, ...RANGE, chatFn })).criteria.find((c) => c.criterion_id === 'role_focus')!;

    const c = await role();
    expect(c.bullets).toEqual([
      { text: 'I lead cross-team rollouts.', status: 'met', refs: [`standups:${a}`, `standups:${b}`] },
      // Its only citation was invented, so it has nothing behind it.
      { text: 'I mentor engineers on other teams.', status: 'unmet', refs: [] },
    ]);
    expect(c.status).toBe('partial');
    expect(c.rationale).toMatch(/^Held at partial: not every statement of the bar is met\./);
    // Statement refs count as the criterion's citations even when the top-level list is empty.
    expect(c.cited.map((i) => i.ref).sort()).toEqual([`standups:${a}`, `standups:${b}`].sort());
    expect(c.rejected_citations).toEqual(['standups:999999']);

    const again = await role();
    expect(again.cached).toBe(true);
    expect(again.bullets).toEqual(c.bullets);
    db.prepare('DELETE FROM standups WHERE id IN (?, ?)').run(a, b);
  });

  it('holds a statement at partial when its citations do not span the sustained-behavior window', async () => {
    const a = insertStandup('2024-02-01', 'Led the incident review.');
    const chatFn = async (m: OllamaChatMessage[]) =>
      criterionOf(m) !== 'Role Focus'
        ? gapVerdict
        : JSON.stringify({
            status: 'partial', cited_refs: [], rationale: 'Some.', missing: 'More.',
            statements: [{ n: 1, status: 'met', cited_refs: [`standups:${a}`] }, { n: 2, status: 'unmet', cited_refs: [] }],
          });
    const c = (await scoreReview({ rubric: withTarget('role_focus', BAR), ...RANGE, chatFn })).criteria.find((x) => x.criterion_id === 'role_focus')!;
    expect(c.bullets!.map((x) => x.status)).toEqual(['partial', 'unmet']);
    db.prepare('DELETE FROM standups WHERE id = ?').run(a);
  });

  it('shows no markers when the model skips a statement, and all unmet when there is nothing to cite', async () => {
    const r2 = withTarget('role_focus', BAR);
    const empty = (await scoreReview({ rubric: r2, ...RANGE, chatFn: async () => gapVerdict })).criteria.find((c) => c.criterion_id === 'role_focus')!;
    expect(empty.decided_by).toBe('rule');
    expect(empty.bullets!.map((x) => x.status)).toEqual(['unmet', 'unmet']);

    const a = insertStandup('2024-02-05', 'Led the cross-team migration.');
    const chatFn = async (m: OllamaChatMessage[]) =>
      criterionOf(m) !== 'Role Focus'
        ? gapVerdict
        : JSON.stringify({
            status: 'partial', cited_refs: [`standups:${a}`], rationale: 'Some.', missing: 'More.',
            statements: [{ n: 1, status: 'met', cited_refs: [`standups:${a}`] }],
          });
    const c = (await scoreReview({ rubric: r2, ...RANGE, chatFn })).criteria.find((x) => x.criterion_id === 'role_focus')!;
    expect(c.status).toBe('partial');
    expect(c.bullets).toBeNull();
    // A single-statement bar never gets markers.
    const single = (await scoreReview({ rubric, ...RANGE, chatFn })).criteria.find((x) => x.criterion_id === 'role_focus')!;
    expect(single.bullets).toBeNull();
    db.prepare('DELETE FROM standups WHERE id = ?').run(a);
  });
});

describe('evidence selection', () => {
  it('shows the busiest project even when many quiet ones compete for the quota', async () => {
    const quiet = Array.from({ length: 60 }, (_, i) =>
      insertProject(`quiet-${i}`, `Quiet ${i}`, new Date(Date.UTC(2024, 0, 2 + i * 5)).toISOString())
    );
    const busy = insertProject('busy-board', 'Busy Board', '2023-01-01');
    const samples = Array.from({ length: 20 }, (_, i) =>
      insertSample(new Date(Date.UTC(2024, 5, 1, 9, 0, i * 15)).toISOString(), { window_title: 'Busy Board - Planning' })
    );
    let shown: string[] = [];
    await scoreReview({
      rubric,
      ...RANGE,
      chatFn: async (m) => {
        if (criterionOf(m) === 'Role Focus') shown = shownRefs(m);
        return gapVerdict;
      },
    });
    expect(shown.filter((r) => r.startsWith('projects:'))).toHaveLength(40);
    expect(shown).toContain(`projects:${busy}`);

    for (const id of [...quiet, busy]) db.prepare('DELETE FROM projects WHERE id = ?').run(id);
    for (const id of samples) db.prepare('DELETE FROM samples WHERE id = ?').run(id);
  });
});

describe('renderPacketMarkdown', () => {
  it('follows section order, uses bookmarks, and flags banned words in drafted prose', async () => {
    const id = insertStandup('2024-10-01', 'Led the rollout; see https://example.com/pr/1.');
    const r = await scoreReview({
      rubric,
      ...RANGE,
      chatFn: async (m) =>
        JSON.stringify({ status: 'met', cited_refs: shownRefs(m).slice(0, 1), rationale: 'This was a very strong rollout.', missing: '' }),
    });
    const draft = renderPacketMarkdown(r, rubric);
    const headings = [...draft.markdown.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
    expect(headings).toEqual(rubric.sections.map((s) => s.title));

    const assessment = draft.markdown.split('## Promotion Assessment')[1].split('## 360 Feedback')[0];
    expect(assessment).toMatch(/\[E1\]\(#evidence-e1\)/);
    expect(assessment).not.toMatch(/\]\(https?:/); // no inline external links outside the appendix
    expect(draft.markdown).toMatch(/<a id="evidence-e1"><\/a>\*\*E1\.\*\*/);

    expect(draft.writing_violations.some((v) => v.match === 'very' && v.section_id === 'promotion_assessment')).toBe(true);
    expect(draft.markdown).toMatch(/"very" is a banned intensifier/);
    db.prepare('DELETE FROM standups WHERE id = ?').run(id);
  });
});
