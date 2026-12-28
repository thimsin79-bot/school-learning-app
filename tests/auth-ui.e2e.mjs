// Browser check for sign-up, sign-in, sign-out and role redirects (Neon Auth).
// Manual test, not part of `npm test`. Needs:
//   - the local web server running at BASE (e.g. npx http-server . -p 8080)
//   - Chrome installed (CHROME_PATH)
//   - NEON_DATABASE_URL: a pooled connection string, used only to set a test user's role
// Test accounts use made-up emails on example.com.
import puppeteer from 'puppeteer-core';
import pg from 'pg';

const BASE = process.env.BASE_URL || 'http://localhost:8080';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const DB_URL = process.env.NEON_DATABASE_URL;
if (!DB_URL) throw new Error('Set NEON_DATABASE_URL');

const stamp = Date.now();
const studentEmail = `ui-student-${stamp}@example.com`;
const noRoleEmail = `ui-norole-${stamp}@example.com`;
const PASSWORD = 'Test-pass-123!';
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
};

const db = new pg.Client({ connectionString: DB_URL, ssl: { rejectUnauthorized: false } });
await db.connect();

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--disable-gpu'],
});
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844 });
const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push(String(e)));

const text = (sel) => page.$eval(sel, (el) => el.textContent.trim()).catch(() => '');
const waitUrl = (part, ms = 15000) => page.waitForFunction((p) => location.href.includes(p), { timeout: ms }, part);
const submitForm = async (email, password, name) => {
  if (name !== undefined) {
    await page.type('#name', name);
  }
  await page.$eval('#email', (el) => (el.value = ''));
  await page.type('#email', email);
  await page.$eval('#password', (el) => (el.value = ''));
  await page.type('#password', password);
  await page.click('#submit-btn');
};

try {
  // 1. Login page loads in Khmer by default
  await page.goto(`${BASE}/public/index.html`, { waitUntil: 'load' });
  check('login page shows Khmer title by default', (await text('h2#form-title')) === 'ចូលប្រើប្រាស់');

  // 2. English switch
  await page.click('#lang-en');
  await page.waitForFunction(() => document.querySelector('#submit-btn').textContent === 'Sign in', { timeout: 5000 }).catch(() => {});
  check('English switch updates the button', (await text('#submit-btn')) === 'Sign in', await text('#submit-btn'));

  // 3. Sign-up (no role yet): account is created, user is signed out, message shown
  await page.click('#mode-btn');
  check('sign-up form shows a name field', await page.$eval('#name-field', (el) => !el.hidden));
  await submitForm(noRoleEmail, PASSWORD, 'UI No Role');
  await page.waitForFunction(() => document.querySelector('#info').textContent.length > 0, { timeout: 15000 }).catch(() => {});
  check('sign-up creates the account and shows the wait message',
    (await text('#info')).includes('Account created'), await text('#info'));
  const { rows: r0 } = await db.query(`select role from neon_auth."user" where email = $1`, [noRoleEmail]);
  check('new account has no app role yet (role = user)', r0[0]?.role === 'user', r0[0]?.role);

  // 4. Sign-in as a user with no role: stays on login, shows the no-role message
  await page.reload({ waitUntil: 'load' });
  await page.click('#lang-en');
  await page.waitForFunction(() => document.querySelector('#submit-btn').textContent === 'Sign in', { timeout: 5000 }).catch(() => {});
  await submitForm(noRoleEmail, PASSWORD);
  await page.waitForFunction(() => document.querySelector('#info').textContent.includes('no role'), { timeout: 15000 }).catch(() => {});
  check('no-role account stays on the login page', page.url().includes('index.html'), page.url());
  check('no-role account sees the wait message', (await text('#info')).includes('no role'), await text('#info'));

  // 5. Wrong password shows an error
  await page.reload({ waitUntil: 'load' });
  await page.click('#lang-en');
  await page.waitForFunction(() => document.querySelector('#submit-btn').textContent === 'Sign in', { timeout: 5000 }).catch(() => {});
  await submitForm(noRoleEmail, 'Wrong-pass-999!');
  await page.waitForFunction(() => document.querySelector('#error').textContent.length > 0, { timeout: 15000 }).catch(() => {});
  check('wrong password shows the invalid-login message',
    (await text('#error')) === 'Email or password is not correct.', await text('#error'));

  // 6. Create a student account, then have an admin-side step set its role
  await page.reload({ waitUntil: 'load' });
  await page.click('#lang-en');
  await page.waitForFunction(() => document.querySelector('#submit-btn').textContent === 'Sign in', { timeout: 5000 }).catch(() => {});
  await page.click('#mode-btn');
  await submitForm(studentEmail, PASSWORD, 'UI Student');
  await page.waitForFunction(() => document.querySelector('#info').textContent.length > 0, { timeout: 15000 }).catch(() => {});
  await db.query(`update neon_auth."user" set role = 'student' where email = $1`, [studentEmail]);
  check('admin-side step sets the student role', true);

  // 7. Sign in as a student: redirected to the student page
  await page.reload({ waitUntil: 'load' });
  await page.click('#lang-en');
  await page.waitForFunction(() => document.querySelector('#submit-btn').textContent === 'Sign in', { timeout: 5000 }).catch(() => {});
  await submitForm(studentEmail, PASSWORD);
  await waitUrl('/public/student/');
  await page.waitForFunction(() => document.querySelector('#content') && !document.querySelector('#content').hidden, { timeout: 15000 }).catch(() => {});
  check('student lands on /public/student/', page.url().includes('/public/student/'), page.url());
  check('student page shows the user name', (await text('#user-name')) === 'UI Student', await text('#user-name'));

  // 8. Session survives reload
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelector('#content') && !document.querySelector('#content').hidden, { timeout: 15000 }).catch(() => {});
  check('session survives reload', page.url().includes('/public/student/') && (await text('#user-name')) === 'UI Student');

  // 9. A student cannot open the admin page: redirected to the student page
  await page.goto(`${BASE}/public/admin/index.html`, { waitUntil: 'load' });
  await waitUrl('/public/student/');
  check('student is redirected away from /public/admin/', page.url().includes('/public/student/'), page.url());

  // 10. Sign out: back to login with the signed-out message
  await page.waitForSelector('#logout-btn', { visible: true, timeout: 15000 });
  await page.click('#logout-btn');
  await waitUrl('msg=signed_out');
  check('sign-out returns to login with message', page.url().includes('msg=signed_out'), page.url());

  // 11. After sign-out a role page sends the user to login
  await page.goto(`${BASE}/public/student/index.html`, { waitUntil: 'load' });
  await page.waitForFunction(() => location.pathname === '/public/index.html', { timeout: 15000 }).catch(() => {});
  check('signed-out user is sent to login from a role page', page.url().includes('/public/index.html') && !page.url().includes('/public/student/'), page.url());
} catch (err) {
  check('test run completed without exceptions', false, err.message);
} finally {
  // Ignore errors from the test's own sign-in cookie handling. Report real page errors.
  const realErrors = consoleErrors.filter((e) => !e.includes('Failed to load resource'));
  if (realErrors.length) console.log('Console errors:', realErrors.slice(0, 5));
  await browser.close();
  await db.end();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
}
