// The bug list of 2027-01-02: one test or more for each bug, with the real API handlers
// on PGlite (RLS on), and the student list on a small made-up page.
process.env.TZ = 'Asia/Phnom_Penh'; // the clock of the school's computers
import { test, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createDb, refuses, users } from './helpers/database.mjs';
import { useFakePage } from './helpers/page.mjs';

const user = (n) => `00000000-0000-0000-0000-00000000000${n}`;
const row = (n) => `10000000-0000-0000-0000-0000000000${String(n).padStart(2, '0')}`;
const [ADMIN, HOME_T] = [1, 2].map(user);
const [YEAR, OLD_YEAR, C8, C9, S1, S2] = [1, 2, 3, 4, 21, 22].map(row);
let db;
let level;
let track;
let math;
const { call } = users(() => db);

before(async () => {
  db = await createDb();
  const find = async (table, code) => (await db.query(`select id from ${table} where code = $1`, [code])).rows[0].id;
  [level, track, math] = [await find('levels', 'G9'), await find('tracks', 'COMMON'), await find('subjects', 'MATH')];
  await db.exec(`
    insert into neon_auth."user" (id, email, name, role) values ('${ADMIN}', '1', 'Admin', 'admin'), ('${HOME_T}', '2', 'Home', 'teacher');
    insert into teacher_stages (teacher_id, stage_id) select '${HOME_T}', id from stages;
    insert into academic_years (id, name, start_date, end_date, is_current) values
      ('${YEAR}', 'now', '2026-10-01', '2027-08-31', true), ('${OLD_YEAR}', 'before', '2025-10-01', '2026-08-31', false);
    insert into level_subjects (academic_year_id, level_id, track_id, subject_id, hours_per_week) values ('${YEAR}', '${level}', '${track}', '${math}', 5);
    insert into classes (id, academic_year_id, level_id, track_id, name, homeroom_teacher_id) values
      ('${C8}', '${YEAR}', '${level}', '${track}', 'TEST 8A', null), ('${C9}', '${YEAR}', '${level}', '${track}', 'TEST 9A', '${HOME_T}');
    insert into students (id, student_code, full_name_km, birth_date) values ('${S1}', 'TEST-9A-09', 'តេស្ត ក', '2012-03-15'), ('${S2}', 'TEST-9A-10', 'តេស្ត ខ', '2012-03-15');
    insert into enrollments (student_id, class_id, academic_year_id) values ('${S1}', '${C9}', '${YEAR}'), ('${S2}', '${C9}', '${YEAR}');`);
});
after(() => db?.close());

const base = { full_name_km: 'តេស្ត ខ', birth_date: '2012-03-15', academic_year_id: YEAR, class_id: C9 };
const put = (extra, id = S2) => call(ADMIN, 'PUT', `/students/${id}`, { ...base, student_code: 'TEST-9A-10', ...extra });
const load = (rows, dry_run = true) => call(ADMIN, 'POST', '/students/import', { class_id: C9, rows, dry_run });
const student = async (id = S2) => (await call(ADMIN, 'GET', `/years/${YEAR}/students`)).find((s) => s.id === id);

test('1: a student code that differs only in letter case is a duplicate', async () => {
  await refuses(put({ student_code: 'test-9a-09' }), 'duplicate');
  await refuses(put({ student_code: 'TEST-9A-09' }), 'duplicate');
  await refuses(call(ADMIN, 'POST', '/students', { ...base, student_code: 'Test-9A-09' }), 'duplicate');
  await refuses(call(HOME_T, 'POST', `/classes/${C9}/students`, { ...base, student_code: 'test-9a-09' }), 'duplicate');
  await put({}); // no change
  await put({ student_code: 'test-9a-10' }); // only the letters of its own code
  assert.equal((await student()).student_code, 'test-9a-10');
  await put({});
});

test('1: a homeroom teacher gets back a student who left, also with other letters', async () => {
  const { id } = await call(HOME_T, 'POST', `/classes/${C9}/students`, { ...base, student_code: 'Left-1' });
  await call(HOME_T, 'DELETE', `/classes/${C9}/students/${id}`);
  assert.equal((await call(HOME_T, 'POST', `/classes/${C9}/students`, { ...base, student_code: 'LEFT-1' })).id, id);
});

test('1: the import finds the saved student in any letter case, and keeps the saved code', async () => {
  const again = { student_code: 'test-9a-09', full_name_km: 'តេស្ត ក ថ្មី' };
  const preview = await load([again, { ...again, student_code: 'TEST-9a-09' }, { student_code: 'New-1', full_name_km: 'ថ្មី' }, { student_code: 'NEW-1', full_name_km: 'ថ្មី' }]);
  assert.deepEqual(preview.rows.map((r) => r.errors), [[], ['repeated_code'], [], ['repeated_code']]);
  const done = await load([again, { student_code: 'NEW-1', full_name_km: 'ថ្មី', details: { came_from: 'x' } }], false);
  assert.deepEqual([done.saved, done.counts.update, done.counts.new, done.rows[0].student_code], [true, 1, 1, 'TEST-9A-09']);
  const saved = await student(S1);
  assert.deepEqual([saved.student_code, saved.full_name_km, saved.birth_date], ['TEST-9A-09', 'តេស្ត ក ថ្មី', '2012-03-15']);
  assert.equal((await call(ADMIN, 'GET', `/years/${YEAR}/students`)).find((s) => s.student_code === 'NEW-1').details.came_from, 'x');
});

