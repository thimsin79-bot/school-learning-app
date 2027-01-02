// The record of students who finished Grade 12, on PGlite as role app_api with RLS on.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createDb, refuses, refusesRows, users } from './helpers/database.mjs';

const user = (n) => `00000000-0000-0000-0000-00000000000${n}`;
const row = (n) => `10000000-0000-0000-0000-0000000000${n}`;
const [ADMIN, TEACHER, PARENT, KID] = [1, 2, 3, 4].map(user);
const [YEAR, NEXT, C11, C12, C12B, NEXT12, S1, S2, S3, S11] = [11, 12, 13, 14, 15, 16, 21, 22, 23, 24].map(row);
const db = await createDb();
const { call, sql } = users(() => db);
after(() => db.close());
await db.exec(`
  insert into neon_auth."user" (id, email, name, role) values
    ('${ADMIN}', '1', 'Admin', 'admin'), ('${TEACHER}', '2', 'Teacher', 'teacher'), ('${PARENT}', '3', 'Parent', 'parent'), ('${KID}', '4', 'Kid', 'student');
  insert into teacher_stages (teacher_id, stage_id) select '${TEACHER}', id from stages;
  insert into academic_years (id, name, start_date, end_date, is_current) values
    ('${YEAR}', 'old', '2024-10-01', '2025-08-31', true), ('${NEXT}', 'new', '2025-10-01', '2026-08-31', false);
  insert into classes (id, academic_year_id, level_id, track_id, name, homeroom_teacher_id)
    select c.id::uuid, c.y::uuid, l.id, t.id, c.name, '${TEACHER}' from levels l, tracks t,
      (values ('${C11}', '${YEAR}', '11A', 'G11'), ('${C12}', '${YEAR}', '12A', 'G12'), ('${C12B}', '${YEAR}', '12B', 'G12'), ('${NEXT12}', '${NEXT}', '12A', 'G12')) c(id, y, name, level)
    where l.code = c.level and t.code = 'SCIENCE';
  insert into students (id, student_code, full_name_km, auth_user_id) values
    ('${S1}', 'A', 'ក', '${KID}'), ('${S2}', 'B', 'ខ', null), ('${S3}', 'C', 'គ', null), ('${S11}', 'D', 'ឃ', null);
  insert into student_guardians (student_id, parent_user_id) values ('${S1}', '${PARENT}');
  insert into enrollments (student_id, class_id, academic_year_id, start_date) select s::uuid, c::uuid, '${YEAR}', '2024-10-01'
    from (values ('${S1}', '${C12}'), ('${S2}', '${C12}'), ('${S3}', '${C12}'), ('${S11}', '${C11}')) x(s, c);`);

const list = (who = ADMIN, year = YEAR) => call(who, 'GET', `/years/${year}/graduates`);
const finish = (ids, { klass = C12, day = '2025-08-31', who = ADMIN } = {}) => call(who, 'POST', `/classes/${klass}/graduates`, { finished_on: day, student_ids: ids });
const count = async () => (await db.query('select count(*)::int as n from graduates')).rows[0].n;
const oldData = async () => (await db.query(`select (select json_agg(e order by e.id) from enrollments e) as e, (select json_agg(s order by s.id) from students s) as s`)).rows[0];

test('only the admin may see, record or delete it, also in the database itself', async () => {
  for (const who of [TEACHER, PARENT, KID]) {
    await refuses(list(who), 'forbidden');
    await refuses(finish([S1], { who }), 'forbidden');
    await refuses(sql(who, `insert into graduates (student_id, class_id, finished_on) values ($1, $2, '2025-08-31')`, [S1, C12]), 'forbidden');
  }
  assert.equal(await count(), 0);
});

test('wrong requests save nothing', async () => {
  await refuses(finish([]), 'missing');
  await refuses(finish([S1, S1]), 'invalid');
  await refuses(finish([S1], { day: '' }), 'missing');
  await refuses(finish([S1], { day: '2024-09-30' }), 'finish_date');
  await refuses(finish([S1], { day: '2099-01-01' }), 'finish_date');
  await refuses(finish([S11], { klass: C11 }), 'wrong_level');
  await refuses(finish([S1, S11]), 'not_in_class');
  await refuses(finish([S1], { klass: C12B }), 'not_in_class');
  assert.equal(await count(), 0);
});

test('students are recorded, and their class and details stay the same', async () => {
  const before = await oldData();
  assert.deepEqual((await list()).map((s) => [s.student_code, s.class_name, s.record_id]), [['A', '12A', null], ['B', '12A', null], ['C', '12A', null]]);
  assert.deepEqual(await finish([S1, S2]), { saved: 2 });
  assert.deepEqual((await list()).map((s) => s.finished_on), ['2025-08-31', '2025-08-31', null]);
  assert.deepEqual(await oldData(), before);
  await refusesRows(finish([S3, S1]), 'already_finished', [S1]);
  assert.equal(await count(), 2, 'all or nothing');
  for (const who of [TEACHER, PARENT, KID]) assert.deepEqual(await sql(who, 'select * from graduates'), []);
});

test('who finished is not moved to the next year, and who is there has not finished', async () => {
  const move = (id) => call(ADMIN, 'POST', `/classes/${C12}/promotion`, { year_id: NEXT, moves: [{ student_id: id, class_id: NEXT12 }] });
  await refusesRows(move(S1), 'already_finished', [S1]);
  assert.equal((await call(ADMIN, 'GET', `/classes/${C12}/promotion/${NEXT}`)).students[0].finished_on, '2025-08-31');
  await move(S3);
  await refusesRows(finish([S3]), 'already_placed', [S3]);
  assert.equal((await list()).find((s) => s.id === S3).placed_in, '12A');
});

test('a record protects the student, and can be deleted', async () => {
  const { record_id: record } = (await list())[0];
  await assert.rejects(call(ADMIN, 'DELETE', `/students/${S1}`), (err) => err.code === 'in_use' && err.used_by === 'graduates');
  await db.query(`update enrollments set status = 'left', end_date = '2025-08-31' where student_id = $1`, [S1]);
  assert.equal((await list())[0].record_id, record, 'still in the list after leaving the class');
  for (const who of [TEACHER, PARENT, KID]) await refuses(call(who, 'DELETE', `/graduates/${record}`), 'forbidden');
  await call(ADMIN, 'DELETE', `/graduates/${record}`);
  assert.equal(await count(), 1);
});
