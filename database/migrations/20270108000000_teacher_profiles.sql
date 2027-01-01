-- The profile of each teacher: contact, training and photo.
-- Run after 20270107000000_settings.sql, as the same owner role. Only adds things.
-- The name and the stages stay where they are: in the account and in teacher_stages.

create table public.teacher_profiles (
  id             uuid primary key default gen_random_uuid(),
  teacher_id     uuid not null unique references neon_auth."user" (id) on delete cascade,
  staff_code     text unique check (char_length(staff_code) between 1 and 30), -- set by an admin
  start_date     date, -- first day at the school, set by an admin
  name_latin     text check (char_length(name_latin) between 1 and 100),
  sex            text check (sex in ('M', 'F')),
  birth_date     date check (birth_date > '1900-01-01'),
  phone          text check (char_length(phone) between 1 and 60),
  address        text check (char_length(address) between 1 and 300),
  qualification  text check (char_length(qualification) between 1 and 150),
  specialty      text check (char_length(specialty) between 1 and 150),
  photo          text check (char_length(photo) <= 150000 and photo ~ '^data:image/(png|jpeg);base64,[A-Za-z0-9+/]+=*$'),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  updated_by     uuid references neon_auth."user" (id) on delete set null,
  check (start_date > birth_date)
);
create index teacher_profiles_updated_by_idx on public.teacher_profiles (updated_by);

-- An admin, or the teacher in person. Nobody else sees a profile.
create or replace function public.can_view_teacher(p_teacher_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_admin() or (public.current_app_role() = 'teacher' and p_teacher_id = public.current_app_user());
$$;

create or replace function public.teacher_profiles_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    new.teacher_id = old.teacher_id;
  end if;
  if not exists (select 1 from neon_auth."user" u where u.id = new.teacher_id and u.role = 'teacher') then
    raise exception 'not a teacher' using errcode = 'TR003';
  end if;
  -- The school decides these two, not the teacher.
  if not public.is_admin() and (
    (tg_op = 'INSERT' and (new.staff_code is not null or new.start_date is not null))
    or (tg_op = 'UPDATE' and (new.staff_code is distinct from old.staff_code or new.start_date is distinct from old.start_date))
  ) then
    raise exception 'admins only' using errcode = '42501';
  end if;
  new.updated_by = public.current_app_user();
  new.updated_at = clock_timestamp();
  return new;
end;
$$;
create trigger teacher_profiles_check before insert or update on public.teacher_profiles
  for each row execute function public.teacher_profiles_check();

-- The classes of a teacher this year. subject null = homeroom teacher of the class.
create or replace function public.teacher_work(p_teacher_id uuid)
returns table (class_id uuid, class_name text, subject_km text, subject_en text)
language sql
stable
security definer
set search_path = ''
as $$
  select w.class_id, w.class_name, w.subject_km, w.subject_en
  from (
    select c.id as class_id, c.name as class_name, null::text as subject_km, null::text as subject_en, l.sort_order
    from public.classes c
    join public.academic_years y on y.id = c.academic_year_id and y.is_current
    join public.levels l on l.id = c.level_id
    where c.homeroom_teacher_id = p_teacher_id
    union all
    select c.id, c.name, s.name_km, s.name_en, l.sort_order
    from public.class_teachers ct
    join public.classes c on c.id = ct.class_id
    join public.academic_years y on y.id = c.academic_year_id and y.is_current
    join public.levels l on l.id = c.level_id
    join public.subjects s on s.id = ct.subject_id
    where ct.teacher_id = p_teacher_id
  ) w
  where public.can_view_teacher(p_teacher_id)
  order by w.subject_km is not null, w.sort_order, w.class_name, w.subject_km;
$$;

-- Account names are not open to the API role, so the teacher's own comes from here.
create or replace function public.teacher_accounts()
returns table (id uuid, name text, stages jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, u.name, coalesce((
    select jsonb_agg(jsonb_build_object('name_km', s.name_km, 'name_en', s.name_en) order by s.sort_order)
    from public.teacher_stages ts join public.stages s on s.id = ts.stage_id where ts.teacher_id = u.id), '[]')
  from neon_auth."user" u
  where u.role = 'teacher' and not coalesce(u.banned, false) and public.can_view_teacher(u.id);
$$;

alter table public.teacher_profiles enable row level security;
revoke all on public.teacher_profiles from public, app_api;
grant select, insert, update on public.teacher_profiles to app_api;
create policy teacher_profiles_select on public.teacher_profiles
  for select to app_api using (public.can_view_teacher(teacher_id));
create policy teacher_profiles_insert on public.teacher_profiles
  for insert to app_api with check (public.can_view_teacher(teacher_id));
create policy teacher_profiles_update on public.teacher_profiles
  for update to app_api using (public.can_view_teacher(teacher_id)) with check (public.can_view_teacher(teacher_id));

revoke all on function public.can_view_teacher(uuid), public.teacher_profiles_check(), public.teacher_work(uuid), public.teacher_accounts() from public;
grant execute on function public.can_view_teacher(uuid), public.teacher_work(uuid), public.teacher_accounts() to app_api;
