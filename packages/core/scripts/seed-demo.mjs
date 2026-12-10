#!/usr/bin/env node
// Fills a brand-new data directory with invented demo data (fictional engineer
// "Jordan Rivera" at the fictional "Acme Widgets") so the dashboard can be
// screenshotted for the README. Nothing here comes from a real data dir.
//
// Usage: node packages/core/scripts/seed-demo.mjs <empty-dir>
// Then:  DATA_DIR=<empty-dir> pnpm --filter @apotheosis/web dev
// Requires `pnpm --filter @apotheosis/core build` first (imports the compiled dist).
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const target = process.argv[2];
if (!target) {
  console.error('usage: node packages/core/scripts/seed-demo.mjs <empty-dir>');
  process.exit(1);
}
const dir = path.resolve(target);
const realDir = path.join(os.homedir(), 'Library', 'Application Support', 'apotheosis');
if (dir === realDir || dir.startsWith(realDir + path.sep)) {
  console.error(`refusing to seed the real data dir: ${dir}`);
  process.exit(1);
}
if (fs.existsSync(path.join(dir, 'apotheosis.db'))) {
  console.error(`refusing to run: ${dir} already contains apotheosis.db`);
  process.exit(1);
}
process.env.DATA_DIR = dir;

const { getDb, transaction, logStandup } = await import('../dist/index.js');
const db = getDb();

// ---------- helpers ----------
let seed = 20261210;
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
const now = Math.floor(Date.now() / 1000);
const H = 3600;
const D = 86400;
const MIN = 60;

const localDate = (unix) => {
  const d = new Date(unix * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

const ins = {
  sample: db.prepare(`
    INSERT INTO samples (taken_at, app_bundle, app_name, window_title, url, screenshot_path, ocr_text, active_seconds, is_evidence, document_path)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
  event: db.prepare(`
    INSERT INTO context_events (taken_at, event_type, app_bundle, app_name, window_title, url, document_path, previous_app_bundle, detail)
    VALUES (?, 'app_switch', ?, ?, ?, ?, ?, ?, NULL)`),
};

// ---------- scenes: what the demo engineer is doing ----------
const APPS = {
  code: { bundle: 'com.microsoft.VSCode', name: 'Code' },
  chrome: { bundle: 'com.google.Chrome', name: 'Google Chrome' },
  slack: { bundle: 'com.tinyspeck.slackmacgap', name: 'Slack' },
  term: { bundle: 'com.apple.Terminal', name: 'Terminal' },
  figma: { bundle: 'com.figma.Desktop', name: 'Figma' },
};

const scenes = {
  code: () => {
    const f = pick(['Button.tsx', 'DateInput.tsx', 'useMigration.ts', 'Table.test.tsx', 'theme.ts', 'MigrationBanner.tsx']);
    return {
      app: APPS.code,
      title: `widget-ui - ${f}`,
      doc: `/Users/jordan/code/widget-ui/src/${f}`,
      ocr: pick([
        `export function ${f.split('.')[0]}() { return null }`,
        `// WID-142: migrate to v3 tokens\nconst spacing = tokens.space[2];`,
        `describe('${f.split('.')[0]}', () => { it('renders', () => {}) })`,
      ]),
    };
  },
  pr: () => {
    const n = pick([311, 312, 318, 320]);
    return {
      app: APPS.chrome,
      title: `Migrate Button to v3 tokens by priyas - Pull Request #${n} - acme-widgets/widget-ui`,
      url: `https://github.com/acme-widgets/widget-ui/pull/${n}`,
      ocr: `Files changed 12  +340 -128  Review requested from jordan-rivera  Conversation  Commits`,
    };
  },
  jira: () => {
    const t = pick(['WID-142', 'WID-151', 'PLAT-88', 'WID-160']);
    return {
      app: APPS.chrome,
      title: `[${t}] Widget v3 migration - Jira`,
      url: `https://acme.atlassian.net/browse/${t}`,
      ocr: `${t}  In Progress  Assignee: Jordan Rivera  Epic: Widget v3  Story points 5`,
    };
  },
  wiki: () => ({
    app: APPS.chrome,
    title: 'Widget v3 Plan - Engineering - Confluence',
    url: 'https://acme.atlassian.net/wiki/spaces/ENG/pages/1234/Widget+v3+Plan',
    ocr: 'Widget v3 Plan  Milestones  M1 tokens  M2 inputs  M3 tables  Owners',
  }),
  slack: () => ({
    app: APPS.slack,
    title: pick(['widget-eng (Channel) - Acme Widgets - Slack', 'Priya Shah (DM) - Acme Widgets - Slack', 'plat-help (Channel) - Acme Widgets - Slack']),
    ocr: pick(['Priya Shah: can you take a look at #311 when you get a sec?', 'Sam Okafor: migration sheet is up, add your rows', 'Dana Lee: shipping the banner copy today']),
  }),
  term: () => ({
    app: APPS.term,
    title: pick(['widget-ui - zsh', 'widget-ui - pnpm test', 'widget-ui - pnpm build']),
    ocr: pick(['$ pnpm test --watch\nTests: 142 passed', '$ git status\nOn branch wid-142-button-tokens', '$ pnpm build\nbuilt in 8.4s']),
  }),
  figma: () => ({
    app: APPS.figma,
    title: pick(['Widget v3 - Date inputs - Figma', 'Widget v3 - Tokens - Figma']),
    ocr: 'Date input states: default hover focus error disabled',
  }),
  meet: (title) => ({
    app: APPS.chrome,
    title: `${title} - Google Meet`,
    url: 'https://meet.google.com/abc-defg-hij',
    ocr: 'Priya Shah  Sam Okafor  Dana Lee  You  Present  Chat',
  }),
};

