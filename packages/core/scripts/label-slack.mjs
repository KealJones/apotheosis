#!/usr/bin/env node
// Terminal labeling queue for the Slack detector eval. Local only: message text is read from
// your database at run time and never written anywhere. Only `dedupe_hash -> label` goes into
// test/evals/slack-labels.json. Rules for each label: test/evals/LABELING.md.
//
//   pnpm --filter @apotheosis/core build
//   node packages/core/scripts/label-slack.mjs <queue> [--limit N]
//
// Queues:
//   promise    My messages for promise_heldout_v2: prefilter survivors (mid-confidence first) plus
//              soft-promise phrasings the prefilter misses. Scoring uses the local model and the
//              eval's classification cache (APOTHEOSIS_OLLAMA_MODEL picks the model).
//   inbound    Messages addressed to me, for the inbound set.
//   dropped    Conversations whose last message is someone else's and I never replied (inbound set).
//   resolution Open loops already labeled, with what came after, for the resolution set.
//   relabel    Search labeled messages by text and change a label: --find "substring"
//
// Keys are shown per queue. u = undo the last label, q = quit (progress is saved after every label).
import { DatabaseSync } from 'node:sqlite';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as readline from 'readline';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, '..', 'dist', 'commitments', 'detectors');
const M = await import(path.join(dist, 'slackMessages.js'));
const { classifyOutbound } = await import(path.join(dist, 'slackScan.js'));

const LABELS_FILE = path.join(here, '..', 'test', 'evals', 'slack-labels.json');
const CACHE_FILE = path.join(os.tmpdir(), 'apotheosis-slack-eval-cache.json');
const SINCE = Math.floor(Date.parse('2026-07-01T00:00:00Z') / 1000);

const args = process.argv.slice(2);
const queue = args[0];
const flag = (name) => { const i = args.indexOf(name); return i === -1 ? undefined : args[i + 1]; };
const limit = Number(flag('--limit') ?? 200);

const labels = JSON.parse(fs.readFileSync(LABELS_FILE, 'utf8'));
for (const set of ['promise_heldout_v2', 'resolution', 'skip']) labels[set] ??= {};
const save = () => fs.writeFileSync(LABELS_FILE, JSON.stringify(labels, null, 1) + '\n');
const labeledAnywhere = (h) => Object.values(labels).some((set) => h in set);

const dataDir = process.env.DATA_DIR ?? path.join(os.homedir(), 'Library', 'Application Support', 'apotheosis');
const db = new DatabaseSync(path.join(dataDir, 'apotheosis.db'), { readOnly: true });
const id = M.loadIdentity();
const all = M.loadMessages(db, SINCE, id);
const mine = all.filter((m) => m.fromMe);
const byHash = new Map(all.map((m) => [m.dedupe_hash, m]));

const flat = (t, n = 300) => { const s = t.replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n)}…` : s; };
const when = (m) => new Date(m.sentAt * 1000).toISOString().slice(0, 16).replace('T', ' ');
const line = (m) => `  ${when(m)} ${m.fromMe ? 'ME  ' : 'THEM'} ${flat(m.who, 24).padEnd(24)} ${flat(m.text, 220)}`;
const where = (m) => (m.kind === 'channel' ? `#${m.channel ?? '?'}` : `${m.kind} ${m.channel ?? '?'}`);

function fileCache() {
  const data = fs.existsSync(CACHE_FILE) ? JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')) : {};
  return { get: (k) => data[k], set: (k, v) => { data[k] = v; fs.writeFileSync(CACHE_FILE, JSON.stringify(data)); } };
}

// Soft-promise phrasings the regex prefilter doesn't catch yet, so the queue can measure that gap.
const SOFT = /\b(gonna (start|look|try|take|do|check|ask)|i can take a look|we can (jump|hop) on|let me (check|see|ask|look))\b/i;

async function promiseItems() {
  const pool = mine.filter((m) => !labeledAnywhere(m.dedupe_hash));
  const survivors = pool.filter(M.promisePrefilter);
  process.stdout.write(`Scoring ${survivors.length} prefilter survivors (cached after the first run)...\n`);
  const scored = new Map((await classifyOutbound({ id, all, mine }, survivors, { cache: fileCache() })).map((x) => [x.m.dedupe_hash, x.c.confidence]));
  const mid = (c) => (c !== undefined && c >= 0.3 && c <= 0.7 ? 0 : 1);
  const ranked = survivors.sort((a, b) => mid(scored.get(a.dedupe_hash)) - mid(scored.get(b.dedupe_hash)) || b.sentAt - a.sentAt);
  const misses = pool.filter((m) => !M.promisePrefilter(m) && SOFT.test(m.text));
  return [...ranked, ...misses];
}

function inboundItems() {
  const spots = M.threadsWithMe(all);
  return all.filter((m) => !m.fromMe && !labeledAnywhere(m.dedupe_hash) && M.inboundPrefilter(m, id, spots)).reverse();
}

function droppedItems() {
  const groups = new Map();
  for (const m of all) { const k = M.groupKey(m); (groups.get(k) ?? groups.set(k, []).get(k)).push(m); }
  return [...groups.values()]
    .filter((g) => !g.at(-1).fromMe && (g.some((m) => m.fromMe) || g[0].kind !== 'channel'))
    .map((g) => g.at(-1))
    .filter((m) => !labeledAnywhere(m.dedupe_hash))
    .reverse();
}

