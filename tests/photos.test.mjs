// The photo of a student: who may read, change and remove it. Real API handlers on PGlite, RLS on.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readModel, runModel } from '../src/shared/person.js';
import { createDb, refuses, users } from './helpers/database.mjs';

const user = (n) => `00000000-0000-0000-0000-00000000000${n}`;
const row = (n) => `10000000-0000-0000-0000-0000000000${String(n).padStart(2, '0')}`;
const [ADMIN, HOME_T, MATH_T, OTHER_T, PARENT, KID] = [1, 2, 3, 4, 5, 6].map(user);
const [YEAR, C1, C2, S1, S_OTHER] = [1, 4, 5, 21, 23].map(row);
const RED = 'data:image/jpeg;base64,AAAA';
const BLUE = 'data:image/png;base64,BBBB';
let db;
const { call, sql } = users(() => db);

before(async () => {
  db = await createDb();
  await db.exec(`
    insert into neon_auth."user" (id, email, name, role) values ('${ADMIN}', '1', 'Admin', 'admin'), ('${HOME_T}', '2', 'Home', 'teacher'),
      ('${MATH_T}', '3', 'Math', 'teacher'), ('${OTHER_T}', '4', 'Other', 'teacher'), ('${PARENT}', '5', 'Parent', 'parent'), ('${KID}', '6', 'Kid', 'student');
    insert into teacher_stages (teacher_id, stage_id) select u.id, s.id from neon_auth."user" u, stages s where u.role = 'teacher';
    insert into academic_years (id, name, start_date, end_date, is_current) values ('${YEAR}', 'now', '2025-10-01', '2026-08-31', true);
    insert into level_subjects (academic_year_id, level_id, track_id, subject_id, hours_per_week)
      select '${YEAR}', level_id, track_id, subject_id, hours_per_week from level_subjects where academic_year_id is null;
    insert into classes (id, academic_year_id, level_id, track_id, name, homeroom_teacher_id)
      select v.id::uuid, '${YEAR}', l.id, t.id, v.name, v.teacher::uuid from levels l, tracks t,
        (values ('${C1}', '1A', '${HOME_T}'), ('${C2}', '1B', '${OTHER_T}')) v (id, name, teacher) where l.code = 'G1' and t.code = 'COMMON';
    insert into class_teachers (class_id, subject_id, teacher_id) select '${C1}', id, '${MATH_T}' from subjects where code = 'MATH';
    insert into students (id, student_code, full_name_km, auth_user_id) values ('${S1}', 'A', 'ក', '${KID}'), ('${S_OTHER}', 'C', 'គ', null);
    insert into student_guardians (student_id, parent_user_id) values ('${S1}', '${PARENT}');
    insert into enrollments (student_id, class_id, academic_year_id) values ('${S1}', '${C1}', '${YEAR}'), ('${S_OTHER}', '${C2}', '${YEAR}');`);
});
after(() => db?.close());

const base = { full_name_km: 'តេស្ត', sex: 'F', birth_date: '2019-11-05' };
const photo = async (who, id = S1) => (await call(who, 'GET', `/students/${id}/photo`)).photo;
const byAdmin = (body) => call(ADMIN, 'PUT', `/students/${S1}`, { ...base, student_code: 'A', auth_user_id: KID, academic_year_id: YEAR, class_id: C1, ...body });
const byTeacher = (body, who = HOME_T, klass = C1, id = S1) => call(who, 'PUT', `/classes/${klass}/students/${id}`, { ...base, ...body });

test('admin and homeroom teacher add, change, keep and remove a photo', async () => {
  assert.equal(await photo(ADMIN), null);
  await byAdmin({ photo: RED });
  assert.equal(await photo(HOME_T), RED);
  await byTeacher({ photo: BLUE });
  assert.equal(await photo(ADMIN), BLUE);
  await byTeacher({});
  await byAdmin({});
  assert.equal(await photo(ADMIN), BLUE, 'a form without a photo changes nothing');
  await byTeacher({ photo: '' });
  assert.equal(await photo(ADMIN), null);
});

test('a new student may come with a photo', async () => {
  const mine = await call(HOME_T, 'POST', `/classes/${C1}/students`, { ...base, student_code: 'N1', photo: RED });
  assert.equal(await photo(HOME_T, mine.id), RED);
  const other = await call(ADMIN, 'POST', '/students', { ...base, student_code: 'N2', photo: BLUE });
  assert.equal(await photo(ADMIN, other.id), BLUE);
  assert.equal(await photo(HOME_T, other.id), null, 'not in the class');
  await call(ADMIN, 'DELETE', `/students/${other.id}`);
  assert.equal((await db.query('select 1 from student_photos where student_id = $1', [other.id])).rows.length, 0);
});

test('nobody else reads or writes it', async () => {
  await byAdmin({ photo: RED });
  for (const who of [MATH_T, OTHER_T, PARENT, KID, null]) {
    assert.equal(await photo(who), null);
    assert.equal((await sql(who, 'select 1 from student_photos')).length, 0);
    await refuses(sql(who, 'insert into student_photos (student_id, photo) values ($1, $2)', [S1, BLUE]), 'forbidden');
    await sql(who, 'update student_photos set photo = $1', [BLUE]);
    await sql(who, 'delete from student_photos');
    await assert.rejects(byTeacher({ photo: BLUE }, who));
  }
  await assert.rejects(byTeacher({ photo: BLUE }, HOME_T, C2, S_OTHER));
  await refuses(sql(HOME_T, 'insert into student_photos (student_id, photo) values ($1, $2)', [S_OTHER, BLUE]), 'forbidden');
  assert.equal(await photo(ADMIN), RED);
});

test('only a small PNG or JPEG, and a refused photo changes nothing', async () => {
  for (const bad of ['x', 5, 'data:image/svg+xml;base64,AAAA', `data:image/jpeg;base64,${'A'.repeat(150_000)}`]) {
    await refuses(byAdmin({ full_name_km: 'ខុស', photo: bad }), 'bad_picture');
    await refuses(byTeacher({ full_name_km: 'ខុស', photo: bad }), 'bad_picture');
  }
  assert.equal(await photo(ADMIN), RED);
  assert.equal((await db.query('select full_name_km from students where id = $1', [S1])).rows[0].full_name_km, 'តេស្ត');
});

test('the lists carry no photos', async () => {
  for (const list of [await call(ADMIN, 'GET', `/years/${YEAR}/students`), await call(HOME_T, 'GET', '/students')]) {
    assert.ok(!JSON.stringify(list).includes('base64'));
  }
});

test('the network file is whole and answers from 0 to 1', () => {
  const file = readFileSync(new URL('../src/vendor/person.bin', import.meta.url));
  const model = readModel(file.buffer.slice(file.byteOffset, file.byteOffset + file.length));
  const answer = runModel(model, new Float32Array(model.size ** 2 * 3).fill(0.5));
  assert.equal(answer.length, model.size ** 2);
  assert.ok(answer.every((v) => v >= 0 && v <= 1));
  assert.ok(answer.reduce((a, b) => a + b) / answer.length < 0.3, 'nobody in an empty picture');
});
