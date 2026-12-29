// Phase 4 checks: question bank and quizzes on PGlite, as role app_api with RLS on.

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
let lesson;
let draftLesson;
const q = {}; // question ids
let quiz;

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
const at = () => ({ level_id: ids.g1, track_id: ids.common, subject_id: ids.math });
const here = () => `/places/${ids.g1}/${ids.common}/${ids.math}/quizzes`;
const CHOICE = { type: 'choice', prompt: '1 + 1 = ?', right: '2', wrong: ['3', '4'], explanation: 'SECRET-WHY' };
const BLANK = { type: 'blank', prompt: '5 + 5 = ___', answers: ['10', 'ten apples'] };
const MATCH = { type: 'match', prompt: 'Match', pairs: [['a', 'A'], ['b', 'B'], ['c', 'C']] };
const newQuestion = async (who, body, extra) => (await call(who, 'POST', '/questions', { ...at(), ...body, ...extra })).id;
const quizBody = (extra = {}) => ({ lesson_id: lesson, title: 'Practice', time_limit: null, status: 'published',
  questions: [{ id: q.choice, points: 1 }, { id: q.blank, points: 2 }, { id: q.match, points: 3 }], ...extra });
const start = (who = KID, student = S_G1, id = quiz) => call(who, 'POST', `/learners/${student}/quizzes/${id}/attempts`);
const send = (attempt, answers, who = KID, student = S_G1) => call(who, 'PUT', `/learners/${student}/attempts/${attempt}`, { answers });
async function rowsAs(who, sql) {
  await db.exec('begin; set local role app_api;');
  await db.query(`select set_config('app.user_id', $1, true)`, [who]);
  try { return (await db.query(sql)).rows.length; } catch (err) { return err.code; } finally { await db.exec('rollback'); }
}

test('questions: only the subject teacher, the homeroom teacher of the level or an admin may write', async () => {
  const unit = (await call(MATH_T, 'POST', '/units', { ...at(), number: 1, title_km: 'ក', title_en: 'U' })).id;
  const make = async (n, status) => (await call(MATH_T, 'POST', '/lessons',
    { unit_id: unit, sort_order: n, title_km: 'ក', title_en: `L${n}`, status })).id;
  lesson = await make(1, 'published');
  draftLesson = await make(2, 'draft');
  q.choice = await newQuestion(MATH_T, CHOICE);
  q.blank = await newQuestion(HOMEROOM, BLANK);
  q.match = await newQuestion(ADMIN, MATCH);
  q.other = await newQuestion(ADMIN, CHOICE, { subject_id: ids.khm });
  for (const who of [OTHER_T, PARENT, KID]) {
    await refuses(newQuestion(who, CHOICE), 'forbidden');
    await refuses(call(who, 'PUT', `/questions/${q.choice}`, CHOICE), 'not_found');
    await refuses(call(who, 'DELETE', `/questions/${q.choice}`), 'not_found');
    await refuses(call(who, 'GET', here()), 'forbidden');
  }
  await refuses(newQuestion(MATH_T, CHOICE, { subject_id: ids.khm }), 'forbidden');
});

test('questions: wrong forms are refused', async () => {
  await refuses(newQuestion(MATH_T, { ...CHOICE, wrong: [] }), 'missing');
  await refuses(newQuestion(MATH_T, { ...CHOICE, wrong: ['2'] }), 'same_choice');
  await refuses(newQuestion(MATH_T, { ...CHOICE, wrong: ['3', '4', '5', '6', '7', '8'] }), 'invalid');
  await refuses(newQuestion(MATH_T, { ...CHOICE, prompt: ' ' }), 'missing');
  await refuses(newQuestion(MATH_T, { ...CHOICE, difficulty: 4 }), 'bad_number');
  await refuses(newQuestion(MATH_T, { ...BLANK, answers: [] }), 'missing');
  await refuses(newQuestion(MATH_T, { ...MATCH, pairs: [['a', 'A']] }), 'missing');
  await refuses(newQuestion(MATH_T, { ...MATCH, pairs: [['a', 'A'], ['b', 'A']] }), 'same_choice');
  await refuses(newQuestion(MATH_T, { ...CHOICE, type: 'trace' }), 'invalid');
});

