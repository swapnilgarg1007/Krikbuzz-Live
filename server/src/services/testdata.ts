import { q } from '../db.js';

/**
 * Test data must never show to fans. Automated test accounts use reserved
 * email domains; they are hidden from the leaderboard and chat, and removed
 * (with their chat and predictions, by FK cascade) on every start and after
 * each test run. Every match except the always-live `demo` is a test match.
 */
export const TEST_EMAIL_DOMAINS = ['test.dev', 't.dev', 'test.io', 'contract.test'];
const domainRe = `@(${TEST_EMAIL_DOMAINS.map((d) => d.replace(/\./g, '\\.')).join('|')})$`;

/** SQL condition that is true for a real (non-test) user, given the users table alias. */
export const realUser = (alias = 'u') => `${alias}.email !~* '${domainRe}'`;

export const isTestEmail = (email: string) => new RegExp(domainRe, 'i').test(email);

export async function purgeTestData(opts: { matches?: boolean } = {}) {
  const users = await q(`DELETE FROM users u WHERE NOT (${realUser('u')}) AND u.role <> 'admin' RETURNING id`);
  const matches = opts.matches === false
    ? { rowCount: 0 }
    : await q(`DELETE FROM matches WHERE id <> 'demo' RETURNING id`);
  return { users: users.rowCount ?? 0, matches: matches.rowCount ?? 0 };
}
