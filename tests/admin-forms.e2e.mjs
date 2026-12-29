// Browser test of the admin forms: unsaved changes, field messages, save bar,
// lesson order and small list details. Local test site only (npm run dev).
// Uses made-up data named PGF / PGFORM and deletes it at the end.
// Env: DEV_DATABASE_URL, TEST_ADMIN, TEST_ADMIN_PASSWORD, optional SHOTS and SHOW=1.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import puppeteer from 'puppeteer-core';

const { DEV_DATABASE_URL, TEST_ADMIN, TEST_ADMIN_PASSWORD, SHOTS, SHOW } = process.env;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed += 1;
  console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : JSON.stringify(detail));
};
if (!DEV_DATABASE_URL.includes('ep-bitter-truth-brldou41')) throw new Error('This is not the dev-data branch.');
const db = new pg.Pool({ connectionString: DEV_DATABASE_URL, max: 1 });
db.on('error', (err) => console.log('note: database connection dropped,', err.code));
async function cleanUp() {
  await db.query(`delete from students where student_code like 'PGF-%'`);
  await db.query(`delete from classes where name like 'PGF %'`);
  await db.query(`delete from lessons where title_en like 'PGF %'`);
  await db.query(`delete from units where title_en like 'PGF %'`);
  await db.query(`delete from subjects where code = 'PGFORM'`);
}
await cleanUp();
await db.query(`insert into classes (academic_year_id, level_id, track_id, name) select y.id, l.id, t.id, v.name
  from academic_years y, levels l, tracks t, (values ('PGF One'), ('PGF Two')) v(name)
  where y.is_current and l.code = 'G8' and t.code = 'COMMON'`);
await db.query(`insert into students (student_code, full_name_km) values ('PGF-1', 'តេស្ត ក'), ('PGF-2', 'តេស្ត ខ'), ('PGF-3', 'តេស្ត គ')`);
await db.query(`insert into enrollments (student_id, class_id, academic_year_id) select s.id, c.id, c.academic_year_id
  from students s join classes c on c.name = case when s.student_code = 'PGF-1' then 'PGF One' else 'PGF Two' end where s.student_code like 'PGF-%'`);

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: !SHOW, slowMo: SHOW ? 12 : 0,
  args: ['--no-sandbox', '--no-proxy-server', '--window-size=1400,900'],
});
const page = await browser.newPage();
page.setDefaultTimeout(12000);
await page.setViewport({ width: 1366, height: 768 });
page.on('pageerror', (e) => check('no script error', false, e.message));
let agree = true;
let asked = [];
page.on('dialog', async (d) => { asked.push({ type: d.type(), text: d.message() }); await (agree ? d.accept() : d.dismiss()); });

const ready = () => page.waitForFunction(() => document.querySelector('#user-name')?.textContent && document.querySelector('#list').getAttribute('aria-busy') === 'false');
const tab = (name) => page.$eval(`.tabs a[href="#${name}"]`, (a) => a.click());
const go = async (name) => {
  await tab(name);
  await page.waitForFunction((n) => document.querySelector('.tabs [aria-current]')?.hash === `#${n}`, {}, name);
  await ready();
};
const press = (words, inside = '#list') => page.evaluate((w, i) => {
  const b = [...document.querySelectorAll(`${i} button`)].find((x) => x.textContent === w);
  if (!b) throw new Error(`no button ${w}`);
  b.click();
}, words, inside);
const type = async (name, text) => { await page.click(`#panel [name="${name}"]`, { count: 3 }); await page.type(`#panel [name="${name}"]`, text); };
const value = (name) => page.$eval(`#panel [name="${name}"]`, (e) => e.value);
const choose = (selector, words) => page.$eval(selector, (e, w) => {
  e.value = [...e.options].find((o) => o.textContent.includes(w)).value;
  e.dispatchEvent(new Event('change', { bubbles: true }));
}, words);
const errors = () => page.$$eval('#panel .field-error', (l) => Object.fromEntries(l.map((e) => [e.closest('[data-field]').dataset.field, e.textContent])));
const focused = () => page.evaluate(() => document.activeElement.name);
const saveForm = async (wantError = false) => {
  await page.click('#panel .main');
  return page.waitForFunction((bad) => {
    const r = document.querySelector('#panel .result');
    return r?.textContent && !/កំពុង|Saving/.test(r.textContent) && (!bad || r.classList.contains('error')) ? r.textContent : null;
  }, {}, wantError).then((h) => h.jsonValue());
};
const heading = () => page.$eval('#panel h2', (e) => e.textContent);
const rowTexts = () => page.$$eval('#list li', (l) => l.map((x) => x.innerText.replace(/\s+/g, ' ')));
// Is Save inside the window while the panel is at the top of its scroll?
const saveSeen = () => page.evaluate(() => {
  const r = document.querySelector('#panel .main').getBoundingClientRect();
  return r.height > 40 && r.top >= 0 && r.bottom <= window.innerHeight
    && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.matches('.main');
});
const shot = async (name) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `form-${name}.png`) }); };

