// Printed lists and report cards: the data behind them, and who may read it.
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
const report = (who, rest = '', klass = C1) => call(who, 'GET', `/classes/${klass}/report${rest}`);
const enter = (code, test, scores) => call(ADMIN, 'PUT', `/classes/${C1}/scores/${subject[code]}/${test}`, { scores });
const attend = (date, status) => call(HOME_T, 'PUT', `/classes/${C1}/attendance/${date}`, { rows: [{ student_id: S1, status }] });

test('report: names, and only the subjects that count, most hours first', async () => {
  const r = await report(HOME_T);
  assert.deepEqual([r.year_name, r.class_name, r.teacher_name], ['past days', '1A', 'Home']);
  assert.deepEqual(r.subjects.map((s) => [s.id, s.max_score]), [[subject.KHM, 10], [subject.MATH, 20]]);
  assert.deepEqual([r.students.length, r.scores, r.attendance], [2, [], []]);
});

test('report: each level has its own subjects, in the order of its load', async () => {
  const order = async (code, track = 'COMMON') => (await db.query(`select string_agg(s.code || ls.hours_per_week, ' ' order by ls.hours_per_week desc, subject_order(s.code)) as x
    from level_subjects ls join subjects s on s.id = ls.subject_id join levels l on l.id = ls.level_id join tracks t on t.id = ls.track_id
    where ls.academic_year_id is null and l.code = $1 and t.code = $2`, [code, track])).rows[0].x;
  assert.equal(await order('K1'), 'SOC14 PSY6 KHM4 PMATH3 SCI3');
  assert.equal(await order('G1'), 'KHM11 MATH7 SCI3 SOC3 FL2 PE2 ART1 HEALTH1');
  assert.equal(await order('G4'), 'KHM9 MATH6 SCI3 SOC3 FL2 PE2 LIFE2 ICT1 ART1 HEALTH1');
  assert.equal(await order('G7'), 'KHM7 MATH7 SOC7 SCI6 FL6 ICT2 PE2 ART1 HEALTH1 LIFE1');
  assert.equal(await order('G10', 'SCIENCE'), 'MATH6 FL6 KHM_LIT5 PHY4 CHEM3 BIO3 EARTH2 HIST2 GEO2 CIVIC2 PE2 HOME1 ICT1 HEALTH1');
  assert.equal(await order('G10', 'SOCIAL'), 'KHM_LIT6 FL6 MATH5 HIST4 GEO3 CIVIC3 PHY2 CHEM2 BIO2 EARTH2 PE2 HOME1 ICT1 HEALTH1');
});

test('report: lower secondary child subjects share the hours of their parent', async () => {
  const [klass, seven] = [row(6), (await db.query(`select id from levels where code = 'G7'`)).rows[0].id];
  await db.exec(`
    insert into level_subjects (academic_year_id, level_id, track_id, subject_id, hours_per_week)
      select '${YEAR}', level_id, track_id, subject_id, hours_per_week from level_subjects where academic_year_id is null and level_id = '${seven}';
    insert into classes (id, academic_year_id, level_id, track_id, name) select '${klass}', '${YEAR}', '${seven}', id, '7A' from tracks where code = 'COMMON';
    insert into class_teachers (class_id, subject_id, teacher_id) values ('${klass}', '${subject.CHEM}', '${MATH_T}'), ('${klass}', '${subject.PHY}', '${MATH_T}');`);
  const { subjects, stage_en: stage } = await report(ADMIN, '', klass);
  const codes = Object.fromEntries(Object.entries(subject).map(([code, id]) => [id, code]));
  assert.equal(stage, 'Lower Secondary');
  assert.equal(subjects.map((s) => `${codes[s.id]}${s.hours}`).join(' '), 'KHM7 MATH7 SOC7 PHY6 CHEM6 FL6 ICT2 PE2 ART1 HEALTH1 LIFE1');
  assert.deepEqual(subjects.filter((s) => s.hours_of === subject.SCI).map((s) => codes[s.id]), ['PHY', 'CHEM']);
});

