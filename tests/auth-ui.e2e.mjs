// Browser check for the login page: layout, languages, sign-in, redirects, sign-out.
// Manual test, not part of `npm test`. Needs a local web server at BASE_URL
// (npx http-server . -p 8080), Chrome, and an existing test account with the
// student role: TEST_EMAIL and TEST_PASSWORD. SHOTS=<folder> saves screenshots.
import puppeteer from 'puppeteer-core';

const BASE = process.env.BASE_URL || 'http://localhost:8080';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const { TEST_EMAIL, TEST_PASSWORD, SHOTS } = process.env;
if (!TEST_EMAIL || !TEST_PASSWORD) throw new Error('Set TEST_EMAIL and TEST_PASSWORD');

let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--no-proxy-server'] });
const page = await browser.newPage();
const sentEmails = [];
const external = new Set();
page.on('pageerror', (e) => check('no page errors', false, e.message));
page.on('request', (r) => {
  if (r.url().includes('fonts.g')) external.add(r.url());
  if (r.url().endsWith('/sign-in/email') && r.method() === 'POST') sentEmails.push(JSON.parse(r.postData()).email);
});

const text = (sel) => page.$eval(sel, (el) => el.textContent.trim());
const ready = () => page.waitForFunction(() => document.querySelector('#lang-btn')?.textContent && window.localStorage.getItem('lang'), { timeout: 20000 });
const submit = async (user, password) => {
  await page.$eval('#username', (el) => (el.value = ''));
  await page.$eval('#password', (el) => (el.value = ''));
  await page.type('#username', user);
  await page.type('#password', password);
  await page.click('#submit-btn');
};
const waitPath = (path) => page.waitForFunction((p) => location.pathname.startsWith(p), { timeout: 20000 }, path);
const shot = (name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png` });

// The account is hidden until the role is confirmed.
const signedIn = () => page.waitForFunction(() => document.querySelector('#user-name')?.textContent
  && !document.querySelector('#content').hidden, { timeout: 20000 });
try {
  await page.setViewport({ width: 360, height: 740 });
  await page.goto(`${BASE}/public/index.html`, { waitUntil: 'load' });
  await ready();
  await page.evaluate(() => document.fonts.ready);
  const fields = await page.$$eval('input', (els) => els.map((el) => el.id));
  check('form has only user and password', fields.join() === 'username,password', fields.join());
  check('Khmer is the default', (await text('label[for=username]')) === 'អ្នកប្រើ');
  check('Khmer font loads from the site', external.size === 0 && await page.evaluate(() => [...document.fonts].some((f) => f.family.includes('Noto Sans Khmer') && f.status === 'loaded')));

  for (const [w, h] of [[360, 740], [768, 1024], [800, 600], [1366, 768], [740, 360]]) {
    await page.setViewport({ width: w, height: h });
    const m = await page.evaluate(() => ({ over: document.documentElement.scrollWidth > innerWidth, bottom: document.querySelector('#submit-btn').getBoundingClientRect().bottom }));
    check(`${w}x${h}: no sideways scroll`, !m.over, `button bottom ${Math.round(m.bottom)}`);
    await shot(`km-${w}`);
  }

  await page.setViewport({ width: 360, height: 740 });
  await page.click('#lang-btn');
  await page.waitForFunction(() => document.documentElement.lang === 'en');
  check('English switch works', (await text('label[for=username]')) === 'User');

  await submit('  Dara01 ', 'Wrong-pass-999!');
  await page.waitForFunction(() => document.querySelector('#message').textContent, { timeout: 20000 });
  check('plain user name becomes a login email', sentEmails.at(-1) === 'dara01@school.invalid', sentEmails.at(-1));
  check('wrong login shows the login error', (await text('#message')).startsWith('User or password'), await text('#message'));
  check('button is usable again', await page.$eval('#submit-btn', (b) => !b.disabled && b.textContent === 'Sign in'));
  await shot('en-error-360');

  await submit(TEST_EMAIL, TEST_PASSWORD);
  await waitPath('/public/student/');
  await signedIn();
  check('student lands on the student page', true);
  await page.goto(`${BASE}/public/admin/`, { waitUntil: 'load' });
  await waitPath('/public/student/');
  check('student is kept out of the admin page', true);
  await signedIn();
  await page.click('#logout-btn');
  await waitPath('/public/index.html');
  await page.waitForFunction(() => document.querySelector('#message')?.textContent, { timeout: 20000 });
  check('sign-out returns to login', (await text('#message')) === 'You have signed out.');
} catch (err) {
  check('run finished', false, err.message);
} finally {
  await browser.close();
  console.log(failed ? `\n${failed} failed` : '\nall passed');
  process.exitCode = failed ? 1 : 0;
}
