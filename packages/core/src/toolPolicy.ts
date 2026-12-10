/**
 * Which tool calls may run without a human approving them. Pure (no Node imports) so the web
 * app's client code can use it too, via the `@apotheosis/core/tool-policy` subpath.
 */

const MCP_PREFIX = 'mcp__apotheosis__';

/**
 * Apotheosis tools that only read. Allowlisting reads rather than denylisting writes means a
 * new write tool is gated by default instead of silently running.
 */
const READ_ONLY_APOTHEOSIS_TOOLS = new Set([
  'recent_activity',
  'summarize_window',
  'list_ideas',
  'standup_draft',
  'code_time',
  'mentions',
  'triage_samples',
  'get_project',
  'get_inbox',
  'context_timeline',
  'slack_search',
  'usage_stats',
  'evidence_report',
  'list_meetings',
  'get_meeting',
  'search_meetings',
  'todo_list',
  'review_status',
  'slack_digests',
]);

/** Built-in agent tools that are safe to run unprompted (no writes, no shell). */
const READ_ONLY_BUILTINS = new Set(['Read', 'Glob', 'Grep', 'Skill', 'ToolSearch']);

export function isReadOnlyTool(toolName: string): boolean {
  if (toolName.startsWith(MCP_PREFIX)) {
    return READ_ONLY_APOTHEOSIS_TOOLS.has(toolName.slice(MCP_PREFIX.length));
  }
  return READ_ONLY_BUILTINS.has(toolName);
}

const CONNECTOR_READ = /(^|_)(get|list|search|read|query|find|fetch|resolve|describe|download|whoami)(_|$)/;
const CONNECTOR_WRITE =
  /(^|_)(create|update|delete|add|remove|write|set|transition|assign|send|post|merge|deploy|release|checkout|checkin|run|trigger|share|trash|label|move|copy|upload|mute|unmute|reply|forward|respond|mark|certify|uncertify|unshare)(_|$)/;

/**
 * Other MCP servers (Jira, Confluence, Drive, GitHub, ...): a lookup when the tool name reads
 * as one and has no write verb in it. camelCase names (getFoo) are split first.
 */
export function isReadOnlyConnectorTool(toolName: string): boolean {
  if (!toolName.startsWith('mcp__') || toolName.startsWith(MCP_PREFIX)) return false;
  const short = toolName
    .slice(toolName.lastIndexOf('__') + 2)
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .toLowerCase();
  return CONNECTOR_READ.test(short) && !CONNECTOR_WRITE.test(short);
}

/** `mcp__apotheosis__recent_activity` -> `recent_activity`, for display. */
export function displayToolName(toolName: string): string {
  return toolName.startsWith(MCP_PREFIX) ? toolName.slice(MCP_PREFIX.length) : toolName;
}
