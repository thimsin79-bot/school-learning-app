-- Phase 1 core (Neon version): people, school structure, roles and Row Level Security.
--
-- Identity: Neon Auth. Users live in neon_auth."user"; the app role is its `role`
-- column (admin, teacher, parent, student). Users cannot change it: the app
-- database role has no privilege on neon_auth.
--
-- Request identity: a Neon Function sets the signed-in user's id per transaction:
--   select set_config('app.user_id', '<uuid from verified token>', true);
-- Every policy reads that setting through current_app_user(). With no setting,
-- nothing is visible.
--
-- The app connects as role app_api (no BYPASSRLS, not the table owner).
-- Every table has RLS enabled. With no matching policy, access is denied.

-- ---------------------------------------------------------------------------
-- Application database role (used by Neon Functions)
-- ---------------------------------------------------------------------------

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'app_api') then
    create role app_api nologin;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Shared helpers
-- ---------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- The signed-in user's id for this transaction, or null.
create or replace function public.current_app_user()
returns uuid
language sql
stable
set search_path = ''
as $$
  select nullif(current_setting('app.user_id', true), '')::uuid;
$$;

-- The app role of the signed-in user, or null (no account, banned, or role 'user').
-- Security definer: reads neon_auth."user", which app_api cannot read directly.
create or replace function public.current_app_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select u.role
  from neon_auth."user" u
  where u.id = public.current_app_user()
    and u.role in ('admin', 'teacher', 'parent', 'student')
    and not coalesce(u.banned, false);
$$;

-- ---------------------------------------------------------------------------
-- People
-- ---------------------------------------------------------------------------

