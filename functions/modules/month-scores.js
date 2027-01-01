// One monthly test of a class with all its subjects side by side: the scores to enter,
// and the averages and ranks. Built on the same checks as one subject (scores.js).
import { many, one } from '../core/db.js';
import { ApiError } from '../core/errors.js';
import { isUuid } from '../core/validate.js';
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

async function readMonth(db, { params: { id, term, month } }) {
  const head = await one(db, `
    select public.can_view_averages(c.id) as sees_drafts, public.is_admin() as is_admin,
           public.can_view_results(c.id, 'published') as sees_published,
           public.is_admin() or public.is_teacher_of_class(c.id) as is_staff,
           public.test_locked(c.id, t.id, $3::smallint) as locked, $3::smallint = any(t.test_months) as has_test
    from public.classes c join public.terms t on t.id = $2 and t.academic_year_id = c.academic_year_id
    where c.id = $1`, [id, term, month]);
  if (!head.is_staff) throw new ApiError(403, 'forbidden');
  if (!head.has_test) throw new ApiError(400, 'no_test');
  const subjects = await many(db, head.sees_drafts ? SUBJECTS_ALL : SUBJECTS_OWN, [id]);
  const period = (await many(db, `select id, status from public.result_periods
    where class_id = $1 and type = 'month' and term_id = $2 and month = $3`, [id, term, month]))[0];
  const status = period?.status ?? 'draft';
  // A locked or published list is shown as it was saved; a draft is calculated now.
  let results = null;
  if (status !== 'draft' && (head.sees_drafts || (head.sees_published && status === 'published'))) {
    results = await many(db, `select student_id, round(average, 2)::text as average, 0 as missing, rank, grade
      from public.results where result_period_id = $1`, [period.id]);
  } else if (status === 'draft' && head.sees_drafts) {
    results = await many(db, `select student_id, round(average, 2)::text as average, missing, rank, grade
      from public.live_results($1) where kind = 'month' and term_id = $2 and month = $3`, [id, term, month]);
  }
  return {
    status,
    locked: head.locked,
    sees_drafts: head.sees_drafts,
    absent_counts: (await classRules(db, id)).absent_counts,
    // After locking only an admin changes scores, with a reason.
    subjects: subjects.map((s) => ({ ...s, can_edit: s.can_edit && (!head.locked || head.is_admin) })),
    students: await many(db, `
      select st.id, st.student_code, st.full_name_km, st.full_name_en, st.sex
      from public.enrollments e join public.students st on st.id = e.student_id
      where e.class_id = $1 and e.status = 'active' order by st.student_code`, [id]),
    scores: await many(db, `
      select s.student_id, a.subject_id, s.score::float8 as score, s.status, ${VERSION} as seen
      from public.assessments a join public.scores s on s.assessment_id = a.id
      where a.class_id = $1 and a.term_id = $2 and a.month = $3 and a.subject_id = any($4::uuid[])`,
    [id, term, month, subjects.map((s) => s.id)]),
    results,
  };
}

// body.scores: the changed boxes { subject_id, student_id, score, status, seen }, of any
// subjects. All are saved, or none. Wrong boxes are named "student|subject".
async function saveMonth(db, { params, body }) {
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
  ['GET', '/classes/:id/month-scores/:term/:month', readMonth],
  ['PUT', '/classes/:id/month-scores/:term/:month', saveMonth],
];
