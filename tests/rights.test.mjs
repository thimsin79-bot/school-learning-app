// Teacher rights: stages, and the homeroom teacher who manages the class.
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
const [ADMIN, KINDER_T, PRIMARY_T, LOWER_T, PARENT, KID] = [1, 2, 3, 4, 5, 6].map(user);
const [YEAR, OLD, CK, C1, C1B, C7, C10, C_OLD] = [1, 2, 3, 4, 5, 6, 7, 8].map(row);
const [S1, S2] = [21, 22].map(row);
let db;
let stage;
let math;

before(async () => {
  db = await PGlite.create();
  await db.exec(`create schema neon_auth;
    create table neon_auth."user" (id uuid primary key, email text unique, name text,
      role text not null default 'user', banned boolean not null default false);`);
  const folder = join(root, 'supabase/migrations');
  for (const file of readdirSync(folder).sort()) await db.exec(readFileSync(join(folder, file), 'utf8'));
  await db.exec(readFileSync(join(root, 'supabase/seed.sql'), 'utf8'));
  const codes = async (table) => Object.fromEntries((await db.query(`select code, id from ${table}`)).rows.map((r) => [r.code, r.id]));
  const [level, track] = [await codes('levels'), await codes('tracks')];
  stage = await codes('stages');
  math = (await codes('subjects')).MATH;
  const klass = (id, year, code, name) => `('${id}', '${year}', '${level[code]}', '${track[code === 'G10' ? 'SCIENCE' : 'COMMON']}', '${name}')`;
  await db.exec(`
    insert into neon_auth."user" (id, email, name, role) values
      ('${ADMIN}', '1', 'Admin', 'admin'), ('${KINDER_T}', '2', 'Kinder', 'teacher'), ('${PRIMARY_T}', '3', 'Primary', 'teacher'),
      ('${LOWER_T}', '4', 'Lower', 'teacher'), ('${PARENT}', '5', 'Parent', 'parent'), ('${KID}', '6', 'Kid', 'student');
    insert into academic_years (id, name, start_date, end_date, is_current) values
      ('${YEAR}', 'now', '2030-10-01', '2031-08-31', true), ('${OLD}', 'before', '2020-10-01', '2021-08-31', false);
    insert into level_subjects (academic_year_id, level_id, track_id, subject_id, hours_per_week)
      select '${YEAR}', level_id, track_id, subject_id, hours_per_week from level_subjects where academic_year_id is null;
    insert into classes (id, academic_year_id, level_id, track_id, name) values
      ${[klass(CK, YEAR, 'K1', 'K1A'), klass(C1, YEAR, 'G1', '1A'), klass(C1B, YEAR, 'G1', '1B'), klass(C7, YEAR, 'G7', '7A'),
        klass(C10, YEAR, 'G10', '10A'), klass(C_OLD, OLD, 'G1', 'old')].join()};
    insert into students (id, student_code, full_name_km, auth_user_id) values ('${S1}', 'A', 'ក', '${KID}'), ('${S2}', 'B', 'ខ', null);
    insert into enrollments (student_id, class_id, academic_year_id) values ('${S1}', '${C1}', '${YEAR}'), ('${S2}', '${C1B}', '${YEAR}');`);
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
const refuses = (promise, code) => assert.rejects(promise, (err) => {
  assert.equal(err.code, code, err.message);
  return true;
});
const stages = (teacher, codes, who = ADMIN) => call(who, 'PUT', `/teachers/${teacher}/stages`, { stage_ids: codes.map((c) => stage[c]) });
const homeroom = (klass, teacher, name) => call(ADMIN, 'PUT', `/classes/${klass}`, { name, homeroom_teacher_id: teacher });
const subject = (klass, teacher) => call(ADMIN, 'PUT', `/classes/${klass}/teachers`, { subject_id: math, teacher_id: teacher });
const names = async (who) => (await call(who, 'GET', '/students')).map((s) => s.student_code);

test('stages: only an admin sets them, only for a teacher, at least one', async () => {
  await stages(KINDER_T, ['KINDERGARTEN']);
  await stages(PRIMARY_T, ['PRIMARY']);
  await stages(LOWER_T, ['LOWER_SEC', 'UPPER_SEC']);
  const { users } = await call(ADMIN, 'GET', '/setup');
  assert.deepEqual(users.find((u) => u.id === KINDER_T).stage_ids, [stage.KINDERGARTEN]);
  await refuses(stages(KINDER_T, []), 'stage_missing');
  await refuses(stages(PARENT, ['PRIMARY']), 'wrong_role');
  for (const who of [PRIMARY_T, PARENT, KID]) {
    await refuses(stages(PRIMARY_T, ['UPPER_SEC'], who), 'forbidden');
    await refuses(sql(who, 'select set_teacher_stages($1, $2::uuid[])', [PRIMARY_T, [stage.UPPER_SEC]]), 'forbidden');
    await refuses(sql(who, 'insert into teacher_stages (teacher_id, stage_id) values ($1, $2)', [PRIMARY_T, stage.UPPER_SEC]), 'forbidden');
  }
  assert.equal((await sql(PRIMARY_T, 'select 1 from teacher_stages')).length, 1, 'a teacher sees only their own');
});

test('a teacher can only be given classes of their stages', async () => {
  for (const [teacher, klass, name] of [[KINDER_T, C1, '1A'], [KINDER_T, C7, '7A'], [PRIMARY_T, CK, 'K1A'], [PRIMARY_T, C7, '7A'], [LOWER_T, C1, '1A']]) {
    await refuses(homeroom(klass, teacher, name), 'wrong_stage');
  }
  await refuses(subject(C7, PRIMARY_T), 'wrong_stage');
  await refuses(subject(C1, LOWER_T), 'wrong_stage');
  await homeroom(CK, KINDER_T, 'K1A');
  await homeroom(C1, PRIMARY_T, '1A');
  await subject(C7, LOWER_T);
  await subject(C10, LOWER_T); // two stages
  await refuses(stages(PRIMARY_T, ['LOWER_SEC']), 'stage_in_use');
  await refuses(stages(LOWER_T, ['LOWER_SEC']), 'stage_in_use');
  await stages(PRIMARY_T, ['PRIMARY', 'LOWER_SEC']);
  await stages(PRIMARY_T, ['PRIMARY']);
});

test('lessons and students: own classes only', async () => {
  const levels = async (who) => [...new Set((await call(who, 'GET', '/places')).map((p) => p.level_code))].join();
  const subjects = async (who) => new Set((await call(who, 'GET', '/places')).map((p) => p.subject_en)).size;
  assert.deepEqual([await levels(KINDER_T), await levels(PRIMARY_T), await levels(LOWER_T)], ['K1', 'G1', 'G7,G10']);
  assert.deepEqual([await subjects(KINDER_T), await subjects(PRIMARY_T), await subjects(LOWER_T)], [5, 8, 1]);
  assert.deepEqual([await names(KINDER_T), await names(PRIMARY_T), await names(LOWER_T)], [[], ['A'], []]);
});

test('homeroom: adds, changes and removes students of the class', async () => {
  const student = (extra) => ({ student_code: 'N-1', full_name_km: 'ថ្មី', full_name_en: 'New', sex: 'F', birth_date: '2020-02-03', ...extra });
  const { id } = await call(PRIMARY_T, 'POST', `/classes/${C1}/students`, student());
  assert.deepEqual(await names(PRIMARY_T), ['A', 'N-1']);
  await call(PRIMARY_T, 'PUT', `/classes/${C1}/students/${S1}`, { full_name_km: 'កែ', sex: 'M', student_code: 'HACK', auth_user_id: PARENT });
  const [one] = (await db.query('select student_code, full_name_km, sex, auth_user_id from students where id = $1', [S1])).rows;
  assert.deepEqual(one, { student_code: 'A', full_name_km: 'កែ', sex: 'M', auth_user_id: KID }, 'code and account stay');
  await refuses(call(PRIMARY_T, 'POST', `/classes/${C1}/students`, student({ student_code: 'B' })), 'duplicate'); // a student of 1B
  await refuses(call(PRIMARY_T, 'POST', `/classes/${C1}/students`, student()), 'duplicate');
  await refuses(call(PRIMARY_T, 'POST', `/classes/${C1}/students`, student({ student_code: 'N-2', birth_date: '2999-01-01' })), 'bad_date');
  await call(PRIMARY_T, 'DELETE', `/classes/${C1}/students/${id}`);
  assert.deepEqual(await names(PRIMARY_T), ['A']);
  assert.equal((await db.query('select 1 from students where id = $1', [id])).rows.length, 1, 'the student is kept');
  assert.equal((await call(PRIMARY_T, 'POST', `/classes/${C1}/students`, student())).id, id, 'the same student comes back');
  await refuses(call(PRIMARY_T, 'DELETE', `/classes/${C1}/students/${S2}`), 'not_in_class');
  await refuses(call(PRIMARY_T, 'PUT', `/classes/${C1}/students/${S2}`, { full_name_km: 'x' }), 'not_in_class');
});

test('nobody else manages a class: other teachers, families, past years', async () => {
  for (const who of [KINDER_T, LOWER_T, PARENT, KID]) {
    await refuses(call(who, 'POST', `/classes/${C1}/students`, { student_code: 'Z', full_name_km: 'z' }), 'forbidden');
    await refuses(call(who, 'PUT', `/classes/${C1}/students/${S1}`, { full_name_km: 'z' }), 'forbidden');
    await refuses(call(who, 'DELETE', `/classes/${C1}/students/${S1}`), 'forbidden');
  }
  await refuses(call(PRIMARY_T, 'POST', `/classes/${C1B}/students`, { student_code: 'Z', full_name_km: 'z' }), 'forbidden');
  await refuses(call(LOWER_T, 'POST', `/classes/${C7}/students`, { student_code: 'Z', full_name_km: 'z' }), 'forbidden'); // subject teacher
  await homeroom(C_OLD, PRIMARY_T, 'old');
  await refuses(call(PRIMARY_T, 'POST', `/classes/${C_OLD}/students`, { student_code: 'Z', full_name_km: 'z' }), 'forbidden');
  assert.deepEqual((await call(PRIMARY_T, 'GET', '/homeroom/classes')).map((c) => c.name), ['1A']);
  assert.deepEqual(await call(LOWER_T, 'GET', '/homeroom/classes'), []);
  // The tables themselves stay closed.
  assert.deepEqual(await sql(PRIMARY_T, `update students set student_code = 'X' returning id`), []);
  assert.deepEqual(await sql(PRIMARY_T, 'delete from enrollments returning id'), []);
});
