import { config } from '../config.js';

/**
 * LLM client with several providers, tried in order:
 *   1. Amazon Bedrock (Converse API, Bedrock API key as a Bearer token)
 *   2. An OpenAI-compatible endpoint (Gemini, Groq, OpenRouter...)
 *   3. An optional second OpenAI-compatible endpoint
 *
 * Every provider has its own daily call budget, because free tiers allow only
 * a few hundred calls a day. It is shared out by purpose, the least important first
 * to stop: "background" calls (commentary, summaries), then "user" calls (Ask the
 * match), and the last part is for chat "moderation" alone. Ask is open to anybody,
 * so without that a flood of questions could switch chat safety off.
 *
 * A provider that answers 429 is paused for a few seconds and the next one is tried.
 * Each purpose is paused separately: commentary asks for a line every ball, so it is
 * what runs into rate limits, and that must never switch chat moderation off either.
 *
 * Every call has a hard timeout and returns null on any failure: callers
 * always have a deterministic fallback, so the app never hangs on the LLM.
 */

/** `late`: lines for balls bowled before a fan came. If they run into the provider's limit, only they pause. */
export type Purpose = 'moderation' | 'user' | 'background' | 'late';
const PURPOSES: Purpose[] = ['moderation', 'user', 'background', 'late'];
type Msg = { role: 'system' | 'user' | 'assistant'; content: string };
interface CallOpts {
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  purpose?: Purpose;
}

interface Provider {
  name: string;
  kind: 'bedrock' | 'openai';
  url: string;
  apiKey: string;
  model: string;
  dailyBudget: number;
  pause: Record<Purpose, { until: number; throttles: number }>; // throttles = 429/503 replies in a row, for back-off
  lastError: { at: string; what: string } | null; // shown to the admin
  /** `known` is the day's total of all servers, as of the last time this one asked (shareCounts). */
  usage: { day: string; used: number; by: Record<Pot, number>; known: Record<Pot, number | null>; failed: number; throttled: number };
}
/** The day's calls are shared out, so that questions can't take those for commentary, nor the other way round. */
type Pot = 'commentary' | 'ask' | 'moderation';
const POT: Record<Purpose, Pot> = { background: 'commentary', late: 'commentary', user: 'ask', moderation: 'moderation' };
const POTS: Pot[] = ['commentary', 'ask', 'moderation'];
const unused = (): Provider['usage'] => ({
  day: today(),
  used: 0,
  by: { commentary: 0, ask: 0, moderation: 0 },
  known: { commentary: null, ask: null, moderation: null },
  failed: 0,
  throttled: 0,
});

const today = () => new Date().toISOString().slice(0, 10);
const mk = (p: Omit<Provider, 'pause' | 'lastError' | 'usage'>): Provider => ({
  ...p,
  pause: Object.fromEntries(PURPOSES.map((x) => [x, { until: 0, throttles: 0 }])) as Provider['pause'],
  lastError: null,
  usage: unused(),
});

const providers: Provider[] = [
  mk({
    name: 'bedrock',
    kind: 'bedrock',
    apiKey: config.bedrockApiKey,
    model: config.bedrockModel,
    dailyBudget: config.bedrockDailyBudget,
    url: (config.bedrockBaseUrl || `https://bedrock-runtime.${config.bedrockRegion}.amazonaws.com`).replace(/\/$/, ''),
  }),
  mk({
    name: 'openai-compatible',
    kind: 'openai',
    url: config.llmBaseUrl.replace(/\/$/, ''),
    apiKey: config.llmApiKey,
    model: config.llmModel,
    dailyBudget: config.llmDailyBudget,
  }),
  mk({
    name: 'fallback',
    kind: 'openai',
    url: config.llm2BaseUrl.replace(/\/$/, ''),
    apiKey: config.llm2ApiKey,
    model: config.llm2Model,
    dailyBudget: config.llm2DailyBudget,
  }),
].filter((p) => p.url && p.apiKey && p.model);

export const llmEnabled = () => providers.length > 0;

function rollDay(p: Provider) {
  if (p.usage.day !== today()) p.usage = unused();
}

/** How many of today's calls this purpose may use. Moderation may use all that are left. */
export function limitFor(dailyBudget: number, purpose: Purpose) {
  if (purpose === 'moderation') return dailyBudget;
  const share = purpose === 'user' ? config.llmUserReserve - config.llmModerationReserve : 1 - config.llmUserReserve;
  return Math.floor(dailyBudget * share + 1e-6);
}
/** How many of them are gone. */
function spent(p: Provider, purpose: Purpose) {
  rollDay(p);
  return purpose === 'moderation' ? p.usage.used : p.usage.by[POT[purpose]];
}

function hasRoom(p: Provider, purpose: Purpose) {
  return spent(p, purpose) < limitFor(p.dailyBudget, purpose) && Date.now() >= p.pause[purpose].until;
}

/** Milliseconds until some provider can take a call of this purpose again (0 = now, Infinity = none today). */
export function llmWaitMs(purpose: Purpose) {
  let best = Infinity;
  for (const p of providers) {
    if (spent(p, purpose) >= limitFor(p.dailyBudget, purpose)) continue;
    best = Math.min(best, Math.max(0, p.pause[purpose].until - Date.now()));
  }
  return best;
}

