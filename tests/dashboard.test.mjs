// Teacher dashboard checks on PGlite, as role app_api with RLS on.
// The dates move with today, because the page is about today.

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
const [ADMIN, MATH_T, OTHER_T, PARENT, KID, HOMEROOM] = [1, 2, 3, 4, 5, 6].map(user);
const [S_1, S_2, G1A, K1A, NOW, NEXT, TERM] = [1, 2, 4, 5, 7, 8, 9].map(row);
let db;
let ids;
let today;
let month;

before(async () => {
  db = await PGlite.create();
  await db.exec(`create schema neon_auth;
    create table neon_auth."user" (id uuid primary key, email text unique, name text,
      role text not null default 'user', banned boolean not null default false);`);
  const folder = join(root, 'supabase/migrations');
  for (const file of readdirSync(folder).sort()) await db.exec(readFileSync(join(folder, file), 'utf8'));
  await db.exec(readFileSync(join(root, 'supabase/seed.sql'), 'utf8'));
  const find = async (table, code) => (await db.query(`select id from ${table} where code = $1`, [code])).rows[0].id;
  ids = { g1: await find('levels', 'G1'), k1: await find('levels', 'K1'), common: await find('tracks', 'COMMON'),
    math: await find('subjects', 'MATH'), khm: await find('subjects', 'KHM') };
  ({ today, month } = (await db.query(`select public.school_today()::text as today, extract(month from public.school_today())::int as month`)).rows[0]);
  await db.exec(`
    insert into neon_auth."user" (id, email, name, role) values
      ('${ADMIN}', '1', 'Admin', 'admin'), ('${MATH_T}', '2', 'Math', 'teacher'), ('${OTHER_T}', '3', 'Other', 'teacher'),
      ('${PARENT}', '4', 'Parent', 'parent'), ('${KID}', '5', 'Kid', 'student'), ('${HOMEROOM}', '6', 'Homeroom', 'teacher');
    insert into teacher_stages (teacher_id, stage_id) select u.id, s.id from neon_auth."user" u, stages s where u.role = 'teacher';
    insert into academic_years (id, name, start_date, end_date, is_current) values
      ('${NOW}', 'now', date '${today}' - 100, date '${today}' + 100, true),
      ('${NEXT}', 'next', date '${today}' + 101, date '${today}' + 300, false);
    insert into terms (id, academic_year_id, semester, start_date, end_date, test_months) values
      ('${TERM}', '${NOW}', 1, date '${today}' - 50, date '${today}' + 50, '{${month}}');
    insert into level_subjects (academic_year_id, level_id, track_id, subject_id, hours_per_week, max_score)
      select '${NOW}', level_id, track_id, subject_id, hours_per_week, max_score from level_subjects where academic_year_id is null;
    insert into classes (id, academic_year_id, level_id, track_id, name, homeroom_teacher_id) values
      ('${G1A}', '${NOW}', '${ids.g1}', '${ids.common}', '1A', '${HOMEROOM}'),
      ('${K1A}', '${NOW}', '${ids.k1}', '${ids.common}', 'K1A', null);
    insert into class_teachers (class_id, subject_id, teacher_id) values ('${G1A}', '${ids.math}', '${MATH_T}');
    insert into students (id, student_code, full_name_km, sex, auth_user_id) values
      ('${S_1}', 'A', 'ក', 'F', '${KID}'), ('${S_2}', 'B', 'ខ', 'M', null);
    insert into student_guardians (student_id, parent_user_id) values ('${S_1}', '${PARENT}');
    insert into enrollments (student_id, class_id, academic_year_id) values ('${S_1}', '${G1A}', '${NOW}'), ('${S_2}', '${G1A}', '${NOW}');
    -- Every day is a school day here; next year has its own days, which must not double the classes.
    insert into timetable_settings (academic_year_id, stage_id, weekdays)
      select y.id, l.stage_id, '{1,2,3,4,5,6,7}' from levels l, academic_years y where l.id = '${ids.g1}';
    insert into timetable_periods (settings_id, starts_at, ends_at)
      select id, t.a, t.b from timetable_settings, (values (time '08:00', time '08:40'), ('07:00', '07:40')) t(a, b) where academic_year_id = '${NOW}';
    insert into timetable_entries (class_id, weekday, period_id, subject_id)
      select '${G1A}', d, p.id, case when p.starts_at = '07:00' then '${ids.math}'::uuid else '${ids.khm}'::uuid end
      from timetable_periods p, generate_series(1, 7) d;`);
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
const see = (who) => call(who, 'GET', '/dashboard/teacher');
const mathDone = (d) => d.classes[0].tests.find((x) => x.subject_id === ids.math)?.is_done;

test('only a teacher opens it, and sees only the own classes', async () => {
  for (const who of [ADMIN, PARENT, KID]) await assert.rejects(see(who), { code: 'forbidden' });
  assert.deepEqual((await see(MATH_T)).classes.map((c) => c.name), ['1A']);
  const none = await see(OTHER_T);
  assert.deepEqual([none.classes, none.today, none.days], [[], [], []]);
});

test('the hours of today are those of the teacher', async () => {
  const hours = async (who) => (await see(who)).today.map((h) => [h.starts_at, h.subject_id]);
  assert.deepEqual(await hours(MATH_T), [['07:00', ids.math]]);
  assert.deepEqual(await hours(HOMEROOM), [['08:00', ids.khm]]);
});

test('attendance: counted for the homeroom teacher, closed to the others', async () => {
  await call(HOMEROOM, 'PUT', `/classes/${G1A}/attendance/${today}`, { rows: [{ student_id: S_1, status: 'late' }] });
  const own = await see(HOMEROOM);
  const [c] = own.classes;
  assert.deepEqual([c.is_homeroom, c.is_school_day, c.students, c.girls, c.marked, c.came], [true, true, 2, 1, 1, 1]);
  assert.deepEqual(own.days, [{ date: today, marked: 1, came: 1 }]);
  const other = await see(MATH_T);
  assert.deepEqual([other.classes[0].is_homeroom, other.classes[0].marked, other.days], [false, 0, []]);
});

test('scores: a subject is finished when every student has one, and counts for its own teacher only', async () => {
  const save = (scores) => call(MATH_T, 'PUT', `/classes/${G1A}/scores/${ids.math}/${TERM}/${month}`, { scores });
  assert.equal((await see(MATH_T)).year.test_month, month);
  assert.deepEqual((await see(MATH_T)).classes[0].tests, [{ subject_id: ids.math, is_done: false }]);
  await save([{ student_id: S_1, score: 7 }]);
  assert.equal(mathDone(await see(MATH_T)), false);
  await save([{ student_id: S_2, score: null, status: 'absent' }]);
  assert.equal(mathDone(await see(MATH_T)), true);
  const homeroom = await see(HOMEROOM);
  assert.equal(mathDone(homeroom), undefined);
  assert.ok(homeroom.classes[0].tests.some((x) => x.subject_id === ids.khm && !x.is_done));
});

test('homework: sent and not marked, for the teacher of the subject', async () => {
  const { id } = await call(MATH_T, 'POST', '/assignments', { class_id: G1A, subject_id: ids.math, title: 'Page 1', due_date: '2099-01-31', max_score: 10, status: 'published' });
  await call(KID, 'PUT', `/learners/${S_1}/assignments/${id}`, { answer: 'done', files: [] });
  assert.deepEqual((await see(MATH_T)).classes[0].to_mark, [{ subject_id: ids.math, n: 1 }]);
  assert.deepEqual((await see(HOMEROOM)).classes[0].to_mark, []);
  await call(MATH_T, 'PUT', `/assignments/${id}/submissions/${S_1}`, { score: 8 });
  assert.deepEqual((await see(MATH_T)).classes[0].to_mark, []);
});

test('the admin dashboard lists each class once, also when next year has its own school days', async () => {
  const { classes } = await call(ADMIN, 'GET', '/dashboard');
  assert.deepEqual(classes.map((c) => c.name).sort(), ['1A', 'K1A']);
});
