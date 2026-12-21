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
  await q(`CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  let pub = config.vapidPublic, priv = config.vapidPrivate;
  if (!pub || !priv) {
    const r = await q(`SELECT key, value FROM settings WHERE key IN ('vapid_public','vapid_private')`);
    const m = Object.fromEntries(r.rows.map((x) => [x.key, x.value]));
    if (m.vapid_public && m.vapid_private) { pub = m.vapid_public; priv = m.vapid_private; }
    else {
      const k = webpush.generateVAPIDKeys();
      await q(`INSERT INTO settings (key, value) VALUES ('vapid_public',$1),('vapid_private',$2) ON CONFLICT (key) DO NOTHING`, [k.publicKey, k.privateKey]);
      const again = Object.fromEntries((await q(`SELECT key, value FROM settings WHERE key IN ('vapid_public','vapid_private')`)).rows.map((x) => [x.key, x.value]));
      pub = again.vapid_public; priv = again.vapid_private;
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
  /^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/,      // Chrome, Edge (Chromium), Android
  /^updates\.push\.services\.mozilla\.com$/, /\.push\.services\.mozilla\.com$/, // Firefox
  /^web\.push\.apple\.com$/, /\.push\.apple\.com$/,             // Safari / iOS
  /\.notify\.windows\.com$/,                                       // legacy Edge / Windows
];

export function isAllowedPushEndpoint(endpoint: string) {
  let u: URL;
  try { u = new URL(endpoint); } catch { return false; }
  if (process.env.PUSH_ALLOW_ANY_ENDPOINT === 'true' && process.env.NODE_ENV !== 'production') return true; // local tests only
  return u.protocol === 'https:' && PUSH_HOSTS.some((h) => h.test(u.hostname));
}

const B64URL = /^[A-Za-z0-9_-]+={0,2}$/;

export async function saveSubscription(sub: any, matchId: string, userId: number | null) {
  if (typeof sub?.endpoint !== 'string' || sub.endpoint.length > 1000 || !isAllowedPushEndpoint(sub.endpoint)) throw new Error('invalid subscription');
  if (typeof sub?.keys?.p256dh !== 'string' || typeof sub?.keys?.auth !== 'string' || !B64URL.test(sub.keys.p256dh) || !B64URL.test(sub.keys.auth)) {
    throw new Error('invalid subscription');
  }
  const clean = { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } };
  const exists = await q('SELECT 1 FROM matches WHERE id = $1', [matchId]);
  if (!exists.rowCount) throw new Error('unknown match');
  await q(
    `INSERT INTO push_subscriptions (endpoint, user_id, match_id, data) VALUES ($1,$2,$3,$4)
     ON CONFLICT (endpoint) DO UPDATE SET match_id = EXCLUDED.match_id, data = EXCLUDED.data, user_id = COALESCE(EXCLUDED.user_id, push_subscriptions.user_id)`,
    [clean.endpoint, userId, matchId, JSON.stringify(clean)]);
}

export async function removeSubscription(endpoint: string) {
  await q('DELETE FROM push_subscriptions WHERE endpoint = $1', [endpoint]);
}

/** Same title/body/tag as the in-app alert, so the browser shows one notification, not two. */
export function wicketNotification(b: { matchId: string; seq: number; battingTeam: string; dismissed: string | null; wicketKind: string | null; bowler: string; over: number; ballInOver: number }) {
  return {
    title: `WICKET! ${b.battingTeam}`,
    body: `${b.dismissed} ${howOut(b as any)} (${ballNumber({ legal: true, ...(b as any) })})`,
    tag: `wicket-${b.matchId}-${b.seq}`,
    url: '/',
  };
}

export function registerPushHook() {
  onBallStored(async (b) => {
    if (!b.wicket || !publicKey) return;
    const subs = await q('SELECT endpoint, data FROM push_subscriptions WHERE match_id = $1', [b.matchId]);
    const payload = JSON.stringify(wicketNotification(b));
    await Promise.all(subs.rows.map((s) => webpush.sendNotification(s.data, payload, { TTL: 60, urgency: 'high' }).catch((e) => {
      if (e.statusCode === 404 || e.statusCode === 410) return removeSubscription(s.endpoint); // subscription expired
      console.warn('[push] send failed', e.statusCode ?? e.message);
    })));
  });
}
