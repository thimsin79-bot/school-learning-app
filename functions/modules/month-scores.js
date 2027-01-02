// A class with all its subjects side by side, for a month, a semester or the year: the scores
// to enter, and the averages, grades and ranks. Built on the same checks as one subject (scores.js).
import { many, one } from '../core/db.js';
import { ApiError } from '../core/errors.js';
import { isUuid } from '../core/validate.js';
import { classResults } from './results.js';
import { findSheet, saveScores, VERSION } from './scores.js';
import { classRules } from './settings.js';

// Someone who sees the averages gets exactly the subjects that count in them, in the order
// of the printed list. A subject teacher gets the subjects they may see.
const SUBJECTS_ALL = `
  select r.id, r.name_km, r.name_en, r.max_score::float8 as max_score, public.can_enter_scores($1, r.id) as can_edit
  from public.report_subjects($1) r`;
const SUBJECTS_OWN = `
  select s.id, s.name_km, s.name_en, public.score_max($1, s.id)::float8 as max_score, public.can_enter_scores($1, s.id) as can_edit
  from public.subjects s
  where public.can_view_scores($1, s.id) and public.score_max($1, s.id) is not null
    and exists (select 1 from public.class_teachers ct where ct.class_id = $1 and ct.subject_id = s.id)
  order by s.code`;

// The result of each subject on 10, with the same steps as the averages: a month as it is,
// a semester = (average of its months + exam) / 2, a year = the average of both semesters.
// Nothing is shown while a score is missing. Exempt, and absent if the year says so, are left out.
// rank is the place in that subject: equal results share it, and nobody has one while a score of
// the subject is missing in the class. ranked: how many students have a result.
const SUBJECT_RESULTS = `
  with tests as (
    select t.id as term_id, m.month, sub.id as subject_id, e.student_id, v.id is null as missing,
      case when v.status = 'scored' then v.score * 10 / a.max_score
           when v.status = 'absent' and $5 then 0 end as points
    from public.classes c
    join public.terms t on t.academic_year_id = c.academic_year_id and ($2::uuid is null or t.id = $2)
    cross join lateral (select unnest(t.test_months) as month union select null) m
    join public.enrollments e on e.class_id = c.id and e.status = 'active'
    cross join unnest($4::uuid[]) sub(id)
    left join public.assessments a on a.class_id = c.id and a.subject_id = sub.id and a.term_id = t.id and a.month is not distinct from m.month
    left join public.scores v on v.assessment_id = a.id and v.student_id = e.student_id and (v.score is not null or v.status <> 'scored')
    where c.id = $1 and ($3::smallint is null or m.month = $3)
  ), semesters as (
    select student_id, subject_id, term_id, bool_or(missing) as missing,
      case when not bool_or(missing) then (avg(points) filter (where month is not null) + max(points) filter (where month is null)) / 2 end as points
    from tests group by student_id, subject_id, term_id
  ), lines as (
    select student_id, subject_id, missing, points from tests where $3::smallint is not null
    union all select student_id, subject_id, missing, points from semesters where $3::smallint is null and $2::uuid is not null
    union all select student_id, subject_id, bool_or(missing), case when count(points) = 2 then avg(points) end from semesters where $2::uuid is null group by 1, 2
  ), places as (
    select student_id, subject_id, points, (count(points) over same)::int as ranked,
      case when not bool_or(missing) over same
        then (rank() over (partition by subject_id order by round(points, 10) desc nulls last))::int end as rank
    from lines window same as (partition by subject_id)
  )
  select student_id, subject_id, rank, ranked, round(points, 2)::float8 as points, round(points, 10)::float8 as exact from places where points is not null`;

const GRADES = ['a', 'b', 'c', 'd', 'e'];
const gradeOf = (points, rules) => (GRADES.find((g) => points >= rules[`grade_${g}`]) ?? 'f').toUpperCase();

