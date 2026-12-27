import { ballNumber, howOut } from '../cricket/types.js';
import * as webpush from 'web-push';
import { q } from '../db.js';
import { config } from '../config.js';
import { onBallStored } from './balls.js';

/**
 * Bonus: real Web Push for wickets (works with the app closed).
 * VAPID keys come from env; if absent they are generated once and stored in
 * the DB, so subscriptions survive restarts with zero setup.
 */
let publicKey = '';

export async function initPush() {
  let pub = config.vapidPublic,
    priv = config.vapidPrivate;
  if (!pub || !priv) {
    const r = await q(`SELECT key, value FROM settings WHERE key IN ('vapid_public','vapid_private')`);
    const m = Object.fromEntries(r.rows.map((x) => [x.key, x.value]));
    if (m.vapid_public && m.vapid_private) {
      pub = m.vapid_public;
      priv = m.vapid_private;
    } else {
      const k = webpush.generateVAPIDKeys();
      await q(`INSERT INTO settings (key, value) VALUES ('vapid_public',$1),('vapid_private',$2) ON CONFLICT (key) DO NOTHING`, [
        k.publicKey,
        k.privateKey,
      ]);
      const again = Object.fromEntries(
        (await q(`SELECT key, value FROM settings WHERE key IN ('vapid_public','vapid_private')`)).rows.map((x) => [x.key, x.value]),
      );
      pub = again.vapid_public;
      priv = again.vapid_private;
    }
  }
  webpush.setVapidDetails('mailto:admin@krikbuzz.dev', pub, priv);
  publicKey = pub;
}

export const vapidPublicKey = () => publicKey;

/**
 * Only real browser push services are accepted as endpoints. Without this, anyone
 * could register an arbitrary URL and make the server POST to it on every
 * wicket (server-side request forgery).
 */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/, // Chrome, Edge (Chromium), Android
  /^updates\.push\.services\.mozilla\.com$/,
  /\.push\.services\.mozilla\.com$/, // Firefox
  /^web\.push\.apple\.com$/,
  /\.push\.apple\.com$/, // Safari / iOS
  /\.notify\.windows\.com$/, // legacy Edge / Windows
];

export function isAllowedPushEndpoint(endpoint: string) {
  let u: URL;
  try {
    u = new URL(endpoint);
  } catch {
    return false;
  }
  if (process.env.PUSH_ALLOW_ANY_ENDPOINT === 'true' && process.env.NODE_ENV !== 'production') return true; // local tests only
  return u.protocol === 'https:' && PUSH_HOSTS.some((h) => h.test(u.hostname));
}

const B64URL = /^[A-Za-z0-9_-]+={0,2}$/;

/** Alerts are for the match being played and this many after it. An open page renews them at every new match. */
const MATCHES_AFTER = 1;

/**
 * Also renews one. The demo match never ends, so without a limit one tap on Alerts would
 * mean a notification a minute, day and night, for good.
 */
export async function saveSubscription(sub: any, matchId: string, userId: number | null) {
  if (typeof sub?.endpoint !== 'string' || sub.endpoint.length > 1000 || !isAllowedPushEndpoint(sub.endpoint))
    throw new Error('invalid subscription');
  // A key of the wrong length can't be used: it would fail at every wicket.
  const bytes = (key: unknown) => (typeof key === 'string' && B64URL.test(key) ? Buffer.from(key, 'base64url').length : 0);
  if (bytes(sub?.keys?.p256dh) !== 65 || bytes(sub?.keys?.auth) !== 16) throw new Error('invalid subscription');
  const clean = { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } };
  const saved = await q(
    `INSERT INTO push_subscriptions (endpoint, user_id, match_id, data, until_cycle) SELECT $1, $2, id, $4, cycle + $5 FROM matches WHERE id = $3
     ON CONFLICT (endpoint) DO UPDATE SET match_id = EXCLUDED.match_id, data = EXCLUDED.data, until_cycle = EXCLUDED.until_cycle, user_id = COALESCE(EXCLUDED.user_id, push_subscriptions.user_id)`,
    [clean.endpoint, userId, matchId, JSON.stringify(clean), MATCHES_AFTER],
  );
  if (!saved.rowCount) throw new Error('unknown match');
}

export async function removeSubscription(endpoint: string) {
  await q('DELETE FROM push_subscriptions WHERE endpoint = $1', [endpoint]);
}

/** Alerts that ended, and that no page has renewed since. */
export const removeEndedSubscriptions = () =>
  q('DELETE FROM push_subscriptions p USING matches m WHERE m.id = p.match_id AND p.until_cycle < m.cycle');

/** What an alert says, and where a click on it goes. The tag keeps it to one alert per wicket. */
export function wicketNotification(b: {
  matchId: string;
  seq: number;
  battingTeam: string;
  dismissed: string | null;
  wicketKind: string | null;
  bowler: string;
  over: number;
  ballInOver: number;
}) {
  return {
    title: `WICKET! ${b.battingTeam}`,
    body: `${b.dismissed} ${howOut(b as any)} (${ballNumber({ legal: true, ...(b as any) })})`,
    tag: `wicket-${b.matchId}-${b.seq}`,
    url: `/#/match/${encodeURIComponent(b.matchId)}/live`,
  };
}

/** So many alerts may be on their way at once. */
const ON_THEIR_WAY = 50;

/**
 * Every alert is encrypted and signed for one phone, about 20 ms of work for the free host's share of a processor. All
 * of them in one go held the match up: with 150 phones the next ball was late. So they start one after another, and in
 * between everything else gets its turn.
 */
export async function sendToAll<T>(phones: T[], send: (phone: T) => Promise<unknown>) {
  const flying = new Set<Promise<unknown>>();
  for (const phone of phones) {
    if (flying.size >= ON_THEIR_WAY) await Promise.race(flying);
    const one: Promise<unknown> = send(phone)
      .catch((e) => console.warn('[push]', e?.message))
      .finally(() => flying.delete(one));
    flying.add(one);
    await new Promise((ok) => setImmediate(ok));
  }
  await Promise.all(flying);
}

export function registerPushHook() {
  onBallStored(async (b) => {
    if (!b.wicket || !publicKey) return;
    const subs = await q('SELECT endpoint, data FROM push_subscriptions WHERE match_id = $1 AND until_cycle >= $2', [b.matchId, b.cycle]);
    const payload = JSON.stringify(wicketNotification(b));
    await sendToAll(subs.rows, async (s) => {
      try {
        await webpush.sendNotification(s.data, payload, { TTL: 60, urgency: 'high' });
      } catch (e: any) {
        if (e.statusCode === 404 || e.statusCode === 410) return removeSubscription(s.endpoint); // subscription expired
        console.warn('[push] send failed', e.statusCode ?? e.message);
      }
    });
  });
}
