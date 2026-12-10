import { modelProvider } from "@/lib/data";
import { liveMeeting, loadBrief } from "@/lib/copilot";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET -> the live (or latest) meeting, its echo-filtered transcript, the brief and the model provider. */
export async function GET() {
  const brief = loadBrief();
  return Response.json({ ...liveMeeting(), brief: { path: brief.path, text: brief.text }, provider: modelProvider() });
}
