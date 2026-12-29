// Teacher profile checks on PGlite, as role app_api with RLS on.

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
const [ADMIN, MATH_T, OTHER_T, PARENT, KID, OTHER_KID, HOMEROOM] = [1, 2, 3, 4, 5, 6, 7].map(user);
const [S_G1, S_K1, S_OLD] = [1, 2, 3].map(row); // G1 child, K1 sibling, and last year's G1 student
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
  ids = { g1: await find('levels', 'G1'), k1: await find('levels', 'K1'), g7: await find('levels', 'G7'),
    common: await find('tracks', 'COMMON'), math: await find('subjects', 'MATH'), khm: await find('subjects', 'KHM'),
    sci: await find('subjects', 'SCI'), phy: await find('subjects', 'PHY') };
  await db.exec(`
    insert into neon_auth."user" (id, email, name, role) values
      ('${ADMIN}', '1', 'Admin', 'admin'), ('${MATH_T}', '2', 'Math', 'teacher'), ('${OTHER_T}', '3', 'Other', 'teacher'),
      ('${PARENT}', '4', 'Parent', 'parent'), ('${KID}', '5', 'Kid', 'student'), ('${OTHER_KID}', '6', 'Old', 'student'),
      ('${HOMEROOM}', '7', 'Homeroom', 'teacher');
    insert into teacher_stages (teacher_id, stage_id) select u.id, s.id from neon_auth."user" u, stages s where u.role = 'teacher';
    insert into academic_years (id, name, start_date, end_date, is_current) values
      ('${row(8)}', 'now', '2030-01-01', '2030-12-31', true), ('${row(9)}', 'before', '2029-01-01', '2029-12-31', false);
    insert into level_subjects (academic_year_id, level_id, track_id, subject_id, hours_per_week)
      select '${row(8)}', level_id, track_id, subject_id, hours_per_week from level_subjects where academic_year_id is null;
    insert into classes (id, academic_year_id, level_id, track_id, name, homeroom_teacher_id) values
      ('${row(4)}', '${row(8)}', '${ids.g1}', '${ids.common}', '1A', '${HOMEROOM}'),
      ('${row(5)}', '${row(8)}', '${ids.k1}', '${ids.common}', 'K1A', null),
      ('${row(6)}', '${row(9)}', '${ids.g1}', '${ids.common}', 'old 1A', null),
      ('${row(7)}', '${row(8)}', '${ids.g7}', '${ids.common}', '7A', null);
    insert into class_teachers (class_id, subject_id, teacher_id) values
      ('${row(4)}', '${ids.math}', '${MATH_T}'), ('${row(6)}', '${ids.math}', '${OTHER_T}'),
      ('${row(7)}', '${ids.sci}', '${OTHER_T}');
    insert into students (id, student_code, full_name_km, auth_user_id) values
      ('${S_G1}', 'A', 'ក', '${KID}'), ('${S_K1}', 'B', 'ខ', null), ('${S_OLD}', 'C', 'គ', '${OTHER_KID}');
    insert into student_guardians (student_id, parent_user_id) values ('${S_G1}', '${PARENT}'), ('${S_K1}', '${PARENT}');
    insert into enrollments (student_id, class_id, academic_year_id) values
      ('${S_G1}', '${row(4)}', '${row(8)}'), ('${S_K1}', '${row(5)}', '${row(8)}'), ('${S_OLD}', '${row(6)}', '${row(9)}');`);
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
const refuses = (promise, ...codes) => assert.rejects(promise, (err) => {
  assert.ok(codes.includes(err.code), `${err.code}: ${err.message}`);
  return true;
});
const PHOTO = 'data:image/jpeg;base64,AAAA';
const mine = (who, body) => call(who, 'PUT', '/profile', body);
const sql = async (who, text) => {
  await db.exec('begin; set local role app_api;');
  try {
    await db.query(`select set_config('app.user_id', $1, true)`, [who]);
    return (await db.query(text)).rows;
  } catch (err) { throw toApiError(err) ?? err; } finally { await db.exec('rollback'); }
};

