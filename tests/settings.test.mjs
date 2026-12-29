// Settings checks on PGlite, as role app_api with RLS on: the school and the grading rules.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { findPublic, findRoute } from '../functions/routes.js';
import { toApiError } from '../functions/errors.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const user = (n) => `00000000-0000-0000-0000-00000000000${n}`;
const row = (n) => `10000000-0000-0000-0000-0000000000${String(n).padStart(2, '0')}`;
const [ADMIN, HOMEROOM, PARENT, KID, NOBODY] = [1, 2, 3, 4, 5].map(user);
const [YEAR, C1, T1, T2, NEXT] = [1, 2, 3, 4, 5].map(row);
const S = [21, 22].map(row);
const DEFAULTS = { pass_mark: 5, grade_a: 9, grade_b: 8, grade_c: 7, grade_d: 6, grade_e: 5,
  word_good: 8, word_fairly_good: 6.5, word_medium: 5, absent_counts: true };
let db;
let math;
let khm;

before(async () => {
  db = await PGlite.create();
  await db.exec(`create schema neon_auth;
    create table neon_auth."user" (id uuid primary key, email text unique, name text,
      role text not null default 'user', banned boolean not null default false);`);
  const folder = join(root, 'supabase/migrations');
  const files = readdirSync(folder).sort();
  // A year from before this change must get its rules from the migration.
  for (const file of files) {
    if (file.includes('_settings')) await db.exec(`insert into academic_years (id, name, start_date, end_date, is_current) values ('${YEAR}', 'now', '2030-10-01', '2031-08-31', true)`);
    await db.exec(readFileSync(join(folder, file), 'utf8'));
  }
  await db.exec(readFileSync(join(root, 'supabase/seed.sql'), 'utf8'));
  const find = async (table, code) => (await db.query(`select id from ${table} where code = $1`, [code])).rows[0].id;
  const [g1, common] = [await find('levels', 'G1'), await find('tracks', 'COMMON')];
  math = await find('subjects', 'MATH');
  khm = await find('subjects', 'KHM');
  await db.exec(`
    insert into neon_auth."user" (id, email, name, role) values
      ('${ADMIN}', '1', 'Admin', 'admin'), ('${HOMEROOM}', '2', 'Homeroom', 'teacher'), ('${PARENT}', '3', 'Parent', 'parent'),
      ('${KID}', '4', 'Kid', 'student'), ('${NOBODY}', '5', 'No role', 'user');
    insert into teacher_stages (teacher_id, stage_id) select '${HOMEROOM}', id from stages;
    insert into terms (id, academic_year_id, semester, start_date, end_date, test_months) values
      ('${T1}', '${YEAR}', 1, '2030-10-01', '2031-02-28', '{10}'), ('${T2}', '${YEAR}', 2, '2031-03-01', '2031-08-31', '{4}');
    insert into level_subjects (academic_year_id, level_id, track_id, subject_id, hours_per_week) values
      ('${YEAR}', '${g1}', '${common}', '${math}', 7), ('${YEAR}', '${g1}', '${common}', '${khm}', 7);
    insert into classes (id, academic_year_id, level_id, track_id, name, homeroom_teacher_id) values ('${C1}', '${YEAR}', '${g1}', '${common}', '1A', '${HOMEROOM}');
    insert into students (id, student_code, full_name_km, auth_user_id) values ('${S[0]}', 'A', 'ក', '${KID}'), ('${S[1]}', 'B', 'ខ', null);
    insert into student_guardians (student_id, parent_user_id) values ('${S[0]}', '${PARENT}');
    insert into enrollments (student_id, class_id, academic_year_id) values ${S.map((s) => `('${s}', '${C1}', '${YEAR}')`).join()};
    insert into assessments (class_id, subject_id, term_id, type, month, max_score)
      select '${C1}', s, t, 'monthly', m, 10 from (values ('${math}'::uuid), ('${khm}'::uuid)) a(s),
        (values ('${T1}'::uuid, 10)) b(t, m);`);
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
const refuses = (promise, ...codes) => assert.rejects(promise, (err) => {
  assert.ok(codes.includes(err.code), `${err.code}: ${err.message}`);
  return true;
});
const sql = (who, text, params) => as(who, async () => (await db.query(text, params)).rows);
const setRules = (who, change, year = YEAR) => call(who, 'PUT', `/years/${year}/rules`, { ...DEFAULTS, ...change });
const october = async () => {
  const { lines } = await call(ADMIN, 'GET', `/classes/${C1}/results`);
  return S.map((s) => lines.find((l) => l.kind === 'month' && l.month === 10 && l.student_id === s)).map((l) => [l.average, l.grade]);
};

test('the school: empty at first, read by everyone with a role, changed by an admin only', async () => {
  const empty = { name_km: null, name_en: null, address: null, phone: null, principal_name: null, logo: null };
  assert.deepEqual({ ...await call(PARENT, 'GET', '/settings/school') }, empty);
  await refuses(call(NOBODY, 'GET', '/settings/school'), 'not_found', 'forbidden');
  const logo = 'data:image/png;base64,iVBORw0KGgo=';
  const filled = { name_km: 'សាលាសាកល្បង', name_en: 'Test School', address: 'A', phone: '012', principal_name: 'P', logo };
  for (const who of [HOMEROOM, PARENT, KID]) {
    await refuses(call(who, 'PUT', '/settings/school', filled), 'forbidden');
    assert.equal((await sql(who, `update school_settings set name_km = 'x' returning id`)).length, 0);
  }
  await call(ADMIN, 'PUT', '/settings/school', filled);
  for (const who of [HOMEROOM, KID]) assert.deepEqual({ ...await call(who, 'GET', '/settings/school') }, filled);
  await call(ADMIN, 'PUT', '/settings/school', { ...filled, name_en: '', logo: '' });
  const now = await call(ADMIN, 'GET', '/settings/school');
  assert.deepEqual([now.name_en, now.logo], [null, null]);
});

test('the school: only small pictures, no second row', async () => {
  for (const logo of ['https://example.com/a.png', 'data:image/svg+xml;base64,AAAA', 'data:text/html;base64,AAAA',
    'data:image/png;base64,AA"onerror=', `data:image/png;base64,${'A'.repeat(150_001)}`, 5]) {
    await refuses(call(ADMIN, 'PUT', '/settings/school', { logo }), 'bad_picture');
  }
  await refuses(call(ADMIN, 'PUT', '/settings/school', { name_km: 'x'.repeat(151) }), 'too_long');
  await refuses(sql(ADMIN, 'insert into school_settings default values'), 'forbidden');
  await refuses(sql(ADMIN, 'delete from school_settings'), 'forbidden');
});

test('grading rules start with the values the app used before', async () => {
  assert.deepEqual({ ...await call(ADMIN, 'GET', `/years/${YEAR}/rules`) }, { ...DEFAULTS, locked: 0 });
  for (const who of [HOMEROOM, PARENT, KID]) {
    await refuses(call(who, 'GET', `/years/${YEAR}/rules`), 'forbidden');
    await refuses(setRules(who, { pass_mark: 1 }), 'forbidden');
    assert.equal((await sql(who, 'update grading_rules set pass_mark = 1 returning id')).length, 0);
  }
});

test('marks must be on 10, with 2 decimals, and go down', async () => {
  for (const wrong of [{ pass_mark: 0 }, { pass_mark: 11 }, { pass_mark: '5' }, { pass_mark: 5.001 }, { pass_mark: null }, { grade_b: 9 },
    { grade_e: 6.5 }, { word_medium: 7 }, { absent_counts: 'yes' }]) await refuses(setRules(ADMIN, wrong), 'bad_rules');
  await refuses(sql(ADMIN, 'update grading_rules set grade_b = 9.5'), 'invalid');
  await refuses(setRules(ADMIN, {}, row(77)), 'not_found');
});

test('draft results follow the rules at once: grades and absent', async () => {
  // A: 8.5 and 9. B: 6 and absent.
  await db.exec(`insert into scores (assessment_id, student_id, score, status)
    select a.id, s.id, case when s.id = '${S[0]}' then case when a.subject_id = '${math}' then 8.5 else 9 end when a.subject_id = '${math}' then 6 end,
      case when s.id = '${S[1]}' and a.subject_id = '${khm}' then 'absent' else 'scored' end
    from assessments a, students s`);
  assert.deepEqual(await october(), [['8.75', 'B'], ['3.00', 'F']]);
  await setRules(ADMIN, { grade_a: 8.75, absent_counts: false });
  assert.deepEqual(await october(), [['8.75', 'A'], ['6.00', 'D']]);
  assert.equal((await call(HOMEROOM, 'GET', `/classes/${C1}/results`)).absent_counts, false);
  const report = await call(HOMEROOM, 'GET', `/classes/${C1}/report/${T1}/10`);
  assert.deepEqual([report.rules.grade_a, report.rules.absent_counts, report.rules.pass_mark], [8.75, false, 5]);
});

test('locked results keep their rules until they are unlocked', async () => {
  const status = (s) => call(ADMIN, 'PUT', `/classes/${C1}/results`, { kind: 'month', term_id: T1, month: 10, status: s });
  await status('locked');
  assert.equal((await call(ADMIN, 'GET', `/years/${YEAR}/rules`)).locked, 1);
  await refuses(setRules(ADMIN, {}), 'rules_locked');
  await refuses(sql(ADMIN, 'update grading_rules set pass_mark = 4'), 'rules_locked');
  // A corrected score gives the grade of the same rules.
  await db.exec(`begin; select set_config('app.user_id', '${ADMIN}', true); select set_config('app.score_reason', 'test', true);
    update scores set score = 10 where student_id = '${S[0]}'; commit;`);
  assert.deepEqual(await october(), [['10.00', 'A'], ['6.00', 'D']]);
  await status('draft');
  await setRules(ADMIN, { grade_d: 6.01 });
  assert.deepEqual(await october(), [['10.00', 'A'], ['3.00', 'F']]);
});

test('the pass mark decides the year', async () => {
  await db.exec(`insert into assessments (class_id, subject_id, term_id, type, month, max_score)
      select '${C1}', s, t, 'monthly', 4, 10 from (values ('${math}'::uuid), ('${khm}'::uuid)) a(s), (values ('${T2}'::uuid)) b(t);
    insert into assessments (class_id, subject_id, term_id, type, max_score)
      select '${C1}', s, t, 'semester_exam', 10 from (values ('${math}'::uuid), ('${khm}'::uuid)) a(s), (values ('${T1}'::uuid), ('${T2}'::uuid)) b(t);
    update scores set score = 6, status = 'scored';
    insert into scores (assessment_id, student_id, score) select a.id, s.id, 6 from assessments a, students s
      where not exists (select 1 from scores x where x.assessment_id = a.id);`);
  const passes = async () => (await call(ADMIN, 'GET', `/classes/${C1}/results`)).lines.filter((l) => l.kind === 'year').map((l) => l.pass);
  assert.deepEqual(await passes(), [true, true]);
  await setRules(ADMIN, { pass_mark: 6.01 });
  assert.deepEqual(await passes(), [false, false]);
  await setRules(ADMIN, { pass_mark: 6 });
  assert.deepEqual(await passes(), [true, true]);
});

test('a new year starts with the rules of the latest year, then keeps its own', async () => {
  await db.exec(`insert into academic_years (id, name, start_date, end_date) values ('${NEXT}', 'next', '2031-10-01', '2032-08-31')`);
  assert.equal((await call(ADMIN, 'GET', `/years/${NEXT}/rules`)).pass_mark, 6);
  await setRules(ADMIN, { pass_mark: 4 }, NEXT);
  assert.equal((await call(ADMIN, 'GET', `/years/${YEAR}/rules`)).pass_mark, 6);
  await call(ADMIN, 'DELETE', `/years/${NEXT}`);
  assert.equal((await db.query('select count(*)::int as n from grading_rules')).rows[0].n, 1);
});

test('only the name and logo are open without an account', async () => {
  await db.exec(`update school_settings set name_km = 'សាលា', phone = '012', logo = 'data:image/png;base64,AAAA'`);
  const open = findPublic('GET', '/brand');
  assert.deepEqual({ ...await as('', () => open(db)) }, { name_km: 'សាលា', name_en: null, logo: 'data:image/png;base64,AAAA' });
  for (const [method, path] of [['PUT', '/brand'], ['GET', '/settings/school'], ['GET', '/students'], ['GET', '/constructor']]) assert.equal(findPublic(method, path), null);
  assert.equal((await sql('', 'select * from school_settings')).length, 0);
  assert.equal((await sql('', 'select * from students')).length, 0);
});
