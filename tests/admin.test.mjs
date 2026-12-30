// Phase 2 checks: the real API handlers on PGlite, as role app_api with RLS on.
// Run with: npm test

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { findRoute } from '../functions/routes.js';
import { toApiError } from '../functions/errors.js';
import { decodeFile, parseCsv, readStudents, TEMPLATE } from '../src/csv.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const user = (n) => `00000000-0000-0000-0000-00000000000${n}`;
const [ADMIN, TEACHER, OTHER_TEACHER, PARENT, STUDENT, HOMEROOM] = [1, 2, 3, 4, 5, 6].map(user);
let db;
let year;
let setup;
let classA;
let classB;

before(async () => {
  db = await PGlite.create();
  await db.exec(`create schema neon_auth;
    create table neon_auth."user" (id uuid primary key, email text unique, name text,
      role text not null default 'user', banned boolean not null default false);`);
  const folder = join(root, 'supabase/migrations');
  for (const file of readdirSync(folder).sort()) await db.exec(readFileSync(join(folder, file), 'utf8'));
  await db.exec(readFileSync(join(root, 'supabase/seed.sql'), 'utf8'));
  await db.exec(`insert into neon_auth."user" (id, email, name, role) values
    ('${ADMIN}', 'a@test.invalid', 'Admin', 'admin'), ('${TEACHER}', 't@test.invalid', 'Teacher', 'teacher'),
    ('${OTHER_TEACHER}', 'o@test.invalid', 'Other', 'teacher'), ('${PARENT}', 'p@test.invalid', 'Parent', 'parent'),
    ('${STUDENT}', 's@test.invalid', 'Student', 'student'), ('${HOMEROOM}', 'h@test.invalid', 'Homeroom', 'teacher');
    insert into teacher_stages (teacher_id, stage_id) select u.id, s.id from neon_auth."user" u, stages s where u.role = 'teacher' and s.code = 'LOWER_SEC';`);
});
after(() => db?.close());

// One API call: a transaction as app_api for this user, rolled back on error.
async function call(userId, method, path, body = {}) {
  const route = findRoute(method, path);
  assert.ok(route, `${method} ${path} exists`);
  await db.exec('begin; set local role app_api;');
  try {
    await db.query(`select set_config('app.user_id', $1, true)`, [userId]);
    const result = await route.handler(db, { params: route.params, body });
    await db.exec('commit');
    return result;
  } catch (err) {
    await db.exec('rollback');
    throw toApiError(err) ?? err;
  }
}
const refuses = (promise, code) => assert.rejects(promise, (err) => {
  assert.equal(err.code, code);
  return true;
});
const id = (list, code) => setup[list].find((x) => x.code === code).id;
const YEAR = { name: 'Test year', start_date: '2030-01-01', end_date: '2030-12-31', is_current: true };
// Made-up students with Khmer names, including stacked consonants and vowels.
const NAMES = ['សុខ ដារ៉ា', 'ញ៉ែម រតនា', 'ហេង វិចិត្រ', 'ឧត្តម ស្រីពៅ', 'ព្រហ្ម បញ្ញា'];
const thirty = () => Array.from({ length: 30 }, (_, i) => ({
  student_code: `T-${String(i + 1).padStart(3, '0')}`,
  full_name_km: `${NAMES[i % 5]} ${i + 1}`, full_name_en: '', sex: i % 2 ? 'ស្រី' : 'M', birth_date: '9/3/2015',
}));

test('year: created with semesters and a copy of the study hours', async () => {
  const terms = [{ semester: 1, start_date: '2030-01-01', end_date: '2030-06-30' },
    { semester: 2, start_date: '2030-07-01', end_date: '2030-12-31' }];
  year = (await call(ADMIN, 'POST', '/years', { ...YEAR, terms })).id;
  setup = await call(ADMIN, 'GET', '/setup');
  assert.equal(setup.years[0].terms.length, 2);
  assert.equal(setup.years[0].start_date, '2030-01-01');
  const hours = await call(ADMIN, 'GET', `/years/${year}/hours`);
  const total = (level, track) => hours
    .filter((h) => h.level_id === id('levels', level) && h.track_id === id('tracks', track))
    .reduce((sum, h) => sum + h.hours_per_week, 0);
  assert.equal(total('G1', 'COMMON'), 30);
  assert.equal(total('G12', 'SCIENCE'), 40);
});

