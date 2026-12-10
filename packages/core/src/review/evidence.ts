/**
 * Citeable evidence for the review scorer.
 *
 * evidence_report returns aggregate, id-less payloads (standups without ids,
 * PRs only as a count in links_by_kind), which the scorer cannot cite. This
 * module reads the same tables with the same filters, but every item carries a
 * `ref` that points at exactly one real record, and `getEvidenceItem(ref)`
 * re-reads that record so a citation can always be checked end to end.
 *
 * Two kinds of item:
 * - Records: one standup, meeting, idea, Slack message, AI usage log entry, or merged PR.
 * - Rollups: one project or one git repo, summarizing the captured activity behind it
 *   (screen time, top windows and pages, Slack, standups, PRs, commits). A rollup is
 *   computed from records, never written by a model, and its ref re-computes it.
 *
 * Integrity: nothing here synthesizes evidence. If a record is deleted, it
 * disappears from `collectEvidence` and `getEvidenceItem` returns null.
 */
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { getDb } from '../db.js';
import { isFromMe, loadIdentity, type SlackIdentity } from '../commitments/detectors/slackMessages.js';
import { reposForPaths, tryGit, type LocalRepo } from '../commitments/detectors/repoDiscovery.js';
import { getMergedPr, getMergedPrs, type MergedPr } from '../integrations/github.js';
import { SAMPLE_INTERVAL_SECONDS } from '../queries/analytics.js';
import {
  AI_USAGE_LOG_FILE_RE,
  DEFAULT_SLACK_SIGNALS,
  getAiUsageLogDir,
  readAiUsageLog,
} from '../queries/evidenceReport.js';
import { readUserConfig } from '../userConfig.js';

/** Every source name a criterion's `evidence_sources` may use. */
export const EVIDENCE_SOURCES = [
  'projects',
  'standups',
  'prs',
  'meetings',
  'ideas',
  'ai_usage_wins',
  'slack_signals',
  'code_time',
] as const;
export type EvidenceSource = (typeof EVIDENCE_SOURCES)[number];

export function isEvidenceSource(s: string): s is EvidenceSource {
  return (EVIDENCE_SOURCES as readonly string[]).includes(s);
}

export interface EvidenceItem {
  /** Stable citation id, `<source>:<key>`. The only thing the scorer may cite. */
  ref: string;
  source: EvidenceSource;
  /** Where the record lives: a table name, `file` for the AI usage log, `github`, or `rollup`. */
  store: string;
  /** Row id, filename, `owner.repo.number` for a PR, or the rolled-up project/repo id. */
  key: string;
  /** ISO date/time the record is about. For a rollup, its first activity in range. */
  date: string;
  /** For a rollup: its last activity in range, so a citation can show sustained work. */
  date_end?: string;
  title: string;
  /** Plain-text body the model reads. */
  text: string;
  /** Link to the record inside the dashboard. */
  href: string;
  /** Link to the record's origin (PR, Slack permalink), when one exists. */
  external_url: string | null;
  /**
   * How much activity a rollup stands for. When the scorer must choose among a source's
   * items, heavier ones go first. Records leave it unset and are spread over the range.
   */
  weight?: number;
}

export interface EvidenceRange {
  since: string;
  until: string;
}

export type EvidenceBySource = Record<EvidenceSource, EvidenceItem[]>;

export interface EvidenceCollection {
  items: EvidenceBySource;
  /** Why a source came back thin or empty (gh unavailable, no repos found). */
  notes: Partial<Record<EvidenceSource, string>>;
}

function toUnix(iso: string): number {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) throw new Error(`Invalid date: ${iso}`);
  return Math.floor(t / 1000);
}

export function evidenceHref(ref: string): string {
  return `/review/evidence/${encodeURIComponent(ref)}`;
}

function item(
  source: EvidenceSource,
  store: string,
  key: string | number,
  fields: Omit<EvidenceItem, 'ref' | 'source' | 'store' | 'key' | 'href'>
): EvidenceItem {
  const ref = `${source}:${key}`;
  return { ref, source, store, key: String(key), href: evidenceHref(ref), ...fields };
}

