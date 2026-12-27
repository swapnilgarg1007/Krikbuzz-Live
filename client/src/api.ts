export interface User {
  id: number;
  email: string;
  name: string;
  role: 'fan' | 'admin';
}

const TOKEN_KEY = 'kb_token';
const USER_KEY = 'kb_user';

export const session = {
  get token() {
    try {
      return localStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  },
  get user(): User | null {
    try {
      return JSON.parse(localStorage.getItem(USER_KEY) ?? 'null');
    } catch {
      return null;
    }
  },
  /** Somebody has signed in on this browser before. */
  get known() {
    try {
      return localStorage.getItem('kb:known') === '1';
    } catch {
      return false;
    }
  },
  save(token: string, user: User) {
    try {
      localStorage.setItem('kb:known', '1');
      localStorage.setItem(TOKEN_KEY, token);
      localStorage.setItem(USER_KEY, JSON.stringify(user));
    } catch {
      /* private mode */
    }
  },
  clear() {
    try {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
    } catch {
      /* ignore */
    }
  },
};

/** Ends this login, here and on the server. If the server can't be reached, it ends by itself within a week. */
export function endSession() {
  const { token } = session;
  session.clear();
  if (token) fetch('/api/auth/logout', { method: 'POST', headers: { authorization: `Bearer ${token}` }, keepalive: true }).catch(() => {});
}

/** Calls back when another tab of this browser logs in or out: this one goes along. */
export function onOtherTab(changed: () => void) {
  const on = (e: StorageEvent) => {
    if (e.key === TOKEN_KEY || e.key === USER_KEY || e.key === null) changed(); // null: everything was cleared
  };
  window.addEventListener('storage', on);
  return () => window.removeEventListener('storage', on);
}

/** Fired on window when the server no longer accepts the saved login. */
export const LOGIN_EXPIRED = 'kb:login-expired';

export class ApiError extends Error {
  status: number;
  body: any;
  constructor(status: number, message: string, body: any) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

declare global {
  var kbFirst: { path: string; reply: Promise<Response> } | undefined;
}
/** The match, which public/boot.js asked for while this script was still on its way. Good for one use. */
function first(method: string, path: string) {
  const early = globalThis.kbFirst;
  if (method !== 'GET' || early?.path !== `/api${path}`) return null;
  globalThis.kbFirst = undefined;
  return early.reply;
}

/** A page that reads something gives up after this long and asks again. Generous: a slow 2G needs some 20 s for the match. */
const READ_TIMEOUT_MS = 30_000;
const isTimeout = (e: unknown) => (e as Error)?.name === 'TimeoutError';

export async function api<T = any>(
  path: string,
  opts: {
    method?: string;
    body?: unknown;
    /** Loaded by the page itself, not asked for by the fan: an expired login just logs out. */ quiet?: boolean;
  } = {},
): Promise<T> {
  const token = session.token;
  const method = opts.method ?? (opts.body !== undefined ? 'POST' : 'GET');
  let res: Response;
  const failed = (e: unknown) =>
    new ApiError(
      0,
      isTimeout(e)
        ? 'The server is taking too long to answer.'
        : navigator.onLine === false
          ? 'You are offline. Check your connection.'
          : 'The server could not be reached. Check your connection.',
      null,
    );
  try {
    res = await (first(method, path) ??
      fetch(`/api${path}`, {
        method,
        headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: method === 'GET' ? AbortSignal.timeout?.(READ_TIMEOUT_MS) : undefined, // iPhones before iOS 16 don't have it
      }));
  } catch (e) {
    throw failed(e);
  }
  const body = await res.json().catch((e) => {
    if (res.ok) throw failed(e); // cut off in the middle: that is no answer, and not an empty one
    return {};
  });
  if (!res.ok) {
    // The login has expired (or the account is gone): forget it, and let the page ask for a new one.
    if (res.status === 401 && token) {
      session.clear();
      window.dispatchEvent(new CustomEvent(LOGIN_EXPIRED, { detail: { quiet: !!opts.quiet } }));
      throw new ApiError(401, 'Your login has expired. Please log in again.', body);
    }
    const loggedOut = res.status === 401 && !path.startsWith('/auth/'); // no login went along
    throw new ApiError(res.status, loggedOut ? 'Please log in first.' : (body?.error ?? `Request failed (${res.status})`), body);
  }
  // Saved for offline use by the service worker: say when, so nobody mistakes it for live data.
  if (res.headers.get('x-kb-offline') && body && typeof body === 'object')
    body.offlineSince = Date.parse(res.headers.get('date') ?? '') || Date.now() - 60_000;
  return body as T;
}
