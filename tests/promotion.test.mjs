// Moving students to the next year, on PGlite as role app_api with RLS on.
// The most important check: nothing of the old year changes.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createDb, refuses, refusesRows, users } from './helpers/database.mjs';

const user = (n) => `00000000-0000-0000-0000-00000000000${n}`;
const row = (n) => `10000000-0000-0000-0000-0000000000${String(n).padStart(2, '0')}`;
const [ADMIN, TEACHER, PARENT, KID] = [1, 2, 3, 4].map(user);
const [OLD, NEW, C1, C12, TERM, SHEET] = [1, 2, 3, 4, 5, 6].map(row);
const [S1, S2, S3, S12] = [21, 22, 23, 24].map(row);
let db;
const { call } = users(() => db);
const OLD_TABLES = {
  classes: `academic_year_id = '${OLD}'`, enrollments: `academic_year_id = '${OLD}'`, scores: 'true', assessments: 'true',
  attendance: 'true', class_teachers: 'true', students: 'true',
};
async function oldYear() {
  const found = {};
  for (const [table, where] of Object.entries(OLD_TABLES)) {
    found[table] = (await db.query(`select to_jsonb(x) as r from public.${table} x where ${where} order by id`)).rows;
  }
  return found;
}

before(async () => {
  db = await createDb();
  const find = async (table, code) => (await db.query(`select id from ${table} where code = $1`, [code])).rows[0].id;
  const [g1, g12, common, science, math] = [await find('levels', 'G1'), await find('levels', 'G12'),
    await find('tracks', 'COMMON'), await find('tracks', 'SCIENCE'), await find('subjects', 'MATH')];
  await db.exec(`
    insert into neon_auth."user" (id, email, name, role) values
      ('${ADMIN}', '1', 'Admin', 'admin'), ('${TEACHER}', '2', 'Teacher', 'teacher'), ('${PARENT}', '3', 'Parent', 'parent'), ('${KID}', '4', 'Kid', 'student');
    insert into teacher_stages (teacher_id, stage_id) select '${TEACHER}', id from stages;
    insert into academic_years (id, name, start_date, end_date, is_current) values
      ('${OLD}', 'old', '2030-10-01', '2031-08-31', true), ('${NEW}', 'new', '2031-10-01', '2032-08-31', false);
    insert into terms (id, academic_year_id, semester, start_date, end_date) values ('${TERM}', '${OLD}', 1, '2030-10-01', '2031-02-28');
    insert into level_subjects (academic_year_id, level_id, track_id, subject_id, hours_per_week) values ('${OLD}', '${g1}', '${common}', '${math}', 7);
    insert into classes (id, academic_year_id, level_id, track_id, name, homeroom_teacher_id) values
      ('${C1}', '${OLD}', '${g1}', '${common}', '1A', '${TEACHER}'), ('${C12}', '${OLD}', '${g12}', '${science}', '12A', null);
    insert into class_teachers (class_id, subject_id, teacher_id) values ('${C1}', '${math}', '${TEACHER}');
    insert into students (id, student_code, full_name_km, auth_user_id) values
      ('${S1}', 'A', 'ក', '${KID}'), ('${S2}', 'B', 'ខ', null), ('${S3}', 'C', 'គ', null), ('${S12}', 'D', 'ឃ', null);
    insert into enrollments (student_id, class_id, academic_year_id) values
      ('${S1}', '${C1}', '${OLD}'), ('${S2}', '${C1}', '${OLD}'), ('${S3}', '${C1}', '${OLD}'), ('${S12}', '${C12}', '${OLD}');
    insert into assessments (id, class_id, academic_year_id, term_id, subject_id, type, max_score) values
      ('${SHEET}', '${C1}', '${OLD}', '${TERM}', '${math}', 'semester_exam', 10);
    insert into scores (assessment_id, student_id, score) values ('${SHEET}', '${S1}', 8), ('${SHEET}', '${S2}', 3);`);
});
after(() => db?.close());

const see = (klass = C1, year = NEW, who = ADMIN) => call(who, 'GET', `/classes/${klass}/promotion/${year}`);
const move = (moves, { klass = C1, year = NEW, who = ADMIN } = {}) => call(who, 'POST', `/classes/${klass}/promotion`,
  { year_id: year, moves: moves.map(([student_id, class_id]) => ({ student_id, class_id })) });
