// Attendance once a day: who takes it, which days, and who may read it.
// The real API handlers on PGlite, as role app_api with RLS on.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { findRoute } from '../functions/routes.js';
import { toApiError } from '../functions/errors.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const user = (n) => `00000000-0000-0000-0000-00000000000${n}`;
const row = (n) => `10000000-0000-0000-0000-0000000000${String(n).padStart(2, '0')}`;
const [ADMIN, HOME_T, SUBJECT_T, OTHER_T, PARENT, KID, NOBODY] = [1, 2, 3, 4, 5, 6, 7].map(user);
const [YEAR, OLD, CK, C1, C_OLD] = [1, 2, 3, 4, 5].map(row);
const [S1, S2, S3, S_K] = [21, 22, 23, 24].map(row);
let db;
let day; // day(0) is today in Cambodia, day(-1) yesterday

before(async () => {
  db = await PGlite.create();
  await db.exec(`create schema neon_auth;
    create table neon_auth."user" (id uuid primary key, email text unique, name text,
      role text not null default 'user', banned boolean not null default false);`);
  const folder = join(root, 'supabase/migrations');
  for (const file of readdirSync(folder).sort()) await db.exec(readFileSync(join(folder, file), 'utf8'));
  await db.exec(readFileSync(join(root, 'supabase/seed.sql'), 'utf8'));
  const today = new Date(`${new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Phnom_Penh' })}T00:00:00Z`);
  day = (n) => new Date(today.getTime() + n * 864e5).toISOString().slice(0, 10);
  const level = Object.fromEntries((await db.query('select code, id from levels')).rows.map((r) => [r.code, r.id]));
  const common = (await db.query(`select id from tracks where code = 'COMMON'`)).rows[0].id;
  await db.exec(`
    insert into neon_auth."user" (id, email, name, role) values
      ('${ADMIN}', '1', 'Admin', 'admin'), ('${HOME_T}', '2', 'Home', 'teacher'), ('${SUBJECT_T}', '3', 'Subject', 'teacher'),
      ('${OTHER_T}', '4', 'Other', 'teacher'), ('${PARENT}', '5', 'Parent', 'parent'), ('${KID}', '6', 'Kid', 'student'), ('${NOBODY}', '7', 'No role', 'user');
    insert into teacher_stages (teacher_id, stage_id) select u.id, s.id from neon_auth."user" u, stages s
      where u.role = 'teacher' and s.code in ('KINDERGARTEN', 'PRIMARY');
    insert into academic_years (id, name, start_date, end_date, is_current) values
      ('${YEAR}', 'now', '${day(-100)}', '${day(100)}', true), ('${OLD}', 'before', '${day(-500)}', '${day(-200)}', false);
    insert into classes (id, academic_year_id, level_id, track_id, name, homeroom_teacher_id) values
      ('${CK}', '${YEAR}', '${level.K1}', '${common}', 'K1A', '${OTHER_T}'), ('${C1}', '${YEAR}', '${level.G1}', '${common}', '1A', '${HOME_T}'),
      ('${C_OLD}', '${OLD}', '${level.G1}', '${common}', 'old', '${HOME_T}');
    insert into class_teachers (class_id, subject_id, teacher_id) select '${C1}', id, '${SUBJECT_T}' from subjects where code = 'MATH';
    insert into students (id, student_code, full_name_km, auth_user_id) values
      ('${S1}', 'A', 'ក', '${KID}'), ('${S2}', 'B', 'ខ', null), ('${S3}', 'C', 'គ', null), ('${S_K}', 'K', 'ឃ', null);
    insert into enrollments (student_id, class_id, academic_year_id, status) values
      ('${S1}', '${C1}', '${YEAR}', 'active'), ('${S2}', '${C1}', '${YEAR}', 'active'), ('${S3}', '${C1}', '${YEAR}', 'left'),
      ('${S_K}', '${CK}', '${YEAR}', 'active'), ('${S1}', '${C_OLD}', '${OLD}', 'active');
    insert into student_guardians (student_id, parent_user_id) values ('${S2}', '${PARENT}');`);
});
after(() => db?.close());

