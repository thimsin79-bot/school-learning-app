// Monthly scores, absent and exempt, and averages: the real API handlers on PGlite,
// as role app_api with RLS on. The numbers come from BUILD-APP.md section 6.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { findRoute, monthsBetween } from '../functions/routes.js';
import { toApiError } from '../functions/errors.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const user = (n) => `00000000-0000-0000-0000-00000000000${n}`;
const row = (n) => `10000000-0000-0000-0000-0000000000${String(n).padStart(2, '0')}`;
const [ADMIN, MATH_T, HOMEROOM, PARENT, KID, OTHER_HOME] = [1, 2, 3, 4, 5, 6].map(user);
const [YEAR, C1, C7, T1, T2] = [1, 2, 3, 4, 5].map(row);
const [S1, S2, S3, S7] = [21, 22, 23, 24].map(row);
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
  ids = { g1: await find('levels', 'G1'), g7: await find('levels', 'G7'), common: await find('tracks', 'COMMON') };
  for (const code of ['MATH', 'KHM', 'SCI', 'PHY']) ids[code] = await find('subjects', code);
  await db.exec(`
    insert into neon_auth."user" (id, email, name, role) values
      ('${ADMIN}', '1', 'Admin', 'admin'), ('${MATH_T}', '2', 'Math', 'teacher'), ('${HOMEROOM}', '3', 'Homeroom', 'teacher'),
      ('${PARENT}', '4', 'Parent', 'parent'), ('${KID}', '5', 'Kid', 'student'), ('${OTHER_HOME}', '6', 'Other', 'teacher');
    insert into teacher_stages (teacher_id, stage_id) select u.id, s.id from neon_auth."user" u, stages s where u.role = 'teacher';
    insert into academic_years (id, name, start_date, end_date, is_current) values ('${YEAR}', 'now', '2030-10-01', '2031-08-31', true);
    insert into terms (id, academic_year_id, semester, start_date, end_date) values
      ('${T1}', '${YEAR}', 1, '2030-10-01', '2031-02-28'), ('${T2}', '${YEAR}', 2, '2031-03-01', '2031-08-31');
    -- Two subjects in G1, so the numbers can be checked by hand. G7 keeps the curriculum.
    insert into level_subjects (academic_year_id, level_id, track_id, subject_id, hours_per_week, max_score) values
      ('${YEAR}', '${ids.g1}', '${ids.common}', '${ids.KHM}', 11, 10), ('${YEAR}', '${ids.g1}', '${ids.common}', '${ids.MATH}', 7, 50);
    insert into level_subjects (academic_year_id, level_id, track_id, subject_id, hours_per_week)
      select '${YEAR}', level_id, track_id, subject_id, hours_per_week from level_subjects where academic_year_id is null and level_id = '${ids.g7}';
    insert into classes (id, academic_year_id, level_id, track_id, name, homeroom_teacher_id) values
      ('${C1}', '${YEAR}', '${ids.g1}', '${ids.common}', '1A', '${HOMEROOM}'), ('${C7}', '${YEAR}', '${ids.g7}', '${ids.common}', '7A', '${OTHER_HOME}');
    insert into class_teachers (class_id, subject_id, teacher_id) values ('${C1}', '${ids.MATH}', '${MATH_T}');
    insert into students (id, student_code, full_name_km, auth_user_id) values
      ('${S1}', 'A', 'ក', '${KID}'), ('${S2}', 'B', 'ខ', null), ('${S3}', 'C', 'គ', null), ('${S7}', 'D', 'ឃ', null);
    insert into student_guardians (student_id, parent_user_id) values ('${S1}', '${PARENT}');
    insert into enrollments (student_id, class_id, academic_year_id) values
      ('${S1}', '${C1}', '${YEAR}'), ('${S2}', '${C1}', '${YEAR}'), ('${S3}', '${C1}', '${YEAR}'), ('${S7}', '${C7}', '${YEAR}');`);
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
const refuses = (promise, code, rows) => assert.rejects(promise, (err) => {
  assert.equal(err.code, code, err.message);
  if (rows) assert.deepEqual(err.rows, rows);
  return true;
});
const path = (subject, term, month) => `/classes/${C1}/scores/${ids[subject]}/${term}${month ? `/${month}` : ''}`;
// values: { student: 8 } or { student: 'absent' }. Math is out of 50, so 8 is entered as 40.
async function enter(who, subject, term, month, values) {
  const seen = new Map((await call(who, 'GET', path(subject, term, month))).rows.map((r) => [r.id, r.changed_at]));
  return call(who, 'PUT', path(subject, term, month), { scores: Object.entries(values).map(([student_id, v]) => ({
    student_id, seen: seen.get(student_id), ...(typeof v === 'string' ? { score: null, status: v } : { score: v }) })) });
}
const both = async (term, month, student, points) => {
  await enter(ADMIN, 'KHM', term, month, { [student]: points });
  await enter(ADMIN, 'MATH', term, month, { [student]: points * 5 });
};
// The answer as { student: { year, pass, terms: { term: { monthly, average, periods } } } }
async function averages(who = HOMEROOM, klass = C1) {
  const { lines } = await call(who, 'GET', `/classes/${klass}/results`);
  const found = new Map();
  for (const l of lines) {
    if (!found.has(l.student_id)) found.set(l.student_id, { terms: { [T1]: { periods: {} }, [T2]: { periods: {} } } });
    const student = found.get(l.student_id);
    const term = student.terms[l.term_id];
    if (l.kind === 'year') Object.assign(student, { year: l.average, pass: l.pass });
    else if (l.kind === 'monthly') term.monthly = l.average;
    else if (l.kind === 'semester') term.average = l.average;
    else term.periods[l.month ?? 'exam'] = { average: l.average, missing: l.missing };
  }
  return found;
}
const setMonths = (who, first, second = [4], extra = {}) => call(who, 'PUT', `/years/${YEAR}`, {
  name: 'now', start_date: '2030-10-01', end_date: '2031-08-31', is_current: true, terms: [
    { semester: 1, start_date: '2030-10-01', end_date: '2031-02-28', test_months: first, ...extra },
    { semester: 2, start_date: '2031-03-01', end_date: '2031-08-31', test_months: second }] });