const newClasses = async () => Object.fromEntries((await call(ADMIN, 'GET', `/years/${NEW}/classes`)).map((c) => [c.name, c]));
let before2;

test('only the admin may see or do it', async () => {
  for (const who of [TEACHER, PARENT, KID]) {
    await refuses(see(C1, NEW, who), 'forbidden');
    await refuses(move([[S1, C1]], { who }), 'forbidden');
    await refuses(call(who, 'POST', `/years/${NEW}/classes`, { from_year_id: OLD }), 'forbidden');
  }
});

test('the classes of the old year are opened in the new one, once, without teachers', async () => {
  before2 = await oldYear();
  assert.deepEqual(await call(ADMIN, 'POST', `/years/${NEW}/classes`, { from_year_id: OLD }), { added: 2 });
  assert.deepEqual(await call(ADMIN, 'POST', `/years/${NEW}/classes`, { from_year_id: OLD }), { added: 0 });
  const made = await newClasses();
  assert.deepEqual(Object.keys(made), ['1A', '12A']);
  assert.ok(Object.values(made).every((c) => c.homeroom_teacher_id === null && c.students === 0));
  const two = (await db.query(`select id from levels where code = 'G2'`)).rows[0].id;
  await call(ADMIN, 'POST', '/classes', { academic_year_id: NEW, level_id: two, track_id: made['1A'].track_id, name: '2A' });
});

test('wrong requests change nothing', async () => {
  const made = await newClasses();
  await refuses(see(C1, OLD), 'year_not_later');
  await refuses(move([]), 'missing');
  await refuses(move([[S1, made['2A'].id], [S1, made['2A'].id]]), 'invalid');
  await refuses(move([[S1, made['12A'].id]]), 'wrong_level');
  await refuses(move([[S1, C1]]), 'wrong_level'); // a class of the old year
  await refusesRows(move([[S1, made['2A'].id], [S12, made['2A'].id]]), 'not_in_class', [S12]);
  await refuses(move([[S12, made['2A'].id]], { klass: C12 }), 'wrong_level'); // nothing is above grade 12
  assert.equal((await db.query(`select count(*)::int as n from enrollments where academic_year_id = '${NEW}'`)).rows[0].n, 0);
});

test('students go up or repeat, and the old year stays exactly the same', async () => {
  const made = await newClasses();
  assert.deepEqual(await move([[S1, made['2A'].id], [S2, made['1A'].id]]), { saved: 2 });
  const { students } = await see();
  assert.deepEqual(students.map((s) => [s.student_code, s.placed_in]), [['A', '2A'], ['B', '1A'], ['C', null]]);
  assert.deepEqual(await oldYear(), before2);
  const starts = (await db.query(`select distinct start_date::text as d from enrollments where academic_year_id = '${NEW}'`)).rows;
  assert.deepEqual(starts, [{ d: '2031-10-01' }]);
  // Both years show the student in the right class.
  const classOf = async (year) => (await call(ADMIN, 'GET', `/years/${year}/students`)).find((s) => s.id === S1).class_id;
  assert.deepEqual([await classOf(OLD), await classOf(NEW)], [C1, made['2A'].id]);
});

test('a student is moved once; one who was taken out again may be moved again', async () => {
  const made = await newClasses();
  await refusesRows(move([[S3, made['2A'].id], [S1, made['2A'].id]]), 'already_placed', [S1]);
  assert.equal((await see()).students.find((s) => s.id === S3).placed_in, null); // all or nothing
  await db.query(`update enrollments set status = 'left', end_date = start_date where student_id = $1 and academic_year_id = $2`, [S1, NEW]);
  assert.deepEqual(await move([[S1, made['2A'].id]]), { saved: 1 });
  assert.deepEqual(await oldYear(), before2);
});

test('the old scores can still be read after the new year becomes the current one', async () => {
  await db.exec(`update academic_years set is_current = false; update academic_years set is_current = true where id = '${NEW}';`);
  const { lines } = await call(ADMIN, 'GET', `/classes/${C1}/results`);
  assert.equal(lines.find((l) => l.student_id === S1 && l.kind === 'exam').average, '8.00');
});
