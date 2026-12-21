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

export async function saveSubscription(sub: any, matchId: string, userId: number | null) {
  if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) throw new Error('invalid subscription');
  await q(
    `INSERT INTO push_subscriptions (endpoint, user_id, match_id, data) VALUES ($1,$2,$3,$4)
     ON CONFLICT (endpoint) DO UPDATE SET match_id = EXCLUDED.match_id, data = EXCLUDED.data, user_id = COALESCE(EXCLUDED.user_id, push_subscriptions.user_id)`,
    [sub.endpoint, userId, matchId, JSON.stringify(sub)]);
}

export async function removeSubscription(endpoint: string) {
  await q('DELETE FROM push_subscriptions WHERE endpoint = $1', [endpoint]);
}

export function registerPushHook() {
  onBallStored(async (b) => {
    if (!b.wicket || !publicKey) return;
    const subs = await q('SELECT endpoint, data FROM push_subscriptions WHERE match_id = $1', [b.matchId]);
    const payload = JSON.stringify({
      title: `WICKET! ${b.battingTeam}`,
      body: `${b.dismissed} ${b.wicketKind}${b.wicketKind === 'run out' ? '' : ` b ${b.bowler}`} (${b.over}.${b.ballInOver})`,
      tag: `wicket-${b.matchId}-${b.seq}`,
    });
    await Promise.all(subs.rows.map((s) => webpush.sendNotification(s.data, payload, { TTL: 60 }).catch((e) => {
      if (e.statusCode === 404 || e.statusCode === 410) return removeSubscription(s.endpoint); // expired
    })));
  });
}
