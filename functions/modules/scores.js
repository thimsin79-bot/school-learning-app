// Monthly and semester scores. Row Level Security decides who sees and changes what; the
// database also checks the maximum, the class, and writes who changed a score.
import { many, one } from '../core/db.js';
import { ApiError } from '../core/errors.js';
import { isUuid, optionalText } from '../core/validate.js';

const MAX_ROWS = 500;
const STATUSES = ['scored', 'absent', 'exempt'];
// Exact to the microsecond, so a change by someone else is always noticed.
export const VERSION = `to_char(s.updated_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

// This year's classes of the signed-in teacher, with the subjects they may see.
export const scoreClasses = (db) => many(db, `
  select c.id, c.name, y.name as year_name, c.level_id, c.track_id, l.name_km as level_km, l.name_en as level_en,
    t.code as track_code, t.name_km as track_km, t.name_en as track_en,
    st.code as stage_code, st.name_km as stage_km, st.name_en as stage_en, exists (select 1 from public.result_periods r where r.class_id = c.id and r.status = 'published')
      or public.can_view_averages(c.id) as has_results,
    coalesce((select json_agg(json_build_object('id', t.id, 'semester', t.semester, 'test_months', t.test_months,
                'start_date', t.start_date::text, 'end_date', t.end_date::text) order by t.semester)
              from public.terms t where t.academic_year_id = c.academic_year_id), '[]') as terms,
    coalesce((select json_agg(json_build_object('id', s.id, 'name_km', s.name_km, 'name_en', s.name_en,
                'can_edit', public.can_enter_scores(c.id, s.id)) order by s.code)
              from public.subjects s
              where public.can_view_scores(c.id, s.id) and public.score_max(c.id, s.id) is not null
                and (
                  exists (select 1 from public.class_teachers ct where ct.class_id = c.id and ct.subject_id = s.id)
                  or exists (select 1 from public.level_subjects ls
                             where ls.academic_year_id = c.academic_year_id and ls.level_id = c.level_id
                               and ls.track_id = c.track_id and ls.subject_id = s.id and ls.hours_per_week > 0)
                )), '[]') as subjects
  from public.classes c
  join public.academic_years y on y.id = c.academic_year_id and y.is_current
  join public.levels l on l.id = c.level_id
  join public.stages st on st.id = l.stage_id
  join public.tracks t on t.id = c.track_id
  where public.is_admin() or public.is_teacher_of_class(c.id)
  order by l.sort_order, c.name`);

// The sheet itself may not exist yet: it is made when the first score is saved.
// month: a monthly test. Without it: the semester exam.
export async function findSheet(db, { id, subject, term, month = null }) {
  const sheet = await one(db, `
    select public.can_view_scores(c.id, $2) as can_view, public.can_enter_scores(c.id, $2) as can_edit, a.id,
           public.test_locked(c.id, t.id, $4::smallint) as locked, public.is_admin() as is_admin,
           $4::smallint is null or $4 = any(t.test_months) as has_test,
           coalesce(a.max_score, public.score_max(c.id, $2))::float8 as max_score
    from public.classes c
    join public.terms t on t.id = $3 and t.academic_year_id = c.academic_year_id
    left join public.assessments a
      on a.class_id = c.id and a.subject_id = $2 and a.term_id = t.id and a.month is not distinct from $4
    where c.id = $1`, [id, subject, term, month]);
  if (!sheet.can_view) throw new ApiError(403, 'forbidden');
  if (sheet.max_score === null) throw new ApiError(400, 'no_scores');
  if (!sheet.has_test) throw new ApiError(400, 'no_test');
  // After locking only an admin changes scores, with a reason.
  return { ...sheet, can_edit: sheet.can_edit && (!sheet.locked || sheet.is_admin) };
}

async function readScores(db, { params }) {
  const { id, max_score, can_edit, locked } = await findSheet(db, params);
  return {
    max_score,
    can_edit,
    locked,
    rows: await many(db, `
      select st.id, st.student_code, st.full_name_km, st.full_name_en, s.score::float8 as score,
             coalesce(s.status, 'scored') as status,
             ${VERSION} as changed_at, who.name as changed_by
      from public.enrollments e
      join public.students st on st.id = e.student_id
      left join public.scores s on s.student_id = st.id and s.assessment_id = $2
      left join public.score_editors($2) who on who.student_id = st.id
      where e.class_id = $1 and e.status = 'active'
      order by st.student_code`, [params.id, id]),
  };
}

const isScore = ({ score: value, status }, max) => (value === null && STATUSES.includes(status))
  || (status === 'scored' && typeof value === 'number' && value >= 0 && value <= max && Number(value.toFixed(2)) === value);

// body.scores: the changed rows { student_id, score, status, seen }. score null clears it.
// status absent or exempt has no score; without a status it is 'scored'.
// seen is the changed_at the page was showing. All rows are saved, or none.
export async function saveScores(db, { params, body }) {
  const month = params.month ?? null;
  const rows = Array.isArray(body.scores) ? body.scores.map((r) => ({ status: 'scored', ...r })) : [];
  if (!rows.length || rows.length > MAX_ROWS
    || rows.some((r) => !isUuid(r.student_id)) || new Set(rows.map((r) => r.student_id)).size !== rows.length) {
    throw new ApiError(400, 'invalid');
  }
  const sheet = await findSheet(db, params);
  if (!sheet.can_edit) throw sheet.locked ? new ApiError(409, 'results_locked') : new ApiError(403, 'forbidden');
  const reason = optionalText(body.reason, 200);
  if (sheet.locked && !reason) throw new ApiError(400, 'reason_missing');
  await db.query("select set_config('app.score_reason', $1, true)", [reason ?? '']); // for the history
  const bad = rows.filter((r) => !isScore(r, sheet.max_score));
  if (bad.length) throw new ApiError(400, 'bad_score', bad.map((r) => r.student_id));

  // Two people saving the same sheet take turns.
  await db.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [`scores ${params.id} ${params.subject} ${params.term} ${month}`]);
  await db.query(`insert into public.assessments (class_id, subject_id, term_id, type, month)
    values ($1, $2, $3, case when $4::smallint is null then 'semester_exam' else 'monthly' end, $4) on conflict do nothing`,
  [params.id, params.subject, params.term, month]);
  const { id } = await one(db, `select id from public.assessments
    where class_id = $1 and subject_id = $2 and term_id = $3 and month is not distinct from $4::smallint`,
  [params.id, params.subject, params.term, month]);
  const now = new Map((await many(db, `select s.student_id, ${VERSION} as version from public.scores s
    where s.assessment_id = $1`, [id])).map((r) => [r.student_id, r.version]));
  const changed = rows.filter((r) => (now.get(r.student_id) ?? null) !== (r.seen ?? null));
  if (changed.length) throw new ApiError(409, 'score_conflict', changed.map((r) => r.student_id));

  await db.query(`
    insert into public.scores (assessment_id, student_id, score, status)
    select $1, r.* from unnest($2::uuid[], $3::numeric[], $4::text[]) r(student_id, score, status)
    on conflict (assessment_id, student_id) do update set score = excluded.score, status = excluded.status
      where scores.score is distinct from excluded.score or scores.status <> excluded.status`,
  [id, rows.map((r) => r.student_id), rows.map((r) => r.score), rows.map((r) => r.status)]);
  return { saved: rows.length };
}

export const SCORE_ROUTES = [
  ['GET', '/scores/classes', scoreClasses],
  ['GET', '/classes/:id/scores/:subject/:term', readScores],
  ['PUT', '/classes/:id/scores/:subject/:term', saveScores],
  ['GET', '/classes/:id/scores/:subject/:term/:month', readScores],
  ['PUT', '/classes/:id/scores/:subject/:term/:month', saveScores],
];