test('2: a class name that differs only in letter case is a duplicate in the same year', async () => {
  const rename = (name) => call(ADMIN, 'PUT', `/classes/${C9}`, { name, homeroom_teacher_id: HOME_T });
  const create = (name, academic_year_id = YEAR) => call(ADMIN, 'POST', '/classes', { academic_year_id, level_id: level, track_id: track, name });
  await refuses(rename('test 8a'), 'duplicate');
  await refuses(rename('TEST 8A'), 'duplicate');
  await refuses(create('Test 8a'), 'duplicate');
  await rename('TEST 9A'); // no change
  await rename('test 9a'); // only the letters of its own name
  await rename('TEST 9A');
  await create('test 8a', OLD_YEAR); // another year
  // Copying the classes of a year leaves out a name that is there in other letters.
  assert.equal((await call(ADMIN, 'POST', `/years/${OLD_YEAR}/classes`, { from_year_id: YEAR })).added, 1);
});

// The student list as the page draws it.
async function drawList(students, search = '') {
  const page = useFakePage();
  const { drawStudents } = await import('../src/shared/roster.js');
  const left = page.node('div');
  drawStudents(left, { title: 'x', students, withFamily: true, search: { value: search, onChange() {} }, tools: [], empty: '', onPick() {} });
  return { find: (test) => page.all(left).filter(test), type: (value) => page.all(left).find((n) => n.props.type === 'search').fire('input', value) };
}

test('3: the call link uses only the first of two numbers', async () => {
  const link = async (guardian_phone) => (await drawList([{ id: 1, student_code: 'A', full_name_km: 'ក', details: { guardian_phone } }])).find((n) => n.tag === 'a')[0].props.href;
  assert.equal(await link('012 000 001, 012 000 002'), 'tel:012000001');
  assert.equal(await link('012 000 001 / 012 000 002'), 'tel:012000001');
  assert.equal(await link('+855 12 000 001'), 'tel:+85512000001');
});

test('4: the import reads dates in Khmer digits, day first', async () => {
  const read = async (birth_date, details = {}) => (await load([{ student_code: 'D-1', full_name_km: 'ថ្មី', birth_date, details }])).rows[0];
  for (const text of ['១៥/០៣/២០១២', '15/03/2012', '2012-03-15', '២០១២-០៣-១៥', '១៥-៣-១២']) {
    const { birth_date, errors } = await read(text);
    assert.deepEqual([birth_date, errors], ['2012-03-15', []], text);
  }
  const { details, errors } = await read('', { joined_on: '០១/១០/២០២៥', left_on: '៣០/០៦/២០២៦' });
  assert.deepEqual([details.joined_on, details.left_on, errors], ['2025-10-01', '2026-06-30', []]);
  assert.deepEqual((await read('៣១/០២/២០១២')).errors, ['bad_birth_date']);
});

test('5: a phone number in Khmer digits is accepted and saved in Latin digits', async () => {
  const phone = async () => (await student()).details.guardian_phone;
  await put({ details: { guardian_phone: '០១២៣៤៥៦៧៨' } });
  assert.equal(await phone(), '012345678');
  await call(HOME_T, 'PUT', `/classes/${C9}/students/${S2}`, { ...base, details: { guardian_phone: '០១២ ០០០ ០០១' } });
  assert.equal(await phone(), '012 000 001');
  const read = async (guardian_phone) => (await load([{ student_code: 'P-1', full_name_km: 'ថ្មី', details: { guardian_phone } }])).rows[0];
  assert.equal((await read('០១២៣៤៥៦៧៨')).details.guardian_phone, '012345678');
  assert.equal((await read('១២៣៤៥៦៧៨')).details.guardian_phone, '012345678', 'Excel dropped the 0');
  assert.deepEqual((await read('០១២')).errors, ['bad_phone']);
  const { detailFields } = await import('../src/shared/roster.js');
  const { check } = detailFields({}).flatMap((f) => f.fields ?? f).find((f) => f.name === 'guardian_phone');
  assert.deepEqual([check('០១២៣៤៥៦៧៨'), check('012345678'), check('០១២')], [null, null, 'err_bad_phone']);
});

