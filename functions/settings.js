// School settings: what is printed on top of a page, and the grading rules of a year.
import { many, one } from './db.js';
import { ApiError } from './errors.js';
import { optionalPicture, optionalText } from './validate.js';

const MARKS = ['pass_mark', 'grade_a', 'grade_b', 'grade_c', 'grade_d', 'grade_e', 'word_good', 'word_fairly_good', 'word_medium'];
const RULES = `${MARKS.map((m) => `g.${m}::float8 as ${m}`).join()}, g.absent_counts`;

async function needAdmin(db) {
  const { ok } = await one(db, 'select public.is_admin() as ok');
  if (!ok) throw new ApiError(403, 'forbidden');
}

// --- The school ----------------------------------------------------------------------

const school = (db) => one(db, 'select name_km, name_en, address, phone, principal_name, logo from public.school_settings');

async function saveSchool(db, { body }) {
  await needAdmin(db);
  return one(db, `
    update public.school_settings
    set name_km = $1, name_en = $2, address = $3, phone = $4, principal_name = $5, logo = $6,
        updated_by = public.current_app_user(), updated_at = now()
    returning id`,
  [optionalText(body.name_km, 150), optionalText(body.name_en, 150), optionalText(body.address, 300),
    optionalText(body.phone, 60), optionalText(body.principal_name, 100), optionalPicture(body.logo, 'bad_picture')]);
}

// --- Grading rules -------------------------------------------------------------------

// Used by the results and reports of a class. Everyone signed in may read the rules.
export const classRules = (db, classId) => one(db, `
  select ${RULES} from public.grading_rules g
  join public.classes c on c.academic_year_id = g.academic_year_id where c.id = $1`, [classId]);

async function yearRules(db, { params }) {
  await needAdmin(db);
  return one(db, `select ${RULES}, public.locked_lists(g.academic_year_id) as locked
    from public.grading_rules g where g.academic_year_id = $1`, [params.id]);
}

async function saveRules(db, { params, body }) {
  await needAdmin(db);
  const marks = MARKS.map((m) => body[m]);
  const isMark = (v) => typeof v === 'number' && v > 0 && v <= 10 && Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;
  const goesDown = (list) => list.every((v, i) => i === 0 || v < list[i - 1]);
  if (!marks.every(isMark) || typeof body.absent_counts !== 'boolean' || !goesDown(marks.slice(1, 6)) || !goesDown(marks.slice(6))) {
    throw new ApiError(400, 'bad_rules');
  }
  return one(db, `
    update public.grading_rules set ${MARKS.map((m, i) => `${m} = $${i + 2}`).join()}, absent_counts = $${MARKS.length + 2}
    where academic_year_id = $1 returning id`, [params.id, ...marks, body.absent_counts]);
}

// The only data that is open without an account: name and logo for the login page.
export const brand = (db) => one(db, 'select * from public.school_brand()');

export const SETTINGS_ROUTES = [
  ['GET', '/settings/school', school],
  ['PUT', '/settings/school', saveSchool],
  ['GET', '/years/:id/rules', yearRules],
  ['PUT', '/years/:id/rules', saveRules],
];