// With a month: that monthly test. With only a term: the semester, whose scores to enter are
// the exam. Without: the year, which has no scores of its own.
async function readTable(db, { params }) {
  const { id, term = null, month = null } = params;
  const head = await one(db, `
    select public.can_view_averages(c.id) as sees_drafts, public.is_admin() as is_admin,
           public.can_view_results(c.id, 'published') as sees_published,
           public.is_admin() or public.is_teacher_of_class(c.id) as is_staff,
           t.id is not null and public.test_locked(c.id, t.id, $3::smallint) as locked,
           $3::smallint is null or $3 = any(t.test_months) as has_test
    from public.classes c left join public.terms t on t.id = $2 and t.academic_year_id = c.academic_year_id
    where c.id = $1 and ($2::uuid is null or t.id is not null)`, [id, term, month]);
  if (!head.is_staff) throw new ApiError(403, 'forbidden');
  if (!head.has_test) throw new ApiError(400, 'no_test');
  const rules = await classRules(db, id);
  const subjects = await many(db, head.sees_drafts ? SUBJECTS_ALL : SUBJECTS_OWN, [id]);
  const ids = subjects.map((s) => s.id);
  const kind = month ? 'month' : term ? 'semester' : 'year';
  const all = head.sees_published ? await classResults(db, { params }) : { periods: [], lines: [] };
  const isThis = (x) => x.kind === kind && x.term_id === term && x.month === (month && Number(month));
  const status = all.periods.find(isThis)?.status ?? 'draft';
  // The averages this one is made of, for who may see them before they are published.
  const isPart = (x) => (kind === 'semester' ? x.term_id === term && ['month', 'monthly', 'exam'].includes(x.kind) : kind === 'year' && x.kind === 'semester');
  const results = all.lines.filter(isThis);
  return {
    kind,
    status,
    locked: head.locked,
    sees_drafts: head.sees_drafts,
    absent_counts: rules.absent_counts,
    // After locking only an admin changes scores, with a reason.
    subjects: subjects.map((s) => ({ ...s, can_edit: kind !== 'year' && s.can_edit && (!head.locked || head.is_admin) })),
    students: await many(db, `
      select st.id, st.student_code, st.full_name_km, st.full_name_en, st.sex
      from public.enrollments e join public.students st on st.id = e.student_id
      where e.class_id = $1 and e.status = 'active' order by st.student_code`, [id]),
    scores: kind === 'year' ? [] : await many(db, `
      select s.student_id, a.subject_id, s.score::float8 as score, s.status, ${VERSION} as seen
      from public.assessments a join public.scores s on s.assessment_id = a.id
      where a.class_id = $1 and a.term_id = $2 and a.month is not distinct from $3::smallint and a.subject_id = any($4::uuid[])`, [id, term, month, ids]),
    subject_results: (await many(db, SUBJECT_RESULTS, [id, term, month, ids, rules.absent_counts]))
      .map(({ exact, ...r }) => ({ ...r, grade: gradeOf(exact, rules), pass: exact >= rules.pass_mark })),
    results: head.sees_drafts || results.length ? results : null,
    parts: head.sees_drafts ? all.lines.filter(isPart) : [],
  };
}

// body.scores: the changed boxes { subject_id, student_id, score, status, seen }, of any
// subjects. All are saved, or none. Wrong boxes are named "student|subject".
async function saveTable(db, { params, body }) {
  const rows = Array.isArray(body.scores) ? body.scores : [];
  if (!rows.length || rows.some((r) => !isUuid(r?.subject_id))) throw new ApiError(400, 'invalid');
  // Always in the same order, so two people saving never wait for each other.
  const subjects = [...new Set(rows.map((r) => r.subject_id.toLowerCase()))].sort();
  for (const subject of subjects) await findSheet(db, { ...params, subject }); // no right: nothing is tried
  for (const subject of subjects) {
    const scores = rows.filter((r) => r.subject_id.toLowerCase() === subject).map(({ subject_id, ...r }) => r);
    try {
      await saveScores(db, { params: { ...params, subject }, body: { scores, reason: body.reason } });
    } catch (err) {
      if (err instanceof ApiError && err.rows) err.rows = err.rows.map((student) => `${student}|${subject}`);
      throw err;
    }
  }
  return { saved: rows.length };
}

export const MONTH_SCORE_ROUTES = [
  ['GET', '/classes/:id/month-scores', readTable],
  ['GET', '/classes/:id/month-scores/:term', readTable],
  ['GET', '/classes/:id/month-scores/:term/:month', readTable],
  ['PUT', '/classes/:id/month-scores/:term', saveTable], // the semester exam
  ['PUT', '/classes/:id/month-scores/:term/:month', saveTable],
];
