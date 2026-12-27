/**
 * The site as a fan uses it, in a real Chrome, on a phone and on a laptop: does the score move by itself, can
 * two fans talk, is a pick kept, what happens without a network, does anything jump, is everything big enough
 * to read and to tap. ci.yml runs it on every push against a server of its own, never against the live site.
 *
 *   npm i --no-save playwright-core@1 axe-core@4 && APP_URL=http://localhost:8080 node checks/pages.mjs
 *
 * BROWSER=firefox or BROWSER=webkit (what Safari is built on) runs it there: browsers.yml.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import { chromium, firefox, webkit } from 'playwright-core';

const APP = (process.env.APP_URL ?? 'http://localhost:8080').replace(/\/$/, '');
const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const KIND = process.env.BROWSER ?? 'chrome';
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, ...(KIND !== 'firefox' && { isMobile: true }) }; // Firefox here has no phone mode, only the size
const SMALL_PHONE = { ...PHONE, viewport: { width: 340, height: 700 } };
const LAPTOP = { viewport: { width: 1440, height: 900 } };
const TABS = ['live', 'scorecard', 'predict', 'leaderboard', 'ask', 'chat'];

const failures = [];
const check = (ok, what, seen = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok || seen === '' ? '' : `: ${typeof seen === 'string' ? seen : JSON.stringify(seen)}`}`);
  if (!ok) failures.push(what);
};
/** Waits until `f` gives something true, and returns it. */
async function until(f, ms = 15_000) {
  for (const end = Date.now() + ms; ;) {
    const r = await f().catch(() => null);
    if (r || Date.now() > end) return r;
    await new Promise((ok) => setTimeout(ok, 100));
  }
}

const browser =
  KIND === 'chrome' ? await chromium.launch({ channel: 'chrome', args: ['--no-sandbox'] }) : await { firefox, webkit }[KIND].launch();
console.log(`${KIND} ${browser.version()}`);
/** A new visitor. What goes wrong on his page is noted. */
async function visit(screen, path, app = APP) {
  const ctx = await browser.newContext(screen),
    page = await ctx.newPage(),
    errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (
      m.type() === 'error' &&
      !/ERR_INTERNET_DISCONNECTED|Failed to load resource|can.t establish a connection|WebSocket connection to .* failed|NS_ERROR_OFFLINE|due to access control checks/.test(
        m.text(),
      )
    )
      errors.push(m.text());
  });
  await page.goto(app + path);
  return {
    ctx,
    page,
    errors,
    text: (s) =>
      page
        .locator(s)
        .first()
        .textContent({ timeout: 1000 })
        .then((t) => t.trim()),
  };
}
const badge = (v) => v.text('.sb .status-wrap .pill');

async function live() {
  for (const [name, screen] of [
    ['phone', PHONE],
    ['laptop', LAPTOP],
  ]) {
    const v = await visit(screen, '/#/match/demo/live');
    check(await until(async () => (await badge(v)) === 'Live'), `${name}: the match opens and is live`);
    const newest = () => v.text('.feed-list .feed-over'),
      first = await newest();
    check(await until(async () => (await newest()) !== first, 8_000), `${name}: the next ball comes by itself`);
    const top = await v.page
      .locator('.sb-line')
      .evaluate((e) => e.getBoundingClientRect().bottom)
      .catch(() => null);
    check(
      top && top < screen.viewport.height + 60,
      `${name}: the newest line of commentary is on the first screen`,
      `it ends at ${top} px`,
    );
    const rows = () => v.page.locator('.feed-item').count(),
      more = v.page.getByRole('button', { name: /Show older balls/ });
    if (await more.count()) {
      const n = await rows();
      await more.click();
      check(n === 20 && (await rows()) > 20, `${name}: older balls on request`, n);
    }
    check(!v.errors.length, `${name}: nothing goes wrong on the page`, v.errors);
    await v.ctx.close();
  }
}