const rolling = (names) => () => scenes[pick(names)]();

function genSamples(start, end, stepMin, stepMax, plan, lunch) {
  // plan: array of [untilUnix, sceneFn]; picks the first entry whose until >= t
  let t = start;
  let prev = null;
  let n = 0;
  while (t < end) {
    if (lunch && t >= lunch[0] && t < lunch[1]) {
      t = lunch[1];
      continue;
    }
    const [, fn] = plan.find(([until]) => t <= until) ?? plan[plan.length - 1];
    const s = fn();
    const stepS = (stepMin + rnd() * (stepMax - stepMin)) * MIN;
    const active = Math.max(30, Math.min(Math.round(stepS), 150));
    ins.sample.run(
      t, s.app.bundle, s.app.name, s.title, s.url ?? null,
      `/demo/screenshots/${localDate(t)}/${t}.jpg`, s.ocr ?? null, active,
      rnd() < 0.02 ? 1 : 0, s.doc ?? null,
    );
    if (prev && prev !== s.app.bundle) ins.event.run(t, s.app.bundle, s.app.name, s.title, s.url ?? null, s.doc ?? null, prev);
    prev = s.app.bundle;
    n++;
    t += Math.round(stepS);
  }
  return n;
}

// ---------- meetings (defined first: samples must line up with the Meet call) ----------
const planning = { start: now - 4 * H, end: now - 4 * H + 35 * MIN };
const meetingDefs = [
  { start: planning.start, end: planning.end, title: 'Widget v3 planning', ext: 'abc-defg-hij' },
  { start: now - 1 * D - 4 * H, end: now - 1 * D - 4 * H + 25 * MIN, title: 'Design review: date inputs', ext: 'jkl-mnop-qrs' },
  { start: now - 2 * D - 5 * H, end: now - 2 * D - 5 * H + 30 * MIN, title: '1:1 Jordan / Priya', ext: 'tuv-wxyz-abc' },
  { start: now - 2 * D - 7 * H, end: now - 2 * D - 7 * H + 15 * MIN, title: 'Team standup', ext: 'def-ghij-klm' },
];

