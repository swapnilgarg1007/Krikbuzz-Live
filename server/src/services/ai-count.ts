import { q } from '../db.js';
import { llmEnabled, shareCounts } from '../ai/llm.js';

/** Adds to one of the day's totals, for all servers at once, and says what it is now. */
async function add(key: string, calls: number): Promise<number> {
  const r = await q(
    `INSERT INTO settings (key, value) VALUES ($1, $2::int::text)
     ON CONFLICT (key) DO UPDATE SET value = (settings.value::int + $2::int)::text RETURNING value`,
    [key, calls],
  );
  return Number(r.rows[0].value);
}

let busy = Promise.resolve();
/** One at a time, so nothing is added twice. */
export const saveAiCounts = () =>
  (busy = busy.then(() => shareCounts(add)).catch((e) => console.warn('[llm] calls not counted, trying again later:', e.message)));

/** Goes on from the calls that were made before this server started, and keeps the count from then on. */
export async function keepAiCounts() {
  if (!llmEnabled()) return;
  await saveAiCounts();
  setInterval(saveAiCounts, 60_000).unref();
  const old = () =>
    q(`DELETE FROM settings WHERE key LIKE 'ai 2%' AND key < 'ai ' || to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD')`).catch(() => {});
  void old();
  setInterval(old, 12 * 60 * 60_000).unref();
}
