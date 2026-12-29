// Browser test of scores, the teacher's student list and password reset.
// Local test site only (npm run dev). Makes its own school year named PGS, makes it
// current for a minute, then deletes it and restores the current year. So do not
// run it at the same time as the other browser tests.
// Env: DEV_DATABASE_URL, TEST_ADMIN, TEST_ADMIN_PASSWORD, optional SHOTS and SHOW=1.
import { join } from 'node:path';
import pg from 'pg';
import puppeteer from 'puppeteer-core';

const BASE = 'http://localhost:8080';
const { DEV_DATABASE_URL, TEST_ADMIN, TEST_ADMIN_PASSWORD, SHOTS, SHOW } = process.env;
const PASSWORD = 'Made-up-pass-1';
const NEW_PASSWORD = 'Made-up-pass-2';
let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed += 1;
  console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : JSON.stringify(detail));
};
if (!DEV_DATABASE_URL.includes('ep-bitter-truth-brldou41')) throw new Error('This is not the dev-data branch.');
const db = new pg.Pool({ connectionString: DEV_DATABASE_URL, max: 1 });
db.on('error', (err) => console.log('note: database connection dropped,', err.code));
const currentBefore = (await db.query(`select id from academic_years where is_current and name not like 'PGS %'`)).rows[0]?.id
  ?? (await db.query(`select id from academic_years where name = 'TEST 2026-2027'`)).rows[0]?.id;
async function cleanUp() {
  const sheets = `select a.id from assessments a join classes c on c.id = a.class_id where c.name like 'PGS %'`;
  await db.query(`delete from results where result_period_id in (select p.id from result_periods p join classes c on c.id = p.class_id where c.name like 'PGS %')`);
  await db.query(`delete from result_periods where class_id in (select id from classes where name like 'PGS %')`);
  await db.query(`delete from score_audit where score_id in (select id from scores where assessment_id in (${sheets}))`);
  await db.query(`delete from scores where assessment_id in (${sheets})`);
  await db.query(`delete from assessments where id in (${sheets})`);
  await db.query(`delete from attendance where class_id in (select id from classes where name like 'PGS %')`);
  await db.query(`delete from students where student_code like 'PGS-%'`);
  await db.query(`delete from classes where name like 'PGS %'`);
  await db.query(`delete from academic_years where name like 'PGS %'`);
  await db.query(`delete from neon_auth."user" where email like 'pgs-%@school.invalid'`);
  if (currentBefore) await db.query('update academic_years set is_current = true where id = $1 and not is_current', [currentBefore]);
}
await cleanUp();

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: !SHOW, slowMo: SHOW ? 12 : 0,
  args: ['--no-sandbox', '--no-proxy-server', '--window-size=1400,900'],
});
async function login(name, password) {
  const page = await (await browser.createBrowserContext()).newPage();
  await page.setViewport({ width: 1366, height: 768 });
  page.setDefaultTimeout(12000);
  page.asked = [];
  page.agree = true;
  page.on('pageerror', (e) => check('no script error', false, e.message));
  page.on('dialog', async (d) => { page.asked.push(d.message()); await (page.agree ? d.accept() : d.dismiss()); });
  await page.goto(`${BASE}/`);
  await page.waitForFunction(() => localStorage.lang);
  await page.type('#username', name);
  await page.type('#password', password);
  await page.click('#submit-btn');
  return page;
}
const ready = (page) => page.waitForFunction(() => document.querySelector('#user-name')?.textContent && document.querySelector('#list')?.getAttribute('aria-busy') === 'false');
async function enter(name, password, area) {
  const page = await login(name, password);
  await page.waitForFunction((a) => location.pathname.includes(`/${a}/`), {}, area);
  await ready(page);
  return page;
}
const go = async (page, name) => {
  await page.$eval(`.tabs a[href="#${name}"]`, (a) => a.click());
  await page.waitForFunction((n) => document.querySelector('.tabs [aria-current]')?.hash === `#${n}`, {}, name);
  await ready(page);
};
const choose = (page, selector, words) => page.$eval(selector, (e, w) => {
  e.value = [...e.options].find((o) => o.textContent.includes(w)).value;
  e.dispatchEvent(new Event('change', { bubbles: true }));
}, words);
const title = (page, words) => page.waitForFunction((w) => document.querySelector('#panel h2')?.textContent.includes(w), {}, words);
const boxes = (page) => page.$$eval('.score input', (l) => l.map((e) => e.value));
const type = async (page, i, text) => {
  const box = (await page.$$('.score input'))[i];
  await box.click({ count: 3 });
  await page.keyboard.press('Backspace');
  await box.type(text);
};
const saved = async (page) => {
  await page.click('#panel .main');
  return page.waitForFunction(() => {
    const r = document.querySelector('#panel .result');
    return r?.textContent && !r.textContent.includes('កំពុងរក្សា') ? { text: r.textContent, error: r.classList.contains('error') } : null;
  }).then((h) => h.jsonValue());
};
const pressRow = (page, words, selector) => page.evaluate((w, s) => [...document.querySelectorAll('#list li')].find((l) => l.textContent.includes(w)).querySelector(s).click(), words, selector);
async function layout(page, name) {
  const bad = [];
  for (const [w, h] of [[320, 640], [360, 740], [768, 1024], [1366, 768], [1920, 1080]]) {
    await page.setViewport({ width: w, height: h });
    const found = await page.evaluate(() => {
      const width = document.documentElement.clientWidth;
      const seen = [...document.querySelectorAll('body *')].filter((e) => e.getClientRects().length && !e.closest('.tabs, thead, .averages table, .roster'));
      const tell = (list) => list.slice(0, 3).map((e) => `${e.tagName}.${e.className} ${e.textContent.slice(0, 20)}`);
      const out = seen.filter((e) => e.getBoundingClientRect().right > width + 1 || e.getBoundingClientRect().left < -1);
      const small = seen.filter((e) => e.matches('button, select, .score input, .mark input') && e.getBoundingClientRect().height < 43.5);
      const cut = seen.filter((e) => e.matches('button, h2, td, th, strong') && e.scrollWidth > e.clientWidth + 1 && e.clientWidth);
      return document.documentElement.scrollWidth > width || out.length || small.length || cut.length ? { out: tell(out), small: tell(small), cut: tell(cut) } : null;
    });
    if (found) bad.push({ w, ...found });
    if (SHOTS && (w === 360 || w === 1366)) await page.screenshot({ path: join(SHOTS, `p5-${name.replace(/ /g, '-')}-${w}.png`) });
  }
  await page.setViewport({ width: 1366, height: 768 });
  check(`layout: ${name}, 320 to 1920 px`, bad.length === 0, bad);
}