// ---------- samples ----------
const lunch = [now - 6 * H, now - 5 * H];
const todayPlan = [
  [now - 9 * H, rolling(['slack', 'jira', 'wiki'])],
  [now - 7 * H, rolling(['code', 'code', 'term', 'pr'])],
  [now - 4 * H - 2 * MIN, rolling(['code', 'term', 'pr', 'slack', 'jira'])],
  [planning.end, () => scenes.meet('Widget v3 planning')],
  [now - 2 * H, rolling(['slack', 'pr', 'jira', 'wiki'])],
  [now - 1 * H, rolling(['figma', 'code', 'figma'])],
  [now, rolling(['code', 'code', 'term', 'pr', 'slack'])],
];
let sampleCount = 0;
transaction(db, () => {
  sampleCount += genSamples(now - 10 * H, now - 2 * MIN, 1, 3, todayPlan, lunch);
  // earlier days: lighter, 5-8 minute cadence over ~6.5 working hours
  for (let d = 1; d <= 5; d++) {
    const dayStart = now - d * D - 3 * H;
    const plan = [
      [dayStart + 2 * H, rolling(['slack', 'jira', 'wiki', 'pr'])],
      [dayStart + 5 * H, rolling(['code', 'code', 'term', 'pr'])],
      [dayStart + 7 * H, rolling(['code', 'figma', 'slack', 'term'])],
    ];
    sampleCount += genSamples(dayStart, dayStart + 6.5 * H, 5, 8, plan, [dayStart + 3.5 * H, dayStart + 4.25 * H]);
  }
});

// ---------- tool_usage (AI leverage) ----------
const tools = [
  ['tool', 'todo_list'], ['tool', 'todo_list'], ['tool', 'standup_draft'], ['tool', 'summarize_window'],
  ['tool', 'get_meeting'], ['tool', 'recent_activity'], ['tool', 'slack_search'], ['tool', 'todo_resolve'],
  ['skill', 'standup'], ['skill', 'today'], ['skill', 'follow-ups'], ['skill', 'whats-next'],
];
let usageCount = 0;
transaction(db, () => {
  const stmt = db.prepare('INSERT INTO tool_usage (called_at, kind, name, args_summary, duration_ms) VALUES (?, ?, ?, ?, ?)');
  for (let d = 0; d < 10; d++) {
    const calls = 4 + Math.floor(rnd() * 12);
    for (let i = 0; i < calls; i++) {
      const [kind, name] = pick(tools);
      stmt.run(now - d * D - Math.floor(rnd() * 8 * H), kind, name, null, 80 + Math.floor(rnd() * 1800));
      usageCount++;
    }
  }
});

// ---------- projects, links, ideas ----------
const projects = [
  ['wid-142', 'Widget v3 migration', 'Move widget-ui off legacy tokens and inputs to the v3 component set, in milestones.', 'active'],
  ['widget-ui', 'widget-ui library', 'Day-to-day work in the shared React component library.', 'active'],
  ['plat-88', 'Platform: build cache', 'Speed up CI by sharing a remote build cache across the widget repos.', 'active'],
  ['wid-130', 'Accessibility audit', 'Keyboard and screen reader pass over form controls.', 'paused'],
];
transaction(db, () => {
  const p = db.prepare('INSERT INTO projects (slug, name, description, status, created_at) VALUES (?, ?, ?, ?, ?)');
  projects.forEach((r, i) => p.run(...r, now - (30 + i * 9) * D));
  const l = db.prepare('INSERT OR IGNORE INTO project_links (project_id, kind, external_id, created_at) VALUES (?, ?, ?, ?)');
  const evidence = db.prepare('SELECT id FROM samples WHERE is_evidence = 1 LIMIT 6').all();
  evidence.forEach((r, i) => l.run(1 + (i % 3), 'sample', String(r.id), now - i * H));
  l.run(1, 'jira', 'WID-142', now - 20 * D);
  l.run(1, 'github', 'acme-widgets/widget-ui#311', now - 6 * D);
  l.run(3, 'jira', 'PLAT-88', now - 12 * D);
  const i = db.prepare('INSERT INTO ideas (body, source, created_at) VALUES (?, ?, ?)');
  i.run('Codemod for the Button prop renames, would save the other teams a week', 'manual', now - 2 * D);
  i.run('Visual regression snapshots for date inputs before the v3 swap', 'meeting', now - 1 * D);
  i.run('Write a short "how we split a migration" doc once v3 lands', 'manual', now - 3 * H);
  i.run('Try the remote cache on the docs site build too', 'manual', now - 6 * D);
});

