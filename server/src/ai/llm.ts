import { config } from '../config.js';

/**
 * Minimal OpenAI-compatible chat client (Groq, OpenRouter, Together, ...).
 * Every call has a hard timeout and returns null on any failure, so callers
 * always have a deterministic fallback and the app never hangs on the LLM.
 */
export const llmEnabled = () => !!config.llmApiKey;

export async function chat(
  messages: { role: 'system' | 'user' | 'assistant'; content: string }[],
  opts: { maxTokens?: number; temperature?: number; timeoutMs?: number; json?: boolean } = {},
): Promise<string | null> {
  if (!llmEnabled()) return null;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? config.llmTimeoutMs);
  try {
    const res = await fetch(`${config.llmBaseUrl}/chat/completions`, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${config.llmApiKey}` },
      body: JSON.stringify({
        model: config.llmModel,
        messages,
        max_tokens: opts.maxTokens ?? 120,
        temperature: opts.temperature ?? 0.4,
        ...(opts.json ? { response_format: { type: 'json_object' } } : {}),
      }),
    });
    if (!res.ok) { console.warn('[llm] HTTP', res.status); return null; }
    const data: any = await res.json();
    const text = data?.choices?.[0]?.message?.content;
    return typeof text === 'string' ? text.trim() : null;
  } catch (e: any) {
    console.warn('[llm]', e.name === 'AbortError' ? 'timeout' : e.message);
    return null;
  } finally {
    clearTimeout(t);
  }
}

/** Simple token bucket so we stay under the provider's free-tier rate limits. */
export class RateBudget {
  private tokens: number;
  private last = Date.now();
  constructor(private perMinute: number) { this.tokens = perMinute; }
  take() {
    const now = Date.now();
    this.tokens = Math.min(this.perMinute, this.tokens + ((now - this.last) / 60_000) * this.perMinute);
    this.last = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}
