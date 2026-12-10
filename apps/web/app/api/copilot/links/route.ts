import { relatedWork } from "@/lib/copilot";
import { isCrossSiteRequest } from "@/lib/host-guard";

// May spawn the claude CLI with read-only lookups.
export const runtime = "nodejs";

const strings = (v: unknown, max: number): string[] =>
  Array.isArray(v) ? v.filter((s): s is string => typeof s === "string").slice(0, max) : [];

/** POST { meetingId, known, gaps, transcriptTail } -> { links, research, needsClaude }. */
export async function POST(request: Request) {
  if (isCrossSiteRequest(request)) return Response.json({ error: "Cross-site request refused" }, { status: 403 });

  let body: { meetingId?: unknown; known?: unknown; gaps?: unknown; transcriptTail?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (typeof body.meetingId !== "number") return Response.json({ error: "Missing 'meetingId'" }, { status: 400 });

  try {
    return Response.json(
      await relatedWork(body.meetingId, {
        known: strings(body.known, 500),
        gaps: strings(body.gaps, 5),
        transcriptTail: typeof body.transcriptTail === "string" ? body.transcriptTail.slice(-20_000) : "",
        signal: request.signal,
      })
    );
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
