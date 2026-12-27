/**
 * The bonus features that no unit test can prove, in a real Chrome on the live site:
 *   voice    a question spoken into the microphone, in English and in Hindi, answered on screen and aloud
 *   push     wicket alerts that arrive through Google's push service with the site closed, and what a click on one opens
 *   offline  the scorecard with the network cut
 * Run by .github/workflows/bonus-check.yml, which gives it a screen, a microphone and a speaker.
 *   node checks/real-chrome.mjs [voice|push|offline]
 */
import { chromium } from 'playwright-core';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';

const APP = (process.env.APP_URL ?? 'https://krikbuzz-live.onrender.com').replace(/\/$/, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = async (path) => (await fetch(`${APP}/api${path}`)).json();
const failures = [];
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failures.push(what);
};
const picture = (name) => {
  try {
    execFileSync('import', ['-window', 'root', `${name}.png`]);
  } catch (e) {
    console.log('no picture:', e.message);
  }
};

// A profile on disk: push is off in a private window. Playwright switches off what push and Chrome's own voices need, so that goes back on.
const browser = await chromium.launchPersistentContext(mkdtempSync(`${tmpdir()}/kb-`), {
  channel: 'chrome',
  headless: false,
  viewport: { width: 1100, height: 760 },
  args: [
    '--no-first-run',
    '--no-default-browser-check',
    '--use-fake-ui-for-media-stream',
    '--window-size=1120,860',
    '--window-position=0,0',
  ],
  ignoreDefaultArgs: [
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-default-apps',
    '--disable-extensions',
    '--disable-component-extensions-with-background-pages',
    '--mute-audio',
  ],
});
await browser.grantPermissions(['notifications', 'microphone'], { origin: APP });
console.log('Chrome', browser.browser()?.version() ?? '', 'on', APP);

/** Seconds of sound that reach the speaker while `during` runs. */
async function soundWhile(during) {
  const rec = spawn('parec', ['--device=speaker.monitor', '--format=s16le', '--rate=8000', '--channels=1']),
    parts = [];
  rec.stdout.on('data', (d) => parts.push(d));
  await during();
  rec.kill();
  const all = Buffer.concat(parts),
    slice = 1600; // a tenth of a second
  let loud = 0;
  for (let i = 0; i + slice <= all.length; i += slice) {
    let peak = 0;
    for (let j = i; j < i + slice; j += 2) peak = Math.max(peak, Math.abs(all.readInt16LE(j)));
    if (peak > 500) loud++;
  }
  return loud / 10;
}

async function voice() {
  const page = await browser.newPage();
  await page.goto(`${APP}/#/match/demo/ask`);
  const mic = page.getByRole('button', { name: 'Ask by voice' });
  await mic.waitFor({ timeout: 60_000 });
  const voices = await page.evaluate(async () => {
    for (let i = 0; i < 20 && !speechSynthesis.getVoices().length; i++) await new Promise((r) => setTimeout(r, 250));
    return speechSynthesis
      .getVoices()
      .filter((v) => v.lang.startsWith('en'))
      .map((v) => v.name);
  });
  console.log('English voices in this Chrome:', voices.join(', ') || 'none');
  for (const [lang, file, heard] of [
    ['English', 'en.wav', /top scorer/i],
    ['Hindi', 'hi.wav', /रन|ran/i],
  ]) {
    if (!existsSync(file)) {
      check(false, `${file} is missing`);
      continue;
    }
    if (lang === 'Hindi') await page.getByRole('button', { name: /switch to Hindi/ }).click();
    let question = '',
      answer = '',
      aloud = 0;
    for (let attempt = 1; attempt <= 3 && !answer; attempt++) {
      const before = await page.locator('.ai-msg-user').count();
      await mic.click();
      await page
        .getByRole('button', { name: 'Stop listening' })
        .waitFor({ timeout: 10_000 })
        .catch(() => {});
      await sleep(1200);
      execFileSync('paplay', ['--device=mouth', file]);
      aloud = await soundWhile(async () => {
        for (let i = 0; i < 40 && !answer; i++) {
          await sleep(500);
          if ((await page.locator('.ai-msg-user').count()) > before) {
            question = await page.locator('.ai-msg-user').last().textContent();
            answer = await page
              .locator('.ai-msg-bot')
              .last()
              .locator('p')
              .first()
              .textContent({ timeout: 15_000 })
              .catch(() => '');
          } else if (i > 6 && (await mic.isVisible().catch(() => false))) break;
        }
        const stop = page.getByRole('button', { name: 'Stop reading' });
        if (
          answer &&
          (await stop.waitFor({ timeout: 6000 }).then(
            () => true,
            () => false,
          ))
        )
          await stop.waitFor({ state: 'detached', timeout: 40_000 }).catch(() => {});
      });
      if (!answer)
        console.log(
          `try ${attempt}: nothing asked. The page says: ${await page
            .locator('.voice-row [role=status]')
            .textContent()
            .catch(() => '')}`,
        );
    }
    check(heard.test(question), `${lang}: heard "${question}"`);
    check(answer.length > 0 && /\d/.test(answer), `${lang}: answered "${answer}"`);
    if (voices.length) check(aloud >= 2, `${lang}: read it aloud, ${aloud} s of speech`);
    else console.log(`     ${lang}: this Chrome has no voice to read it aloud with`);
  }
  picture('voice');
  await page.close();
}

