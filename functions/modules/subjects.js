// Levels, subjects, and the hours per week and maximum score of a year.
import { admin } from '../core/access.js';
import { many, one } from '../core/db.js';
import { ApiError } from '../core/errors.js';
import { text, uuid } from '../core/validate.js';

const levels = (db) => many(db,
  'select code, name_km, name_en, sort_order from public.levels order by sort_order');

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

export const SUBJECT_ROUTES = [
  ['GET', '/levels', levels],
  ['GET', '/years/:id/hours', admin(yearHours)],
  ['PUT', '/years/:id/hours', admin(setHours)],
  ['POST', '/subjects', admin(createSubject)],
  ['PUT', '/subjects/:id', admin(updateSubject)],
  ['DELETE', '/subjects/:id', admin(deleteSubject)],
];
