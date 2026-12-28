// Phase 3 checks: lesson handlers on PGlite, as role app_api with RLS on.
// Uploads to real storage are checked by tests/lessons-ui.e2e.mjs.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { findRoute } from '../functions/routes.js';
import { toApiError } from '../functions/errors.js';
import { youtube } from '../functions/lessons.js';

// Made-up storage settings: links are signed on this computer, nothing is sent.
Object.assign(process.env, { AWS_ACCESS_KEY_ID: 'test', AWS_SECRET_ACCESS_KEY: 'test',
  AWS_REGION: 'us-east-1', AWS_ENDPOINT_URL_S3: 'https://storage.test.invalid' });

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const user = (n) => `00000000-0000-0000-0000-00000000000${n}`;
const row = (n) => `10000000-0000-0000-0000-00000000000${n}`;
const [ADMIN, MATH_T, OTHER_T, PARENT, KID, OTHER_KID, HOMEROOM] = [1, 2, 3, 4, 5, 6, 7].map(user);
const [S_G1, S_K1, S_OLD] = [1, 2, 3].map(row); // G1 child, K1 sibling, and last year's G1 student
let db;
let ids;
let unit;
let lesson;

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
const newUnit = (who, extra = {}) => call(who, 'POST', '/units', { level_id: ids.g1, track_id: ids.common,
  subject_id: ids.math, number: 1, title_km: 'ជំពូក', title_en: 'Unit', ...extra });
const LESSON = { sort_order: 1, title_km: 'មេរៀន', title_en: 'Lesson', body_km: 'ខ្លឹមសារ', body_en: 'Text' };

test('places: a teacher gets only the subjects they teach this year; admin gets all', async () => {
  const names = async (who) => (await call(who, 'GET', '/places')).map((p) => `${p.level_code} ${p.subject_en}`);
  assert.deepEqual(await names(MATH_T), ['G1 Mathematics']);
  const science = await names(OTHER_T); // G7 Science and its child subjects, not last year's G1
  assert.ok(science.includes('G7 Science') && science.includes('G7 Physics') && science.length === 5, science.join());
  assert.ok((await names(ADMIN)).length > 150);
  assert.deepEqual([await names(PARENT), await names(KID)], [[], []]);
  const home = await names(HOMEROOM); // every subject of the level of the class
  assert.ok(home.length === 8 && home.every((n) => n.startsWith('G1 ')), home.join());
});

test('units and lessons: only the subject teacher or an admin may write', async () => {
  unit = (await newUnit(MATH_T)).id;
  await newUnit(ADMIN, { number: 2 });
  await refuses(newUnit(MATH_T), 'duplicate');
  await refuses(newUnit(MATH_T, { number: 0 }), 'bad_number');
  await refuses(newUnit(MATH_T, { subject_id: ids.khm }), 'forbidden');
  await newUnit(OTHER_T, { level_id: ids.g7, subject_id: ids.phy });
  for (const who of [OTHER_T, PARENT, KID]) await refuses(newUnit(who, { number: 5 }), 'forbidden');
  await newUnit(HOMEROOM, { subject_id: ids.khm });
  await refuses(newUnit(HOMEROOM, { level_id: ids.k1, subject_id: ids.khm }), 'forbidden');
  lesson = (await call(MATH_T, 'POST', '/lessons', { ...LESSON, unit_id: unit })).id;
  for (const who of [OTHER_T, PARENT, KID]) {
    await refuses(call(who, 'POST', '/lessons', { ...LESSON, unit_id: unit }), 'forbidden');
    await refuses(call(who, 'PUT', `/lessons/${lesson}`, { ...LESSON, unit_id: unit, status: 'published' }), 'not_found', 'forbidden');
    await refuses(call(who, 'DELETE', `/lessons/${lesson}`), 'not_found');
    await refuses(call(who, 'GET', `/lessons/${lesson}`), 'not_found');
    await refuses(call(who, 'POST', `/lessons/${lesson}/files`, { kind: 'image', content_type: 'image/png' }), 'not_found');
  }
  await refuses(call(MATH_T, 'DELETE', `/units/${unit}`), 'in_use');
});

test('a draft is hidden from students, parents and other teachers', async () => {
  for (const [who, student] of [[KID, S_G1], [PARENT, S_G1]]) {
    assert.deepEqual(await call(who, 'GET', `/learners/${student}/lessons`), []);
    await refuses(call(who, 'GET', `/learners/${student}/lessons/${lesson}`), 'not_found');
    await refuses(call(who, 'PUT', `/learners/${student}/lessons/${lesson}`, { status: 'started' }), 'forbidden');
  }
  // Also with plain SQL, without the API's own filter.
  for (const who of [KID, PARENT, OTHER_T]) {
    await db.exec('begin; set local role app_api;');
    await db.query(`select set_config('app.user_id', $1, true)`, [who]);
    const { rows } = await db.query('select id from lessons');
    await db.exec('rollback');
    assert.equal(rows.length, 0);
  }
});

