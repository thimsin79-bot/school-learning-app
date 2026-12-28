// Phase 1 checks: seed hours and Row Level Security for each role.
// Runs the real migration and seed on PGlite (PostgreSQL in Node).
// A small stub of Supabase's auth schema is created first, because Supabase
// provides auth.users and auth.uid() and this project does not.
// Run with: npm test

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const migration = readFileSync(join(root, 'supabase/migrations/20261228000000_phase1_core.sql'), 'utf8');
const seed = readFileSync(join(root, 'supabase/seed.sql'), 'utf8');

// Made-up test users. No real student data.
const ADMIN = '00000000-0000-0000-0000-000000000001';
const PARENT = '00000000-0000-0000-0000-000000000002';
const STUDENT_1 = '00000000-0000-0000-0000-000000000003';
const STUDENT_2 = '00000000-0000-0000-0000-000000000004';
const TEACHER = '00000000-0000-0000-0000-000000000005';
const STUDENT_ROW_1 = '10000000-0000-0000-0000-000000000001';
const STUDENT_ROW_2 = '10000000-0000-0000-0000-000000000002';

let db;

before(async () => {
  db = await PGlite.create();

  // Supabase stubs
  await db.exec(`
    create schema auth;
    create table auth.users (id uuid primary key, email text);
    create function auth.uid() returns uuid
      language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create role anon nologin;
    create role authenticated nologin;
  `);

  await db.exec(migration);
  await db.exec(seed);

  // Create made-up auth users. The trigger creates each profile as 'student'.
  await db.exec(`
    insert into auth.users (id, email) values
      ('${ADMIN}', 'admin@test.invalid'),
      ('${PARENT}', 'parent@test.invalid'),
      ('${STUDENT_1}', 'student1@test.invalid'),
      ('${STUDENT_2}', 'student2@test.invalid'),
      ('${TEACHER}', 'teacher@test.invalid');
  `);
  // Set roles as the database owner (no auth.uid(), so the role guard lets it through).
  await db.exec(`
    update public.profiles set role = 'admin' where id = '${ADMIN}';
    update public.profiles set role = 'parent' where id = '${PARENT}';
    update public.profiles set role = 'teacher' where id = '${TEACHER}';
    insert into public.students (id, student_code, full_name_km, full_name_en, profile_id) values
      ('${STUDENT_ROW_1}', 'TEST-0001', 'សិស្សសាកល្បង ១', 'Test Student One', '${STUDENT_1}'),
      ('${STUDENT_ROW_2}', 'TEST-0002', 'សិស្សសាកល្បង ២', 'Test Student Two', '${STUDENT_2}');
    insert into public.student_guardians (student_id, parent_profile_id, relationship)
      values ('${STUDENT_ROW_1}', '${PARENT}', 'parent');
  `);
});

after(async () => {
  await db?.close();
});

// Run a query as a given user. 'anon' means no user id.
async function as(userId, sql, params = []) {
  await db.exec('reset role');
  if (userId === 'anon') {
    await db.exec(`set role anon; select set_config('request.jwt.claim.sub', '', false);`);
  } else {
    await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [userId]);
    await db.exec('set role authenticated');
  }
  try {
    return await db.query(sql, params);
  } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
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