test('a teacher starts without a profile and sees the classes of this year only', async () => {
  const me = await call(MATH_T, 'GET', '/profile');
  assert.deepEqual([me.name, me.phone, me.photo, me.stages.length], ['Math', null, null, 4]);
  assert.deepEqual(me.work.map((w) => [w.class_name, w.subject_en !== null]), [['1A', true]]);
  assert.deepEqual((await call(HOMEROOM, 'GET', '/profile')).work.map((w) => w.subject_km), [null]);
  assert.deepEqual((await call(OTHER_T, 'GET', '/profile')).work.map((w) => w.class_name), ['7A']); // not the class of last year
});

test('a teacher fills in their own profile, but not the staff ID or first day', async () => {
  await mine(MATH_T, { name_latin: 'Test Math', sex: 'F', birth_date: '1990-01-02', phone: '012 000 000', specialty: 'Maths', photo: PHOTO, staff_code: 'X', start_date: '2020-01-01' });
  const me = await call(MATH_T, 'GET', '/profile');
  assert.deepEqual([me.name_latin, me.sex, me.birth_date, me.photo, me.staff_code, me.start_date], ['Test Math', 'F', '1990-01-02', PHOTO, null, null]);
  await refuses(sql(MATH_T, `update teacher_profiles set staff_code = 'X'`), 'forbidden');
  await refuses(sql(HOMEROOM, `insert into teacher_profiles (teacher_id, start_date) values ('${HOMEROOM}', '2020-01-01')`), 'forbidden');
});

test('nobody else sees or changes a profile', async () => {
  for (const who of [OTHER_T, PARENT, KID]) {
    assert.equal((await sql(who, 'select 1 from teacher_profiles')).length, 0);
    assert.equal((await sql(who, 'update teacher_profiles set phone = null returning 1')).length, 0);
    assert.equal((await sql(who, `select * from teacher_work('${MATH_T}')`)).length, 0);
    await refuses(sql(who, `insert into teacher_profiles (teacher_id) values ('${HOMEROOM}')`), 'forbidden');
    for (const [method, path] of [['GET', '/teachers'], ['GET', `/teachers/${MATH_T}`], ['PUT', `/teachers/${MATH_T}`]]) await refuses(call(who, method, path), 'forbidden');
  }
  for (const who of [ADMIN, PARENT, KID]) await refuses(call(who, 'GET', '/profile'), 'forbidden');
});

test('an admin sees all teachers and sets everything; the teacher keeps what the admin set', async () => {
  const all = await call(ADMIN, 'GET', '/teachers');
  assert.deepEqual(all.map((x) => [x.name, x.filled]), [['Homeroom', false], ['Math', true], ['Other', false]]);
  assert.ok(!('photo' in all[0]));
  await call(ADMIN, 'PUT', `/teachers/${MATH_T}`, { staff_code: 'T-01', start_date: '2015-10-01', birth_date: '1990-01-02', phone: '012 000 001' });
  await mine(MATH_T, { phone: '012 000 002', birth_date: '1990-01-02' });
  const x = await call(ADMIN, 'GET', `/teachers/${MATH_T}`);
  assert.deepEqual([x.staff_code, x.start_date, x.phone, x.work.length], ['T-01', '2015-10-01', '012 000 002', 1]);
  await refuses(sql(ADMIN, 'delete from teacher_profiles'), 'forbidden');
});

test('wrong values are refused', async () => {
  const put = (id, body) => call(ADMIN, 'PUT', `/teachers/${id}`, body);
  await refuses(put(HOMEROOM, { staff_code: 'T-01' }), 'duplicate');
  await refuses(put(KID, { phone: '012 000 000' }), 'wrong_role');
  await refuses(put(HOMEROOM, { phone: 'abc' }), 'bad_phone');
  await refuses(put(HOMEROOM, { sex: 'X' }), 'invalid');
  await refuses(put(HOMEROOM, { birth_date: '1990-02-30' }), 'bad_date');
  await refuses(put(HOMEROOM, { birth_date: '2000-01-01', start_date: '1999-01-01' }), 'invalid');
  await refuses(put(HOMEROOM, { photo: 'data:image/svg+xml;base64,AAAA' }), 'bad_picture');
  await refuses(call(ADMIN, 'GET', `/teachers/${KID}`), 'not_found');
});