/** Text of 12 px or more, targets of 44 px for a finger, nothing cut off or wider than the screen, no barrier that axe-core knows. */
async function readable() {
  for (const [name, screen] of [
    ['small phone', SMALL_PHONE],
    ['phone', PHONE],
    ['laptop', LAPTOP],
  ]) {
    const v = await visit(screen, '/#/'),
      bad = [];
    for (const path of ['#/', '#/ai', ...TABS.map((t) => `#/match/demo/${t}`)]) {
      await v.page.goto(`${APP}/${path}`);
      await v.page.waitForTimeout(700);
      const found = await v.page.evaluate((touch) => {
        const seen = (e) => e.getClientRects().length && !e.closest('.sr-only') && !e.matches('.skip-link'),
          name = (e) => `"${(e.getAttribute('aria-label') || e.textContent || e.id).trim().slice(0, 30)}"`;
        const all = [...document.querySelectorAll('body *')].filter(seen),
          least = touch ? 43.5 : 24;
        return [
          ...all
            .filter(
              (e) =>
                [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 12,
            )
            .map((e) => `small text ${name(e)}`),
          ...all
            .filter((e) => e.matches('button, a[href], summary, input'))
            .filter((e) => {
              const r = e.getBoundingClientRect();
              return r.width < least || r.height < least;
            })
            .map((e) => `small target ${name(e)}`),
          ...(touch
            ? all
                .filter((e) => e.matches('input') && parseFloat(getComputedStyle(e).fontSize) < 16)
                .map((e) => `an iPhone zooms in on ${name(e)}`)
            : []),
          ...(document.documentElement.scrollWidth > innerWidth + 1 ? ['wider than the screen'] : []),
        ];
      }, !!screen.hasTouch);
      await v.page.evaluate(AXE);
      const axe = async () =>
        (await v.page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }))).violations.map(
          (x) => `${x.id}: ${x.nodes[0].html.slice(0, 80)}`,
        );
      let barriers = await axe();
      // A wicket's banner takes a third of a second to fade in, and half-way it is hard to read. What is wrong with a page is still wrong a moment later.
      if (barriers.length) {
        await v.page.waitForTimeout(1_000);
        const again = await axe();
        barriers = barriers.filter((x) => again.includes(x));
      }
      bad.push(...[...new Set([...found, ...barriers])].map((x) => `${path} ${x}`));
    }
    check(!bad.length, `${name}: every page can be read, tapped and used with a screen reader`, bad.slice(0, 8));
    await v.ctx.close();
  }
}

/** On slow 4G nothing may jump while the match loads. (A wicket at that very moment moves things too, so the better of two counts.) */
async function steady() {
  for (const [name, screen] of [
    ['phone', PHONE],
    ['laptop', LAPTOP],
  ]) {
    for (const [where, path] of [
      ['the match', 'match/demo/live'],
      ['the home page', ''],
    ]) {
      const moved = Math.min(await jumps(screen, path), await jumps(screen, path));
      check(moved < 0.1, `${name}: nothing jumps while ${where} loads on slow 4G`, moved.toFixed(3));
    }
  }
}
async function jumps(screen, path) {
  // While an innings is played: when it ends, the board changes because the match does.
  await until(async () => {
    const { state: s } = await (await fetch(`${APP}/api/matches/demo`)).json(),
      { legalBalls, wickets } = s.innings.at(-1);
    return !s.result && legalBalls >= 6 && legalBalls <= 50 && wickets < 9 && (!s.target || s.target - s.innings.at(-1).runs > 20);
  }, 180_000);
  const ctx = await browser.newContext(screen),
    page = await ctx.newPage(),
    cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 150,
    downloadThroughput: 200_000,
    uploadThroughput: 90_000,
  });
  await page.addInitScript(() => {
    window.moved = 0;
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) if (!e.hadRecentInput) window.moved += e.value;
    }).observe({ type: 'layout-shift', buffered: true });
  });
  await page.goto(`${APP}/#/${path}`);
  await page.locator('.sb-runs').first().waitFor({ timeout: 30_000 });
  await page.waitForTimeout(1_500);
  const moved = await page.evaluate(() => window.moved);
  await ctx.close();
  return moved;
}

