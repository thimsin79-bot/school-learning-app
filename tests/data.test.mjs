// Data layer checks: seed hours and Row Level Security for each role.
// Runs the real migration and seed on PGlite (PostgreSQL in Node). A stub of
// neon_auth."user" is created first, because Neon Auth manages that table.
// The app's queries run as role app_api, with app.user_id set per request
// the same way the Neon Function will set it.
// Run with: npm test

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const migrations = readdirSync(join(root, 'supabase/migrations')).sort()
  .map((file) => readFileSync(join(root, 'supabase/migrations', file), 'utf8'));
const seed = readFileSync(join(root, 'supabase/seed.sql'), 'utf8');

// Made-up test users. No real people.
const ADMIN = '00000000-0000-0000-0000-000000000001';
const PARENT = '00000000-0000-0000-0000-000000000002';
const STUDENT_1 = '00000000-0000-0000-0000-000000000003';
const STUDENT_2 = '00000000-0000-0000-0000-000000000004';
const TEACHER = '00000000-0000-0000-0000-000000000005';
const NO_ROLE = '00000000-0000-0000-0000-000000000006';
const BANNED_ADMIN = '00000000-0000-0000-0000-000000000007';
const STUDENT_ROW_1 = '10000000-0000-0000-0000-000000000001';
const STUDENT_ROW_2 = '10000000-0000-0000-0000-000000000002';

let db;

before(async () => {
  db = await PGlite.create();

  // Stub of the Neon Auth user table (columns used by the app)
  await db.exec(`
    create schema neon_auth;
    create table neon_auth."user" (
      id uuid primary key,
      email text unique,
      name text,
      role text not null default 'user',
      banned boolean not null default false
    );
  `);

  for (const migration of migrations) await db.exec(migration);
  await db.exec(seed);

  await db.exec(`
    insert into neon_auth."user" (id, email, name, role, banned) values
      ('${ADMIN}', 'admin@test.invalid', 'Test Admin', 'admin', false),
      ('${PARENT}', 'parent@test.invalid', 'Test Parent', 'parent', false),
      ('${STUDENT_1}', 'student1@test.invalid', 'Test Student One', 'student', false),
      ('${STUDENT_2}', 'student2@test.invalid', 'Test Student Two', 'student', false),
      ('${TEACHER}', 'teacher@test.invalid', 'Test Teacher', 'teacher', false),
      ('${NO_ROLE}', 'norole@test.invalid', 'Test No Role', 'user', false),
      ('${BANNED_ADMIN}', 'banned@test.invalid', 'Test Banned Admin', 'admin', true);

    insert into public.students (id, student_code, full_name_km, full_name_en, auth_user_id) values
      ('${STUDENT_ROW_1}', 'TEST-0001', 'សិស្សសាកល្បង ១', 'Test Student One', '${STUDENT_1}'),
      ('${STUDENT_ROW_2}', 'TEST-0002', 'សិស្សសាកល្បង ២', 'Test Student Two', '${STUDENT_2}');
    insert into public.student_guardians (student_id, parent_user_id, relationship)
      values ('${STUDENT_ROW_1}', '${PARENT}', 'parent');
  `);
});

after(async () => {
  await db?.close();
});

// Run a query as the app (role app_api) for a given user.
// userId null means no signed-in user.
async function as(userId, sql, params = []) {
  await db.exec('reset role');
  await db.query(`select set_config('app.user_id', $1, false)`, [userId ?? '']);
  await db.exec('set role app_api');
  try {
    return await db.query(sql, params);
  } finally {
    await db.exec('reset role');
    await db.query(`select set_config('app.user_id', '', false)`);
  }
}

// ---------------------------------------------------------------------------
// Seed: hours add up (BUILD-APP.md Phase 1 check)
// ---------------------------------------------------------------------------

