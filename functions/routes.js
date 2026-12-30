// API routes. Each handler gets a database client that already runs as the
// signed-in user, so Row Level Security applies to every query.
import { ASSIGNMENT_ROUTES } from './assignments.js';
import { ATTENDANCE_ROUTES } from './attendance.js';
import { classSubjects } from './class-subjects.js';
import { dashboard, teacherDashboard } from './dashboard.js';
import { many, one } from './db.js';
import { ApiError } from './errors.js';
import { LESSON_ROUTES } from './lessons.js';
import { QUIZ_ROUTES } from './quizzes.js';
import { REPORT_ROUTES } from './reports.js';
import { RESULT_ROUTES } from './results.js';
import { SCORE_ROUTES } from './scores.js';
import { brand, SETTINGS_ROUTES } from './settings.js';
import { DETAILS_JSON, saveDetails } from './student-details.js';
import { importStudents } from './student-import.js';
import { TEACHER_ROUTES } from './teachers.js';
import { TIMETABLE_ROUTES } from './timetable.js';
import { birthDate, date, isDate, isUuid, optionalText, optionalUuid, sex, studentCode, text, uuid } from './validate.js';

// RLS already stops everyone else; this gives them a clear 403.
const admin = (handler) => async (db, request) => {
  const { ok } = await one(db, 'select public.is_admin() as ok');
  if (!ok) throw new ApiError(403, 'forbidden');
  return handler(db, request);
};

async function needRole(db, userId, role) {
  if (!userId) return;
  const rows = await many(db, 'select 1 from public.app_users() where id = $1 and role = $2', [userId, role]);
  if (!rows.length) throw new ApiError(400, 'wrong_role');
}

// What still hangs on a login account, of every year. Deleting the account would cut these
// links without a word, so the page only deletes an account where all are 0.
const accountLinks = (db, { params }) => one(db, `
  select (select count(*)::int from public.students s where s.auth_user_id = u.id) as students,
         (select count(*)::int from public.student_guardians g where g.parent_user_id = u.id) as children,
         (select count(*)::int from public.classes c where c.homeroom_teacher_id = u.id
            or exists (select 1 from public.class_teachers ct where ct.class_id = c.id and ct.teacher_id = u.id)) as classes
  from public.app_users() u where u.id = $1`, [params.id]);

// --- Everyone ---------------------------------------------------------------

async function me(db) {
  const rows = await many(db, 'select id, name, role from public.current_app_profile()');
  if (!rows[0]) throw new ApiError(403, 'no_app_role');
  return rows[0];
}

// With this year's class. RLS picks the students.
const students = (db) => many(db,
  `select s.id, s.student_code, s.full_name_km, s.full_name_en, s.sex, s.birth_date::text as birth_date,
          c.id as class_id, c.name as class_name, coalesce(public.is_homeroom_of(c.id), false) as can_manage,
          y.name as year_name, ${DETAILS_JSON}
   from public.students s
   left join (public.enrollments e
     join public.academic_years y on y.id = e.academic_year_id and y.is_current
     join public.classes c on c.id = e.class_id) on e.student_id = s.id and e.status = 'active'
   order by s.student_code`);

const levels = (db) => many(db,
  'select code, name_km, name_en, sort_order from public.levels order by sort_order');

// --- Admin: lists for the menus ----------------------------------------------

async function setup(db) {
  return {
    years: await many(db, `
      select y.id, y.name, y.start_date::text as start_date, y.end_date::text as end_date, y.is_current,
             coalesce((select json_agg(json_build_object('semester', t.semester, 'test_months', t.test_months,
                         'start_date', t.start_date::text, 'end_date', t.end_date::text) order by t.semester)
                       from public.terms t where t.academic_year_id = y.id), '[]') as terms
      from public.academic_years y order by y.start_date desc`),
    levels: await many(db, 'select id, code, name_km, name_en, stage_id from public.levels order by sort_order'),
    stages: await many(db, 'select id, code, name_km, name_en from public.stages order by sort_order'),
    tracks: await many(db, 'select id, code, name_km, name_en from public.tracks order by code'),
    // Which tracks each level has, from the curriculum defaults.
    level_tracks: await many(db, `
      select distinct level_id, track_id from public.level_subjects where academic_year_id is null`),
    subjects: await many(db, 'select id, code, name_km, name_en, parent_id from public.subjects order by code'),
    users: await many(db, `
      select u.id, u.name, u.email, u.role,
             coalesce((select json_agg(ts.stage_id) from public.teacher_stages ts where ts.teacher_id = u.id), '[]') as stage_ids,
             -- the student of a login, or the children of a parent, with the class of this year
             coalesce((select json_agg(json_build_object('student_code', s.student_code, 'name_km', s.full_name_km, 'name_en', s.full_name_en,
                         'class_name', (select c.name from public.enrollments e join public.classes c on c.id = e.class_id
                            join public.academic_years y on y.id = c.academic_year_id and y.is_current
                            where e.student_id = s.id and e.status = 'active' limit 1)) order by s.student_code)
                       from public.students s where s.auth_user_id = u.id
                          or exists (select 1 from public.student_guardians g where g.student_id = s.id and g.parent_user_id = u.id)), '[]') as students
      from public.app_users() u order by u.role, u.name`),
  };
}

