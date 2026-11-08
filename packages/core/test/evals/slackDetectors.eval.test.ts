/**
 * Precision/recall of the Slack detectors against YOUR real captured messages and a real
 * local model. Skipped unless APOTHEOSIS_SLACK_EVAL=1 (needs the real DB and Ollama).
 *
 *   APOTHEOSIS_SLACK_EVAL=1 APOTHEOSIS_OLLAMA_MODEL=gemma4:e4b \
 *     pnpm --filter @apotheosis/core exec vitest run test/evals/slackDetectors.eval.test.ts
 *
 * Add APOTHEOSIS_SLACK_EVAL_SAVE=1 to write baselines/<model>.json (scores only, no text).
 * Every run prints its delta against the saved baseline for the same model, and a threshold
 * sweep computed from the cached confidences (no extra model calls).
 * Label definitions: LABELING.md. Labeling tool: scripts/label-slack.mjs.
 *
 * slack-labels.json holds hand labels keyed by dedupe_hash only (sha256 of the permalink),
 * so no message text lives in the repo; the text is joined from the local DB at run time.
 * Sets (all sent by/to me, Aug 2026 unless noted):
 *   promise          100 of my messages: every promise-prefilter survivor + random others,
 *                    so prefilter recall is measured too. Prompts were iterated against this.
 *   promise_heldout  60 of my July messages, labeled but NOT looked at while tuning, to
 *                    check the iteration didn't just overfit `promise`.
 *   inbound          messages to me: random inbound-prefilter survivors, others, and the
 *                    last message of conversations I dropped.
 *   promise_heldout_v2  prefilter-ENRICHED (not random), labeled promise / follow_up / none.
 *                    Frozen: don't read its errors while tuning prompts.
 *   resolution       open loops from the sets above, labeled resolved / open from later replies.
 *   skip             bad data (wrong sender, debris), excluded from every set.
 *
 * The DB is opened read-only (SQLite-enforced). Classifications are memoized in a temp
 * file with the same cache keys the detectors use, so re-runs after a no-op are instant
 * and a PROMPT_VERSION bump re-classifies everything.
 */
import { describe, it, afterAll } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { MIN_CONFIDENCE, PROMPT_VERSION } from '../../src/commitments/detectors/slackClassify.js';
import { classifyInbound, classifyOutbound, type Classified, type Scan } from '../../src/commitments/detectors/slackScan.js';
import { laterReplyFromMe, loadIdentity, loadMessages, promisePrefilter } from '../../src/commitments/detectors/slackMessages.js';
import { waitsOnMe } from '../../src/commitments/detectors/slackUnanswered.js';
import type { DetectorCache } from '../../src/commitments/types.js';
import { getOllamaModel } from '../../src/llm/ollama.js';
import labels from './slack-labels.json';

const ENABLED = process.env.APOTHEOSIS_SLACK_EVAL === '1';
const SINCE = Math.floor(Date.parse('2026-07-01T00:00:00Z') / 1000);

function fileCache(file: string): DetectorCache {
  const data: Record<string, string> = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  return {
    get: (k) => data[k],
    set: (k, v) => {
      data[k] = v;
      fs.writeFileSync(file, JSON.stringify(data));
    },
  };
}

interface Score { tp: number; fp: number; fn: number; tn: number; precision: number; recall: number }
function score(truth: Map<string, boolean>, predicted: Set<string>): Score {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const [h, t] of truth) {
    const p = predicted.has(h);
    if (t && p) tp++; else if (!t && p) fp++; else if (t && !p) fn++; else tn++;
  }
  return { tp, fp, fn, tn, precision: tp / Math.max(1, tp + fp), recall: tp / Math.max(1, tp + fn) };
}

const THRESHOLDS = [0.4, 0.5, 0.55, 0.6, 0.7];
type Flag = 'is_commitment' | 'expects_reply';
/** Same rule as accepted(), at any threshold. */
const passes = (x: Classified | undefined, flag: Flag, t: number) =>
  !!x && x.c[flag] === true && x.c.confidence >= t && x.c.quote !== '';

interface SetResult extends Score { sweep: Record<string, { precision: number; recall: number }> }
interface Baseline { model: string; prompt_version: string; min_confidence: number; saved_at: string; sets: Record<string, SetResult> }

const MODEL = process.env.APOTHEOSIS_OLLAMA_MODEL ?? getOllamaModel();
const BASELINE_DIR = path.join(__dirname, 'baselines');
const baselineFile = path.join(BASELINE_DIR, `${MODEL.replace(/[^a-z0-9.-]/gi, '_')}.json`);
const baseline: Baseline | null = fs.existsSync(baselineFile) ? JSON.parse(fs.readFileSync(baselineFile, 'utf8')) : null;
const results: Record<string, SetResult> = {};