test('6: the joining date must be after the birth date', async () => {
  await refuses(put({ details: { joined_on: '2001-01-01' } }), 'start_before_birth');
  await refuses(put({ details: { joined_on: '2012-03-15' } }), 'start_before_birth');
  await put({ birth_date: null, details: { joined_on: '2001-01-01' } }); // one of the two may be empty
  await refuses(put({}), 'start_before_birth'); // the birth date alone is checked with the saved joining date
  await refuses(call(HOME_T, 'PUT', `/classes/${C9}/students/${S2}`, { ...base }), 'start_before_birth');
  await put({ details: { joined_on: null } });
  await put({ details: { joined_on: '2018-10-01' } });
  await refuses(call(HOME_T, 'POST', `/classes/${C9}/students`, { ...base, student_code: 'J-1', details: { joined_on: '2001-01-01' } }), 'start_before_birth');

  const old = { student_code: 'TEST-9A-10', full_name_km: 'តេស្ត ខ' };
  const errors = async (r) => (await load([{ ...old, ...r }])).rows[0].errors;
  assert.deepEqual(await errors({ details: { joined_on: '1/1/2001' } }), ['start_before_birth']);
  assert.deepEqual(await errors({ birth_date: '1/1/2020' }), ['start_before_birth'], 'with what is saved');
  assert.deepEqual(await errors({ details: { joined_on: '1/10/2019' } }), []);

  const { detailFields } = await import('../src/shared/roster.js');
  const { check } = detailFields({}).flatMap((f) => f.fields ?? f).find((f) => f.name === 'joined_on');
  assert.deepEqual(['2012-03-15', '2012-03-16'].map((v) => check(v, { birth_date: '2012-03-15' })), ['err_start_before_birth', null]);
  assert.equal(check('2001-01-01', { birth_date: '' }), null);
});

test('7: homework is due inside the school year of the class', async () => {
  const body = (due_date) => ({ class_id: C9, subject_id: math, title: 'x', max_score: 10, due_date });
  const give = (due) => call(ADMIN, 'POST', '/assignments', body(due));
  for (const due of ['1999-01-01', '2099-01-01', '2026-09-30', '2027-09-01']) await refuses(give(due), 'due_outside_year');
  await give('2027-08-31');
  const { id } = await give('2026-10-01'); // in the past, but inside the year
  await call(ADMIN, 'PUT', `/assignments/${id}`, body('2026-10-02'));
  await refuses(call(ADMIN, 'PUT', `/assignments/${id}`, body('1999-01-01')), 'due_outside_year');
  const klass = (await call(ADMIN, 'GET', '/assignments/classes')).find((c) => c.id === C9);
  assert.deepEqual([klass.start_date, klass.end_date], ['2026-10-01', '2027-08-31'], 'the page checks the same days');
});

const three = ['A-1', 'B-1', 'B-2'].map((code, i) => ({ id: i, student_code: code, full_name_km: 'ក', class_name: '9A' }));

test('8: the rows that are shown are numbered from 01', async () => {
  const list = await drawList(three);
  const numbers = () => list.find((n) => n.tag === 'tr' && n.children[0]?.className === 'number' && !n.hidden).map((n) => n.children[0].textContent);
  assert.deepEqual(numbers(), ['០១', '០២', '០៣']);
  list.type('b-');
  assert.deepEqual(numbers(), ['០១', '០២']);
  list.type('');
  assert.deepEqual(numbers(), ['០១', '០២', '០៣']);
});

test('9: the PDF takes the students that the search box shows', async () => {
  const { findStudents } = await import('../src/shared/roster.js');
  const codes = (text) => findStudents(three, text).map((s) => s.student_code);
  assert.deepEqual([codes(' b-'), codes('9a'), codes(''), codes('zz')], [['B-1', 'B-2'], ['A-1', 'B-1', 'B-2'], ['A-1', 'B-1', 'B-2'], []]);
});

test('10: a child born today is accepted before 7 in the morning, a child born tomorrow is not', async () => {
  mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-02T05:00:00+07:00') });
  try {
    const { personFields } = await import('../src/shared/roster.js');
    const { check } = personFields(null).find((f) => f.name === 'birth_date');
    assert.deepEqual([check('2027-01-02'), check('2027-01-03')], [null, 'err_future_date']);
    const add = (birth_date) => call(ADMIN, 'POST', '/students', { full_name_km: 'ក', student_code: 'BORN', birth_date });
    await refuses(add('2027-01-03'), 'bad_date');
    await add('2027-01-02');
    const read = async (birth_date) => (await load([{ student_code: 'BORN-2', full_name_km: 'ក', birth_date }])).rows[0].errors;
    assert.deepEqual([await read('2/1/2027'), await read('3/1/2027')], [[], ['bad_birth_date']]);
  } finally {
    mock.timers.reset();
  }
});

test('the phone of a teacher in Khmer digits is accepted too', async () => {
  const save = (who, phone) => call(who, 'PUT', who === ADMIN ? `/teachers/${HOME_T}` : '/profile', { phone });
  const phone = async () => (await db.query('select phone from teacher_profiles where teacher_id = $1', [HOME_T])).rows[0].phone;
  await save(HOME_T, '០១២៣៤៥៦៧៨');
  assert.equal(await phone(), '012345678');
  await save(ADMIN, '០១២ ០០០ ០០១');
  assert.equal(await phone(), '012 000 001');
  await refuses(save(HOME_T, '០១២'), 'bad_phone');
  await save(HOME_T, '');
  assert.equal(await phone(), null);
});
