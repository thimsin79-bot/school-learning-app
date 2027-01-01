-- Phase 3: units, lessons and student progress.
-- Run after 20261228100000_phase2_admin.sql, as the same owner role.
-- Pictures and audio are objects in the private bucket "lessons"; the tables
-- keep only their keys. The API signs a short-lived link when a lesson is read.

create table public.units (
  id          uuid primary key default gen_random_uuid(),
  level_id    uuid not null references public.levels (id) on delete restrict,
  track_id    uuid not null references public.tracks (id) on delete restrict,
  subject_id  uuid not null references public.subjects (id) on delete restrict,
  number      int not null check (number between 1 and 99),
  title_km    text not null check (btrim(title_km) <> ''),
  title_en    text not null check (btrim(title_en) <> ''),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (level_id, track_id, subject_id, number)
);
create index units_track_idx on public.units (track_id);
create index units_subject_idx on public.units (subject_id);

create table public.lessons (
  id          uuid primary key default gen_random_uuid(),
  unit_id     uuid not null references public.units (id) on delete restrict,
  sort_order  int not null check (sort_order between 1 and 999),
  title_km    text not null check (btrim(title_km) <> ''),
  title_en    text not null check (btrim(title_en) <> ''),
  body_km     text not null default '',
  body_en     text not null default '',
  image_path  text,
  audio_path  text,
  video_url   text,
  status      text not null default 'draft' check (status in ('draft', 'published')),
  is_sample   boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index lessons_unit_idx on public.lessons (unit_id, sort_order);

create table public.lesson_progress (
  id            uuid primary key default gen_random_uuid(),
  student_id    uuid not null references public.students (id) on delete cascade,
  lesson_id     uuid not null references public.lessons (id) on delete cascade,
  status        text not null default 'started' check (status in ('started', 'completed')),
  completed_at  timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (student_id, lesson_id),
  check ((status = 'completed') = (completed_at is not null))
);
create index lesson_progress_lesson_idx on public.lesson_progress (lesson_id);

do $$
declare
  t text;
begin
  foreach t in array array['units', 'lessons', 'lesson_progress']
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
-- Who may do what. Classes count only in the current academic year, so last
-- year's teachers and students do not keep access.
-- ---------------------------------------------------------------------------

-- Admins, and the teacher of this subject (or of its parent subject) in a class
-- of this level and track.
create or replace function public.can_edit_lessons(p_level_id uuid, p_track_id uuid, p_subject_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_admin()
     or (public.current_app_role() = 'teacher' and exists (
       select 1
       from public.class_teachers ct
       join public.classes c on c.id = ct.class_id
       join public.academic_years y on y.id = c.academic_year_id and y.is_current
       join public.subjects s on s.id = p_subject_id
       where ct.teacher_id = public.current_app_user()
         and c.level_id = p_level_id
         and c.track_id = p_track_id
         and ct.subject_id in (s.id, s.parent_id)
     ));
$$;

create or replace function public.can_edit_unit(p_unit_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select public.can_edit_lessons(u.level_id, u.track_id, u.subject_id)
    from public.units u where u.id = p_unit_id
  ), false);
$$;

-- This student is in a class of this level and track now.
create or replace function public.student_has_level(p_student_id uuid, p_level_id uuid, p_track_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.enrollments e
    join public.classes c on c.id = e.class_id
    join public.academic_years y on y.id = c.academic_year_id and y.is_current
    where e.student_id = p_student_id
      and e.status = 'active'
      and c.level_id = p_level_id
      and c.track_id = p_track_id
  );
$$;

-- Readers of a level: its students, their parents, and any teacher of a class there.
create or replace function public.can_read_level(p_level_id uuid, p_track_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.classes c
    join public.academic_years y on y.id = c.academic_year_id and y.is_current
    where c.level_id = p_level_id
      and c.track_id = p_track_id
      and (
        public.is_teacher_of_class(c.id)
        or exists (
          select 1 from public.enrollments e
          where e.class_id = c.id and e.status = 'active'
            and (public.is_student_self(e.student_id) or public.is_guardian_of(e.student_id))
        )
      )
  );
$$;

create or replace function public.can_read_unit(p_unit_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select public.can_read_level(u.level_id, u.track_id) from public.units u where u.id = p_unit_id
  ), false);
$$;

-- The student or a parent may record progress, only on a published lesson of
-- the student's own level.
create or replace function public.can_record_progress(p_student_id uuid, p_lesson_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (public.is_student_self(p_student_id) or public.is_guardian_of(p_student_id))
     and exists (
       select 1
       from public.lessons l
       join public.units u on u.id = l.unit_id
       where l.id = p_lesson_id
         and l.status = 'published'
         and public.student_has_level(p_student_id, u.level_id, u.track_id)
     );
$$;

grant execute on function public.can_edit_lessons(uuid, uuid, uuid) to app_api;
grant execute on function public.can_edit_unit(uuid) to app_api;
grant execute on function public.student_has_level(uuid, uuid, uuid) to app_api;
grant execute on function public.can_read_level(uuid, uuid) to app_api;
grant execute on function public.can_read_unit(uuid) to app_api;
grant execute on function public.can_record_progress(uuid, uuid) to app_api;

-- ---------------------------------------------------------------------------
-- Policies
-- ---------------------------------------------------------------------------

create policy units_select on public.units
  for select to app_api
  using (public.can_edit_lessons(level_id, track_id, subject_id) or public.can_read_level(level_id, track_id));
create policy units_write on public.units
  for all to app_api
  using (public.can_edit_lessons(level_id, track_id, subject_id))
  with check (public.can_edit_lessons(level_id, track_id, subject_id));

-- A draft is visible only to the people who may edit it.
create policy lessons_select on public.lessons
  for select to app_api
  using (public.can_edit_unit(unit_id) or (status = 'published' and public.can_read_unit(unit_id)));
create policy lessons_write on public.lessons
  for all to app_api
  using (public.can_edit_unit(unit_id))
  with check (public.can_edit_unit(unit_id));

create policy lesson_progress_select on public.lesson_progress
  for select to app_api
  using (
    public.is_admin()
    or public.is_student_self(student_id)
    or public.is_guardian_of(student_id)
    or public.is_teacher_of_student(student_id)
  );
create policy lesson_progress_insert on public.lesson_progress
  for insert to app_api
  with check (public.can_record_progress(student_id, lesson_id));
create policy lesson_progress_update on public.lesson_progress
  for update to app_api
  using (public.can_record_progress(student_id, lesson_id))
  with check (public.can_record_progress(student_id, lesson_id));