test('report: a month, the exam and the year are separate; the scores give the average', async () => {
  await enter('MATH', `${T1}/10`, [{ student_id: S1, score: 15 }, { student_id: S2, score: null, status: 'absent' }]);
  await enter('KHM', `${T1}/10`, [{ student_id: S1, score: 9 }]);
  await enter('MATH', T1, [{ student_id: S1, score: 4 }]);
  const { scores, subjects } = await report(HOME_T, `/${T1}/10`);
  assert.equal(scores.length, 3);
  assert.equal(scores.find((s) => s.student_id === S2).status, 'absent');
  const total = subjects.reduce((sum, x) => sum + scores.find((s) => s.student_id === S1 && s.subject_id === x.id).score * 10 / x.max_score, 0);
  const { lines } = await call(HOME_T, 'GET', `/classes/${C1}/results`);
  assert.equal((total / subjects.length).toFixed(2), lines.find((l) => l.kind === 'month' && l.month === 10 && l.student_id === S1).average);
  assert.deepEqual((await report(HOME_T, `/${T1}`)).scores.map((s) => s.score), [4]);
  assert.deepEqual((await report(HOME_T, `/${T2}/4`)).scores, []);
  await enter('MATH', T1, [{ student_id: S1, score: null, seen: (await call(ADMIN, 'GET', `/classes/${C1}/scores/${subject.MATH}/${T1}`)).rows[0].changed_at }]);
  assert.deepEqual((await report(HOME_T, `/${T1}`)).scores, [], 'a cleared score is not printed');
});

test('report: days absent of the month, the semester and the year', async () => {
  await attend('2025-10-06', 'absent');
  await attend('2025-11-03', 'permission');
  await attend('2026-04-06', 'late');
  const days = async (rest) => (await report(HOME_T, rest)).attendance.map((a) => [a.absent, a.permission, a.late]);
  assert.deepEqual(await days(`/${T1}/10`), [[1, 0, 0]]);
  assert.deepEqual(await days(`/${T1}`), [[1, 1, 0]]);
  assert.deepEqual(await days(''), [[1, 1, 1]]);
});

test('report: only the admin and the homeroom teacher', async () => {
  assert.equal((await report(ADMIN, '', C2)).teacher_name, null);
  for (const who of [MATH_T, PARENT, KID]) {
    await assert.rejects(report(who, `/${T1}/10`), (err) => err.code === 'forbidden');
  }
  await assert.rejects(report(HOME_T, '', C2), (err) => err.code === 'forbidden');
});

test('kindergarten: no number scores, but its homeroom teacher can print empty books', async () => {
  const klass = row(7);
  await db.exec(`
    insert into level_subjects (academic_year_id, level_id, track_id, subject_id, hours_per_week)
      select '${YEAR}', ls.level_id, ls.track_id, ls.subject_id, ls.hours_per_week from level_subjects ls join levels l on l.id = ls.level_id
      where ls.academic_year_id is null and l.code = 'K1';
    insert into classes (id, academic_year_id, level_id, track_id, name, homeroom_teacher_id)
      select '${klass}', '${YEAR}', l.id, t.id, 'K1A', '${HOME_T}' from levels l, tracks t where l.code = 'K1' and t.code = 'COMMON';
    insert into students (id, student_code, full_name_km) values ('${row(24)}', 'K', 'ឃ');
    insert into enrollments (student_id, class_id, academic_year_id) values ('${row(24)}', '${klass}', '${YEAR}');`);
  for (const who of [HOME_T, ADMIN]) {
    const found = (await call(who, 'GET', '/scores/classes')).find((c) => c.id === klass);
    assert.deepEqual([found.has_results, found.subjects, found.terms.length], [true, [], 2]);
    assert.equal((await call(who, 'GET', `/classes/${klass}/results`)).sees_drafts, true);
    const sheet = await report(who, `/${T1}/10`, klass);
    assert.deepEqual([sheet.class_name, sheet.subjects], ['K1A', []]);
    assert.equal((await call(who, 'GET', '/places')).filter((p) => p.level_id === found.level_id).length, 5);
    assert.deepEqual((await call(who, 'GET', '/students')).filter((s) => s.class_id === klass).map((s) => s.student_code), ['K']);
  }
  await assert.rejects(report(MATH_T, `/${T1}/10`, klass), (err) => err.code === 'forbidden');
});
