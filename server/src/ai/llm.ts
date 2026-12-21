import { config } from '../config.js';

/**
 * LLM client with several providers, tried in order:
 *   1. Amazon Bedrock (Converse API, Bedrock API key as a Bearer token)
 *   2. An OpenAI-compatible endpoint (Gemini, Groq, OpenRouter...)
 *   3. An optional second OpenAI-compatible endpoint
 *
 * Every provider has its own daily call budget, because free tiers allow only
 * a few hundred calls a day. "background" calls (commentary, summaries) stop at
 * (1 - LLM_USER_RESERVE) of the budget so fans' "user" calls (Ask the match,
 * chat moderation) always have room. A provider that answers 429/throttling
 * cools down for 60 s and the next one is tried.
 *
 * Every call has a hard timeout and returns null on any failure: callers
 * always have a deterministic fallback, so the app never hangs on the LLM.
 */

export type Purpose = 'user' | 'background';
type Msg = { role: 'system' | 'user' | 'assistant'; content: string };
interface CallOpts { maxTokens?: number; temperature?: number; timeoutMs?: number; purpose?: Purpose }

interface Provider {
  name: string;
  kind: 'bedrock' | 'openai';
  url: string;
  apiKey: string;
  model: string;
  dailyBudget: number;
  coolUntil: number;
  throttles: number; // consecutive 429/503 replies, for back-off
  usage: { day: string; used: number; failed: number; throttled: number };
}

const today = () => new Date().toISOString().slice(0, 10);
const mk = (p: Omit<Provider, 'coolUntil' | 'usage' | 'throttles'>): Provider => ({ ...p, coolUntil: 0, throttles: 0, usage: { day: today(), used: 0, failed: 0, throttled: 0 } });

const providers: Provider[] = [
  mk({
    name: 'bedrock', kind: 'bedrock', apiKey: config.bedrockApiKey, model: config.bedrockModel, dailyBudget: config.bedrockDailyBudget,
    url: (config.bedrockBaseUrl || `https://bedrock-runtime.${config.bedrockRegion}.amazonaws.com`).replace(/\/$/, ''),
  }),
  mk({ name: 'openai-compatible', kind: 'openai', url: config.llmBaseUrl.replace(/\/$/, ''), apiKey: config.llmApiKey, model: config.llmModel, dailyBudget: config.llmDailyBudget }),
  mk({ name: 'fallback', kind: 'openai', url: config.llm2BaseUrl.replace(/\/$/, ''), apiKey: config.llm2ApiKey, model: config.llm2Model, dailyBudget: config.llm2DailyBudget }),
].filter((p) => p.url && p.apiKey && p.model);

export const llmEnabled = () => providers.length > 0;

function rollDay(p: Provider) {
  if (p.usage.day !== today()) p.usage = { day: today(), used: 0, failed: 0, throttled: 0 };
}

function hasRoom(p: Provider, purpose: Purpose) {
  rollDay(p);
  const limit = purpose === 'user' ? p.dailyBudget : Math.floor(p.dailyBudget * (1 - config.llmUserReserve));
  return p.usage.used < limit && Date.now() >= p.coolUntil;
}

/** True if some provider could take a call of this purpose right now. */
/** Milliseconds until some provider can take a call of this purpose again (0 = now, Infinity = none today). */
export function llmWaitMs(purpose: Purpose) {
  let best = Infinity;
  for (const p of providers) {
    rollDay(p);
    const limit = purpose === 'user' ? p.dailyBudget : Math.floor(p.dailyBudget * (1 - config.llmUserReserve));
    if (p.usage.used >= limit) continue;
    best = Math.min(best, Math.max(0, p.coolUntil - Date.now()));
  }
  return best;
}

/** Share (0..1) of today's budget for this purpose still unused, on the provider with the most left. */
export function budgetLeft(purpose: Purpose) {
  let best = 0;
  for (const p of providers) {
    rollDay(p);
    const limit = purpose === 'user' ? p.dailyBudget : Math.floor(p.dailyBudget * (1 - config.llmUserReserve));
    if (limit > 0) best = Math.max(best, Math.max(0, limit - p.usage.used) / limit);
  }
  return best;
}

export const llmAvailable = (purpose: Purpose) => providers.some((p) => hasRoom(p, purpose));

export function llmUsage() {
  return providers.map((p) => {
    rollDay(p);
    return { name: p.name, model: p.model, day: p.usage.day, used: p.usage.used, failed: p.usage.failed, throttled: p.usage.throttled, budget: p.dailyBudget, coolingDown: Date.now() < p.coolUntil };
  });
}

export async function chat(messages: Msg[], opts: CallOpts = {}): Promise<string | null> {
  const purpose = opts.purpose ?? 'background';
  for (const p of providers) {
    if (!hasRoom(p, purpose)) continue;
    p.usage.used += 1;
    const out = await call(p, messages, opts);
    if (out !== null) return out;
    p.usage.failed += 1;
  }
  return null;
}

async function call(p: Provider, messages: Msg[], opts: CallOpts): Promise<string | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? config.llmTimeoutMs);
  try {
    const { url, body } = p.kind === 'bedrock' ? bedrockRequest(p, messages, opts) : openAiRequest(p, messages, opts);
    const res = await fetch(url, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${p.apiKey}` },
      body: JSON.stringify(body),
    });
    if (res.status === 429 || res.status === 503) {
      // Back off in steps (5 s, 10 s, 20 s... up to 60 s), or as long as the provider asks.
      const retryAfter = Number(res.headers.get('retry-after'));
      const waitMs = retryAfter > 0 ? retryAfter * 1000 : Math.min(60_000, 5_000 * 2 ** p.throttles);
      p.throttles += 1;
      p.usage.throttled += 1;
      p.coolUntil = Date.now() + waitMs;
      console.warn(`[llm:${p.name}] HTTP ${res.status} (rate limited), pausing ${Math.round(waitMs / 1000)} s`);
      return null;
    }
    if (!res.ok) { console.warn(`[llm:${p.name}] HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`); return null; }
    const data: any = await res.json();
    const text = p.kind === 'bedrock'
      ? (data?.output?.message?.content ?? []).map((c: any) => c?.text ?? '').join('')
      : data?.choices?.[0]?.message?.content;
    p.throttles = 0;
    return typeof text === 'string' && text.trim() ? text.trim() : null;
  } catch (e: any) {
    console.warn(`[llm:${p.name}]`, e.name === 'AbortError' ? 'timeout' : e.message);
    return null;
  } finally {
    clearTimeout(t);
  }
}

/** OpenAI Chat Completions. No response_format: not every compatible provider supports it. */
export function openAiRequest(p: { url: string; model: string }, messages: Msg[], opts: CallOpts) {
  return {
    url: `${p.url}/chat/completions`,
    body: { model: p.model, messages, max_tokens: opts.maxTokens ?? 120, temperature: opts.temperature ?? 0.4 },
  };
}

/** Bedrock Converse: system prompts go in `system`, turns in `messages` as content blocks. */
export function bedrockRequest(p: { url: string; model: string }, messages: Msg[], opts: CallOpts) {
  const system = messages.filter((m) => m.role === 'system').map((m) => ({ text: m.content }));
  const turns = messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role, content: [{ text: m.content }] }));
  return {
    url: `${p.url}/model/${encodeURIComponent(p.model)}/converse`,
    body: { ...(system.length ? { system } : {}), messages: turns, inferenceConfig: { maxTokens: opts.maxTokens ?? 120, temperature: opts.temperature ?? 0.4 } },
  };
}

/** Simple token bucket for per-minute pacing. */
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
