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

export async function api<T = any>(
  path: string,
  opts: {
    method?: string;
    body?: unknown;
    /** Loaded by the page itself, not asked for by the fan: an expired login just logs out. */ quiet?: boolean;
  } = {},
): Promise<T> {
  const token = session.token;
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'You appear to be offline. Check your connection.', null);
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    // The login has expired (or the account is gone): forget it, and let the page ask for a new one.
    if (res.status === 401 && token) {
      session.clear();
      window.dispatchEvent(new CustomEvent(LOGIN_EXPIRED, { detail: { quiet: !!opts.quiet } }));
      throw new ApiError(401, 'Your login has expired. Please log in again.', body);
    }
    throw new ApiError(res.status, body?.error ?? `Request failed (${res.status})`, body);
  }
  // Saved for offline use by the service worker: say when, so nobody mistakes it for live data.
  if (res.headers.get('x-kb-offline') && body && typeof body === 'object')
    body.offlineSince = Date.parse(res.headers.get('date') ?? '') || Date.now() - 60_000;
  return body as T;
}