// ---------- standups ----------
const wd = [];
for (let d = 0; wd.length < 5; d++) {
  const dt = new Date((now - d * D) * 1000);
  if (dt.getDay() !== 0 && dt.getDay() !== 6) wd.push({ date: localDate(now - d * D), unix: now - d * D });
}
wd.reverse();
const J = (k) => `[${k}](https://acme.atlassian.net/browse/${k})`;
const PR = (n) => `[#${n}](https://github.com/acme-widgets/widget-ui/pull/${n})`;
const standupText = [
  {
    y: `- Finished the token mapping for ${J('WID-142')}\n- Reviewed ${PR(305)} from Sam`,
    t: `- Start the Button swap in ${PR(311)}\n- Pair with Priya on the date input spec`,
    b: 'None',
  },
  {
    y: `- Opened ${PR(311)} (Button to v3 tokens)\n- Triaged flaky Table test, ${J('WID-151')}`,
    t: `- Address review comments on ${PR(311)}\n- Draft milestones for the v3 migration`,
    b: `- Waiting on design for disabled state, ${J('WID-160')}`,
  },
  {
    y: `- Addressed review comments on ${PR(311)}\n- Wrote the v3 migration outline in [Widget v3 Plan](https://acme.atlassian.net/wiki/spaces/ENG/pages/1234/Widget+v3+Plan)`,
    t: `- Review ${PR(312)} and ${PR(318)}\n- Build cache spike for ${J('PLAT-88')}`,
    b: 'None',
  },
  {
    y: `- Reviewed ${PR(312)} and ${PR(318)}\n- Build cache spike: 40% faster cold CI, notes in ${J('PLAT-88')}`,
    t: `- Design review for date inputs\n- Start ${J('WID-160')} once the disabled state lands`,
    b: `- ${PR(320)} needs a second reviewer`,
  },
  {
    y: `- Design review on date inputs, agreed on the focus ring\n- Landed ${PR(311)}`,
    t: `- Widget v3 planning, split the migration into milestones\n- Put milestones in the sheet\n- Clear the review backlog`,
    b: 'None',
  },
];
wd.forEach((w, i) => {
  logStandup({ date: w.date, yesterday: standupText[i].y, today: standupText[i].t, blockers: standupText[i].b });
  db.prepare('UPDATE standups SET generated_at = ? WHERE date = ?').run(w.unix - 4 * H + i, w.date);
});

// ---------- meetings + segments ----------
const people = [
  { name: 'Priya Shah', email: 'priya.shah@acme-widgets.example' },
  { name: 'Sam Okafor', email: 'sam.okafor@acme-widgets.example' },
  { name: 'Dana Lee', email: 'dana.lee@acme-widgets.example' },
  { name: 'Jordan Rivera', email: 'jordan.rivera@acme-widgets.example' },
];
const insMeeting = db.prepare(`
  INSERT INTO meetings (started_at, ended_at, platform, external_id, title, url, transcript_status, summary, summary_model, summary_generated_at, action_items, participants)
  VALUES (?, ?, 'meet', ?, ?, ?, 'done', ?, ?, ?, ?, ?)`);
const insSeg = db.prepare('INSERT INTO meeting_segments (meeting_id, started_ms, ended_ms, channel, speaker, text) VALUES (?, ?, ?, ?, ?, ?)');