test('year: wrong dates and overlapping semesters are refused', async () => {
  const make = (extra) => call(ADMIN, 'POST', '/years', { ...YEAR, name: 'Bad', ...extra });
  await refuses(make({ end_date: '2029-01-01' }), 'date_order');
  await refuses(make({ start_date: '2030-02-31' }), 'bad_date');
  await refuses(make({ terms: [{ semester: 1, start_date: '2029-01-01', end_date: '2030-02-01' }] }), 'term_outside_year');
  await refuses(make({ terms: [{ semester: 1, start_date: '2030-01-01', end_date: '2030-07-01' },
    { semester: 2, start_date: '2030-07-01', end_date: '2030-12-01' }] }), 'terms_overlap');
  await refuses(make({ name: YEAR.name }), 'duplicate');
});

test('year: only one is current', async () => {
  const second = await call(ADMIN, 'POST', '/years', { ...YEAR, name: 'Next year' });
  assert.deepEqual((await call(ADMIN, 'GET', '/setup')).years.filter((y) => y.is_current).map((y) => y.id), [second.id]);
  await call(ADMIN, 'PUT', `/years/${year}`, YEAR);
  assert.deepEqual((await call(ADMIN, 'GET', '/setup')).years.filter((y) => y.is_current).map((y) => y.id), [year]);
  await call(ADMIN, 'DELETE', `/years/${second.id}`);
});

test('hours: a year can change without touching the curriculum defaults', async () => {
  const key = { level_id: id('levels', 'G1'), track_id: id('tracks', 'COMMON'), subject_id: id('subjects', 'KHM') };
  await call(ADMIN, 'PUT', `/years/${year}/hours`, { ...key, hours_per_week: 13 });
  const { rows } = await db.query(`select academic_year_id is null as is_default, hours_per_week from level_subjects
    where level_id = $1 and track_id = $2 and subject_id = $3 order by 1`, Object.values(key));
  assert.deepEqual(rows, [{ is_default: false, hours_per_week: 13 }, { is_default: true, hours_per_week: 11 }]);
  await refuses(call(ADMIN, 'PUT', `/years/${year}/hours`, { ...key, hours_per_week: -1 }), 'bad_hours');
  const extra = await call(ADMIN, 'POST', '/subjects', { code: 'test_x', name_km: 'សាកល្បង', name_en: 'Test' });
  await call(ADMIN, 'PUT', `/years/${year}/hours`, { ...key, subject_id: extra.id, hours_per_week: 2 });
  const added = (await call(ADMIN, 'GET', `/years/${year}/hours`)).find((h) => h.subject_id === extra.id);
  assert.equal(added.is_school_extra, true);
  await refuses(call(ADMIN, 'DELETE', `/subjects/${extra.id}`), 'in_use');
  await call(ADMIN, 'PUT', `/years/${year}/hours`, { ...key, subject_id: extra.id, hours_per_week: null });
  await call(ADMIN, 'DELETE', `/subjects/${extra.id}`);
});

test('class: created with a homeroom teacher; wrong track, role and name are refused', async () => {
  const make = (extra) => call(ADMIN, 'POST', '/classes', { academic_year_id: year,
    level_id: id('levels', 'G7'), track_id: id('tracks', 'COMMON'), name: '7A', ...extra });
  classA = (await make({ homeroom_teacher_id: HOMEROOM })).id;
  classB = (await make({ name: '7B' })).id;
  await refuses(make({}), 'duplicate');
  await refuses(make({ name: '7C', track_id: id('tracks', 'SCIENCE') }), 'bad_track');
  await refuses(make({ name: '7C', homeroom_teacher_id: PARENT }), 'wrong_role');
  await refuses(make({ name: ' ' }), 'missing');
});

test('class teachers: lower secondary lists child subjects; one teacher per subject', async () => {
  const subjects = await call(ADMIN, 'GET', `/classes/${classA}/subjects`);
  assert.ok(subjects.some((s) => s.code === 'PHY' && s.hours_per_week === null));
  assert.equal(subjects.reduce((sum, s) => sum + (s.hours_per_week ?? 0), 0), 40);
  const put = (code, teacher_id) => call(ADMIN, 'PUT', `/classes/${classA}/teachers`,
    { subject_id: id('subjects', code), teacher_id });
  await put('MATH', OTHER_TEACHER);
  await put('MATH', TEACHER);
  const math = (await call(ADMIN, 'GET', `/classes/${classA}/subjects`)).find((s) => s.code === 'MATH');
  assert.equal(math.teacher_id, TEACHER);
  await refuses(put('PSY', TEACHER), 'invalid');
  await refuses(put('MATH', STUDENT), 'wrong_role');
});

