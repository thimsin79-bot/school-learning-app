// The overview of the admin: what the school looks like today, in the current year.
import { many, one } from './db.js';

const DAYS = 14; // days with attendance in the chart
const HERE = "e.status = 'active'";

export async function dashboard(db) {
  const [year] = await many(db, `
    select y.id, y.name, public.school_today()::text as today,
           public.school_today() between y.start_date and y.end_date as in_year,
           exists (select 1 from public.terms t where t.academic_year_id = y.id) as has_terms,
           (select extract(month from public.school_today())::int from public.terms t where t.academic_year_id = y.id
              and public.school_today() between t.start_date and t.end_date
              and extract(month from public.school_today()) = any (t.test_months) limit 1) as test_month
    from public.academic_years y where y.is_current`);
  if (!year) return { year: null };
  const classes = await many(db, `
    select c.id, c.name, c.level_id, c.track_id, l.name_km as level_km, l.name_en as level_en,
           tr.code as track_code, tr.name_km as track_km, tr.name_en as track_en, st.code <> 'KINDERGARTEN' as has_scores,
           c.homeroom_teacher_id is not null as has_homeroom, n.students, n.girls, a.*,
           coalesce(cardinality(ts.weekdays), 0) > 0 as has_days,
           coalesce(extract(isodow from public.school_today())::int = any (ts.weekdays), false) as is_school_day,
           -- subjects where every student of the class has a score, or is absent or exempt
           (select count(*)::int from public.assessments x where x.class_id = c.id and x.month = $2 and n.students > 0
              and not exists (select 1 from public.enrollments e where e.class_id = c.id and ${HERE}
                and not exists (select 1 from public.scores s where s.assessment_id = x.id and s.student_id = e.student_id
                  and (s.score is not null or s.status <> 'scored')))) as subjects_done
    from public.classes c
    join public.levels l on l.id = c.level_id
    join public.stages st on st.id = l.stage_id
    join public.tracks tr on tr.id = c.track_id
    left join public.timetable_settings ts on ts.stage_id = l.stage_id
    cross join lateral (select count(*)::int as students, (count(*) filter (where s.sex = 'F'))::int as girls
      from public.enrollments e join public.students s on s.id = e.student_id where e.class_id = c.id and ${HERE}) n
    cross join lateral (select (count(*) filter (where a.status = 'present'))::int as present, (count(*) filter (where a.status = 'late'))::int as late,
        (count(*) filter (where a.status = 'permission'))::int as permission, (count(*) filter (where a.status = 'absent'))::int as absent
      from public.attendance a join public.enrollments e on e.student_id = a.student_id and e.class_id = a.class_id and ${HERE}
      where a.class_id = c.id and a.date = public.school_today()) a
    where c.academic_year_id = $1
    order by l.sort_order, tr.code, c.name`, [year.id, year.test_month]);
  const days = await many(db, `
    select * from (
      select a.date::text as date, count(*)::int as marked, (count(*) filter (where a.status in ('present', 'late')))::int as came
      from public.attendance a join public.classes c on c.id = a.class_id and c.academic_year_id = $1
      group by a.date order by a.date desc limit ${DAYS}) d order by date`, [year.id]);
  return {
    year,
    classes,
    days,
    ...await one(db, `select
      (select count(*)::int from public.app_users() where role = 'teacher') as teachers,
      (select count(*)::int from public.students s where not exists (select 1 from public.enrollments e
         where e.student_id = s.id and e.academic_year_id = $1 and ${HERE})) as no_class,
      (select count(*)::int from public.app_users() u where u.role = 'student'
         and not exists (select 1 from public.students s where s.auth_user_id = u.id)) as unlinked,
      (select count(*)::int from public.submissions w join public.assignments h on h.id = w.assignment_id
         join public.classes c on c.id = h.class_id and c.academic_year_id = $1
         where w.submitted_at is not null and w.marked_at is null) as to_mark,
      coalesce((select nullif(btrim(coalesce(name_km, '')), '') is not null from public.school_settings limit 1), false) as has_school_name`, [year.id]),
  };
}