test('K1 to G6 each total 30 hours per week', async () => {
  const { rows } = await db.query(`
    select l.code, sum(ls.hours_per_week)::int as total
    from public.level_subjects ls
    join public.levels l on l.id = ls.level_id
    where l.code in ('K1','K2','K3','G1','G2','G3','G4','G5','G6')
    group by l.code
  `);
  assert.equal(rows.length, 9);
  for (const r of rows) assert.equal(r.total, 30, `${r.code} total`);
});

test('G7 to G9 each total 40 hours per week', async () => {
  const { rows } = await db.query(`
    select l.code, sum(ls.hours_per_week)::int as total
    from public.level_subjects ls
    join public.levels l on l.id = ls.level_id
    where l.code in ('G7','G8','G9')
    group by l.code
  `);
  assert.equal(rows.length, 3);
  for (const r of rows) assert.equal(r.total, 40, `${r.code} total`);
});

test('G10 to G12 each track totals 40 hours per week', async () => {
  const { rows } = await db.query(`
    select l.code, t.code as track, sum(ls.hours_per_week)::int as total
    from public.level_subjects ls
    join public.levels l on l.id = ls.level_id
    join public.tracks t on t.id = ls.track_id
    where l.code in ('G10','G11','G12')
    group by l.code, t.code
  `);
  assert.equal(rows.length, 6);
  for (const r of rows) assert.equal(r.total, 40, `${r.code} ${r.track} total`);
});

test('seed can run twice without creating duplicates', async () => {
  const count = async () =>
    (await db.query(`select
        (select count(*) from public.levels)::int as levels,
        (select count(*) from public.subjects)::int as subjects,
        (select count(*) from public.level_subjects)::int as hours`)).rows[0];
  const before = await count();
  await db.exec(seed);
  assert.deepEqual(await count(), before);
  assert.equal(before.levels, 15);
});

test('child subjects point to SCI or SOC', async () => {
  const { rows } = await db.query(`
    select c.code, p.code as parent
    from public.subjects c join public.subjects p on p.id = c.parent_id
    order by c.code
  `);
  assert.equal(rows.length, 8);
  for (const r of rows) {
    assert.ok(['SCI', 'SOC'].includes(r.parent), `${r.code} parent ${r.parent}`);
  }
});

// ---------------------------------------------------------------------------
// RLS: admin
// ---------------------------------------------------------------------------

test('admin sees every student and guardian link', async () => {
  const s = await as(ADMIN, 'select id from public.students');
  assert.equal(s.rows.length, 2);
  const g = await as(ADMIN, 'select id from public.student_guardians');
  assert.equal(g.rows.length, 1);
});

test('admin can create and remove a student', async () => {
  await as(ADMIN, `insert into public.students (student_code, full_name_km)
                   values ('TEST-0003', 'សិស្សសាកល្បង ៣')`);
  const { rows } = await db.query(`select count(*)::int as n from public.students`);
  assert.equal(rows[0].n, 3);
  await db.exec(`delete from public.students where student_code = 'TEST-0003'`);
});

test('a banned admin sees nothing', async () => {
  const { rows } = await as(BANNED_ADMIN, 'select id from public.students');
  assert.equal(rows.length, 0);
});

// ---------------------------------------------------------------------------
// RLS: student
// ---------------------------------------------------------------------------

test('student sees only their own student row', async () => {
  const { rows } = await as(STUDENT_1, 'select student_code from public.students');
  assert.deepEqual(rows.map((r) => r.student_code), ['TEST-0001']);
});

test('student cannot read another student by id', async () => {
  const { rows } = await as(STUDENT_1,
    'select id from public.students where id = $1', [STUDENT_ROW_2]);
  assert.equal(rows.length, 0);
});

test('the app role cannot read Neon Auth users directly', async () => {
  await assert.rejects(
    as(STUDENT_1, 'select id from neon_auth."user"'),
    /permission denied/
  );
});