describe.skipIf(!ENABLED)('slack detectors eval (real data, real model)', () => {
  const dataDir = process.env.DATA_DIR ?? path.join(os.homedir(), 'Library', 'Application Support', 'apotheosis');
  const db = ENABLED ? new DatabaseSync(path.join(dataDir, 'apotheosis.db'), { readOnly: true }) : null;
  const cache = fileCache(path.join(os.tmpdir(), 'apotheosis-slack-eval-cache.json'));
  const skip = new Set(Object.keys((labels as Record<string, object>).skip ?? {}));

  function scan(): Scan {
    const id = loadIdentity();
    const all = loadMessages(db!, SINCE, id);
    return { id, all, mine: all.filter((m) => m.fromMe) };
  }

  // Vitest hides console output of passing tests; keep a file copy of the numbers.
  const reportFile = path.join(os.tmpdir(), 'apotheosis-slack-eval-report.txt');
  const log = (line: string) => {
    console.log(line);
    fs.appendFileSync(reportFile, line + '\n');
  };

  afterAll(() => {
    if (process.env.APOTHEOSIS_SLACK_EVAL_SAVE !== '1' || Object.keys(results).length === 0) return;
    fs.mkdirSync(BASELINE_DIR, { recursive: true });
    const out: Baseline = { model: MODEL, prompt_version: PROMPT_VERSION, min_confidence: MIN_CONFIDENCE, saved_at: new Date().toISOString().slice(0, 10), sets: results };
    fs.writeFileSync(baselineFile, JSON.stringify(out, null, 2) + '\n');
    log(`\nSaved baseline ${path.relative(process.cwd(), baselineFile)}`);
  });

  /** Scores a set at MIN_CONFIDENCE, sweeps thresholds, prints errors and the baseline delta. */
  function report(name: string, note: string, truth: Map<string, boolean>, got: Map<string, Classified>, flag: Flag, text: (h: string) => string, eligible: (h: string) => boolean = () => true) {
    const predictedAt = (t: number) => new Set([...truth.keys()].filter((h) => eligible(h) && passes(got.get(h), flag, t)));
    const sc = score(truth, predictedAt(MIN_CONFIDENCE));
    const sweep: SetResult['sweep'] = {};
    for (const t of THRESHOLDS) { const s = score(truth, predictedAt(t)); sweep[t] = { precision: s.precision, recall: s.recall }; }
    results[name] = { ...sc, sweep };

    log(`\n== ${name}${note ? ` [${note}]` : ''} (prompt ${PROMPT_VERSION}, min_conf ${MIN_CONFIDENCE}, model ${MODEL})`);
    log(`   precision ${sc.precision.toFixed(3)}  recall ${sc.recall.toFixed(3)}  tp ${sc.tp} fp ${sc.fp} fn ${sc.fn} tn ${sc.tn}`);
    const base = baseline?.sets[name];
    if (base) log(`   vs baseline ${baseline!.saved_at}: precision ${(sc.precision - base.precision >= 0 ? '+' : '')}${(sc.precision - base.precision).toFixed(3)}  recall ${(sc.recall - base.recall >= 0 ? '+' : '')}${(sc.recall - base.recall).toFixed(3)}`);
    log(`   sweep ${THRESHOLDS.map((t) => `${t}: P ${sweep[t].precision.toFixed(2)} R ${sweep[t].recall.toFixed(2)}`).join(' | ')}`);
    const predicted = predictedAt(MIN_CONFIDENCE);
    for (const [h, t] of truth) {
      if (t === predicted.has(h)) continue;
      const c = got.get(h)?.c;
      log(`   ${t ? 'FN' : 'FP'} ${c ? `conf=${c.confidence} quote="${c.quote}" title="${c.title}"` : '(not classified: prefilter rejected or model call failed)'} :: ${text(h).replace(/\s+/g, ' ').slice(0, 140)}`);
    }
    return sc;
  }

  function present(set: Record<string, unknown>, byHash: Map<string, unknown>) {
    const entries = Object.entries(set).filter(([h]) => !skip.has(h));
    const missing = entries.filter(([h]) => !byHash.has(h)).length;
    if (missing) log(`   WARNING ${missing} labeled messages are no longer in the database (retention?); left out`);
    return entries.filter(([h]) => byHash.has(h));
  }

  it.each(['promise', 'promise_heldout', 'promise_heldout_v2'] as const)('slack_%s', { timeout: 4 * 3600_000 }, async (set_) => {
    const raw = (labels as Record<string, Record<string, boolean | string>>)[set_] ?? {};
    if (Object.keys(raw).length === 0) return log(`\n== slack_${set_}: no labels yet (scripts/label-slack.mjs promise)`);
    const s = scan();
    const byHash = new Map(s.all.map((m) => [m.dedupe_hash, m]));
    const entries = present(raw, byHash);
    // v2 labels are promise / follow_up / none; only promise is a positive.
    const truth = new Map(entries.map(([h, v]) => [h, v === true || v === 'promise']));
    const set = [...truth.keys()].map((h) => byHash.get(h)!);
    const got = new Map((await classifyOutbound(s, set, { cache })).map((x) => [x.m.dedupe_hash, x]));
    const failed = set.filter((m) => promisePrefilter(m) && !got.has(m.dedupe_hash)).length;
    if (failed) log(`   WARNING ${failed} prefilter survivors failed to classify (timeout/bad JSON); re-run to retry`);
    const sc = report(`slack_${set_}`, set_ === 'promise_heldout_v2' ? 'prefilter-enriched, frozen' : '', truth, got, 'is_commitment', (h) => byHash.get(h)!.text);
    const prefilterFn = [...truth].filter(([h, t]) => t && !promisePrefilter(byHash.get(h)!)).length;
    log(`   prefilter dropped ${prefilterFn} of ${sc.tp + sc.fn} true promises`);
    if (set_ === 'promise_heldout_v2') {
      const fu = entries.filter(([, v]) => v === 'follow_up').map(([h]) => h);
      log(`   follow_up: ${fu.length} labeled, ${fu.filter((h) => passes(got.get(h), 'is_commitment', MIN_CONFIDENCE)).length} flagged as promises`);
    }
  });

  it('slack_ask + slack_unanswered', { timeout: 4 * 3600_000 }, async () => {
    const s = scan();
    const byHash = new Map(s.all.map((m) => [m.dedupe_hash, m]));
    const entries = present(labels.inbound, byHash) as Array<[string, { ask: boolean; question: boolean }]>;
    const set = entries.map(([h]) => byHash.get(h)!);
    const got = new Map((await classifyInbound(s, set, { cache })).map((x) => [x.m.dedupe_hash, x]));
    const text = (h: string) => byHash.get(h)!.text;

    report('slack_ask', '', new Map(entries.map(([h, l]) => [h, l.ask])), got, 'is_commitment', text);

    // Unanswered truth = labeled "question for me" AND no later reply from me. The reply
    // check is the same deterministic code the detector uses, so this measures the classifier.
    const unanswered = (h: string) => !laterReplyFromMe(byHash.get(h)!, s.mine);
    const qEntries = entries.filter(([h]) => unanswered(h));
    report(`slack_unanswered`, `${qEntries.length} of ${entries.length} have no later reply from me`, new Map(qEntries.map(([h, l]) => [h, l.question])), got, 'expects_reply', text,
      (h) => got.has(h) && waitsOnMe(got.get(h)!, s.id));
  });

  it('slack_resolution', () => {
    const raw = (labels as Record<string, Record<string, string>>).resolution ?? {};
    if (Object.keys(raw).length === 0) return log('\n== slack_resolution: no labels yet (scripts/label-slack.mjs resolution)');
    const s = scan();
    const byHash = new Map(s.all.map((m) => [m.dedupe_hash, m]));
    const entries = present(raw, byHash);
    // What the detectors do today: asks and questions close when I reply later in the
    // conversation (laterReplyFromMe); my own promises never auto-close (no reconcile).
    const mineSet = new Set(s.mine.map((m) => m.dedupe_hash));
    const autoResolved = (h: string) => !mineSet.has(h) && laterReplyFromMe(byHash.get(h)!, s.mine) !== null;
    for (const [label, pick] of [['promises (mine)', (h: string) => mineSet.has(h)], ['asks to me', (h: string) => !mineSet.has(h)]] as const) {
      const sub = entries.filter(([h]) => pick(h));
      const truth = new Map(sub.map(([h, v]) => [h, v === 'resolved']));
      const sc = score(truth, new Set(sub.filter(([h]) => autoResolved(h)).map(([h]) => h)));
      results[`slack_resolution_${label.split(' ')[0]}`] = { ...sc, sweep: {} };
      log(`\n== slack_resolution: ${label} ("resolved" is the positive class)`);
      log(`   precision ${sc.precision.toFixed(3)}  recall ${sc.recall.toFixed(3)}  tp ${sc.tp} fp ${sc.fp} fn ${sc.fn} tn ${sc.tn}`);
    }
  });
});