// --- Admin: years and semesters -----------------------------------------------

// Every month (1 to 12) that has a day between two dates.
export function monthsBetween(start, end) {
  const months = [];
  const [last, day] = [end.slice(0, 7), new Date(`${start.slice(0, 7)}-01T00:00:00Z`)];
  while (day.toISOString().slice(0, 7) <= last && months.length < 12) {
    months.push(day.getUTCMonth() + 1);
    day.setUTCMonth(day.getUTCMonth() + 1);
  }
  return months;
}

// The months with a monthly test. Undefined keeps what is saved.
function readTestMonths(value, start, end) {
  if (value === undefined) return null;
  if (!Array.isArray(value) || new Set(value).size !== value.length) throw new ApiError(400, 'invalid');
  const inside = monthsBetween(start, end);
  if (value.some((month) => !inside.includes(month))) throw new ApiError(400, 'bad_month');
  return inside.filter((month) => value.includes(month));
}

function readYear(body) {
  const year = {
    name: text(body.name, 30),
    start: date(body.start_date),
    end: date(body.end_date),
    current: body.is_current === true,
    terms: [],
  };
  if (year.end <= year.start) throw new ApiError(400, 'date_order');
  const terms = body.terms ?? [];
  if (!Array.isArray(terms)) throw new ApiError(400, 'invalid');
  for (const semester of [1, 2]) {
    const term = terms.find((t) => t?.semester === semester);
    if (!term || (!term.start_date && !term.end_date)) continue;
    const start = date(term.start_date);
    const end = date(term.end_date);
    if (end <= start) throw new ApiError(400, 'date_order');
    if (start < year.start || end > year.end) throw new ApiError(400, 'term_outside_year');
    year.terms.push({ semester, start, end, months: readTestMonths(term.test_months, start, end) });
  }
  const [first, second] = year.terms;
  if (second && second.start <= first.end) throw new ApiError(400, 'terms_overlap');
  return year;
}

async function saveYearParts(db, id, year) {
  await db.query('delete from public.terms where academic_year_id = $1 and not semester = any($2::int[])',
    [id, year.terms.map((t) => t.semester)]);
  for (const t of year.terms) {
    await db.query(
      `insert into public.terms (academic_year_id, semester, start_date, end_date, test_months)
       values ($1, $2, $3, $4, coalesce($5::smallint[], '{}'))
       on conflict (academic_year_id, semester)
       do update set start_date = excluded.start_date, end_date = excluded.end_date,
         test_months = coalesce($5::smallint[], terms.test_months)`,
      [id, t.semester, t.start, t.end, t.months]);
  }
}

const clearCurrent = (db, year, id = null) => year.current && db.query(
  'update public.academic_years set is_current = false where is_current and id is distinct from $1::uuid', [id]);

async function createYear(db, { body }) {
  const year = readYear(body);
  await clearCurrent(db, year);
  const { id } = await one(db,
    `insert into public.academic_years (name, start_date, end_date, is_current)
     values ($1, $2, $3, $4) returning id`, [year.name, year.start, year.end, year.current]);
  await saveYearParts(db, id, year);
  // The year starts with a copy of the curriculum hours.
  await db.query(
    `insert into public.level_subjects
       (academic_year_id, level_id, track_id, subject_id, hours_per_week, coefficient, is_school_extra)
     select $1, level_id, track_id, subject_id, hours_per_week, coefficient, is_school_extra
     from public.level_subjects where academic_year_id is null`, [id]);
  return { id };
}

async function updateYear(db, { params, body }) {
  const year = readYear(body);
  await clearCurrent(db, year, params.id);
  await one(db,
    `update public.academic_years set name = $2, start_date = $3, end_date = $4, is_current = $5
     where id = $1 returning id`, [params.id, year.name, year.start, year.end, year.current]);
  await saveYearParts(db, params.id, year);
  return { id: params.id };
}