test('quizzes: right teacher, right subject, and not published while empty', async () => {
  for (const who of [OTHER_T, PARENT, KID]) await refuses(call(who, 'POST', '/quizzes', quizBody()), 'forbidden');
  await refuses(call(MATH_T, 'POST', '/quizzes', quizBody({ questions: [] })), 'no_questions');
  await refuses(call(ADMIN, 'POST', '/quizzes', quizBody({ questions: [{ id: q.other, points: 1 }] })), 'forbidden');
  await refuses(call(MATH_T, 'POST', '/quizzes', quizBody({ time_limit: 0 })), 'bad_number');
  await refuses(call(MATH_T, 'POST', '/quizzes', quizBody({ questions: [{ id: q.choice, points: 0 }] })), 'bad_number');
  quiz = (await call(MATH_T, 'POST', '/quizzes', quizBody({ status: 'draft' }))).id;
  const all = await call(MATH_T, 'GET', here());
  assert.deepEqual([all.lessons.length, all.questions.length, all.quizzes.length], [2, 3, 1]);
  assert.deepEqual(all.quizzes[0].questions.map((x) => x.points), [1, 2, 3]);
  assert.deepEqual(all.questions[0].answer, ['2']);
  await refuses(call(MATH_T, 'DELETE', `/questions/${q.choice}`), 'in_use');
  await refuses(call(OTHER_T, 'GET', `/quizzes/${quiz}/results`), 'forbidden');
});

test('a draft quiz, or a quiz of a draft lesson, is closed', async () => {
  const seen = async () => (await call(KID, 'GET', `/learners/${S_G1}/lessons/${lesson}`)).quizzes.length;
  assert.equal(await seen(), 0);
  await refuses(start(), 'forbidden');
  await call(MATH_T, 'PUT', `/quizzes/${quiz}`, quizBody({ lesson_id: draftLesson }));
  await refuses(start(), 'forbidden');
  await call(MATH_T, 'PUT', `/quizzes/${quiz}`, quizBody());
  assert.equal(await seen(), 1);
});

test('answers never reach a student or parent before the work is sent', async () => {
  for (const who of [KID, PARENT]) {
    const texts = JSON.stringify([await call(who, 'GET', `/learners/${S_G1}/lessons/${lesson}`),
      await call(who, 'GET', `/learners/${S_G1}/lessons`), await start(who)]);
    for (const secret of ['SECRET-WHY', 'ten apples', 'answer', 'explanation', 'correct']) assert.ok(!texts.includes(secret), secret);
    // Also with plain SQL, without the API.
    for (const table of ['questions', 'question_answers', 'quiz_questions']) assert.equal(await rowsAs(who, `select * from ${table}`), 0, table);
  }
  const { questions } = await start();
  assert.deepEqual(questions.map((x) => x.id), [q.choice, q.blank, q.match]);
  assert.deepEqual([...questions[0].choices].sort(), ['2', '3', '4']);
  assert.deepEqual([questions[1].choices, questions[2].choices.left], [null, ['a', 'b', 'c']]);
});

test('attempts cannot be written directly, or for someone else', async () => {
  assert.equal(await rowsAs(KID, `insert into quiz_attempts (quiz_id, student_id) values ('${quiz}', '${S_G1}') returning id`), '42501');
  assert.equal(await rowsAs(KID, 'update quiz_attempts set score = 6 returning id'), '42501');
  const { id } = await start();
  assert.equal((await start(PARENT)).id, id); // the same open attempt
  for (const [who, student] of [[KID, S_K1], [PARENT, S_K1], [OTHER_KID, S_OLD], [OTHER_KID, S_G1], [MATH_T, S_G1]]) await refuses(start(who, student), 'forbidden');
  for (const who of [OTHER_KID, MATH_T, ADMIN]) await refuses(send(id, {}, who), 'forbidden');
  await refuses(send(id, {}, PARENT, S_K1), 'forbidden');
  for (const bad of [null, [], { x: '1' }, { [q.choice]: 2 }, { [q.choice]: 'x'.repeat(501) }]) await refuses(send(id, bad), 'invalid');
});

