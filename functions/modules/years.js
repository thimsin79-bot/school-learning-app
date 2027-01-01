// Academic years with their semesters and test months.
import { admin } from '../core/access.js';
import { one } from '../core/db.js';
import { ApiError } from '../core/errors.js';
import { date, text } from '../core/validate.js';

// Every month (1 to 12) that has a day between two dates.
export function monthsBetween(start, end) {
  const months = [];
  const [last, day] = [end.slice(0, 7), new Date(`${start.slice(0, 7)}-01T00:00:00Z`)];
  while (day.toISOString().slice(0, 7) <= last && months.length < 12) {
    months.push(day.getUTCMonth() + 1);
    day.setUTCMonth(day.getUTCMonth() + 1);
  }
  return months;
}

// The months with a monthly test. Undefined keeps what is saved.
function readTestMonths(value, start, end) {
  if (value === undefined) return null;
  if (!Array.isArray(value) || new Set(value).size !== value.length) throw new ApiError(400, 'invalid');
  const inside = monthsBetween(start, end);
  if (value.some((month) => !inside.includes(month))) throw new ApiError(400, 'bad_month');
  return inside.filter((month) => value.includes(month));
}

function readYear(body) {
  const year = {
    name: text(body.name, 30),
    start: date(body.start_date),
    end: date(body.end_date),
    current: body.is_current === true,
    terms: [],
  };
  if (year.end <= year.start) throw new ApiError(400, 'date_order');
  const terms = body.terms ?? [];
  if (!Array.isArray(terms)) throw new ApiError(400, 'invalid');
  for (const semester of [1, 2]) {
    const term = terms.find((t) => t?.semester === semester);
    if (!term || (!term.start_date && !term.end_date)) continue;
    const start = date(term.start_date);
    const end = date(term.end_date);
    if (end <= start) throw new ApiError(400, 'date_order');
    if (start < year.start || end > year.end) throw new ApiError(400, 'term_outside_year');
    year.terms.push({ semester, start, end, months: readTestMonths(term.test_months, start, end) });
  }
  const [first, second] = year.terms;
  if (second && second.start <= first.end) throw new ApiError(400, 'terms_overlap');
  return year;
}

async function saveYearParts(db, id, year) {
  await db.query('delete from public.terms where academic_year_id = $1 and not semester = any($2::int[])',
    [id, year.terms.map((t) => t.semester)]);
  for (const t of year.terms) {
    await db.query(
      `insert into public.terms (academic_year_id, semester, start_date, end_date, test_months)
       values ($1, $2, $3, $4, coalesce($5::smallint[], '{}'))
       on conflict (academic_year_id, semester)
       do update set start_date = excluded.start_date, end_date = excluded.end_date,
         test_months = coalesce($5::smallint[], terms.test_months)`,
      [id, t.semester, t.start, t.end, t.months]);
  }
}

const clearCurrent = (db, year, id = null) => year.current && db.query(
  'update public.academic_years set is_current = false where is_current and id is distinct from $1::uuid', [id]);

async function createYear(db, { body }) {
  const year = readYear(body);
  await clearCurrent(db, year);
  const { id } = await one(db,
    `insert into public.academic_years (name, start_date, end_date, is_current)
     values ($1, $2, $3, $4) returning id`, [year.name, year.start, year.end, year.current]);
  await saveYearParts(db, id, year);
  // The year starts with a copy of the curriculum hours.
  await db.query(
    `insert into public.level_subjects
       (academic_year_id, level_id, track_id, subject_id, hours_per_week, coefficient, is_school_extra)
     select $1, level_id, track_id, subject_id, hours_per_week, coefficient, is_school_extra
     from public.level_subjects where academic_year_id is null`, [id]);
  return { id };
}

async function updateYear(db, { params, body }) {
  const year = readYear(body);
  await clearCurrent(db, year, params.id);
  await one(db,
    `update public.academic_years set name = $2, start_date = $3, end_date = $4, is_current = $5
     where id = $1 returning id`, [params.id, year.name, year.start, year.end, year.current]);
  await saveYearParts(db, params.id, year);
  return { id: params.id };
}

const deleteYear = (db, { params }) => one(db,
  'delete from public.academic_years where id = $1 returning id', [params.id]);

export const YEAR_ROUTES = [
  ['POST', '/years', admin(createYear)],
  ['PUT', '/years/:id', admin(updateYear)],
  ['DELETE', '/years/:id', admin(deleteYear)],
];
