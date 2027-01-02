// Moving students to the next school year. A student gets a new place in a class of the
// later year. Nothing of the old year is changed: its class, scores and results stay.
import { admin } from '../core/access.js';
import { many, one } from '../core/db.js';
import { ApiError } from '../core/errors.js';
import { uuid } from '../core/validate.js';

// SQL for the year result of each student of a class: the locked one, or else the live one.
// klass is written in the code, never text from a request.
export const yearResults = (klass) => `
  select r.student_id, r.average, r.pass from public.results r
  join public.result_periods p on p.id = r.result_period_id
  where p.class_id = ${klass} and p.type = 'year' and p.status <> 'draft'
  union all
  select l.student_id, l.average, l.pass from public.live_results(${klass}) l
  where l.kind = 'year' and not exists (select 1 from public.result_periods p
    where p.class_id = ${klass} and p.type = 'year' and p.status <> 'draft')`;

// The old class with the place of its level, and the later year.
async function readPlace(db, classId, yearId) {
  const place = await one(db, `
    select c.level_id, c.track_id, y.start_date > old.start_date as is_later, y.start_date::text as starts,
           (select n.id from public.levels n where n.sort_order > l.sort_order order by n.sort_order limit 1) as next_level_id
    from public.classes c
    join public.levels l on l.id = c.level_id
    join public.academic_years old on old.id = c.academic_year_id
    join public.academic_years y on y.id = $2
    where c.id = $1`, [classId, yearId]);
  if (!place.is_later) throw new ApiError(400, 'year_not_later');
  return place;
}

// The students of the old class, their result of the year, and where they are in the later year.
async function seePromotion(db, { params }) {
  const { next_level_id } = await readPlace(db, params.id, params.year);
  const students = await many(db, `
    select s.id, s.student_code, s.full_name_km, s.full_name_en,
           round(x.average, 2)::text as average, x.pass, c.name as placed_in, g.finished_on::text as finished_on
    from public.enrollments e
    join public.students s on s.id = e.student_id
    left join (${yearResults('$1')}) x on x.student_id = s.id
    left join public.enrollments n on n.student_id = s.id and n.academic_year_id = $2 and n.status = 'active'
    left join public.classes c on c.id = n.class_id
    left join public.graduates g on g.student_id = s.id
    where e.class_id = $1 and e.status = 'active'
    order by s.student_code`, [params.id, params.year]);
  return { next_level_id, students };
}

// body: { year_id, moves: [{ student_id, class_id }] }. All are saved, or none.
async function promote(db, { params, body }) {
  const year = uuid(body.year_id);
  if (!Array.isArray(body.moves) || !body.moves.length) throw new ApiError(400, 'missing');
  const moves = body.moves.map((m) => ({ student: uuid(m?.student_id), klass: uuid(m?.class_id) }));
  const ids = moves.map((m) => m.student);
  if (new Set(ids).size !== ids.length) throw new ApiError(400, 'invalid');
  const place = await readPlace(db, params.id, year);

  // One level up, or the same level again.
  const targets = await many(db, `select id from public.classes where academic_year_id = $1
    and (level_id = $2 or (level_id = $3 and track_id = $4))`, [year, place.next_level_id, place.level_id, place.track_id]);
  if (moves.some((m) => !targets.some((c) => c.id === m.klass))) throw new ApiError(400, 'wrong_level');

  const here = await many(db, `select student_id as id from public.enrollments
    where class_id = $1 and status = 'active' and student_id = any($2::uuid[])`, [params.id, ids]);
  const strangers = ids.filter((id) => !here.some((s) => s.id === id));
  if (strangers.length) throw new ApiError(400, 'not_in_class', strangers);
  const placed = await many(db, `select student_id as id from public.enrollments
    where academic_year_id = $1 and status = 'active' and student_id = any($2::uuid[])`, [year, ids]);
  if (placed.length) throw new ApiError(409, 'already_placed', placed.map((s) => s.id));

  const finished = await many(db, 'select student_id as id from public.graduates where student_id = any($1::uuid[])', [ids]);
  if (finished.length) throw new ApiError(409, 'already_finished', finished.map((s) => s.id));

  await db.query(`
    insert into public.enrollments (student_id, class_id, academic_year_id, start_date)
    select m.student, m.klass, $3, $4 from unnest($1::uuid[], $2::uuid[]) as m(student, klass)
    on conflict (student_id, class_id) do update set status = 'active', end_date = null`,
  [ids, moves.map((m) => m.klass), year, place.starts]);
  return { saved: moves.length };
}

// Opens the classes of another year here too: names and levels, without teachers and
// students. A class name that is already there is left alone.
async function copyClasses(db, { params, body }) {
  const from = uuid(body.from_year_id);
  await one(db, 'select id from public.academic_years where id = $1', [params.id]);
  const added = await many(db, `
    insert into public.classes (academic_year_id, level_id, track_id, name)
    select $1, level_id, track_id, name from public.classes where academic_year_id = $2
    on conflict do nothing returning id`, [params.id, from]);
  return { added: added.length };
}

export const PROMOTION_ROUTES = [
  ['GET', '/classes/:id/promotion/:year', admin(seePromotion)],
  ['POST', '/classes/:id/promotion', admin(promote)],
  ['POST', '/years/:id/classes', admin(copyClasses)],
];
