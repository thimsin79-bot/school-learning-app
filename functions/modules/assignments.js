// Homework: teachers give it to a class and mark it; students and parents send work.
import { many, one } from '../core/db.js';
import { ApiError } from '../core/errors.js';
import { checkUploaded, deleteFiles, signRead, signUpload } from '../core/storage.js';
import { date, optionalText, optionalUuid, text, uuid } from '../core/validate.js';

const MAX_FILES = 4;
// Work is due at the end of the day in Cambodia.
const DUE = `to_char(a.due_at at time zone 'Asia/Phnom_Penh', 'YYYY-MM-DD') as due_date`;
const END_OF_DAY = (n) => `(($${n}::date + time '23:59:59') at time zone 'Asia/Phnom_Penh')`;
const folder = (assignmentId, studentId) => `work/${assignmentId}/${studentId}`;
const links = (paths) => Promise.all((paths ?? []).map(async (key) => ({ key, url: await signRead(key) })));

// Text that may be empty, also when it is only spaces.
const note = (value, max) => optionalText(typeof value === 'string' ? value.trim() : value, max) ?? '';

// --- Teachers -----------------------------------------------------------------

// This year's classes with the subjects this person may give homework in.
const workClasses = (db) => many(db, `
  select * from (
    select c.id, c.name, l.sort_order, y.start_date::text as start_date, y.end_date::text as end_date,
      (select json_agg(json_build_object('id', s.id, 'name_km', s.name_km, 'name_en', s.name_en) order by s.code)
       from public.subjects s where public.can_give_work(c.id, s.id)) as subjects
    from public.classes c
    join public.academic_years y on y.id = c.academic_year_id and y.is_current
    join public.levels l on l.id = c.level_id
  ) x where x.subjects is not null order by x.sort_order, x.name`);

async function classWork(db, { params }) {
  const { ok } = await one(db, 'select public.can_give_work($1, $2) as ok', [params.id, params.subject]);
  if (!ok) throw new ApiError(403, 'forbidden');
  return {
    students: (await one(db, `select count(*)::int as n from public.enrollments where class_id = $1 and status = 'active'`, [params.id])).n,
    lessons: await many(db, `
      select l.id, l.title_km, l.title_en, u.number as unit_number
      from public.lessons l
      join public.units u on u.id = l.unit_id
      join public.classes c on c.id = $1 and c.level_id = u.level_id and c.track_id = u.track_id
      where u.subject_id = $2 and l.status = 'published' order by u.number, l.sort_order, l.created_at`, [params.id, params.subject]),
    assignments: await many(db, `
      select a.id, a.lesson_id, a.title, a.body, ${DUE}, a.max_score, a.status,
             count(w.submitted_at)::int as sent, count(w.marked_at)::int as marked
      from public.assignments a left join public.submissions w on w.assignment_id = a.id
      where a.class_id = $1 and a.subject_id = $2
      group by a.id order by a.due_at desc, a.created_at desc`, [params.id, params.subject]),
  };
}

async function readAssignment(db, body, classId, subjectId) {
  const status = body.status ?? 'draft';
  if (status !== 'draft' && status !== 'published') throw new ApiError(400, 'invalid');
  const max = body.max_score ?? null;
  if (max !== null && !(Number.isInteger(max) && max >= 1 && max <= 100)) throw new ApiError(400, 'bad_number');
  const lesson = optionalUuid(body.lesson_id);
  if (lesson) {
    const found = await many(db, `
      select 1 from public.lessons l join public.units u on u.id = l.unit_id
      join public.classes c on c.id = $2 and c.level_id = u.level_id and c.track_id = u.track_id
      where l.id = $1 and u.subject_id = $3 and l.status = 'published'`, [lesson, classId, subjectId]);
    if (!found.length) throw new ApiError(400, 'invalid');
  }
  const values = [text(body.title), note(body.body, 5000), date(body.due_date), max, lesson, status];
  // A day that is over stays allowed, so older homework can be changed.
  const outside = await many(db, `
    select 1 from public.classes c join public.academic_years y on y.id = c.academic_year_id
    where c.id = $1 and $2::date not between y.start_date and y.end_date`, [classId, values[2]]);
  if (outside.length) throw new ApiError(400, 'due_outside_year');
  return values;
}

const createAssignment = async (db, { body }) => one(db,
  `insert into public.assignments (class_id, subject_id, title, body, due_at, max_score, lesson_id, status)
   values ($1, $2, $3, $4, ${END_OF_DAY(5)}, $6, $7, $8) returning id`,
  [uuid(body.class_id), uuid(body.subject_id), ...await readAssignment(db, body, body.class_id, body.subject_id)]);

async function needManager(db, id) {
  const { ok } = await one(db, 'select public.can_manage_work($1) as ok', [id]);
  if (!ok) throw new ApiError(403, 'forbidden');
}

