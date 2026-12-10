/**
 * One way to call Claude from Apotheosis: the Agent SDK driving the user's installed `claude`
 * CLI on its own OAuth login (their subscription, never an API key). Used by the web app's
 * chat and copilot and by background work in the MCP server.
 *
 * Why the installed CLI and not the SDK's bundled binary: on machines with managed settings
 * (`allowManagedMcpServersOnly`) the bundled binary drops local MCP servers, while the
 * installed CLI registers them.
 */
import { existsSync, readFileSync } from 'fs';
import { homedir } from 'os';
import * as path from 'path';
import { query, type HookCallback, type McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import { readUserConfig } from '../userConfig.js';
import { isReadOnlyConnectorTool, isReadOnlyTool } from '../toolPolicy.js';

export class ClaudeUnavailableError extends Error {}

/**
 * The installed `claude` CLI. PATH first, then the usual install locations, since a process
 * launched from launchd or a GUI often has a minimal PATH.
 */
export function findClaudeCli(): string | null {
  const candidates = [
    process.env.APOTHEOSIS_CLAUDE_PATH,
    ...(process.env.PATH ?? '').split(path.delimiter).map((d) => d && path.join(d, 'claude')),
    path.join(homedir(), '.local', 'bin', 'claude'),
    '/opt/homebrew/bin/claude',
    '/usr/local/bin/claude',
  ];
  return candidates.find((c): c is string => Boolean(c) && existsSync(c!)) ?? null;
}

/**
 * Env for spawning the CLI. It must use its own stored OAuth login (keychain), never an API
 * key, and must not inherit a parent Claude Code session's env when launched from inside one.
 */
export function cleanEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith('CLAUDE') && k !== 'ANTHROPIC_API_KEY')
  ) as NodeJS.ProcessEnv;
}

/**
 * The always-on Apotheosis MCP server (apps/mcp, its own LaunchAgent). alwaysLoad blocks
 * startup until it connects, so its tools exist on turn 1 without a ToolSearch round trip.
 */
export function apotheosisMcpServer(): McpServerConfig {
  return { type: 'http', url: `http://localhost:${process.env.APOTHEOSIS_MCP_PORT ?? 47330}/mcp`, alwaysLoad: true };
}

const DEFAULT_CONNECTORS = ['github', 'sourcegraph', 'atlassian'];

/**
 * The user's own MCP servers from `~/.mcp.json`, which the SDK does not read on its own, picked
 * by `claude.mcp_servers` in user-config.json. claude.ai connectors (Jira, Drive, ...) come in
 * separately through the user's settings.
 */
export function connectorMcpServers(): Record<string, McpServerConfig> {
  const names = readUserConfig().claude?.mcp_servers ?? DEFAULT_CONNECTORS;
  try {
    const all = JSON.parse(readFileSync(path.join(homedir(), '.mcp.json'), 'utf8')).mcpServers ?? {};
    return Object.fromEntries(
      names.filter((n) => n !== 'apotheosis' && all[n]).map((n) => [n, all[n] as McpServerConfig])
    );
  } catch {
    return {};
  }
}

export type ClaudeModel = 'haiku' | 'sonnet' | 'opus';

export interface RunClaudeOptions {
  system: string;
  prompt: string;
  model?: ClaudeModel;
  effort?: 'low' | 'medium' | 'high';
  /**
   * Read-only lookups: Apotheosis plus the user's connectors. Every write is denied, since
   * nobody is there to approve it. Off by default (a plain completion).
   */
  lookups?: boolean;
  /** Agent turns; each tool round trip is one. Default 1 without lookups, 16 with. */
  maxTurns?: number;
  signal?: AbortSignal;
  /** Default 3 minutes without lookups, 10 with. */
  timeoutMs?: number;
  /** Called with each tool the model calls, for logs. */
  onToolUse?: (name: string, input: unknown) => void;
}

/** Runs one Claude call and returns its final text. Throws ClaudeUnavailableError or Error. */
export async function runClaude(opts: RunClaudeOptions): Promise<string> {
  const cli = findClaudeCli();
  if (!cli) throw new ClaudeUnavailableError('Could not find the `claude` CLI.');
  const lookups = opts.lookups ?? false;

  const abortController = new AbortController();
  const timer = setTimeout(() => abortController.abort(), opts.timeoutMs ?? (lookups ? 600_000 : 180_000));
  opts.signal?.addEventListener('abort', () => abortController.abort(), { once: true });

  const readOnly = (name: string) => isReadOnlyTool(name) || isReadOnlyConnectorTool(name);
  // PreToolUse runs whatever the user's permission mode, so the deny lives here rather than
  // trusting canUseTool to be reached.
  const gate: HookCallback = async (input) => {
    if (input.hook_event_name !== 'PreToolUse') return {};
    const decision = readOnly(input.tool_name) ? ('allow' as const) : ('deny' as const);
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse' as const,
        permissionDecision: decision,
        permissionDecisionReason: decision === 'allow' ? 'read-only lookup' : 'Background run: writes are not allowed.',
      },
    };
  };

  const q = query({
    prompt: opts.prompt,
    options: {
      cwd: homedir(),
      pathToClaudeCodeExecutable: cli,
      env: cleanEnv(),
      abortController,
      model: opts.model ?? 'sonnet',
      effort: opts.effort ?? 'low',
      maxTurns: opts.maxTurns ?? (lookups ? 16 : 1),
      systemPrompt: opts.system,
      ...(lookups
        ? {
            // "user" brings in the claude.ai connectors (Jira, Confluence, Drive, ...).
            settingSources: ['user' as const],
            tools: ['ToolSearch'],
            mcpServers: { ...connectorMcpServers(), apotheosis: apotheosisMcpServer() },
            hooks: { PreToolUse: [{ hooks: [gate] }] },
            canUseTool: async (name: string, input: Record<string, unknown>) =>
              readOnly(name)
                ? { behavior: 'allow' as const, updatedInput: input }
                : { behavior: 'deny' as const, message: 'Background run: writes are not allowed.' },
          }
        : { settingSources: [], tools: [], strictMcpConfig: true, mcpServers: {} }),
    },
  });

  try {
    for await (const message of q) {
      if (message.type === 'assistant' && message.error === 'authentication_failed') {
        throw new ClaudeUnavailableError('Claude login expired. Run `claude` in a terminal and log in again.');
      }
      if (message.type === 'assistant' && opts.onToolUse) {
        for (const block of message.message.content) if (block.type === 'tool_use') opts.onToolUse(block.name, block.input);
      }
      if (message.type === 'result') {
        if (message.subtype !== 'success') throw new Error(`Claude call ended: ${message.subtype}`);
        return message.result;
      }
    }
    throw new Error(abortController.signal.aborted ? 'Claude call timed out or was cancelled.' : 'Claude returned no result.');
  } finally {
    clearTimeout(timer);
    q.close();
  }
}

/** The JSON object in a model reply: tolerates prose or a code fence around it. */
export function parseJsonObject(text: string): Record<string, unknown> {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error(`Model returned no JSON object: ${text.slice(0, 200)}`);
  return JSON.parse(text.slice(start, end + 1));
}
