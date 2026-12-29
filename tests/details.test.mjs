// The school's student list: birth place, parents, address, phone and remarks.
// Who may read and write them, and the import. Real API handlers on PGlite, RLS on.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { findRoute } from '../functions/routes.js';
import { toApiError } from '../functions/errors.js';
import { readStudents, TEMPLATE } from '../src/csv.js';
import { DETAILS } from '../src/student-fields.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const user = (n) => `00000000-0000-0000-0000-00000000000${n}`;
const row = (n) => `10000000-0000-0000-0000-0000000000${String(n).padStart(2, '0')}`;
const [ADMIN, HOME_T, MATH_T, PARENT, KID] = [1, 2, 3, 4, 5].map(user);
const [YEAR, T1, T2, C1, C2] = [1, 2, 3, 4, 5].map(row);
const [S1, S2, S_OTHER] = [21, 22, 23].map(row);
let db;
let subject;

before(async () => {
  db = await PGlite.create();
  await db.exec(`create schema neon_auth;
    create table neon_auth."user" (id uuid primary key, email text unique, name text,
      role text not null default 'user', banned boolean not null default false);`);
  const folder = join(root, 'supabase/migrations');
  for (const file of readdirSync(folder).sort()) await db.exec(readFileSync(join(folder, file), 'utf8'));
  await db.exec(readFileSync(join(root, 'supabase/seed.sql'), 'utf8'));
  subject = Object.fromEntries((await db.query('select code, id from subjects')).rows.map((r) => [r.code, r.id]));
  const g1 = (await db.query(`select id from levels where code = 'G1'`)).rows[0].id;
  const common = (await db.query(`select id from tracks where code = 'COMMON'`)).rows[0].id;
  await db.exec(`
    insert into neon_auth."user" (id, email, name, role) values ('${ADMIN}', '1', 'Admin', 'admin'), ('${HOME_T}', '2', 'Home', 'teacher'),
      ('${MATH_T}', '3', 'Math', 'teacher'), ('${PARENT}', '4', 'Parent', 'parent'), ('${KID}', '5', 'Kid', 'student');
    insert into teacher_stages (teacher_id, stage_id) select u.id, s.id from neon_auth."user" u, stages s where u.role = 'teacher';
    insert into academic_years (id, name, start_date, end_date, is_current) values ('${YEAR}', 'past days', '2025-10-01', '2026-08-31', true);
    insert into terms (id, academic_year_id, semester, start_date, end_date, test_months) values
      ('${T1}', '${YEAR}', 1, '2025-10-01', '2026-02-28', '{10}'), ('${T2}', '${YEAR}', 2, '2026-03-01', '2026-08-31', '{4}');
    insert into level_subjects (academic_year_id, level_id, track_id, subject_id, hours_per_week, max_score) values
      ('${YEAR}', '${g1}', '${common}', '${subject.MATH}', 5, 20), ('${YEAR}', '${g1}', '${common}', '${subject.KHM}', 9, 10),
      ('${YEAR}', '${g1}', '${common}', '${subject.SCI}', 0, 10);
    insert into classes (id, academic_year_id, level_id, track_id, name, homeroom_teacher_id) values
      ('${C1}', '${YEAR}', '${g1}', '${common}', '1A', '${HOME_T}'), ('${C2}', '${YEAR}', '${g1}', '${common}', '1B', null);
    insert into class_teachers (class_id, subject_id, teacher_id) values ('${C1}', '${subject.MATH}', '${MATH_T}');
    insert into students (id, student_code, full_name_km, sex, auth_user_id) values ('${S1}', 'A', 'ក', 'F', '${KID}'), ('${S2}', 'B', 'ខ', null, null), ('${S_OTHER}', 'C', 'គ', null, null);
    insert into student_guardians (student_id, parent_user_id) values ('${S1}', '${PARENT}');
    insert into enrollments (student_id, class_id, academic_year_id) values ('${S1}', '${C1}', '${YEAR}'), ('${S2}', '${C1}', '${YEAR}'), ('${S_OTHER}', '${C2}', '${YEAR}');`);
});
after(() => db?.close());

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
const refuses = (promise, code) => assert.rejects(promise, (err) => { assert.equal(err.code, code); return true; });
const base = { full_name_km: 'តេស្ត មួយ', full_name_en: null, sex: 'F', birth_date: '2019-11-05' };
const details = { birth_village: 'ភូមិតេស្ត', father_name: 'តេស្ត ឪពុក', mother_job: 'គ្រូ', came_from: 'K1', joined_on: '2025-10-01', guardian_phone: '012 000 000', remarks: 'រួសរាយ' };
const homeList = async (who) => (await call(who, 'GET', '/students')).find((s) => s.id === S1);

