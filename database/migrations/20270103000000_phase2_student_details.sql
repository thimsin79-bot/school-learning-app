-- The school's student list: birth place, parents, address, phone and remarks.
-- Run after 20270102000000_phase5_reports.sql, as the same owner role.
-- Only adds a table and a function. No existing table or row is changed.

-- A table of its own, because subject teachers may read public.students but must not
-- see family details.
create table public.student_details (
  student_id      uuid primary key references public.students (id) on delete cascade,
  birth_village   text,
  birth_commune   text,
  birth_district  text,
  birth_province  text,
  father_name     text,
  father_job      text,
  mother_name     text,
  mother_job      text,
  home_village    text,
  home_commune    text,
  home_district   text,
  home_province   text,
  came_from       text,
  lep             text,
  joined_on       date,
  left_on         date, -- a note for the school list; it does not take the student out of a class
  guardian_phone  text,
  remarks         text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (left_on >= joined_on)
);

create trigger student_details_set_updated_at
  before update on public.student_details
  for each row execute function public.set_updated_at();

-- The admin, and the homeroom teacher while the student is in the class.
create or replace function public.can_manage_student(p_student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_admin() or exists (
    select 1 from public.enrollments e
    where e.student_id = p_student_id and e.status = 'active' and public.is_homeroom_of(e.class_id)
  );
$$;

alter table public.student_details enable row level security;
create policy student_details_manage on public.student_details
  for all to app_api
  using (public.can_manage_student(student_id))
  with check (public.can_manage_student(student_id));

revoke all on public.student_details from public;
grant select, insert, update, delete on public.student_details to app_api;
revoke all on function public.can_manage_student(uuid) from public;
grant execute on function public.can_manage_student(uuid) to app_api;
