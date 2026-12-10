import "server-only";

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

import {
  generate,
  getDataDir,
  getReadOnlyDb,
  getSummarizeWindow,
  getTodoList,
  listStandups,
  meetingWorkRefs,
  modelProvider,
  parseJsonObject,
  readableSegments,
  readUserConfig,
  runClaude,
  type MeetingLink,
} from "@/lib/data";

export interface CopilotSegment {
  id: number;
  started_ms: number;
  ended_ms: number;
  channel: "me" | "them";
  /** Caption rows carry the speaker's name; speech-to-text rows don't. */
  speaker: string | null;
  text: string;
  source: "asr" | "captions";
}

export interface CopilotMeeting {
  id: number;
  title: string | null;
  started_at: number;
  ended_at: number | null;
}

export type CopilotMode = "assist" | "advocate";

export type SuggestionKind =
  // assist
  | "suggest" | "decline" | "estimate" | "clarify" | "promise" | "recall"
  // advocate
  | "objection" | "question" | "opening" | "positive" | "steer";

export interface CopilotSuggestion {
  /** What the other person said that this answers, quoted short. */
  heard: string;
  kind: SuggestionKind;
  /** One or two sentences to say next, in the user's voice. */
  say: string;
  /** Terse supporting notes: evidence, workload math, what to watch for. */
  evidence: string[];
  /** Optional follow-up question. */
  ask?: string;
}

/**
 * The live meeting if one is recording, else the most recent one, with its whole transcript:
 * Meet captions when there are any, else speech-to-text with echo filtered on every read (a mic
 * line can only be judged against the other side's nearby lines, and the capture daemon only
 * deletes echo once the meeting ends).
 */
export function liveMeeting(): { meeting: CopilotMeeting | null; segments: CopilotSegment[] } {
  const db = getReadOnlyDb();
  const meeting = db
    .prepare(
      `SELECT id, title, started_at, ended_at FROM meetings
       ORDER BY (ended_at IS NULL) DESC, started_at DESC LIMIT 1`
    )
    .get() as CopilotMeeting | undefined;
  if (!meeting) return { meeting: null, segments: [] };
  const segments = db
    .prepare(
      `SELECT id, started_ms, ended_ms, channel, speaker, text, source FROM meeting_segments
       WHERE meeting_id = ? ORDER BY started_ms, id`
    )
    .all(meeting.id) as unknown as CopilotSegment[];
  return { meeting, segments: readableSegments(segments) };
}

function briefPath(): string {
  const configured = readUserConfig().copilot?.brief_path;
  if (!configured) return path.join(getDataDir(), "copilot-brief.md");
  return configured.startsWith("~/") ? path.join(homedir(), configured.slice(2)) : configured;
}

const DEV_APPS = /^(Code|Cursor|Terminal|iTerm2|Ghostty|Xcode|Claude|Warp|Zed)$/i;
const RECENT_WORK_TTL_MS = 5 * 60 * 1000;
let recentWorkCache: { at: number; text: string } | null = null;

/**
 * What the user has on their plate and has been doing, from the tracker: open to-dos, the
 * last week of logged standups, and today's work blocks. Window titles only, never OCR text, and only
 * blocks that match the user's work_patterns or a dev app, so personal windows stay out.
 * Cached briefly since every suggestion call needs it.
 */