test('scoring: the server marks each kind of question, once', async () => {
  const { id } = await start();
  const done = await send(id, { [q.choice]: '3', [q.blank]: ' ១០ ', [q.match]: ['A', 'B', 'C'] });
  assert.deepEqual([done.score, done.max_score, done.is_late], [5, 6, false]);
  assert.deepEqual(done.review.map((r) => r.correct), [false, true, true]);
  assert.deepEqual([done.review[0].answer, done.review[0].explanation, done.review[0].given], [['2'], 'SECRET-WHY', '3']);
  await refuses(send(id, { [q.choice]: '2' }), 'already_sent');
  const again = async (answers) => (await send((await start()).id, answers)).score;
  assert.equal(await again({}), 0);
  assert.equal(await again({ [q.match]: ['B', 'A', 'C'], [q.blank]: '  ' }), 0);
  assert.equal(await again({ [q.choice]: ['2'], [q.match]: 'A' }), 0); // wrong shapes
  assert.equal(await again({ [q.choice]: '2', [q.blank]: 'TEN  Apples', [q.match]: ['A', 'B', 'C'] }), 6);
  const [mine] = (await call(KID, 'GET', `/learners/${S_G1}/lessons/${lesson}`)).quizzes;
  assert.deepEqual([mine.best, mine.is_open], [{ score: 6, max_score: 6 }, false]);
});

test('results: teachers of the subject see the first and the best try', async () => {
  const [r] = await call(MATH_T, 'GET', `/quizzes/${quiz}/results`);
  assert.deepEqual([r.class_name, r.tries, r.first.score, r.best.score], ['1A', 5, 5, 6]);
  await refuses(call(KID, 'GET', `/quizzes/${quiz}/results`), 'forbidden');
  assert.equal(await rowsAs(OTHER_KID, 'select * from quiz_attempts'), 0);
  assert.equal(await rowsAs(OTHER_T, 'select * from quiz_attempts'), 0);
  await refuses(call(MATH_T, 'DELETE', `/quizzes/${quiz}`), 'in_use');
});

test('time limit: the clock goes on when the quiz is opened again, and late work is marked', async () => {
  await call(MATH_T, 'PUT', `/quizzes/${quiz}`, quizBody({ time_limit: 2 }));
  const first = await start();
  assert.ok(first.seconds_left > 100 && first.seconds_left <= 120);
  await db.query(`update quiz_attempts set started_at = now() - interval '1 minute' where id = $1`, [first.id]);
  const again = await start();
  assert.ok(again.id === first.id && again.seconds_left <= 60);
  await db.query(`update quiz_attempts set started_at = now() - interval '3 minutes' where id = $1`, [first.id]);
  assert.equal((await start()).seconds_left, 0);
  const done = await send(first.id, { [q.choice]: '2' });
  assert.deepEqual([done.score, done.is_late], [1, true]);
  await call(MATH_T, 'PUT', `/quizzes/${quiz}`, quizBody());
  assert.equal((await start()).seconds_left, null);
});

test('a question or quiz that nobody uses can be deleted', async () => {
  const id = await newQuestion(MATH_T, CHOICE);
  await call(MATH_T, 'DELETE', `/questions/${id}`);
  const empty = (await call(MATH_T, 'POST', '/quizzes', quizBody({ status: 'draft' }))).id;
  await call(MATH_T, 'DELETE', `/quizzes/${empty}`);
});
