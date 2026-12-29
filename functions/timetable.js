// Timetable: days and periods of each stage, and the week of each class.
import { many, one } from './db.js';
import { ApiError } from './errors.js';
import { optionalUuid, uuid } from './validate.js';

const MAX_PERIODS = 12;
const clock = (column) => `to_char(${column}, 'HH24:MI')`;
const TIMES = `p.id, ${clock('p.starts_at')} as starts_at, ${clock('p.ends_at')} as ends_at`;

async function needAdmin(db) {
  const { ok } = await one(db, 'select public.is_admin() as ok');
  if (!ok) throw new ApiError(403, 'forbidden');
}

// --- Days and periods --------------------------------------------------------------

const settings = (db) => many(db, `
  select st.id as stage_id, coalesce(s.weekdays, '{}')::int[] as weekdays,
         coalesce((select json_agg(json_build_object('id', p.id, 'starts_at', ${clock('p.starts_at')}, 'ends_at', ${clock('p.ends_at')}) order by p.starts_at)
                   from public.timetable_periods p where p.settings_id = s.id), '[]') as periods
  from public.stages st
  left join public.timetable_settings s on s.stage_id = st.id
    and s.academic_year_id = (select id from public.academic_years where is_current)
  order by st.sort_order`);

function readPeriods(list) {
  if (!Array.isArray(list) || list.length > MAX_PERIODS) throw new ApiError(400, 'invalid');
  const time = (v) => {
    if (typeof v !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw new ApiError(400, 'bad_time');
    return v;
  };
  const periods = list.map((p) => ({ id: optionalUuid(p?.id), from: time(p?.starts_at), to: time(p?.ends_at) }))
    .sort((a, b) => a.from.localeCompare(b.from));
  if (periods.some((p, i) => p.to <= p.from || (i > 0 && p.from < periods[i - 1].to))) throw new ApiError(400, 'periods_overlap');
  return periods;
}

// A changed time keeps the period and its entries. A day or period in use cannot be removed.
async function saveSettings(db, { params, body }) {
  await needAdmin(db);
  const days = body.weekdays;
  if (!Array.isArray(days) || !days.every((d) => Number.isInteger(d) && d >= 1 && d <= 7)) throw new ApiError(400, 'invalid');
  const periods = readPeriods(body.periods);
  const { id } = await one(db, `
    insert into public.timetable_settings as s (academic_year_id, stage_id, weekdays)
    select id, $1, $2::smallint[] from public.academic_years where is_current
    on conflict (academic_year_id, stage_id) do update set weekdays = excluded.weekdays returning s.id`,
  [params.stage, [...new Set(days)].sort()]);
  const lost = await many(db, `
    select 1 from public.timetable_entries e join public.timetable_periods p on p.id = e.period_id
    where p.settings_id = $1 and (e.weekday <> all ($2::int[]) or p.id <> all ($3::uuid[])) limit 1`,
  [id, days, periods.map((p) => p.id).filter(Boolean)]);
  if (lost.length) throw new ApiError(409, 'time_in_use');
  await db.query('delete from public.timetable_periods where settings_id = $1 and id <> all ($2::uuid[])', [id, periods.map((p) => p.id).filter(Boolean)]);
  for (const p of periods) {
    if (p.id) await one(db, 'update public.timetable_periods set starts_at = $3, ends_at = $4 where id = $1 and settings_id = $2 returning id', [p.id, id, p.from, p.to]);
    else await db.query('insert into public.timetable_periods (settings_id, starts_at, ends_at) values ($1, $2, $3)', [id, p.from, p.to]);
  }
  return { id };
}

// --- The week of a class --------------------------------------------------------------

async function week(db, classId) {
  const [head] = await many(db, `
    select c.id, c.name, y.name as year_name, coalesce(s.weekdays, '{}')::int[] as weekdays, s.id as settings_id
    from public.classes c
    join public.academic_years y on y.id = c.academic_year_id
    join public.levels l on l.id = c.level_id
    left join public.timetable_settings s on s.academic_year_id = c.academic_year_id and s.stage_id = l.stage_id
    where c.id = $1 and public.can_view_timetable(c.id)`, [classId]);
  if (!head) throw new ApiError(403, 'forbidden');
  const { settings_id: id, ...klass } = head;
  return {
    ...klass,
    periods: await many(db, `select ${TIMES} from public.timetable_periods p where p.settings_id = $1 order by p.starts_at`, [id]),
    entries: await many(db, `
      select e.weekday, e.period_id, e.subject_id, s.name_km, s.name_en, e.teacher_name
      from public.class_timetable($1) e join public.subjects s on s.id = e.subject_id`, [classId]),
  };
}

async function classTimetable(db, { params }) {
  const { ok: canEdit } = await one(db, 'select public.is_admin() as ok');
  return {
    ...await week(db, params.id),
    can_edit: canEdit,
    subjects: canEdit ? await many(db, `
      select s.id, s.name_km, s.name_en, coalesce(ls.hours_per_week, 0) as hours
      from public.subjects s
      join public.classes c on c.id = $1
      left join public.level_subjects ls on ls.academic_year_id = c.academic_year_id and ls.level_id = c.level_id
        and ls.track_id = c.track_id and ls.subject_id = s.id
      where public.class_has_subject($1, s.id) order by hours desc, public.subject_order(s.code), s.code`, [params.id]) : [],
    conflicts: canEdit ? await many(db, 'select * from public.timetable_conflicts($1)', [params.id]) : [],
  };
}

// Replaces the whole week.
async function saveTimetable(db, { params, body }) {
  await needAdmin(db);
  const list = body.entries;
  if (!Array.isArray(list) || list.length > 7 * MAX_PERIODS) throw new ApiError(400, 'invalid');
  const rows = list.map((e) => {
    if (!Number.isInteger(e?.weekday)) throw new ApiError(400, 'invalid');
    return [e.weekday, uuid(e.period_id), uuid(e.subject_id)];
  });
  await one(db, 'select id from public.classes where id = $1 for update', [params.id]);
  await db.query('delete from public.timetable_entries where class_id = $1', [params.id]);
  await db.query(`
    insert into public.timetable_entries (class_id, weekday, period_id, subject_id)
    select $1, * from unnest($2::int[], $3::uuid[], $4::uuid[])`, [params.id, ...[0, 1, 2].map((i) => rows.map((r) => r[i]))]);
  return { id: params.id };
}

const mine = (db) => many(db, `
  select m.weekday, ${clock('m.starts_at')} as starts_at, ${clock('m.ends_at')} as ends_at, c.name as class_name, s.name_km, s.name_en
  from public.my_timetable() m
  join public.classes c on c.id = m.class_id
  join public.subjects s on s.id = m.subject_id
  order by m.weekday, m.starts_at, c.name`);

// The class of this year of a student or child. Null without a class.
async function learnerTimetable(db, { params }) {
  const [found] = await many(db, `
    select e.class_id from public.enrollments e
    join public.academic_years y on y.id = e.academic_year_id and y.is_current
    where e.student_id = $1 and e.status = 'active' and (public.is_student_self($1) or public.is_guardian_of($1))`, [params.student]);
  return found ? week(db, found.class_id) : null;
}

export const TIMETABLE_ROUTES = [
  ['GET', '/timetable/settings', settings],
  ['PUT', '/timetable/settings/:stage', saveSettings],
  ['GET', '/timetable/mine', mine],
  ['GET', '/classes/:id/timetable', classTimetable],
  ['PUT', '/classes/:id/timetable', saveTimetable],
  ['GET', '/learners/:student/timetable', learnerTimetable],
];