const deleteYear = (db, { params }) => one(db,
  'delete from public.academic_years where id = $1 returning id', [params.id]);

// --- Admin: subjects and hours --------------------------------------------------

function readSubject(body) {
  const code = text(body.code, 20).toUpperCase();
  if (!/^[A-Z][A-Z0-9_]*$/.test(code)) throw new ApiError(400, 'bad_code');
  return [code, text(body.name_km), text(body.name_en)];
}

const createSubject = (db, { body }) => one(db,
  'insert into public.subjects (code, name_km, name_en) values ($1, $2, $3) returning id', readSubject(body));

const updateSubject = (db, { params, body }) => one(db,
  'update public.subjects set name_km = $2, name_en = $3 where id = $1 returning id',
  [params.id, text(body.name_km), text(body.name_en)]);

const deleteSubject = (db, { params }) => one(db,
  'delete from public.subjects where id = $1 returning id', [params.id]);

const yearHours = (db, { params }) => many(db,
  `select ls.level_id, ls.track_id, ls.subject_id, ls.hours_per_week, ls.is_school_extra,
          ls.max_score::float8 as max_score
   from public.level_subjects ls join public.subjects s on s.id = ls.subject_id
   where ls.academic_year_id = $1
   order by ls.hours_per_week desc, public.subject_order(s.code), s.code`, [params.id]);

// hours null removes the subject from that level for that year.
// max_score is optional: without it a new subject gets 10 and an old one keeps its own.
async function setHours(db, { params, body }) {
  const key = [params.id, uuid(body.level_id), uuid(body.track_id), uuid(body.subject_id)];
  if (body.hours_per_week === null) {
    return one(db, `delete from public.level_subjects
      where academic_year_id = $1 and level_id = $2 and track_id = $3 and subject_id = $4 returning id`, key);
  }
  const hours = body.hours_per_week;
  if (!Number.isInteger(hours) || hours < 0 || hours > 60) throw new ApiError(400, 'bad_hours');
  const max = body.max_score ?? null;
  if (max !== null && (!Number.isInteger(max) || max < 1 || max > 999)) throw new ApiError(400, 'bad_max');
  // A subject that is not in the curriculum defaults is a school extra.
  return one(db,
    `insert into public.level_subjects
       (academic_year_id, level_id, track_id, subject_id, hours_per_week, max_score, is_school_extra)
     values ($1, $2, $3, $4, $5, coalesce($6::numeric, 10), not exists (
       select 1 from public.level_subjects d
       where d.academic_year_id is null and d.level_id = $2 and d.track_id = $3 and d.subject_id = $4))
     on conflict (academic_year_id, level_id, track_id, subject_id)
     do update set hours_per_week = excluded.hours_per_week,
       max_score = coalesce($6::numeric, level_subjects.max_score) returning id`, [...key, hours, max]);
}

// --- Admin: classes ---------------------------------------------------------------

const yearClasses = (db, { params }) => many(db,
  `select c.id, c.name, c.level_id, c.track_id, c.homeroom_teacher_id,
          (select count(*)::int from public.enrollments e where e.class_id = c.id and e.status = 'active') as students
   from public.classes c join public.levels l on l.id = c.level_id
   where c.academic_year_id = $1 order by l.sort_order, c.name`, [params.id]);

async function createClass(db, { body }) {
  const values = [uuid(body.academic_year_id), uuid(body.level_id), uuid(body.track_id),
    text(body.name, 40), optionalUuid(body.homeroom_teacher_id)];
  const pair = await many(db, `select 1 from public.level_subjects
    where academic_year_id is null and level_id = $1 and track_id = $2 limit 1`, [values[1], values[2]]);
  if (!pair.length) throw new ApiError(400, 'bad_track');
  await needRole(db, values[4], 'teacher');
  return one(db,
    `insert into public.classes (academic_year_id, level_id, track_id, name, homeroom_teacher_id)
     values ($1, $2, $3, $4, $5) returning id`, values);
}

// Level and track stay fixed: scores and lessons will depend on them.
async function updateClass(db, { params, body }) {
  const teacher = optionalUuid(body.homeroom_teacher_id);
  await needRole(db, teacher, 'teacher');
  return one(db, 'update public.classes set name = $2, homeroom_teacher_id = $3 where id = $1 returning id',
    [params.id, text(body.name, 40), teacher]);
}

const deleteClass = (db, { params }) => one(db,
  'delete from public.classes where id = $1 returning id', [params.id]);