test('import: preview writes nothing, 30 students keep their Khmer names, twice makes no duplicates', async () => {
  const send = (dry_run) => call(ADMIN, 'POST', '/students/import', { class_id: classA, rows: thirty(), dry_run });
  const count = async () => (await db.query('select count(*)::int as n from students')).rows[0].n;
  assert.equal((await send(true)).counts.new, 30);
  assert.equal(await count(), 0);
  assert.equal((await send(false)).saved, true);
  assert.equal(await count(), 30);
  const again = await send(false);
  assert.equal(again.counts.same, 30);
  assert.equal(await count(), 30);
  const saved = await call(ADMIN, 'GET', `/years/${year}/students`);
  assert.deepEqual(saved.map((s) => s.full_name_km), thirty().map((s) => s.full_name_km));
  assert.ok(saved.every((s) => s.class_id === classA && s.birth_date === '2015-03-09'));
  assert.equal(saved[1].sex, 'F');
});

test('import: every problem is listed and nothing is saved', async () => {
  const good = { student_code: 'NEW-1', full_name_km: 'សុខ ថ្មី' };
  const rows = [good, { ...good }, { ...good, student_code: '' }, { student_code: 'N2', full_name_km: '???? ??' },
    { student_code: 'N3', full_name_km: '' }, { ...good, student_code: 'N4', sex: 'x' },
    { ...good, student_code: 'N5', birth_date: '31/2/2015' }, { ...good, student_code: 'ក១' }];
  const result = await call(ADMIN, 'POST', '/students/import', { class_id: classA, rows, dry_run: false });
  assert.equal(result.saved, false);
  assert.deepEqual(result.rows.map((r) => r.errors[0]), [undefined, 'repeated_code', 'no_code', 'broken_name',
    'no_name', 'bad_sex', 'bad_birth_date', 'bad_code']);
  const { rows: found } = await db.query(`select 1 from students where student_code = 'NEW-1'`);
  assert.equal(found.length, 0);
});

test('import: an empty cell keeps the saved value; another class is an error', async () => {
  const row = { student_code: 'T-001', full_name_km: 'សុខ ដារ៉ា ថ្មី' };
  const preview = await call(ADMIN, 'POST', '/students/import', { class_id: classA, rows: [row], dry_run: true });
  assert.equal(preview.rows[0].status, 'update');
  assert.equal(preview.rows[0].old_name, 'សុខ ដារ៉ា 1');
  assert.equal(preview.rows[0].birth_date, '2015-03-09');
  const moved = await call(ADMIN, 'POST', '/students/import', { class_id: classB, rows: [row], dry_run: false });
  assert.deepEqual([moved.saved, moved.rows[0].errors, moved.rows[0].other_class], [false, ['other_class'], '7A']);
});

test('student: edit, move to another class and back, link an account', async () => {
  const find = async () => (await call(ADMIN, 'GET', `/years/${year}/students`)).find((s) => s.student_code === 'T-002');
  const s = await find();
  const save = (extra) => call(ADMIN, 'PUT', `/students/${s.id}`, { ...s, academic_year_id: year, ...extra });
  await save({ class_id: classB, auth_user_id: STUDENT });
  assert.equal((await find()).class_id, classB);
  await save({ class_id: classA, auth_user_id: STUDENT });
  assert.equal((await find()).class_id, classA);
  await refuses(save({ auth_user_id: PARENT }), 'wrong_role');
  await refuses(save({ student_code: 'T-003' }), 'duplicate');
  await refuses(save({ full_name_km: '' }), 'missing');
});

test('parent: linked once, must have the parent role, can be unlinked', async () => {
  const s = (await call(ADMIN, 'GET', `/years/${year}/students`)).find((x) => x.student_code === 'T-003');
  const link = (parent_user_id) => call(ADMIN, 'POST', `/students/${s.id}/guardians`, { parent_user_id });
  await refuses(link(TEACHER), 'wrong_role');
  const extra = await link(PARENT);
  await refuses(link(PARENT), 'duplicate');
  assert.equal((await call(PARENT, 'GET', '/students')).length, 1);
  await call(ADMIN, 'DELETE', `/guardians/${extra.id}`);
  assert.equal((await call(PARENT, 'GET', '/students')).length, 0);
  await link(PARENT);
});