test('a published lesson is open to its level only', async () => {
  await call(MATH_T, 'PUT', `/lessons/${lesson}`, { ...LESSON, unit_id: unit, status: 'published', video_url: 'https://youtu.be/abcdefghijk' });
  const [seen] = await call(KID, 'GET', `/learners/${S_G1}/lessons`);
  assert.deepEqual([seen.id, seen.progress, seen.image_url], [lesson, null, null]);
  const full = await call(PARENT, 'GET', `/learners/${S_G1}/lessons/${lesson}`);
  assert.equal(full.body_km, 'ខ្លឹមសារ');
  assert.equal(full.video_url, 'https://www.youtube.com/watch?v=abcdefghijk');
  assert.ok(!('image_path' in full));
  assert.deepEqual(await call(PARENT, 'GET', `/learners/${S_K1}/lessons`), []); // the K1 sibling
  assert.deepEqual(await call(OTHER_KID, 'GET', `/learners/${S_OLD}/lessons`), []); // last year's student
  assert.deepEqual(await call(KID, 'GET', `/learners/${S_K1}/lessons`), []); // someone else
});

test('learners: the student, or the children of the parent', async () => {
  const codes = async (who) => (await call(who, 'GET', '/learners')).map((s) => s.level_code);
  assert.deepEqual([await codes(KID), await codes(PARENT), await codes(OTHER_KID), await codes(MATH_T)],
    [['G1'], ['G1', 'K1'], [null], []]);
});

test('progress: started, completed, never undone; only for one\'s own student', async () => {
  const put = (who, student, status) => call(who, 'PUT', `/learners/${student}/lessons/${lesson}`, { status });
  const now = async () => (await call(KID, 'GET', `/learners/${S_G1}/lessons`))[0].progress;
  await put(KID, S_G1, 'started');
  assert.equal(await now(), 'started');
  await put(PARENT, S_G1, 'completed');
  await put(KID, S_G1, 'started');
  assert.equal(await now(), 'completed');
  await refuses(put(KID, S_K1, 'completed'), 'forbidden');
  await refuses(put(PARENT, S_K1, 'completed'), 'forbidden'); // lesson of another level
  await refuses(put(MATH_T, S_G1, 'completed'), 'forbidden');
  await refuses(put(KID, S_G1, 'x'), 'invalid');
  const [u] = await call(MATH_T, 'GET', `/places/${ids.g1}/${ids.common}/${ids.math}/units`);
  assert.equal(u.lessons[0].completed, 1);
});

test('files: right type only, a key of another lesson is refused, links are signed and short', async () => {
  const start = (kind, content_type) => call(MATH_T, 'POST', `/lessons/${lesson}/files`, { kind, content_type });
  const post = await start('image', 'image/png');
  assert.ok(post.key.startsWith(`${lesson}/image-`) && post.key.endsWith('.png'));
  await refuses(start('image', 'image/svg+xml'), 'file_type');
  await refuses(start('audio', 'image/png'), 'file_type');
  await refuses(start('toString', 'image/png'), 'invalid');
  for (const key of [`${unit}/image-x.png`, `${lesson}/audio-x.mp3`, `${lesson}/image-../../x`.replace('x', '%')]) {
    await refuses(call(MATH_T, 'PUT', `/lessons/${lesson}/files`, { kind: 'image', key }), 'invalid');
  }
  await db.query('update lessons set image_path = $1 where id = $2', [post.key, lesson]);
  const url = new URL((await call(KID, 'GET', `/learners/${S_G1}/lessons/${lesson}`)).image_url);
  assert.equal(url.searchParams.get('X-Amz-Expires'), '3600');
  await db.query('update lessons set image_path = null where id = $1', [lesson]);
});

test('video: only YouTube links', () => {
  for (const ok of ['https://www.youtube.com/watch?v=abcdefghijk&t=5', 'https://m.youtube.com/shorts/abcdefghijk', 'https://www.youtube.com/embed/abcdefghijk']) {
    assert.equal(youtube(ok), 'https://www.youtube.com/watch?v=abcdefghijk');
  }
  assert.equal(youtube(''), null);
  for (const bad of ['https://evil.test/watch?v=abcdefghijk', 'javascript:alert(1)', 'https://youtube.com.evil.test/watch?v=abcdefghijk', 'https://youtu.be/short', 'x']) {
    assert.throws(() => youtube(bad), (e) => e.code === 'bad_video');
  }
});
