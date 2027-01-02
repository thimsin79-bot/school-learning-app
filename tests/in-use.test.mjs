// "Cannot be deleted" says what still uses the thing.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createDb, users } from './helpers/database.mjs';
import { errorKey } from '../src/ui/errors.js';

const id = (n) => `10000000-0000-0000-0000-00000000000${n}`;
const ADMIN = '00000000-0000-0000-0000-000000000001';
const [YEAR, EMPTY_YEAR, CLASS, EMPTY_CLASS, S1, S2] = [1, 2, 3, 4, 5, 6].map(id);
const db = await createDb();
const { call } = users(() => db);
after(() => db.close());

await db.exec(`
  insert into neon_auth."user" (id, email, name, role) values ('${ADMIN}', '1', 'Admin', 'admin');
  insert into academic_years (id, name, start_date, end_date) values
    ('${YEAR}', 'one', '2026-10-01', '2027-08-31'), ('${EMPTY_YEAR}', 'two', '2027-10-01', '2028-08-31');
  insert into terms (academic_year_id, semester, start_date, end_date) values ('${EMPTY_YEAR}', 1, '2027-10-01', '2028-02-28');
  insert into classes (id, academic_year_id, level_id, track_id, name)
    select c.id::uuid, '${YEAR}', l.id, t.id, c.name from levels l, tracks t, (values ('${CLASS}', 'A'), ('${EMPTY_CLASS}', 'B')) c(id, name)
    where l.code = 'G7' and t.code = 'COMMON';
  insert into students (id, student_code, full_name_km) values ('${S1}', 'T-1', 'តេស្ត ក'), ('${S2}', 'T-2', 'តេស្ត ខ');
  insert into enrollments (student_id, class_id, academic_year_id) values ('${S1}', '${CLASS}', '${YEAR}'), ('${S2}', '${CLASS}', '${YEAR}');
  alter table attendance disable trigger user;
  insert into attendance (class_id, student_id, date, status) values ('${CLASS}', '${S1}', '2026-11-02', 'absent');
  alter table attendance enable trigger user;`);

const why = (path) => call(ADMIN, 'DELETE', path).then(() => 'deleted', (err) => {
  assert.equal(err.code, 'in_use', err.message);
  return errorKey(err);
});

test('the message names what is in the way', async () => {
  assert.equal(await why(`/years/${YEAR}`), 'err_in_use_classes');
  assert.equal(await why(`/classes/${CLASS}`), 'err_in_use_students');
  assert.equal(await why(`/students/${S1}`), 'err_in_use_attendance');
  const { rows: [math] } = await db.query(`select id from subjects where code = 'MATH'`);
  assert.equal(await why(`/subjects/${math.id}`), 'err_in_use_hours');
});

test('things that nothing uses are deleted', async () => {
  for (const path of [`/years/${EMPTY_YEAR}`, `/classes/${EMPTY_CLASS}`, `/students/${S2}`]) assert.equal(await why(path), 'deleted');
});

test('every table that blocks a delete has a text in both languages', async () => {
  const { rows } = await db.query(`select distinct conrelid::regclass::text as child from pg_constraint
    where contype = 'f' and confdeltype in ('r', 'a') and connamespace = 'public'::regnamespace`);
  // Never reached by a delete in the app: stages, tracks and levels are fixed.
  const fixed = ['levels', 'teacher_stages', 'timetable_settings', 'subjects'];
  for (const lang of ['km', 'en']) {
    const words = JSON.parse(readFileSync(new URL(`../src/i18n/${lang}.json`, import.meta.url), 'utf8'));
    for (const { child } of rows.filter((r) => !fixed.includes(r.child))) {
      const key = errorKey({ code: 'in_use', used_by: child });
      assert.notEqual(key, 'err_in_use', child);
      assert.ok(words[key], `${lang} ${key}`);
    }
  }
  assert.equal(errorKey({ code: 'in_use' }), 'err_in_use');
});