test('RLS: each role sees only its own students and classes', async () => {
  const sees = async (who) => (await call(who, 'GET', '/students')).length;
  assert.deepEqual([await sees(ADMIN), await sees(TEACHER), await sees(HOMEROOM), await sees(OTHER_TEACHER),
    await sees(PARENT), await sees(STUDENT)], [30, 30, 30, 0, 1, 1]);
  const visible = async (who, table) => {
    await db.exec('begin; set local role app_api;');
    await db.query(`select set_config('app.user_id', $1, true)`, [who]);
    const { rows } = await db.query(`select count(*)::int as n from ${table}`);
    await db.exec('rollback');
    return rows[0].n;
  };
  assert.deepEqual([await visible(ADMIN, 'classes'), await visible(TEACHER, 'classes'),
    await visible(OTHER_TEACHER, 'classes'), await visible(PARENT, 'classes')], [2, 1, 0, 1]);
  assert.deepEqual([await visible(TEACHER, 'enrollments'), await visible(PARENT, 'enrollments'),
    await visible(OTHER_TEACHER, 'enrollments')], [30, 1, 0]);
  assert.deepEqual([await visible(TEACHER, 'class_teachers'), await visible(PARENT, 'class_teachers')], [1, 0]);
  for (const who of [TEACHER, PARENT, STUDENT]) assert.equal(await visible(who, 'app_users()'), 0);
});

test('RLS: a student who left the class is hidden from its teacher', async () => {
  const s = (await call(ADMIN, 'GET', `/years/${year}/students`)).find((x) => x.student_code === 'T-030');
  await call(ADMIN, 'PUT', `/students/${s.id}`, { ...s, academic_year_id: year, class_id: null });
  assert.equal((await call(TEACHER, 'GET', '/students')).length, 29);
});

test('only an admin may use the admin API, and RLS blocks direct writes too', async () => {
  for (const who of [TEACHER, PARENT, STUDENT]) {
    await refuses(call(who, 'GET', '/setup'), 'forbidden');
    await refuses(call(who, 'POST', '/students', { student_code: 'X', full_name_km: 'ក' }), 'forbidden');
    for (const sql of [
      `insert into classes (academic_year_id, level_id, track_id, name) select academic_year_id, level_id, track_id, 'X' from classes limit 1`,
      `insert into classes (academic_year_id, level_id, track_id, name) values ('${year}', '${id('levels', 'G7')}', '${id('tracks', 'COMMON')}', 'X')`,
      `insert into enrollments (student_id, class_id, academic_year_id) values ('${user(9)}', '${classB}', '${year}')`,
      `insert into class_teachers (class_id, subject_id, teacher_id) values ('${classB}', '${id('subjects', 'MATH')}', '${TEACHER}')`,
      `update classes set name = 'hacked'`, `delete from enrollments`, `delete from class_teachers`,
    ]) {
      await db.exec('begin; set local role app_api;');
      await db.query(`select set_config('app.user_id', $1, true)`, [who]);
      const changed = await db.query(sql).then((r) => r.affectedRows, () => 0);
      await db.exec('rollback');
      assert.equal(changed, 0, sql);
    }
  }
});

test('things in use cannot be deleted', async () => {
  await refuses(call(ADMIN, 'DELETE', `/years/${year}`), 'in_use');
  await refuses(call(ADMIN, 'DELETE', `/classes/${classA}`), 'in_use');
  assert.equal(findRoute('GET', '/classes/not-a-uuid/subjects'), null);
});