function recentWork(): string {
  if (recentWorkCache && Date.now() - recentWorkCache.at < RECENT_WORK_TTL_MS) return recentWorkCache.text;

  const standups = listStandups({ limit: 5 }).standups.map(
    (s) => `### Standup ${s.date}\nYesterday:\n${s.yesterday ?? ""}\nToday:\n${s.today ?? ""}${s.blockers ? `\nBlockers:\n${s.blockers}` : ""}`
  );

  const patterns = (readUserConfig().work_patterns ?? []).map((p) => new RegExp(p, "i"));
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const window = getSummarizeWindow({ since: midnight.toISOString(), until: new Date().toISOString() });
  const blocks = "blocks" in window ? window.blocks : [];
  const seen = new Set<string>();
  const today = blocks
    .filter((b) => b.duration_min >= 2)
    .filter((b) => DEV_APPS.test(b.app_name ?? "") || patterns.some((p) => p.test(`${b.window_title ?? ""} ${b.url ?? ""}`)))
    .map((b) => {
      const time = new Date(b.start).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
      const refs = [...(b.metadata?.jira_tickets ?? []), ...(b.metadata?.pr_urls ?? [])].join(", ");
      return `- ${time} ${b.app_name}: ${b.window_title ?? ""} (${b.duration_min}m)${refs ? ` [${refs}]` : ""}`;
    })
    .filter((line) => {
      const key = line.replace(/^- \S+ \S+ /, "").replace(/\(\d+m\).*/, "");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(-40);

  const todos = getTodoList({ limit: 15 }).todos.map(
    (t) => `- ${t.title}${t.due_hint ? ` (due ${t.due_hint})` : ""}${t.counterparty ? ` for ${t.counterparty}` : ""}, open ${t.age_days}d`
  );
  const text = `### Open to-dos\n${todos.join("\n") || "- none"}\n\n${standups.join("\n\n")}\n\n### Today so far (tracked work windows)\n${today.join("\n") || "- nothing tracked yet"}`;
  recentWorkCache = { at: Date.now(), text };
  return text;
}

function steeringBlock(steering: string[]): string {
  return steering.length ? `<user_instructions>\n${steering.map((s) => `- ${s}`).join("\n")}\n</user_instructions>\n\n` : "";
}

/**
 * System-prompt context for the copilot's tool-using chat: the user's standing instructions,
 * the brief (advocate mode only), recent work and the live transcript.
 */
export function copilotContext(transcript: string, mode: CopilotMode = "assist", steering: string[] = []): string {
  const brief = mode === "advocate" ? `<brief>\n${loadBrief().text ?? "(no brief)"}\n</brief>\n\n` : "";
  return `${steeringBlock(steering)}${brief}<recent_work>\n${recentWork()}\n</recent_work>\n\n<transcript>\n${transcript || "(nothing yet)"}\n</transcript>`;
}

export function loadBrief(): { path: string; text: string | null } {
  const p = briefPath();
  return { path: p, text: existsSync(p) ? readFileSync(p, "utf8") : null };
}

/** Default: on the user's side, helpful, no agenda. */
const ASSIST_SYSTEM = `You are a live meeting assistant. The user reads your output on a second screen while talking, so every line must be glanceable. You are on their side and helpful, never pushy: no agenda of your own.

You get the user's recent work from a personal activity tracker (open to-dos with due hints, the last week of standups, today's tracked work windows) and the latest transcript. Lines marked THEM are the other people; ME is the user. Speech-to-text is imperfect: read for intent.

Look at what was just said and help with the next moment, choosing one kind:
- "suggest": a good thing to say next (an answer, a useful point, a question that moves things along).
- "decline": THEM asked for something the user should push back on, negotiate or decline (scope creep, unclear ownership, a date that collides with their open to-dos). Give a polite line that protects their time.
- "estimate": THEM asked how long something takes or when it can be done. Give a realistic range from their open to-dos and recent work, and the line to say.
- "clarify": something is vague (who owns it, what done means, by when). Give the clarifying question.
- "promise": the user just committed to something. Note it plainly ("Goes on Today after the call: ..."), with the due hint if one was said, and flag it if it looks unrealistic.
- "recall": THEM asked about the user's work and the tracker has the answer. Give the facts.

Rules:
- Return {"skip": true} often: when nothing needs help, when someone is mid-story, or when the user is handling it fine.
- Follow the user's standing instructions in <user_instructions> over everything else here (topics to drop, topics to focus on).
- Never invent facts, numbers, names, tickets or dates. Only use what is in the tracker data or the transcript.
- "say" is at most 2 short sentences in plain first person, casual-professional. Never use em-dashes.
- "evidence" is 0 to 3 terse bullets.
- When the transcript ends with "USER WANTS A SUGGESTION", always answer (no skip) with the most useful thing for right now.

Reply with ONLY a JSON object, no prose, no code fence:
{"heard": "...", "kind": "suggest|decline|estimate|clarify|promise|recall", "say": "...", "evidence": ["..."], "ask": "..."}
or {"skip": true}`;

/** Opt-in: a career conversation where the user wants to make a case, from their brief. */
const ADVOCATE_SYSTEM = `You are a live meeting copilot. The user is in a career conversation (for example a review or promotion discussion) and reads your output on a second screen while talking, so every line must be glanceable.

You get the user's private brief (their evidence, the rubric, likely objections, and what not to claim), their recent work from a personal activity tracker (the last week of logged standups and today's tracked work windows, most recent first), and the latest transcript. Lines marked THEM are the other person; ME is the user. Speech-to-text is imperfect: read for intent.

Find what THEM most recently said that the user should respond to: a criticism, a "not yet", a vague gap, a question, or an opening to make an ask. Then give the user one strong response grounded ONLY in the brief.

The user is awkward about raising serious topics and these talks tend to drift into small talk or end at a vague deflection. So you also steer:
- If the conversation is drifting (family, weekend, small talk, unrelated work chat) and the user's main topic from the brief has not been raised yet or has been dropped, return kind "steer" with a warm, natural bridge line that acknowledges what was just said and pivots to the topic. Be more insistent the later it is in the meeting.
- If THEM deflects with something vague and non-committal ("we'll get you a project", "keep doing what you're doing", "let's revisit"), treat it as an objection and push for specifics: what, who owns it, by when, and what result counts.
- If THEM is mid-story, or the user has just pivoted and THEM is engaging with it, return {"skip": true}.

Rules:
- Never invent facts, numbers, quotes, PRs or names. Only use evidence that appears in the brief or recent work.
- Questions about current or recent work ("what are you working on", "how's X going") are answered from recent work, not the brief. The brief's projects may be months old. If the brief has nothing relevant, say so in "say" and give a clarifying question in "ask".
- Respect the brief's list of claims not to make.
- Calm, curious, specific. No defensiveness, no ultimatums. Concede real gaps briefly, then redirect to evidence or to "what specifically, by when".
- "say" is at most 2 short sentences in plain first person, casual-professional. Never use em-dashes.
- "evidence" is 1 to 3 terse bullets the user can cite.
- Follow the user's standing instructions in <user_instructions> over everything else here.
- If nothing new needs a response (the user is mid-answer, or it was already handled), return {"skip": true}.
- When the transcript ends with "USER WANTS A STEER", always return kind "steer" with the best pivot line for right now.

Reply with ONLY a JSON object, no prose, no code fence:
{"heard": "...", "kind": "objection|question|opening|positive|steer", "say": "...", "evidence": ["..."], "ask": "..."}
or {"skip": true}`;


export class CopilotError extends Error {}

/**
 * One model call (local or Claude, per model_provider): transcript window and tracker data in,
 * a single suggestion (or null to skip) out. Advocate mode adds the brief.
 */
export async function suggest(
  transcript: string,
  opts: { mode?: CopilotMode; steering?: string[] } = {}
): Promise<CopilotSuggestion | null> {
  const mode = opts.mode ?? "assist";
  let brief = "";
  if (mode === "advocate") {
    const b = loadBrief();
    if (!b.text) throw new CopilotError(`No brief found at ${b.path}. Set copilot.brief_path in user-config.json.`);
    brief = `<brief>\n${b.text}\n</brief>\n\n`;
  }
  const text = await generate(
    [
      { role: "system", content: mode === "advocate" ? ADVOCATE_SYSTEM : ASSIST_SYSTEM },
      {
        role: "user",
        content: `${steeringBlock(opts.steering ?? [])}${brief}<recent_work>\n${recentWork()}\n</recent_work>\n\n<transcript>\n${transcript}\n</transcript>`,
      },
    ],
    { format: "json", think: false, temperature: 0.3, tier: "fast", timeoutMs: 60_000 }
  );
  return parseSuggestion(text);
}

const KINDS = new Set<SuggestionKind>([
  "suggest", "decline", "estimate", "clarify", "promise", "recall",
  "objection", "question", "opening", "positive", "steer",
]);

function parseSuggestion(text: string): CopilotSuggestion | null {
  const parsed = parseJsonObject(text);
  if (parsed.skip || typeof parsed.say !== "string" || !parsed.say.trim()) return null;
  const kind = String(parsed.kind) as SuggestionKind;
  return {
    heard: typeof parsed.heard === "string" ? parsed.heard : "",
    kind: KINDS.has(kind) ? kind : "suggest",
    say: parsed.say,
    evidence: Array.isArray(parsed.evidence) ? parsed.evidence.map(String) : [],
    ask: typeof parsed.ask === "string" && parsed.ask.trim() ? parsed.ask : undefined,
  };
}

// ── Related work and research ────────────────────────────────────────────────

export interface ResearchCard {
  /** The gap that triggered it, quoted short. */
  question: string;
  /** Markdown: what has been done, what is open, milestones. */
  answer: string;
  links: MeetingLink[];
}

/** Phrases that mean "I don't know the state of this": worth looking up for the user. */
const GAP =
  /\b(no idea (what|where|how|if)|not sure (what|where|how|if|who)|(don'?t|do not) know (what|where|how|if|who)|haven'?t (looked|seen|checked)|what'?s the status|where are we (on|with)|who'?s (working on|doing))\b/i;

export function isGapLine(text: string): boolean {
  return GAP.test(text);
}

const LINKS_SYSTEM = `You support a user live during a work meeting by finding the work being discussed. You get the recent transcript (ME is the user, THEM is everyone else; speech-to-text is imperfect), work references pattern-matched from the transcript and their screen, links already shown (do not repeat them), and lines where someone admitted not knowing something.

Use read-only lookups (Jira, Confluence, GitHub, Google Drive, Apotheosis) to:
1. Confirm new references that matter to the discussion, and find the ticket, epic, board, page or PR for work discussed by name only.
2. For each knowledge gap line, research it: what has been done, what is open, who is on it, milestones. Search Jira and Confluence by project name.

Be fast: at most about 8 tool calls. Only include links you confirmed in a lookup result. For a Jira issue, use the browse URL of the site the lookup came from. Never use em-dashes.

Reply with ONLY this JSON object, no prose, no code fence:
{"links": [{"kind": "jira|github|doc|other", "ref": "...", "title": "...", "url": "https://...", "status": "...", "why": "one line"}],
 "research": [{"question": "the gap, quoted short", "answer": "markdown, 3-8 terse bullets", "links": [same shape]}]}`;

function toLinks(v: unknown): MeetingLink[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((l): l is Record<string, unknown> => Boolean(l) && typeof l === "object")
    .filter((l) => /^https?:\/\//.test(String(l.url ?? "")))
    .map((l) => ({
      kind: (["jira", "github", "doc", "other"].includes(String(l.kind)) ? l.kind : "other") as MeetingLink["kind"],
      ref: String(l.ref ?? l.url),
      title: String(l.title ?? l.ref ?? l.url),
      url: String(l.url),
      status: typeof l.status === "string" ? l.status : undefined,
      why: typeof l.why === "string" ? l.why : "",
      verified: true,
    }));
}

/** Pattern-matched refs as unverified links: what the local provider can offer. */
function unverified(refs: ReturnType<typeof meetingWorkRefs>): MeetingLink[] {
  return [
    ...refs.jira.map((k) => ({ kind: "jira" as const, ref: k, title: k, url: "", why: "Seen during the meeting", verified: false })),
    ...[...refs.github, ...refs.docs].map((u) => ({
      kind: (u.includes("github.com") ? "github" : "doc") as MeetingLink["kind"],
      ref: u,
      title: u,
      url: u,
      why: "Seen during the meeting",
      verified: false,
    })),
  ];
}

/**
 * New related links (and research cards for knowledge gaps) for the live meeting. `known` is
 * every ref and URL the client already shows. Lookups need Claude; on the local provider this
 * returns unverified pattern matches only, and makes no model call.
 */
export async function relatedWork(
  meetingId: number,
  opts: { known: string[]; gaps: string[]; transcriptTail: string; signal?: AbortSignal }
): Promise<{ links: MeetingLink[]; research: ResearchCard[]; needsClaude: boolean }> {
  const refs = meetingWorkRefs(meetingId);
  const known = new Set(opts.known);
  if (modelProvider() === "local") {
    return { links: unverified(refs).filter((l) => !known.has(l.ref)), research: [], needsClaude: true };
  }
  const fresh = [...refs.jira, ...refs.github, ...refs.docs].filter((r) => !known.has(r));
  if (fresh.length === 0 && opts.gaps.length === 0) return { links: [], research: [], needsClaude: false };

  const prompt = [
    `<new_refs>\n${fresh.map((r) => `- ${r}`).join("\n") || "- none"}\n</new_refs>`,
    `<already_shown>\n${opts.known.map((r) => `- ${r}`).join("\n") || "- none"}\n</already_shown>`,
    `<knowledge_gaps>\n${opts.gaps.map((g) => `- ${g}`).join("\n") || "- none"}\n</knowledge_gaps>`,
    `<transcript>\n${opts.transcriptTail}\n</transcript>`,
  ].join("\n\n");
  const text = await runClaude({
    system: LINKS_SYSTEM,
    prompt,
    model: opts.gaps.length ? "opus" : "sonnet",
    lookups: true,
    maxTurns: 12,
    timeoutMs: 180_000,
    signal: opts.signal,
  });
  const parsed = parseJsonObject(text);
  const links = toLinks(parsed.links);
  // Refs the model looked at but didn't return still count as seen: the client sends them back
  // in `known`, so they aren't sent again every call.
  const seen = fresh.filter((r) => !links.some((l) => l.ref === r || l.url === r));
  const research = (Array.isArray(parsed.research) ? parsed.research : [])
    .filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === "object" && typeof r.answer === "string")
    .map((r) => ({ question: String(r.question ?? ""), answer: String(r.answer), links: toLinks(r.links) }));
  return {
    links: [...links, ...unverified(refs).filter((l) => seen.includes(l.ref)).map((l) => ({ ...l, why: "Seen during the meeting, not confirmed" }))],
    research,
    needsClaude: false,
  };
}