const planningDialogue = [
  ['them', 'Priya Shah', "Okay, let's get started. Main thing today is how we split the v3 migration so it is not one giant PR."],
  ['them', 'Sam Okafor', 'Agreed. The last attempt was 80 files and nobody could review it.'],
  ['me', null, "Yeah, I looked at the token mapping yesterday. I think there are three natural chunks: tokens, inputs, then tables."],
  ['them', 'Priya Shah', 'Tokens first makes sense, everything else depends on it.'],
  ['me', null, 'Right. And tokens is mostly mechanical, so I would say we can land it behind the existing theme without any visual change.'],
  ['them', 'Dana Lee', 'Do we need a feature flag for that, or is it safe to just ship?'],
  ['me', null, "I think it is safe if the snapshot tests stay green. I would not add a flag for milestone one."],
  ['them', 'Sam Okafor', 'What about inputs? The date input is the scary one.'],
  ['me', null, 'It is. Design review is tomorrow for the focus ring, so I would hold the date input until that is settled.'],
  ['them', 'Priya Shah', 'So milestone two is text, select, checkbox. Date input becomes its own milestone.'],
  ['me', null, 'That works for me. Date inputs as milestone three, tables as four.'],
  ['them', 'Dana Lee', 'Tables have the sticky header thing. That could be a rabbit hole.'],
  ['them', 'Sam Okafor', 'Yeah, I would timebox it. If sticky headers take more than two days, punt and ship without.'],
  ['me', null, "Fair. I will write that down as a risk on the plan page."],
  ['them', 'Priya Shah', 'Can we get rough dates on each milestone? Leadership keeps asking.'],
  ['me', null, "I would rather not guess dates in this meeting. Let me size each one and I will put estimates in the sheet."],
  ['them', 'Priya Shah', 'Sure, when could you have that?'],
  ['me', null, "I'll have milestones in the sheet by Friday."],
  ['them', 'Priya Shah', 'Great, thank you.'],
  ['them', 'Dana Lee', 'Related, can we talk about the review backlog? I have three PRs sitting for over a week.'],
  ['them', 'Sam Okafor', 'Mine too. Number 318 has been open since last Monday.'],
  ['me', null, 'I have 311 merged now, and I know I owe a review on 312. I can look at that today.'],
  ['them', 'Priya Shah', 'Should we set a review SLA? Something like one business day for first response?'],
  ['them', 'Dana Lee', 'One day feels tight with the migration work going on.'],
  ['me', null, "Maybe two days for first response, and anything touching the migration gets a same-day look?"],
  ['them', 'Sam Okafor', "I like that. Migration PRs are blocking each other anyway."],
  ['them', 'Priya Shah', "Okay let's try it for two weeks and see. Dana, can you post it in the channel?"],
  ['them', 'Dana Lee', 'Will do.'],
  ['them', 'Sam Okafor', 'Jordan, could you also take a look at the codemod idea you mentioned? It would help the other teams.'],
  ['me', null, 'Yeah, maybe, I could look at it after milestone one. I do not want to promise it before I see how big it is.'],
  ['them', 'Sam Okafor', 'No rush. Just flagging it.'],
  ['them', 'Priya Shah', 'One more thing. Build cache work for PLAT-88, where is that at?'],
  ['me', null, 'The spike is done. Cold CI is about forty percent faster in my test. I wrote it up in the ticket.'],
  ['them', 'Priya Shah', 'Nice. Is it ready for the platform team to look at?'],
  ['me', null, 'Almost. I want to rerun it on a second repo so the number is not a fluke.'],
  ['them', 'Dana Lee', 'Makes sense. Who owns the cache server long term?'],
  ['me', null, 'I do not know yet. That is probably a question for the platform folks.'],
  ['them', 'Sam Okafor', 'I can ask in plat-help and get back to you.'],
  ['them', 'Priya Shah', 'Okay. Back to the plan page, who is updating the wiki with the milestone structure?'],
  ['me', null, 'I can do the structure, then everyone adds owners.'],
  ['them', 'Dana Lee', 'I will add the design dependencies, mostly the disabled state and focus ring.'],
  ['them', 'Sam Okafor', 'Do we need QA involved earlier this time?'],
  ['them', 'Priya Shah', 'Yes, I would loop them in before milestone two so they can build a checklist.'],
  ['me', null, 'Should I invite them to the next planning, or just send them the doc?'],
  ['them', 'Priya Shah', 'Doc first, then invite if they have questions.'],
  ['them', 'Dana Lee', "Also heads up, the disabled state design might slip to next week."],
  ['me', null, 'That is okay, it only blocks the input milestone. I will start with tokens.'],
  ['them', 'Sam Okafor', 'Can you send me the token mapping so I can sanity check it?'],
  ['me', null, "Sure, I'll send it over after this."],
  ['them', 'Priya Shah', 'Great. Any risks we have not talked about?'],
  ['them', 'Dana Lee', 'Third party consumers pinned to the old Button props.'],
  ['me', null, 'Good catch. That is where the codemod would earn its keep. I will note it on the plan page.'],
  ['them', 'Sam Okafor', 'We should also announce the milestones in widget-eng so people are not surprised.'],
  ['them', 'Priya Shah', 'I can write that announcement once the sheet is up.'],
  ['me', null, 'That works, it will be there Friday.'],
  ['them', 'Priya Shah', "Alright, I think we have what we need. Recap: three plus one milestones, review SLA trial, Jordan's sheet by Friday."],
  ['them', 'Dana Lee', 'And I post the SLA.'],
  ['them', 'Sam Okafor', 'And I ask platform about the cache owner.'],
  ['me', null, 'Sounds right. Thanks everyone.'],
  ['them', 'Priya Shah', 'Thanks, talk soon.'],
];
const shortDialogue = {
  'Design review: date inputs': [
    ['them', 'Dana Lee', 'Here is the focus ring, two pixel offset with the brand blue.'],
    ['me', null, 'Does it hold up on the dark surface? The contrast looked low in the prototype.'],
    ['them', 'Dana Lee', 'Good point, I will test the dark variant.'],
    ['me', null, 'Then I think we are good to build against the light one.'],
  ],
  '1:1 Jordan / Priya': [
    ['them', 'Priya Shah', 'How are you feeling about the migration load?'],
    ['me', null, 'Okay, the review backlog is the part eating my time.'],
    ['them', 'Priya Shah', "Let's raise that at planning."],
  ],
  'Team standup': [
    ['me', null, 'Yesterday I opened the Button PR, today I am addressing comments.'],
    ['them', 'Sam Okafor', 'I am on the Table test flake.'],
  ],
};