test('admin and homeroom teacher write and read the details', async () => {
  await call(ADMIN, 'PUT', `/students/${S1}`, { ...base, student_code: 'A', auth_user_id: KID, academic_year_id: YEAR, class_id: C1, details });
  const seen = (await call(ADMIN, 'GET', `/years/${YEAR}/students`)).find((s) => s.id === S1);
  assert.equal(seen.details.birth_village, 'ភូមិតេស្ត');
  assert.equal(seen.details.joined_on, '2025-10-01');
  assert.equal(seen.details.home_village, null);
  assert.equal((await homeList(HOME_T)).details.father_name, 'តេស្ត ឪពុក');
  await call(HOME_T, 'PUT', `/classes/${C1}/students/${S1}`, { ...base, details: { ...details, home_village: 'ថ្មី' } });
  assert.equal((await homeList(HOME_T)).details.home_village, 'ថ្មី');
  await call(HOME_T, 'PUT', `/classes/${C1}/students/${S1}`, base); // without details nothing is lost
  assert.equal((await homeList(HOME_T)).details.home_village, 'ថ្មី');
  const added = await call(HOME_T, 'POST', `/classes/${C1}/students`, { ...base, student_code: 'NEW', details });
  assert.equal((await call(HOME_T, 'GET', '/students')).find((s) => s.id === added.id).details.came_from, 'K1');
});

test('a box that is no longer on the form keeps its saved text', async () => {
  await db.query(`update student_details set lep = 'KA1' where student_id = $1`, [S1]);
  await call(HOME_T, 'PUT', `/classes/${C1}/students/${S1}`, { ...base, details });
  assert.equal((await db.query('select lep from student_details where student_id = $1', [S1])).rows[0].lep, 'KA1');
});

test('subject teacher, student, parent and other classes get no details', async () => {
  assert.equal((await homeList(MATH_T)).full_name_km, 'តេស្ត មួយ');
  assert.equal((await homeList(MATH_T)).details, null);
  for (const who of [MATH_T, KID, PARENT, null]) {
    await db.exec('begin; set local role app_api;');
    await db.query(`select set_config('app.user_id', $1, true)`, [who ?? '']);
    assert.equal((await db.query('select 1 from student_details')).rows.length, 0);
    assert.equal((await db.query(`update student_details set remarks = 'x' returning 1`)).rows.length, 0);
    await assert.rejects(db.query(`insert into student_details (student_id, remarks) values ('${S2}', 'x')`));
    await db.exec('rollback');
  }
  await call(ADMIN, 'PUT', `/students/${S_OTHER}`, { ...base, student_code: 'C', academic_year_id: YEAR, class_id: C2, details });
  await db.exec('begin; set local role app_api;');
  await db.query(`select set_config('app.user_id', $1, true)`, [HOME_T]);
  assert.equal((await db.query(`select 1 from student_details where student_id = '${S_OTHER}'`)).rows.length, 0);
  await db.exec('rollback');
  await refuses(call(HOME_T, 'PUT', `/classes/${C2}/students/${S_OTHER}`, { ...base, details }), 'forbidden');
});

test('wrong details are refused and nothing is saved', async () => {
  const send = (extra) => call(HOME_T, 'PUT', `/classes/${C1}/students/${S1}`, { ...base, full_name_km: 'មិនរក្សាទុក', details: { ...details, ...extra } });
  await refuses(send({ guardian_phone: 'abc' }), 'bad_phone');
  await refuses(send({ joined_on: '2025-13-01' }), 'bad_date');
  await refuses(send({ left_on: '2025-01-01' }), 'date_order');
  await refuses(send({ remarks: 'x'.repeat(501) }), 'too_long');
  assert.equal((await homeList(HOME_T)).full_name_km, 'តេស្ត មួយ');
});

