// Ranking, grades, locking and publishing: the real API handlers on PGlite, as role app_api with RLS on.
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
const [ADMIN, MATH_T, HOMEROOM, PARENT, KID, OTHER_T, OTHER_KID] = [1, 2, 3, 4, 5, 6, 7].map(user);
const [YEAR, C1, C2, T1, T2] = [1, 2, 3, 4, 5].map(row);
const S = [21, 22, 23, 24].map(row);
const S_OTHER = row(25);
let db;
let math;

before(async () => {
  db = await PGlite.create();
  await db.exec(`create schema neon_auth;
    create table neon_auth."user" (id uuid primary key, email text unique, name text,
      role text not null default 'user', banned boolean not null default false);`);
  const folder = join(root, 'supabase/migrations');
  for (const file of readdirSync(folder).sort()) await db.exec(readFileSync(join(folder, file), 'utf8'));
  await db.exec(readFileSync(join(root, 'supabase/seed.sql'), 'utf8'));
  const find = async (table, code) => (await db.query(`select id from ${table} where code = $1`, [code])).rows[0].id;
  const [g1, common] = [await find('levels', 'G1'), await find('tracks', 'COMMON')];
  math = await find('subjects', 'MATH');
  await db.exec(`
    insert into neon_auth."user" (id, email, name, role) values
      ('${ADMIN}', '1', 'Admin', 'admin'), ('${MATH_T}', '2', 'Math', 'teacher'), ('${HOMEROOM}', '3', 'Homeroom', 'teacher'),
      ('${PARENT}', '4', 'Parent', 'parent'), ('${KID}', '5', 'Kid', 'student'), ('${OTHER_T}', '6', 'Other', 'teacher'), ('${OTHER_KID}', '7', 'Other kid', 'student');
    insert into teacher_stages (teacher_id, stage_id) select u.id, s.id from neon_auth."user" u, stages s where u.role = 'teacher';
    insert into academic_years (id, name, start_date, end_date, is_current) values ('${YEAR}', 'now', '2030-10-01', '2031-08-31', true);
    insert into terms (id, academic_year_id, semester, start_date, end_date, test_months) values
      ('${T1}', '${YEAR}', 1, '2030-10-01', '2031-02-28', '{10}'), ('${T2}', '${YEAR}', 2, '2031-03-01', '2031-08-31', '{4}');
    insert into level_subjects (academic_year_id, level_id, track_id, subject_id, hours_per_week) values ('${YEAR}', '${g1}', '${common}', '${math}', 7);
    insert into classes (id, academic_year_id, level_id, track_id, name, homeroom_teacher_id) values
      ('${C1}', '${YEAR}', '${g1}', '${common}', '1A', '${HOMEROOM}'), ('${C2}', '${YEAR}', '${g1}', '${common}', '1B', '${OTHER_T}');
    insert into class_teachers (class_id, subject_id, teacher_id) values ('${C1}', '${math}', '${MATH_T}');
    insert into students (id, student_code, full_name_km, auth_user_id) values
      ('${S[0]}', 'A', 'ក', '${KID}'), ('${S[1]}', 'B', 'ខ', null), ('${S[2]}', 'C', 'គ', null), ('${S[3]}', 'D', 'ឃ', null), ('${S_OTHER}', 'E', 'ង', '${OTHER_KID}');
    insert into student_guardians (student_id, parent_user_id) values ('${S[0]}', '${PARENT}');
    insert into enrollments (student_id, class_id, academic_year_id) values
      ${S.map((s) => `('${s}', '${C1}', '${YEAR}')`).join()}, ('${S_OTHER}', '${C2}', '${YEAR}');`);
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
const refuses = (promise, ...codes) => assert.rejects(promise, (err) => {
  assert.ok(codes.includes(err.code), `${err.code}: ${err.message}`);
  return true;
});
const sheet = (term, month) => `/classes/${C1}/scores/${math}/${term}${month ? `/${month}` : ''}`;
async function enter(who, term, month, points, reason) {
  const { rows } = await call(who, 'GET', sheet(term, month));
  return call(who, 'PUT', sheet(term, month), { reason, scores: points.flatMap((v, i) => (v === undefined ? [] : [{
    student_id: S[i], seen: rows[i].changed_at, ...(typeof v === 'string' ? { score: null, status: v } : { score: v }) }])) });
}
const OCTOBER = { kind: 'month', term_id: T1, month: 10 };
const FIRST = { kind: 'semester', term_id: T1 };
const WHOLE = { kind: 'year' };
const set = (status, period = OCTOBER, who = ADMIN) => call(who, 'PUT', `/classes/${C1}/results`, { ...period, status });
const list = async (period = OCTOBER, who = HOMEROOM) => (await call(who, 'GET', `/classes/${C1}/results`)).lines
  .filter((l) => l.kind === period.kind && l.term_id === (period.term_id ?? null) && l.month === (period.month ?? null))
  .sort((a, b) => a.student_id.localeCompare(b.student_id));
const ranks = async (...where) => (await list(...where)).map((l) => l.rank);
const own = (who, student = S[0]) => call(who, 'GET', `/learners/${student}/results`);

test('grades: the bands of BUILD-APP.md on the full number', async () => {
  const { rows } = await db.query(`select string_agg(public.result_grade(x, g), '' order by n) as g
    from unnest(array[10, 9, 8.999, 8, 7, 6, 5, 4.999, 0]) with ordinality v(x, n), public.grading_rules g`);
  assert.equal(rows[0].g, 'AABBCDEFF');
});

test('ranks: equal averages share a rank 1, 2, 2, 4; none while scores are missing', async () => {
  await enter(MATH_T, T1, 10, [8, 9.5, 8]);
  assert.deepEqual(await ranks(), [null, null, null, null]);
  await refuses(set('locked'), 'not_complete');
  assert.equal((await db.query('select 1 from result_periods')).rows.length, 0, 'a refused lock leaves nothing');
  await enter(MATH_T, T1, 10, [undefined, undefined, undefined, 'absent']);
  assert.deepEqual(await ranks(), [2, 1, 2, 4]);
  assert.deepEqual((await list()).map((l) => l.grade), ['B', 'A', 'B', 'F']);
});

test('steps: only an admin, only in order', async () => {
  for (const who of [MATH_T, HOMEROOM, OTHER_T, PARENT, KID]) {
    await refuses(set('locked', OCTOBER, who), 'forbidden', 'not_found');
    await refuses(sql(who, 'select set_results_status($1, $2, $3, 10::smallint, $4)', [C1, 'month', T1, 'locked']), 'forbidden');
  }
  await refuses(set('published'), 'status_changed');
  await refuses(set('locked', { ...OCTOBER, month: 11 }), 'no_test');
  await refuses(set('open'), 'invalid');
  await set('locked');
  await refuses(set('locked'), 'status_changed');
  assert.deepEqual(await ranks(), [2, 1, 2, 4]);
});

test('who sees what, before and after publishing', async () => {
  assert.deepEqual(await own(KID), []);
  await refuses(list(OCTOBER, OTHER_T), 'forbidden', 'not_found');
  assert.deepEqual(await list(OCTOBER, MATH_T), [], 'locked is not published');
  assert.equal((await list(OCTOBER, HOMEROOM)).length, 4);
  await set('published');
  assert.deepEqual(await ranks(OCTOBER, MATH_T), [2, 1, 2, 4]);
  const { lines, can_manage } = await call(MATH_T, 'GET', `/classes/${C1}/results`);
  assert.ok(lines.every((l) => l.kind === 'month') && !can_manage, 'a subject teacher gets no draft');
  for (const who of [KID, PARENT]) {
    const [one, ...rest] = await own(who);
    assert.deepEqual([one.kind, one.month, one.semester, one.average, one.rank, one.student_count, one.grade, rest.length], ['month', 10, 1, '8.00', 2, 4, 'B', 0]);
    // Only the own line, also without the API.
    assert.deepEqual((await sql(who, 'select student_id from results')).map((r) => r.student_id), [S[0]]);
    assert.deepEqual(await own(who, S[1]), []);
    await refuses(call(who, 'GET', `/classes/${C1}/results`), 'forbidden');
    assert.deepEqual(await sql(who, 'select * from live_results($1)', [C1]), []);
  }
  for (const who of [OTHER_T, OTHER_KID]) {
    assert.deepEqual(await sql(who, 'select 1 from results'), []);
    assert.deepEqual(await sql(who, 'select 1 from result_periods'), []);
  }
  for (const text of ['delete from results', 'update results set rank = 1', `update result_periods set status = 'draft'`,
    `insert into result_periods (class_id, type) values ('${C1}', 'year')`]) {
    for (const who of [ADMIN, HOMEROOM, KID]) await refuses(sql(who, text), 'forbidden');
  }
});

test('locked: teachers cannot change scores; an admin needs a reason, and the ranks follow', async () => {
  const view = await call(MATH_T, 'GET', sheet(T1, 10));
  assert.deepEqual([view.locked, view.can_edit], [true, false]);
  await refuses(enter(MATH_T, T1, 10, [10]), 'results_locked');
  await refuses(sql(MATH_T, 'update scores set score = 10 where student_id = $1', [S[0]]), 'results_locked');
  await refuses(enter(ADMIN, T1, 10, [10]), 'reason_missing');
  await refuses(sql(ADMIN, 'update scores set score = 10 where student_id = $1', [S[0]]), 'reason_missing');
  await refuses(enter(ADMIN, T1, 10, [null], 'test'), 'score_needed');
  await enter(ADMIN, T1, 10, [10], 'Paper marked again');
  assert.deepEqual((await list()).map((l) => [l.average, l.rank]), [['10.00', 1], ['9.50', 2], ['8.00', 3], ['0.00', 4]]);
  assert.equal((await own(KID))[0].rank, 1);
  const { rows } = await db.query('select reason, new_value::float8 as v from score_audit order by changed_at desc limit 1');
  assert.deepEqual(rows[0], { reason: 'Paper marked again', v: 10 });
  assert.equal((await call(MATH_T, 'GET', sheet(T1))).can_edit, true, 'the exam is still open');
});

test('semester and year: locking them locks their tests; the year has pass', async () => {
  await enter(MATH_T, T1, null, [8, 6, 8, 'exempt']);
  await refuses(set('locked', WHOLE), 'not_complete');
  await set('locked', FIRST);
  assert.deepEqual((await list(FIRST)).map((l) => [l.average, l.rank]), [['9.00', 1], ['7.75', 3], ['8.00', 2], [null, null]]);
  await refuses(enter(MATH_T, T1, null, [9]), 'results_locked');
  await enter(MATH_T, T2, 4, [5, 5, 1, 5]);
  await enter(MATH_T, T2, null, [5, 5, 1, 5]);
  await set('locked', WHOLE);
  await refuses(enter(MATH_T, T2, 4, [9]), 'results_locked');
  assert.deepEqual((await list(WHOLE)).map((l) => [l.average, l.rank, l.pass, l.grade]),
    [['7.00', 1, true, 'C'], ['6.38', 2, true, 'D'], ['4.50', 3, false, 'F'], [null, null, null, null]]);
  // One corrected month reaches the month, the semester and the year.
  await enter(ADMIN, T1, 10, [undefined, undefined, 10], 'Wrong student');
  assert.deepEqual([(await list())[2].average, (await list(FIRST))[2].average, (await list(WHOLE))[2].average, (await list(WHOLE))[2].pass], ['10.00', '9.00', '5.00', true]);
  assert.deepEqual(await ranks(FIRST), [1, 3, 1, null]);
});

test('a locked list stays the same; months stay too; unlocking opens it again', async () => {
  const months = (first) => call(ADMIN, 'PUT', `/years/${YEAR}`, { name: 'now', start_date: '2030-10-01', end_date: '2031-08-31', is_current: true, terms: [
    { semester: 1, start_date: '2030-10-01', end_date: '2031-02-28', test_months: first }, { semester: 2, start_date: '2031-03-01', end_date: '2031-08-31', test_months: [4] }] });
  await refuses(months([10, 11]), 'results_locked');
  await months([10]); // saving the year without changing months is fine
  await db.query(`update enrollments set status = 'left' where student_id = $1`, [S[1]]);
  assert.equal((await list()).length, 4, 'a student who left is still in the locked list');
  await enter(ADMIN, T1, 10, [9], 'After someone left');
  assert.deepEqual((await list()).map((l) => l.average), ['9.00', '9.50', '10.00', '0.00']);
  await set('locked'); // stop publishing
  assert.deepEqual(await own(KID), []);
  await set('draft');
  assert.equal((await list()).length, 3);
  await refuses(enter(MATH_T, T1, 10, [8]), 'results_locked'); // the semester still holds it
  await set('draft', WHOLE);
  await set('draft', FIRST);
  await enter(MATH_T, T1, 10, [8]);
  assert.equal((await db.query('select 1 from results')).rows.length, 0);
});
