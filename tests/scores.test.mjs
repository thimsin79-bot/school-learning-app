// Score checks: the real API handlers and direct SQL on PGlite, as role app_api with RLS on.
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
const [ADMIN, MATH_T, KHM_T, HOMEROOM, PARENT, KID, BOTH] = [1, 2, 3, 4, 5, 6, 7].map(user);
const [YEAR, OLD_YEAR, C7, CK, C_OLD, T1, T2, T_OLD] = [1, 2, 3, 4, 5, 6, 7, 8].map(row);
const [S1, S2, S3, S_LEFT, S_K] = [21, 22, 23, 24, 25].map(row);
let db;
let ids;

before(async () => {
  db = await PGlite.create();
  await db.exec(`create schema neon_auth;
    create table neon_auth."user" (id uuid primary key, email text unique, name text,
      role text not null default 'user', banned boolean not null default false);`);
  const folder = join(root, 'supabase/migrations');
  for (const file of readdirSync(folder).sort()) await db.exec(readFileSync(join(folder, file), 'utf8'));
  await db.exec(readFileSync(join(root, 'supabase/seed.sql'), 'utf8'));
  const find = async (table, code) => (await db.query(`select id from ${table} where code = $1`, [code])).rows[0].id;
  ids = { g7: await find('levels', 'G7'), k1: await find('levels', 'K1'), common: await find('tracks', 'COMMON'),
    math: await find('subjects', 'MATH'), khm: await find('subjects', 'KHM'), sci: await find('subjects', 'SCI'), phy: await find('subjects', 'PHY') };
  await db.exec(`
    insert into neon_auth."user" (id, email, name, role) values
      ('${ADMIN}', '1', 'Admin', 'admin'), ('${MATH_T}', '2', 'Math', 'teacher'), ('${KHM_T}', '3', 'Khmer', 'teacher'),
      ('${HOMEROOM}', '4', 'Homeroom', 'teacher'), ('${PARENT}', '5', 'Parent', 'parent'), ('${KID}', '6', 'Kid', 'student'),
      ('${BOTH}', '7', 'Physics', 'teacher');
    insert into teacher_stages (teacher_id, stage_id) select u.id, s.id from neon_auth."user" u, stages s where u.role = 'teacher';
    insert into academic_years (id, name, start_date, end_date, is_current) values
      ('${YEAR}', 'now', '2030-01-01', '2030-12-31', true), ('${OLD_YEAR}', 'before', '2029-01-01', '2029-12-31', false);
    insert into terms (id, academic_year_id, semester, start_date, end_date) values
      ('${T1}', '${YEAR}', 1, '2030-01-01', '2030-06-30'), ('${T2}', '${YEAR}', 2, '2030-07-01', '2030-12-31'),
      ('${T_OLD}', '${OLD_YEAR}', 1, '2029-01-01', '2029-06-30');
    insert into level_subjects (academic_year_id, level_id, track_id, subject_id, hours_per_week)
      select y.id, d.level_id, d.track_id, d.subject_id, d.hours_per_week from level_subjects d, academic_years y where d.academic_year_id is null;
    insert into classes (id, academic_year_id, level_id, track_id, name, homeroom_teacher_id) values
      ('${C7}', '${YEAR}', '${ids.g7}', '${ids.common}', '7A', '${HOMEROOM}'),
      ('${CK}', '${YEAR}', '${ids.k1}', '${ids.common}', 'K1A', '${HOMEROOM}'),
      ('${C_OLD}', '${OLD_YEAR}', '${ids.g7}', '${ids.common}', 'old 7A', null);
    insert into class_teachers (class_id, subject_id, teacher_id) values
      ('${C7}', '${ids.math}', '${MATH_T}'), ('${C7}', '${ids.khm}', '${KHM_T}'), ('${C7}', '${ids.phy}', '${BOTH}'),
      ('${C_OLD}', '${ids.math}', '${MATH_T}');
    insert into students (id, student_code, full_name_km, sex, birth_date, auth_user_id) values
      ('${S1}', 'A', 'ក', 'F', '2017-02-03', '${KID}'), ('${S2}', 'B', 'ខ', null, null, null), ('${S3}', 'C', 'គ', null, null, null),
      ('${S_LEFT}', 'D', 'ឃ', null, null, null), ('${S_K}', 'E', 'ង', null, null, null);
    insert into student_guardians (student_id, parent_user_id) values ('${S1}', '${PARENT}');
    insert into enrollments (student_id, class_id, academic_year_id, status) values
      ('${S1}', '${C7}', '${YEAR}', 'active'), ('${S2}', '${C7}', '${YEAR}', 'active'), ('${S3}', '${C7}', '${YEAR}', 'active'),
      ('${S_LEFT}', '${C7}', '${YEAR}', 'left'), ('${S_K}', '${CK}', '${YEAR}', 'active'), ('${S1}', '${C_OLD}', '${OLD_YEAR}', 'active');`);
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
const sql = (userId, text, params) => as(userId, async () => (await db.query(text, params)).rows);
const refuses = (promise, code, rows) => assert.rejects(promise, (err) => {
  assert.equal(err.code, code, err.message);
  if (rows) assert.deepEqual(err.rows, rows);
  return true;
});
const path = (subject = ids.math, term = T1, klass = C7) => `/classes/${klass}/scores/${subject}/${term}`;
const sheet = (who, ...where) => call(who, 'GET', path(...where));
const enter = async (who, values, ...where) => {
  const seen = new Map((await sheet(who, ...where)).rows.map((r) => [r.id, r.changed_at]));
  return call(who, 'PUT', path(...where), { scores: Object.entries(values).map(([student_id, score]) => ({ student_id, score, seen: seen.get(student_id) })) });
};
const scoresOf = async (who, ...where) => (await sheet(who, ...where)).rows.map((r) => r.score);

test('choices: own subjects to edit; homeroom edits all subjects of the class', async () => {
  const list = async (who) => call(who, 'GET', '/scores/classes');
  const [math] = await list(MATH_T);
  assert.deepEqual([math.name, math.terms.length, math.subjects.map((s) => [s.name_en, s.can_edit])], ['7A', 2, [['Mathematics', true]]]);
  const homeroom = await list(HOMEROOM);
  const seven = homeroom.find((c) => c.name === '7A');
  assert.ok(seven.subjects.length > 8 && seven.subjects.every((s) => s.can_edit));
  assert.deepEqual(homeroom.find((c) => c.name === 'K1A').subjects, [], 'no number scores in kindergarten');
  assert.deepEqual([seven.level_en, seven.track_code, seven.stage_code], ['Grade 7', 'COMMON', 'LOWER_SEC'], 'the menu groups classes by level');
  assert.deepEqual([await list(PARENT), await list(KID)], [[], []]);
});

test('entering: 0 is a score, empty is not; decimals; who and when', async () => {
  assert.deepEqual(await scoresOf(MATH_T), [null, null, null]);
  await enter(MATH_T, { [S1]: 0, [S2]: 7.25 });
  const { rows, max_score, can_edit } = await sheet(MATH_T);
  assert.deepEqual([rows.map((r) => r.score), max_score, can_edit], [[0, 7.25, null], 10, true]);
  assert.deepEqual(rows.map((r) => r.changed_by), ['Math', 'Math', null]);
  assert.ok(Math.abs(new Date(rows[0].changed_at) - Date.now()) < 60_000);
  assert.deepEqual(await scoresOf(MATH_T, ids.math, T2), [null, null, null], 'semester 2 is separate');
});

test('wrong numbers: nothing of the request is saved, and the rows are named', async () => {
  for (const bad of [-1, 10.01, 7.255, '8', NaN, true]) {
    await refuses(enter(MATH_T, { [S1]: 5, [S3]: bad }), 'bad_score', [S3]);
  }
  assert.deepEqual(await scoresOf(MATH_T), [0, 7.25, null]);
  await refuses(enter(MATH_T, { [S1]: 5, [S_LEFT]: 5 }), 'not_in_class');
  await refuses(enter(MATH_T, { [S_K]: 5 }), 'not_in_class');
  await refuses(call(MATH_T, 'PUT', path(), { scores: [] }), 'invalid');
  assert.deepEqual(await scoresOf(MATH_T), [0, 7.25, null]);
});

test('only the subject teacher, the homeroom teacher and an admin write', async () => {
  assert.deepEqual(await scoresOf(HOMEROOM), [0, 7.25, null]);
  assert.equal((await sheet(HOMEROOM)).can_edit, true);
  await enter(HOMEROOM, { [S2]: 4 }, ids.math, T2); // a subject of another teacher
  assert.equal((await sheet(MATH_T, ids.math, T2)).rows[1].changed_by, 'Homeroom');
  await enter(HOMEROOM, { [S2]: null }, ids.math, T2);
  await refuses(sheet(KHM_T), 'forbidden');
  await refuses(call(KHM_T, 'PUT', path(), { scores: [{ student_id: S1, score: 9 }] }), 'forbidden');
  for (const who of [PARENT, KID]) {
    await refuses(sheet(who), who === PARENT || who === KID ? 'forbidden' : '');
    await refuses(call(who, 'PUT', path(), { scores: [{ student_id: S1, score: 9 }] }), 'forbidden');
  }
  await enter(ADMIN, { [S3]: 6 });
  assert.equal((await sheet(HOMEROOM)).rows[2].changed_by, 'Admin');
  await enter(KHM_T, { [S1]: 8 }, ids.khm);
  await enter(BOTH, { [S1]: 9 }, ids.phy); // a child subject uses the maximum of Science
});

test('the database refuses too, without the API', async () => {
  const [{ id: math }] = await sql(MATH_T, 'select id from assessments where subject_id = $1', [ids.math]);
  for (const who of [KHM_T, PARENT, KID]) {
    assert.deepEqual(await sql(who, 'select 1 from scores where assessment_id = $1', [math]), []);
    assert.deepEqual(await sql(who, 'select 1 from score_audit a join scores s on s.id = a.score_id where s.assessment_id = $1', [math]), []);
    assert.deepEqual(await sql(who, 'select * from score_editors($1)', [math]), []);
  }
  for (const who of [KHM_T, PARENT, KID]) {
    assert.deepEqual(await sql(who, 'update scores set score = 10 where assessment_id = $1 returning id', [math]), []);
    await refuses(sql(who, 'insert into scores (assessment_id, student_id, score) values ($1, $2, 1)', [math, S1]), 'forbidden');
    await refuses(sql(who, 'insert into assessments (class_id, subject_id, term_id) values ($1, $2, $3)', [C7, ids.math, T2]), 'forbidden');
  }
  await refuses(sql(MATH_T, 'update scores set score = 10.5 where assessment_id = $1', [math]), 'bad_score');
  await refuses(sql(MATH_T, 'update scores set score = -1 where assessment_id = $1', [math]), 'invalid');
  // Nobody may delete, or write who, when, the maximum or the history.
  for (const text of ['delete from scores', `update scores set updated_by = '${KHM_T}'`, 'update scores set updated_at = now()',
    'update assessments set max_score = 100', 'delete from assessments', 'delete from score_audit', 'update score_audit set new_value = 1']) {
    for (const who of [MATH_T, ADMIN]) await refuses(sql(who, text), 'forbidden');
  }
  await refuses(sql(MATH_T, 'insert into assessments (class_id, subject_id, term_id) values ($1, $2, $3)', [C7, ids.math, T_OLD]), 'in_use');
});

test('a change by someone else is not overwritten', async () => {
  const seen = (await sheet(MATH_T)).rows;
  await enter(ADMIN, { [S1]: 3 });
  const mine = (score, version) => call(MATH_T, 'PUT', path(), { scores: [
    { student_id: S1, score, seen: version }, { student_id: S2, score: 1, seen: seen[1].changed_at }] });
  await refuses(mine(4, seen[0].changed_at), 'score_conflict', [S1]);
  assert.deepEqual(await scoresOf(MATH_T), [3, 7.25, 6], 'nothing was saved');
  await mine(4, (await sheet(MATH_T)).rows[0].changed_at);
  assert.deepEqual(await scoresOf(MATH_T), [4, 1, 6]);
});

test('clearing a score makes it empty; history keeps every change', async () => {
  await enter(MATH_T, { [S1]: null });
  assert.deepEqual(await scoresOf(MATH_T), [null, 1, 6]);
  const history = await sql(HOMEROOM, `select a.old_value::float8 as o, a.new_value::float8 as n, a.changed_by from score_audit a
    join scores s on s.id = a.score_id join assessments x on x.id = s.assessment_id
    where s.student_id = $1 and x.subject_id = $2 order by a.changed_at`, [S1, ids.math]);
  assert.deepEqual(history.map((h) => [h.o, h.n]), [[null, 0], [0, 3], [3, 4], [4, null]]);
  assert.equal(history[1].changed_by, ADMIN);
});

test('kindergarten and past years', async () => {
  const [{ id: khm }] = (await db.query(`select id from subjects where code = 'KHM'`)).rows;
  await refuses(sheet(HOMEROOM, khm, T1, CK), 'no_scores');
  await refuses(sql(ADMIN, 'insert into assessments (class_id, subject_id, term_id) values ($1, $2, $3)', [CK, khm, T1]), 'no_scores');
  assert.equal((await sheet(MATH_T, ids.math, T_OLD, C_OLD)).can_edit, false, 'last year is read only');
  await refuses(call(MATH_T, 'PUT', path(ids.math, T_OLD, C_OLD), { scores: [{ student_id: S1, score: 5 }] }), 'forbidden');
  await refuses(sheet(MATH_T, ids.math, T_OLD, C7), 'not_found');
});

test('maximum: only an admin sets it, and not after scores exist', async () => {
  const put = (who, subject_id, max_score, hours_per_week = 4) => call(who, 'PUT', `/years/${YEAR}/hours`,
    { level_id: ids.g7, track_id: ids.common, subject_id, hours_per_week, max_score });
  const lang = (await db.query(`select id from subjects where code = 'FL'`)).rows[0].id;
  await put(ADMIN, lang, 50);
  const max = async (subject) => (await call(ADMIN, 'GET', `/years/${YEAR}/hours`)).find((h) => h.level_id === ids.g7 && h.subject_id === subject).max_score;
  assert.equal(await max(lang), 50);
  await put(ADMIN, lang, undefined, 3); // changing hours keeps the maximum
  assert.equal(await max(lang), 50);
  await enter(ADMIN, { [S1]: 50 }, lang);
  await refuses(enter(ADMIN, { [S1]: 51 }, lang), 'bad_score');
  await refuses(put(ADMIN, lang, 20), 'score_locked');
  await put(ADMIN, lang, 50, 2); // hours may still change
  await refuses(put(ADMIN, ids.sci, 20), 'score_locked'); // Physics uses it
  await refuses(put(ADMIN, lang, null, null), 'score_locked'); // taking the subject away
  for (const bad of [0, -5, 1000, 9.5, '10']) await refuses(put(ADMIN, ids.khm, bad), 'bad_max');
  await refuses(put(MATH_T, lang, 20), 'forbidden');
});

test('students, classes and semesters with scores cannot be deleted', async () => {
  await refuses(call(ADMIN, 'DELETE', `/students/${S2}`), 'in_use');
  await refuses(call(ADMIN, 'DELETE', `/classes/${C7}`), 'in_use');
  await refuses(call(ADMIN, 'PUT', `/years/${YEAR}`, { name: 'now', start_date: '2030-01-01', end_date: '2030-12-31', is_current: true, terms: [] }), 'in_use');
  // Deleting a teacher's account keeps the scores.
  await db.query('delete from neon_auth."user" where id = $1', [BOTH]);
  assert.deepEqual((await sheet(HOMEROOM, ids.phy)).rows.map((r) => [r.score, r.changed_by])[0], [9, null]);
});

test('teacher student list: class and details, own students only', async () => {
  const list = await call(MATH_T, 'GET', '/students');
  assert.deepEqual(list.map((s) => s.student_code), ['A', 'B', 'C']);
  assert.deepEqual([list[0].class_name, list[0].sex, list[0].birth_date], ['7A', 'F', '2017-02-03']);
  assert.deepEqual((await call(KID, 'GET', '/students')).map((s) => s.student_code), ['A']);
});
