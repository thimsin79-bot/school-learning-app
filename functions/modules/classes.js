// Classes of a year, and who teaches them.
import { admin, needAccountRole } from '../core/access.js';
import { classSubjects } from './class-subjects.js';
import { many, one } from '../core/db.js';
import { ApiError } from '../core/errors.js';
import { optionalUuid, text, uuid } from '../core/validate.js';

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
  await needAccountRole(db, values[4], 'teacher');
  return one(db,
    `insert into public.classes (academic_year_id, level_id, track_id, name, homeroom_teacher_id)
     values ($1, $2, $3, $4, $5) returning id`, values);
}

// Level and track stay fixed: scores and lessons will depend on them.
async function updateClass(db, { params, body }) {
  const teacher = optionalUuid(body.homeroom_teacher_id);
  await needAccountRole(db, teacher, 'teacher');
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
  await needAccountRole(db, teacher, 'teacher');
  return one(db,
    `insert into public.class_teachers (class_id, subject_id, teacher_id) values ($1, $2, $3)
     on conflict (class_id, subject_id) do update set teacher_id = excluded.teacher_id returning id`,
    [params.id, subject, teacher]);
}

// The stages a teacher may be given classes in.
async function setTeacherStages(db, { params, body }) {
  if (!Array.isArray(body.stage_ids) || !body.stage_ids.length) throw new ApiError(400, 'stage_missing');
  const stages = body.stage_ids.map(uuid);
  await needAccountRole(db, params.id, 'teacher');
  await db.query('select public.set_teacher_stages($1, $2::uuid[])', [params.id, stages]);
  return { id: params.id };
}

export const CLASS_ROUTES = [
  ['GET', '/years/:id/classes', admin(yearClasses)],
  ['POST', '/classes', admin(createClass)],
  ['PUT', '/classes/:id', admin(updateClass)],
  ['DELETE', '/classes/:id', admin(deleteClass)],
  ['GET', '/classes/:id/subjects', admin(classSubjects)],
  ['PUT', '/classes/:id/teachers', admin(setClassTeacher)],
  ['PUT', '/teachers/:id/stages', admin(setTeacherStages)],
];