async function as(userId, work) {
  await db.exec('begin; set local role app_api;');
  try {
    await db.query(`select set_config('app.user_id', $1, true)`, [userId]);
    const result = await work();
    await db.exec('commit');
    return result;
  } catch (err) {
    await db.exec('rollback');
    throw toApiError(err) ?? err;
  }
}
function call(userId, method, path, body = {}) {
  const route = findRoute(method, path);
  assert.ok(route, `${method} ${path} exists`);
  return as(userId, () => route.handler(db, { params: route.params, body }));
}
const sql = (who, text, params) => as(who, async () => (await db.query(text, params)).rows);
const refuses = (promise, code) => assert.rejects(promise, (err) => {
  assert.equal(err.code, code, err.message);
  return true;
});
const read = (who, date, klass = C1) => call(who, 'GET', `/classes/${klass}/attendance/${date}`);
const write = (who, date, rows, klass = C1) => call(who, 'PUT', `/classes/${klass}/attendance/${date}`, { rows });
const mark = (student_id, status, extra) => ({ student_id, status, note: null, seen: null, ...extra });

test('attendance: the homeroom teacher takes a day; not taken is not the same as present', async () => {
  assert.deepEqual((await read(HOME_T, day(-1))).map((r) => [r.student_code, r.status]), [['A', null], ['B', null]], 'active students only');
  await write(HOME_T, day(-1), [mark(S1, 'present'), mark(S2, 'permission', { note: ' ឈឺ ' })]);
  const rows = await read(HOME_T, day(-1));
  assert.deepEqual(rows.map((r) => [r.status, r.note, r.changed_by]), [['present', null, 'Home'], ['permission', 'ឈឺ', 'Home']]);
  assert.equal(rows[1].permission, 1, 'counts of the month');
  assert.deepEqual((await read(HOME_T, day(0))).map((r) => r.status), [null, null], 'another day is separate');
  await write(ADMIN, day(0), [mark(S1, 'late'), mark(S2, 'absent')]);
  assert.equal((await read(ADMIN, day(0)))[0].changed_by, 'Admin');
});

test('attendance: kindergarten too', async () => {
  await write(OTHER_T, day(0), [mark(S_K, 'present')], CK);
  assert.equal((await read(OTHER_T, day(0), CK))[0].status, 'present');
});

test('attendance: the counts stop at the edges of the month', async () => {
  const first = `${day(-40).slice(0, 7)}-15`;
  await write(HOME_T, first, [mark(S1, 'absent')]);
  assert.equal((await read(HOME_T, first))[0].absent, 1);
  assert.equal((await read(HOME_T, day(0)))[0].absent, 0);
});

test('attendance: wrong days and rows are refused, and nothing is saved', async () => {
  await refuses(write(HOME_T, day(1), [mark(S1, 'present')]), 'day_closed');
  await refuses(write(HOME_T, day(-101), [mark(S1, 'present')]), 'day_closed');
  assert.equal(findRoute('GET', `/classes/${C1}/attendance/2026-02-30`), null);
  await refuses(write(HOME_T, day(-2), [mark(S1, 'present'), mark(S3, 'present')]), 'not_in_class');
  await refuses(write(HOME_T, day(-2), [mark(S1, 'present'), mark(S_K, 'present')]), 'not_in_class');
  await refuses(write(HOME_T, day(-2), [mark(S1, 'sleeping')]), 'invalid');
  await refuses(write(HOME_T, day(-2), [mark(S1, 'present'), mark(S1, 'late')]), 'invalid');
  await refuses(write(HOME_T, day(-2), []), 'invalid');
  await refuses(write(HOME_T, day(-2), [null]), 'invalid');
  await refuses(write(HOME_T, day(-2), [mark(S1, 'late', { note: 'x'.repeat(201) })]), 'too_long');
  assert.deepEqual((await read(HOME_T, day(-2))).map((r) => r.status), [null, null]);
});

