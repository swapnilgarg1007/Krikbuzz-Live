import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { disablePush, enablePush, PushError, pushNeedsHomeScreen, pushSupported } from '../src/push';

const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36';

/** A browser as far as alerts go. `hides`: the system shows none of them, so they are never in the browser's list. */
function browser({ userAgent = ANDROID, hides = false, permission = 'granted', refused = false } = {}) {
  const listed: any[] = [],
    shown: any[] = [],
    asked: string[] = [];
  let subscribed = false;
  const sub = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/x',
    toJSON: () => ({ endpoint: sub.endpoint, keys: { p256dh: 'p', auth: 'a' } }),
    unsubscribe: async () => {
      subscribed = false;
      return true;
    },
  };
  const reg = {
    pushManager: {
      subscribe: async () => {
        subscribed = true;
        return sub;
      },
      getSubscription: async () => (subscribed ? sub : null),
    },
    showNotification: async (title: string, o: { tag: string }) => {
      const n = { title, ...o, close: () => listed.splice(listed.indexOf(n), 1) };
      shown.push(n);
      if (!hides) listed.push(n);
    },
    getNotifications: async ({ tag }: { tag: string }) => listed.filter((n) => n.tag === tag),
  };
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('PushManager', class {});
  vi.stubGlobal('Notification', { permission, requestPermission: async () => permission });
  vi.stubGlobal('navigator', { userAgent, serviceWorker: { getRegistration: async () => reg, ready: Promise.resolve(reg) } });
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url);
    if (url.endsWith('/push/key')) return Response.json({ publicKey: 'BPabcdef' });
    return refused ? Response.json({ error: 'Too many requests' }, { status: 429 }) : Response.json({ ok: true }, { status: 201 });
  });
  return { shown, listed, asked, on: () => subscribed };
}

describe('turning wicket alerts on', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const settled = async <T>(p: Promise<T>) => {
    p.catch(() => {});
    await vi.advanceTimersByTimeAsync(5000);
    return p;
  };

  it('shows a first alert at once, and a click on it opens the match', async () => {
    const b = browser();
    await expect(settled(enablePush('demo'))).resolves.toBe(true);
    expect(b.shown).toHaveLength(1);
    expect(b.shown[0]).toMatchObject({ title: 'Wicket alerts are on', tag: 'alerts-on', data: { url: '/#/match/demo/live' } });
    expect(b.asked).toEqual(['/api/push/key', '/api/push/subscribe']);
  });
  it('says so when Windows hides them, and only then', async () => {
    browser({ userAgent: WINDOWS, hides: true });
    await expect(settled(enablePush('demo'))).resolves.toBe(false);
    browser({ userAgent: WINDOWS });
    await expect(settled(enablePush('demo'))).resolves.toBe(true);
    browser({ userAgent: ANDROID, hides: true }); // not known to mean anything there
    await expect(settled(enablePush('demo'))).resolves.toBe(true);
  });
  it('shows none, and leaves nothing behind, when the server or the fan says no', async () => {
    const full = browser({ refused: true });
    await expect(settled(enablePush('demo'))).rejects.toThrow(/didn't accept this browser for alerts \(Too many requests\)/);
    expect([full.shown.length, full.on()]).toEqual([0, false]);
    const blocked = browser({ permission: 'denied' });
    await expect(settled(enablePush('demo'))).rejects.toThrow(PushError);
    expect([blocked.shown.length, blocked.on(), blocked.asked.length]).toEqual([0, false, 0]);
  });
  it('takes the first alert away when they are turned off: it says that they are on', async () => {
    const b = browser();
    await settled(enablePush('demo'));
    expect(b.listed).toHaveLength(1);
    await settled(disablePush());
    expect([b.listed.length, b.on()]).toEqual([0, false]);
    expect(b.asked.at(-1)).toBe('/api/push/unsubscribe');
  });
  it('knows an iPhone page that has to go to the Home Screen first', () => {
    vi.stubGlobal('window', globalThis);
    const page = (n: object) => {
      vi.stubGlobal('navigator', n);
      return [pushSupported(), pushNeedsHomeScreen()];
    };
    expect(page({ serviceWorker: {}, standalone: false })).toEqual([false, true]); // Safari
    expect(page({ serviceWorker: {}, standalone: true })).toEqual([false, false]); // an old iPhone, from the Home Screen
    expect(page({ serviceWorker: {} })).toEqual([false, false]); // any other browser without alerts
    browser();
    expect([pushSupported(), pushNeedsHomeScreen()]).toEqual([true, false]);
  });
});