function resolutionItems() {
  const open = [];
  for (const [h, v] of Object.entries(labels.promise_heldout_v2)) if (v === 'promise' || v === 'follow_up') open.push(h);
  for (const set of ['promise', 'promise_heldout']) for (const [h, v] of Object.entries(labels[set] ?? {})) if (v === true) open.push(h);
  for (const [h, v] of Object.entries(labels.inbound ?? {})) if (v.ask || v.question) open.push(h);
  return [...new Set(open)].filter((h) => !(h in labels.resolution) && byHash.has(h)).map((h) => byHash.get(h));
}

const QUEUES = {
  promise: { items: promiseItems, keys: { p: 'promise', f: 'follow_up', n: 'none' }, apply: (h, v) => (labels.promise_heldout_v2[h] = v), unset: (h) => delete labels.promise_heldout_v2[h] },
  inbound: { items: inboundItems, keys: { a: 'ask', k: 'question', b: 'both', n: 'none' }, apply: setInbound, unset: (h) => delete labels.inbound[h] },
  dropped: { items: droppedItems, keys: { a: 'ask', k: 'question', b: 'both', n: 'none' }, apply: setInbound, unset: (h) => delete labels.inbound[h] },
  resolution: { items: resolutionItems, keys: { r: 'resolved', o: 'open' }, apply: (h, v) => (labels.resolution[h] = v), unset: (h) => delete labels.resolution[h], after: true },
};
function setInbound(h, v) { labels.inbound[h] = { ask: v === 'ask' || v === 'both', question: v === 'question' || v === 'both' }; }

function show(m, n, total, q) {
  console.clear();
  console.log(`[${queue} ${n}/${total}] ${where(m)}  (labels: test/evals/LABELING.md)\n`);
  for (const p of M.priorContext(m, all, 3)) console.log(line(p));
  console.log(`\n> ${when(m)} ${m.fromMe ? 'ME' : flat(m.who, 40)}:\n  ${flat(m.text, 1200)}\n`);
  if (q.after) {
    const later = all.filter((x) => M.groupKey(x) === M.groupKey(m) && x.sentAt > m.sentAt).slice(0, 6);
    console.log(later.length ? 'After:' : 'After: (nothing captured in this conversation)');
    for (const x of later) console.log(line(x));
    console.log('');
  }
  const keys = Object.entries(q.keys).map(([k, v]) => `${k}=${v}`).join('  ');
  console.log(`${keys}  s=skip (bad data)  u=undo  q=quit`);
}

function key() {
  return new Promise((resolve) => process.stdin.once('keypress', (_s, k) => resolve(k?.ctrl && k.name === 'c' ? 'q' : k?.name ?? '')));
}

async function relabel() {
  const find = flag('--find');
  if (!find) throw new Error('relabel needs --find "substring"');
  const hits = [];
  for (const [set, entries] of Object.entries(labels)) for (const [h, v] of Object.entries(entries)) {
    const m = byHash.get(h);
    if (m && m.text.toLowerCase().includes(find.toLowerCase())) hits.push({ set, h, v, m });
  }
  for (const { set, h, v, m } of hits) console.log(`${set}  ${h.slice(0, 12)}  ${JSON.stringify(v)}  ${flat(m.text, 120)}`);
  console.log(hits.length ? '\nEdit with: --set <set> --hash <prefix> --value <json>' : 'No labeled message matches.');
  const set = flag('--set'), prefix = flag('--hash'), value = flag('--value');
  if (set && prefix && value) {
    const hit = hits.find((x) => x.set === set && x.h.startsWith(prefix));
    if (!hit) throw new Error('no match for that set and hash prefix');
    labels[set][hit.h] = JSON.parse(value);
    save();
    console.log(`Set ${set}[${hit.h.slice(0, 12)}] = ${value}`);
  }
}

async function main() {
  if (queue === 'relabel') return relabel();
  const q = QUEUES[queue];
  if (!q) throw new Error(`usage: label-slack.mjs <${[...Object.keys(QUEUES), 'relabel'].join('|')}> [--limit N]`);
  const items = (await q.items()).slice(0, limit);
  if (items.length === 0) return console.log('Nothing left to label in this queue.');

  readline.emitKeypressEvents(process.stdin);
  process.stdin.setRawMode?.(true);
  const history = [];
  for (let i = 0; i < items.length; ) {
    const m = items[i];
    show(m, i + 1, items.length, q);
    const k = await key();
    if (k === 'q') break;
    if (k === 'u' && history.length) {
      const prev = history.pop();
      prev.skip ? delete labels.skip[prev.h] : q.unset(prev.h);
      save();
      i--;
      continue;
    }
    if (k === 's') { labels.skip[m.dedupe_hash] = true; history.push({ h: m.dedupe_hash, skip: true }); save(); i++; continue; }
    const v = q.keys[k];
    if (!v) continue;
    q.apply(m.dedupe_hash, v);
    history.push({ h: m.dedupe_hash });
    save();
    i++;
  }
  process.stdin.setRawMode?.(false);
  console.log(`\nSaved ${history.length} label(s) to ${path.relative(process.cwd(), LABELS_FILE)} (hashes only).`);
  process.exit(0);
}

await main();