function joinLines(parts: (string | null | undefined | false)[]): string {
  return parts.filter((p): p is string => typeof p === 'string' && p.trim() !== '').join('\n');
}

const day = (unix: number) => new Date(unix * 1000).toISOString().slice(0, 10);
const iso = (unix: number) => new Date(unix * 1000).toISOString();
/** Screen time for a sample count, e.g. "40 min" or "127.6 h". */
const duration = (samples: number) => {
  const minutes = Math.round((samples * SAMPLE_INTERVAL_SECONDS) / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.round(minutes / 6) / 10} h`;
};
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const clip = (s: string, n: number) => {
  const flat = s.replace(/\s+/g, ' ').trim();
  return flat.length > n ? `${flat.slice(0, n)}...` : flat;
};

/** Most frequent keys of a count map, as `"key" (n)` entries. */
function topCounts(m: Map<string, number>, n: number, quote = true): string {
  return [...m.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([k, c]) => `${quote ? `"${clip(k, 80)}"` : clip(k, 70)} (${c})`)
    .join(', ');
}

// ── Row mappers ───────────────────────────────────────────────────────────────

interface StandupRow { id: number; date: string; yesterday: string | null; today: string | null; blockers: string | null }
function standupItem(r: StandupRow): EvidenceItem {
  return item('standups', 'standups', r.id, {
    date: r.date.slice(0, 10),
    title: `Standup ${r.date.slice(0, 10)}`,
    text: joinLines([
      r.yesterday && `Done: ${r.yesterday}`,
      r.today && `Planned: ${r.today}`,
      r.blockers && `Blockers: ${r.blockers}`,
    ]),
    external_url: null,
  });
}

interface MeetingRow { id: number; started_at: number; ended_at: number | null; title: string | null; platform: string | null; summary: string | null }
function meetingItem(r: MeetingRow): EvidenceItem {
  let summaryText: string | null = null;
  if (r.summary) {
    try {
      const s = JSON.parse(r.summary) as Record<string, unknown>;
      const list = (k: string) => (Array.isArray(s[k]) ? (s[k] as unknown[]).filter((x) => typeof x === 'string') as string[] : []);
      summaryText = joinLines([
        typeof s.tldr === 'string' && `Summary: ${s.tldr}`,
        list('my_contributions').length > 0 && `My contributions: ${list('my_contributions').join('; ')}`,
        list('decisions').length > 0 && `Decisions: ${list('decisions').join('; ')}`,
      ]);
    } catch {
      summaryText = `Summary: ${r.summary}`;
    }
  }
  const minutes = r.ended_at != null ? Math.round((r.ended_at - r.started_at) / 60) : null;
  return item('meetings', 'meetings', r.id, {
    date: iso(r.started_at),
    title: `Meeting: ${r.title ?? 'Untitled'}`,
    text: joinLines([
      `${r.title ?? 'Untitled meeting'}${r.platform ? ` on ${r.platform}` : ''}${minutes != null ? `, ${minutes} min` : ''}`,
      summaryText ?? 'No summary generated.',
    ]),
    external_url: null,
  });
}

interface IdeaRow { id: number; body: string; source: string | null; created_at: number }
function ideaItem(r: IdeaRow): EvidenceItem {
  return item('ideas', 'ideas', r.id, {
    date: new Date(r.created_at).toISOString(),
    title: `Idea: ${r.body.slice(0, 60)}`,
    text: r.body,
    external_url: null,
  });
}

interface SlackRow {
  id: number; captured_at: number; channel: string | null; sender: string; text: string;
  permalink: string | null; reply_count: number | null;
}
const SLACK_COLUMNS = 'id, captured_at, channel, sender, text, permalink, reply_count';

function slackItem(r: SlackRow, me: SlackIdentity, projects: string[]): EvidenceItem {
  return item('slack_signals', 'slack_messages', r.id, {
    date: iso(r.captured_at),
    title: `Slack ${r.channel ? `#${r.channel}` : ''} from ${r.sender}`.replace(/\s+/g, ' '),
    text: joinLines([
      `${isFromMe(r.sender, me) ? 'Sent by me' : `From ${r.sender} (not me)`}${r.channel ? ` in ${r.channel}` : ''}: ${r.text}`,
      r.reply_count ? `${r.reply_count} replies in thread` : null,
      projects.length > 0 && `About project: ${projects.join(', ')}`,
    ]),
    external_url: r.permalink,
  });
}

function aiWinItem(file: string, date: string, content: string): EvidenceItem {
  const heading = content.split('\n').find((l) => l.trim().startsWith('#'))?.replace(/^#+\s*/, '').trim();
  return item('ai_usage_wins', 'file', file, {
    date,
    title: `AI usage win: ${heading || file}`,
    text: content,
    external_url: null,
  });
}

/** `owner.repo.number`: GitHub owners never contain dots, so this parses back unambiguously. */
function prKey(nwo: string, number: number): string {
  return `${nwo.replace('/', '.')}.${number}`;
}
function parsePrKey(key: string): { nwo: string; number: number } | null {
  const m = key.match(/^([\w-]+)\.([\w.-]+)\.(\d+)$/);
  return m ? { nwo: `${m[1]}/${m[2]}`, number: Number(m[3]) } : null;
}

/** PR descriptions without template comments, images, and collapsed-section markup. */
function prBody(body: string): string {
  return body
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/<img[^>]*>/gi, '')
    .replace(/<\/?(details|summary)[^>]*>/gi, '')
    .replace(/\r/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function prItem(pr: MergedPr, projects: string[]): EvidenceItem {
  const body = prBody(pr.body);
  return item('prs', 'github', prKey(pr.nwo, pr.number), {
    date: pr.mergedAt,
    title: `PR ${pr.nwo}#${pr.number}: ${pr.title}`,
    text: joinLines([
      `Merged ${pr.mergedAt.slice(0, 10)} in ${pr.nwo}, authored by me: ${pr.title}`,
      projects.length > 0 && `Project: ${projects.join(', ')}`,
      body ? body.slice(0, 900) : 'No description.',
    ]),
    external_url: pr.url,
  });
}

