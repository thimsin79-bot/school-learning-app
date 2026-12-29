// Browser test of the admin pages, on the local test site only (npm run dev).
// Uses made-up data named PGTEST and deletes it at the end.
// Env: DEV_DATABASE_URL (dev-data owner URL, for clean-up), TEST_ADMIN,
//      TEST_ADMIN_PASSWORD, optional SHOTS (folder for screenshots) and
//      SHOW=1 (open a Chrome window you can watch).
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import puppeteer from 'puppeteer-core';

const BASE = 'http://localhost:8080';
const { DEV_DATABASE_URL, TEST_ADMIN, TEST_ADMIN_PASSWORD, SHOTS } = process.env;
const PASSWORD = 'Made-up-pass-1';
const YEAR = 'PGTEST 2030';
let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed += 1;
  console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : JSON.stringify(detail));
};

const db = new pg.Client({ connectionString: DEV_DATABASE_URL });
await db.connect();
if ((await db.query(`select 1 from neon_auth."user" where email = 'admin@school.invalid'`)).rowCount !== 1
  || !DEV_DATABASE_URL.includes('ep-bitter-truth-brldou41')) throw new Error('This is not the dev-data branch.');
const currentBefore = (await db.query('select id from academic_years where is_current')).rows[0]?.id ?? null;
async function cleanUp() {
  await db.query(`delete from students where student_code like 'PGT-%'`);
  await db.query(`delete from classes where academic_year_id in (select id from academic_years where name like 'PGTEST%')`);
  await db.query(`delete from academic_years where name like 'PGTEST%'`);
  await db.query(`delete from subjects where code = 'PGTEST'`);
  await db.query(`delete from neon_auth."user" where email like 'pgtest-%@school.invalid'`);
  if (currentBefore) await db.query('update academic_years set is_current = true where id = $1', [currentBefore]);
}
await cleanUp();

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: !process.env.SHOW, slowMo: process.env.SHOW ? 12 : 0,
  args: ['--no-sandbox', '--no-proxy-server', '--window-size=1400,900'],
});
const open = async () => {
  const page = await (await browser.createBrowserContext()).newPage();
  await page.setViewport({ width: 1366, height: 768 });
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => check('no script error', false, e.message));
  await page.goto(`${BASE}/`);
  await page.waitForFunction(() => localStorage.lang);
  return page;
};
const login = async (page, name, password) => {
  await page.type('#username', name);
  await page.type('#password', password);
  await page.click('#submit-btn');
};

