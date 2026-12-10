import { suggest, type CopilotMode } from "@/lib/copilot";
import { isCrossSiteRequest } from "@/lib/host-guard";

// May spawn the claude CLI.
export const runtime = "nodejs";

/** POST { transcript, mode?, steering? } -> { suggestion } (null when nothing needs a response). */
export async function POST(request: Request) {
  if (isCrossSiteRequest(request)) return Response.json({ error: "Cross-site request refused" }, { status: 403 });

  let body: { transcript?: unknown; mode?: unknown; steering?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (typeof body.transcript !== "string" || !body.transcript.trim()) {
    return Response.json({ error: "Missing 'transcript' string" }, { status: 400 });
  }
  const mode: CopilotMode = body.mode === "advocate" ? "advocate" : "assist";
  const steering = Array.isArray(body.steering) ? body.steering.filter((s): s is string => typeof s === "string").slice(0, 20) : [];

  try {
    return Response.json({ suggestion: await suggest(body.transcript, { mode, steering }) });
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
