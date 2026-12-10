/**
 * Every model call in Apotheosis goes through here, so one setting picks the provider.
 *
 * `model_provider` in user-config.json: "local" (default) runs on the local Ollama model and
 * nothing leaves the machine; "claude" runs on the user's Claude subscription through the
 * installed CLI. `APOTHEOSIS_MODEL_PROVIDER` overrides it (tests, one-off runs).
 *
 * Features that need tool use (verified links, research, the fact-check chat) call
 * `runClaude` directly and check `modelProvider()` first.
 */
import { findClaudeCli, runClaude, type ClaudeModel } from '../claude/run.js';
import { readUserConfig } from '../userConfig.js';
import * as ollama from './ollama.js';

export type ModelProvider = 'local' | 'claude';

/** "fast" for classifiers and live cards; "smart" for long summaries. */
export type ModelTier = 'fast' | 'smart';

export function modelProvider(): ModelProvider {
  const value = process.env.APOTHEOSIS_MODEL_PROVIDER ?? readUserConfig().model_provider;
  return value === 'claude' ? 'claude' : 'local';
}

const CLAUDE_MODELS: Record<ModelTier, ClaudeModel> = { fast: 'sonnet', smart: 'opus' };

/** Name of the model a call at this tier would use. Part of cache keys, shown in the UI. */
export function activeModel(tier: ModelTier = 'fast'): string {
  return modelProvider() === 'claude' ? `claude-${CLAUDE_MODELS[tier]}` : ollama.getOllamaModel();
}

/** Why model calls can't run right now, or null when they can. Never throws. */
export async function modelUnavailableReason(): Promise<string | null> {
  if (modelProvider() === 'claude') {
    return findClaudeCli() ? null : 'model_provider is "claude" but the `claude` CLI was not found.';
  }
  return (await ollama.isAvailable())
    ? null
    : `Ollama is not reachable at ${ollama.getOllamaUrl()}. Start it (\`ollama serve\`, with "${ollama.getOllamaModel()}" pulled) or set model_provider to "claude".`;
}

export interface GenerateOptions extends ollama.OllamaChatOptions {
  tier?: ModelTier;
}

/**
 * Same contract as `ollama.chat`: messages in, the reply text out. Ollama-only options
 * (think, num_predict, keep_alive, ...) are ignored on Claude.
 */
export async function generate(messages: ollama.OllamaChatMessage[], opts: GenerateOptions = {}): Promise<string> {
  if (modelProvider() === 'local') return ollama.chat(messages, opts);

  const system = messages.filter((m) => m.role === 'system').map((m) => m.content);
  if (opts.format === 'json') system.push('Reply with ONLY a JSON object: no prose, no code fence.');
  const rest = messages.filter((m) => m.role !== 'system');
  const prompt =
    rest.length === 1 ? rest[0].content : rest.map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`).join('\n\n');
  return runClaude({
    system: system.join('\n\n'),
    prompt,
    model: CLAUDE_MODELS[opts.tier ?? 'fast'],
    timeoutMs: opts.timeoutMs,
  });
}