async function addresses() {
  let v = await visit(LAPTOP, '/match/demo/ask');
  check(
    await until(async () => /Ask the match/.test(await v.text('.card-title'))),
    'an address typed without its # opens the page it names',
  );
  await v.ctx.close();
  for (const path of ['/#/match/%/live', '/#/match/nobody/live']) {
    v = await visit(LAPTOP, path);
    check(
      (await until(async () => (await v.text('.not-found h2')) === 'Match not found')) && !v.errors.length,
      `${path} says that there is no such match`,
      v.errors,
    );
    await v.ctx.close();
  }
  v = await visit(LAPTOP, '/#/');
  await v.page.locator('footer a[href="#/ai"]').click();
  check(
    await until(async () => (await v.text('h1')) === 'How the AI is checked' && (await v.page.evaluate(() => scrollY)) === 0, 5_000),
    'a page opened from the bottom of another starts at its top',
  );
  await v.ctx.close();
}

/** The admin's page, on a phone too: the menu at the top is not there. */
async function admin() {
  for (const [name, screen] of [
    ['small phone', SMALL_PHONE],
    ['laptop', LAPTOP],
  ]) {
    const v = await visit(screen, '/#/match/demo/live');
    await v.page.getByRole('banner').getByRole('button', { name: 'Log in' }).click();
    await v.page.getByLabel('Email').fill('admin@krikbuzz.dev');
    await v.page.getByPlaceholder('At least 6 characters').fill(process.env.ADMIN_PASSWORD ?? 'Admin@12345');
    await v.page.locator('dialog').getByRole('button', { name: 'Log in', exact: true }).click();
    await v.page.getByRole('banner').getByRole('link', { name: 'Admin' }).click();
    await v.page.getByRole('button', { name: 'Bowl 1 ball' }).click();
    check(
      await until(async () => /Bowled 1/.test(await v.text('main .alert, main [role=status]:has-text("Bowled")'))),
      `${name}: the admin finds his page and bowls a ball`,
    );
    check(await v.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${name}: the admin page fits the screen`);
    await v.ctx.close();
  }
}

/** Two fans: one signs up, picks an over and writes; the other reads it as it is sent. */
async function fans() {
  const a = await visit(LAPTOP, '/#/match/demo/predict'),
    b = await visit(PHONE, '/#/match/demo/chat');
  await a.page.getByRole('banner').getByRole('button', { name: 'Log in' }).click();
  check((await a.text('dialog h2')) === 'Welcome back', '"Log in" asks for a login');
  await a.page.keyboard.press('Escape');
  await a.page.locator('.centre-main .bucket-card').nth(1).click();
  check((await a.text('dialog h2')) === 'Join Krikbuzz Live', 'who picks without an account is asked to make one');
  await a.page.getByLabel('Name').fill('Meera');
  await a.page.getByLabel('Email').fill(`pages${Date.now()}@contract.test`);
  await a.page.getByPlaceholder('At least 6 characters').fill('a-long-password');
  await a.page.getByRole('button', { name: 'Create account' }).click();
  check(await until(async () => (await a.page.locator('.user-chip').count()) > 0), 'a fan signs up');
  const picked = a.page.locator('.centre-main .bucket-card.selected');
  check(
    await until(
      async () =>
        (await picked.count()) &&
        /^6.10/.test(await picked.first().innerText()) &&
        /Saved/.test(await a.text('.centre-main [role=status]')),
      8_000,
    ),
    'and the range tapped before is saved as the pick',
  );
  await a.page.reload();
  check(
    await until(async () => /Picked/.test(await a.text('.pred-list .pred-row'))),
    'the login and the pick are still there after a reload',
  );
  const over = await until(async () => {
    const t = await a.text('.pred-list .pred-row');
    return /the over made/.test(t) && t;
  }, 60_000);
  check(
    over && /\+10|\+3|0 pts/.test(over),
    'when the over is done, the pick shows what it made and its points',
    over || (await a.text('.pred-list .pred-row').catch(() => 'nothing')),
  );
  await a.page.goto(`${APP}/#/match/demo/chat`);
  const words = `Good over ${Date.now() % 10_000}`,
    box = a.page
      .getByLabel(/message/i)
      .and(a.page.locator('input'))
      .first(),
    last = async () => b.page.locator('.chat-msg').last().textContent();
  await box.fill(words);
  await box.press('Enter');
  const sent = Date.now();
  check(await until(async () => (await last()).includes(words)), 'the other fan reads the message');
  console.log(`     after ${Date.now() - sent} ms`);
  await box.fill('fuck you');
  await box.press('Enter');
  check(
    (await until(async () => (await a.page.locator('.chat-msg.refused').count()) === 1)) && !(await last()).includes('fuck'),
    'abuse is turned down, and nobody else sees it',
  );
  const covered = await b.page.evaluate(() =>
    ['toast', 'wicket-banner'].filter((c) => {
      const e = document.createElement('div');
      e.className = `${c} on-chat`;
      e.textContent = 'Wicket!';
      e.style.animation = 'none';
      document.querySelector('.app-shell').append(e);
      const hides = e.getBoundingClientRect().bottom > document.querySelector('.chat-composer').getBoundingClientRect().top;
      e.remove();
      return hides;
    }),
  );
  check(!covered.length, 'on a phone no notice covers the box you type in', covered);
  check(!a.errors.length && !b.errors.length, 'nothing goes wrong on their pages', [...a.errors, ...b.errors]);
  await a.ctx.close();
  await b.ctx.close();
}

async function ask() {
  const v = await visit(PHONE, '/#/match/demo/ask');
  await v.page.locator('#ask-input').fill('What is the score?');
  await v.page.locator('#ask-input').press('Enter');
  check(await until(async () => /\d+\/\d+/.test(await v.text('.ai-msg-bot p'))), 'a question is answered from the match');
  await v.page.locator('#ask-input').fill('Who will win the elections?');
  await v.page.locator('#ask-input').press('Enter');
  check(
    await until(
      async () =>
        (await v.page.locator('.ai-msg-bot').count()) === 2 &&
        /can only answer/.test(await v.page.locator('.ai-msg-bot').last().textContent()),
    ),
    'and one about something else is not',
  );
  await v.page.goto(`${APP}/#/match/demo/live`);
  await v.page.locator('.ask-strip .prompt-chip').nth(1).click();
  check(
    await until(
      async () =>
        (await v.page.locator('.ask-strip .pill').count()) === 1 &&
        /Worked out from|No over|yet/.test(await v.text('.ask-strip .ai-msg-bot')),
    ),
    'a suggested question is answered next to the match, with the overs it comes from',
  );
  await v.ctx.close();
}

/** Without a mouse: what has the focus is never behind a bar, and pressing a button doesn't lose the fan's place on the page. */
async function keyboard() {
  for (const [name, screen] of [
    ['phone', { ...PHONE, reducedMotion: 'reduce' }],
    ['laptop', { ...LAPTOP, reducedMotion: 'reduce' }],
  ]) {
    const v = await visit(screen, '/#/'),
      hidden = new Set();
    const behind = () =>
      v.page.evaluate(() => {
        const e = document.activeElement,
          r = e.getBoundingClientRect(),
          bars = '.topbar, .mini-scoreboard, .bottom-nav, .chat-composer';
        if (e === document.body || e.closest(bars) || !r.width) return null;
        for (const y of [0.1, 0.5, 0.9])
          for (const x of [0.1, 0.5, 0.9]) {
            const top = document.elementFromPoint(r.x + r.width * x, r.y + r.height * y);
            if (top && !top.closest(bars)) return null;
          }
        return `"${(e.getAttribute('aria-label') || e.textContent).trim().slice(0, 30)}"`;
      });
    for (const path of ['#/', '#/ai', ...TABS.map((t) => `#/match/demo/${t}`)])
      for (const key of ['Tab', 'Shift+Tab']) {
        await v.page.goto('about:blank');
        await v.page.goto(`${APP}/${path}`);
        await v.page.waitForTimeout(900);
        for (let i = 0; i < 45; i++) {
          await v.page.keyboard.press(key);
          await v.page.waitForTimeout(60);
          if (!(await behind())) continue;
          await v.page.waitForTimeout(700); // still scrolling, perhaps
          const what = await behind();
          if (what) hidden.add(`${path} ${what}`);
        }
      }
    check(!hidden.size, `${name}: what the keyboard reaches is never behind a bar`, [...hidden].slice(0, 8));
    await v.page.goto(`${APP}/#/match/demo/live`);
    await v.page.locator('.older-btn, .feed-item').first().waitFor();
    const moved = [];
    for (const what of ['.brand', '.topbar-right a, .topbar-right button']) {
      const moves = async () => {
        await v.page.evaluate(() => {
          document.activeElement.blur();
          scrollTo(0, 700);
        });
        await v.page.locator('.mini-scoreboard').waitFor();
        const from = await v.page.evaluate(() => scrollY);
        await v.page.locator(what).filter({ visible: true }).last().focus();
        await v.page.waitForTimeout(300);
        return Math.abs((await v.page.evaluate(() => scrollY)) - from) > 2;
      };
      // A new ball can change the height of what is above, and then the browser scrolls along. A fault moves the page every time.
      if ((await moves()) && (await moves()) && (await moves())) moved.push(what);
    }
    check(!moved.length, `${name}: and the bar at the top doesn't move the page`, moved);
    await v.ctx.close();
  }

  const v = await visit({ ...LAPTOP, serviceWorkers: 'block' }, '/#/match/demo/chat'),
    place = () => v.page.evaluate(() => document.activeElement.className),
    press = async (button) => {
      await button.focus();
      await v.page.keyboard.press('Enter');
      await v.page.waitForTimeout(700);
    };
  await v.page.getByRole('banner').getByRole('button', { name: 'Log in' }).click();
  await v.page.getByLabel('Email').fill('nobody@contract.test');
  await v.page.getByPlaceholder('At least 6 characters').fill('not-the-password');
  await press(v.page.locator('dialog').getByRole('button', { name: 'Log in', exact: true }));
  check(/\bbtn\b/.test(await place()), 'after a wrong password the keyboard is still at the button', await place());
  await v.page.getByRole('button', { name: /New here/ }).click();
  await v.page.getByLabel('Name').fill('Asha');
  await v.page.getByLabel('Email').fill(`keys${Date.now()}@contract.test`);
  await v.page.getByPlaceholder('At least 6 characters').fill('a-long-password');
  await v.page.getByRole('button', { name: 'Create account' }).click();
  await until(async () => (await v.page.locator('.user-chip').count()) > 0);

  const send = v.page.locator('.chat-composer button[type=submit]');
  await v.page.locator('#chat-input').fill('Well bowled');
  await press(send);
  check(/\bbtn\b/.test(await place()), 'after sending a message the keyboard is still at the button', await place());
  const sent = await v.page.locator('.chat-msg.mine').count();
  await v.page.keyboard.press('Enter');
  await v.page.waitForTimeout(500);
  check(sent === 1 && (await v.page.locator('.chat-msg.mine').count()) === 1, 'and with nothing written it sends nothing', sent);

  let picks = 0;
  await v.page.route(/\/demo\/predictions$/, async (r) => {
    picks++;
    await new Promise((ok) => setTimeout(ok, 400));
    await r.continue();
  });
  await v.page.goto(`${APP}/#/match/demo/predict`);
  const range = v.page.locator('.centre-main .bucket-card').nth(1);
  await range.waitFor();
  await range.focus();
  for (let i = 0; i < 3; i++) await v.page.keyboard.press('Enter');
  await v.page.waitForTimeout(1_200);
  check(/bucket-card/.test(await place()), 'after a pick the keyboard is still at it', await place());
  check(picks === 1, 'and three quick presses are one pick', picks);

  await v.page.goto(`${APP}/#/match/demo/ask`);
  await press(v.page.locator('main .chips-wrap .prompt-chip').filter({ hasText: 'last over' }).first());
  check(/prompt-chip/.test(await place()), 'after a suggested question the keyboard is still at it', await place());
  let answer = (r) => r.abort();
  await v.page.route(/\/demo\/ask$/, (r) => answer(r));
  const box = v.page.locator('#ask-input'),
    thread = v.page.locator('.ai-thread'),
    again = v.page.getByRole('button', { name: 'Try again' });
  for (const [where, path, last] of [
    ['on the Ask page', 'ask', thread.locator('.ai-msg-bot').last()],
    ['next to the match', 'live', v.page.locator('.ask-strip .ai-msg-bot')],
  ]) {
    answer = (r) => r.abort();
    await v.page.goto(`${APP}/#/match/demo/ask`);
    await box.fill('What is the score?');
    await box.press('Enter');
    await thread.getByText('could not be reached').waitFor({ timeout: 5_000 });
    const asked = await v.page.locator('.ai-msg-user').count();
    await box.fill('half a quest');
    if (path === 'live') await v.page.locator('.desktop-nav').getByRole('link', { name: 'Match centre' }).click();
    const offered = await until(() => again.isVisible(), 3_000);
    check(offered, `${where}: a question that did not get through can be asked again`);
    if (!offered) continue;
    await v.page.setViewportSize(SMALL_PHONE.viewport);
    check(await again.evaluate((e) => e.scrollWidth <= e.clientWidth), `${where}: "Try again" fits on a small phone`);
    await v.page.setViewportSize(LAPTOP.viewport);
    answer = (r) => r.continue();
    await press(again);
    check(
      (await until(async () => /\d+\/\d+/.test(await last.innerText()))) && !(await again.count()),
      `${where}: and then the answer is there, not the error`,
    );
    check(
      await v.page.evaluate(() => !!document.activeElement.closest('.ai-thread, .ask-strip .ai-msg-bot')),
      `${where}: with the keyboard at the answer`,
      await place(),
    );
    if (path === 'ask')
      check(
        (await v.page.locator('.ai-msg-user').count()) === asked && (await box.inputValue()) === 'half a quest',
        'it is in the list once, and what was being typed is still in the box',
      );
  }
  await v.page.goto(`${APP}/#/match/demo/ask`);
  answer = (r) => r.fulfill({ status: 400, json: { error: 'Bad question' } });
  await box.fill('What?');
  await box.press('Enter');
  check(
    (await until(async () => /Bad question/.test(await thread.innerText()))) && !(await again.count()),
    'a question that the server cannot read is not offered again',
  );

  // In the last over the pick is for the next match. They stay the same three buttons, or the keyboard would start again at the top.
  const post = async (path, body, token) =>
    (
      await fetch(`${APP}/api${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      })
    ).json();
  const { token } = await post('/auth/login', { email: 'admin@krikbuzz.dev', password: process.env.ADMIN_PASSWORD ?? 'Admin@12345' });
  await v.page.goto(`${APP}/#/match/demo/predict`);
  await range.focus();
  let refused = null;
  for (let i = 0; i < 90 && !refused; i++) {
    const { nextOver, innings } = (await (await fetch(`${APP}/api/matches/demo`)).json()).state;
    if (!nextOver) break;
    refused = (await post('/matches/demo/simulate', { count: innings[1]?.legalBalls > 35 ? 1 : 6 }, token)).error; // six at once can run past the end
  }
  if (refused) console.log('     (the end of a match was not tried: start the server with DEMO_EXTRA_BALLS=1000)');
  else {
    await v.page.getByText('Next match, over 1:').waitFor({ timeout: 10_000 });
    check(/bucket-card/.test(await place()), 'and when the pick is for the next match it is still at the buttons', await place());
  }
  check(!v.errors.length, 'nothing goes wrong on the page', v.errors);
  await v.ctx.close();
}

/** Twice the text on a phone, and the largest that Chrome's settings offer on a laptop: nothing is pushed off the screen. */
async function largeText() {
  for (const [name, screen, size] of [
    ['phone, text at 200%', PHONE, '32px'],
    ['laptop, text at 150%', LAPTOP, '24px'],
  ]) {
    const v = await visit(screen, '/favicon.png'),
      wrong = [];
    await v.page.addInitScript((px) => addEventListener('DOMContentLoaded', () => (document.documentElement.style.fontSize = px)), size);
    for (const path of ['', 'ai', ...TABS.map((t) => `match/demo/${t}`)]) {
      await v.page.goto('about:blank');
      await v.page.goto(`${APP}/#/${path}`);
      await v.page.waitForTimeout(1_200);
      const seen = await v.page.evaluate(() => ({
        sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        overlap: (() => {
          const [a, b] = document.querySelectorAll('.sb .sf-state'),
            score = document.querySelector('.sb .sb-runs')?.getBoundingClientRect();
          return !!score && (a.getBoundingClientRect().right > score.left || b.getBoundingClientRect().left < score.right);
        })(),
        login: Math.round(document.querySelector('.topbar-right').getBoundingClientRect().right - document.documentElement.clientWidth),
      }));
      if (seen.sideways > 0 || seen.login > 0 || seen.overlap) wrong.push({ path, ...seen });
    }
    check(!wrong.length, `${name}: every page fits, and "Log in" is on the screen`, wrong);
    await v.ctx.close();
  }
}

/** A server that takes the request and never answers: the page may not stay without a word. */
async function silent() {
  const v = await visit({ ...PHONE, serviceWorkers: 'block' }, '/favicon.png');
  await v.page.route(/\/api\/matches\/demo/, () => {});
  await v.page.goto(`${APP}/?silent#/match/demo/live`);
  const said = await until(async () => /Still loading/.test(await v.page.locator('main').innerText()), 12_000);
  check(said, 'a server that never answers: the page says that it is still loading');
  await v.ctx.close();
}

/** The chat and the points come after the match. Until they do, and when they fail, no page may say that there are none. */
async function lists() {
  const NOBODY = /Start the match discussion|No rankings yet|No predictions scored yet|No predictions yet/;
  // Without the service worker, whose requests can't be held back from here. The first page is nothing of the app yet.
  const v = await visit({ ...PHONE, serviceWorkers: 'block' }, '/favicon.png');
  let way = 'wait';
  const held = [];
  const answer = (r) => (way === 'fail' ? r.abort() : r.continue());
  await v.page.route(/\/api\/matches\/demo\/(chat|leaderboard)$/, (r) => (way === 'wait' ? held.push(r) : answer(r)));
  const main = () => v.page.locator('main').innerText();
  for (const [path, what] of [
    ['chat', 'chat'],
    ['leaderboard', 'leaderboard'],
    ['', 'leaderboard'],
  ]) {
    way = 'wait';
    await v.page.goto(`${APP}/?${what}${path && 1}#/${path && `match/demo/${path}`}`);
    const waits = await until(() => v.page.getByRole('status', { name: `Loading the ${what}` }).isVisible()),
      said = await main();
    way = 'fail';
    for (const r of held.splice(0)) await answer(r).catch(() => {});
    const told = await until(async () => new RegExp(`The ${what} didn.t load`).test(await main())),
      still = await main();
    way = 'let through';
    const back = await until(async () => !/didn.t load/.test(await main()) && !(await v.page.locator('main .skel-rows').count()), 12_000);
    check(
      waits && told && back && !NOBODY.test(said + still),
      `the ${what}${path ? '' : ' on the home page'} says that it is loading, that it failed, and comes by itself afterwards`,
      { waits, told, back },
    );
  }
  await v.ctx.close();
}

/** One fan writes forty messages in a row: the chat beside the match scrolls, the column around it does not. */
async function talkative() {
  const v = await visit({ ...LAPTOP, serviceWorkers: 'block' }, '/favicon.png'),
    messages = Array.from({ length: 40 }, (_, i) => ({
      id: i + 1,
      userId: 1,
      name: 'Asha',
      text: `Over ${i + 1}?`,
      createdAt: new Date(),
    }));
  await v.page.route(/\/api\/matches\/demo\/chat$/, (r) => r.fulfill({ json: { messages } }));
  await v.page.goto(`${APP}/?talkative#/match/demo/live`);
  await until(async () => (await v.page.locator('.centre-rail .chat-msg').count()) === 40);
  const [chat, column] = await v.page.evaluate(() =>
    ['.centre-rail .chat-stream', '.centre-rail'].map((q) => document.querySelector(q)).map((e) => e.scrollHeight - e.clientHeight),
  );
  check(chat > 300 && column <= 1, 'the column beside the match ends where its content ends', { chat, column });
  await v.ctx.close();
}

/** A wire to the server that can be cut. Playwright's "offline" leaves an open WebSocket alone in Firefox and WebKit. */
function wire() {
  const to = new URL(APP),
    open = new Set();
  let cut = false;
  const server = net.createServer((a) => {
    if (cut) return a.destroy();
    const b = net.connect(+to.port || 80, to.hostname);
    for (const [x, y] of [
      [a, b],
      [b, a],
    ]) {
      open.add(x);
      x.pipe(y);
      x.on('error', () => {});
      x.on('close', () => {
        open.delete(x);
        y.destroy();
      });
    }
  });
  return new Promise((ok) =>
    server.listen(0, () =>
      ok({
        app: `http://localhost:${server.address().port}`,
        set(on) {
          cut = !on;
          if (cut) for (const x of open) x.destroy();
        },
        end: () => server.close(),
      }),
    ),
  );
}

/** During an update of the site the page of a moment ago asks for files that are gone. It must not stay empty. */
async function updated() {
  const v = await visit({ ...PHONE, serviceWorkers: 'block' }, '/favicon.png');
  let gone = 2;
  await v.page.route(/\/assets\/index-.*\.js$/, (r) => (gone-- > 0 ? r.fulfill({ status: 404, body: '' }) : r.continue()));
  await v.page.goto(`${APP}/#/match/demo/live`);
  check(await until(async () => /\d+\/\d+/.test(await v.text('.sb-runs')), 20_000), 'a page whose files are gone loads itself again');
  await v.ctx.close();
}

/** Without a network the score stays, and says how old it is. Afterwards the missed balls are all there. */
async function offline() {
  const line = await wire(),
    v = await visit(PHONE, '/#/match/demo/live', line.app);
  await until(async () => (await badge(v)) === 'Live');
  line.set(false);
  await v.ctx.setOffline(true);
  check(
    (await until(async () => /Offline|Reconnecting/.test(await badge(v)), 30_000)) && /\d+\/\d+/.test(await v.text('.sb-runs')),
    'without a network the score stays, and says that it is not live',
  );
  await v.page.waitForTimeout(12_000);
  line.set(true);
  await v.ctx.setOffline(false);
  const said = await until(async () => {
    const t = await v.text('.toast');
    return /You missed \d+ balls/.test(t) && t;
  }, 25_000);
  check(!!said && (await until(async () => (await badge(v)) === 'Live')), 'back online it catches up and says what was missed');
  console.log(`     "${said}"`);
  const overs = await v.page.locator('.feed-list .feed-over').allTextContents(),
    legal = overs.map((o) => {
      const [x, y] = o.split('.').map(Number);
      return x * 6 + y;
    });
  check(
    legal.every((n, i) => !i || n === legal[i - 1] - 1 || n === legal[i - 1] || n >= 59 || legal[i - 1] <= 2),
    'no ball is missing in the list',
    overs,
  );
  await v.ctx.close();
  line.end();
}

// Only Chrome measures how much a page jumps while it loads, and the Tab key stops at other things in Safari.
for (const part of [
  live,
  addresses,
  ask,
  fans,
  lists,
  talkative,
  largeText,
  silent,
  admin,
  updated,
  offline,
  ...(KIND === 'chrome' ? [steady, keyboard] : []),
  readable,
]) {
  try {
    await part();
  } catch (e) {
    check(false, part.name, String(e).split('\n')[0]);
  }
}
await browser.close();
console.log(failures.length ? `\n${failures.length} failed` : '\nall fine');
process.exit(failures.length ? 1 : 0);
