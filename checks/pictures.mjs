/**
 * The pictures in the README and in docs/FRONTEND.md, taken on the live site: a phone that follows a chase ball by
 * ball, the scorecard, a question with its answer, and Home and the match on a laptop. They are kept with the run of
 * .github/workflows/bonus-check.yml; which of them go into docs/screenshots is chosen by hand.
 */
import { chromium } from 'playwright-core';
import { api, APP, newVersion, pause } from './site.mjs';

await newVersion();
const browser = await chromium.launch({ channel: 'chrome' });
const phone = await browser.newPage({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const laptop = await browser.newPage({ viewport: { width: 1386, height: 862 }, deviceScaleFactor: 2 });
const keep = async (page, name) => {
  await page.screenshot({ path: `readme-${name}.png` });
  console.log(name, '|', (await page.locator('.sb-runs').first().innerText()).trim());
};

/** A chase that can still go either way, with four to six overs to come. The demo gets to one every six minutes. */
const open = ({ innings: [, chase], requiredRunRate }) =>
  !!chase && chase.legalBalls >= 25 && chase.legalBalls <= 36 && requiredRunRate > 5 && requiredRunRate < 14;
for (let i = 0; i < 300 && !open((await api('/matches/demo')).state); i++) await pause(3000);

/** The newest line on the board is the AI's, and about the ball the score has counted last. */
const told = (before) => {
  const text = (what) => document.querySelector(`.sb ${what}`)?.textContent ?? '';
  const ball = text('.feed-over'),
    overs = parseFloat(text('.sb-overs')).toFixed(1);
  return ball !== before && !!text('.ai-tag') && (ball === overs || (ball.endsWith('.6') && overs === `${parseInt(ball) + 1}.0`)) && ball;
};
await phone.goto(`${APP}/#/match/demo/live`);
let ball = '';
for (let i = 1; i <= 8; i++) {
  ball = await phone.waitForFunction(told, ball, { timeout: 20_000 }).then(
    (h) => h.jsonValue(),
    () => ball,
  );
  await pause(250);
  await keep(phone, `live-${i}`);
}
const tab = (name) => phone.locator('.bottom-nav').getByRole('link', { name }).tap();
await tab('Scorecard');
await pause(700);
await keep(phone, 'scorecard');
await tab('Predict');
await pause(900);
await keep(phone, 'predict');
await tab('Ask AI');
for (let i = 0; i < 3; i++) {
  await phone.locator('.prompt-chip').nth(i).tap();
  await pause(1500);
  await phone.evaluate(() => scrollTo(0, 0));
  await keep(phone, `ask-${i + 1}`);
}
await laptop.goto(APP);
await pause(4000);
await keep(laptop, 'home');
await laptop.goto(`${APP}/#/match/demo/live`);
await pause(4000);
await keep(laptop, 'match');
await browser.close();
