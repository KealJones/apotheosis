import * as fs from 'fs';
import * as path from 'path';
import { getDataDir } from './db.js';

/** `user-config.json` in the data dir, written by `/init`. Every field is optional. */
export interface UserConfig {
  github_username?: string;
  /** Your Slack display name, e.g. "Jane Doe". Slack senders carry pronouns after it. */
  display_name?: string;
  /** Literal strings that mean "someone is talking about/to you", e.g. "@jane". */
  mention_patterns?: string[];
  /**
   * Case-insensitive regex fragments for pages that count as work (your company's domains,
   * GitHub org, internal tools), matched against window titles and URLs, e.g.
   * ["github\\.com/my-org", "\\.mycompany\\.com"].
   */
  work_patterns?: string[];
  keep_meeting_audio?: boolean;
  copilot?: {
    /**
     * Markdown file the live meeting copilot (/copilot in the web app) hands Claude as
     * context: your evidence, talking points, and likely objections. Defaults to
     * `copilot-brief.md` in the data dir. Lives outside the repo because it is private.
     */
    brief_path?: string;
  };
  /**
   * Which model runs everything that needs one (meeting summaries, Slack classification and
   * digests, the copilot's suggestion cards, review scoring). "local" (default): the local
   * Ollama model, nothing leaves the machine. "claude": your Claude subscription through the
   * installed `claude` CLI. Lookup features (verified meeting links, research cards, the
   * fact-check chat) only run on "claude".
   */
  model_provider?: 'local' | 'claude';
  claude?: {
    /**
     * Servers from `~/.mcp.json` Claude may use for read-only lookups, by name. The SDK
     * doesn't load that file on its own. Defaults to github, sourcegraph, atlassian.
     */
    mcp_servers?: string[];
  };
  slack?: {
    /**
     * Opt-in. When true, the scheduled detector pass has the local model write a short digest
     * of each active Slack conversation (summary, urgency, your to-dos, open items), and
     * `standup_draft` / `slack_digests` hand those to Claude instead of raw message text.
     */
    local_digest?: boolean;
    /** Case-insensitive regexes; matching messages are ignored everywhere (bot noise). */
    ignore_patterns?: string[];
  };
}

/** Merges `patch` into user-config.json (top-level keys replaced) and returns the result. */
export function updateUserConfig(patch: Partial<UserConfig>): UserConfig {
  const next = { ...readUserConfig(), ...patch };
  const file = path.join(getDataDir(), 'user-config.json');
  fs.writeFileSync(file + '.tmp', JSON.stringify(next, null, 2) + '\n');
  fs.renameSync(file + '.tmp', file);
  return next;
}

/** Re-read on every call (it's tiny) so edits apply without a restart. Missing/corrupt → {}. */
export function readUserConfig(): UserConfig {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(getDataDir(), 'user-config.json'), 'utf8'));
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}
