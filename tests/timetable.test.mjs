// Timetable checks on PGlite, as role app_api with RLS on.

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
const row = (n) => `10000000-0000-0000-0000-00000000000${n}`;
const [ADMIN, MATH_T, OTHER_T, PARENT, KID, OTHER_KID, HOMEROOM] = [1, 2, 3, 4, 5, 6, 7].map(user);
const [S_G1, S_K1, S_OLD] = [1, 2, 3].map(row); // G1 child, K1 sibling, and last year's G1 student
let db;
let ids;
let primary; // the stage of grade 1
let hours; // its periods

before(async () => {
  db = await PGlite.create();
  await db.exec(`create schema neon_auth;
    create table neon_auth."user" (id uuid primary key, email text unique, name text,
      role text not null default 'user', banned boolean not null default false);`);
  const folder = join(root, 'supabase/migrations');
  for (const file of readdirSync(folder).sort()) await db.exec(readFileSync(join(folder, file), 'utf8'));
  await db.exec(readFileSync(join(root, 'supabase/seed.sql'), 'utf8'));
  const find = async (table, code) => (await db.query(`select id from ${table} where code = $1`, [code])).rows[0].id;
  ids = { g1: await find('levels', 'G1'), k1: await find('levels', 'K1'), g7: await find('levels', 'G7'),
    common: await find('tracks', 'COMMON'), math: await find('subjects', 'MATH'), khm: await find('subjects', 'KHM'),
    sci: await find('subjects', 'SCI'), phy: await find('subjects', 'PHY') };
  await db.exec(`
    insert into neon_auth."user" (id, email, name, role) values
      ('${ADMIN}', '1', 'Admin', 'admin'), ('${MATH_T}', '2', 'Math', 'teacher'), ('${OTHER_T}', '3', 'Other', 'teacher'),
      ('${PARENT}', '4', 'Parent', 'parent'), ('${KID}', '5', 'Kid', 'student'), ('${OTHER_KID}', '6', 'Old', 'student'),
      ('${HOMEROOM}', '7', 'Homeroom', 'teacher');
    insert into teacher_stages (teacher_id, stage_id) select u.id, s.id from neon_auth."user" u, stages s where u.role = 'teacher';
    insert into academic_years (id, name, start_date, end_date, is_current) values
      ('${row(8)}', 'now', '2030-01-01', '2030-12-31', true), ('${row(9)}', 'before', '2029-01-01', '2029-12-31', false);
    insert into level_subjects (academic_year_id, level_id, track_id, subject_id, hours_per_week)
      select '${row(8)}', level_id, track_id, subject_id, hours_per_week from level_subjects where academic_year_id is null;
    insert into classes (id, academic_year_id, level_id, track_id, name, homeroom_teacher_id) values
      ('${row(4)}', '${row(8)}', '${ids.g1}', '${ids.common}', '1A', '${HOMEROOM}'),
      ('${row(5)}', '${row(8)}', '${ids.k1}', '${ids.common}', 'K1A', null),
      ('${row(6)}', '${row(9)}', '${ids.g1}', '${ids.common}', 'old 1A', null),
      ('${row(7)}', '${row(8)}', '${ids.g7}', '${ids.common}', '7A', null);
    insert into class_teachers (class_id, subject_id, teacher_id) values
      ('${row(4)}', '${ids.math}', '${MATH_T}'), ('${row(6)}', '${ids.math}', '${OTHER_T}'),
      ('${row(7)}', '${ids.sci}', '${OTHER_T}');
    insert into students (id, student_code, full_name_km, auth_user_id) values
      ('${S_G1}', 'A', 'ក', '${KID}'), ('${S_K1}', 'B', 'ខ', null), ('${S_OLD}', 'C', 'គ', '${OTHER_KID}');
    insert into student_guardians (student_id, parent_user_id) values ('${S_G1}', '${PARENT}'), ('${S_K1}', '${PARENT}');
    insert into enrollments (student_id, class_id, academic_year_id) values
      ('${S_G1}', '${row(4)}', '${row(8)}'), ('${S_K1}', '${row(5)}', '${row(8)}'), ('${S_OLD}', '${row(6)}', '${row(9)}');`);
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
const refuses = (promise, ...codes) => assert.rejects(promise, (err) => {
  assert.ok(codes.includes(err.code), `${err.code}: ${err.message}`);
  return true;
});
const G1A = row(4);
const time = (starts_at, ends_at, id) => ({ id, starts_at, ends_at });
const setHours = (who, body, stage = primary) => call(who, 'PUT', `/timetable/settings/${stage}`, body);
const week = (who, id = G1A) => call(who, 'GET', `/classes/${id}/timetable`);
const put = (who, entries, id = G1A) => call(who, 'PUT', `/classes/${id}/timetable`, { entries });
const at = (weekday, period, subject_id) => ({ weekday, period_id: hours[period].id, subject_id });
const stageOf = async (level) => (await db.query('select stage_id from levels where id = $1', [level])).rows[0].stage_id;
const kid = (who, student) => call(who, 'GET', `/learners/${student}/timetable`);

test('days and hours: nothing is filled in, and only an admin sets them', async () => {
  primary = await stageOf(ids.g1);
  const all = await call(ADMIN, 'GET', '/timetable/settings');
  assert.ok(all.length === 4 && all.every((s) => !s.weekdays.length && !s.periods.length));
  const body = { weekdays: [1, 2, 3], periods: [time('08:00', '08:50'), time('07:00', '07:50')] };
  for (const who of [HOMEROOM, MATH_T, PARENT, KID]) await refuses(setHours(who, body), 'forbidden');
  await setHours(ADMIN, body);
  hours = (await week(ADMIN)).periods;
  assert.deepEqual(hours.map((p) => p.starts_at), ['07:00', '08:00']);
  await refuses(setHours(ADMIN, { ...body, periods: [time('07:00', '08:00'), time('07:30', '09:00')] }), 'periods_overlap');
  await refuses(setHours(ADMIN, { ...body, periods: [time('08:00', '08:00')] }), 'periods_overlap');
  await refuses(setHours(ADMIN, { ...body, periods: [time('25:00', '26:00')] }), 'bad_time');
  await refuses(setHours(ADMIN, { ...body, weekdays: [0] }), 'invalid');
});

test('the week of a class: only an admin writes it, with days, hours and subjects that fit', async () => {
  for (const who of [HOMEROOM, MATH_T, PARENT, KID]) await refuses(put(who, []), 'forbidden');
  await put(ADMIN, [at(1, 0, ids.math), at(1, 1, ids.khm), at(2, 0, ids.math)]);
  await refuses(put(ADMIN, [at(6, 0, ids.math)]), 'bad_timetable'); // no school on Saturday
  await refuses(put(ADMIN, [at(1, 0, ids.phy)]), 'bad_timetable'); // grade 1 has no physics
  await refuses(put(ADMIN, [at(1, 0, ids.khm)], row(5)), 'bad_timetable'); // hours of another stage
  await refuses(put(ADMIN, [at(1, 0, ids.khm), at(1, 0, ids.math)]), 'duplicate');
  assert.equal((await week(ADMIN)).entries.length, 3); // a refused week changes nothing
});

test('readers: the class only, with the teacher of the subject or the homeroom teacher', async () => {
  for (const who of [ADMIN, HOMEROOM, MATH_T]) {
    const names = Object.fromEntries((await week(who)).entries.map((e) => [e.name_en, e.teacher_name]));
    assert.deepEqual(names, { Mathematics: 'Math', Khmer: 'Homeroom' });
  }
  const seen = await week(MATH_T);
  assert.deepEqual([seen.can_edit, seen.subjects, seen.conflicts], [false, [], []]);
  for (const who of [OTHER_T, OTHER_KID]) await refuses(week(who), 'forbidden');
  assert.equal((await kid(KID, S_G1)).entries.length, 3);
  assert.equal((await kid(PARENT, S_G1)).name, '1A');
  assert.deepEqual((await kid(PARENT, S_K1)).entries, []);
  assert.deepEqual([await kid(KID, S_K1), await kid(OTHER_KID, S_OLD), await kid(OTHER_KID, S_G1)], [null, null, null]);
  await db.exec('begin; set local role app_api;');
  await db.query(`select set_config('app.user_id', $1, true)`, [OTHER_KID]);
  assert.equal((await db.query('select id from timetable_entries')).rows.length, 0);
  await db.exec('rollback');
});

test('the own week of a teacher', async () => {
  const mine = async (who) => (await call(who, 'GET', '/timetable/mine')).map((r) => `${r.weekday} ${r.starts_at} ${r.class_name} ${r.name_en}`);
  assert.deepEqual(await mine(MATH_T), ['1 07:00 1A Mathematics', '2 07:00 1A Mathematics']);
  assert.deepEqual(await mine(HOMEROOM), ['1 08:00 1A Khmer']);
  assert.deepEqual([await mine(OTHER_T), await mine(KID), await mine(ADMIN)], [[], [], []]);
});

test('a teacher in two classes at once is shown to the admin, also with other hours', async () => {
  await db.query('insert into class_teachers (class_id, subject_id, teacher_id) values ($1, $2, $3)', [row(7), ids.math, MATH_T]);
  await setHours(ADMIN, { weekdays: [1, 2], periods: [time('07:30', '08:30'), time('07:50', '08:00')].slice(0, 1) }, await stageOf(ids.g7));
  const [p] = (await week(ADMIN, row(7))).periods;
  await put(ADMIN, [{ weekday: 1, period_id: p.id, subject_id: ids.math }], row(7));
  const clash = (await week(ADMIN)).conflicts;
  assert.deepEqual(clash.map((c) => [c.weekday, c.period_id, c.teacher_name, c.other_class]), [[1, hours[0].id, 'Math', '7A']]);
  assert.equal((await week(ADMIN, row(7))).conflicts[0].other_class, '1A');
});

test('changing hours: the week stays; a day or hour in use cannot be removed', async () => {
  await setHours(ADMIN, { weekdays: [1, 2], periods: [time('07:10', '08:00', hours[0].id), time('08:10', '09:00', hours[1].id), time('09:10', '10:00')] });
  const now = await week(ADMIN);
  assert.deepEqual([now.entries.length, now.periods.length, now.periods[0].starts_at], [3, 3, '07:10']);
  await refuses(setHours(ADMIN, { weekdays: [1], periods: now.periods }), 'time_in_use');
  await refuses(setHours(ADMIN, { weekdays: [1, 2], periods: now.periods.slice(1) }), 'time_in_use');
  await setHours(ADMIN, { weekdays: [1, 2], periods: now.periods.slice(0, 2) }); // not used
  await put(ADMIN, []);
  await setHours(ADMIN, { weekdays: [], periods: [] });
  assert.deepEqual((await week(ADMIN)).periods, []);
});