test('attendance: a change by someone else is not overwritten', async () => {
  const [before1] = await read(HOME_T, day(-1));
  await write(ADMIN, day(-1), [mark(S1, 'late', { seen: before1.changed_at })]);
  await assert.rejects(write(HOME_T, day(-1), [mark(S1, 'absent', { seen: before1.changed_at })]),
    (err) => err.code === 'attendance_conflict' && err.rows.join() === S1);
  await refuses(write(HOME_T, day(-1), [mark(S1, 'absent')]), 'attendance_conflict');
  const [now] = await read(HOME_T, day(-1));
  assert.equal(now.status, 'late');
  await write(HOME_T, day(-1), [mark(S1, 'present', { seen: now.changed_at })]);
});

test('attendance: subject teachers, other teachers, families and past years cannot take it', async () => {
  for (const who of [SUBJECT_T, OTHER_T, NOBODY]) {
    await assert.rejects(read(who, day(0)), (err) => ['forbidden', 'not_found'].includes(err.code));
    assert.deepEqual(await sql(who, 'select 1 from attendance where class_id = $1', [C1]), []);
  }
  for (const who of [SUBJECT_T, OTHER_T, PARENT, KID, NOBODY]) {
    await assert.rejects(write(who, day(-3), [mark(S1, 'present')]), (err) => ['forbidden', 'not_found'].includes(err.code));
    await refuses(sql(who, `insert into attendance (class_id, student_id, date, status) values ($1, $2, $3, 'present')`, [C1, S1, day(-3)]), 'forbidden');
    assert.deepEqual(await sql(who, `update attendance set status = 'present' where class_id = $1 returning id`, [C1]), []);
  }
  await refuses(write(HOME_T, day(-300), [mark(S1, 'present')], C_OLD), 'forbidden');
  const names = async (who) => (await call(who, 'GET', '/attendance/classes')).map((c) => c.name);
  assert.deepEqual([await names(ADMIN), await names(HOME_T), await names(SUBJECT_T), await names(PARENT)], [['K1A', '1A'], ['1A'], [], []]);
  const [open] = await call(HOME_T, 'GET', '/attendance/classes');
  assert.deepEqual([open.first_day, open.last_day], [day(-100), day(0)]);
});

test('attendance: nobody deletes it or writes who and when', async () => {
  for (const who of [ADMIN, HOME_T]) {
    await refuses(sql(who, 'delete from attendance'), 'forbidden');
    await refuses(sql(who, 'update attendance set updated_by = null'), 'forbidden');
    await refuses(sql(who, `update attendance set date = date - 1`), 'forbidden');
  }
  await refuses(call(ADMIN, 'DELETE', `/students/${S2}`), 'in_use');
});

test('attendance: a student and a parent read only their own', async () => {
  const kid = await call(KID, 'GET', `/learners/${S1}/attendance`);
  assert.deepEqual(kid.counts, { present: 1, late: 1, permission: 0, absent: 1 });
  assert.deepEqual(kid.days.map((d) => d.status), ['late', 'absent'], 'newest first, without the present days');
  const parent = await call(PARENT, 'GET', `/learners/${S2}/attendance`);
  assert.deepEqual(parent.days.map((d) => [d.status, d.note]), [['absent', null], ['permission', 'ឈឺ']]);
  for (const [who, other] of [[KID, S2], [PARENT, S1]]) {
    const { counts, days } = await call(who, 'GET', `/learners/${other}/attendance`);
    assert.deepEqual([Object.values(counts), days], [[0, 0, 0, 0], []]);
    assert.deepEqual(await sql(who, 'select 1 from attendance where student_id = $1', [other]), []);
  }
});