const page = await open();
page.on('dialog', (d) => d.accept());
const ready = () => page.waitForFunction(() => !document.querySelector('#content').hidden && document.querySelector('#list').getAttribute('aria-busy') === 'false');
const go = async (name) => {
  await page.evaluate((n) => { document.querySelector(`.tabs a[href="#${n}"]`).click(); }, name);
  await page.waitForFunction((n) => document.querySelector('.tabs [aria-current]')?.hash === `#${n}`, {}, name);
  await ready();
};
const set = (name, value) => page.$eval(`#panel [name="${name}"]`, (e, v) => { e.value = v; }, value);
const setByText = (selector, wanted) => page.$eval(selector, (e, w) => {
  const option = [...e.options].find((o) => o.textContent.includes(w));
  if (!option) throw new Error(`no option ${w}`);
  e.value = option.value;
  e.dispatchEvent(new Event('change', { bubbles: true }));
}, wanted);
const press = (words, inside = 'body') => page.evaluate((w, i) => {
  const b = [...document.querySelectorAll(`${i} button`)].find((x) => x.textContent === w);
  if (!b) throw new Error(`no button ${w}`);
  b.click();
}, words, inside);
const pick = (words) => page.evaluate((w) => [...document.querySelectorAll('#list li')].find((x) => x.textContent.includes(w)).querySelector('button.pick').click(), words);
const result = () => page.waitForFunction(() => {
  const r = document.querySelector('#panel .result');
  return r?.textContent && !r.textContent.includes('កំពុងរក្សា') ? { text: r.textContent, error: r.classList.contains('error') } : null;
}).then((h) => h.jsonValue());
const submit = async () => { await page.click('#panel .main'); return result(); };
const rows = () => page.$$eval('#list li', (l) => l.filter((x) => !x.hidden).map((x) => x.innerText.replace(/\s+/g, ' ')));
const shot = async (name) => {
  if (!SHOTS) return;
  for (const [w, h] of [[360, 740], [1366, 768]]) {
    await page.setViewport({ width: w, height: h });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: join(SHOTS, `p2-${name}-${w}.png`), fullPage: w === 360 });
  }
};
const layout = async (name) => {
  const bad = [];
  for (const [w, h] of [[320, 640], [360, 740], [768, 1024], [1024, 768], [1366, 768], [1920, 1080]]) {
    await page.setViewport({ width: w, height: h });
    const found = await page.evaluate(() => {
      const wide = document.documentElement.scrollWidth > document.documentElement.clientWidth;
      const seen = [...document.querySelectorAll('body *')].filter((e) => e.getClientRects().length);
      const out = seen.filter((e) => !e.closest('.tabs, .roster') && (e.getBoundingClientRect().right > document.documentElement.clientWidth + 1 || e.getBoundingClientRect().left < -1));
      const small = seen.filter((e) => e.matches('button, .tabs a, select, input:not([type=radio]):not([type=checkbox])') && e.getBoundingClientRect().height < (innerWidth >= 960 ? 33.5 : 43.5)); // smaller for a mouse
      const cut = seen.filter((e) => e.matches('button, h2, h3, label, .tag') && e.scrollWidth > e.clientWidth + 1 && e.clientWidth);
      const tell = (list) => list.slice(0, 3).map((e) => `${e.tagName}.${e.className} ${e.textContent.slice(0, 20)}`);
      return wide || out.length || small.length || cut.length ? { wide, out: tell(out), small: tell(small), cut: tell(cut) } : null;
    });
    if (found) bad.push({ w, ...found });
  }
  await page.setViewport({ width: 1366, height: 768 });
  check(`layout: ${name}, 320 to 1920 px`, bad.length === 0, bad);
};