const planningReport = {
  tldr: "The team agreed to split the Widget v3 migration into four milestones (tokens, basic inputs, date input, tables) instead of one large PR. They also trialed a two-day review SLA for the backlog. Jordan committed to putting sized milestones in the planning sheet by Friday.",
  topics: ['Widget v3 migration milestones', 'Review backlog and a review SLA', 'Build cache spike (PLAT-88)', 'Risks: sticky table headers, third-party consumers'],
  decisions: [
    'Split the migration into tokens, basic inputs, date input, and tables',
    'No feature flag for the tokens milestone if snapshot tests stay green',
    'Timebox sticky table headers to two days, then ship without',
    'Trial a two-day first-response review SLA for two weeks, same day for migration PRs',
  ],
  action_items: [
    { text: 'Put sized milestones in the planning sheet', owner: 'me', due_hint: 'by Friday', counterparty: 'Priya Shah', confidence: 0.92, quote: "I'll have milestones in the sheet by Friday." },
    { text: 'Review PR #312', owner: 'me', due_hint: 'today', counterparty: 'Sam Okafor', confidence: 0.8, quote: 'I know I owe a review on 312. I can look at that today.' },
    { text: 'Send Sam the token mapping', owner: 'me', due_hint: 'today', counterparty: 'Sam Okafor', confidence: 0.85, quote: "I'll send it over after this." },
    { text: 'Post the review SLA in the channel', owner: 'them', counterparty: 'Dana Lee', confidence: 0.9, quote: 'Will do.' },
    { text: 'Ask platform who owns the build cache server', owner: 'them', counterparty: 'Sam Okafor', confidence: 0.8, quote: 'I can ask in plat-help and get back to you.' },
    { text: 'Look at a codemod for the Button prop renames', owner: 'me', counterparty: 'Sam Okafor', confidence: 0.3, quote: 'maybe, I could look at it after milestone one' },
  ],
  asks_of_me: [
    { text: 'Decide whether QA gets an invite to the next planning or just the doc', owner: 'me', counterparty: 'Priya Shah', confidence: 0.6, quote: 'Doc first, then invite if they have questions.' },
    { text: 'Check the codemod idea for third-party consumers pinned to old Button props', owner: 'me', counterparty: 'Dana Lee', confidence: 0.55, quote: 'Third party consumers pinned to the old Button props.' },
  ],
  open_questions: ['Who owns the build cache server long term?', 'Will the disabled-state design land in time for the input milestone?'],
  my_contributions: [
    'Proposed the tokens, inputs, tables split and the no-flag approach for milestone one',
    'Suggested the two-day review SLA with a same-day lane for migration PRs',
    'Reported a 40 percent cold CI improvement from the PLAT-88 build cache spike',
  ],
  links: [
    { kind: 'jira', ref: 'WID-142', title: 'Widget v3 migration', url: 'https://acme.atlassian.net/browse/WID-142', status: 'In Progress', why: 'The epic the milestones hang off', verified: true },
    { kind: 'jira', ref: 'PLAT-88', title: 'Build cache for widget repos', url: 'https://acme.atlassian.net/browse/PLAT-88', status: 'In Review', why: 'Spike results discussed, owner question open', verified: true },
    { kind: 'jira', ref: 'WID-160', title: 'Disabled state for inputs', url: 'https://acme.atlassian.net/browse/WID-160', status: 'Blocked', why: 'Design dependency for the input milestone', verified: true },
    { kind: 'github', ref: 'acme-widgets/widget-ui#312', title: 'Migrate Checkbox to v3 tokens', url: 'https://github.com/acme-widgets/widget-ui/pull/312', status: 'open', why: 'Jordan owes a review', verified: true },
    { kind: 'github', ref: 'acme-widgets/widget-ui#318', title: 'Table header refactor', url: 'https://github.com/acme-widgets/widget-ui/pull/318', status: 'open', why: 'Open since last Monday, part of the backlog', verified: true },
    { kind: 'doc', ref: 'Widget v3 Plan', title: 'Widget v3 Plan', url: 'https://acme.atlassian.net/wiki/spaces/ENG/pages/1234/Widget+v3+Plan', status: 'draft', why: 'Where the milestone structure and risks get written down', verified: true },
  ],
  coaching: [
    {
      quote: "I'll have milestones in the sheet by Friday.",
      what_happened: 'You agreed to a Friday date without sizing the work first, while also owing PR reviews and the PLAT-88 follow-up.',
      better: 'Say what the date depends on: "I can have rough sizes by Friday, firm estimates Monday once the date input design is settled."',
    },
    {
      quote: 'Yeah, maybe, I could look at it after milestone one.',
      what_happened: 'You hedged on the codemod, which was a good call, but did not say what you would need to decide.',
      better: 'Offer a concrete next step: "I will spend an hour sizing it after milestone one and tell you then whether it is worth it."',
    },
    {
      quote: 'I would rather not guess dates in this meeting. Let me size each one first.',
      what_happened: 'You pushed back on guessing dates in the room and proposed sizing first. That kept the team from committing to numbers nobody had checked.',
      better: 'Keep doing this, and add the follow-up date when you say it so the pushback does not read as open-ended.',
    },
  ],
};

