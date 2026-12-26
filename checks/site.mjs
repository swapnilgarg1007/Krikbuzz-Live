/** What the checks in this folder share: the site's address, its API, and waiting for a new version to be live. */
export const APP = (process.env.APP_URL ?? 'https://krikbuzz-live.onrender.com').replace(/\/$/, '');
export const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
export const call = (path, body, token) =>
  fetch(`${APP}/api${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
export const api = async (...request) => (await call(...request)).json();
export const login = async () =>
  (await api('/auth/login', { email: process.env.ADMIN_EMAIL ?? 'admin@krikbuzz.dev', password: process.env.ADMIN_PASSWORD })).token;

/** On GitHub: right after a push the site still runs the version before. */
export async function newVersion() {
  for (let i = 0; process.env.GITHUB_SHA && i < 60; i++) {
    const live = await fetch(`${APP}/api/health`).then(
      (r) => r.headers.get('x-commit'),
      () => null,
    );
    if (live === process.env.GITHUB_SHA) return console.log(`version ${live.slice(0, 7)} is live`);
    await pause(10_000);
  }
}