try {
  await page.goto('http://localhost:8080/');
  await page.waitForFunction(() => localStorage.lang);
  await page.type('#username', TEST_ADMIN);
  await page.type('#password', TEST_ADMIN_PASSWORD);
  await page.click('#submit-btn');
  await page.waitForFunction(() => location.pathname.includes('/admin/'));
  await ready();

  // 1. Unsaved changes
  await go('classes');
  check('1: a clean form does not ask', asked.length === 0);
  await go('students');
  await press('បន្ថែមសិស្ស');
  await type('full_name_km', 'តេស្ត');
  agree = false;
  await tab('classes');
  await new Promise((r) => { setTimeout(r, 300); });
  check('1: tab switch asks, in Khmer; "no" keeps the page and the text', asked.length === 1 && asked[0].text.includes('មិនទាន់រក្សាទុក')
    && await page.evaluate(() => location.hash) === '#students' && await value('full_name_km') === 'តេស្ត', asked);
  asked = [];
  await press('ត្រឡប់ទៅបញ្ជីសិស្ស');
  await new Promise((r) => { setTimeout(r, 300); });
  check('1: going back to the list asks', asked.length === 1 && await value('full_name_km') === 'តេស្ត');
  asked = [];
  await page.click('#logout-btn');
  check('1: sign-out asks', asked.length === 1 && page.url().includes('/admin/'));
  asked = [];
  await page.click('#lang-en');
  await page.waitForFunction(() => document.querySelector('#panel h2').textContent === 'Add student');
  check('1: changing the language keeps the text', asked.length === 0 && await value('full_name_km') === 'តេស្ត');
  await tab('classes');
  await new Promise((r) => { setTimeout(r, 300); }); // the page hears of the new address a moment later
  check('1: asks in English', asked[0]?.text.startsWith('There are changes'), asked);
  await page.click('#lang-km');
  asked = [];
  agree = true;
  await page.reload();
  check('1: reload asks', asked.length === 1 && asked[0].type === 'beforeunload', asked);
  await ready();
  await press('បន្ថែមសិស្ស');
  await type('full_name_km', 'តេស្ត');
  asked = [];
  await go('classes');
  check('1: "yes" leaves, asked once', asked.length === 1, asked);

  // 9. One student, two students
  const klass = async () => (await rowTexts()).filter((r) => r.includes('PGF'));
  check('9: Khmer counts', (await klass()).join().includes('១ នាក់'), await klass());
  await page.click('#lang-en');
  await page.waitForFunction(() => document.querySelector('#list h2').textContent === 'Classes');
  const counts = await klass();
  check('9: "1 student" and "2 students"', /1 student$/.test(counts[0]) && /2 students$/.test(counts[1]), counts);
  await page.click('#lang-km');

  // 8. Students tab opens the list
  const toImport = async () => {
    await go('classes');
    await page.evaluate(() => [...document.querySelectorAll('#list li')].find((l) => l.textContent.includes('PGF One')).querySelector('button').click());
    await page.waitForSelector('#panel .links');
    await press('នាំចូលពី CSV', '#panel');
    await page.waitForFunction(() => location.hash === '#students' && document.querySelector('.steps'));
    await ready();
  };
  const list = () => page.waitForSelector('#list input[type=search]').then(() => true, () => false);
  await toImport();
  check('8: the class button still opens the import, with its class', await page.$eval('#panel [name=class_id]', (e) => e.selectedOptions[0].textContent) === 'PGF One');
  await tab('students');
  check('8: pressing the open Students tab shows the list', await list());
  await toImport();
  await go('years');
  await go('students');
  check('8: coming back to Students shows the list', await list());
  await press('នាំចូលពី CSV');
  const csv = join(mkdtempSync(join(tmpdir(), 'pgf-')), 'a.csv');
  writeFileSync(csv, '\uFEFFអត្តលេខ,ឈ្មោះខ្មែរ\r\nPGF-9,តេស្ត');
  await page.$eval('#panel [name=class_id]', (e) => { e.value = ''; });
  await (await page.$('#panel input[type=file]')).uploadFile(csv);
  await page.waitForSelector('[data-field=class_id] .field-error');
  check('4: import without a class marks the class', true);
  asked = [];
  await tab('students');
  check('1: a chosen file that is not imported asks', asked.length === 1 && await list(), asked);

  // 4. Messages beside the fields
  await press('បន្ថែមសិស្ស');
  await saveForm(true);
  let seen = await errors();
  check('4: empty student: code and Khmer name marked, first focused', Object.keys(seen).join() === 'student_code,full_name_km' && await focused() === 'student_code', seen);
  await shot('errors');
  await type('student_code', 'PGF-1');
  check('4: a message goes when the field is changed', Object.keys(await errors()).join() === 'full_name_km');
  await type('full_name_km', 'ក');
  await saveForm(true);
  await page.waitForSelector('[data-field=student_code] .field-error');
  check('4: a code that is taken is marked too', await focused() === 'student_code');
  await type('student_code', '!!');
  await saveForm(true);
  check('4: bad code', Object.keys(await errors()).join() === 'student_code');
  asked = [];
  await go('years');
  await press('បន្ថែមឆ្នាំសិក្សា');
  const set = (name, v) => page.$eval(`#panel [name="${name}"]`, (e, x) => { e.value = x; }, v);
  for (const [k, v] of Object.entries({ start_date: '2030-05-01', end_date: '2030-01-01', s1_start: '2030-02-01' })) await set(k, v);
  await saveForm(true);
  seen = await errors();
  check('4: year: every wrong field is marked', ['name', 'end_date', 's1_start', 's1_end'].every((k) => seen[k]) && Object.keys(seen).length === 4 && await focused() === 'name', seen);
  await page.click('#lang-en');
  await page.waitForFunction(() => document.querySelector('#panel h2').textContent === 'Add academic year');
  check('4: messages follow the language', (await errors()).name === 'Fill in this box.', await errors());
  await page.click('#lang-km');
  await go('accounts');
  await saveForm(true);
  seen = await errors();
  check('4: account: four fields, role included', Object.keys(seen).join() === 'name,username,role,password', seen);
  await go('classes');
  await press('បន្ថែមថ្នាក់');
  await saveForm(true);
  check('4: class: level and name', Object.keys(await errors()).join() === 'place,name');

  // 5, 10. Subjects
  await go('subjects');
  const levelWidth = (id) => page.$eval(id, (e) => {
    const probe = document.createElement('span');
    probe.style.cssText = 'position:absolute;white-space:nowrap;visibility:hidden';
    probe.style.font = getComputedStyle(e).font;
    document.body.append(probe);
    const longest = Math.max(...[...e.options].map((o) => { probe.textContent = o.textContent; return probe.offsetWidth; }));
    probe.remove();
    return { room: e.clientWidth - 30, longest, overflow: document.documentElement.scrollWidth > window.innerWidth };
  });
  const widths = [];
  const measure = async (id) => {
    for (const lang of ['en', 'km']) {
      await page.click(`#lang-${lang}`);
      await page.waitForFunction((l) => document.documentElement.lang === l, {}, lang);
      for (const w of [360, 768, 1024, 1366]) {
        await page.setViewport({ width: w, height: 768 });
        widths.push({ id, lang, w, ...await levelWidth(id) });
      }
    }
    await page.setViewport({ width: 1366, height: 768 });
  };
  await press('វិទ្យាល័យ');
  await measure('#place');
  await press('បង្កើតមុខវិជ្ជាថ្មី');
  await type('code', 'PGFORM'); await type('name_km', 'តេស្ត ទម្រង់'); await type('name_en', 'PGF subject');
  await saveForm();
  await page.waitForSelector('#panel [name=subject_id]');
  check('5: the new subject is chosen', await page.$eval('#panel [name=subject_id]', (e) => e.selectedOptions[0].textContent.includes('PGFORM')));
  await saveForm(true);
  check('4: hours are asked for beside the box', Object.keys(await errors()).join() === 'hours');

  // 7, 2, 3. Lessons
  await go('lessons');
  await page.waitForSelector('#lesson-level');
  await measure('#lesson-level');
  check('10: every level name fits, 360 to 1366 px', widths.every((x) => x.room >= x.longest && !x.overflow), widths.filter((x) => x.room < x.longest || x.overflow));
  await choose('#lesson-level', 'មត្តេយ្យ ថ្នាក់ទី២');
  await page.waitForFunction(() => document.querySelector('#lesson-level').selectedOptions[0].textContent.includes('ទី២') && document.querySelectorAll('#list li').length === 0);
  await ready();
  const { rows: [spot] } = await db.query(`select l.id as level, t.id as track from levels l, tracks t where l.code = 'K2' and t.code = 'COMMON'`);
  const subject = await page.$eval('#lesson-subject', (e) => e.value);
  await db.query(`insert into units (level_id, track_id, subject_id, number, title_km, title_en)
    select $1, $2, $3, n, 'តេស្ត ' || n, 'PGF ' || n from generate_series(1, 3) n`, [spot.level, spot.track, subject]);
  await db.query(`insert into lessons (unit_id, sort_order, title_km, title_en)
    select u.id, v.o, 'តេស្ត', 'PGF lesson ' || v.o from units u join (values (1, 2), (1, 7), (3, 4)) v(n, o) on v.n = u.number where u.title_en like 'PGF %'`);
  await go('years');
  await go('lessons');
  await page.waitForFunction(() => document.querySelectorAll('#list li').length === 6);
  const orders = await page.$$eval('#list li:not(.head)', (l) => l.map((e) => [e.style.getPropertyValue('--line'), getComputedStyle(e, '::before').content]));
  check('3: rows show the saved order', orders.map((o) => o[0]).join() === '2,7,4' && orders.every((o) => o[1].includes('line')), orders);
  await shot('lessons');
  const order = async (words) => { await choose('#panel [name=unit_id]', words); return value('sort_order'); };
  await press('បន្ថែមមេរៀន');
  const got = [await value('sort_order'), await order('តេស្ត 1'), await order('តេស្ត 2'), await order('តេស្ត 3')];
  check('2: order follows the unit', got.join() === '5,8,1,5', got);
  const instant = await page.evaluate(() => {
    window.confirm = () => true;
    [...document.querySelectorAll('#list button')].find((b) => b.textContent === 'បន្ថែមជំពូក').click();
    return `${document.querySelector('#panel h2').textContent}|${document.activeElement.name}`;
  });
  check('7: "Add unit" shows its form and focuses the first field in the same moment', instant === 'បន្ថែមជំពូក|number', instant);
  await type('number', '1'); await type('title_km', 'ក'); await type('title_en', 'PGF x');
  await saveForm(true);
  await page.waitForSelector('[data-field=number] .field-error');
  check('4: a unit number that is used is marked', (await errors()).number.includes('លេខជំពូក'));
  await press('បន្ថែមមេរៀន');
  await type('sort_order', '0'); await type('video_url', 'https://example.com/x');
  await saveForm(true);
  seen = await errors();
  check('4: lesson: order, titles and video marked together', Object.keys(seen).join() === 'sort_order,title_km,title_en,video_url' && await focused() === 'sort_order', seen);
  await page.evaluate(() => [...document.querySelectorAll('#list li:not(.head) button')][0].click());
  await page.waitForSelector('#file-image');
  check('2: an existing lesson keeps its order when the unit changes', await order('តេស្ត 3') === '2');

  // 6. Save is always in view
  const bars = [];
  for (const [w, h] of [[1366, 768], [1024, 600], [360, 740]]) {
    await page.setViewport({ width: w, height: h });
    await page.evaluate(() => { const p = document.querySelector('#panel'); if (window.innerWidth < 960) p.scrollIntoView(); else window.scrollTo(0, 0); p.scrollTop = 0; });
    const top = await saveSeen();
    await shot(`save-${w}`);
    await page.evaluate(() => { const p = document.querySelector('#panel'); p.scrollTop = 9999; if (p.scrollTop === 0) window.scrollTo(0, 99999); });
    bars.push({ w, top, end: await saveSeen(), sideways: await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth || document.querySelector('#panel').scrollWidth > document.querySelector('#panel').clientWidth) });
  }
  check('6: Save is in view at the top and the end of the lesson form', bars.every((b) => b.top && b.end && !b.sideways), bars);
  await page.setViewport({ width: 1366, height: 768 });
  await saveForm();
  asked = [];
  await go('students');
  check('1: a saved form does not ask', asked.length === 0, asked);
  check('language is still Khmer', await page.$eval('#list h2', (e) => e.textContent) === 'សិស្ស');
} catch (err) {
  check('run', false, err.message);
  await shot('fail');
} finally {
  await cleanUp();
  await db.end();
  await browser.close();
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exitCode = failed ? 1 : 0;
