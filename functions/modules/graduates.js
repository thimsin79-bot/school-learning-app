// The record of students who finished school in the highest level.
import { admin } from '../core/access.js';
import { many, one } from '../core/db.js';
import { ApiError } from '../core/errors.js';
import { date, schoolToday, uuid } from '../core/validate.js';
import { yearResults } from './promotion.js';

// The students of the highest level in this year, finished or not. A record stays in the
// list also when the student was taken out of the class later.
const yearGraduates = (db, { params }) => many(db, `
  select s.id, s.student_code, s.full_name_km, s.full_name_en, s.sex, s.birth_date::text as birth_date,
         c.id as class_id, c.name as class_name, c.level_id, c.track_id,
         round(x.average, 2)::text as average, x.pass, g.id as record_id, g.finished_on::text as finished_on,
         (select n.name from public.enrollments o join public.classes n on n.id = o.class_id
          join public.academic_years ny on ny.id = o.academic_year_id
          where o.student_id = s.id and o.status = 'active' and ny.start_date > y.start_date
          order by ny.start_date limit 1) as placed_in
  from public.classes c
  join public.academic_years y on y.id = c.academic_year_id
  join public.levels l on l.id = c.level_id and l.sort_order = (select max(sort_order) from public.levels)
  join public.enrollments e on e.class_id = c.id
  join public.students s on s.id = e.student_id
  left join public.graduates g on g.student_id = s.id and g.class_id = c.id
  left join lateral (${yearResults('c.id')}) x on x.student_id = s.id
  where c.academic_year_id = $1 and (e.status = 'active' or g.id is not null)
  order by c.name, s.student_code`, [params.id]);

// body: { finished_on, student_ids }. All are saved, or none.
async function finish(db, { params, body }) {
  const day = date(body.finished_on);
  if (!Array.isArray(body.student_ids) || !body.student_ids.length) throw new ApiError(400, 'missing');
  const ids = body.student_ids.map(uuid);
  if (new Set(ids).size !== ids.length) throw new ApiError(400, 'invalid');
  const { start } = await one(db, `select y.start_date::text as start from public.classes c
    join public.academic_years y on y.id = c.academic_year_id where c.id = $1`, [params.id]);
  if (day < start || day > schoolToday()) throw new ApiError(400, 'finish_date');

  const done = await many(db, 'select student_id as id from public.graduates where student_id = any($1::uuid[])', [ids]);
  if (done.length) throw new ApiError(409, 'already_finished', done.map((s) => s.id));
  const placed = await many(db, `select distinct e.student_id as id from public.enrollments e
    join public.academic_years y on y.id = e.academic_year_id
    where e.status = 'active' and y.start_date > $2 and e.student_id = any($1::uuid[])`, [ids, start]);
  if (placed.length) throw new ApiError(409, 'already_placed', placed.map((s) => s.id));

  await db.query(`insert into public.graduates (student_id, class_id, finished_on)
    select id, $2, $3 from unnest($1::uuid[]) as s(id)`, [ids, params.id, day]);
  return { saved: ids.length };
}

const undo = (db, { params }) => one(db, 'delete from public.graduates where id = $1 returning id', [params.id]);

export const GRADUATE_ROUTES = [
  ['GET', '/years/:id/graduates', admin(yearGraduates)],
  ['POST', '/classes/:id/graduates', admin(finish)],
  ['DELETE', '/graduates/:id', admin(undo)],
];