async function updateAssignment(db, { params, body }) {
  await needManager(db, params.id);
  const old = await one(db, 'select class_id, subject_id from public.assignments where id = $1 for update', [params.id]);
  const values = await readAssignment(db, body, old.class_id, old.subject_id);
  // Scores already given must still fit.
  const high = await many(db, 'select 1 from public.submissions where assignment_id = $1 and score > coalesce($2::int, -1) limit 1', [params.id, values[3]]);
  if (high.length) throw new ApiError(400, 'max_too_low');
  return one(db,
    `update public.assignments set title = $2, body = $3, due_at = ${END_OF_DAY(4)}, max_score = $5, lesson_id = $6, status = $7
     where id = $1 returning id`, [params.id, ...values]);
}

const deleteAssignment = (db, { params }) => one(db, 'delete from public.assignments where id = $1 returning id', [params.id]);

// Every student of the class, with the work if there is any.
async function submissions(db, { params }) {
  await needManager(db, params.id);
  const rows = await many(db, `
    select s.id, s.student_code, s.full_name_km, s.full_name_en, w.answer, w.file_paths, w.submitted_at,
           coalesce(w.submitted_at > a.due_at, false) as is_late, w.score::float8 as score, w.teacher_comment, w.marked_at
    from public.assignments a
    join public.enrollments e on e.class_id = a.class_id and e.status = 'active'
    join public.students s on s.id = e.student_id
    left join public.submissions w on w.assignment_id = a.id and w.student_id = s.id
    where a.id = $1 order by s.student_code`, [params.id]);
  return Promise.all(rows.map(async ({ file_paths: paths, ...row }) => ({ ...row, files: await links(paths) })));
}

async function markWork(db, { params, body }) {
  const score = body.score ?? null;
  if (score !== null && !(Number.isFinite(score) && Number(score.toFixed(2)) === score)) throw new ApiError(400, 'bad_score');
  await db.query('select public.mark_work($1, $2, $3, $4)', [params.id, params.student, score, note(body.comment, 1000)]);
  return { id: params.id };
}

// --- Students and parents --------------------------------------------------------

const OPEN = `
  from public.assignments a
  join public.subjects s on s.id = a.subject_id
  left join public.lessons l on l.id = a.lesson_id and l.status = 'published'
  left join public.submissions w on w.assignment_id = a.id and w.student_id = $1
  where public.can_send_work($1, a.id)`;
const FIELDS = `a.id, a.title, ${DUE}, a.due_at < now() as is_over, a.max_score, s.name_km as subject_km, s.name_en as subject_en,
  w.submitted_at is not null as is_sent, coalesce(w.submitted_at > a.due_at, false) as is_late,
  w.marked_at is not null as is_marked, w.score::float8 as score`;

const learnerWork = (db, { params }) => many(db,
  `select ${FIELDS} ${OPEN} order by (w.submitted_at is null and w.marked_at is null) desc, a.due_at desc, a.created_at desc`, [params.student]);

async function learnerTask(db, { params }) {
  const { file_paths: paths, ...row } = await one(db, `
    select ${FIELDS}, a.body, l.id as lesson_id, l.title_km as lesson_km, l.title_en as lesson_en,
           w.answer, w.file_paths, w.teacher_comment
    ${OPEN} and a.id = $2`, [params.student, params.id]);
  return { ...row, files: await links(paths) };
}

async function startPhoto(db, { params, body }) {
  const { ok } = await one(db, 'select public.can_send_work($1, $2) as ok', [params.student, params.id]);
  if (!ok) throw new ApiError(403, 'forbidden');
  return signUpload(folder(params.id, params.student), 'image', body.content_type);
}

async function sendWork(db, { params, body }) {
  const { ok } = await one(db, 'select public.can_send_work($1, $2) as ok', [params.student, params.id]);
  if (!ok) throw new ApiError(403, 'forbidden');
  const files = body.files ?? [];
  if (!Array.isArray(files) || files.length > MAX_FILES || new Set(files).size !== files.length) throw new ApiError(400, 'invalid');
  const answer = note(body.answer, 5000);
  if (!answer && !files.length) throw new ApiError(400, 'empty_work');
  // Only photos sent for this student and this homework.
  await Promise.all(files.map((key) => checkUploaded(folder(params.id, params.student), 'image', key)));
  const { old } = await one(db, 'select public.send_work($1, $2, $3, $4) as old', [params.student, params.id, answer, files]);
  await deleteFiles(old);
  return { id: params.id };
}

export const ASSIGNMENT_ROUTES = [
  ['GET', '/assignments/classes', workClasses],
  ['GET', '/classes/:id/assignments/:subject', classWork],
  ['POST', '/assignments', createAssignment],
  ['PUT', '/assignments/:id', updateAssignment],
  ['DELETE', '/assignments/:id', deleteAssignment],
  ['GET', '/assignments/:id/submissions', submissions],
  ['PUT', '/assignments/:id/submissions/:student', markWork],
  ['GET', '/learners/:student/assignments', learnerWork],
  ['GET', '/learners/:student/assignments/:id', learnerTask],
  ['POST', '/learners/:student/assignments/:id/files', startPhoto],
  ['PUT', '/learners/:student/assignments/:id', sendWork],
];