// ── Projects and their activity ───────────────────────────────────────────────

interface ProjectBase { id: number; slug: string; name: string; description: string | null; status: string | null; created_at: number }

/**
 * Lowercase strings that mark a window, page, message or PR as being about a project: its
 * name and slug, with the slug's dashes also read as spaces and underscores (repo names).
 * The same substring heuristic getTimeByProject uses; very short ones are dropped as noise.
 */
function projectNeedles(p: { slug: string; name: string }): string[] {
  const s = p.slug.toLowerCase();
  return [...new Set([p.name.toLowerCase(), s, s.replace(/-/g, ' '), s.replace(/-/g, '_')])].filter((n) => n.length >= 4);
}

function matchesAny(haystack: string, needles: string[]): boolean {
  return needles.some((n) => haystack.includes(n));
}

interface Activity {
  samples: number;
  /** Of `samples`, how many were linked to the project by hand (project_links kind 'sample'). */
  linked: number;
  days: Set<string>;
  first: number | null;
  last: number | null;
  titles: Map<string, number>;
  urls: Map<string, number>;
}

function newActivity(): Activity {
  return { samples: 0, linked: 0, days: new Set(), first: null, last: null, titles: new Map(), urls: new Map() };
}

const BROWSER_SUFFIX = /\s[-–—]\s(Google Chrome|Chromium|Arc|Safari|Firefox|Microsoft Edge|Brave)\b.*$/;

