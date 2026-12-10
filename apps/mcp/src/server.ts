import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

import { getDb, summarizeEndedMeetings, tracked, upsertCaptions, type CaptionInput } from '@apotheosis/core';

import * as recentActivity from './tools/recent_activity.js';
import * as summarizeWindow from './tools/summarize_window.js';
import * as logIdea from './tools/log_idea.js';
import * as listIdeas from './tools/list_ideas.js';
import * as standupDraft from './tools/standup_draft.js';
import * as logStandup from './tools/log_standup.js';
import * as codeTime from './tools/code_time.js';
import * as mentions from './tools/mentions.js';
import * as triageSamples from './tools/triage_samples.js';
import * as deleteSamples from './tools/delete_samples.js';
import * as deleteMeeting from './tools/delete_meeting.js';
import * as linkEvidence from './tools/link_evidence.js';
import * as createProject from './tools/create_project.js';
import * as getProject from './tools/get_project.js';
import * as getInbox from './tools/get_inbox.js';
import * as contextTimeline from './tools/context_timeline.js';
import * as slackSearch from './tools/slack_search.js';
import * as slackDigests from './tools/slack_digests.js';
import * as logUsage from './tools/log_usage.js';
import * as usageStats from './tools/usage_stats.js';
import * as evidenceReport from './tools/evidence_report.js';
import * as listMeetings from './tools/list_meetings.js';
import * as getMeeting from './tools/get_meeting.js';
import * as searchMeetings from './tools/search_meetings.js';
import * as summarizeMeeting from './tools/summarize_meeting.js';
import * as listUncorrelatedMeetings from './tools/list_uncorrelated_meetings.js';
import * as linkMeetingCalendarEvent from './tools/link_meeting_calendar_event.js';
import * as reviewStatus from './tools/review_status.js';
import * as todoList from './tools/todo_list.js';
import * as todoResolve from './tools/todo_resolve.js';
import * as todoSnooze from './tools/todo_snooze.js';
import * as todoAdd from './tools/todo_add.js';
import * as runDetectors from './tools/run_detectors.js';

// Initialize DB on startup (creates tables, data dir, screenshots dir)
getDb();

// Every module in tools/ exports name, description, inputSchema (a zod shape), and handler.
const tools = [
  recentActivity,
  summarizeWindow,
  logIdea,
  listIdeas,
  standupDraft,
  logStandup,
  codeTime,
  mentions,
  triageSamples,
  deleteSamples,
  deleteMeeting,
  linkEvidence,
  createProject,
  getProject,
  getInbox,
  contextTimeline,
  slackSearch,
  slackDigests,
  logUsage,
  usageStats,
  evidenceReport,
  listMeetings,
  getMeeting,
  searchMeetings,
  summarizeMeeting,
  listUncorrelatedMeetings,
  linkMeetingCalendarEvent,
  reviewStatus,
  todoList,
  todoResolve,
  todoSnooze,
  todoAdd,
  runDetectors,
];

// Stateless: each HTTP request gets a fresh McpServer + transport, so no session state to track.
function buildServer() {
  const server = new McpServer({ name: 'apotheosis', version: '0.1.0' });
  for (const tool of tools) {
    const handler = 'trackUsage' in tool && tool.trackUsage === false
      ? tool.handler
      : tracked(tool.name, tool.handler);
    server.registerTool(tool.name, { description: tool.description, inputSchema: tool.inputSchema }, handler);
  }
  return server;
}

// ── start ─────────────────────────────────────────────────────────────────────
// Served over localhost HTTP (not stdio) so org policies that only allow
// `http://localhost:*/mcp` servers still permit it. Bound to 127.0.0.1 with
// DNS-rebinding protection so browser pages can't reach it.
const PORT = Number(process.env.APOTHEOSIS_MCP_PORT ?? 47330);
const HOST = '127.0.0.1';

const MAX_CAPTION_BODY = 256 * 1024;

/**
 * POST /captions from the Meet captions extension (apps/meet-captions). Only a Chrome
 * extension origin is accepted: a web page can't forge its Origin header, so pages the user
 * visits can't write into their transcripts. The Host check stops DNS rebinding.
 */
async function handleCaptions(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const origin = req.headers.origin ?? '';
  const host = req.headers.host ?? '';
  if (!origin.startsWith('chrome-extension://') || ![`127.0.0.1:${PORT}`, `localhost:${PORT}`].includes(host)) {
    res.writeHead(403).end();
    return;
  }
  const cors = {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST',
    'Access-Control-Allow-Headers': 'content-type',
  };
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors).end();
    return;
  }
  if (req.method !== 'POST') {
    res.writeHead(405, cors).end();
    return;
  }
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > MAX_CAPTION_BODY) {
      res.writeHead(413, cors).end();
      return;
    }
  }
  let captions: CaptionInput[];
  try {
    const body = JSON.parse(raw) as { captions?: unknown };
    captions = (Array.isArray(body.captions) ? body.captions : [])
      .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === 'object')
      .filter((c) => typeof c.key === 'string' && typeof c.text === 'string')
      .slice(0, 200)
      .map((c) => ({
        key: String(c.key),
        speaker: typeof c.speaker === 'string' ? c.speaker : '',
        text: String(c.text),
        url: typeof c.url === 'string' ? c.url : undefined,
        at: typeof c.at === 'number' ? c.at : undefined,
      }));
  } catch {
    res.writeHead(400, cors).end();
    return;
  }
  const result = upsertCaptions(captions);
  res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }).end(JSON.stringify(result));
}

const httpServer = createServer(async (req, res) => {
  const pathname = new URL(req.url ?? '/', `http://${HOST}`).pathname;
  if (pathname === '/captions') {
    await handleCaptions(req, res).catch((err) => {
      process.stderr.write(`Captions error: ${err}\n`);
      if (!res.headersSent) res.writeHead(500).end();
    });
    return;
  }
  if (pathname !== '/mcp') {
    res.writeHead(404).end();
    return;
  }
  const server = buildServer();
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    enableDnsRebindingProtection: true,
    allowedHosts: [`127.0.0.1:${PORT}`, `localhost:${PORT}`],
  });
  res.on('close', () => {
    transport.close();
    server.close();
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res);
  } catch (err) {
    process.stderr.write(`Request error: ${err}\n`);
    if (!res.headersSent) res.writeHead(500).end();
  }
});

httpServer.on('error', (err) => {
  process.stderr.write(`Fatal error: ${err}\n`);
  process.exit(1);
});

httpServer.listen(PORT, HOST, () => {
  process.stderr.write(`apotheosis MCP server listening on http://localhost:${PORT}/mcp\n`);
});

// Post-meeting pass: this server is the always-on process, so it summarizes meetings as they
// end, whether or not the dashboard is open.
const log = (line: string) => process.stderr.write(`[${new Date().toISOString()}] ${line}\n`);
setInterval(() => {
  summarizeEndedMeetings(log).catch((err) => log(`post-meeting pass crashed: ${err}`));
}, 60_000).unref();
