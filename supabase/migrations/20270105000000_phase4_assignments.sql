-- Phase 4, second part: homework (assignments) and the work students send in.
-- Run after 20270104000000_phase4_quizzes.sql, as the same owner role.
-- No existing row is changed or removed.
--
-- Work is written only by the two functions below: students cannot touch a score,
-- and teachers cannot change an answer. Homework scores never enter the averages.
-- Photos are objects in the private bucket; the table keeps only their keys.

create table public.assignments (
  id          uuid primary key default gen_random_uuid(),
  class_id    uuid not null references public.classes (id) on delete restrict,
  subject_id  uuid not null references public.subjects (id) on delete restrict,
  lesson_id   uuid references public.lessons (id) on delete set null,
  title       text not null check (btrim(title) <> ''),
  body        text not null default '',
  due_at      timestamptz not null,
  max_score   int check (max_score between 1 and 100), -- null: a comment only
  status      text not null default 'draft' check (status in ('draft', 'published')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index assignments_class_idx on public.assignments (class_id, subject_id);
create index assignments_subject_idx on public.assignments (subject_id);
create index assignments_lesson_idx on public.assignments (lesson_id);

create table public.submissions (
  id               uuid primary key default gen_random_uuid(),
  assignment_id    uuid not null references public.assignments (id) on delete restrict,
  student_id       uuid not null references public.students (id) on delete cascade,
  answer           text not null default '',
  file_paths       text[] not null default '{}' check (cardinality(file_paths) <= 4),
  submitted_at     timestamptz, -- null: marked without anything sent, such as work on paper
  score            numeric(5, 2) check (score >= 0),
  teacher_comment  text not null default '',
  marked_at        timestamptz, -- null: not marked, the student may still change the work
  marked_by        uuid references neon_auth."user" (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (assignment_id, student_id),
  check (score is null or marked_at is not null)
);
create index submissions_student_idx on public.submissions (student_id);
create index submissions_marked_by_idx on public.submissions (marked_by);

create trigger assignments_set_updated_at before update on public.assignments
  for each row execute function public.set_updated_at();
create trigger submissions_set_updated_at before update on public.submissions
  for each row execute function public.set_updated_at();

alter table public.assignments enable row level security;
alter table public.submissions enable row level security;
revoke all on public.assignments, public.submissions from public, app_api;
grant select, insert, update, delete on public.assignments to app_api;
grant select on public.submissions to app_api;

-- ---------------------------------------------------------------------------
-- Who may do what. Only classes of the current academic year.
-- ---------------------------------------------------------------------------

-- A subject the class has, for an admin, the homeroom teacher, or its own teacher.
create or replace function public.can_give_work(p_class_id uuid, p_subject_id uuid)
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
    left join public.class_teachers ct on ct.class_id = c.id and ct.subject_id = p_subject_id
    where c.id = p_class_id
      and (ct.id is not null or exists (
        select 1 from public.level_subjects ls
        where ls.academic_year_id = c.academic_year_id and ls.level_id = c.level_id and ls.track_id = c.track_id
          and ls.subject_id = p_subject_id and ls.hours_per_week > 0
      ))
      and (public.is_admin() or public.is_homeroom_of(c.id)
        or (public.current_app_role() = 'teacher' and ct.teacher_id = public.current_app_user()))
  );
$$;

create or replace function public.can_manage_work(p_assignment_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select public.can_give_work(a.class_id, a.subject_id) from public.assignments a where a.id = p_assignment_id), false);
$$;

create or replace function public.is_in_class_now(p_student_id uuid, p_class_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.enrollments e
    join public.academic_years y on y.id = e.academic_year_id and y.is_current
    where e.student_id = p_student_id and e.class_id = p_class_id and e.status = 'active'
  );
$$;

-- The signed-in student, or a child of the signed-in parent, is in the class now.
create or replace function public.has_learner_in_class(p_class_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.enrollments e
    where e.class_id = p_class_id and public.is_in_class_now(e.student_id, p_class_id)
      and (public.is_student_self(e.student_id) or public.is_guardian_of(e.student_id))
  );
$$;

-- The homework is open to this student, and the signed-in user is the student or a parent.
create or replace function public.can_send_work(p_student_id uuid, p_assignment_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (public.is_student_self(p_student_id) or public.is_guardian_of(p_student_id)) and exists (
    select 1 from public.assignments a
    where a.id = p_assignment_id and a.status = 'published' and public.is_in_class_now(p_student_id, a.class_id)
  );
$$;

create policy assignments_select on public.assignments
  for select to app_api
  using (public.can_give_work(class_id, subject_id) or (status = 'published' and public.has_learner_in_class(class_id)));
create policy assignments_write on public.assignments
  for all to app_api
  using (public.can_give_work(class_id, subject_id))
  with check (public.can_give_work(class_id, subject_id));
create policy submissions_select on public.submissions
  for select to app_api
  using (public.is_student_self(student_id) or public.is_guardian_of(student_id) or public.can_manage_work(assignment_id));

-- ---------------------------------------------------------------------------
-- Sending and marking
-- ---------------------------------------------------------------------------

-- Sends or replaces the work until it is marked. Late work is taken; the time shows it.
-- Returns the photos that are no longer used.
create or replace function public.send_work(p_student_id uuid, p_assignment_id uuid, p_answer text, p_files text[])
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  work public.submissions;
begin
  if not public.can_send_work(p_student_id, p_assignment_id) then
    raise exception 'homework is not open to this student' using errcode = '42501';
  end if;
  insert into public.submissions (assignment_id, student_id) values (p_assignment_id, p_student_id)
    on conflict (assignment_id, student_id) do nothing;
  select * into work from public.submissions
    where assignment_id = p_assignment_id and student_id = p_student_id for update;
  if work.marked_at is not null then
    raise exception 'already marked' using errcode = 'HW001';
  end if;
  update public.submissions set answer = p_answer, file_paths = p_files, submitted_at = clock_timestamp() where id = work.id;
  return array(select unnest(work.file_paths) except select unnest(p_files));
end;
$$;

-- An empty score and an empty comment take the mark away, so the student can send again.
create or replace function public.mark_work(p_assignment_id uuid, p_student_id uuid, p_score numeric, p_comment text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  task public.assignments;
  is_mark boolean := p_score is not null or p_comment <> '';
begin
  select * into task from public.assignments where id = p_assignment_id for share;
  if task.id is null or not public.can_give_work(task.class_id, task.subject_id) then
    raise exception 'not your homework' using errcode = '42501';
  end if;
  if not public.is_in_class_now(p_student_id, task.class_id) then
    raise exception 'student is not in this class' using errcode = 'SC002';
  end if;
  if p_score is not null and (task.max_score is null or p_score < 0 or p_score > task.max_score) then
    raise exception 'score is out of range' using errcode = 'SC001';
  end if;
  insert into public.submissions (assignment_id, student_id) values (p_assignment_id, p_student_id)
    on conflict (assignment_id, student_id) do nothing;
  update public.submissions
    set score = p_score, teacher_comment = p_comment,
        marked_at = case when is_mark then clock_timestamp() end,
        marked_by = case when is_mark then public.current_app_user() end
    where assignment_id = p_assignment_id and student_id = p_student_id;
end;
$$;

revoke all on function public.can_give_work(uuid, uuid), public.can_manage_work(uuid), public.is_in_class_now(uuid, uuid),
  public.has_learner_in_class(uuid), public.can_send_work(uuid, uuid), public.send_work(uuid, uuid, text, text[]),
  public.mark_work(uuid, uuid, numeric, text) from public;
grant execute on function public.can_give_work(uuid, uuid), public.can_manage_work(uuid), public.is_in_class_now(uuid, uuid),
  public.has_learner_in_class(uuid), public.can_send_work(uuid, uuid), public.send_work(uuid, uuid, text, text[]),
  public.mark_work(uuid, uuid, numeric, text) to app_api;
