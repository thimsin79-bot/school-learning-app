-- Teacher rights: each teacher works only in their own stages, and the homeroom
-- teacher manages the whole class. Run after 20261230000000_phase5_results.sql,
-- as the same owner role. No existing row is changed or removed.

-- The stages (kindergarten, primary, lower and upper secondary) of a teacher.
create table public.teacher_stages (
  id          uuid primary key default gen_random_uuid(),
  teacher_id  uuid not null references neon_auth."user" (id) on delete cascade,
  stage_id    uuid not null references public.stages (id) on delete restrict,
  created_at  timestamptz not null default now(),
  unique (teacher_id, stage_id)
);
create index teacher_stages_stage_idx on public.teacher_stages (stage_id);

-- Teachers who already have classes keep them.
insert into public.teacher_stages (teacher_id, stage_id)
  select c.homeroom_teacher_id, l.stage_id
  from public.classes c join public.levels l on l.id = c.level_id where c.homeroom_teacher_id is not null
  union
  select ct.teacher_id, l.stage_id
  from public.class_teachers ct join public.classes c on c.id = ct.class_id join public.levels l on l.id = c.level_id;

-- ---------------------------------------------------------------------------
-- A teacher can only be given a class of their own stages
-- ---------------------------------------------------------------------------

create or replace function public.teacher_has_level(p_teacher_id uuid, p_level_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.teacher_stages ts join public.levels l on l.stage_id = ts.stage_id
    where ts.teacher_id = p_teacher_id and l.id = p_level_id
  );
$$;

create or replace function public.classes_check_teacher()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.homeroom_teacher_id is not null and not public.teacher_has_level(new.homeroom_teacher_id, new.level_id) then
    raise exception 'the teacher does not work in this stage' using errcode = 'TR001';
  end if;
  return new;
end;
$$;
create trigger classes_check_teacher before insert or update of homeroom_teacher_id, level_id on public.classes
  for each row execute function public.classes_check_teacher();

create or replace function public.class_teachers_check_teacher()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.classes c where c.id = new.class_id and public.teacher_has_level(new.teacher_id, c.level_id)
  ) then
    raise exception 'the teacher does not work in this stage' using errcode = 'TR001';
  end if;
  return new;
end;
$$;
create trigger class_teachers_check_teacher before insert or update of teacher_id, class_id on public.class_teachers
  for each row execute function public.class_teachers_check_teacher();