// The two title rows of the school's Excel list, with made-up students.
const SCHOOL = [
  'បញ្ជីឈ្មោះសិស្ស,,,,,,,,,,,,,,,,,,,,,,,,,',
  'ល.រ,អត្តលេខ,គោត្តនាម និងនាម,,ភេទ,ថ្ងៃខែឆ្នាំកំណើត,ទីកន្លែងកំណើត,,,,ឪពុក,,,ម្តាយ,,,ទីលំនៅបច្ចុប្បន្ន,,,,"សិស្ស\nមកពី","រៀន\nLEP","កាលបរិច្ឆេទ\nចូលរៀន","កាលបរិច្ឆេទ\nផ្អាក/ឈប់","លេខទូរស័ព្ទ\nអាណាព្យាបាល","លក្ខណៈពិសេសឬ\nអាកប្បកិរិយាសិស្ស"',
  ',,,,,,ភូមិ,ឃុំ,ស្រុក,ខេត្ត,គោត្តនាម និងនាម,,មុខរបរ,គោត្តនាម និងនាម,,មុខរបរ,ភូមិ,ឃុំ,ស្រុក,ខេត្ត,,,,,,',
  ',,,,,,,,,,,,,,,,,,,,,,,,,',
  '០១,IMP-1,តេស្ត,នាំចូល,ស,05-11-19,ក,ខ,គ,ឃ,តេស្ត,ឪពុក,គ្រូ,តេស្ត,ម្តាយ,លក់ដូរ,ង,ច,ឆ,ជ,,KA1,17/10/22,,12000000,រួសរាយ',
  '០២,,,,,,,,,,,,,,,,,,,,,,,,,'].join('\r\n');

test('import: the list of the school, with its two rows of titles', async () => {
  const rows = readStudents(SCHOOL);
  assert.equal(rows.length, 1);
  const send = (list, dry_run) => call(ADMIN, 'POST', '/students/import', { class_id: C2, rows: list, dry_run });
  assert.deepEqual((await send(rows, true)).counts, { new: 1, update: 0, enroll: 0, same: 0, error: 0 });
  assert.equal((await send(rows, false)).saved, true);
  const s = (await call(ADMIN, 'GET', `/years/${YEAR}/students`)).find((x) => x.student_code === 'IMP-1');
  assert.deepEqual([s.full_name_km, s.sex, s.birth_date, s.class_id], ['តេស្ត នាំចូល', 'F', '2019-11-05', C2]);
  assert.deepEqual(s.details, { birth_village: 'ក', birth_commune: 'ខ', birth_district: 'គ', birth_province: 'ឃ', father_name: 'តេស្ត ឪពុក', father_job: 'គ្រូ',
    mother_name: 'តេស្ត ម្តាយ', mother_job: 'លក់ដូរ', home_village: 'ង', home_commune: 'ច', home_district: 'ឆ', home_province: 'ជ', came_from: null, lep: null,
    joined_on: '2022-10-17', left_on: null, guardian_phone: '012000000', remarks: 'រួសរាយ' });
  assert.equal((await send(rows, false)).counts.same, 1);
  // An empty cell, or a file without the columns, keeps what is saved.
  assert.equal((await send([{ student_code: 'IMP-1', full_name_km: 'តេស្ត នាំចូល', details: { came_from: '' } }], false)).counts.same, 1);
  const wrong = await send([{ ...rows[0], details: { ...rows[0].details, left_on: '1/1/2020', guardian_phone: 'abc' } }], false);
  assert.deepEqual([wrong.saved, wrong.rows[0].errors], [false, ['bad_phone', 'date_order']]);
});

test('template has every column, and every column is read', () => {
  const titles = TEMPLATE.trim().split(',');
  assert.equal(titles.length, 5 + DETAILS.length);
  const [row] = readStudents(`${TEMPLATE}${titles.map((_, i) => `v${i}`).join(',')}`);
  assert.deepEqual(DETAILS.map((f) => row.details[f.name]), DETAILS.map((_, i) => `v${i + 5}`));
});

test('details go when the student is deleted', async () => {
  const s = (await call(ADMIN, 'GET', `/years/${YEAR}/students`)).find((x) => x.student_code === 'IMP-1');
  await call(ADMIN, 'DELETE', `/students/${s.id}`);
  assert.equal((await db.query('select 1 from student_details where student_id = $1', [s.id])).rows.length, 0);
});
