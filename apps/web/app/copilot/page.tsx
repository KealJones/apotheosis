"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ExternalLink, Loader2, Mic, MicOff, Sparkles, X } from "lucide-react";
import type { MeetingLink } from "@apotheosis/core";

import { ChatPanel } from "@/components/chat/chat-panel";
import { Markdown } from "@/components/markdown";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

interface Segment {
  id: number;
  started_ms: number;
  channel: "me" | "them";
  text: string;
}

interface Meeting {
  id: number;
  title: string | null;
  started_at: number;
  ended_at: number | null;
}

type Mode = "assist" | "advocate";

interface Suggestion {
  heard: string;
  kind: string;
  say: string;
  evidence: string[];
  ask?: string;
  at: number;
}

interface Research {
  question: string;
  answer: string;
  links: MeetingLink[];
}

const POLL_MS = 2000;
/** Ask for a card once THEM has said at least this much new... */
const MIN_NEW_WORDS = 8;
/** ...and has paused this long (they probably finished the point). */
const PAUSE_MS = 3500;
const WINDOW_SEGMENTS = 30;
/** How often the links panel looks for new work to look up while live. */
const LINKS_MS = 45_000;
const NUDGE = { assist: "USER WANTS A SUGGESTION", advocate: "USER WANTS A STEER" } as const;

const KIND_STYLE: Record<string, string> = {
  decline: "bg-red-500/15 text-red-700 dark:text-red-400",
  objection: "bg-red-500/15 text-red-700 dark:text-red-400",
  estimate: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  clarify: "bg-blue-500/15 text-blue-700 dark:text-blue-400",
  question: "bg-blue-500/15 text-blue-700 dark:text-blue-400",
  promise: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  opening: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  steer: "bg-violet-500/15 text-violet-700 dark:text-violet-400",
};

function formatWindow(all: Segment[], extra?: string, ignoreMe = false): string {
  const segments = ignoreMe ? all.filter((s) => s.channel === "them") : all;
  const last = segments[segments.length - 1];
  const lines = [`[Meeting minute ${last ? Math.floor(last.started_ms / 60000) : 0}]`];
  lines.push(...segments.slice(-WINDOW_SEGMENTS).map((s) => `${s.channel === "them" ? "THEM" : "ME"}: ${s.text}`));
  if (extra === NUDGE.assist || extra === NUDGE.advocate) lines.push(extra);
  else if (extra) lines.push(`THEM: ${extra}`);
  return lines.join("\n");
}

