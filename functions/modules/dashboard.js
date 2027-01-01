// The overview pages of the current year: the whole school for the admin, the own classes for a teacher.
import { admin, needRole } from '../core/access.js';
import { many, one } from '../core/db.js';
import { scoreClasses } from './scores.js';

const DAYS = 14; // days with attendance in the chart
const HERE = "e.status = 'active'";

const currentYear = async (db) => (await many(db, `
    select y.id, y.name, public.school_today()::text as today,
           public.school_today() between y.start_date and y.end_date as in_year,
           exists (select 1 from public.terms t where t.academic_year_id = y.id) as has_terms,
           (select extract(month from public.school_today())::int from public.terms t where t.academic_year_id = y.id
              and public.school_today() between t.start_date and t.end_date
              and extract(month from public.school_today()) = any (t.test_months) limit 1) as test_month
    from public.academic_years y where y.is_current`))[0];

async function dashboard(db) {
  const year = await currentYear(db);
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
    left join public.timetable_settings ts on ts.stage_id = l.stage_id and ts.academic_year_id = c.academic_year_id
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

// Who the subject belongs to: its own teacher, else the teacher of the subject above it, else
// the homeroom teacher. The same order as public.timetable_teacher.
const MINE = (subject) => `coalesce(
  (select ct.teacher_id from public.class_teachers ct where ct.class_id = c.id and ct.subject_id = ${subject}),
  (select ct.teacher_id from public.class_teachers ct join public.subjects p on p.id = ${subject}
   where ct.class_id = c.id and ct.subject_id = p.parent_id),
  c.homeroom_teacher_id) = public.current_app_user()`;

// A homeroom teacher may work on every subject of the class, but only the subjects that are
// theirs to teach are counted as work to do.
async function teacherDashboard(db) {
  await needRole(db, 'teacher');
  const year = await currentYear(db);
  if (!year) return { year: null };
  const found = await scoreClasses(db);
  const ids = found.map((c) => c.id);
  const facts = new Map((await many(db, `
    select c.id, public.is_homeroom_of(c.id) as is_homeroom, n.students, n.girls, a.marked, a.came,
           coalesce(extract(isodow from public.school_today())::int = any (ts.weekdays), false) as is_school_day
    from public.classes c
    join public.levels l on l.id = c.level_id
    left join public.timetable_settings ts on ts.stage_id = l.stage_id and ts.academic_year_id = c.academic_year_id
    cross join lateral (select count(*)::int as students, (count(*) filter (where s.sex = 'F'))::int as girls
      from public.enrollments e join public.students s on s.id = e.student_id where e.class_id = c.id and ${HERE}) n
    cross join lateral (select count(*)::int as marked, (count(*) filter (where a.status in ('present', 'late')))::int as came
      from public.attendance a join public.enrollments e on e.student_id = a.student_id and e.class_id = a.class_id and ${HERE}
      where a.class_id = c.id and a.date = public.school_today()) a
    where c.id = any ($1::uuid[])`, [ids])).map((r) => [r.id, r]));
  // The monthly test of this month: finished when every student has a score, or is absent or exempt.
  const pairs = found.flatMap((c) => c.subjects.filter((s) => s.can_edit).map((s) => [c.id, s.id]));
  const tests = !year.test_month ? [] : await many(db, `
    select c.id as class_id, w.subject_id,
           public.test_locked(c.id, t.id, $3::smallint) or exists (
             select 1 from public.assessments x where x.class_id = c.id and x.subject_id = w.subject_id and x.term_id = t.id and x.month = $3
               and not exists (select 1 from public.enrollments e where e.class_id = c.id and ${HERE}
                 and not exists (select 1 from public.scores s where s.assessment_id = x.id and s.student_id = e.student_id
                   and (s.score is not null or s.status <> 'scored')))) as is_done
    from unnest($1::uuid[], $2::uuid[]) w(class_id, subject_id)
    join public.classes c on c.id = w.class_id
    join public.subjects sub on sub.id = w.subject_id
    join public.terms t on t.academic_year_id = c.academic_year_id and public.school_today() between t.start_date and t.end_date
    where ${MINE('w.subject_id')} order by sub.code`, [pairs.map((p) => p[0]), pairs.map((p) => p[1]), year.test_month]);
  const work = await many(db, `
    select h.class_id, h.subject_id, count(*)::int as n
    from public.submissions w
    join public.assignments h on h.id = w.assignment_id
    join public.classes c on c.id = h.class_id
    where h.class_id = any ($1::uuid[]) and w.submitted_at is not null and w.marked_at is null and ${MINE('h.subject_id')}
    group by h.class_id, h.subject_id order by min(w.submitted_at)`, [ids]);
  return {
    year,
    classes: found.map(({ subjects, terms, ...c }) => ({
      ...c,
      ...facts.get(c.id),
      tests: tests.filter((x) => x.class_id === c.id).map((x) => ({ subject_id: x.subject_id, is_done: x.is_done })),
      to_mark: work.filter((x) => x.class_id === c.id).map((x) => ({ subject_id: x.subject_id, n: x.n })),
    })),
    // The hours of today, in the order of the day.
    today: !year.in_year ? [] : await many(db, `
      select m.class_id, c.name as class_name, m.subject_id, s.name_km, s.name_en,
             to_char(m.starts_at, 'HH24:MI') as starts_at, to_char(m.ends_at, 'HH24:MI') as ends_at
      from public.my_timetable() m
      join public.classes c on c.id = m.class_id
      join public.subjects s on s.id = m.subject_id
      where m.weekday = extract(isodow from public.school_today())
      order by m.starts_at, c.name`),
    // Only the homeroom teacher sees the attendance of a class.
    days: await many(db, `
      select * from (
        select a.date::text as date, count(*)::int as marked, (count(*) filter (where a.status in ('present', 'late')))::int as came
        from public.attendance a where a.class_id = any ($1::uuid[]) and public.is_homeroom_of(a.class_id)
        group by a.date order by a.date desc limit ${DAYS}) d order by date`, [ids]),
  };
}

export const DASHBOARD_ROUTES = [
  ['GET', '/dashboard', admin(dashboard)],
  ['GET', '/dashboard/teacher', teacherDashboard],
];
