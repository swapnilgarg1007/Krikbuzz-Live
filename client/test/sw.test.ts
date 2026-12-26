import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

/** The service worker, run against stand-ins for the browser. */
function worker(tabs: { url: string; focus: () => unknown; postMessage: (m: unknown) => void }[] = []) {
  const on: Record<string, (e: any) => void> = {},
    shown: any[] = [],
    opened: string[] = [];
  const self = {
    addEventListener: (type: string, run: (e: any) => void) => {
      on[type] = run;
    },
    registration: {
      showNotification: async (title: string, o: object) => {
        shown.push({ title, ...o });
      },
    },
    clients: {
      matchAll: async () => tabs,
      openWindow: async (url: string) => {
        opened.push(url);
      },
    },
  };
  new Function('self', 'location', 'caches', 'fetch', readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'))(
    self,
    { origin: 'https://kb.test' },
    {},
    () => {
      throw new Error('no network');
    },
  );
  const fire = async (type: string, event: object) => {
    let done: unknown;
    on[type]({
      ...event,
      waitUntil: (p: unknown) => {
        done = p;
      },
    });
    await done;
  };
  return { fire, shown, opened };
}
const click = () => ({ notification: { close: vi.fn(), data: { url: '/#/match/demo/live' } } });

describe('service worker: wicket alerts', () => {
  it('shows what the server sent, one alert per wicket', async () => {
    const w = worker();
    await w.fire('push', {
      data: {
        json: () => ({
          title: 'WICKET! Mumbai Mavericks',
          body: 'Shah lbw b Murali (8.4)',
          tag: 'wicket-demo-52',
          url: '/#/match/demo/live',
        }),
      },
    });
    expect(w.shown).toMatchObject([
      { title: 'WICKET! Mumbai Mavericks', body: 'Shah lbw b Murali (8.4)', tag: 'wicket-demo-52', data: { url: '/#/match/demo/live' } },
    ]);
  });
  it('shows something even if the message cannot be read (Chrome insists)', async () => {
    const w = worker();
    await w.fire('push', {
      data: {
        json: () => {
          throw new Error('not JSON');
        },
      },
    });
    expect(w.shown).toHaveLength(1);
  });
  it('a click opens the match when the site is closed', async () => {
    const w = worker(),
      e = click();
    await w.fire('notificationclick', e);
    expect(e.notification.close).toHaveBeenCalled();
    expect(w.opened).toEqual(['/#/match/demo/live']);
  });
  it('a click brings an open tab to the front and tells it where to go', async () => {
    const tab = { url: 'https://kb.test/#/', focus: vi.fn(async () => {}), postMessage: vi.fn() },
      w = worker([{ url: 'https://other.test/', focus: vi.fn(), postMessage: vi.fn() }, tab]);
    await w.fire('notificationclick', click());
    expect(tab.focus).toHaveBeenCalled();
    expect(tab.postMessage).toHaveBeenCalledWith({ open: '/#/match/demo/live' });
    expect(w.opened).toEqual([]);
  });
  it('a click opens the match if the tab it found is gone by then', async () => {
    const w = worker([{ url: 'https://kb.test/#/', focus: () => Promise.reject(new Error('closed')), postMessage: vi.fn() }]);
    await w.fire('notificationclick', click());
    expect(w.opened).toEqual(['/#/match/demo/live']);
  });
});
