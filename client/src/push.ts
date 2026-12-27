import { api } from './api';
import { matchHash } from './hooks/useRoute';

/** Web Push (bonus): subscribe this browser to wicket alerts for a match. */
export const pushSupported = () =>
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

/** Safari on an iPhone or iPad: Apple gives alerts only to sites opened from the Home Screen. */
export const pushNeedsHomeScreen = () => !pushSupported() && (navigator as { standalone?: boolean }).standalone === false;

function urlBase64ToUint8Array(base64: string) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

const registration = () => navigator.serviceWorker.getRegistration();

export async function isPushOn() {
  if (!pushSupported()) return false;
  const reg = await registration();
  return !!(await reg?.pushManager.getSubscription());
}

/** Why turning alerts on failed, in words a fan can act on. */
export class PushError extends Error {}

const FIRST = 'alerts-on';

/**
 * A first alert as soon as they are on, so a fan sees at once that they come through. False if Windows hides what
 * this browser shows. It can, whatever the site was allowed, and then the alert isn't in the browser's own list
 * either: on a PC it was never there with the Windows setting off, and within 50 ms with it on. Other systems
 * haven't been tried, so nothing is claimed about them.
 */
async function firstAlert(reg: ServiceWorkerRegistration, matchId: string) {
  try {
    await reg.showNotification('Wicket alerts are on', {
      body: 'The next wicket comes like this, even with the site closed. For this match and the next one.',
      tag: FIRST,
      renotify: true, // also if an earlier one is still there
      icon: '/icon-192.png',
      badge: '/badge-96.png',
      data: { url: `/${matchHash(matchId)}` },
    } as NotificationOptions);
    if (!/Windows/.test(navigator.userAgent)) return true;
    for (let i = 0; i < 10; i++) {
      if ((await reg.getNotifications({ tag: FIRST })).length) return true;
      await new Promise((r) => setTimeout(r, 100));
    }
    return false;
  } catch {
    return true;
  }
}

/** Turns alerts on. False if they are on, but Windows is hiding them. */
export async function enablePush(matchId: string): Promise<boolean> {
  if (Notification.permission === 'denied')
    throw new PushError('Notifications are blocked for this site. Allow them from the lock icon in the address bar, then try again.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new PushError('Alerts need notification permission. Tap Alerts again and choose Allow.');
  const reg = (await registration()) ?? (await navigator.serviceWorker.register('/sw.js'));
  await navigator.serviceWorker.ready;
  let publicKey: string | null = null;
  try {
    ({ publicKey } = await api('/push/key'));
  } catch {
    /* handled below */
  }
  if (!publicKey) throw new PushError("Couldn't reach the alert service. Check your connection and try again.");
  let sub: PushSubscription;
  try {
    let timer = 0;
    const tooLong = new Promise<never>((_, reject) => {
      timer = window.setTimeout(
        () => reject(new PushError("Your browser's push service isn't answering. Check your connection and try again in a minute.")),
        60_000,
      );
    });
    sub = await Promise.race([
      reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) }),
      tooLong,
    ]).finally(() => clearTimeout(timer));
  } catch (e) {
    console.warn('[push] subscribe failed', e);
    if (e instanceof PushError) throw e;
    throw new PushError(
      'This browser didn\'t allow push. In Brave, turn on "Use Google services for push messaging" in Settings > Privacy; in private windows push is off.',
    );
  }
  try {
    await api('/push/subscribe', { body: { subscription: sub.toJSON(), matchId } });
  } catch (e) {
    await sub.unsubscribe().catch(() => {});
    throw new PushError(`The server didn't accept this browser for alerts (${(e as Error).message}).`);
  }
  return firstAlert(reg, matchId);
}

/** Alerts last for this match and the next one, so a page that is open says it still wants them. */
export async function renewPush(matchId: string) {
  if (!pushSupported()) return;
  const sub = await (await registration())?.pushManager.getSubscription();
  if (sub) await api('/push/subscribe', { body: { subscription: sub.toJSON(), matchId } });
}

export async function disablePush() {
  const reg = await registration();
  const sub = await reg?.pushManager.getSubscription();
  if (!reg || !sub) return;
  for (const n of await reg.getNotifications({ tag: FIRST }).catch(() => [])) n.close(); // it says they are on
  await api('/push/unsubscribe', { body: { endpoint: sub.endpoint } }).catch(() => {});
  await sub.unsubscribe();
}
