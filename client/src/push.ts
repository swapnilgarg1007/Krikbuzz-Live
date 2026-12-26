import { api } from './api';

/** Web Push (bonus): subscribe this browser to wicket alerts for a match. */
export const pushSupported = () =>
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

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

export async function enablePush(matchId: string): Promise<true> {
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
  return true;
}

/** Alerts last for this match and the next one, so a page that is open says it still wants them. */
export async function renewPush(matchId: string) {
  if (!pushSupported()) return;
  const sub = await (await registration())?.pushManager.getSubscription();
  if (sub) await api('/push/subscribe', { body: { subscription: sub.toJSON(), matchId } });
}

export async function disablePush() {
  const sub = await (await registration())?.pushManager.getSubscription();
  if (!sub) return;
  await api('/push/unsubscribe', { body: { endpoint: sub.endpoint } }).catch(() => {});
  await sub.unsubscribe();
}