const designReport = {
  tldr: 'Reviewed the date input focus ring and states. The light variant is approved; the dark variant needs a contrast check before build.',
  topics: ['Date input focus ring', 'Dark surface contrast'],
  decisions: ['Build against the light focus ring now'],
  action_items: [
    { text: 'Test dark variant contrast for the focus ring', owner: 'them', counterparty: 'Dana Lee', confidence: 0.85, quote: 'I will test the dark variant.' },
  ],
  open_questions: ['Does the two pixel offset hold up on dark surfaces?'],
  my_contributions: ['Flagged the dark surface contrast risk'],
};

const meetingIds = [];
transaction(db, () => {
  meetingDefs.forEach((m, idx) => {
    const isPlanning = idx === 0;
    const report = isPlanning ? planningReport : idx === 1 ? designReport : null;
    const dialogue = isPlanning ? planningDialogue : shortDialogue[m.title];
    const info = insMeeting.run(
      m.start, m.end, m.ext, m.title, `https://meet.google.com/${m.ext}`,
      report ? JSON.stringify(report) : null,
      report ? 'claude-opus' : null,
      report ? m.end + 4 * MIN : null,
      report ? JSON.stringify(report.action_items) : null,
      JSON.stringify(people),
    );
    const id = Number(info.lastInsertRowid);
    meetingIds.push(id);
    const total = (m.end - m.start) * 1000;
    dialogue.forEach(([channel, speaker, text], i) => {
      const startMs = Math.floor((i / dialogue.length) * total);
      const endMs = Math.floor(((i + 0.9) / dialogue.length) * total);
      insSeg.run(id, startMs, endMs, channel, speaker, text);
    });
  });
});