async function offline() {
  const page = await browser.newPage();
  await page.goto(`${APP}/#/match/demo/scorecard`);
  await page.locator('.sb-runs').first().waitFor({ timeout: 60_000 });
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => 0));
  await sleep(12_000); // a few balls, so there is something newer than the first page load to keep
  const score = async () => (await page.locator('.sb-runs, .sb-overs').allTextContents()).join(' ');
  await browser.setOffline(true);
  await sleep(500);
  const last = await score();
  await page.reload();
  await page
    .locator('.sb-runs')
    .first()
    .waitFor({ timeout: 15_000 })
    .catch(() => {});
  await sleep(800);
  check(last && (await score()) === last, `offline: reloaded without a network, it still shows ${await score()} (it was ${last})`);
  check(
    (await page.locator('table tbody tr').count()) >= 3, // two batters and a bowler, on the first ball of a match
    `offline: the scorecard is there, ${await page.locator('table tbody tr').count()} rows`,
  );
  picture('offline');
  await browser.setOffline(false);
  await page.close();
}

async function push() {
  // Alerts are for this match and the next. Four wickets are needed below, so it starts early in a match, not on its last balls.
  const early = async () => (await get('/matches/demo')).state.innings.length === 1;
  for (const end = Date.now() + 5 * 60_000; Date.now() < end && !(await early());) await sleep(2000);
  const page = await browser.newPage();
  page.on('console', (m) => {
    if (/push|subscribe/i.test(m.text())) console.log('page says:', m.text());
  });
  await page.goto(`${APP}/#/match/demo/live`);
  await page.getByRole('button', { name: 'Turn on wicket alerts' }).click({ timeout: 60_000 });
  const asked = Date.now(),
    on = await page
      .getByRole('button', { name: 'Turn off wicket alerts' })
      .waitFor({ timeout: 90_000 })
      .then(
        () => true,
        () => false,
      );
  console.log(
    'page says:',
    await page
      .locator('.bell-msg')
      .textContent({ timeout: 2000 })
      .catch(() => '(nothing)'),
  );
  check(on, `alerts are on, ${((Date.now() - asked) / 1000).toFixed(1)} s after the tap`);
  if (!on) return;
  const first = await page.evaluate(async () =>
    (await (await navigator.serviceWorker.getRegistration()).getNotifications({ tag: 'alerts-on' })).map((n) => `${n.title}: ${n.body}`),
  );
  check(first.length === 1, `a first alert comes at once: "${first[0] ?? 'none'}"`);
  if (!browser.pages().some((p) => p.url() === 'about:blank')) await browser.newPage(); // keeps Chrome running
  await page.close();
  let since = (await get('/matches/demo')).state.lastSeq;
  check(!browser.pages().some((p) => p.url().startsWith(APP)), `the site is closed in every tab, at ball ${since}`);
  const nextWicket = async () => {
    for (const end = Date.now() + 6 * 60_000; Date.now() < end; await sleep(1200)) {
      const { balls } = await get(`/matches/demo/balls?since=${since}`),
        out = balls.find((b) => b.wicket);
      since = out?.seq ?? balls.at(-1)?.seq ?? since;
      if (out) {
        await sleep(Math.max(300, 2500 - (Date.now() - Date.parse(out.createdAt))));
        return out;
      }
    }
    return null;
  };
  for (let i = 1; i <= 3; i++) {
    const b = await nextWicket();
    if (!b) {
      check(i > 1, 'a wicket fell within six minutes');
      break;
    }
    picture('push');
    // Any address of the site can list what its service worker showed. This one is not the app: nothing in it could have shown them.
    const list = await browser.newPage();
    await list.goto(`${APP}/manifest.webmanifest`);
    const [n] = await list.evaluate(
      async (tag) =>
        (await (await navigator.serviceWorker.getRegistration('/')).getNotifications({ tag })).map((x) => ({
          title: x.title,
          body: x.body,
          at: x.timestamp,
        })),
      `wicket-demo-${b.seq}`,
    );
    await list.close();
    check(
      !!n?.body.includes(b.dismissed),
      `ball ${b.seq}: ${n ? `"${n.title}: ${n.body}", on screen ${((n.at - Date.parse(b.createdAt)) / 1000).toFixed(1)} s after the ball` : `no alert for ${b.dismissed}`}`,
    );
  }

  // The alert is drawn by Chrome, not by a page: only a real mouse can click it. It is on the right, higher up if
  // another one was below it, so it is looked for on the screen: a column of its grey.
  const alertAt = () => {
    const column = execFileSync('bash', ['-c', 'import -window root png:- | convert png:- -crop 1x860+756+0 +repage txt:-'])
      .toString()
      .split('\n');
    const grey = column
        .map((l) => /^0,(\d+):.*#E9E9E8/i.exec(l)?.[1])
        .filter(Boolean)
        .map(Number),
      alerts = [];
    for (const y of grey)
      if (y - 1 === alerts.at(-1)?.at(-1)) alerts.at(-1).push(y);
      else alerts.push([y]);
    const lowest = alerts.filter((ys) => ys.length > 50).at(-1);
    return lowest ? lowest[lowest.length >> 1] : null;
  };
  const clickAlert = async (there) => {
    let y = null; // it can take a few seconds to arrive, and slides in: where it is twice running, it stands
    for (let i = 0, before = null; i < 25; i++) {
      const now = alertAt();
      if (now !== null && now === before) {
        y = now;
        break;
      }
      before = now;
      await sleep(200);
    }
    if (y === null) return console.log('there is no alert on the screen');
    execFileSync('xdotool', ['mousemove', '880', String(y), 'sleep', '0.5', 'click', '1']);
    for (let i = 0; i < 30 && !there(); i++) await sleep(300);
  };
  const tab = () => browser.pages().find((p) => p.url().startsWith(APP)),
    atMatch = () => /#\/match\/demo/.test(tab()?.url() ?? '');
  if (!(await nextWicket())) return;
  await clickAlert(() => !!tab());
  await tab()
    ?.locator('.sb-runs')
    .first()
    .waitFor({ timeout: 30_000 })
    .catch(() => {});
  check(atMatch(), `site closed: a click on the alert opens ${tab()?.url() ?? 'nothing'}`);
  picture('clicked');
  if (!tab()) return;
  await tab().goto(`${APP}/#/`);
  if (!(await nextWicket())) return;
  await clickAlert(atMatch);
  check(atMatch(), `site open on the home page: a click takes that tab to ${tab().url()}`);
}

const only = process.argv[2];
for (const [name, run] of Object.entries({ voice, offline, push }))
  if (!only || only === name) await run().catch((e) => check(false, `${name}: ${e.message.split('\n')[0]}`));
await browser.close();
console.log(failures.length ? `\n${failures.length} failed` : '\nall of it works');
process.exit(failures.length ? 1 : 0);