function addSample(a: Activity, s: SampleRow, linked: boolean): void {
  a.samples++;
  if (linked) a.linked++;
  a.days.add(day(s.taken_at));
  a.first = a.first == null ? s.taken_at : Math.min(a.first, s.taken_at);
  a.last = a.last == null ? s.taken_at : Math.max(a.last, s.taken_at);
  const title = s.window_title?.replace(BROWSER_SUFFIX, '').replace(/^\(\d+\)\s+/, '').trim();
  if (title) a.titles.set(title, (a.titles.get(title) ?? 0) + 1);
  if (s.url && /^https?:/.test(s.url)) {
    const u = s.url.replace(/^https?:\/\//, '').replace(/[?#].*$/, '');
    a.urls.set(u, (a.urls.get(u) ?? 0) + 1);
  }
}

interface SampleRow { id: number; taken_at: number; window_title: string | null; url: string | null; document_path: string | null }

interface RepoInfo { key: string; label: string; nwo: string | null; roots: string[] }

interface ActivityScan {
  /** Every sample in range, for share-of-time. */
  total: number;
  byProject: Map<number, Activity>;
  repos: RepoInfo[];
  byRepo: Map<string, Activity>;
}

/** A repo's citation key: `owner.repo` when it has a GitHub remote, else the folder name. */
function repoKey(r: LocalRepo): string {
  return r.nwo ? r.nwo.replace('/', '.') : path.basename(r.root).replace(/[^\w.-]/g, '-');
}

/**
 * One pass over the range's samples, attributing each to every project it matches (linked
 * by hand, or naming the project in its window title, URL or file path) and every repo it
 * was in (a file inside the checkout, or the repo name in the window title). Checkouts of
 * the same repo (worktrees, clones) count as one repo.
 */
function scanActivity(sinceUnix: number, untilUnix: number, projects: ProjectBase[], withRepos: boolean): ActivityScan {
  const db = getDb();
  const linked = new Map<number, number[]>();
  for (const l of db.prepare(`SELECT project_id, external_id FROM project_links WHERE kind = 'sample'`).all() as
    { project_id: number; external_id: string }[]) {
    const id = Number(l.external_id);
    if (!Number.isInteger(id)) continue;
    linked.set(id, [...(linked.get(id) ?? []), l.project_id]);
  }
  const samples = db.prepare(`
    SELECT id, taken_at, window_title, url, document_path FROM samples WHERE taken_at >= ? AND taken_at <= ?
  `).all(sinceUnix, untilUnix) as SampleRow[];

  const matchers = projects.map((p) => ({ id: p.id, needles: projectNeedles(p) }));
  const byProject = new Map(projects.map((p) => [p.id, newActivity()]));

  let repos: RepoInfo[] = [];
  const repoMatchers: { key: string; prefixes: string[]; name: string | null }[] = [];
  if (withRepos) {
    const grouped = new Map<string, RepoInfo>();
    for (const r of reposForPaths(new Set(samples.map((s) => s.document_path).filter((p): p is string => !!p)))) {
      const key = repoKey(r);
      const g = grouped.get(key) ?? { key, label: r.nwo ?? path.basename(r.root), nwo: r.nwo, roots: [] };
      g.roots.push(r.root);
      grouped.set(key, g);
    }
    repos = [...grouped.values()];
    for (const r of repos) {
      const name = (r.nwo ? r.nwo.split('/')[1] : path.basename(r.roots[0])).toLowerCase();
      repoMatchers.push({ key: r.key, prefixes: r.roots.map((root) => root + path.sep), name: name.length >= 5 ? name : null });
    }
  }
  const byRepo = new Map(repos.map((r) => [r.key, newActivity()]));

  for (const s of samples) {
    const title = (s.window_title ?? '').toLowerCase();
    const haystack = `${title} ${s.url ?? ''} ${s.document_path ?? ''}`.toLowerCase();
    const hand = linked.get(s.id);
    for (const m of matchers) {
      const isLinked = hand?.includes(m.id) ?? false;
      if (isLinked || matchesAny(haystack, m.needles)) addSample(byProject.get(m.id)!, s, isLinked);
    }
    for (const m of repoMatchers) {
      const inRepo = (s.document_path != null && m.prefixes.some((p) => s.document_path!.startsWith(p))) ||
        (m.name != null && title.includes(m.name));
      if (inRepo) addSample(byRepo.get(m.key)!, s, false);
    }
  }
  return { total: samples.length, byProject, repos, byRepo };
}

interface Commit { hash: string; date: string; subject: string }

/** git log over every branch of every captured repo takes seconds; a page render reuses it this long. */
const COMMITS_TTL_MS = 10 * 60 * 1000;
const commitsCache = new Map<string, { value: Commit[]; at: number }>();

/**
 * Your non-merge commits on any local or remote-tracking branch of the repo, in range. A
 * rebased or cherry-picked copy keeps its author date and subject, so those dedupe it.
 */
function repoCommits(roots: string[], sinceIso: string, untilIso: string): Commit[] {
  const key = `${roots.join('\u0000')}\u0000${sinceIso}\u0000${untilIso}`;
  const hit = commitsCache.get(key);
  if (hit && Date.now() - hit.at < COMMITS_TTL_MS) return hit.value;
  const value = readCommits(roots, sinceIso, untilIso);
  commitsCache.set(key, { value, at: Date.now() });
  return value;
}

function readCommits(roots: string[], sinceIso: string, untilIso: string): Commit[] {
  for (const root of roots) {
    const email = tryGit(root, 'config user.email');
    if (!email) continue;
    const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
    const out = tryGit(
      root,
      `log --all --no-merges -F --author=${q(email)} --since=${q(sinceIso)} --until=${q(untilIso)} --format=%h%x09%aI%x09%s`
    );
    if (out == null) continue;
    const seen = new Map<string, Commit>();
    for (const l of out.split('\n').filter(Boolean)) {
      const [hash, date, ...rest] = l.split('\t');
      const subject = rest.join('\t');
      seen.set(`${date}\u0000${subject}`, { hash, date, subject });
    }
    return [...seen.values()].sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  }
  return [];
}

/** Evenly spaced picks across a chronological list. */
export function spread<T>(items: T[], n: number): T[] {
  if (items.length <= n) return items;
  if (n <= 0) return [];
  const out: T[] = [];
  for (let i = 0; i < n; i++) out.push(items[Math.floor((i * items.length) / n)]);
  return out;
}

// ── Range collectors, one per source ─────────────────────────────────────────

interface Ctx {
  sinceUnix: number;
  untilUnix: number;
  sinceDate: string;
  untilDate: string;
  sources: Set<EvidenceSource>;
  note(source: EvidenceSource, msg: string): void;
  identity(): SlackIdentity;
  projects(): (ProjectBase & { needles: string[] })[];
  standups(): StandupRow[];
  slack(): SlackRow[];
  prs(): MergedPr[];
  activity(): ActivityScan;
}

function once<T>(f: () => T): () => T {
  let done = false;
  let value: T;
  return () => {
    if (!done) {
      value = f();
      done = true;
    }
    return value;
  };
}

function makeCtx(range: EvidenceRange, sources: Set<EvidenceSource>, notes: EvidenceCollection['notes']): Ctx {
  const sinceUnix = toUnix(range.since);
  const untilUnix = toUnix(range.until);
  const sinceDate = day(sinceUnix);
  const untilDate = day(untilUnix);
  const db = getDb();
  const projects = once(() =>
    (db.prepare('SELECT id, slug, name, description, status, created_at FROM projects ORDER BY id').all() as ProjectBase[])
      .map((p) => ({ ...p, needles: projectNeedles(p) }))
  );
  const identity = once(loadIdentity);
  return {
    sinceUnix,
    untilUnix,
    sinceDate,
    untilDate,
    sources,
    note: (s, msg) => {
      notes[s] = notes[s] ? `${notes[s]} ${msg}` : msg;
    },
    identity,
    projects,
    standups: once(() =>
      db.prepare(`
        SELECT id, date, yesterday, today, blockers FROM standups
        WHERE substr(date, 1, 10) >= ? AND substr(date, 1, 10) <= ? ORDER BY date
      `).all(sinceDate, untilDate) as StandupRow[]
    ),
    slack: once(() => {
      const ignore = identity().ignore ?? [];
      return (db.prepare(`
        SELECT ${SLACK_COLUMNS} FROM slack_messages WHERE captured_at >= ? AND captured_at <= ? ORDER BY captured_at
      `).all(sinceUnix, untilUnix) as SlackRow[]).filter((r) => !ignore.some((re) => re.test(r.text)));
    }),
    prs: once(() => {
      try {
        return getMergedPrs(sinceDate, untilDate, readUserConfig().github_username);
      } catch (err) {
        notes.prs = `Merged PRs could not be read from GitHub (${err instanceof Error ? err.message.split('\n')[0] : String(err)}).`;
        return [];
      }
    }),
    activity: once(() => scanActivity(sinceUnix, untilUnix, projects(), sources.has('code_time'))),
  };
}

const KUDOS = DEFAULT_SLACK_SIGNALS.map((k) => k.toLowerCase());
/** Long enough to carry substance ("lgtm", "on it" are not evidence of anything). */
const SUBSTANCE_MIN_CHARS = 80;

function projectsMentioned(text: string, projects: { name: string; needles: string[] }[]): string[] {
  const lower = text.toLowerCase();
  return projects.filter((p) => matchesAny(lower, p.needles)).map((p) => p.name);
}

function projectRollup(p: ProjectBase & { needles: string[] }, ctx: Ctx): EvidenceItem | null {
  const scan = ctx.activity();
  const a = scan.byProject.get(p.id) ?? newActivity();
  const me = ctx.identity();

  const slack = ctx.slack().filter((m) => matchesAny(`${m.text} ${m.channel ?? ''}`.toLowerCase(), p.needles));
  const channels = new Map<string, number>();
  for (const m of slack) if (m.channel) channels.set(m.channel, (channels.get(m.channel) ?? 0) + 1);
  const threads = slack
    .filter((m) => (m.reply_count ?? 0) > 0)
    .sort((x, y) => (y.reply_count ?? 0) - (x.reply_count ?? 0))
    .slice(0, 3);

  const standups = ctx.standups().filter((s) =>
    matchesAny(`${s.yesterday ?? ''} ${s.today ?? ''} ${s.blockers ?? ''}`.toLowerCase(), p.needles)
  );
  const prs = ctx.prs().filter((pr) => matchesAny(`${pr.nwo} ${pr.title}`.toLowerCase(), p.needles));

  const createdUnix = Math.floor(p.created_at / 1000);
  const createdInRange = createdUnix >= ctx.sinceUnix && createdUnix <= ctx.untilUnix;
  if (!createdInRange && a.samples === 0 && slack.length === 0 && standups.length === 0 && prs.length === 0) return null;

  const pct = scan.total > 0 ? Math.round((a.samples / scan.total) * 1000) / 10 : 0;
  const dates = [a.first, a.last, ...slack.map((m) => m.captured_at), ...prs.map((pr) => toUnix(pr.mergedAt))]
    .filter((t): t is number => t != null);
  const first = dates.length ? Math.min(...dates) : createdUnix;
  const last = dates.length ? Math.max(...dates) : createdUnix;

  return item('projects', 'rollup', p.id, {
    date: iso(first),
    date_end: iso(last),
    title: `Project: ${p.name}`,
    text: joinLines([
      `${p.name} (${p.slug})${p.status ? `, status ${p.status}` : ''}`,
      p.description,
      `Captured activity ${ctx.sinceDate} to ${ctx.untilDate}:`,
      a.samples > 0
        ? `- Screen time: about ${duration(a.samples)} on ${plural(a.days.size, 'day')} (${day(a.first!)} to ${day(a.last!)}), ` +
          `${pct}% of all captured screen time in range. ${plural(a.samples, 'screen sample')}: ${a.linked} linked to the ` +
          `project by hand, the rest matched by its name in the window title, URL or file path.`
        : '- Screen time: none captured.',
      prs.length > 0 &&
        `- Merged PRs that match it: ${prs.length}, for example ` +
          spread(prs, 6).map((pr) => `${pr.nwo}#${pr.number} "${clip(pr.title, 80)}"`).join('; '),
      a.titles.size > 0 && `- Most-seen windows: ${topCounts(a.titles, 5)}`,
      a.urls.size > 0 && `- Most-visited pages: ${topCounts(a.urls, 4, false)}`,
      slack.length > 0 &&
        `- Slack: ${plural(slack.length, 'captured message')} mentioning it (${slack.filter((m) => isFromMe(m.sender, me)).length} sent by me)` +
          (channels.size > 0 ? `, mostly in ${topCounts(channels, 3, false)}` : '') +
          (threads.length > 0
            ? `. Busiest threads: ${threads.map((m) => `"${clip(m.text, 100)}" (${m.reply_count} replies)`).join('; ')}`
            : ''),
      standups.length > 0 &&
        `- Standups mentioning it: ${standups.length}. ` +
          spread(standups, 3).map((s) => `${s.date.slice(0, 10)}: "${clip(s.yesterday ?? s.today ?? '', 120)}"`).join('; '),
    ]),
    external_url: null,
    weight: a.samples + 40 * prs.length,
  });
}

function repoRollup(r: RepoInfo, ctx: Ctx): EvidenceItem | null {
  const a = ctx.activity().byRepo.get(r.key) ?? newActivity();
  const commits = repoCommits(r.roots, iso(ctx.sinceUnix), iso(ctx.untilUnix));
  if (commits.length === 0 && a.samples === 0) return null;
  const dates = [a.first, a.last, ...commits.map((c) => toUnix(c.date))].filter((t): t is number => t != null);
  return item('code_time', 'rollup', r.key, {
    date: iso(Math.min(...dates)),
    date_end: iso(Math.max(...dates)),
    title: `Code: ${r.label}`,
    text: joinLines([
      `${r.label}, captured ${ctx.sinceDate} to ${ctx.untilDate}:`,
      `- ${plural(commits.length, 'commit')} authored by me (all branches; merges and rebased copies excluded)` +
        (commits.length > 0 ? `, ${commits[0].date.slice(0, 10)} to ${commits[commits.length - 1].date.slice(0, 10)}` : ''),
      a.samples > 0 &&
        `- Screen time: about ${duration(a.samples)} on ${plural(a.days.size, 'day')} in files inside the checkout or windows naming the repo`,
      commits.length > 0 && `- Commit subjects: ${spread(commits, 12).map((c) => clip(c.subject, 90)).join('; ')}`,
    ]),
    external_url: r.nwo ? `https://github.com/${r.nwo}` : null,
    weight: a.samples + 40 * commits.length,
  });
}

type Collector = (ctx: Ctx) => EvidenceItem[];

const COLLECTORS: Record<EvidenceSource, Collector> = {
  standups: (ctx) => ctx.standups().map(standupItem),

  projects: (ctx) =>
    ctx.projects()
      .map((p) => projectRollup(p, ctx))
      .filter((i): i is EvidenceItem => i != null)
      .sort((a, b) => a.date.localeCompare(b.date)),

  prs: (ctx) => {
    const projects = ctx.projects();
    return ctx.prs().map((pr) => prItem(pr, projectsMentioned(`${pr.nwo} ${pr.title}`, projects)));
  },

  meetings: ({ sinceUnix, untilUnix }) =>
    (getDb().prepare(`
      SELECT id, started_at, ended_at, title, platform, summary FROM meetings
      WHERE started_at >= ? AND started_at <= ? ORDER BY started_at
    `).all(sinceUnix, untilUnix) as MeetingRow[]).map(meetingItem),

  ideas: ({ sinceUnix, untilUnix }) =>
    (getDb().prepare(`
      SELECT id, body, source, created_at FROM ideas
      WHERE created_at >= ? AND created_at <= ? ORDER BY created_at
    `).all(sinceUnix * 1000, untilUnix * 1000) as IdeaRow[]).map(ideaItem),

  // Recognition (kudos keywords) plus substantive messages about a tracked project.
  slack_signals: (ctx) => {
    const me = ctx.identity();
    const projects = ctx.projects();
    const out: EvidenceItem[] = [];
    for (const r of ctx.slack()) {
      const lower = r.text.toLowerCase();
      const about = projectsMentioned(`${r.text} ${r.channel ?? ''}`, projects);
      const kudos = KUDOS.some((k) => lower.includes(k));
      if (kudos || (about.length > 0 && r.text.length >= SUBSTANCE_MIN_CHARS)) out.push(slackItem(r, me, about));
    }
    return out;
  },

  ai_usage_wins: ({ sinceDate, untilDate }) =>
    readAiUsageLog(sinceDate, untilDate).entries.map((e) => aiWinItem(e.file, e.date, e.content)),

  code_time: (ctx) => {
    const { repos } = ctx.activity();
    if (repos.length === 0) ctx.note('code_time', 'No git checkouts found among the files captured in range.');
    return repos
      .map((r) => repoRollup(r, ctx))
      .filter((i): i is EvidenceItem => i != null)
      .sort((a, b) => a.date.localeCompare(b.date));
  },
};

/** All citeable evidence in range, by source. Collects only the sources asked for. */
export function collectEvidence(
  range: EvidenceRange,
  sources: readonly EvidenceSource[] = EVIDENCE_SOURCES
): EvidenceCollection {
  const wanted = new Set(sources);
  const notes: EvidenceCollection['notes'] = {};
  const ctx = makeCtx(range, wanted, notes);
  const items = Object.fromEntries(EVIDENCE_SOURCES.map((s) => [s, [] as EvidenceItem[]])) as EvidenceBySource;
  for (const s of wanted) items[s] = COLLECTORS[s](ctx);
  return { items, notes };
}

/** Rollups re-read over all captured time, since a ref does not carry the range it was cited for. */
const ALL_TIME = (): EvidenceRange => ({ since: '1970-01-01T00:00:00.000Z', until: new Date().toISOString() });

/**
 * Re-read the single record behind a citation. Returns null if it no longer
 * exists, which is what lets the UI and tests prove a citation is real.
 */
export function getEvidenceItem(ref: string): EvidenceItem | null {
  const idx = ref.indexOf(':');
  if (idx <= 0) return null;
  const source = ref.slice(0, idx);
  const key = ref.slice(idx + 1);
  if (!isEvidenceSource(source)) return null;
  const db = getDb();
  const id = /^\d+$/.test(key) ? Number(key) : null;

  switch (source) {
    case 'standups': {
      if (id == null) return null;
      const r = db.prepare('SELECT id, date, yesterday, today, blockers FROM standups WHERE id = ?').get(id) as StandupRow | undefined;
      return r ? standupItem(r) : null;
    }
    case 'projects':
    case 'code_time':
      return collectEvidence(ALL_TIME(), [source]).items[source].find((i) => i.key === key) ?? null;
    case 'prs': {
      const parsed = parsePrKey(key);
      const pr = parsed && getMergedPr(parsed.nwo, parsed.number, readUserConfig().github_username);
      if (!pr) return null;
      const projects = (db.prepare('SELECT slug, name FROM projects').all() as { slug: string; name: string }[])
        .map((p) => ({ name: p.name, needles: projectNeedles(p) }));
      return prItem(pr, projectsMentioned(`${pr.nwo} ${pr.title}`, projects));
    }
    case 'meetings': {
      if (id == null) return null;
      const r = db.prepare('SELECT id, started_at, ended_at, title, platform, summary FROM meetings WHERE id = ?').get(id) as MeetingRow | undefined;
      return r ? meetingItem(r) : null;
    }
    case 'ideas': {
      if (id == null) return null;
      const r = db.prepare('SELECT id, body, source, created_at FROM ideas WHERE id = ?').get(id) as IdeaRow | undefined;
      return r ? ideaItem(r) : null;
    }
    case 'slack_signals': {
      if (id == null) return null;
      const r = db.prepare(`SELECT ${SLACK_COLUMNS} FROM slack_messages WHERE id = ?`).get(id) as SlackRow | undefined;
      if (!r) return null;
      const projects = (db.prepare('SELECT slug, name FROM projects').all() as { slug: string; name: string }[])
        .map((p) => ({ name: p.name, needles: projectNeedles(p) }));
      return slackItem(r, loadIdentity(), projectsMentioned(`${r.text} ${r.channel ?? ''}`, projects));
    }
    case 'ai_usage_wins': {
      // The filename regex doubles as the path-traversal guard.
      const m = key.match(AI_USAGE_LOG_FILE_RE);
      if (!m) return null;
      try {
        return aiWinItem(key, m[1], fs.readFileSync(path.join(getAiUsageLogDir(), key), 'utf8'));
      } catch {
        return null;
      }
    }
  }
}

/**
 * Content hash of an item, so an edited record invalidates cached scores too. A rollup's
 * text grows with every capture tick, so hashing it would throw away every cached score
 * whose range includes today; it is fingerprinted by identity and start instead. A new
 * project or repo still changes the set, and "Rescore all" picks up a grown rollup.
 */
export function itemFingerprint(i: EvidenceItem): string {
  const content = i.store === 'rollup' ? i.date : `${i.date}\u0000${i.text}`;
  return createHash('sha256').update(`${i.ref}\u0000${content}`).digest('hex').slice(0, 16);
}
