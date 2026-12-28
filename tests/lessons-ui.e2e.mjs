// Browser test of lessons, on the local test site only (npm run dev).
// Needs a current school year and the sample lessons on the dev-data branch.
// Uses made-up data named PGL and deletes it at the end.
// Env: DEV_DATABASE_URL, TEST_ADMIN, TEST_ADMIN_PASSWORD, optional SHOTS and SHOW=1.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import puppeteer from 'puppeteer-core';

const BASE = 'http://localhost:8080';
const { DEV_DATABASE_URL, TEST_ADMIN, TEST_ADMIN_PASSWORD, SHOTS, SHOW } = process.env;
const PASSWORD = 'Made-up-pass-1';
let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed += 1;
  console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : JSON.stringify(detail));
};
if (!DEV_DATABASE_URL.includes('ep-bitter-truth-brldou41')) throw new Error('This is not the dev-data branch.');
// A pool opens a new connection when an idle one is dropped.
const db = new pg.Pool({ connectionString: DEV_DATABASE_URL, max: 1 });
db.on('error', (err) => console.log('note: database connection dropped,', err.code));
async function cleanUp() {
  await db.query(`delete from students where student_code like 'PGL-%'`);
  await db.query(`delete from classes where name like 'PGL %'`);
  await db.query(`delete from lessons where title_en like 'PGL %'`);
  await db.query(`delete from units where title_en like 'PGL %'`);
  await db.query(`delete from neon_auth."user" where email like 'pgl-%@school.invalid'`);
}
await cleanUp();

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: !SHOW, slowMo: SHOW ? 12 : 0,
  args: ['--no-sandbox', '--no-proxy-server', '--window-size=1400,900', '--mute-audio'],
});
async function open(name, password, area) {
  const page = await (await browser.createBrowserContext()).newPage();
  await page.setViewport({ width: 1366, height: 768 });
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => check('no script error', false, e.message));
  page.on('dialog', (d) => d.accept());
  await page.goto(`${BASE}/`);
  await page.waitForFunction(() => localStorage.lang);
  await page.type('#username', name);
  await page.type('#password', password);
  await page.click('#submit-btn');
  await page.waitForFunction((a) => location.pathname.includes(`/${a}/`) && document.querySelector('#user-name')?.textContent, {}, area);
  return page;
}
const text = (page, selector) => page.$eval(selector, (e) => e.textContent);
const calm = (page) => page.waitForFunction(() => document.querySelector('#list')?.getAttribute('aria-busy') === 'false');
const press = (page, words) => page.evaluate((w) => [...document.querySelectorAll('button')].find((b) => b.textContent === w).click(), words);
const set = (page, name, value) => page.$eval(`#panel [name="${name}"]`, (e, v) => { e.value = v; }, value);
const result = (page) => page.waitForFunction(() => {
  const r = document.querySelector('#panel .result');
  return r?.textContent && !r.textContent.includes('កំពុង') ? { text: r.textContent, error: r.classList.contains('error') } : null;
}).then((h) => h.jsonValue());
const submit = async (page) => { await page.click('#panel .main'); return result(page); };
const settled = (page) => page.waitForFunction(() => document.querySelector('#content').children.length && !document.querySelector('#content > [role=status]'));
const follow = async (page, selector) => { await page.waitForSelector(selector); await page.$eval(selector, (e) => e.click()); };
async function layout(page, name) {
  const bad = [];
  for (const [w, h] of [[320, 640], [360, 740], [768, 1024], [1366, 768], [1920, 1080]]) {
    await page.setViewport({ width: w, height: h });
    const found = await page.evaluate(() => {
      const width = document.documentElement.clientWidth;
      const seen = [...document.querySelectorAll('body *')].filter((e) => e.getClientRects().length && !e.closest('.tabs'));
      const out = seen.filter((e) => e.getBoundingClientRect().right > width + 1 || e.getBoundingClientRect().left < -1);
      const small = seen.filter((e) => e.matches('button, a, select, textarea') && e.getBoundingClientRect().height < 43.5);
      const cut = seen.filter((e) => e.matches('button, a, h2, h3, strong, .tag') && e.scrollWidth > e.clientWidth + 1 && e.clientWidth);
      const tell = (list) => list.slice(0, 3).map((e) => `${e.tagName}.${e.className} ${e.textContent.slice(0, 20)}`);
      return document.documentElement.scrollWidth > width || out.length || small.length || cut.length
        ? { out: tell(out), small: tell(small), cut: tell(cut) } : null;
    });
    if (found) bad.push({ w, ...found });
    if (SHOTS && (w === 360 || w === 1366)) await page.screenshot({ path: join(SHOTS, `p3-${name.replace(/ /g, '-')}-${w}.png`), fullPage: true });
  }
  await page.setViewport({ width: 1366, height: 768 });
  check(`layout: ${name}, 320 to 1920 px`, bad.length === 0, bad);
}