/** Same rule as the server's isGapLine, so the client knows when to ask for research. */
const GAP =
  /\b(no idea (what|where|how|if)|not sure (what|where|how|if|who)|(don'?t|do not) know (what|where|how|if|who)|haven'?t (looked|seen|checked)|what'?s the status|where are we (on|with)|who'?s (working on|doing))\b/i;

/** Steering chips persist per meeting, so a reload mid-call keeps them. */
function steeringKey(meetingId: number) {
  return `copilot-steering:${meetingId}`;
}

export default function CopilotPage() {
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [segments, setSegments] = useState<Segment[]>([]);
  const [brief, setBrief] = useState<{ path: string; text: string | null } | null>(null);
  const [provider, setProvider] = useState<"local" | "claude">("local");
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [links, setLinks] = useState<MeetingLink[]>([]);
  const [research, setResearch] = useState<Research[]>([]);
  const [linksBusy, setLinksBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [auto, setAuto] = useState(true);
  const [mode, setMode] = useState<Mode>("assist");
  const [steering, setSteering] = useState<string[]>([]);
  const [steerDraft, setSteerDraft] = useState("");
  const [error, setError] = useState("");
  const [manual, setManual] = useState("");
  const [ignoreMe, setIgnoreMe] = useState(false);

  // Refs mirror state the intervals read, so they never see a stale closure.
  const ignoreMeRef = useRef(false);
  const modeRef = useRef<Mode>("assist");
  const steeringRef = useRef<string[]>([]);
  const meetingIdRef = useRef<number | null>(null);
  const lastIdRef = useRef(0);
  const answeredUpToRef = useRef(0);
  const lastThemArrivalRef = useRef(0);
  const busyRef = useRef(false);
  const segmentsRef = useRef<Segment[]>([]);
  const knownRef = useRef<Set<string>>(new Set());
  const gapsDoneRef = useRef<Set<number>>(new Set());
  const linksBusyRef = useRef(false);
  const transcriptEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    modeRef.current = mode;
    steeringRef.current = steering;
    ignoreMeRef.current = ignoreMe;
  }, [mode, steering, ignoreMe]);

  const saveSteering = (next: string[]) => {
    setSteering(next);
    if (meetingIdRef.current !== null) localStorage.setItem(steeringKey(meetingIdRef.current), JSON.stringify(next));
  };

  const runSuggest = useCallback(async (extra?: string) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    answeredUpToRef.current = lastIdRef.current;
    try {
      const res = await fetch("/api/copilot/suggest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transcript: formatWindow(segmentsRef.current, extra, ignoreMeRef.current),
          mode: modeRef.current,
          steering: steeringRef.current,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      if (data.suggestion) setSuggestions((prev) => [{ ...data.suggestion, at: Date.now() }, ...prev].slice(0, 20));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, []);

  const runLinks = useCallback(async () => {
    const id = meetingIdRef.current;
    if (id === null || linksBusyRef.current) return;
    const gapSegments = segmentsRef.current.filter((s) => GAP.test(s.text) && !gapsDoneRef.current.has(s.id)).slice(-3);
    linksBusyRef.current = true;
    setLinksBusy(true);
    try {
      const res = await fetch("/api/copilot/links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          meetingId: id,
          known: [...knownRef.current],
          gaps: gapSegments.map((s) => `${s.channel === "them" ? "THEM" : "ME"}: ${s.text}`),
          transcriptTail: formatWindow(segmentsRef.current.slice(-60)),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      if (meetingIdRef.current !== id) return;
      gapSegments.forEach((s) => gapsDoneRef.current.add(s.id));
      const fresh = (data.links as MeetingLink[]).filter((l) => !knownRef.current.has(l.url || l.ref));
      for (const l of data.links as MeetingLink[]) {
        knownRef.current.add(l.ref);
        if (l.url) knownRef.current.add(l.url);
      }
      if (fresh.length) setLinks((prev) => [...fresh, ...prev]);
      if (data.research?.length) setResearch((prev) => [...data.research, ...prev]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      linksBusyRef.current = false;
      setLinksBusy(false);
    }
  }, []);

  // Poll the transcript. The server returns it whole and echo-filtered on every read.
  useEffect(() => {
    let stopped = false;
    const tick = async () => {
      try {
        const res = await fetch("/api/copilot", { cache: "no-store" });
        const data = await res.json();
        if (stopped) return;
        setBrief(data.brief);
        setProvider(data.provider);
        if (!data.meeting) return;
        if (data.meeting.id !== meetingIdRef.current) {
          meetingIdRef.current = data.meeting.id;
          answeredUpToRef.current = 0;
          knownRef.current = new Set();
          gapsDoneRef.current = new Set();
          setSuggestions([]);
          setLinks([]);
          setResearch([]);
          setSteering(JSON.parse(localStorage.getItem(steeringKey(data.meeting.id)) ?? "[]"));
        }
        setMeeting(data.meeting);
        const all: Segment[] = data.segments;
        const newest = all.length ? Math.max(...all.map((s) => s.id)) : 0;
        if (newest > lastIdRef.current) {
          if (all.some((s) => s.id > lastIdRef.current && s.channel === "them")) lastThemArrivalRef.current = Date.now();
          lastIdRef.current = newest;
        }
        segmentsRef.current = all;
        setSegments(all);
      } catch {
        // Server restarting; the next tick retries.
      }
    };
    tick();
    const id = setInterval(tick, POLL_MS);
    return () => {
      stopped = true;
      clearInterval(id);
    };
  }, []);

  const live = meeting !== null && meeting.ended_at === null;

  // Auto cards: once THEM has said enough new and paused.
  useEffect(() => {
    if (!auto || !live) return;
    const id = setInterval(() => {
      if (busyRef.current) return;
      const pending = segmentsRef.current.filter((s) => s.id > answeredUpToRef.current && s.channel === "them");
      const words = pending.reduce((n, s) => n + s.text.split(/\s+/).filter(Boolean).length, 0);
      if (words >= MIN_NEW_WORDS && Date.now() - lastThemArrivalRef.current >= PAUSE_MS) runSuggest();
    }, 1000);
    return () => clearInterval(id);
  }, [auto, live, runSuggest]);

  // Links panel: right away, then on a timer, and soon after a knowledge-gap line.
  useEffect(() => {
    if (!live) return;
    runLinks();
    const id = setInterval(runLinks, LINKS_MS);
    return () => clearInterval(id);
  }, [live, runLinks]);
  const gapCount = segments.filter((s) => GAP.test(s.text)).length;
  useEffect(() => {
    if (live && gapCount > 0) runLinks();
  }, [live, gapCount, runLinks]);

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ block: "end" });
  }, [segments.length]);

  const [latest, ...older] = suggestions;
  const title = meeting ? meeting.title ?? `Meeting ${meeting.id}` : null;

  return (
    <div className="flex flex-1 flex-col">
      <header className="sticky top-0 z-10 border-b bg-background/90 backdrop-blur">
        <div className="mx-auto flex min-h-14 w-full max-w-screen-2xl flex-wrap items-center justify-between gap-3 px-4 py-2.5 md:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <h1 className="shrink-0 text-xl font-semibold tracking-tight">Copilot</h1>
            {live ? (
              <Badge className="gap-1.5 bg-red-500/15 text-red-700 dark:text-red-400">
                <span className="size-1.5 animate-pulse rounded-full bg-current" />
                Live: {title}
              </Badge>
            ) : (
              <span className="truncate text-sm text-muted-foreground">{title ? `Not recording. Last: ${title}` : "No meetings yet"}</span>
            )}
            {busy && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Thinking" />}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-md border p-0.5" role="group" aria-label="Copilot mode">
              {(["assist", "advocate"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  className={`rounded px-2.5 py-1 text-sm capitalize transition-colors ${mode === m ? "bg-muted font-medium" : "text-muted-foreground hover:text-foreground"}`}
                  title={m === "advocate" ? "Make a case from your brief (career talks)" : "Help in the moment, no agenda"}
                >
                  {m}
                </button>
              ))}
            </div>
            <Button variant="outline" size="sm" onClick={() => setIgnoreMe((v) => !v)} title="Ignore your mic lines (when muted, or speakers echo)">
              {ignoreMe ? <MicOff className="size-4" /> : <Mic className="size-4" />}
              {ignoreMe ? "Mic ignored" : "Mic on"}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setAuto((a) => !a)}>
              Auto {auto ? "on" : "off"}
            </Button>
            <Button size="sm" disabled={busy || segments.length === 0} onClick={() => runSuggest(NUDGE[mode])}>
              <Sparkles className="size-4" />
              Suggest now
            </Button>
          </div>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-screen-2xl flex-1 flex-col gap-5 px-4 py-5 md:px-6">
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const v = steerDraft.trim();
            if (!v) return;
            saveSteering([...steering, v]);
            setSteerDraft("");
          }}
        >
          <Input
            value={steerDraft}
            onChange={(e) => setSteerDraft(e.target.value)}
            placeholder='Tell copilot... ("keep it short", "focus on sizing")'
            className="max-w-md"
          />
          {steering.map((s, i) => (
            <Badge key={i} variant="secondary" className="gap-1 py-1 pr-1 text-sm">
              {s}
              <button
                type="button"
                aria-label={`Remove "${s}"`}
                className="rounded p-0.5 hover:bg-background"
                onClick={() => saveSteering(steering.filter((_, j) => j !== i))}
              >
                <X className="size-3.5" />
              </button>
            </Badge>
          ))}
        </form>

        {error && <p className="text-sm text-destructive">{error}</p>}
        {mode === "advocate" && brief && !brief.text && (
          <p className="text-sm text-destructive">No brief at {brief.path}. Set copilot.brief_path in user-config.json.</p>
        )}

        <div className="grid flex-1 gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div className="flex min-w-0 flex-col gap-4">
            {latest ? (
              <SuggestionCard s={latest} big />
            ) : (
              <Card className="p-6 text-[0.95rem] text-muted-foreground">
                {live
                  ? "Listening. Cards show up when something needs a response. Use Suggest now any time."
                  : "Start a call and cards show up here as it goes."}
              </Card>
            )}

            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!manual.trim()) return;
                runSuggest(manual.trim());
                setManual("");
              }}
            >
              <Input value={manual} onChange={(e) => setManual(e.target.value)} placeholder="They said... (if transcription missed it)" />
              <Button type="submit" variant="outline" disabled={busy}>
                Help
              </Button>
            </form>

            {older.map((s) => (
              <SuggestionCard key={s.at} s={s} />
            ))}

            {mode === "advocate" && brief?.text && (
              <details className="rounded-lg border p-4">
                <summary className="cursor-pointer text-sm font-medium text-muted-foreground">Brief</summary>
                <Markdown text={brief.text} className="mt-3 max-h-[60vh] overflow-y-auto" />
              </details>
            )}
          </div>

          <div className="flex min-w-0 flex-col gap-4">
            <Card className="gap-3 p-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold">Related work</h2>
                {linksBusy && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Looking up" />}
              </div>
              {provider === "local" && (
                <p className="text-sm text-muted-foreground">
                  Showing references seen on screen. Set <code>model_provider</code> to &quot;claude&quot; to verify them and research
                  gaps.
                </p>
              )}
              {research.map((r, i) => (
                <div key={i} className="flex flex-col gap-2 rounded-md border bg-muted/40 p-3">
                  <p className="text-sm font-medium">Re: &ldquo;{r.question}&rdquo;</p>
                  <Markdown text={r.answer} />
                  {r.links.length > 0 && <LinkList links={r.links} />}
                </div>
              ))}
              {links.length > 0 ? (
                <LinkList links={links} />
              ) : (
                research.length === 0 && (
                  <p className="text-sm text-muted-foreground">Tickets, PRs and docs that come up in the call land here.</p>
                )
              )}
            </Card>

            <Card className="flex max-h-[55vh] min-h-72 flex-col gap-0 overflow-hidden p-0">
              <div className="border-b px-4 py-2.5 text-sm font-medium">
                Ask or fact-check <span className="font-normal text-muted-foreground">Opus with your connectors</span>
              </div>
              {provider === "claude" ? (
                <div className="flex min-h-0 flex-1 flex-col p-3">
                  <ChatPanel
                    extraBody={() => ({
                      copilot: true,
                      mode: modeRef.current,
                      steering: steeringRef.current,
                      transcript: formatWindow(segmentsRef.current, undefined, ignoreMeRef.current),
                    })}
                  />
                </div>
              ) : (
                <p className="p-4 text-sm text-muted-foreground">Needs Claude: set model_provider to &quot;claude&quot;.</p>
              )}
            </Card>

            <Card className="flex max-h-[32vh] flex-col gap-2 overflow-y-auto p-4">
              <h2 className="text-sm font-medium text-muted-foreground">Transcript</h2>
              {segments.length === 0 && <p className="text-sm text-muted-foreground">No transcript yet.</p>}
              {segments
                .filter((s) => !ignoreMe || s.channel === "them")
                .slice(-200)
                .map((s) => (
                  <p key={s.id} className={`text-sm leading-relaxed ${s.channel === "them" ? "" : "text-muted-foreground"}`}>
                    <span className="mr-1.5 text-xs font-semibold">{s.channel === "them" ? "THEM" : "ME"}</span>
                    {s.text}
                  </p>
                ))}
              <div ref={transcriptEndRef} />
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}