test('months: the admin chooses them, inside the semester', async () => {
  assert.deepEqual(monthsBetween('2030-10-01', '2031-02-28'), [10, 11, 12, 1, 2]);
  await refuses(call(ADMIN, 'GET', path('MATH', T1, 10)), 'no_test');
  await refuses(setMonths(ADMIN, [3]), 'bad_month');
  await refuses(setMonths(ADMIN, [10, 10]), 'invalid');
  await refuses(setMonths(ADMIN, ['10']), 'bad_month');
  await refuses(setMonths(MATH_T, [10]), 'forbidden');
  await setMonths(ADMIN, [1, 10, 12, 11]);
  const months = async () => (await call(HOMEROOM, 'GET', '/scores/classes'))[0].terms.map((t) => t.test_months);
  assert.deepEqual(await months(), [[10, 11, 12, 1], [4]], 'in school-year order');
  await setMonths(ADMIN, undefined);
  assert.deepEqual((await months())[0], [10, 11, 12, 1], 'an old page that does not send months keeps them');
  assert.equal(findRoute('GET', `/classes/${C1}/scores/${ids.MATH}/${T1}/13`), null);
});

test('the example of BUILD-APP.md: 7, 8, 7.5, 7.5 and exam 8.5 give 8.00; year 7.50', async () => {
  for (const [month, points] of [[10, 7], [11, 8], [12, 7.5], [1, 7.5]]) await both(T1, month, S1, points);
  assert.equal((await averages()).get(S1).terms[T1].monthly, '7.50');
  assert.equal((await averages()).get(S1).terms[T1].average, null, 'no exam yet');
  await both(T1, null, S1, 8.5);
  let one = (await averages()).get(S1);
  assert.deepEqual([one.terms[T1].monthly, one.terms[T1].periods.exam.average, one.terms[T1].average], ['7.50', '8.50', '8.00']);
  assert.deepEqual([one.year, one.pass], [null, null], 'semester 2 is not finished');
  await both(T2, 4, S1, 7);
  await both(T2, null, S1, 7);
  one = (await averages()).get(S1);
  assert.deepEqual([one.terms[T2].average, one.year, one.pass], ['7.00', '7.50', true]);
});

test('empty is not 0; absent is 0; exempt leaves the subject out', async () => {
  const october = async () => (await averages()).get(S2).terms[T1].periods['10'];
  assert.deepEqual(await october(), { average: null, missing: 2 });
  await enter(MATH_T, 'MATH', T1, 10, { [S2]: 40 });
  assert.deepEqual(await october(), { average: null, missing: 1 });
  await enter(ADMIN, 'KHM', T1, 10, { [S2]: 'absent' });
  assert.deepEqual(await october(), { average: '4.00', missing: 0 });
  await enter(ADMIN, 'KHM', T1, 10, { [S2]: 'exempt' });
  assert.deepEqual(await october(), { average: '8.00', missing: 0 });
  await enter(ADMIN, 'KHM', T1, 10, { [S2]: 0 });
  assert.deepEqual(await october(), { average: '4.00', missing: 0 });
  await enter(ADMIN, 'KHM', T1, 10, { [S2]: null });
  assert.deepEqual(await october(), { average: null, missing: 1 });
  // Exempt from a whole month: that month is left out of the monthly average.
  for (const code of ['KHM', 'MATH']) await enter(ADMIN, code, T1, 10, { [S2]: 'exempt' });
  for (const month of [11, 12, 1]) await both(T1, month, S2, 6);
  assert.equal((await averages()).get(S2).terms[T1].monthly, '6.00');
});