// ---------- commitments ----------
const [mPlan] = meetingIds;
const cm = db.prepare(`
  INSERT INTO commitments (detected_at, committed_at, source, source_ref, title, detail, counterparty, due_hint, confidence, status, resolved_at, resolved_by, resolution_note, last_activity_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
const open = (ago, source, ref, title, detail, who, due, conf) =>
  cm.run(now - ago, now - ago, source, ref, title, detail, who, due, conf, 'open', null, null, null, now - Math.min(ago, 2 * H));
const done = (ago, source, ref, title, detail, who, due, conf, note) =>
  cm.run(now - ago, now - ago, source, ref, title, detail, who, due, conf, 'done', now - ago / 3, 'user', note, now - ago / 3);

transaction(db, () => {
  open(3.4 * H, 'meeting', `meeting:${mPlan}:milestones`, 'Put sized milestones in the planning sheet', 'Promised in Widget v3 planning: split into tokens, inputs, date input, tables with rough sizes.', 'Priya Shah', 'by Friday', 0.92);
  open(3.4 * H, 'meeting', `meeting:${mPlan}:tokenmap`, 'Send Sam the token mapping', 'Sam wants to sanity check the v3 token mapping.', 'Sam Okafor', 'today', 0.85);
  open(2 * D, 'github_review_requested', 'https://github.com/acme-widgets/widget-ui/pull/312#round=1', 'Review PR #312: Migrate Checkbox to v3 tokens', 'Requested by Sam Okafor, open for 2 days.', 'Sam Okafor', 'today', 0.88);
  open(5 * D, 'github_review_requested', 'https://github.com/acme-widgets/widget-ui/pull/318#round=1', 'Review PR #318: Table header refactor', 'Open since last Monday, Dana is waiting.', 'Dana Lee', null, 0.8);
  open(1 * D, 'slack_promise', 'demo-slack-promise-01', 'Share the build cache numbers with platform', 'Said in #plat-help: "I will post the before and after timings once the second repo run finishes."', 'Platform team', 'this week', 0.74);
  open(6 * H, 'slack_ask', 'demo-slack-ask-01', 'Answer Priya about the date input disabled state', 'Priya asked in a DM whether the disabled state needs a tooltip.', 'Priya Shah', null, 0.7);
  open(2 * D, 'standup', `standup:${wd[2].date}#1`, 'Draft milestones for the v3 migration', 'Carried over from standup, in progress.', null, null, 0.66);
  open(3 * D, 'manual', 'demo-manual-01', 'Write up how to opt out of the v3 token rollout for third-party consumers', null, null, 'next week', 0.9);
  open(4 * H, 'meeting', `meeting:${mPlan}:codemod`, 'Maybe look at a Button codemod', 'Hedged in planning: "maybe, I could look at it after milestone one."', 'Sam Okafor', null, 0.3);
  open(1 * D, 'slack_promise', 'demo-slack-promise-02', 'Maybe revisit the flaky Table test after the migration', 'Offhand comment in #widget-eng.', null, null, 0.35);
  done(4 * D, 'github_review_requested', 'https://github.com/acme-widgets/widget-ui/pull/305#round=1', 'Review PR #305: Switch icon sizes to tokens', null, 'Sam Okafor', null, 0.85, 'Approved and merged');
  done(3 * D, 'manual', 'demo-manual-02', 'Add WID-151 repro steps to the ticket', null, null, null, 0.9, 'Added');
});

// ---------- slack digest-ish messages (for mentions / inbox panels) ----------
transaction(db, () => {
  const s = db.prepare(`
    INSERT INTO slack_messages (captured_at, channel, sender, text, date_bucket, time_label, permalink, dedupe_hash)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  const msgs = [
    [2.5 * H, 'widget-eng', 'Priya Shah', 'Jordan, can you take a look at #312 when you get a sec?', 'demo-msg-01'],
    [6 * H, 'Priya Shah', 'Priya Shah', 'Does the disabled state need a tooltip? Asking before I finalize the spec.', 'demo-slack-ask-01'],
    [1 * D, 'plat-help', 'Jordan Rivera', 'I will post the before and after timings once the second repo run finishes.', 'demo-slack-promise-01'],
    [1 * D + 2 * H, 'widget-eng', 'Sam Okafor', 'Migration sheet is up, add your rows when you can', 'demo-msg-02'],
    [3 * H, 'widget-eng', 'Dana Lee', 'Review SLA trial starts Monday, details in the thread', 'demo-msg-03'],
  ];
  msgs.forEach(([ago, ch, sender, text, hash], i) => {
    s.run(now - ago, ch, sender, text, localDate(now - ago), null, `https://acme-widgets.slack.com/archives/C0DEMO${i}/p17000000000${i}`, hash);
  });
});

// ---------- report ----------
const tables = ['samples', 'context_events', 'tool_usage', 'projects', 'project_links', 'ideas', 'standups', 'standup_items', 'commitments', 'meetings', 'meeting_segments', 'slack_messages'];
console.log(`Seeded demo data into ${dir}`);
for (const t of tables) console.log(`  ${t}: ${db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n}`);
console.log(`Start the dashboard with DATA_DIR=${dir}`);