function LinkList({ links }: { links: MeetingLink[] }) {
  return (
    <ul className="flex flex-col">
      {links.map((l, i) => (
        <li key={`${l.url || l.ref}-${i}`} className="flex flex-col gap-0.5 border-b border-border/60 py-2 last:border-0">
          <div className="flex flex-wrap items-center gap-2">
            {l.url ? (
              <a
                href={l.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-sm font-medium underline decoration-border underline-offset-2 hover:decoration-foreground"
              >
                {l.title && l.title !== l.ref ? `${l.ref} · ${l.title}` : l.ref}
                <ExternalLink className="size-3.5 text-muted-foreground" />
              </a>
            ) : (
              <span className="text-sm font-medium">{l.ref}</span>
            )}
            {l.status && <Badge variant="outline">{l.status}</Badge>}
            {!l.verified && <Badge variant="secondary">unverified</Badge>}
          </div>
          {l.why && <p className="text-sm text-muted-foreground">{l.why}</p>}
        </li>
      ))}
    </ul>
  );
}

function SuggestionCard({ s, big }: { s: Suggestion; big?: boolean }) {
  return (
    <Card className={big ? "gap-3 border-2 p-5" : "gap-2 p-4 opacity-75"}>
      <div className="flex items-start gap-2">
        <Badge className={`capitalize ${KIND_STYLE[s.kind] ?? "bg-muted text-foreground"}`}>{s.kind}</Badge>
        {s.heard && <span className="text-sm italic text-muted-foreground">&ldquo;{s.heard}&rdquo;</span>}
      </div>
      <p className={big ? "text-2xl font-semibold leading-snug" : "text-base font-medium"}>{s.say}</p>
      {s.evidence.length > 0 && (
        <ul className={`list-disc space-y-1 pl-5 marker:text-muted-foreground ${big ? "text-[0.95rem]" : "text-sm"}`}>
          {s.evidence.map((e, i) => (
            <li key={i}>{e}</li>
          ))}
        </ul>
      )}
      {s.ask && <p className={`${big ? "text-[0.95rem]" : "text-sm"} text-blue-700 dark:text-blue-400`}>Ask: {s.ask}</p>}
    </Card>
  );
}
