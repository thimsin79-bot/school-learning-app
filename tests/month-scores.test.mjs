// Monthly scores of all subjects at once: the real API handlers on PGlite with RLS on.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createDb, refuses, refusesRows, users } from './helpers/database.mjs';

const user = (n) => `00000000-0000-0000-0000-00000000000${n}`;
const row = (n) => `10000000-0000-0000-0000-0000000000${String(n).padStart(2, '0')}`;
const [ADMIN, MATH_T, KHM_T, HOMEROOM, PARENT, KID, BOTH] = [1, 2, 3, 4, 5, 6, 7].map(user);
const [YEAR, OLD_YEAR, C7, CK, C_OLD, T1, T2, T_OLD] = [1, 2, 3, 4, 5, 6, 7, 8].map(row);
const [S1, S2, S3, S_LEFT, S_K] = [21, 22, 23, 24, 25].map(row);
let db;
const { call } = users(() => db);
let ids;

before(async () => {
  db = await createDb();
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
    insert into terms (id, academic_year_id, semester, start_date, end_date, test_months) values
      ('${T1}', '${YEAR}', 1, '2030-01-01', '2030-06-30', '{2,3}'), ('${T2}', '${YEAR}', 2, '2030-07-01', '2030-12-31', '{8}'),
      ('${T_OLD}', '${OLD_YEAR}', 1, '2029-01-01', '2029-06-30', '{2}');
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

const path = (month = 2, klass = C7, term = T1) => `/classes/${klass}/month-scores/${term}/${month}`;
const read = (who, ...where) => call(who, 'GET', path(...where));
const mark = (student_id, subject_id, score, more = {}) => ({ student_id, subject_id, score, status: 'scored', seen: null, ...more });
const put = (who, scores, more = {}) => call(who, 'PUT', path(), { scores, ...more });
const count = async () => (await db.query('select count(*)::int as n from scores')).rows[0].n;

test('who sees what: homeroom and admin all subjects, a teacher only their own, others nothing', async () => {
  const math = await read(MATH_T);
  assert.deepEqual([math.subjects.map((s) => [s.name_en, s.can_edit]), math.results], [[['Mathematics', true]], null]);
  for (const who of [HOMEROOM, ADMIN]) {
    const all = await read(who);
    assert.ok(all.subjects.length > 8 && all.subjects.every((s) => s.can_edit));
    assert.deepEqual(all.students.map((s) => s.student_code), ['A', 'B', 'C'], 'not the one who left');
    assert.equal(all.results.length, 3);
  }
  for (const who of [PARENT, KID]) await refuses(read(who), 403, 'forbidden');
  await refuses(read(HOMEROOM, 4), 400, 'no_test');
  await refuses(read(HOMEROOM, 2, C7, T_OLD), 404, 'not_found');
});

test('several subjects are saved together, or none; wrong boxes are named', async () => {
  await refusesRows(put(HOMEROOM, [mark(S1, ids.khm, 7), mark(S1, ids.math, 11)]), 'bad_score', [`${S1}|${ids.math}`]);
  await refuses(put(MATH_T, [mark(S1, ids.math, 5), mark(S1, ids.khm, 5)]), 403, 'forbidden');
  await refuses(put(KID, [mark(S1, ids.math, 10)]), 403, 'forbidden');
  await refuses(put(HOMEROOM, []), 400, 'invalid');
  await refuses(put(HOMEROOM, [{ student_id: S1, subject_id: 'x', score: 1 }]), 400, 'invalid');
  await refuses(put(HOMEROOM, [null]), 400, 'invalid');
  assert.equal(await count(), 0);
  await put(HOMEROOM, [mark(S1, ids.khm, 7.5), mark(S1, ids.math, 0), mark(S2, ids.math, null, { status: 'absent' })]);
  const { scores, results } = await read(HOMEROOM);
  assert.deepEqual(scores.map((s) => [s.score, s.status]).sort(), [[0, 'scored'], [7.5, 'scored'], [null, 'absent']].sort());
  assert.ok(results.every((r) => r.rank === null && r.missing > 0), 'no rank while scores are missing');
  assert.deepEqual((await read(MATH_T)).scores.length, 2, 'the math teacher sees the math scores');
  await refusesRows(put(MATH_T, [mark(S1, ids.math, 9)]), 'score_conflict', [`${S1}|${ids.math}`]);
  assert.deepEqual((await read(HOMEROOM, 3)).scores, [], 'the next month is separate');
});

test('ranks: equal averages share a place; the same after locking; then a reason is needed', async () => {
  const before = await read(HOMEROOM);
  const seen = new Map(before.scores.map((s) => [`${s.student_id}|${s.subject_id}`, s.seen]));
  const points = { [S1]: 8, [S2]: 8, [S3]: 6 };
  await put(HOMEROOM, before.subjects.flatMap((x) => before.students.map((s) => mark(s.id, x.id, points[s.id], { seen: seen.get(`${s.id}|${x.id}`) ?? null }))));
  const places = async (who) => (await read(who)).results?.map((r) => [r.student_id, r.average, r.rank]).sort() ?? null;
  const wanted = [[S1, '8.00', 1], [S2, '8.00', 1], [S3, '6.00', 3]];
  assert.deepEqual(await places(HOMEROOM), wanted);
  const status = (value) => call(ADMIN, 'PUT', `/classes/${C7}/results`, { kind: 'month', term_id: T1, month: 2, status: value });
  await status('locked');
  assert.deepEqual([await places(HOMEROOM), await places(MATH_T)], [wanted, null]);
  const locked = await read(HOMEROOM);
  assert.ok(locked.locked && locked.subjects.every((s) => !s.can_edit));
  const old = locked.scores.find((s) => s.student_id === S3 && s.subject_id === ids.math);
  await refuses(put(HOMEROOM, [mark(S3, ids.math, 7, { seen: old.seen })]), 409, 'results_locked');
  await refuses(put(ADMIN, [mark(S3, ids.math, 7, { seen: old.seen })]), 400, 'reason_missing');
  await put(ADMIN, [mark(S3, ids.math, 7, { seen: old.seen })], { reason: 'typing mistake' });
  assert.notEqual((await places(HOMEROOM))[2][1], '6.00', 'the saved average follows');
  await status('published');
  assert.equal((await places(MATH_T)).length, 3, 'a teacher of the class sees the published ranking');
});

test('semester and year: each subject and the average follow the same steps; kindergarten too', async () => {
  const table = (who, ...where) => call(who, 'GET', ['', 'classes', CK, 'month-scores', ...where].join('/'));
  const fill = async (score, ...where) => call(HOMEROOM, 'PUT', ['', 'classes', CK, 'month-scores', ...where].join('/'),
    { scores: (await table(HOMEROOM, ...where)).subjects.map((x) => mark(S_K, x.id, score)) });
  const line = async (...where) => {
    const { kind, results: [r], subject_results: own } = await table(HOMEROOM, ...where);
    return [kind, r.average, r.grade, r.rank, [...new Set(own.map((x) => `${x.points} ${x.grade} ${x.pass}`))]];
  };
  // BUILD-APP.md section 6: months 7 and 8 give 7.50; exam 8.50 gives 8.00; with 7.00 the year is 7.50.
  await fill(7, T1, 2);
  await fill(8, T1, 3);
  assert.deepEqual(await line(T1, 3), ['month', '8.00', 'B', 1, ['8 B true']]);
  assert.deepEqual(await line(T1), ['semester', null, null, null, []], 'nothing before the exam');
  await fill(8.5, T1);
  assert.deepEqual(await line(T1), ['semester', '8.00', 'B', 1, ['8 B true']]);
  const parts = (await table(HOMEROOM, T1)).parts.map((p) => `${p.kind} ${p.month ?? ''} ${p.average}`).sort();
  assert.deepEqual(parts, ['exam  8.50', 'month 2 7.00', 'month 3 8.00', 'monthly  7.50']);
  assert.equal((await line())[1], null, 'no year without semester 2');
  await fill(7, T2, 8);
  await fill(7, T2);
  assert.deepEqual(await line(), ['year', '7.50', 'C', 1, ['7.5 C true']]);
  const year = await table(ADMIN);
  assert.deepEqual([year.scores, year.subjects.some((s) => s.can_edit), year.results[0].pass, year.parts.length], [[], false, true, 2]);
  await refuses(call(ADMIN, 'PUT', `/classes/${CK}/month-scores/${T1}`, { scores: [mark(S_K, ids.math, 5)] }), 'no_scores');
  for (const who of [PARENT, KID]) await refuses(table(who), 'forbidden', 'not_found');
  await refuses(table(ADMIN, T_OLD), 'not_found');
});

test('a subject teacher gets the semester result of the own subject only', async () => {
  const mine = await call(MATH_T, 'GET', `/classes/${C7}/month-scores/${T1}`);
  assert.deepEqual([mine.subjects.length, mine.results, mine.parts], [1, null, []]);
});

test('exempt and absent: left out, or counted as 0 as the year says', async () => {
  const subject = (await read(ADMIN, 8, CK, T2)).subjects[0].id;
  const where = `/classes/${CK}/month-scores/${T2}/8`;
  const own = async () => (await call(ADMIN, 'GET', where)).subject_results.find((x) => x.subject_id === subject)?.points ?? null;
  const set = async (status) => {
    const { seen } = (await call(ADMIN, 'GET', where)).scores.find((s) => s.subject_id === subject);
    await call(ADMIN, 'PUT', where, { scores: [mark(S_K, subject, null, { status, seen })] });
  };
  await set('exempt');
  assert.equal(await own(), null);
  await set('absent');
  assert.equal(await own(), 0);
  // The average of the class agrees: 4 subjects with 7 and one 0.
  assert.equal((await call(ADMIN, 'GET', where)).results[0].average, '5.60');
});

test('the rank in each subject: shared when equal, none while a score is missing, exempt left out', async () => {
  const where = `/classes/${C7}/month-scores/${T1}/3`; // month 3 has no scores yet
  const ranks = async (who = HOMEROOM) => (await call(who, 'GET', where)).subject_results.filter((r) => r.subject_id === ids.math)
    .map((r) => [r.student_id, r.rank, r.ranked]).sort();
  const set = async (marks) => {
    const now = (await call(ADMIN, 'GET', where)).scores;
    await call(MATH_T, 'PUT', where, { scores: marks.map(([id, score, status = 'scored']) => mark(id, ids.math, score,
      { status, seen: now.find((s) => s.student_id === id && s.subject_id === ids.math)?.seen ?? null })) });
  };
  await set([[S1, 9], [S2, 7]]);
  assert.deepEqual(await ranks(), [[S1, null, 2], [S2, null, 2]]);
  await set([[S3, 9]]);
  assert.deepEqual(await ranks(), [[S1, 1, 3], [S2, 3, 3], [S3, 1, 3]]);
  assert.deepEqual(await ranks(MATH_T), await ranks(), 'the teacher of the subject sees the same');
  await set([[S1, null, 'exempt']]);
  assert.deepEqual(await ranks(), [[S2, 2, 2], [S3, 1, 2]]);
  const year = await call(HOMEROOM, 'GET', `/classes/${CK}/month-scores`);
  assert.ok(year.subject_results.every((r) => r.rank === 1 && r.ranked === 1), 'also for the year, and kindergarten');
});