-- Replaces the stages of a teacher. A stage stays while the teacher still has a
-- class there this year or later.
create or replace function public.set_teacher_stages(p_teacher_id uuid, p_stage_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'admins only' using errcode = '42501';
  end if;
  if exists (
    select 1
    from public.classes c
    join public.academic_years y on y.id = c.academic_year_id and (y.is_current or y.start_date > current_date)
    join public.levels l on l.id = c.level_id
    where l.stage_id <> all (p_stage_ids)
      and (c.homeroom_teacher_id = p_teacher_id
        or exists (select 1 from public.class_teachers ct where ct.class_id = c.id and ct.teacher_id = p_teacher_id))
  ) then
    raise exception 'the teacher still has a class in this stage' using errcode = 'TR002';
  end if;
  delete from public.teacher_stages where teacher_id = p_teacher_id and stage_id <> all (p_stage_ids);
  insert into public.teacher_stages (teacher_id, stage_id)
    select distinct p_teacher_id, s from unnest(p_stage_ids) s on conflict do nothing;
end;
$$;

-- ---------------------------------------------------------------------------
-- The homeroom teacher manages the class, this year only
-- ---------------------------------------------------------------------------

create or replace function public.is_homeroom_of(p_class_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.current_app_role() = 'teacher' and exists (
    select 1
    from public.classes c
    join public.academic_years y on y.id = c.academic_year_id and y.is_current
    where c.id = p_class_id and c.homeroom_teacher_id = public.current_app_user()
  );
$$;

-- Scores: admins, the teacher of the subject, and the homeroom teacher.
create or replace function public.can_enter_scores(p_class_id uuid, p_subject_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_admin()
     or public.is_homeroom_of(p_class_id)
     or (public.current_app_role() = 'teacher' and exists (
       select 1
       from public.class_teachers ct
       join public.classes c on c.id = ct.class_id
       join public.academic_years y on y.id = c.academic_year_id and y.is_current
       where ct.class_id = p_class_id
         and ct.subject_id = p_subject_id
         and ct.teacher_id = public.current_app_user()
     ));
$$;

-- Lessons belong to a level, not to one class. The homeroom teacher of a class
-- may write them for every subject of its level.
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
       from public.classes c
       join public.academic_years y on y.id = c.academic_year_id and y.is_current
       join public.subjects s on s.id = p_subject_id
       where c.level_id = p_level_id
         and c.track_id = p_track_id
         and (
           exists (
             select 1 from public.class_teachers ct
             where ct.class_id = c.id and ct.teacher_id = public.current_app_user() and ct.subject_id in (s.id, s.parent_id)
           )
           or (c.homeroom_teacher_id = public.current_app_user() and exists (
             select 1 from public.level_subjects ls
             where ls.academic_year_id = c.academic_year_id and ls.level_id = c.level_id and ls.track_id = c.track_id
               and ls.subject_id in (s.id, s.parent_id)
           ))
         )
     ));
$$;

-- Students of the class. The tables stay closed to teachers; these functions
-- allow only the names, sex and birth date, never the code or the login account.
-- p_student_id null adds a student. A code that is in use is refused, except for
-- a student who left this same class: they come back, with their old scores.
create or replace function public.save_class_student(p_class_id uuid, p_student_id uuid, p_code text,
  p_name_km text, p_name_en text, p_sex text, p_birth_date date)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  found_id uuid;
begin
  if not public.is_homeroom_of(p_class_id) then
    raise exception 'homeroom teacher only' using errcode = '42501';
  end if;
  if p_student_id is not null then
    select e.student_id into found_id from public.enrollments e
      where e.class_id = p_class_id and e.student_id = p_student_id and e.status = 'active';
    if found_id is null then
      raise exception 'student is not in this class' using errcode = 'SC002';
    end if;
  else
    select s.id into found_id from public.students s where s.student_code = p_code;
    if found_id is null then
      insert into public.students (student_code, full_name_km) values (p_code, p_name_km) returning id into found_id;
      insert into public.enrollments (student_id, class_id, academic_year_id)
        select found_id, c.id, c.academic_year_id from public.classes c where c.id = p_class_id;
    else
      update public.enrollments e set status = 'active', end_date = null
        where e.student_id = found_id and e.class_id = p_class_id and e.status = 'left'
          and not exists (
            select 1 from public.enrollments o
            where o.student_id = found_id and o.academic_year_id = e.academic_year_id and o.status = 'active');
      if not found then
        raise exception 'the code is in use' using errcode = '23505';
      end if;
    end if;
  end if;
  update public.students set full_name_km = p_name_km, full_name_en = p_name_en, sex = p_sex, birth_date = p_birth_date
    where id = found_id;
  return found_id;
end;
$$;

-- Takes a student out of the class. The student and the scores are kept.
create or replace function public.remove_class_student(p_class_id uuid, p_student_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_homeroom_of(p_class_id) then
    raise exception 'homeroom teacher only' using errcode = '42501';
  end if;
  update public.enrollments set status = 'left', end_date = greatest(current_date, start_date)
    where class_id = p_class_id and student_id = p_student_id and status = 'active';
  if not found then
    raise exception 'student is not in this class' using errcode = 'SC002';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Rights and policies
-- ---------------------------------------------------------------------------

alter table public.teacher_stages enable row level security;
revoke all on public.teacher_stages from public, app_api;
grant select on public.teacher_stages to app_api;
create policy teacher_stages_select on public.teacher_stages
  for select to app_api using (public.is_admin() or teacher_id = public.current_app_user());

revoke all on function public.teacher_has_level(uuid, uuid), public.classes_check_teacher(), public.class_teachers_check_teacher(),
  public.set_teacher_stages(uuid, uuid[]), public.is_homeroom_of(uuid),
  public.save_class_student(uuid, uuid, text, text, text, text, date), public.remove_class_student(uuid, uuid) from public;
grant execute on function public.set_teacher_stages(uuid, uuid[]), public.is_homeroom_of(uuid),
  public.save_class_student(uuid, uuid, text, text, text, text, date), public.remove_class_student(uuid, uuid) to app_api;