test('CSV: quotes, Khmer titles, semicolons, encodings', () => {
  assert.deepEqual(parseCsv('a,b\r\n"x, ""y""","1\n2"\r\n\r\n'), [['a', 'b'], ['x, "y"', '1\n2']]);
  const [{ details, ...row }] = readStudents(`${TEMPLATE}A-1,"សុខ ដារ៉ា",Sok Dara,ប្រុស,9/3/2015`);
  assert.deepEqual(row, { student_code: 'A-1', full_name_km: 'សុខ ដារ៉ា', full_name_en: 'Sok Dara',
    sex: 'ប្រុស', birth_date: '9/3/2015' });
  assert.ok(Object.values(details).every((v) => v === ''));
  assert.equal(readStudents('code;name_km\nA;ក')[0].full_name_km, 'ក');
  assert.throws(() => readStudents('foo,bar\n1,2'), /columns/);
  const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('ក\tខ', 'utf16le')]);
  assert.equal(decodeFile(utf16), 'ក\tខ');
  assert.throws(() => decodeFile(new Uint8Array([0x61, 0xe1, 0x2c])), /encoding/);
});

test('accounts: the linked student and class, and the children of a parent', async () => {
  const list = await call(ADMIN, 'GET', '/setup');
  const of = (who) => list.users.find((u) => u.id === who).students;
  const linked = (await db.query(`select s.student_code, s.auth_user_id from students s where s.auth_user_id is not null`)).rows;
  for (const s of linked) assert.deepEqual(of(s.auth_user_id).map((x) => x.student_code), [s.student_code]);
  const children = (await db.query(`select s.student_code from student_guardians g join students s on s.id = g.student_id where g.parent_user_id = '${PARENT}' order by 1`)).rows;
  assert.deepEqual(of(PARENT).map((x) => x.student_code), children.map((x) => x.student_code));
  assert.ok(linked.length + children.length > 0);
  assert.deepEqual(of(TEACHER), []);
});

test('dashboard: counts of the current year, for the admin only', async () => {
  for (const who of [TEACHER, PARENT, STUDENT]) await refuses(call(who, 'GET', '/dashboard'), 'forbidden');
  const d = await call(ADMIN, 'GET', '/dashboard');
  const n = async (sql) => (await db.query(`select (${sql})::int as n`)).rows[0].n;
  assert.equal(d.classes.length, await n(`select count(*) from classes c join academic_years y on y.id = c.academic_year_id and y.is_current`));
  const inClass = await n(`select count(*) from enrollments e join academic_years y on y.id = e.academic_year_id and y.is_current where e.status = 'active'`);
  assert.equal(d.classes.reduce((sum, c) => sum + c.students, 0), inClass);
  assert.equal(d.no_class, await n('select count(*) from students') - inClass);
  assert.equal(d.teachers, 3);
  assert.deepEqual(d.days, []);
});

test('data that makes no sense is refused with a clear code, not a server error', async () => {
  const add = (more) => call(ADMIN, 'POST', '/students', { student_code: 'BAD-1', full_name_km: 'សិស្ស', ...more });
  for (const birth_date of ['0024-01-01', '1899-12-31', '2101-01-01', '2099-01-01', '2020-02-30']) await refuses(add({ birth_date }), 'bad_date');
  await refuses(add({ full_name_en: 'a\u0000b' }), 'invalid');
  await refuses(add({ details: { came_from: 'a\u0000b' } }), 'invalid');
  await refuses(add({ class_id: classA }), 'missing'); // a class without its year
  await refuses(call(ADMIN, 'POST', '/years', { ...YEAR, name: 'Bad', is_current: false, terms: 'x' }), 'invalid');
  await refuses(call(ADMIN, 'PUT', `/teachers/${TEACHER}`, { birth_date: '2099-01-01' }), 'bad_date');
});

test('account links: counted for the admin only, so a linked account is not deleted', async () => {
  const links = (who, account) => call(who, 'GET', `/accounts/${account}/links`);
  for (const who of [TEACHER, PARENT, STUDENT]) await refuses(links(who, TEACHER), 'forbidden');
  const count = async (sql, account) => (await db.query(`select count(*)::int as n from ${sql}`, [account])).rows[0].n;
  for (const account of [ADMIN, TEACHER, OTHER_TEACHER, PARENT, STUDENT, HOMEROOM]) {
    assert.deepEqual({ ...await links(ADMIN, account) }, {
      students: await count('students where auth_user_id = $1', account),
      children: await count('student_guardians where parent_user_id = $1', account),
      classes: await count('classes c where homeroom_teacher_id = $1 or exists (select 1 from class_teachers ct where ct.class_id = c.id and ct.teacher_id = $1)', account),
    });
  }
  await refuses(links(ADMIN, '00000000-0000-0000-0000-0000000000ff'), 'not_found');
});
