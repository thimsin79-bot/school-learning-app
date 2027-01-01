-- Timetable: the school days and periods of each stage, and the week of each class.
-- Run after 20270105000000_phase4_assignments.sql, as the same owner role.
-- No existing row is changed or removed. No day or hour is filled in here: the
-- admin enters those of the school.
--
-- The teacher is not stored: it is the teacher of the subject in the class, or the
-- homeroom teacher, so a change of teacher never leaves an old name behind.

create table public.timetable_settings (
  id                uuid primary key default gen_random_uuid(),
  academic_year_id  uuid not null references public.academic_years (id) on delete cascade,
  stage_id          uuid not null references public.stages (id) on delete restrict,
  weekdays          smallint[] not null default '{}' check (weekdays <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[]), -- 1 = Monday
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (academic_year_id, stage_id)
);
create index timetable_settings_stage_idx on public.timetable_settings (stage_id);

create table public.timetable_periods (
  id           uuid primary key default gen_random_uuid(),
  settings_id  uuid not null references public.timetable_settings (id) on delete cascade,
  starts_at    time not null,
  ends_at      time not null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check (ends_at > starts_at)
);
create index timetable_periods_settings_idx on public.timetable_periods (settings_id, starts_at);

create table public.timetable_entries (
  id          uuid primary key default gen_random_uuid(),
  class_id    uuid not null references public.classes (id) on delete cascade,
  weekday     smallint not null check (weekday between 1 and 7),
  period_id   uuid not null references public.timetable_periods (id) on delete restrict,
  subject_id  uuid not null references public.subjects (id) on delete restrict,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (class_id, weekday, period_id)
);
create index timetable_entries_period_idx on public.timetable_entries (period_id);
create index timetable_entries_subject_idx on public.timetable_entries (subject_id);

do $$
declare
  t text;
begin
  foreach t in array array['timetable_settings', 'timetable_periods', 'timetable_entries']
  loop
    execute format('create trigger %I before update on public.%I for each row execute function public.set_updated_at()', t || '_set_updated_at', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, app_api', t);
    execute format('grant select, insert, update, delete on public.%I to app_api', t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Rules
-- ---------------------------------------------------------------------------

-- With weekly hours at this level, or with a teacher in this class.
create or replace function public.class_has_subject(p_class_id uuid, p_subject_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.class_teachers ct where ct.class_id = p_class_id and ct.subject_id = p_subject_id)
      or exists (
        select 1 from public.classes c
        join public.level_subjects ls on ls.academic_year_id = c.academic_year_id and ls.level_id = c.level_id and ls.track_id = c.track_id
        where c.id = p_class_id and ls.subject_id = p_subject_id and ls.hours_per_week > 0
      );
$$;

-- An entry must use a day and period of the stage and year of its class.
create or replace function public.timetable_entries_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.class_has_subject(new.class_id, new.subject_id) or not exists (
    select 1
    from public.classes c
    join public.levels l on l.id = c.level_id
    join public.timetable_settings s on s.academic_year_id = c.academic_year_id and s.stage_id = l.stage_id
    join public.timetable_periods p on p.settings_id = s.id
    where c.id = new.class_id and p.id = new.period_id and new.weekday = any (s.weekdays)
  ) then
    raise exception 'the day, period or subject does not fit the class' using errcode = 'TT001';
  end if;
  return new;
end;
$$;
create trigger timetable_entries_check before insert or update on public.timetable_entries
  for each row execute function public.timetable_entries_check();

-- Admins, the teachers of the class, its students and their parents.
create or replace function public.can_view_timetable(p_class_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_admin() or public.is_teacher_of_class(p_class_id) or public.has_learner_in_class(p_class_id);
$$;

create or replace function public.timetable_teacher(p_class_id uuid, p_subject_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select ct.teacher_id from public.class_teachers ct where ct.class_id = p_class_id and ct.subject_id = p_subject_id),
    (select ct.teacher_id from public.class_teachers ct join public.subjects s on s.id = p_subject_id
     where ct.class_id = p_class_id and ct.subject_id = s.parent_id),
    (select c.homeroom_teacher_id from public.classes c where c.id = p_class_id));
$$;

-- The week of a class with the names of the teachers. Accounts stay closed.
create or replace function public.class_timetable(p_class_id uuid)
returns table (weekday smallint, period_id uuid, subject_id uuid, teacher_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select e.weekday, e.period_id, e.subject_id, u.name
  from public.timetable_entries e
  left join neon_auth."user" u on u.id = public.timetable_teacher(e.class_id, e.subject_id)
  where e.class_id = p_class_id and public.can_view_timetable(p_class_id);
$$;

-- The own week of the signed-in teacher, in every class of the current year.
create or replace function public.my_timetable()
returns table (weekday smallint, starts_at time, ends_at time, class_id uuid, subject_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select e.weekday, p.starts_at, p.ends_at, e.class_id, e.subject_id
  from public.timetable_entries e
  join public.timetable_periods p on p.id = e.period_id
  join public.classes c on c.id = e.class_id
  join public.academic_years y on y.id = c.academic_year_id and y.is_current
  where public.current_app_role() = 'teacher'
    and public.timetable_teacher(e.class_id, e.subject_id) = public.current_app_user();
$$;

-- Hours of this class where its teacher is in another class at the same time. For admins.
create or replace function public.timetable_conflicts(p_class_id uuid)
returns table (weekday smallint, period_id uuid, teacher_name text, other_class text)
language sql
stable
security definer
set search_path = ''
as $$
  with week as materialized (
    select e.*, p.starts_at, p.ends_at, c.name as class_name, public.timetable_teacher(e.class_id, e.subject_id) as teacher_id
    from public.timetable_entries e
    join public.timetable_periods p on p.id = e.period_id
    join public.classes c on c.id = e.class_id
    where c.academic_year_id = (select x.academic_year_id from public.classes x where x.id = p_class_id)
  )
  select a.weekday, a.period_id, u.name, string_agg(b.class_name, ', ' order by b.class_name)
  from week a
  join week b on b.teacher_id = a.teacher_id and b.class_id <> a.class_id and b.weekday = a.weekday
    and b.starts_at < a.ends_at and a.starts_at < b.ends_at
  join neon_auth."user" u on u.id = a.teacher_id
  where a.class_id = p_class_id and public.is_admin()
  group by a.weekday, a.period_id, u.name;
$$;

-- The days and periods are no secret; the week of a class is for its own people.
create policy timetable_settings_select on public.timetable_settings
  for select to app_api using (public.current_app_role() is not null);
create policy timetable_settings_write on public.timetable_settings
  for all to app_api using (public.is_admin()) with check (public.is_admin());
create policy timetable_periods_select on public.timetable_periods
  for select to app_api using (public.current_app_role() is not null);
create policy timetable_periods_write on public.timetable_periods
  for all to app_api using (public.is_admin()) with check (public.is_admin());
create policy timetable_entries_select on public.timetable_entries
  for select to app_api using (public.can_view_timetable(class_id));
create policy timetable_entries_write on public.timetable_entries
  for all to app_api using (public.is_admin()) with check (public.is_admin());

revoke all on function public.class_has_subject(uuid, uuid), public.timetable_entries_check(), public.can_view_timetable(uuid),
  public.timetable_teacher(uuid, uuid), public.class_timetable(uuid), public.my_timetable(), public.timetable_conflicts(uuid) from public;
grant execute on function public.class_has_subject(uuid, uuid), public.can_view_timetable(uuid), public.class_timetable(uuid),
  public.my_timetable(), public.timetable_conflicts(uuid) to app_api;