// One second of a quiet tone.
function tone() {
  const samples = 8000;
  const wav = Buffer.alloc(44 + samples, 128);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + samples, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(8000, 28);
  wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write('data', 36); wav.writeUInt32LE(samples, 40);
  for (let i = 0; i < samples; i += 1) wav[44 + i] = 128 + Math.round(20 * Math.sin(i / 3));
  return wav;
}
const folder = mkdtempSync(join(tmpdir(), 'pgl-'));
const soundFile = join(folder, 'tone.wav');
writeFileSync(soundFile, tone());
const svgFile = join(folder, 'bad.svg');
writeFileSync(svgFile, '<svg xmlns="http://www.w3.org/2000/svg"/>');
const pictureFile = fileURLToPath(new URL('../samples/lessons/add-2-1.png', import.meta.url));

try {
  // Accounts, classes and students
  const adminPage = await open(TEST_ADMIN, TEST_ADMIN_PASSWORD, 'admin');
  await adminPage.evaluate(async (password) => {
    const { createAccount } = await import('/src/auth.js');
    for (const role of ['teacher', 'parent', 'student']) await createAccount({ name: `PGL ${role}`, username: `pgl-${role}`, password, role });
  }, PASSWORD);
  const { rows: people } = await db.query(`select role, id from neon_auth."user" where email like 'pgl-%'`);
  const id = Object.fromEntries(people.map((p) => [p.role, p.id]));
  await db.query(`insert into classes (academic_year_id, level_id, track_id, name)
    select y.id, l.id, t.id, 'PGL ' || l.code from academic_years y, levels l, tracks t
    where y.is_current and l.code in ('K1', 'G1') and t.code = 'COMMON'`);
  await db.query(`insert into teacher_stages (teacher_id, stage_id) select $1, id from stages where code = 'PRIMARY'`, [id.teacher]);
  await db.query(`insert into class_teachers (class_id, subject_id, teacher_id)
    select c.id, s.id, $1 from classes c, subjects s where c.name = 'PGL G1' and s.code = 'MATH'`, [id.teacher]);
  await db.query(`insert into students (student_code, full_name_km, full_name_en, auth_user_id)
    values ('PGL-G1', 'តេស្ត បងស្រី', 'Test Elder', $1), ('PGL-K1', 'តេស្ត ប្អូន', 'Test Younger', null)`, [id.student]);
  await db.query(`insert into enrollments (student_id, class_id, academic_year_id)
    select s.id, c.id, c.academic_year_id from students s join classes c on c.name = 'PGL ' || right(s.student_code, 2)
    where s.student_code like 'PGL-%'`);
  await db.query(`insert into student_guardians (student_id, parent_user_id) select id, $1 from students where student_code like 'PGL-%'`, [id.parent]);

  const [teacher, student, parent] = await Promise.all(['teacher', 'student', 'parent'].map((r) => open(`pgl-${r}`, PASSWORD, r)));

  // Admin
  await adminPage.evaluate(() => { location.hash = 'lessons'; });
  await adminPage.waitForFunction(() => document.querySelector('#lesson-level')?.options.length > 15);
  check('admin: can choose every level', true);
  await adminPage.select('#lesson-level', await adminPage.$eval('#lesson-level', (e) => [...e.options].find((o) => o.textContent === 'មត្តេយ្យ ថ្នាក់ទី១').value));
  await calm(adminPage);

  // Teacher writes a draft
  await calm(teacher);
  await teacher.evaluate(() => { location.hash = 'lessons'; });
  await teacher.waitForSelector('#lesson-subject');
  const choices = await teacher.$$eval('#lesson-level option, #lesson-subject option', (l) => l.map((o) => o.textContent));
  check('teacher: only their own level and subject', choices.join() === 'ថ្នាក់ទី១,គណិតវិទ្យា', choices);
  await press(teacher, 'បន្ថែមជំពូក');
  await teacher.waitForSelector('#panel [name=number]');
  check('teacher: next unit number is offered', await teacher.$eval('#panel [name=number]', (e) => e.value) === '2');
  await set(teacher, 'title_km', 'តេស្ត ជំពូក'); await set(teacher, 'title_en', 'PGL unit');
  check('teacher: unit saved', !(await submit(teacher)).error);
  await teacher.waitForSelector('#panel [name=body_km]');
  await set(teacher, 'title_km', 'តេស្ត មេរៀន'); await set(teacher, 'title_en', 'PGL lesson');
  await set(teacher, 'body_km', 'កថាខណ្ឌ ១\n\n<b>កថាខណ្ឌ ២</b>');
  await set(teacher, 'video_url', 'https://example.com/video');
  check('teacher: a video that is not YouTube is refused', (await submit(teacher)).error);
  await set(teacher, 'video_url', '');
  check('teacher: draft saved', !(await submit(teacher)).error);
  await teacher.waitForSelector('#file-image');
  const lessonId = (await db.query(`select id from lessons where title_en = 'PGL lesson'`)).rows[0].id;
  const send = async (kind, path) => {
    await (await teacher.$(`#file-${kind}`)).uploadFile(path);
    await teacher.waitForFunction((k) => {
      const s = document.querySelector(`#file-${k}`)?.closest('.media').querySelector('[role=status]');
      return s?.textContent && !s.textContent.includes('កំពុង');
    }, {}, kind);
    return teacher.$eval(`#file-${kind}`, (e) => e.closest('.media').querySelector('[role=status]').className);
  };
  check('upload: SVG is refused', (await send('image', svgFile)).includes('error'));
  check('upload: picture', !(await send('image', pictureFile)).includes('error'));
  check('upload: audio', !(await send('audio', soundFile)).includes('error'));
  const big = await teacher.evaluate(async (lesson) => {
    const { api } = await import('/src/api.js');
    const { url, fields } = await api('POST', `/lessons/${lesson}/files`, { kind: 'image', content_type: 'image/png' });
    const data = new FormData();
    for (const [k, v] of Object.entries(fields)) data.append(k, v);
    data.append('file', new Blob([new Uint8Array(5 * 1024 * 1024 + 1)], { type: 'image/png' }));
    return (await fetch(url, { method: 'POST', body: data })).status;
  }, lessonId);
  check('upload: storage itself refuses a file over 5 MB', big >= 400, big);
  await layout(teacher, 'teacher editor');

  // The draft is hidden
  const lessonsOf = (page) => page.evaluate(async () => {
    const { api } = await import('/src/api.js');
    const learners = await api('GET', '/learners');
    return Promise.all(learners.map(async (l) => ({ id: l.id, code: l.level_code, lessons: await api('GET', `/learners/${l.id}/lessons`) })));
  });
  const before = await lessonsOf(student);
  const draftCode = await student.evaluate(async (s, l) => (await import('/src/api.js')).api('GET', `/learners/${s}/lessons/${l}`).then(() => 'OPEN', (e) => e.code), before[0].id, lessonId);
  check('student: the draft is hidden, in the list and by its address',
    before[0].lessons.length >= 3 && !before[0].lessons.some((l) => l.id === lessonId) && draftCode === 'not_found', draftCode);

  // Publish
  await teacher.$eval('#panel [name=published]', (e) => { e.checked = true; });
  check('teacher: published', !(await submit(teacher)).error);

  // Student reads and finishes
  await student.reload();
  await settled(student);
  await layout(student, 'student home');
  await student.evaluate((l) => { location.hash = `lesson/${l}`; }, lessonId);
  await student.waitForSelector('article');
  check('student: text is shown as text', (await student.$$eval('.text p', (l) => l.map((p) => p.textContent))).join('|') === 'កថាខណ្ឌ ១|<b>កថាខណ្ឌ ២</b>');
  await student.waitForFunction(() => document.querySelector('article img')?.naturalWidth === 1200);
  check('student: picture loads', true);
  await student.click('.listen');
  await student.waitForFunction(() => document.querySelector('article audio').currentTime > 0);
  check('student: audio plays', true);
  const picture = await student.$eval('article img', (e) => e.src);
  const bare = await fetch(picture.split('?')[0]);
  check('storage: closed without a signed link', bare.status === 403 || bare.status === 401, bare.status);
  await layout(student, 'student lesson');
  await student.click('#done-btn');
  await student.waitForSelector('.well-done');
  check('student: finished', (await db.query(`select status from lesson_progress where lesson_id = $1`, [lessonId])).rows[0].status === 'completed');
  await follow(student, '.back');
  await student.waitForSelector('.lessons');
  check('student: the list shows it as finished', (await text(student, `.lessons a[href="#lesson/${lessonId}"] .tag`)) === 'ចប់ហើយ');
  await layout(student, 'student subject');
  await student.click('#lang-en');
  await student.waitForFunction(() => document.querySelector('.back').textContent === 'Home');
  check('student: English', (await text(student, `.lessons a[href="#lesson/${lessonId}"] strong`)) === 'PGL lesson');

  // Parent: two children at two levels
  await settled(parent);
  const kids = await lessonsOf(parent);
  const k1 = kids.find((k) => k.code === 'K1');
  check('parent: each child gets the lessons of its own level', kids.length === 2 && k1.lessons.length >= 3
    && !k1.lessons.some((l) => l.id === lessonId) && kids.find((k) => k.code === 'G1').lessons.some((l) => l.id === lessonId));
  check('parent: K1 draft sample is hidden', !k1.lessons.some((l) => l.title_en.includes('draft')));
  await parent.evaluate(() => [...document.querySelectorAll('.children button')].find((b) => b.textContent.includes('ប្អូន')).click());
  await parent.waitForFunction(() => document.querySelector('.children [aria-pressed=true]')?.textContent.includes('ប្អូន') && document.querySelector('.subjects a'));
  await layout(parent, 'parent home');
  await follow(parent, '.subjects a');
  await follow(parent, '.lessons a');
  await parent.waitForFunction(() => document.querySelector('article img')?.complete && document.querySelector('article img').naturalWidth === 1200);
  await layout(parent, 'parent lesson');
  await parent.click('#done-btn');
  await parent.waitForSelector('.well-done');
  check('parent: records progress for the child', (await db.query(`select 1 from lesson_progress p join students s on s.id = p.student_id
    where s.student_code = 'PGL-K1' and p.status = 'completed'`)).rowCount === 1);

  // Teacher sees progress, then deletes
  await teacher.reload();
  await calm(teacher);
  await teacher.waitForFunction(() => [...document.querySelectorAll('#list li')].some((l) => l.textContent.includes('តេស្ត មេរៀន') && l.textContent.includes('១ នាក់')));
  check('teacher: sees who finished', true);
  await teacher.evaluate(() => [...document.querySelectorAll('#list li')].find((l) => l.textContent.includes('តេស្ត មេរៀន')).querySelector('button').click());
  await teacher.waitForSelector('#file-image');
  await press(teacher, 'លុបមេរៀន');
  await teacher.waitForFunction(() => ![...document.querySelectorAll('#list li')].some((l) => l.textContent.includes('តេស្ត មេរៀន')));
  const gone = await fetch(picture);
  check('teacher: deleting a lesson deletes its files', gone.status === 404, gone.status);
  await teacher.evaluate(() => { location.hash = 'students'; });
  await teacher.waitForFunction(() => document.querySelector('.tabs [aria-current]').hash === '#students' && document.querySelectorAll('#list li').length === 1);
  check('teacher: sees only their class', true);
} catch (err) {
  check('run', false, err.message);
} finally {
  await cleanUp();
  await db.end();
  await browser.close();
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exitCode = failed ? 1 : 0;