async function setClassTeacher(db, { params, body }) {
  const subject = uuid(body.subject_id);
  const teacher = optionalUuid(body.teacher_id);
  if (!teacher) {
    await db.query('delete from public.class_teachers where class_id = $1 and subject_id = $2', [params.id, subject]);
    return { id: null };
  }
  const allowed = await classSubjects(db, { params });
  if (!allowed.some((s) => s.subject_id === subject)) throw new ApiError(400, 'invalid');
  await needRole(db, teacher, 'teacher');
  return one(db,
    `insert into public.class_teachers (class_id, subject_id, teacher_id) values ($1, $2, $3)
     on conflict (class_id, subject_id) do update set teacher_id = excluded.teacher_id returning id`,
    [params.id, subject, teacher]);
}

// The stages a teacher may be given classes in.
async function setTeacherStages(db, { params, body }) {
  if (!Array.isArray(body.stage_ids) || !body.stage_ids.length) throw new ApiError(400, 'stage_missing');
  const stages = body.stage_ids.map(uuid);
  await needRole(db, params.id, 'teacher');
  await db.query('select public.set_teacher_stages($1, $2::uuid[])', [params.id, stages]);
  return { id: params.id };
}

// --- Homeroom teacher: the students of the class ---------------------------------------

const homeroomClasses = (db) => many(db,
  'select c.id, c.name from public.classes c where public.is_homeroom_of(c.id) order by c.name');

// The database checks who may do this, and leaves the code and the account alone.
async function saveClassStudent(db, { params, body }) {
  const birth = birthDate(body.birth_date);
  const saved = await one(db, 'select public.save_class_student($1, $2, $3, $4, $5, $6, $7) as id', [params.id, params.student ?? null,
    params.student ? null : studentCode(body.student_code), text(body.full_name_km), optionalText(body.full_name_en), sex(body.sex), birth]);
  await saveDetails(db, saved.id, body.details);
  return saved;
}

async function removeClassStudent(db, { params }) {
  await db.query('select public.remove_class_student($1, $2)', [params.id, params.student]);
  return { id: params.student };
}

// --- Admin: students and parents ------------------------------------------------------

const yearStudents = (db, { params }) => many(db,
  `select s.id, s.student_code, s.full_name_km, s.full_name_en, s.sex, s.birth_date::text as birth_date,
          s.auth_user_id, e.class_id, ${DETAILS_JSON},
          coalesce((select json_agg(json_build_object('id', g.id, 'parent_user_id', g.parent_user_id,
                      'relationship', g.relationship) order by g.created_at)
                    from public.student_guardians g where g.student_id = s.id), '[]') as guardians
   from public.students s
   left join public.enrollments e
     on e.student_id = s.id and e.academic_year_id = $1 and e.status = 'active'
   order by s.student_code`, [params.id]);

async function readStudent(db, body) {
  const birth = birthDate(body.birth_date);
  const account = optionalUuid(body.auth_user_id);
  await needRole(db, account, 'student');
  return [studentCode(body.student_code), text(body.full_name_km), optionalText(body.full_name_en),
    sex(body.sex), birth, account];
}

// Puts the student in one class for that year, or in none.
async function setStudentClass(db, studentId, yearId, classId) {
  if (!yearId) {
    if (classId) throw new ApiError(400, 'missing'); // a class needs its year
    return;
  }
  await db.query(
    `update public.enrollments set status = 'left', end_date = greatest(current_date, start_date)
     where student_id = $1 and academic_year_id = $2 and status = 'active' and class_id is distinct from $3::uuid`,
    [studentId, yearId, classId]);
  if (!classId) return;
  await one(db,
    `insert into public.enrollments (student_id, class_id, academic_year_id)
     select $1, c.id, c.academic_year_id from public.classes c where c.id = $2 and c.academic_year_id = $3
     on conflict (student_id, class_id) do update set status = 'active', end_date = null
     returning id`, [studentId, classId, yearId]);
}

async function createStudent(db, { body }) {
  const { id } = await one(db,
    `insert into public.students (student_code, full_name_km, full_name_en, sex, birth_date, auth_user_id)
     values ($1, $2, $3, $4, $5, $6) returning id`, await readStudent(db, body));
  await setStudentClass(db, id, optionalUuid(body.academic_year_id), optionalUuid(body.class_id));
  await saveDetails(db, id, body.details);
  return { id };
}

