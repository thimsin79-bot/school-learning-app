// Phase 4 checks: homework and sent work on PGlite, as role app_api with RLS on.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createServer } from 'node:http';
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
let task;
let sent = []; // requests to the made-up storage
let server;

before(async () => {
  // A made-up storage on this computer: files named "gone" are missing.
  server = createServer((req, res) => { sent.push(`${req.method} ${req.url.split('?')[0]}`); res.writeHead(req.url.includes('gone') ? 404 : req.method === 'DELETE' ? 204 : 200).end(); });
  await new Promise((done) => { server.listen(0, '127.0.0.1', done); });
  Object.assign(process.env, { AWS_ACCESS_KEY_ID: 'test', AWS_SECRET_ACCESS_KEY: 'test', AWS_REGION: 'us-east-1',
    AWS_ENDPOINT_URL_S3: `http://127.0.0.1:${server.address().port}` });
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
after(async () => { server.closeAllConnections(); server.close(); await db?.close(); });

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
const G1A = row(4);
const TASK = { title: 'Page 12', body: 'Do 1 to 5', due_date: '2099-01-31', max_score: 10, status: 'published' };
const give = async (who, extra = {}) => (await call(who, 'POST', '/assignments', { class_id: G1A, subject_id: ids.math, ...TASK, ...extra })).id;
const put = (who, extra = {}, id = task) => call(who, 'PUT', `/assignments/${id}`, { ...TASK, ...extra });
const list = (who = KID, student = S_G1) => call(who, 'GET', `/learners/${student}/assignments`);
const open = (who = KID, student = S_G1, id = task) => call(who, 'GET', `/learners/${student}/assignments/${id}`);
const send = (body, who = KID, student = S_G1, id = task) => call(who, 'PUT', `/learners/${student}/assignments/${id}`, body);
const work = (who = MATH_T, id = task) => call(who, 'GET', `/assignments/${id}/submissions`);
const mark = (body, who = MATH_T, student = S_G1, id = task) => call(who, 'PUT', `/assignments/${id}/submissions/${student}`, body);
async function sqlAs(who, sql) {
  await db.exec('begin; set local role app_api;');
  await db.query(`select set_config('app.user_id', $1, true)`, [who]);
  try { return (await db.query(sql)).rows.length; } catch (err) { return err.code; } finally { await db.exec('rollback'); }
}

test('classes: the subjects a teacher teaches, every subject for the homeroom teacher and admin', async () => {
  const names = async (who) => (await call(who, 'GET', '/assignments/classes')).map((c) => `${c.name} ${c.subjects.length}`);
  assert.deepEqual(await names(MATH_T), ['1A 1']);
  assert.deepEqual(await names(HOMEROOM), ['1A 8']);
  assert.deepEqual(await names(OTHER_T), ['7A 1']); // not last year's class
  assert.equal((await names(ADMIN)).length, 3); // with kindergarten
  assert.deepEqual([await names(PARENT), await names(KID)], [[], []]);
});

test('giving homework: only the right teacher, class, subject and form', async () => {
  task = await give(MATH_T, { status: 'draft' });
  await give(HOMEROOM, { subject_id: ids.khm, status: 'draft' });
  for (const who of [OTHER_T, PARENT, KID]) {
    await refuses(give(who), 'forbidden');
    await refuses(put(who), 'forbidden');
    await refuses(call(who, 'DELETE', `/assignments/${task}`), 'not_found');
    await refuses(work(who), 'forbidden');
    await refuses(call(who, 'GET', `/classes/${G1A}/assignments/${ids.math}`), 'forbidden');
  }
  await refuses(give(MATH_T, { subject_id: ids.khm }), 'forbidden');
  await refuses(give(ADMIN, { subject_id: ids.phy }), 'forbidden'); // grade 1 has no physics
  await refuses(give(ADMIN, { class_id: row(6) }), 'forbidden'); // last year
  await refuses(give(MATH_T, { title: '' }), 'missing');
  await refuses(give(MATH_T, { due_date: '2030-02-31' }), 'bad_date');
  await refuses(give(MATH_T, { max_score: 101 }), 'bad_number');
  await refuses(give(MATH_T, { lesson_id: row(1) }), 'invalid');
});

test('a draft is hidden; published homework is open to the class only', async () => {
  assert.deepEqual(await list(), []);
  await refuses(open(), 'not_found');
  await refuses(send({ answer: 'x' }), 'forbidden');
  await put(MATH_T);
  const [a] = await list();
  assert.deepEqual([a.id, a.due_date, a.is_sent, a.is_marked, a.is_over], [task, '2099-01-31', false, false, false]);
  assert.equal((await list(PARENT)).length, 1);
  assert.deepEqual([await list(KID, S_K1), await list(PARENT, S_K1), await list(OTHER_KID, S_OLD), await list(MATH_T)], [[], [], [], []]);
  for (const [who, student] of [[KID, S_K1], [PARENT, S_K1], [OTHER_KID, S_OLD], [OTHER_KID, S_G1], [MATH_T, S_G1], [ADMIN, S_G1]]) {
    await refuses(send({ answer: 'x' }, who, student), 'forbidden');
    await refuses(call(who, 'POST', `/learners/${student}/assignments/${task}/files`, { content_type: 'image/png' }), 'forbidden');
  }
});

test('sending: text or photos of this student, replaced until it is marked', async () => {
  await refuses(send({ answer: ' ' }), 'empty_work');
  const photo = async () => (await call(KID, 'POST', `/learners/${S_G1}/assignments/${task}/files`, { content_type: 'image/jpeg' })).key;
  const [one, two] = [await photo(), await photo()];
  assert.ok(one.startsWith(`work/${task}/${S_G1}/image-`));
  await refuses(call(KID, 'POST', `/learners/${S_G1}/assignments/${task}/files`, { content_type: 'image/svg+xml' }), 'file_type');
  await refuses(send({ files: [one.replace(S_G1, S_K1)] }), 'invalid');
  await refuses(send({ files: [`${task}/image-x.jpg`] }), 'invalid');
  await refuses(send({ files: [one.replace(/image-.*/, 'image-gone.jpg')] }), 'file_missing');
  await refuses(send({ files: [one, one] }), 'invalid');
  await refuses(send({ files: Array(5).fill(one) }), 'invalid');
  await send({ answer: ' 1 + 1 = 2 ', files: [one] });
  sent = [];
  await send({ answer: 'better', files: [two] }, PARENT);
  assert.deepEqual(sent.filter((r) => r.startsWith('DELETE')), [`DELETE /lessons/${one}`]);
  const mine = await open();
  assert.deepEqual([mine.answer, mine.files.map((f) => f.key), mine.is_sent, mine.is_late], ['better', [two], true, false]);
  assert.ok(new URL(mine.files[0].url).searchParams.get('X-Amz-Signature'));
});

test('sent work and scores cannot be written directly, or read by others', async () => {
  for (const who of [KID, MATH_T, ADMIN]) {
    assert.equal(await sqlAs(who, 'update submissions set score = 10 returning id'), '42501');
    assert.equal(await sqlAs(who, `insert into submissions (assignment_id, student_id) values ('${task}', '${S_G1}') returning id`), '42501');
  }
  for (const [who, n] of [[KID, 1], [PARENT, 1], [MATH_T, 1], [HOMEROOM, 1], [ADMIN, 1], [OTHER_KID, 0], [OTHER_T, 0]]) assert.equal(await sqlAs(who, 'select id from submissions'), n);
  assert.equal(await sqlAs(KID, 'select id from assignments'), 1);
  assert.equal(await sqlAs(OTHER_KID, 'select id from assignments'), 0);
});

test('marking: score within the maximum, comment, and the work is closed', async () => {
  for (const who of [KID, PARENT, OTHER_T]) await refuses(mark({ score: 10 }, who), 'forbidden');
  for (const score of [11, -1, 7.555, '9']) await refuses(mark({ score }), 'bad_score');
  await refuses(mark({ score: 5 }, MATH_T, S_K1), 'not_in_class');
  await mark({ score: 8.5, comment: 'Good' });
  const mine = await open(PARENT);
  assert.deepEqual([mine.score, mine.teacher_comment, mine.is_marked], [8.5, 'Good', true]);
  await refuses(send({ answer: 'again' }), 'work_marked');
  await refuses(put(MATH_T, { max_score: 5 }), 'max_too_low');
  await refuses(put(MATH_T, { max_score: null }), 'max_too_low');
  await refuses(call(MATH_T, 'DELETE', `/assignments/${task}`), 'in_use');
  const all = await call(HOMEROOM, 'GET', `/classes/${G1A}/assignments/${ids.math}`);
  assert.deepEqual([all.students, all.assignments[0].sent, all.assignments[0].marked], [1, 1, 1]);
  await mark({ score: null, comment: '' }, HOMEROOM); // open again
  await send({ answer: 'again' });
  assert.equal((await work())[0].answer, 'again');
});

test('homework scores stay out of the school results', async () => {
  await mark({ score: 1 });
  assert.equal((await db.query('select 1 from scores')).rows.length, 0);
});

test('late work is taken and marked as late; work on paper can be marked', async () => {
  const late = await give(MATH_T, { due_date: '2030-01-05' });
  await db.query(`update assignments set due_at = now() - interval '1 minute' where id = $1`, [late]);
  assert.equal((await open(KID, S_G1, late)).is_over, true);
  await send({ answer: 'late' }, KID, S_G1, late);
  assert.equal((await work(MATH_T, late))[0].is_late, true);
  const paper = await give(MATH_T, { max_score: null });
  await refuses(mark({ score: 5 }, MATH_T, S_G1, paper), 'bad_score');
  await mark({ comment: 'Seen in class' }, MATH_T, S_G1, paper);
  const mine = await open(KID, S_G1, paper);
  assert.deepEqual([mine.is_sent, mine.is_marked, mine.teacher_comment], [false, true, 'Seen in class']);
});

test('the day ends at midnight in Cambodia', async () => {
  const id = await give(MATH_T, { due_date: '2030-03-01', status: 'draft' });
  assert.equal((await db.query('select due_at from assignments where id = $1', [id])).rows[0].due_at.toISOString(), '2030-03-01T16:59:59.000Z');
  await call(MATH_T, 'DELETE', `/assignments/${id}`);
});