test('admin can create a student', async () => {
  await as(ADMIN, `insert into public.students (student_code, full_name_km)
                   values ('TEST-0003', 'សិស្សសាកល្បង ៣')`);
  const { rows } = await db.query(`select count(*)::int as n from public.students`);
  assert.equal(rows[0].n, 3);
  await db.exec(`delete from public.students where student_code = 'TEST-0003'`);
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

test('student cannot see another student profile', async () => {
  const { rows } = await as(STUDENT_1,
    'select id from public.profiles where id = $1', [STUDENT_2]);
  assert.equal(rows.length, 0);
});

test('student sees only their own profile', async () => {
  const { rows } = await as(STUDENT_1, 'select id from public.profiles');
  assert.deepEqual(rows.map((r) => r.id), [STUDENT_1]);
});

test('student cannot change their own role', async () => {
  await assert.rejects(
    as(STUDENT_1, `update public.profiles set role = 'admin' where id = $1`, [STUDENT_1]),
    /Only an admin can change a role/
  );
  const { rows } = await db.query(`select role from public.profiles where id = $1`, [STUDENT_1]);
  assert.equal(rows[0].role, 'student');
});

test('student cannot activate or deactivate a profile', async () => {
  await assert.rejects(
    as(STUDENT_1, `update public.profiles set active = false where id = $1`, [STUDENT_1]),
    /Only an admin can change a role/
  );
});

test('student can update their own name', async () => {
  const res = await as(STUDENT_1,
    `update public.profiles set full_name_en = 'Test Student One' where id = $1`, [STUDENT_1]);
  assert.equal(res.affectedRows, 1);
});

test('student cannot update another student profile', async () => {
  const res = await as(STUDENT_1,
    `update public.profiles set full_name_en = 'Hacked' where id = $1`, [STUDENT_2]);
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
  const { rows } = await as(PARENT, 'select parent_profile_id from public.student_guardians');
  assert.deepEqual(rows.map((r) => r.parent_profile_id), [PARENT]);
});

test('parent cannot create or edit a student', async () => {
  await assert.rejects(as(PARENT,
    `insert into public.students (student_code, full_name_km) values ('TEST-9998', 'x')`));
  const res = await as(PARENT,
    `update public.students set full_name_en = 'x' where id = $1`, [STUDENT_ROW_1]);
  assert.equal(res.affectedRows, 0);
});

// ---------------------------------------------------------------------------
// RLS: teacher (no class access until Phase 2)
// ---------------------------------------------------------------------------

test('teacher sees no students yet and only their own profile', async () => {
  const s = await as(TEACHER, 'select id from public.students');
  assert.equal(s.rows.length, 0);
  const p = await as(TEACHER, 'select id from public.profiles');
  assert.deepEqual(p.rows.map((r) => r.id), [TEACHER]);
});

// ---------------------------------------------------------------------------
// RLS: anonymous visitor
// ---------------------------------------------------------------------------

test('anonymous visitor cannot read students or profiles', async () => {
  await assert.rejects(as('anon', 'select id from public.students'), /permission denied/);
  await assert.rejects(as('anon', 'select id from public.profiles'), /permission denied/);
});

test('anonymous visitor cannot read school structure', async () => {
  await assert.rejects(as('anon', 'select id from public.levels'), /permission denied/);
});

// ---------------------------------------------------------------------------
// Account lifecycle
// ---------------------------------------------------------------------------

test('admin can change another user role', async () => {
  const res = await as(ADMIN, `update public.profiles set role = 'teacher' where id = $1`, [STUDENT_2]);
  assert.equal(res.affectedRows, 1);
  const { rows } = await db.query(`select role from public.profiles where id = $1`, [STUDENT_2]);
  assert.equal(rows[0].role, 'teacher');
  await db.exec(`update public.profiles set role = 'student' where id = '${STUDENT_2}'`);
});

test('a deactivated admin loses admin access', async () => {
  await db.exec(`update public.profiles set active = false where id = '${ADMIN}'`);
  try {
    const { rows } = await as(ADMIN, 'select id from public.students');
    assert.equal(rows.length, 0);
  } finally {
    await db.exec(`update public.profiles set active = true where id = '${ADMIN}'`);
  }
});

test('a new auth user gets a student profile automatically', async () => {
  const id = '00000000-0000-0000-0000-000000000099';
  await db.exec(`insert into auth.users (id, email) values ('${id}', 'new@test.invalid')`);
  const { rows } = await db.query(`select role, active from public.profiles where id = $1`, [id]);
  assert.equal(rows[0].role, 'student');
  assert.equal(rows[0].active, true);
});
