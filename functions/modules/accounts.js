// The signed-in account, and for the admin all accounts with the lists for the menus.
import { admin } from '../core/access.js';
import { many, one } from '../core/db.js';
import { ApiError } from '../core/errors.js';

async function me(db) {
  const rows = await many(db, 'select id, name, role from public.current_app_profile()');
  if (!rows[0]) throw new ApiError(403, 'no_app_role');
  return rows[0];
}

async function setup(db) {
  return {
    years: await many(db, `
      select y.id, y.name, y.start_date::text as start_date, y.end_date::text as end_date, y.is_current,
             coalesce((select json_agg(json_build_object('semester', t.semester, 'test_months', t.test_months,
                         'start_date', t.start_date::text, 'end_date', t.end_date::text) order by t.semester)
                       from public.terms t where t.academic_year_id = y.id), '[]') as terms
      from public.academic_years y order by y.start_date desc`),
    levels: await many(db, 'select id, code, name_km, name_en, stage_id from public.levels order by sort_order'),
    stages: await many(db, 'select id, code, name_km, name_en from public.stages order by sort_order'),
    tracks: await many(db, 'select id, code, name_km, name_en from public.tracks order by code'),
    // Which tracks each level has, from the curriculum defaults.
    level_tracks: await many(db, `
      select distinct level_id, track_id from public.level_subjects where academic_year_id is null`),
    subjects: await many(db, 'select id, code, name_km, name_en, parent_id from public.subjects order by code'),
    users: await many(db, `
      select u.id, u.name, u.email, u.role,
             coalesce((select json_agg(ts.stage_id) from public.teacher_stages ts where ts.teacher_id = u.id), '[]') as stage_ids,
             -- the student of a login, or the children of a parent, with the class of this year
             coalesce((select json_agg(json_build_object('student_code', s.student_code, 'name_km', s.full_name_km, 'name_en', s.full_name_en,
                         'class_name', (select c.name from public.enrollments e join public.classes c on c.id = e.class_id
                            join public.academic_years y on y.id = c.academic_year_id and y.is_current
                            where e.student_id = s.id and e.status = 'active' limit 1)) order by s.student_code)
                       from public.students s where s.auth_user_id = u.id
                          or exists (select 1 from public.student_guardians g where g.student_id = s.id and g.parent_user_id = u.id)), '[]') as students
      from public.app_users() u order by u.role, u.name`),
  };
}

// What still hangs on a login account, of every year. Deleting the account would cut these
// links without a word, so the page only deletes an account where all are 0.
const accountLinks = (db, { params }) => one(db, `
  select (select count(*)::int from public.students s where s.auth_user_id = u.id) as students,
         (select count(*)::int from public.student_guardians g where g.parent_user_id = u.id) as children,
         (select count(*)::int from public.classes c where c.homeroom_teacher_id = u.id
            or exists (select 1 from public.class_teachers ct where ct.class_id = c.id and ct.teacher_id = u.id)) as classes
  from public.app_users() u where u.id = $1`, [params.id]);

export const ACCOUNT_ROUTES = [
  ['GET', '/me', me],
  ['GET', '/setup', admin(setup)],
  ['GET', '/accounts/:id/links', admin(accountLinks)],
];
