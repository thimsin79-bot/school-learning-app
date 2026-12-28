-- Phase 5: attendance, once a day for each class.
-- Run after 20261231000000_teacher_rights.sql, as the same owner role.
-- Only adds things. No existing row is changed or removed.
-- Attendance never changes a score: an absent test is marked in the scores.

create table public.attendance (
  id          uuid primary key default gen_random_uuid(),
  class_id    uuid not null references public.classes (id) on delete restrict,
  student_id  uuid not null references public.students (id) on delete restrict,
  date        date not null,
  -- permission: absent with permission. absent: without permission.
  status      text not null check (status in ('present', 'late', 'permission', 'absent')),
  note        text check (char_length(note) <= 200),
  updated_by  uuid references neon_auth."user" (id) on delete set null,
  updated_at  timestamptz not null default now(),
  created_at  timestamptz not null default now(),
  unique (class_id, date, student_id)
);
create index attendance_student_idx on public.attendance (student_id, date);
create index attendance_updated_by_idx on public.attendance (updated_by);

-- The server clock is UTC; the school day is the day in Cambodia.
create or replace function public.school_today()
returns date
language sql
stable
set search_path = ''
as $$
  select (now() at time zone 'Asia/Phnom_Penh')::date;
$$;

-- Admins, and the homeroom teacher this year.
create or replace function public.can_take_attendance(p_class_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_admin() or public.is_homeroom_of(p_class_id);
$$;

-- Who last changed each row of one day. Teachers cannot read accounts, and get only these names.
create or replace function public.attendance_editors(p_class_id uuid, p_date date)
returns table (student_id uuid, name text)
language sql
stable
security definer
set search_path = ''
as $$
  select a.student_id, u.name
  from public.attendance a
  join neon_auth."user" u on u.id = a.updated_by
  where a.class_id = p_class_id and a.date = p_date and public.can_view_averages(p_class_id);
$$;

create or replace function public.attendance_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.date > public.school_today() then
    raise exception 'the day has not come yet' using errcode = 'AT001';
  end if;
  if not exists (
    select 1 from public.classes c join public.academic_years y on y.id = c.academic_year_id
    where c.id = new.class_id and new.date between y.start_date and y.end_date
  ) then
    raise exception 'the day is outside the school year' using errcode = 'AT002';
  end if;
  if not exists (
    select 1 from public.enrollments e
    where e.student_id = new.student_id and e.class_id = new.class_id and e.status = 'active'
  ) then
    raise exception 'student is not in this class' using errcode = 'SC002';
  end if;
  new.updated_by = public.current_app_user();
  new.updated_at = clock_timestamp();
  return new;
end;
$$;
create trigger attendance_check before insert or update of status, note on public.attendance
  for each row execute function public.attendance_check();

-- ---------------------------------------------------------------------------
-- Rights and policies. Nobody deletes attendance, and nobody can write who or when.
-- ---------------------------------------------------------------------------

alter table public.attendance enable row level security;
revoke all on public.attendance from public, app_api;
grant select on public.attendance to app_api;
grant insert (class_id, student_id, date, status, note), update (status, note) on public.attendance to app_api;

revoke all on function public.school_today(), public.can_take_attendance(uuid),
  public.attendance_editors(uuid, date), public.attendance_check() from public;
grant execute on function public.school_today(), public.can_take_attendance(uuid),
  public.attendance_editors(uuid, date) to app_api;

-- The homeroom teacher, admins, the student, and the parents of the student.
create policy attendance_select on public.attendance
  for select to app_api using (
    public.can_view_averages(class_id) or public.is_student_self(student_id) or public.is_guardian_of(student_id));
create policy attendance_insert on public.attendance
  for insert to app_api with check (public.can_take_attendance(class_id));
create policy attendance_update on public.attendance
  for update to app_api
  using (public.can_take_attendance(class_id)) with check (public.can_take_attendance(class_id));