try {
  // Made-up year, classes, accounts and 12 students
  await db.query('update academic_years set is_current = false where is_current');
  const year = (await db.query(`insert into academic_years (name, start_date, end_date, is_current)
    values ('PGS 2026', '2026-10-01', '2027-08-31', true) returning id`)).rows[0].id;
  await db.query(`insert into terms (academic_year_id, semester, start_date, end_date) values
    ($1, 1, '2026-10-01', '2027-02-28'), ($1, 2, '2027-03-01', '2027-08-31')`, [year]);
  await db.query(`insert into level_subjects (academic_year_id, level_id, track_id, subject_id, hours_per_week)
    select $1, level_id, track_id, subject_id, hours_per_week from level_subjects where academic_year_id is null`, [year]);
  const admin = await enter(TEST_ADMIN, TEST_ADMIN_PASSWORD, 'admin');
  await admin.evaluate(async (password) => {
    const { createAccount } = await import('/src/auth.js');
    for (const n of ['math', 'home']) await createAccount({ name: `PGS ${n}`, username: `pgs-${n}`, password, role: 'teacher' });
    for (const role of ['student', 'parent']) await createAccount({ name: `PGS ${role}`, username: `pgs-${role}`, password, role });
  }, PASSWORD);
  await db.query(`insert into teacher_stages (teacher_id, stage_id) select u.id, s.id from neon_auth."user" u, stages s
    where u.email in ('pgs-math@school.invalid', 'pgs-home@school.invalid') and s.code = 'LOWER_SEC'`);
  await db.query(`insert into classes (academic_year_id, level_id, track_id, name, homeroom_teacher_id)
    select $1, l.id, t.id, v.name, case when v.name = 'PGS 7A' then u.id end from levels l, tracks t, neon_auth."user" u,
      (values ('PGS 7A', 'G7'), ('PGS 8A', 'G8')) v(name, level)
    where l.code = v.level and t.code = 'COMMON' and u.email = 'pgs-home@school.invalid'`, [year]);
  await db.query(`insert into class_teachers (class_id, subject_id, teacher_id) select c.id, s.id, u.id
    from classes c, subjects s, neon_auth."user" u where c.name like 'PGS %' and s.code = 'MATH' and u.email = 'pgs-math@school.invalid'`);
  await db.query(`insert into students (student_code, full_name_km, full_name_en, sex, birth_date)
    select 'PGS-' || lpad(n::text, 2, '0'), 'តេស្ត សិស្ស ' || n, 'Test Student ' || n, 'F', '2014-03-05' from generate_series(1, 12) n`);
  await db.query(`insert into enrollments (student_id, class_id, academic_year_id) select s.id, c.id, $1 from students s
    join classes c on c.name = case when s.student_code <= 'PGS-10' then 'PGS 7A' else 'PGS 8A' end where s.student_code like 'PGS-%'`, [year]);

  await db.query(`update students set auth_user_id = u.id from neon_auth."user" u where student_code = 'PGS-01' and u.email = 'pgs-student@school.invalid'`);
  await db.query(`insert into student_guardians (student_id, parent_user_id) select s.id, u.id from students s, neon_auth."user" u
    where s.student_code = 'PGS-01' and u.email = 'pgs-parent@school.invalid'`);

  // Admin sets the maximum
  await admin.reload();
  await ready(admin);
  await go(admin, 'subjects');
  await admin.evaluate(() => [...document.querySelectorAll('.pages button')].find((b) => b.textContent === 'អនុវិទ្យាល័យ').click());
  await choose(admin, '#place', 'ថ្នាក់ទី៧');
  await pressRow(admin, 'MATH', 'button.pick');
  await admin.waitForSelector('#panel [name=max_score]');
  const setMax = (v) => admin.$eval('#panel [name=max_score]', (e, x) => { e.value = x; }, v);
  await setMax('0');
  await admin.click('#panel .main');
  check('max: 0 is marked in red', await admin.waitForSelector('[data-field=max_score] .field-error').then(() => true, () => false));
  await setMax('20');
  check('max: admin sets 20', !(await saved(admin)).error && await admin.waitForFunction(() => [...document.querySelectorAll('#list li')].some((l) => l.textContent.includes('MATH') && l.textContent.includes('២០'))).then(() => true, () => false));
  await layout(admin, 'admin subjects');

  // Teacher enters scores
  const [math, home] = await Promise.all([enter('pgs-math', PASSWORD, 'teacher'), enter('pgs-home', PASSWORD, 'teacher')]);
  await go(math, 'scores');
  await title(math, 'PGS 7A');
  const options = await math.$$eval('#score-subject option', (l) => l.map((o) => o.textContent));
  check('scores: only the assigned subject', options.join() === 'គណិតវិទ្យា', options);
  check('scores: all students in one table, all empty', (await boxes(math)).length === 10 && (await boxes(math)).every((v) => v === ''));
  check('scores: today\'s semester is chosen', await math.$eval('#score-term', (e) => e.selectedOptions[0].textContent) === 'ឆមាសទី១', await math.$eval('#score-term', (e) => e.selectedOptions[0].textContent));
  await type(math, 0, '0'); await type(math, 1, '17,5'); await type(math, 2, '១២'); await type(math, 3, '21'); await type(math, 4, '-1');
  await math.click('#panel .main');
  await math.waitForSelector('.field-error');
  const marked = await math.$$eval('.scores tbody tr', (l) => l.map((r, i) => (r.querySelector('.field-error') ? i : -1)).filter((i) => i >= 0));
  check('scores: 21 of 20 and -1 are marked, first one focused, nothing saved', marked.join() === '3,4'
    && await math.evaluate(() => document.activeElement === document.querySelectorAll('.score input')[3])
    && (await db.query(`select 1 from scores s join students t on t.id = s.student_id where t.student_code like 'PGS-%'`)).rowCount === 0, marked);
  await layout(math, 'score errors');
  math.agree = false;
  math.asked = [];
  await choose(math, '#score-term', 'ទី២');
  await new Promise((r) => { setTimeout(r, 300); });
  check('scores: changing the semester with unsaved scores asks; "no" keeps them', math.asked.length === 1 && (await boxes(math))[1] === '17,5'
    && (await math.$eval('#score-term', (e) => e.selectedOptions[0].textContent)) === 'ឆមាសទី១', math.asked);
  math.agree = true;
  await type(math, 3, '20'); await type(math, 4, '');
  check('scores: saved together', !(await saved(math)).error);
  await math.waitForFunction(() => document.querySelector('.scores .changed').textContent);
  check('scores: 0 stays 0, empty stays empty, 17,5 and Khmer digits are read', (await boxes(math)).slice(0, 5).join('|') === '0|17.5|12|20|', await boxes(math));
  const who = await math.$$eval('.scores .changed', (l) => l.slice(0, 5).map((e) => e.textContent));
  check('scores: who and when', who[0].startsWith('PGS math, ') && /[០-៩]{2}:[០-៩]{2}$/.test(who[0]) && who[4] === '', who);
  await math.focus('.score input');
  await math.keyboard.press('Enter');
  check('scores: Enter goes to the next student', await math.evaluate(() => document.activeElement === document.querySelectorAll('.score input')[1]));
  const bar = [];
  for (const [w, h] of [[1366, 768], [360, 740]]) {
    await math.setViewport({ width: w, height: h });
    await math.evaluate(() => document.querySelectorAll('.score input')[2].scrollIntoView({ block: 'center' }));
    bar.push(await math.evaluate(() => { const r = document.querySelector('#panel .main').getBoundingClientRect(); return r.top > 0 && r.bottom <= window.innerHeight; }));
  }
  check('scores: Save stays in view', bar.every(Boolean), bar);
  await math.setViewport({ width: 1366, height: 768 });
  await layout(math, 'scores');

  // Homeroom teacher: enters every subject of the class
  await go(home, 'scores');
  await title(home, 'PGS 7A');
  await choose(home, '#score-subject', 'គណិតវិទ្យា');
  await title(home, 'គណិតវិទ្យា');
  check('homeroom: sees the scores of the subject teacher, in boxes', (await boxes(home)).slice(0, 5).join('|') === '0|17.5|12|20|', await boxes(home));
  check('homeroom: all subjects, none view only', await home.$$eval('#score-subject option', (l) => l.length > 8 && l.every((o) => !o.textContent.includes('មើលតែប៉ុណ្ណោះ'))));
  await choose(home, '#score-subject', 'ភាសាខ្មែរ');
  await title(home, 'ភាសាខ្មែរ');
  await type(home, 9, '7');
  check('homeroom: saves a subject without a teacher', !(await saved(home)).error);
  await layout(home, 'homeroom scores');
  const refused = await math.evaluate(async () => {
    const { api } = await import('/src/api.js');
    return api('GET', '/homeroom/classes').then((l) => l.length);
  });
  check('subject teacher: no class to manage', refused === 0, refused);

  // Two people at once
  await type(math, 0, '9'); await type(math, 5, '8');
  await admin.evaluate(async (path) => {
    const { api } = await import('/src/api.js');
    const { rows } = await api('GET', path);
    await api('PUT', path, { scores: [{ student_id: rows[0].id, score: 3, seen: rows[0].changed_at }] });
  }, await math.evaluate(() => `/classes/${document.querySelector('#score-class').value}/scores/${document.querySelector('#score-subject').value}/${document.querySelector('#score-term').value}`));
  await math.click('#panel .main');
  await math.waitForFunction((n) => document.querySelector('.scores .changed').textContent.startsWith(n) && document.querySelector('.field-error'), {}, 'admin');
  check('conflict: the row is marked, shows who changed it, and the typed scores stay', (await boxes(math))[0] === '9' && (await boxes(math))[5] === '8');
  check('conflict: saving again works', !(await saved(math)).error);
  await math.waitForFunction(() => document.querySelector('.scores .changed').textContent.startsWith('PGS math'));
  check('conflict: history has every step', (await db.query(`select 1 from score_audit a join scores s on s.id = a.score_id
    join students t on t.id = s.student_id where t.student_code = 'PGS-01'`)).rowCount === 3);
  await type(math, 0, '');
  await saved(math);
  check('scores: clearing makes it empty, not 0', (await db.query(`select score from scores s join students t on t.id = s.student_id where t.student_code = 'PGS-01'`)).rows[0].score === null);
  await math.click('#lang-en');
  await math.waitForFunction(() => document.querySelector('#list h2').textContent === 'Scores');
  check('scores: English', (await math.$eval('.scores caption', (e) => e.textContent)).includes('Maximum score 20'));
  await layout(math, 'scores English');
  await math.click('#lang-km');

  // The maximum is fixed now
  await setMax('10');
  check('max: refused after scores exist, beside the box', (await saved(admin)).error && await admin.waitForSelector('[data-field=max_score] .field-error').then(() => true, () => false));

  // Monthly tests: the admin chooses the months
  await go(admin, 'years');
  await pressRow(admin, 'PGS 2026', 'button.pick');
  await admin.waitForSelector('[name=s1_m10]');
  const monthBoxes = () => admin.$$eval('#panel [name^=s1_m]', (l) => l.map((e) => `${e.name.slice(4)}${e.checked ? '+' : ''}`).join());
  check('months: only those inside the semester, none chosen at first', await monthBoxes() === '10,11,12,1,2', await monthBoxes());
  for (const name of ['s1_m10', 's1_m11', 's2_m3']) await admin.click(`[name=${name}]`);
  check('months: saved', !(await saved(admin)).error);
  await admin.reload();
  await ready(admin);
  await pressRow(admin, 'PGS 2026', 'button.pick');
  await admin.waitForSelector('[name=s1_m10]');
  check('months: still chosen after opening again', await monthBoxes() === '10+,11+,12,1,2', await monthBoxes());
  await layout(admin, 'admin months');

  // The teacher enters October, with an absent and an exempt student
  await math.reload();
  await ready(math);
  await choose(math, '#score-class', 'PGS 7A');
  await title(math, 'PGS 7A');
  check('monthly: the tests of the semester', (await math.$$eval('#score-period option', (l) => l.map((o) => o.textContent))).join() === 'តុលា,វិច្ឆិកា,ប្រឡងឆមាស');
  await choose(math, '#score-period', 'តុលា');
  await title(math, 'តុលា');
  check('monthly: separate from the exam', (await boxes(math)).every((v) => v === ''));
  const status = (i, value) => math.evaluate((n, v) => {
    const box = document.querySelectorAll('.score select')[n];
    box.value = v;
    box.dispatchEvent(new Event('change', { bubbles: true }));
  }, i, value);
  const statuses = () => math.$$eval('.score select', (l) => l.slice(0, 4).map((e) => e.value).join());
  await type(math, 0, '16'); await type(math, 1, '12');
  await status(1, 'absent'); await status(2, 'exempt'); await status(3, 'absent');
  await type(math, 3, '10');
  check('monthly: absent empties the box; typing a score takes absent away', (await boxes(math)).slice(0, 4).join('|') === '16|||10' && await statuses() === 'scored,absent,exempt,scored', await statuses());
  check('monthly: saved', !(await saved(math)).error);
  await math.waitForFunction(() => document.querySelector('.scores .changed').textContent);
  check('monthly: absent and exempt count as entered', (await math.$eval('.scores caption', (e) => e.textContent)).includes('៤/១០'));
  await math.reload();
  await ready(math);
  await choose(math, '#score-class', 'PGS 7A');
  await choose(math, '#score-period', 'តុលា');
  await title(math, 'តុលា');
  check('monthly: the same after opening again', (await boxes(math)).slice(0, 4).join('|') === '16|||10' && await statuses() === 'scored,absent,exempt,scored', await statuses());
  await layout(math, 'monthly scores');
  await go(math, 'results');
  check('results: a subject teacher sees none before publishing', await math.$('.averages') === null && await math.$('#list .note') !== null);

  // The homeroom teacher sees drafts. Points of 10 for students 1, 2, 3 and the rest: 8, 9, 8, 5
  const cells = (page, i = 0) => page.$$eval('.averages tbody tr', (l, n) => [...l[n].querySelectorAll('td')].map((e) => e.textContent).join(), i);
  const openResults = async (page, period) => {
    await go(page, 'results');
    await choose(page, '#result-class', 'PGS 7A');
    await ready(page);
    await page.$eval('#result-period', (e, w) => {
      e.value = [...e.options].find((o) => o.textContent === w).value;
      e.dispatchEvent(new Event('change', { bubbles: true }));
    }, period);
    await page.waitForFunction((w) => document.querySelector('#panel h2')?.textContent.endsWith(w), {}, period);
    await ready(page);
  };
  await home.reload();
  await ready(home);
  await openResults(home, 'ឆមាសទី១');
  check('results: missing subjects are counted, no average yet', /^ខ្វះ/.test(await cells(home)) && (await cells(home)).endsWith('–,–,–'), await cells(home));
  check('results: the homeroom teacher has no lock button', await home.$('.status-bar button') === null);
  await openResults(admin, 'ឆមាសទី១');
  await admin.click('#do-lock');
  await admin.waitForSelector('#panel .result.error');
  check('results: an incomplete semester cannot be locked', (await admin.$eval('#panel .result', (e) => e.textContent)).includes('នៅខ្វះពិន្ទុ'));
  await layout(admin, 'results refused');
  const filled = await admin.evaluate(async () => {
    const { api } = await import('/src/api.js');
    const klass = (await api('GET', '/scores/classes')).find((c) => c.name === 'PGS 7A');
    await Promise.all(klass.subjects.map(async (s) => {
      for (const term of klass.terms) {
        for (const test of [...term.test_months.map((m) => `/${m}`), '']) {
          const path = `/classes/${klass.id}/scores/${s.id}/${term.id}${test}`;
          const sheet = await api('GET', path);
          await api('PUT', path, { scores: sheet.rows.map((r, i) => ({ student_id: r.id, score: sheet.max_score * ([8, 9, 8][i] ?? 5) / 10, seen: r.changed_at })) });
        }
      }
    }));
    return klass.subjects.length;
  });
  await home.reload();
  await ready(home);
  await openResults(home, 'ឆមាសទី១');
  const wanted = ['៨.០០,៨.០០,៨.០០,៨.០០,៨.០០,២,B', '៩.០០,៩.០០,៩.០០,៩.០០,៩.០០,១,A', '៨.០០,៨.០០,៨.០០,៨.០០,៨.០០,២,B', '៥.០០,៥.០០,៥.០០,៥.០០,៥.០០,៤,E'];
  const got = await Promise.all([0, 1, 2, 3].map((i) => cells(home, i)));
  check(`results: ${filled} subjects, mathematics out of 20 too; ranks 2, 1, 2, 4`, got.join('|') === wanted.join('|'), got);
  check('results: no stray words', !/false|null|undefined/.test(await home.$eval('.desk', (e) => e.innerText)));
  await layout(home, 'results');

  // Paper: the browser makes the PDF, so window.print is only counted here
  const paper = async (page, button, name, extraRows = 0) => {
    await page.waitForNetworkIdle({ idleTime: 300 }); // the page may still be drawn again
    await page.evaluate(() => { window.printed = null; window.print = () => { window.printed = document.title; }; });
    await page.click(button);
    const file = await page.waitForFunction(() => window.printed).then((h) => h.jsonValue());
    const text = await page.$eval('#print', (e) => e.textContent);
    const cells = [...new Set(await page.$$eval('#print tbody tr', (l) => l.map((e) => e.cells.length)))];
    const tables = await page.$$eval('#print table', (l) => l.map((e) => e.textContent));
    await page.evaluate((n) => { const body = document.querySelector('#print tbody'); for (let i = 0; i < n; i += 1) body.append(body.lastChild.cloneNode(true)); }, extraRows);
    const pdf = Buffer.from(await page.pdf({ preferCSSPageSize: true, printBackground: true, path: SHOTS ? join(SHOTS, `${name}.pdf`) : undefined })).toString('latin1');
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    const gone = await page.evaluate(() => document.querySelector('#print') === null && ['គ្រូ', 'អ្នកគ្រប់គ្រង'].includes(document.title));
    return { file, text, tables, cells, pages: pdf.match(/\/Type\s*\/Page\b/g).length, wide: /MediaBox\s*\[\s*0 0 84\d/.test(pdf), gone };
  };
  await openResults(home, 'តុលា, ឆមាសទី១');
  const monthList = await paper(home, '#print-list', 'list-month');
  check('print: the list of a month, landscape, one page', monthList.wide && monthList.pages === 1 && monthList.gone && monthList.text.includes('បន្ទុក (ម៉ោង/សប្ដាហ៍)៧៧៧៦៦២២១១១៤០')
    && ['គណិតវិទ្យា (២០)', 'ពិន្ទុសរុប', 'PGS-10', 'PGS home', 'អវត្តមាន', 'ព្រាង'].every((w) => monthList.text.includes(w)) && !/false|null|undefined|NaN/.test(monthList.text), monthList);
  await openResults(home, 'ឆមាសទី១');
  const semesterList = await paper(home, '#print-list', 'list-semester');
  check('print: the list of a semester', semesterList.wide && semesterList.pages === 1 && semesterList.text.includes('៨.០០'), semesterList);
  const cards = await paper(home, '#print-cards', 'cards');
  check('print: one page for each student', cards.pages === 10 && !cards.wide && !/false|null|undefined|NaN/.test(cards.text), { ...cards, text: cards.text.slice(0, 600) });
  await home.waitForNetworkIdle({ idleTime: 300 });
  await choose(home, '#print-student', 'PGS-01');
  const card = await paper(home, '#print-cards', 'card');
  check('print: the card of one student', card.pages === 1 && card.file.endsWith('PGS-01') && card.text.includes('៨.០០') && card.text.includes('២ / ១០') && !card.text.includes('PGS-02'), card);
  check('print: a card with 14 subjects is still one page', (await paper(home, '#print-cards', 'card-14', 4)).pages === 1);
  check('print: a list of 45 students, headings on every page', (await paper(home, '#print-list', 'list-45', 35)).pages <= 3);
  await openResults(home, 'ពេញមួយឆ្នាំ');
  const yearCards = await paper(home, '#print-cards', 'cards-year');
  check('print: the year', yearCards.pages === 10 && !/false|null|undefined|NaN/.test(yearCards.text), { ...yearCards, text: yearCards.text.slice(0, 600) });
  await openResults(home, 'ឆមាសទី១');

  await go(admin, 'subjects');
  await admin.evaluate(() => { [...document.querySelectorAll('#list button')].find((b) => b.textContent === 'PDF គ្រប់ថ្នាក់').id = 'loads'; });
  const loadTable = await paper(admin, '#loads', 'loads');
  const tables = loadTable.tables.map((x) => x.replace(/\s+/g, ' '));
  check('print: the load of 18 levels, a page for each level', loadTable.pages === 18 && loadTable.gone && tables.length === 18
    && tables.filter((x) => x.endsWith('សរុប៣០')).length === 9 && tables.filter((x) => x.endsWith('សរុប៤០')).length === 9, { ...loadTable, text: '' });

  // The admin locks and publishes; nobody else sees it before
  const [kid, parent] = await Promise.all(['student', 'parent'].map((role) => login(`pgs-${role}`, PASSWORD)));
  const learnerHome = (page) => page.waitForFunction(() => document.querySelector('.learn h2'));
  await Promise.all([learnerHome(kid), learnerHome(parent)]);
  const step = async (button, words) => {
    await admin.click(`#do-${button}`);
    await admin.waitForFunction((w) => document.querySelector('.status-bar .tag')?.textContent === w, {}, words);
  };
  await openResults(admin, 'ឆមាសទី១');
  await step('lock', 'បានចាក់សោ');
  await kid.reload();
  await learnerHome(kid);
  check('student: locked results are not shown', await kid.$('.results-link') === null);
  await step('publish_results', 'បានផ្សាយ');
  await layout(admin, 'results published');
  for (const [name, page] of [['student', kid], ['parent', parent]]) {
    await page.reload();
    await page.waitForSelector('.results-link');
    await page.click('.results-link');
    await page.waitForSelector('.results li');
    const words = await page.$$eval('.results li', (l) => l.map((e) => e.innerText.replace(/\s+/g, ' ')));
    check(`${name}: own average, rank and grade only`, words.length === 1 && ['ឆមាសទី១', '៨.០០', '២/១០', 'B'].every((w) => words[0].includes(w)), words);
    await layout(page, `${name} results`);
  }
  await math.reload();
  await ready(math);
  await openResults(math, 'ឆមាសទី១');
  check('print: not for a subject teacher', await math.$('.print-bar') === null);
  check('results: a subject teacher sees the published list, without its parts', await cells(math, 1) === '៩.០០,១,A', await cells(math, 1));

  // Locked scores
  const openOctober = async (page) => {
    await go(page, 'scores');
    await choose(page, '#score-class', 'PGS 7A');
    await ready(page);
    await choose(page, '#score-subject', 'គណិតវិទ្យា');
    await ready(page);
    await choose(page, '#score-period', 'តុលា');
    await title(page, 'គណិតវិទ្យា, តុលា');
  };
  await openOctober(math);
  check('locked: the teacher can only read', await math.$('.score input') === null && (await math.$eval('.scores caption', (e) => e.textContent)).includes('បានចាក់សោ'));
  await openOctober(admin);
  await type(admin, 0, '20');
  await admin.click('#panel .main');
  check('locked: the admin must give a reason', await admin.waitForSelector('[data-field=reason] .field-error').then(() => true, () => false));
  await admin.type('#f-reason', 'Marked again');
  await layout(admin, 'locked scores');
  check('locked: saved with a reason', !(await saved(admin)).error && (await db.query(`select 1 from score_audit where reason = 'Marked again'`)).rowCount === 1);
  await openResults(admin, 'ឆមាសទី១');
  check('locked: the published average follows', (await cells(admin)).includes('៨.០៥,២'), await cells(admin));
  await openResults(admin, 'ពេញមួយឆ្នាំ');
  check('results: the year and pass', (await cells(admin)).endsWith('ជាប់'), await cells(admin));
  await layout(admin, 'results year');
  await openResults(admin, 'ឆមាសទី១');
  await step('unpublish', 'បានចាក់សោ');
  await step('unlock', 'ព្រាង');
  await math.reload();
  await ready(math);
  await openOctober(math);
  check('unlocked: the teacher can enter scores again', await math.$('.score input') !== null);
  await go(admin, 'years');
  await pressRow(admin, 'PGS 2026', 'button.pick');
  await admin.waitForSelector('[name=s1_m10]');
  await admin.click('[name=s1_m10]');
  check('months: a month with scores cannot be removed', (await saved(admin)).error);

  // Students tab
  await go(math, 'students');
  const list = () => math.$$eval('#list li', (l) => l.map((e) => e.innerText.replace(/\s+/g, ' ')));
  check('students: class name on every row', (await list()).length === 12 && (await list()).every((r) => /PGS [78]A/.test(r)));
  await choose(math, '#class-filter', 'PGS 8A');
  check('students: class filter', (await list()).length === 2, await list());
  await pressRow(math, 'PGS-11', 'button.pick');
  const details = await math.$eval('#panel .details', (e) => e.innerText);
  check('students: details', ['PGS-11', 'PGS 8A', 'Test Student 11', 'ស្រី', '០៥/០៣/២០១៤'].every((w) => details.includes(w)), details);
  await layout(math, 'teacher students');

  check('students: a subject teacher only reads', await math.$('#panel form') === null && !(await math.$eval('#list', (e) => e.innerText)).includes('បន្ថែមសិស្ស'));
  await go(home, 'students');
  await home.evaluate(() => [...document.querySelectorAll('#list button')].find((b) => b.textContent === 'បន្ថែមសិស្ស').click());
  await home.waitForSelector('#panel [name=student_code]');
  const put = (name, value) => home.$eval(`#panel [name=${name}]`, (e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }, value);
  await put('student_code', 'PGS-11'); await put('full_name_km', 'តេស្ត ថ្មី');
  check('homeroom: a student of another class is refused', (await saved(home)).error && await home.$('[data-field=student_code] .field-error') !== null);
  await put('student_code', 'PGS-NEW');
  check('homeroom: adds a student', !(await saved(home)).error);
  await layout(home, 'homeroom students');
  await pressRow(home, 'PGS-NEW', 'button.pick');
  await home.waitForFunction(() => document.querySelector('#panel h2')?.textContent === 'តេស្ត ថ្មី');
  await put('full_name_km', 'តេស្ត កែហើយ');
  check('homeroom: changes the name', !(await saved(home)).error && (await db.query(`select 1 from students where student_code = 'PGS-NEW' and full_name_km = 'តេស្ត កែហើយ'`)).rowCount === 1);
  await layout(home, 'homeroom student');
  await put('father_name', 'តេស្ត ឪពុក'); await put('birth_village', 'ភូមិតេស្ត'); await put('remarks', 'រួសរាយ');
  check('homeroom: saves family details', !(await saved(home)).error);
  // The list as the school prints it, with every column full
  await db.query(`insert into student_details (student_id, birth_village, birth_commune, birth_district, birth_province, father_name, father_job, mother_name, mother_job,
      home_village, home_commune, home_district, home_province, came_from, lep, joined_on, left_on, guardian_phone, remarks)
    select id, 'ភូមិតេស្ត', 'ឃុំតេស្ត', 'ស្រុកតេស្ត', 'ខេត្តតេស្ត', 'តេស្ត ឪពុក', 'មន្ត្រី', 'តេស្ត ម្ដាយ', 'លក់ដូរ', 'ភូមិតេស្ត', 'ឃុំតេស្ត', 'ស្រុកតេស្ត', 'ខេត្តតេស្ត', 'សាលាតេស្ត', 'KA1',
      '2022-10-17', '2026-10-17', '012000000', 'ពុំសូវមានភាពក្លាហាន' from students where student_code between 'PGS-01' and 'PGS-10' on conflict do nothing`);
  await go(home, 'students');
  await home.evaluate(() => [...document.querySelectorAll('#list button')].find((b) => b.textContent === 'បញ្ជីឈ្មោះសិស្ស').click());
  await home.waitForSelector('.roster');
  await layout(home, 'homeroom student list');
  await home.evaluate(() => { [...document.querySelectorAll('#list button')].find((b) => b.textContent === 'បញ្ជីឈ្មោះ PDF').id = 'print-students'; });
  const roster = await paper(home, '#print-students', 'student-list');
  check('print: the student list, landscape, one page', roster.wide && roster.pages === 1 && roster.gone && roster.tables.length === 1
    && ['PGS-10', '05-03-14', '17-10-22', 'ភូមិតេស្ត', 'KA1', '012000000', 'រួសរាយ', 'ទីលំនៅបច្ចុប្បន្ន'].every((w) => roster.text.includes(w)) && roster.cells.length === 1 && roster.cells[0] === 26 && !/object|false|null|undefined|NaN/.test(roster.text), roster);
  check('details: closed to a subject teacher', await math.evaluate(async () => {
    const { apiGet } = await import('/src/api.js');
    const all = await apiGet('/students');
    return all.length > 0 && all.every((s) => s.details === null);
  }) && !(await math.$eval('#list', (e) => e.innerText)).includes('បញ្ជីឈ្មោះសិស្ស'));
  await home.evaluate(() => { [...document.querySelectorAll('.roster button')].find((b) => b.closest('tr').textContent.includes('PGS-NEW')).click(); });
  await home.waitForSelector('#panel .danger');
  await home.click('#panel .danger');
  await home.waitForFunction(() => ![...document.querySelectorAll('#list li')].some((l) => l.textContent.includes('PGS-NEW')));
  check('homeroom: takes the student out; the student is kept', (await db.query(`select e.status from enrollments e join students s on s.id = e.student_id where s.student_code = 'PGS-NEW'`)).rows[0]?.status === 'left');

  // Attendance: the homeroom teacher, today and an earlier day
  await go(math, 'attendance');
  check('attendance: a subject teacher has no class to take', await math.$('#panel form') === null && (await math.$eval('#list', (e) => e.textContent)).includes('គ្រូបន្ទុកថ្នាក់'));
  await go(home, 'attendance');
  await title(home, 'PGS 7A');
  const marks = () => home.$$eval('.mark select', (l) => l.map((e) => e.value));
  const caption = () => home.$eval('.attendance caption', (e) => e.textContent);
  const setDay = (iso) => home.$eval('#att-date', (e, v) => { e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); }, iso);
  const openDay = async (iso) => {
    await setDay(iso);
    await title(home, iso.split('-').reverse().join('/').replace(/[0-9]/g, (d) => '០១២៣៤៥៦៧៨៩'[d]));
    await ready(home);
  };
  const setMark = async (i, status, note = '') => {
    await home.$$eval('.mark select', (l, n, v) => { l[n].value = v; l[n].dispatchEvent(new Event('change', { bubbles: true })); }, i, status);
    const box = (await home.$$('.mark input'))[i];
    await box.click({ count: 3 });
    await home.keyboard.press('Backspace');
    if (note) await box.type(note);
  };
  const today = await home.$eval('#att-date', (e) => e.value);
  check('attendance: opens on today in Cambodia', today === new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Phnom_Penh' }), today);
  check('attendance: a new day says it is not taken', (await marks()).length === 10 && (await marks()).every((v) => v === '') && (await caption()).includes('មិនទាន់កត់'), await caption());
  await layout(home, 'attendance new');
  await setMark(0, 'permission', 'ឈឺ'); await setMark(1, 'absent'); await setMark(2, 'late');
  home.agree = false;
  home.asked = [];
  await setDay('2026-12-01');
  await new Promise((r) => { setTimeout(r, 300); });
  check('attendance: changing the day with unsaved marks asks; "no" keeps them', home.asked.length === 1 && (await marks()).slice(0, 3).join() === 'permission,absent,late'
    && await home.$eval('#att-date', (e) => e.value) === today, home.asked);
  home.agree = true;
  await home.click('.mark-rest'); // the seven others
  check('attendance: saved', !(await saved(home)).error);
  await home.waitForFunction(() => document.querySelector('.attendance .month').textContent);
  const taken = (await db.query(`select a.status, count(*)::int n from attendance a join classes c on c.id = a.class_id
    where c.name = 'PGS 7A' group by 1 order by 1`)).rows.map((r) => r.status + r.n).join();
  check('attendance: every student is saved, also those present', taken === 'absent1,late1,permission1,present7', taken);
  check('attendance: totals of the day', await caption() === 'វត្តមាន ៧យឺត ១អវត្តមានមានច្បាប់ ១អវត្តមានឥតច្បាប់ ១', await caption());
  check('attendance: who and when', (await home.$eval('.attendance tbody tr td:last-child', (e) => e.textContent)).startsWith('PGS home, '));
  await layout(home, 'attendance');
  await openDay('2026-12-01');
  check('attendance: another day is new, the month counts stay', (await marks()).every((v) => v === '') && (await home.$eval('.attendance .month', (e) => e.textContent)) !== '');
  await setDay('2027-08-01');
  check('attendance: a day that has not come is refused', (await home.$eval('#att-date + .field-error', (e) => e.textContent)).includes('ថ្ងៃត្រូវនៅ'));
  await openDay(today);
  check('attendance: the same after opening again', (await marks()).slice(0, 4).join() === 'permission,absent,late,present' && await home.$eval('.mark input', (e) => e.value) === 'ឈឺ', await marks());

  // Someone else changes the same row
  await db.query(`update attendance set status = 'late' where student_id = (select id from students where student_code = 'PGS-02')`);
  await setMark(1, 'permission');
  const refusedMark = await saved(home);
  await home.waitForFunction(() => document.querySelectorAll('.attendance .month')[1]?.textContent.includes('យឺត'));
  check('attendance: a change by someone else is marked and the choice stays', refusedMark.error && (await marks())[1] === 'permission'
    && await home.$$eval('.attendance tbody tr', (l) => l[1].querySelector('.field-error') !== null), refusedMark);
  check('attendance: saving again works', !(await saved(home)).error
    && (await db.query(`select 1 from attendance a join students s on s.id = a.student_id where s.student_code = 'PGS-02' and a.status = 'permission'`)).rowCount === 1);
  await admin.reload();
  await ready(admin);
  await go(admin, 'attendance');
  check('attendance: the admin has every class', (await admin.$$eval('#att-class option', (l) => l.map((o) => o.textContent))).join() === 'PGS 7A,PGS 8A');

  // The student and the parent of PGS-01
  for (const [name, page] of [['student', kid], ['parent', parent]]) {
    await page.goto(`${BASE}/public/${name}/`);
    await page.waitForSelector('a[href="#attendance"]');
    await page.click('a[href="#attendance"]');
    await page.waitForFunction(() => document.querySelectorAll('.results li').length === 2);
    const text = await page.$eval('#content', (e) => e.textContent);
    check(`${name}: own attendance with the note`, text.includes('ឈឺ') && text.includes('មានច្បាប់១ ថ្ងៃ') && text.includes('ឥតច្បាប់០ ថ្ងៃ'), text);
    await layout(page, `${name} attendance`);
  }

  // Stages of a teacher
  await go(admin, 'accounts');
  await pressRow(admin, 'pgs-math', 'button.pick');
  await title(admin, 'PGS math');
  await admin.click('[name=stage_PRIMARY]');
  check('stages: a second stage is saved', !(await saved(admin)).error);
  await admin.click('[name=stage_LOWER_SEC]');
  check('stages: one with a class cannot be removed', (await saved(admin)).error);
  await layout(admin, 'teacher stages');
  await admin.click('[name=stage_LOWER_SEC]');

  // Password reset
  await go(admin, 'accounts');
  check('reset: a button for each account', await admin.$$eval('#list li', (l) => l.length > 2 && l.every((e) => [...e.querySelectorAll('button')].some((b) => b.textContent === 'ដាក់ password ថ្មី'))));
  await layout(admin, 'accounts');
  const passwordForm = async () => {
    await pressRow(admin, 'pgs-math', 'button.plain');
    await title(admin, 'PGS math');
  };
  await passwordForm();
  await admin.type('#panel [name=password]', 'short');
  await admin.click('#panel .main');
  check('reset: a short password is marked', await admin.waitForSelector('[data-field=password] .field-error').then(() => true, () => false));
  await admin.$eval('#panel [name=password]', (e) => { e.value = ''; });
  await admin.type('#panel [name=password]', NEW_PASSWORD);
  const done = await saved(admin);
  check('reset: saved', !done.error && done.text.includes('pgs-math'), done);
  const old = await login('pgs-math', PASSWORD);
  check('reset: the old password is refused', await old.waitForSelector('#message.is-error').then(() => true, () => false));
  check('reset: the new password works', await enter('pgs-math', NEW_PASSWORD, 'teacher').then(() => true, () => false));
  await math.reload();
  check('reset: the old sign-in is closed', await math.waitForSelector('#login-form').then(() => true, () => false));
  const teacherTry = await home.evaluate(async () => {
    const { resetPassword } = await import('/src/auth.js');
    return resetPassword('00000000-0000-0000-0000-000000000000', 'Made-up-pass-3').then(() => 'ALLOWED', (e) => e.code);
  });
  check('reset: a teacher cannot do it', teacherTry === 'refused', teacherTry);
} catch (err) {
  check('run', false, err.message);
} finally {
  await cleanUp();
  await db.end();
  await browser.close();
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exitCode = failed ? 1 : 0;