create table public.students (
  id            uuid primary key default gen_random_uuid(),
  student_code  text not null unique,
  full_name_km  text not null,
  full_name_en  text,
  sex           text check (sex in ('M', 'F')),
  birth_date    date,
  -- The student's own login, if they have one (Grades 5 to 12).
  auth_user_id  uuid unique references neon_auth."user" (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create trigger students_set_updated_at
  before update on public.students
  for each row execute function public.set_updated_at();

create table public.student_guardians (
  id               uuid primary key default gen_random_uuid(),
  student_id       uuid not null references public.students (id) on delete cascade,
  parent_user_id   uuid not null references neon_auth."user" (id) on delete cascade,
  relationship     text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (student_id, parent_user_id)
);

create index student_guardians_parent_idx on public.student_guardians (parent_user_id);

create trigger student_guardians_set_updated_at
  before update on public.student_guardians
  for each row execute function public.set_updated_at();

-- Role checks for policies. Security definer so they can call current_app_role()
-- and read the link tables without recursing into their own policies.
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.current_app_role() = 'admin';
$$;

create or replace function public.is_guardian_of(p_student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.current_app_role() = 'parent'
     and exists (
       select 1
       from public.student_guardians g
       where g.student_id = p_student_id
         and g.parent_user_id = public.current_app_user()
     );
$$;

create or replace function public.is_student_self(p_student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.current_app_role() = 'student'
     and exists (
       select 1
       from public.students s
       where s.id = p_student_id
         and s.auth_user_id = public.current_app_user()
     );
$$;

-- ---------------------------------------------------------------------------
-- School structure
-- ---------------------------------------------------------------------------

create table public.academic_years (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique,
  start_date  date not null,
  end_date    date not null,
  is_current  boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (end_date > start_date)
);

-- Only one year may be current.
create unique index academic_years_one_current_idx
  on public.academic_years (is_current) where is_current;

create trigger academic_years_set_updated_at
  before update on public.academic_years
  for each row execute function public.set_updated_at();

create table public.terms (
  id                uuid primary key default gen_random_uuid(),
  academic_year_id  uuid not null references public.academic_years (id) on delete cascade,
  semester          smallint not null check (semester in (1, 2)),
  start_date        date not null,
  end_date          date not null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (academic_year_id, semester),
  check (end_date > start_date)
);

create index terms_academic_year_idx on public.terms (academic_year_id);

create trigger terms_set_updated_at
  before update on public.terms
  for each row execute function public.set_updated_at();

create table public.stages (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique check (code in ('KINDERGARTEN', 'PRIMARY', 'LOWER_SEC', 'UPPER_SEC')),
  name_km     text not null,
  name_en     text not null,
  sort_order  int not null unique,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create trigger stages_set_updated_at
  before update on public.stages
  for each row execute function public.set_updated_at();

create table public.levels (
  id          uuid primary key default gen_random_uuid(),
  stage_id    uuid not null references public.stages (id) on delete restrict,
  code        text not null unique,
  name_km     text not null,
  name_en     text not null,
  sort_order  int not null unique,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index levels_stage_idx on public.levels (stage_id);

create trigger levels_set_updated_at
  before update on public.levels
  for each row execute function public.set_updated_at();

create table public.tracks (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique check (code in ('COMMON', 'SCIENCE', 'SOCIAL', 'TECHNICAL')),
  name_km     text not null,
  name_en     text not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create trigger tracks_set_updated_at
  before update on public.tracks
  for each row execute function public.set_updated_at();

create table public.subjects (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique,
  name_km     text not null,
  name_en     text not null,
  parent_id   uuid references public.subjects (id) on delete restrict,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index subjects_parent_idx on public.subjects (parent_id);

create trigger subjects_set_updated_at
  before update on public.subjects
  for each row execute function public.set_updated_at();

-- Study hours per week for one subject at one level and track.
-- Hours are stored per level. Academic-year scoping is added in Phase 2.
create table public.level_subjects (
  id              uuid primary key default gen_random_uuid(),
  level_id        uuid not null references public.levels (id) on delete cascade,
  track_id        uuid not null references public.tracks (id) on delete restrict,
  subject_id      uuid not null references public.subjects (id) on delete restrict,
  hours_per_week  int not null check (hours_per_week >= 0),
  coefficient     numeric(5, 2) not null default 1 check (coefficient > 0),
  is_school_extra boolean not null default false,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (level_id, track_id, subject_id)
);

create index level_subjects_track_idx on public.level_subjects (track_id);
create index level_subjects_subject_idx on public.level_subjects (subject_id);

create trigger level_subjects_set_updated_at
  before update on public.level_subjects
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

alter table public.students          enable row level security;
alter table public.student_guardians enable row level security;
alter table public.academic_years    enable row level security;
alter table public.terms             enable row level security;
alter table public.stages            enable row level security;
alter table public.levels            enable row level security;
alter table public.tracks            enable row level security;
alter table public.subjects          enable row level security;
alter table public.level_subjects    enable row level security;

-- Only app_api may use these tables. No other role gets any access.
revoke all on all tables in schema public from public;
grant usage on schema public to app_api;
grant select, insert, update, delete on all tables in schema public to app_api;
grant execute on all functions in schema public to app_api;
alter default privileges in schema public grant select, insert, update, delete on tables to app_api;

-- students: admin; the student themself; a parent linked by student_guardians.
create policy students_select on public.students
  for select to app_api
  using (
    public.is_admin()
    or public.is_student_self(id)
    or public.is_guardian_of(id)
  );

create policy students_admin_write on public.students
  for all to app_api
  using (public.is_admin())
  with check (public.is_admin());

-- student_guardians: admin; a parent sees their own links.
create policy student_guardians_select on public.student_guardians
  for select to app_api
  using (public.is_admin() or parent_user_id = public.current_app_user());

create policy student_guardians_admin_write on public.student_guardians
  for all to app_api
  using (public.is_admin())
  with check (public.is_admin());

-- Reference data: any signed-in app user with a role reads it; only admins change it.
do $$
declare
  t text;
begin
  foreach t in array array['academic_years', 'terms', 'stages', 'levels', 'tracks', 'subjects', 'level_subjects']
  loop
    execute format(
      'create policy %I on public.%I for select to app_api using (public.current_app_role() is not null)',
      t || '_select_signed_in', t
    );
    execute format(
      'create policy %I on public.%I for all to app_api using (public.is_admin()) with check (public.is_admin())',
      t || '_admin_write', t
    );
  end loop;
end;
$$;

-- The signed-in user's profile for the app (id, name, role). Used by GET /me.
-- Security definer: reads neon_auth."user", which app_api cannot read directly.
create or replace function public.current_app_profile()
returns table (id uuid, name text, role text)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, u.name, u.role
  from neon_auth."user" u
  where u.id = public.current_app_user()
    and u.role in ('admin', 'teacher', 'parent', 'student')
    and not coalesce(u.banned, false);
$$;

grant execute on function public.current_app_profile() to app_api;
