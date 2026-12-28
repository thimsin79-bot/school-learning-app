-- Phase 1: people, school structure, roles and Row Level Security.
-- Every table has RLS enabled. With no matching policy, access is denied.

-- gen_random_uuid() is built into PostgreSQL 13+, so no extension is needed.

-- ---------------------------------------------------------------------------
-- Shared helpers
-- ---------------------------------------------------------------------------

create type public.app_role as enum ('admin', 'teacher', 'parent', 'student');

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

-- ---------------------------------------------------------------------------
-- People
-- ---------------------------------------------------------------------------

create table public.profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  role          public.app_role not null default 'student',
  full_name_km  text,
  full_name_en  text,
  language      text not null default 'km' check (language in ('km', 'en')),
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- Every new auth user gets a profile. The role is always 'student' here;
-- an admin changes it afterwards. Public sign-up must be turned off in Auth settings.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, role)
  values (new.id, 'student');
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Users cannot change their own role or active flag. Only an admin can.
-- The service role (Edge Functions) has no auth.uid(), so it is allowed.
create or replace function public.protect_profile_privileges()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is not null
     and not public.is_admin()
     and (new.role is distinct from old.role or new.active is distinct from old.active)
  then
    raise exception 'Only an admin can change a role or activate/deactivate a user'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger profiles_protect_privileges
  before update on public.profiles
  for each row execute function public.protect_profile_privileges();

create table public.students (
  id            uuid primary key default gen_random_uuid(),
  student_code  text not null unique,
  full_name_km  text not null,
  full_name_en  text,
  sex           text check (sex in ('M', 'F')),
  birth_date    date,
  profile_id    uuid unique references public.profiles (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create trigger students_set_updated_at
  before update on public.students
  for each row execute function public.set_updated_at();

create table public.student_guardians (
  id                 uuid primary key default gen_random_uuid(),
  student_id         uuid not null references public.students (id) on delete cascade,
  parent_profile_id  uuid not null references public.profiles (id) on delete cascade,
  relationship       text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (student_id, parent_profile_id)
);

create index student_guardians_parent_idx on public.student_guardians (parent_profile_id);

create trigger student_guardians_set_updated_at
  before update on public.student_guardians
  for each row execute function public.set_updated_at();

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

-- Role helpers. Defined after the tables they read, because SQL function bodies
-- are checked when created.
-- Role lookups for policies. Security definer so they can read profiles
-- without recursing into profiles' own RLS policies.
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = (select auth.uid())
      and p.role = 'admin'
      and p.active
  );
$$;

create or replace function public.is_guardian_of(p_student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.student_guardians g
    join public.profiles p on p.id = g.parent_profile_id
    where g.student_id = p_student_id
      and g.parent_profile_id = (select auth.uid())
      and p.role = 'parent'
      and p.active
  );
$$;

create or replace function public.is_student_self(p_student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.students s
    join public.profiles p on p.id = s.profile_id
    where s.id = p_student_id
      and s.profile_id = (select auth.uid())
      and p.role = 'student'
      and p.active
  );
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

alter table public.profiles          enable row level security;
alter table public.students          enable row level security;
alter table public.student_guardians enable row level security;
alter table public.academic_years    enable row level security;
alter table public.terms             enable row level security;
alter table public.stages            enable row level security;
alter table public.levels            enable row level security;
alter table public.tracks            enable row level security;
alter table public.subjects          enable row level security;
alter table public.level_subjects    enable row level security;

-- Anonymous visitors get no table access at all.
revoke all on all tables in schema public from anon;
revoke all on all functions in schema public from anon;
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant execute on all functions in schema public to authenticated;

-- profiles: a user sees their own row. Admins see and manage all rows.
create policy profiles_select_own_or_admin on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or public.is_admin());

create policy profiles_update_own_or_admin on public.profiles
  for update to authenticated
  using (id = (select auth.uid()) or public.is_admin())
  with check (id = (select auth.uid()) or public.is_admin());

create policy profiles_admin_insert on public.profiles
  for insert to authenticated
  with check (public.is_admin());

create policy profiles_admin_delete on public.profiles
  for delete to authenticated
  using (public.is_admin());

-- students: admin; the student themself; a parent linked by student_guardians.
create policy students_select on public.students
  for select to authenticated
  using (
    public.is_admin()
    or public.is_student_self(id)
    or public.is_guardian_of(id)
  );

create policy students_admin_write on public.students
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- student_guardians: admin; a parent sees their own links.
create policy student_guardians_select on public.student_guardians
  for select to authenticated
  using (public.is_admin() or parent_profile_id = (select auth.uid()));

create policy student_guardians_admin_write on public.student_guardians
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Reference data: any signed-in user reads it; only admins change it.
do $$
declare
  t text;
begin
  foreach t in array array['academic_years', 'terms', 'stages', 'levels', 'tracks', 'subjects', 'level_subjects']
  loop
    execute format(
      'create policy %I on public.%I for select to authenticated using (true)',
      t || '_select_signed_in', t
    );
    execute format(
      'create policy %I on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())',
      t || '_admin_write', t
    );
  end loop;
end;
$$;