try {
  await login(page, TEST_ADMIN, 'wrong-password');
  await page.waitForSelector('#message.is-error');
  check('login: wrong password is refused', true);
  await page.$eval('#login-form', (f) => f.reset());
  await login(page, TEST_ADMIN, TEST_ADMIN_PASSWORD);
  await page.waitForFunction(() => location.pathname.includes('/admin/'));
  await ready();

  // Accounts
  await go('accounts');
  for (const role of ['teacher', 'parent', 'student']) {
    await set('name', `PGTEST ${role}`);
    await set('username', `pgtest-${role}`);
    await page.click(`#panel [name=role][value=${role}]`);
    if (role === 'teacher') {
      await set('password', PASSWORD);
      check('accounts: a teacher needs a stage', (await submit()).error);
      await page.click('#panel [name=stage_LOWER_SEC]');
    } else check(`accounts: no stages for a ${role}`, await page.$eval('#panel .stages', (e) => e.getClientRects().length === 0));
    await set('password', PASSWORD);
    const r = await submit();
    check(`accounts: create ${role}`, !r.error && r.text.includes(`pgtest-${role}`), r);
  }
  await set('name', 'x'); await set('username', 'pgtest-student');
  await page.click('#panel [name=role][value=student]'); await set('password', PASSWORD);
  check('accounts: duplicate is refused', (await submit()).error);
  check('accounts: listed', (await rows()).filter((r) => r.includes('pgtest-')).length === 3);
  await layout('accounts');
  await shot('accounts');

  // Years
  await go('years');
  await press('បន្ថែមឆ្នាំសិក្សា', '#list');
  const dates = { name: YEAR, start_date: '2030-01-01', end_date: '2030-12-31', s1_start: '2030-01-01', s1_end: '2030-07-15', s2_start: '2030-07-01', s2_end: '2030-12-31' };
  for (const [k, v] of Object.entries(dates)) await set(k, v);
  await page.$eval('#panel [name=is_current]', (e) => { e.checked = true; });
  check('years: overlapping semesters are refused', (await submit()).error);
  check('years: the form keeps what was typed', await page.$eval('#panel [name=name]', (e) => e.value) === YEAR);
  await set('s1_end', '2030-06-30');
  check('years: created', !(await submit()).error && (await rows()).some((r) => r.includes(YEAR) && r.includes('បច្ចុប្បន្ន')), await rows());
  await pick(YEAR);
  await layout('years');
  await shot('years');

  // Subjects and hours
  await go('subjects');
  await press('វិទ្យាល័យ', '#list');
  await setByText('#place', 'ថ្នាក់ទី១២ វិទ្យាសាស្ត្រ');
  check('subjects: Grade 12 Science has 40 hours', (await page.$eval('#list .count', (e) => e.textContent)).startsWith('៤០'));
  await press('បឋមសិក្សា', '#list');
  await setByText('#place', 'ថ្នាក់ទី១');
  await press('បង្កើតមុខវិជ្ជាថ្មី', '#list');
  await set('code', 'PGTEST'); await set('name_km', 'តេស្ត'); await set('name_en', 'Test');
  check('subjects: new subject', !(await submit()).error);
  await setByText('#panel [name=subject_id]', 'PGTEST'); await set('hours', '2');
  check('subjects: added to the level', !(await submit()).error && (await rows()).some((r) => r.includes('PGTEST')));
  check('subjects: total follows', (await page.$eval('#list .count', (e) => e.textContent)).startsWith('៣២'));
  await layout('subjects');
  await shot('subjects');
  await pick('PGTEST');
  await press('ដកចេញពីកម្រិតនេះ', '#panel');
  await page.waitForFunction(() => document.querySelector('#list .count').textContent.startsWith('៣០'));
  check('subjects: removed from the level', true);

  // Classes
  await go('classes');
  await press('បន្ថែមថ្នាក់', '#list');
  check('classes: empty form is refused', (await submit()).error);
  for (const name of ['PGTEST 7A', 'PGTEST 7B']) {
    await setByText('#panel [name=place]', 'ថ្នាក់ទី៧'); await set('name', name);
    const r = await submit();
    check(`classes: ${name} created`, !r.error, r);
  }
  await pick('PGTEST 7A');
  await page.waitForSelector('#panel .teachers');
  await page.evaluate(() => { const l = [...document.querySelectorAll('.teachers label')].find((x) => x.textContent === 'គណិតវិទ្យា'); l.nextElementSibling.dataset.math = '1'; });
  await setByText('[data-math]', 'pgtest-teacher');
  await page.waitForSelector('.teachers small');
  check('classes: subject teacher saved', await page.$eval('.teachers small', (e) => e.className !== 'error' && e.previousElementSibling.value !== ''));
  await layout('class detail');
  await shot('classes');

  // Import
  await press('នាំចូលពី CSV', '#panel');
  await page.waitForFunction(() => location.hash === '#students');
  await ready();
  const folder = mkdtempSync(join(tmpdir(), 'pgtest-'));
  const NAMES = ['សុខ ដារ៉ា', 'ញ៉ែម រតនា', 'ហេង វិចិត្រ', 'ឧត្តម ស្រីពៅ', 'ព្រហ្ម បញ្ញា'];
  const line = (i) => `PGT-${String(i + 1).padStart(3, '0')},${NAMES[i % 5]} ${i + 1},Test ${i + 1},${i % 2 ? 'ស្រី' : 'ប្រុស'},${(i % 28) + 1}/3/2015`;
  const titles = '\uFEFFអត្តលេខ,ឈ្មោះខ្មែរ,ឈ្មោះឡាតាំង,ភេទ,ថ្ងៃខែឆ្នាំកំណើត';
  const good = Array.from({ length: 30 }, (_, i) => line(i));
  const file = (name, content) => { const path = join(folder, name); writeFileSync(path, content); return path; };
  const choose = async (path) => { await (await page.$('#panel input[type=file]')).uploadFile(path); };
  const badFile = file('bad.csv', [titles, line(0), line(0), 'PGT-900,???? ????,,x,31/2/2015'].join('\r\n'));
  await choose(badFile);
  await page.waitForSelector('.tag.error');
  check('import: errors are listed and the button is off', await page.$$eval('#list li small.error', (l) => l.length) === 2
    && await page.$eval('#panel .main', (e) => e.disabled));
  await layout('import errors');
  await shot('import-errors');
  await choose(file('latin.csv', Buffer.from([0x61, 0xe1, 0x2c, 0xff])));
  check('import: a file with lost Khmer letters is refused', (await result()).text.includes('CSV UTF-8'));
  const goodFile = file('good.csv', [titles, ...good].join('\r\n'));
  await choose(goodFile);
  await page.waitForFunction(() => document.querySelectorAll('.preview li').length === 30);
  check('import: preview saves nothing', (await db.query(`select 1 from students where student_code like 'PGT-%'`)).rowCount === 0);
  await shot('import-preview');
  check('import: 30 students', !(await submit()).error);
  await choose(goodFile);
  await page.waitForFunction(() => document.querySelector('.summary')?.textContent.includes('ដដែល ៣០'));
  check('import: again', !(await submit()).error);
  const saved = (await db.query(`select student_code || ',' || full_name_km as s from students where student_code like 'PGT-%' order by 1`)).rows.map((r) => r.s);
  check('import: twice gives 30, Khmer names intact', saved.length === 30 && saved.every((s, i) => good[i].startsWith(`${s},`)), saved.slice(0, 3));

  // Students and parents
  await press('ត្រឡប់ទៅបញ្ជីសិស្ស');
  await page.waitForSelector('#list input[type=search]');
  await page.type('#list input[type=search]', 'PGT-007');
  check('students: search', (await rows()).length === 1, await rows());
  await pick('PGT-007');
  await setByText('#panel [name=auth_user_id]', 'pgtest-student');
  await set('full_name_km', 'តេស្ត ឈ្មោះថ្មី');
  check('students: edit and link account', !(await submit()).error);
  await setByText('#parent', 'pgtest-parent');
  await press('ភ្ជាប់', '#panel');
  await page.waitForSelector('#panel .links-list li');
  check('students: parent linked', true);
  await layout('students');
  await shot('students');
  // The details of the school's list
  for (const [k, v] of Object.entries({ birth_village: 'ភូមិតេស្ត', birth_province: 'ខេត្តតេស្ត', father_name: 'តេស្ត ឪពុក', guardian_phone: 'abc', joined_on: '2022-10-17', left_on: '2020-01-01', remarks: 'រួសរាយ' })) await set(k, v);
  await press('ដូចទីកន្លែងកំណើត', '#panel');
  check('details: a wrong phone and a wrong date are refused', (await submit()).error
    && (await page.$$eval('#panel .invalid', (l) => l.map((e) => e.dataset.field))).join() === 'left_on,guardian_phone');
  await set('guardian_phone', '012 000 000'); await set('left_on', '');
  check('details: saved', !(await submit()).error);
  const kept = (await db.query(`select d.* from student_details d join students s on s.id = d.student_id where s.student_code = 'PGT-007'`)).rows[0];
  check('details: the address is copied from the birth place', kept?.home_village === 'ភូមិតេស្ត' && kept.home_province === 'ខេត្តតេស្ត' && kept.home_commune === null, kept);
  await layout('student form with details');
  await shot('student-form');
  await press('ត្រឡប់ទៅបញ្ជីសិស្ស');
  await page.waitForSelector('#list input[type=search]');
  await press('បញ្ជីឈ្មោះសិស្ស', '#list');
  await page.waitForSelector('.roster');
  const lists = await page.$$eval('.roster', (l) => l.map((e) => e.tBodies[0].rows.length));
  check('list: every student of the class, in one table', lists.includes(30), lists);
  await layout('student list');
  await shot('student-list');
  await page.evaluate(() => { [...document.querySelectorAll('.roster button')].find((b) => b.closest('tr').textContent.includes('PGT-007')).click(); });
  await page.waitForSelector('#panel [name=student_code]');
  check('list: a name opens the student', await page.$eval('#panel [name=student_code]', (e) => e.value) === 'PGT-007');

  await press('ត្រឡប់ទៅបញ្ជីសិស្ស');
  await page.waitForSelector('.roster');
  await press('ត្រឡប់ទៅបញ្ជីសិស្ស');
  await press('បន្ថែមសិស្ស', '#list');
  await set('student_code', 'PGT-007'); await set('full_name_km', 'ក');
  check('students: duplicate code is refused', (await submit()).error);
  await set('student_code', 'PGT-500');
  check('students: added by hand', !(await submit()).error);

  // In use, language, signed-in roles
  await go('years');
  await pick(YEAR);
  await press('លុបឆ្នាំសិក្សា', '#panel');
  const inUse = await result();
  check('years: a year in use cannot be deleted, and the message says why', inUse.error && inUse.text.includes('កំពុងប្រើ'), inUse);
  await page.click('#lang-en');
  await page.waitForFunction(() => document.querySelector('#list h2').textContent === 'Academic Year');
  await go('students');
  await layout('students in English');
  await page.click('#lang-km');
  const want = { teacher: 30, parent: 1, student: 1 };
  await Promise.all(Object.entries(want).map(async ([role, n]) => {
    const other = await open();
    await login(other, `pgtest-${role}`, PASSWORD);
    await other.waitForFunction((r) => location.pathname.includes(`/${r}/`) && !document.querySelector('#content').hidden, {}, role);
    let seen;
    if (role === 'teacher') {
      await other.evaluate(() => { location.hash = 'students'; });
      await other.waitForFunction(() => document.querySelectorAll('#list li').length > 0 && document.querySelector('.tabs [aria-current]').hash === '#students');
      seen = await other.$$eval('#list li', (l) => l.length);
    } else {
      await other.waitForSelector('#content h2');
      seen = await other.evaluate(async () => (await (await import('/src/api.js')).api('GET', '/learners')).length);
    }
    check(`${role}: sees ${n}`, seen === n, seen);
    for (const area of ['admin', 'teacher', 'parent', 'student'].filter((a) => a !== role)) {
      await other.goto(`${BASE}/public/${area}/index.html`);
      await other.waitForFunction((r) => location.pathname.includes(`/${r}/`) && !document.querySelector('#content').hidden, {}, role);
    }
    check(`${role}: kept out of the other pages`, true);
    // The API must refuse too, not only the page.
    const answers = await other.evaluate(async () => {
      const { api } = await import('/src/api.js');
      const { createAccount } = await import('/src/auth.js');
      const code = (work) => work.then(() => 'ALLOWED', (e) => e.code);
      return [
        await code(api('GET', '/setup')),
        await code(api('POST', '/students', { student_code: 'PGT-HACK', full_name_km: 'ក' })),
        await code(createAccount({ name: 'x', username: 'pgtest-hack', password: 'Made-up-pass-1', role: 'admin' })),
      ];
    });
    check(`${role}: cannot use admin functions`, answers.join() === 'forbidden,forbidden,refused', answers);
    await other.click('#logout-btn');
    await other.waitForFunction(() => location.pathname.endsWith('/public/index.html'));
    await other.goto(`${BASE}/public/${role}/index.html`);
    await other.waitForSelector('#login-form');
    check(`${role}: page is closed after sign-out`, true);
  }));
  await page.click('#logout-btn');
  await page.waitForFunction(() => location.pathname.endsWith('/public/index.html'));
  check('sign out', true);
} catch (err) {
  check('run', false, err.message);
  if (SHOTS) await page.screenshot({ path: join(SHOTS, 'p2-fail.png') });
} finally {
  await cleanUp();
  await db.end();
  await browser.close();
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exitCode = failed ? 1 : 0;
