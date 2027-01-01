// Attendance, once a day for a class. Row Level Security decides who sees and changes what;
// the database also checks the day and the class, and writes who changed a row.
import { many, one } from '../core/db.js';
import { ApiError } from '../core/errors.js';
import { isUuid, optionalText } from '../core/validate.js';

const MAX_ROWS = 500;
const STATUSES = ['present', 'late', 'permission', 'absent'];
// Exact to the microsecond, so a change by someone else is always noticed.
const VERSION = `to_char(a.updated_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const count = (status) => `(count(*) filter (where a.status = '${status}'))::int as ${status}`;

// This year's classes whose attendance the signed-in user takes, and the days that are open.
const attendanceClasses = (db) => many(db, `
  select c.id, c.name, y.start_date::text as first_day, least(y.end_date, public.school_today())::text as last_day
  from public.classes c
  join public.academic_years y on y.id = c.academic_year_id and y.is_current
  join public.levels l on l.id = c.level_id
  where public.can_take_attendance(c.id)
  order by l.sort_order, c.name`);

async function needClass(db, classId) {
  const { ok } = await one(db, 'select public.can_take_attendance(id) as ok from public.classes where id = $1', [classId]);
  if (!ok) throw new ApiError(403, 'forbidden');
}

// status null: not taken yet. The three counts are for the month of the day.
async function readDay(db, { params }) {
  await needClass(db, params.id);
  return many(db, `
    select st.id, st.student_code, st.full_name_km, st.full_name_en, a.status, a.note,
           ${VERSION} as changed_at, who.name as changed_by, m.late, m.permission, m.absent
    from public.enrollments e
    join public.students st on st.id = e.student_id
    left join public.attendance a on a.student_id = st.id and a.class_id = e.class_id and a.date = $2
    left join public.attendance_editors($1, $2) who on who.student_id = st.id
    cross join lateral (
      select ${['late', 'permission', 'absent'].map(count).join()}
      from public.attendance a
      where a.student_id = st.id and a.class_id = e.class_id
        and a.date >= date_trunc('month', $2::date) and a.date < date_trunc('month', $2::date) + interval '1 month'
    ) m
    where e.class_id = $1 and e.status = 'active'
    order by st.student_code`, [params.id, params.date]);
}

// body.rows: { student_id, status, note, seen }. seen is the changed_at the page was
// showing. All rows are saved, or none.
async function saveDay(db, { params, body }) {
  const rows = Array.isArray(body.rows) ? body.rows : [];
  if (!rows.length || rows.length > MAX_ROWS || rows.some((r) => !isUuid(r?.student_id) || !STATUSES.includes(r.status))
    || new Set(rows.map((r) => r.student_id)).size !== rows.length) {
    throw new ApiError(400, 'invalid');
  }
  const notes = rows.map((r) => optionalText(r.note, 200));
  await needClass(db, params.id);
  // Two people saving the same day take turns.
  await db.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [`attendance ${params.id} ${params.date}`]);
  const now = new Map((await many(db, `select a.student_id, ${VERSION} as version from public.attendance a
    where a.class_id = $1 and a.date = $2`, [params.id, params.date])).map((r) => [r.student_id, r.version]));
  const changed = rows.filter((r) => (now.get(r.student_id) ?? null) !== (r.seen ?? null));
  if (changed.length) throw new ApiError(409, 'attendance_conflict', changed.map((r) => r.student_id));
  await db.query(`
    insert into public.attendance (class_id, date, student_id, status, note)
    select $1, $2, r.* from unnest($3::uuid[], $4::text[], $5::text[]) r(student_id, status, note)
    on conflict (class_id, date, student_id) do update set status = excluded.status, note = excluded.note
      where attendance.status <> excluded.status or attendance.note is distinct from excluded.note`,
  [params.id, params.date, rows.map((r) => r.student_id), rows.map((r) => r.status), notes]);
  return { saved: rows.length };
}

// One student this year: how many days of each kind, and every day that was not "present".
async function learnerAttendance(db, { params }) {
  const from = `from public.attendance a
    join public.classes c on c.id = a.class_id
    join public.academic_years y on y.id = c.academic_year_id and y.is_current
    where a.student_id = $1 and (public.is_student_self($1) or public.is_guardian_of($1))`;
  return {
    counts: await one(db, `select ${STATUSES.map(count).join()} ${from}`, [params.student]),
    days: await many(db, `select a.date::text as date, a.status, a.note ${from} and a.status <> 'present' order by a.date desc`, [params.student]),
  };
}

export const ATTENDANCE_ROUTES = [
  ['GET', '/attendance/classes', attendanceClasses],
  ['GET', '/classes/:id/attendance/:date', readDay],
  ['PUT', '/classes/:id/attendance/:date', saveDay],
  ['GET', '/learners/:student/attendance', learnerAttendance],
];