test('pass compares the full number, not the rounded one', async () => {
  await both(T2, 4, S3, 5);
  await both(T2, null, S3, 5);
  for (const month of [10, 11, 12, 1]) await both(T1, month, S3, 5);
  await both(T1, null, S3, 5);
  assert.deepEqual([(await averages()).get(S3).year, (await averages()).get(S3).pass], ['5.00', true]);
  await enter(ADMIN, 'KHM', T1, null, { [S3]: 4.97 }); // the year is 4.99625
  const three = (await averages()).get(S3);
  assert.deepEqual([three.year, three.pass], ['5.00', false]);
});

test('status: rules and history', async () => {
  const put = (score) => call(MATH_T, 'PUT', path('MATH', T1, 11), { scores: [{ student_id: S1, seen: null, ...score }] });
  await refuses(put({ score: 5, status: 'absent' }), 'bad_score', [S1]);
  await refuses(put({ score: null, status: 'sick' }), 'bad_score', [S1]);
  const { rows } = await call(MATH_T, 'GET', path('MATH', T1, 10));
  assert.deepEqual(rows.map((r) => [r.score, r.status]), [[35, 'scored'], [null, 'exempt'], [25, 'scored']]);
  const history = await as(HOMEROOM, async () => (await db.query(`select a.old_value::float8 o, a.new_value::float8 n, a.old_status os, a.new_status ns
    from score_audit a join scores s on s.id = a.score_id join assessments x on x.id = s.assessment_id
    where s.student_id = $1 and x.subject_id = $2 and x.month = 10 order by a.changed_at`, [S2, ids.MATH])).rows);
  assert.deepEqual(history.map((h) => [h.o, h.n, h.os, h.ns]), [[null, 40, 'scored', 'scored'], [40, null, 'scored', 'exempt']]);
});

test('a month with scores cannot be taken away; months are separate sheets', async () => {
  await refuses(setMonths(ADMIN, [11, 12, 1]), 'month_locked');
  await refuses(as(ADMIN, () => db.query(`insert into assessments (class_id, subject_id, term_id, type, month)
    values ($1, $2, $3, 'monthly', 2)`, [C1, ids.MATH, T1])), 'no_test');
  await setMonths(ADMIN, [10, 11, 12, 1], [4, 5]); // adding one is fine, and semester 2 waits for it
  assert.equal((await averages()).get(S1).terms[T2].average, null);
  await setMonths(ADMIN, [10, 11, 12, 1], [4]);
  assert.equal((await averages()).get(S1).terms[T2].average, '7.00');
});

test('who sees averages: admin and the homeroom teacher of the class only', async () => {
  assert.equal((await averages(ADMIN)).size, 3);
  assert.equal((await averages(HOMEROOM)).size, 3);
  assert.equal((await averages(MATH_T)).size, 0, 'a subject teacher sees nothing before publishing');
  assert.deepEqual(await as(MATH_T, async () => (await db.query('select * from period_averages($1)', [C1])).rows), []);
  for (const who of [OTHER_HOME, PARENT, KID]) {
    await assert.rejects(averages(who), (err) => ['forbidden', 'not_found'].includes(err.code));
    assert.deepEqual(await as(who, async () => (await db.query('select * from period_averages($1)', [C1])).rows), []);
  }
  for (const who of [PARENT, KID, OTHER_HOME]) await assert.rejects(call(who, 'GET', path('MATH', T1, 10)), (err) => ['forbidden', 'not_found'].includes(err.code));
  const list = async (who) => (await call(who, 'GET', '/scores/classes')).map((c) => [c.name, c.has_results]);
  assert.deepEqual([await list(MATH_T), await list(HOMEROOM)], [[['1A', false]], [['1A', true]]]);
});

test('child subjects: the parent does not count twice', async () => {
  const counted = async () => (await db.query('select subject_id from average_subjects($1)', [C7])).rows.map((r) => r.subject_id);
  const before = await counted();
  assert.ok(before.includes(ids.SCI) && !before.includes(ids.PHY));
  await db.query('insert into class_teachers (class_id, subject_id, teacher_id) values ($1, $2, $3)', [C7, ids.PHY, MATH_T]);
  const later = await counted();
  assert.ok(!later.includes(ids.SCI) && later.includes(ids.PHY) && later.length === before.length);
});