test('a short bio, written by the admin or the teacher', async () => {
  await call(ADMIN, 'PUT', `/teachers/${OTHER_T}`, { bio: ' Ten years of teaching. ' });
  assert.equal((await call(OTHER_T, 'GET', '/profile')).bio, 'Ten years of teaching.');
  await mine(OTHER_T, { bio: 'New words' });
  assert.equal((await call(ADMIN, 'GET', `/teachers/${OTHER_T}`)).bio, 'New words');
  await refuses(mine(OTHER_T, { bio: 'x'.repeat(1001) }), 'too_long');
});

const assign = (who, teacher, klass, body) => call(who, 'PUT', `/teachers/${teacher}/classes/${klass}`, body);
const work = async (teacher) => (await call(ADMIN, 'GET', `/teachers/${teacher}`)).work.map((w) => `${w.class_name}:${w.subject_en ? 'subject' : 'homeroom'}`);

test('an admin gives a teacher homeroom and subjects of a class, and takes them away', async () => {
  const list = await call(ADMIN, 'GET', `/teachers/${MATH_T}/classes`);
  assert.deepEqual(list.map((c) => c.name), ['K1A', '1A', '7A']); // this year only
  assert.equal(list[1].subjects.find((s) => s.subject_id === ids.math).teacher_id, MATH_T);
  await assign(ADMIN, MATH_T, row(5), { homeroom: true, subject_ids: [] });
  await assign(ADMIN, MATH_T, row(4), { homeroom: false, subject_ids: [ids.math, ids.khm] });
  assert.deepEqual(await work(MATH_T), ['K1A:homeroom', '1A:subject', '1A:subject']);
  await assign(ADMIN, MATH_T, row(5), { homeroom: false, subject_ids: [] });
  await assign(ADMIN, MATH_T, row(4), { homeroom: false, subject_ids: [ids.math] });
  assert.deepEqual(await work(MATH_T), ['1A:subject']);
  assert.deepEqual(await work(HOMEROOM), ['1A:homeroom']); // not touched
});

test('what another teacher has changes only when the admin agrees', async () => {
  await refuses(assign(ADMIN, OTHER_T, row(4), { homeroom: false, subject_ids: [ids.math] }), 'has_teacher');
  await refuses(assign(ADMIN, OTHER_T, row(4), { homeroom: true, subject_ids: [] }), 'has_teacher');
  assert.deepEqual(await work(MATH_T), ['1A:subject']);
  await assign(ADMIN, OTHER_T, row(4), { homeroom: true, subject_ids: [ids.math], replace: true });
  assert.deepEqual([await work(MATH_T), await work(HOMEROOM)], [[], []]);
});

test('wrong assignments are refused', async () => {
  const none = { homeroom: false, subject_ids: [] };
  for (const who of [MATH_T, PARENT, KID]) {
    await refuses(assign(who, MATH_T, row(4), none), 'forbidden');
    await refuses(call(who, 'GET', `/teachers/${MATH_T}/classes`), 'forbidden');
  }
  await refuses(assign(ADMIN, KID, row(4), none), 'not_found');
  await refuses(assign(ADMIN, MATH_T, row(6), none), 'not_found'); // last year
  await refuses(assign(ADMIN, MATH_T, row(4), { homeroom: false, subject_ids: [ids.phy] }), 'invalid'); // not in grade 1
  await refuses(assign(ADMIN, MATH_T, row(4), { subject_ids: [] }), 'invalid');
  await db.query(`delete from teacher_stages where teacher_id = $1 and stage_id = (select stage_id from levels where code = 'G7')`, [MATH_T]);
  await refuses(assign(ADMIN, MATH_T, row(7), { homeroom: true, subject_ids: [] }), 'wrong_stage');
});
