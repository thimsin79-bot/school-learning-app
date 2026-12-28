-- Phase 2: classes, class teachers and enrollments; study hours per academic year.
-- Run after 20261228000000_phase1_core.sql, as the same owner role.

-- ---------------------------------------------------------------------------
-- Study hours per academic year
-- ---------------------------------------------------------------------------

-- academic_year_id null = the curriculum default from BUILD-APP.md section 5.
-- A new year gets its own copy, which the admin may change.
alter table public.level_subjects
  add column academic_year_id uuid references public.academic_years (id) on delete cascade;
alter table public.level_subjects
  drop constraint level_subjects_level_id_track_id_subject_id_key;
alter table public.level_subjects
  add constraint level_subjects_scope_key
  unique nulls not distinct (academic_year_id, level_id, track_id, subject_id);
create index level_subjects_level_idx on public.level_subjects (level_id);

-- ---------------------------------------------------------------------------
-- Classes
-- ---------------------------------------------------------------------------

create table public.classes (
  id                   uuid primary key default gen_random_uuid(),
  academic_year_id     uuid not null references public.academic_years (id) on delete restrict,
  level_id             uuid not null references public.levels (id) on delete restrict,
  track_id             uuid not null references public.tracks (id) on delete restrict,
  name                 text not null check (btrim(name) <> ''),
  homeroom_teacher_id  uuid references neon_auth."user" (id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  unique (academic_year_id, name),
  unique (id, academic_year_id)
);
create index classes_level_idx on public.classes (level_id);
create index classes_track_idx on public.classes (track_id);
create index classes_homeroom_idx on public.classes (homeroom_teacher_id);

-- One teacher per subject in a class.
create table public.class_teachers (
  id          uuid primary key default gen_random_uuid(),
  class_id    uuid not null references public.classes (id) on delete cascade,
  subject_id  uuid not null references public.subjects (id) on delete restrict,
  teacher_id  uuid not null references neon_auth."user" (id) on delete cascade,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (class_id, subject_id)
);
create index class_teachers_subject_idx on public.class_teachers (subject_id);
create index class_teachers_teacher_idx on public.class_teachers (teacher_id);

create table public.enrollments (
  id                uuid primary key default gen_random_uuid(),
  student_id        uuid not null references public.students (id) on delete cascade,
  class_id          uuid not null,
  academic_year_id  uuid not null,
  start_date        date not null default current_date,
  end_date          date,
  status            text not null default 'active' check (status in ('active', 'left')),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  -- Keeps the year the same as the year of the class.
  foreign key (class_id, academic_year_id)
    references public.classes (id, academic_year_id) on delete restrict,
  unique (student_id, class_id),
  check (end_date is null or end_date >= start_date)
);
create index enrollments_class_idx on public.enrollments (class_id, academic_year_id);
-- A student is active in one class per year.
create unique index enrollments_one_active_idx
  on public.enrollments (student_id, academic_year_id) where status = 'active';

do $$
declare
  t text;
begin
  foreach t in array array['classes', 'class_teachers', 'enrollments']
  loop
    execute format(
      'create trigger %I before update on public.%I for each row execute function public.set_updated_at()',
      t || '_set_updated_at', t
    );
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public', t);
    execute format('grant select, insert, update, delete on public.%I to app_api', t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Role checks. Security definer, so policies do not call each other in a loop.
-- ---------------------------------------------------------------------------

-- The signed-in teacher leads this class or teaches a subject in it.
create or replace function public.is_teacher_of_class(p_class_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.current_app_role() = 'teacher'
     and (
       exists (
         select 1 from public.classes c
         where c.id = p_class_id and c.homeroom_teacher_id = public.current_app_user()
       )
       or exists (
         select 1 from public.class_teachers ct
         where ct.class_id = p_class_id and ct.teacher_id = public.current_app_user()
       )
     );
$$;

create or replace function public.is_teacher_of_student(p_student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.current_app_role() = 'teacher'
     and exists (
       select 1 from public.enrollments e
       where e.student_id = p_student_id
         and e.status = 'active'
         and public.is_teacher_of_class(e.class_id)
     );
$$;

-- The signed-in student, or a child of the signed-in parent, is in this class.
create or replace function public.is_family_of_class(p_class_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.enrollments e
    where e.class_id = p_class_id
      and (public.is_student_self(e.student_id) or public.is_guardian_of(e.student_id))
  );
$$;

-- Accounts, for admins only. app_api cannot read neon_auth directly.
create or replace function public.app_users()
returns table (id uuid, name text, email text, role text)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, u.name, u.email, u.role
  from neon_auth."user" u
  where public.is_admin()
    and u.role in ('admin', 'teacher', 'parent', 'student')
    and not coalesce(u.banned, false);
$$;

grant execute on function public.is_teacher_of_class(uuid) to app_api;
grant execute on function public.is_teacher_of_student(uuid) to app_api;
grant execute on function public.is_family_of_class(uuid) to app_api;
grant execute on function public.app_users() to app_api;

-- ---------------------------------------------------------------------------
-- Policies
-- ---------------------------------------------------------------------------

-- Teachers now also see the students in their classes.
drop policy students_select on public.students;
create policy students_select on public.students
  for select to app_api
  using (
    public.is_admin()
    or public.is_student_self(id)
    or public.is_guardian_of(id)
    or public.is_teacher_of_student(id)
  );

create policy classes_select on public.classes
  for select to app_api
  using (public.is_admin() or public.is_teacher_of_class(id) or public.is_family_of_class(id));

create policy class_teachers_select on public.class_teachers
  for select to app_api
  using (public.is_admin() or public.is_teacher_of_class(class_id));

create policy enrollments_select on public.enrollments
  for select to app_api
  using (
    public.is_admin()
    or public.is_teacher_of_class(class_id)
    or public.is_student_self(student_id)
    or public.is_guardian_of(student_id)
  );

create policy classes_admin_write on public.classes
  for all to app_api using (public.is_admin()) with check (public.is_admin());
create policy class_teachers_admin_write on public.class_teachers
  for all to app_api using (public.is_admin()) with check (public.is_admin());
create policy enrollments_admin_write on public.enrollments
  for all to app_api using (public.is_admin()) with check (public.is_admin());