async function updateStudent(db, { params, body }) {
  await one(db,
    `update public.students set student_code = $2, full_name_km = $3, full_name_en = $4, sex = $5,
            birth_date = $6, auth_user_id = $7 where id = $1 returning id`,
    [params.id, ...(await readStudent(db, body))]);
  await setStudentClass(db, params.id, optionalUuid(body.academic_year_id), optionalUuid(body.class_id));
  await saveDetails(db, params.id, body.details);
  return { id: params.id };
}

const deleteStudent = (db, { params }) => one(db,
  'delete from public.students where id = $1 returning id', [params.id]);

async function addGuardian(db, { params, body }) {
  const parent = uuid(body.parent_user_id);
  await needRole(db, parent, 'parent');
  return one(db,
    `insert into public.student_guardians (student_id, parent_user_id, relationship)
     values ($1, $2, $3) returning id`, [params.id, parent, optionalText(body.relationship, 40)]);
}

const deleteGuardian = (db, { params }) => one(db,
  'delete from public.student_guardians where id = $1 returning id', [params.id]);

// --- Table --------------------------------------------------------------------------------

const ROUTES = [
  ['GET', '/me', me],
  ['GET', '/students', students],
  ['GET', '/levels', levels],
  ['GET', '/setup', admin(setup)],
  ['GET', '/dashboard', admin(dashboard)],
  ['GET', '/dashboard/teacher', teacherDashboard],
  ['POST', '/years', admin(createYear)],
  ['PUT', '/years/:id', admin(updateYear)],
  ['DELETE', '/years/:id', admin(deleteYear)],
  ['GET', '/years/:id/classes', admin(yearClasses)],
  ['GET', '/years/:id/students', admin(yearStudents)],
  ['GET', '/years/:id/hours', admin(yearHours)],
  ['PUT', '/years/:id/hours', admin(setHours)],
  ['POST', '/subjects', admin(createSubject)],
  ['PUT', '/subjects/:id', admin(updateSubject)],
  ['DELETE', '/subjects/:id', admin(deleteSubject)],
  ['POST', '/classes', admin(createClass)],
  ['PUT', '/classes/:id', admin(updateClass)],
  ['DELETE', '/classes/:id', admin(deleteClass)],
  ['GET', '/classes/:id/subjects', admin(classSubjects)],
  ['PUT', '/classes/:id/teachers', admin(setClassTeacher)],
  ['PUT', '/teachers/:id/stages', admin(setTeacherStages)],
  ['GET', '/accounts/:id/links', admin(accountLinks)],
  ['GET', '/homeroom/classes', homeroomClasses],
  ['POST', '/classes/:id/students', saveClassStudent],
  ['PUT', '/classes/:id/students/:student', saveClassStudent],
  ['DELETE', '/classes/:id/students/:student', removeClassStudent],
  ['POST', '/students', admin(createStudent)],
  ['POST', '/students/import', admin((db, { body }) => importStudents(db, body))],
  ['PUT', '/students/:id', admin(updateStudent)],
  ['DELETE', '/students/:id', admin(deleteStudent)],
  ['POST', '/students/:id/guardians', admin(addGuardian)],
  ['DELETE', '/guardians/:id', admin(deleteGuardian)],
  ...LESSON_ROUTES,
  ...QUIZ_ROUTES,
  ...ASSIGNMENT_ROUTES,
  ...TIMETABLE_ROUTES,
  ...SETTINGS_ROUTES,
  ...TEACHER_ROUTES,
  ...SCORE_ROUTES,
  ...RESULT_ROUTES,
  ...ATTENDANCE_ROUTES,
  ...REPORT_ROUTES,
];

// Answered without an account. Nothing about a person may ever be listed here.
const PUBLIC_ROUTES = { '/brand': brand };
export const findPublic = (method, pathname) => (method === 'GET' && Object.hasOwn(PUBLIC_ROUTES, pathname) ? PUBLIC_ROUTES[pathname] : null);

// Returns { handler, params } or null. ":month" matches 1 to 12, ":date" a real day, other names only a uuid.
export function findRoute(method, pathname) {
  const parts = pathname.split('/').filter(Boolean);
  for (const [routeMethod, pattern, handler] of ROUTES) {
    if (routeMethod !== method) continue;
    const wanted = pattern.split('/').filter(Boolean);
    if (wanted.length !== parts.length) continue;
    const params = {};
    const fits = wanted.every((part, i) => {
      if (!part.startsWith(':')) return part === parts[i];
      params[part.slice(1)] = parts[i];
      if (part === ':date') return isDate(parts[i]);
      return part === ':month' ? /^([1-9]|1[0-2])$/.test(parts[i]) : isUuid(parts[i]);
    });
    if (fits) return { handler, params };
  }
  return null;
}