/** Share (0..1) of today's budget for this purpose still unused, on the provider with the most left. */
export function budgetLeft(purpose: Purpose) {
  let best = 0;
  for (const p of providers) {
    const limit = limitFor(p.dailyBudget, purpose);
    if (limit > 0) best = Math.max(best, Math.max(0, limit - spent(p, purpose)) / limit);
  }
  return best;
}

/** True if some provider could take a call of this purpose right now. */
export const llmAvailable = (purpose: Purpose) => providers.some((p) => hasRoom(p, purpose));

export function llmUsage() {
  return providers.map((p) => {
    rollDay(p);
    return {
      name: p.name,
      model: p.model,
      day: p.usage.day,
      used: p.usage.used,
      failed: p.usage.failed,
      throttled: p.usage.throttled,
      budget: p.dailyBudget,
      paused: Object.fromEntries(PURPOSES.map((x) => [x, Date.now() < p.pause[x].until])) as Record<Purpose, boolean>,
      lastError: p.lastError,
    };
  });
}

/**
 * A deploy must not give the model a second day's worth of calls. So each server adds what it has used since the
 * last time to a total in the database (`add` does, and says what the total is now), and goes on from there.
 */
export async function shareCounts(add: (key: string, calls: number) => Promise<number>) {
  for (const p of providers) {
    rollDay(p);
    const u = p.usage;
    for (const pot of POTS) {
      const before = u.by[pot],
        mine = before - (u.known[pot] ?? 0);
      if (!mine && u.known[pot] !== null) continue; // nothing new
      const total = await add(`ai ${u.day} ${p.name} ${pot}`, mine);
      u.by[pot] += total - before; // some more may have been used while the database was asked
      u.known[pot] = total;
    }
    u.used = POTS.reduce((n, pot) => n + u.by[pot], 0);
  }
}

export async function chat(messages: Msg[], opts: CallOpts = {}): Promise<string | null> {
  const purpose = opts.purpose ?? 'background';
  for (const p of providers) {
    if (!hasRoom(p, purpose)) continue;
    p.usage.used += 1;
    p.usage.by[POT[purpose]] += 1;
    const out = await call(p, messages, opts, purpose);
    if (out !== null) return out;
    p.usage.failed += 1;
  }
  return null;
}

async function call(p: Provider, messages: Msg[], opts: CallOpts, purpose: Purpose): Promise<string | null> {
  // The detail goes to the server log only: the demo's admin login is public, and a
  // provider's error text can name the account behind the key.
  const failed = (what: string, detail = '') => {
    p.lastError = { at: new Date().toISOString(), what };
    console.warn(`[llm:${p.name}] ${what}${detail ? `: ${detail.slice(0, 260)}` : ''}`);
    return null;
  };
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
    const pause = p.pause[purpose];
    if (res.status === 429 || res.status === 503) {
      // Back off in steps (5 s, 10 s, 20 s... up to 60 s), or as long as the provider asks.
      // A fan's call is tried again much sooner (from 2 s, never more than 30 s).
      const retryAfter = Number(res.headers.get('retry-after'));
      const waitMs =
        purpose === 'moderation' || purpose === 'user'
          ? Math.min(30_000, retryAfter > 0 ? retryAfter * 1000 : 2_000 * 2 ** pause.throttles)
          : retryAfter > 0
            ? retryAfter * 1000
            : Math.min(60_000, 5_000 * 2 ** pause.throttles);
      pause.throttles += 1;
      pause.until = Date.now() + waitMs;
      p.usage.throttled += 1;
      return failed(`HTTP ${res.status} (rate limited), pausing ${purpose} calls for ${Math.round(waitMs / 1000)} s`);
    }
    if (!res.ok) {
      const body = await res.text();
      // A refused key won't start working by itself: don't spend a request on it for every ball.
      if (res.status === 401 || res.status === 403) for (const x of PURPOSES) p.pause[x].until = Date.now() + 60_000;
      return failed(
        res.status === 401 || res.status === 403 ? `HTTP ${res.status} (the key was refused), pausing 60 s` : `HTTP ${res.status}`,
        body,
      );
    }
    const data: any = await res.json();
    const text =
      p.kind === 'bedrock'
        ? (data?.output?.message?.content ?? []).map((c: any) => c?.text ?? '').join('')
        : data?.choices?.[0]?.message?.content;
    pause.throttles = 0;
    return typeof text === 'string' && text.trim() ? text.trim() : null;
  } catch (e: any) {
    return failed(e.name === 'AbortError' ? `no answer within ${opts.timeoutMs ?? config.llmTimeoutMs} ms` : e.message);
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
    body: {
      ...(system.length ? { system } : {}),
      messages: turns,
      inferenceConfig: { maxTokens: opts.maxTokens ?? 120, temperature: opts.temperature ?? 0.4 },
    },
  };
}

/** Simple token bucket for per-minute pacing. */
export class RateBudget {
  private tokens: number;
  private last = Date.now();
  constructor(private perMinute: number) {
    this.tokens = perMinute;
  }
  /** Would one call leave at least `keep` for others? */
  has(keep = 0) {
    const now = Date.now();
    this.tokens = Math.min(this.perMinute, this.tokens + ((now - this.last) / 60_000) * this.perMinute);
    this.last = now;
    return this.tokens >= 1 + keep;
  }
  /** One call, if that leaves at least `keep` for others. */
  take(keep = 0) {
    if (!this.has(keep)) return false;
    this.tokens -= 1;
    return true;
  }
}