test('the app role cannot change a role in Neon Auth', async () => {
  await assert.rejects(
    as(STUDENT_1, `update neon_auth."user" set role = 'admin' where id = $1`, [STUDENT_1]),
    /permission denied/
  );
  const { rows } = await db.query(`select role from neon_auth."user" where id = $1`, [STUDENT_1]);
  assert.equal(rows[0].role, 'student');
});

test('student cannot update another student', async () => {
  const res = await as(STUDENT_1,
    `update public.students set full_name_en = 'Hacked' where id = $1`, [STUDENT_ROW_2]);
  assert.equal(res.affectedRows, 0);
});

test('student cannot write to students or school structure', async () => {
  await assert.rejects(as(STUDENT_1,
    `insert into public.students (student_code, full_name_km) values ('TEST-9999', 'x')`));
  const res = await as(STUDENT_1, `update public.levels set name_en = 'x'`);
  assert.equal(res.affectedRows, 0);
});

test('student reads reference data but cannot change it', async () => {
  const { rows } = await as(STUDENT_1, 'select count(*)::int as n from public.levels');
  assert.equal(rows[0].n, 15);
  const res = await as(STUDENT_1, `delete from public.subjects`);
  assert.equal(res.affectedRows, 0);
});

test('student cannot see guardian links', async () => {
  const { rows } = await as(STUDENT_1, 'select id from public.student_guardians');
  assert.equal(rows.length, 0);
});

// ---------------------------------------------------------------------------
// RLS: parent
// ---------------------------------------------------------------------------

test('parent sees only linked children', async () => {
  const { rows } = await as(PARENT, 'select student_code from public.students');
  assert.deepEqual(rows.map((r) => r.student_code), ['TEST-0001']);
});

test('parent cannot see an unlinked student', async () => {
  const { rows } = await as(PARENT,
    'select id from public.students where id = $1', [STUDENT_ROW_2]);
  assert.equal(rows.length, 0);
});

test('parent sees their own guardian link only', async () => {
  const { rows } = await as(PARENT, 'select parent_user_id from public.student_guardians');
  assert.deepEqual(rows.map((r) => r.parent_user_id), [PARENT]);
});

test('parent cannot create or edit a student', async () => {
  await assert.rejects(as(PARENT,
    `insert into public.students (student_code, full_name_km) values ('TEST-9998', 'x')`));
  const res = await as(PARENT,
    `update public.students set full_name_en = 'x' where id = $1`, [STUDENT_ROW_1]);
  assert.equal(res.affectedRows, 0);
});

// ---------------------------------------------------------------------------
// RLS: teacher (no class access until Phase 2), no role, and no user
// ---------------------------------------------------------------------------

test('teacher sees no students yet', async () => {
  const { rows } = await as(TEACHER, 'select id from public.students');
  assert.equal(rows.length, 0);
});

test('a signed-in account with no app role sees nothing', async () => {
  const s = await as(NO_ROLE, 'select id from public.students');
  assert.equal(s.rows.length, 0);
  const l = await as(NO_ROLE, 'select id from public.levels');
  assert.equal(l.rows.length, 0);
});

test('a request with no signed-in user sees nothing', async () => {
  const s = await as(null, 'select id from public.students');
  assert.equal(s.rows.length, 0);
  const l = await as(null, 'select id from public.levels');
  assert.equal(l.rows.length, 0);
});

// ---------------------------------------------------------------------------
// Account changes
// ---------------------------------------------------------------------------

test('a role change takes effect on the next request', async () => {
  await db.exec(`update neon_auth."user" set role = 'teacher' where id = '${STUDENT_2}'`);
  const seen = await as(STUDENT_2, 'select id from public.students');
  assert.equal(seen.rows.length, 0, 'teacher has no student access yet');
  await db.exec(`update neon_auth."user" set role = 'student' where id = '${STUDENT_2}'`);
  const back = await as(STUDENT_2, 'select id from public.students');
  assert.equal(back.rows.length, 1);
});
