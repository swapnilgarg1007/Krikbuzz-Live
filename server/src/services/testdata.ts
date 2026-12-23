import { q } from '../db.js';
import { matchListChanged } from './balls.js';

/**
 * Test data must never show to fans, and a real tester must never be mistaken for it.
 * Only ONE domain is ours: contract.test (.test is reserved by RFC 2606, so nobody can
 * own an address there). Our automated tests sign up with it; those accounts are hidden
 * from the demo's leaderboard and chat, and removed on every start and every hour.
 * Any other address, test.dev or test.io included, is an ordinary fan.
 */
export const TEST_DOMAIN = 'contract.test';

/** SQL condition: true for our own automated-test accounts, given the users table alias. */
export const isTestEmailSql = (alias = 'u') => `${alias}.email LIKE '%@${TEST_DOMAIN}'`;
/** SQL condition: true for everyone else. */
export const realUser = (alias = 'u') => `NOT (${isTestEmailSql(alias)})`;

export async function purgeTestData(opts: { matches?: boolean } = {}) {
  const users = await q(`DELETE FROM users u WHERE ${isTestEmailSql('u')} AND u.role <> 'admin' RETURNING id`);
  const matches = opts.matches === false
    ? { rowCount: 0 }
    : await q(`DELETE FROM matches WHERE id <> 'demo' RETURNING id`);
  matchListChanged();
  return { users: users.rowCount ?? 0, matches: matches.rowCount ?? 0 };
}
