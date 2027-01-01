// Results of a class: averages, ranks and grades, and locking and publishing them.
// The database calculates and decides who sees what (BUILD-APP.md sections 6 and 9).
import { many, one } from '../core/db.js';
import { ApiError } from '../core/errors.js';
import { classRules } from './settings.js';
import { isUuid } from '../core/validate.js';

// Numbers are compared in full and rounded to 2 decimals only for the browser.
const LINE = 'x.student_id, round(x.average, 2)::text as average, x.rank, x.grade, x.pass';

// kind: month, monthly, exam, semester or year. A locked or published list is shown
// as it was saved; a draft is calculated now.
export async function classResults(db, { params }) {
  const access = await one(db, `
    select public.is_admin() as can_manage, public.can_view_averages(id) as sees_drafts,
           public.can_view_results(id, 'published') as sees_published
    from public.classes where id = $1`, [params.id]);
  if (!access.sees_published) throw new ApiError(403, 'forbidden');
  const periods = await many(db, `
    select id, type as kind, term_id, month, status from public.result_periods where class_id = $1 and status <> 'draft'`, [params.id]);
  const saved = await many(db, `
    select p.type as kind, p.term_id, p.month, 0 as missing, ${LINE}
    from public.results x join public.result_periods p on p.id = x.result_period_id where p.class_id = $1`, [params.id]);
  const live = access.sees_drafts
    ? await many(db, `select x.kind, x.term_id, x.month, x.missing, ${LINE} from public.live_results($1) x`, [params.id]) : [];
  const isSaved = (l) => periods.some((p) => p.kind === l.kind && p.term_id === l.term_id && p.month === l.month);
  const lines = [...saved, ...live.filter((l) => !isSaved(l))];
  return {
    can_manage: access.can_manage,
    sees_drafts: access.sees_drafts,
    absent_counts: (await classRules(db, params.id)).absent_counts,
    periods: periods.map(({ id, ...p }) => p),
    lines,
    students: await many(db, `select id, student_code, full_name_km, full_name_en from public.students
      where id = any($1::uuid[]) order by student_code`, [[...new Set(lines.map((l) => l.student_id))]]),
  };
}

async function setStatus(db, { params, body }) {
  const { kind, status } = body;
  const term = kind === 'year' ? null : body.term_id;
  const month = kind === 'month' ? body.month : null;
  if (!['month', 'semester', 'year'].includes(kind) || !['draft', 'locked', 'published'].includes(status)
    || (kind !== 'year' && !isUuid(term)) || (kind === 'month' && !(Number.isInteger(month) && month >= 1 && month <= 12))) {
    throw new ApiError(400, 'invalid');
  }
  await one(db, 'select id from public.classes where id = $1', [params.id]);
  await db.query('select public.set_results_status($1, $2, $3, $4, $5)', [params.id, kind, term, month, status]);
  return { status };
}

// Published results of one student, newest first. Only that student's own line.
const learnerResults = (db, { params }) => many(db, `
  select y.name as year_name, c.name as class_name, p.type as kind, t.semester, p.month, p.student_count, ${LINE}
  from public.results x
  join public.result_periods p on p.id = x.result_period_id and p.status = 'published'
  join public.classes c on c.id = p.class_id
  join public.academic_years y on y.id = c.academic_year_id
  left join public.terms t on t.id = p.term_id
  where x.student_id = $1 and (public.is_student_self($1) or public.is_guardian_of($1))
  order by y.start_date desc, (p.type = 'year') desc, t.semester desc, (p.type = 'semester') desc,
    -- months in school-year order, also over the new year
    (p.month - extract(month from t.start_date)::int + 12) % 12 desc`, [params.student]);

export const RESULT_ROUTES = [
  ['GET', '/classes/:id/results', classResults],
  ['PUT', '/classes/:id/results', setStatus],
  ['GET', '/learners/:student/results', learnerResults],
];
