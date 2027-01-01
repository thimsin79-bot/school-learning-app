// What a printed score list or report card needs besides the results: the scores of
// each subject and the days absent. For admins and the homeroom teacher.
import { many } from '../core/db.js';
import { ApiError } from '../core/errors.js';
import { classRules } from './settings.js';

// With a month: that monthly test. With only a term: the semester exam. Without: the year,
// which has no scores of its own.
async function report(db, { params }) {
  const { id, term = null, month = null } = params;
  const [head] = await many(db, 'select * from public.report_head($1)', [id]);
  if (!head) throw new ApiError(403, 'forbidden');
  return {
    ...head,
    rules: await classRules(db, id),
    subjects: await many(db, 'select id, name_km, name_en, max_score::float8 as max_score, hours, hours_of from public.report_subjects($1)', [id]),
    students: await many(db, `
      select s.id, s.sex, s.birth_date::text as birth_date, s.full_name_en as latin
      from public.enrollments e join public.students s on s.id = e.student_id where e.class_id = $1`, [id]),
    scores: term ? await many(db, `
      select s.student_id, a.subject_id, s.score::float8 as score, s.status
      from public.assessments a join public.scores s on s.assessment_id = a.id
      where a.class_id = $1 and a.term_id = $2 and a.month is not distinct from $3::smallint
        and (s.score is not null or s.status <> 'scored')`, [id, term, month]) : [],
    attendance: await many(db, `
      select a.student_id, ${['late', 'permission', 'absent'].map((s) => `(count(*) filter (where a.status = '${s}'))::int as ${s}`).join()}
      from public.attendance a
      left join public.terms t on t.id = $2
      where a.class_id = $1
        and ($2::uuid is null or a.date between t.start_date and t.end_date)
        and ($3::int is null or extract(month from a.date) = $3::int)
      group by a.student_id`, [id, term, month]),
  };
}

export const REPORT_ROUTES = [
  ['GET', '/classes/:id/report', report],
  ['GET', '/classes/:id/report/:term', report],
  ['GET', '/classes/:id/report/:term/:month', report],
];
