-- Phase 5, first part: semester scores with a maximum, who changed them, and history.
-- Run after 20261228200000_phase3_lessons.sql, as the same owner role.
-- Only adds things. No existing row is changed or removed.

-- The highest score of a subject, per year, level and track. BUILD-APP.md section 6: 0 to 10.
alter table public.level_subjects
  add column max_score numeric(5, 2) not null default 10 check (max_score > 0);

-- Lets a score sheet prove that its semester belongs to the year of its class.
alter table public.terms add constraint terms_id_year_key unique (id, academic_year_id);

-- One score sheet: a class, a subject and a semester. "monthly" is for later.
create table public.assessments (
  id                uuid primary key default gen_random_uuid(),
  class_id          uuid not null,
  academic_year_id  uuid not null,
  term_id           uuid not null,
  subject_id        uuid not null references public.subjects (id) on delete restrict,
  type              text not null default 'semester_exam' check (type in ('monthly', 'semester_exam')),
  month             smallint check (month between 1 and 12),
  max_score         numeric(5, 2) not null check (max_score > 0),
  created_at        timestamptz not null default now(),
  foreign key (class_id, academic_year_id) references public.classes (id, academic_year_id) on delete restrict,
  foreign key (term_id, academic_year_id) references public.terms (id, academic_year_id) on delete restrict,
  check ((type = 'monthly') = (month is not null)),
  unique nulls not distinct (class_id, subject_id, term_id, type, month)
);
create index assessments_term_idx on public.assessments (term_id, academic_year_id);
create index assessments_subject_idx on public.assessments (subject_id);

-- score null = not entered (or cleared). It never means 0.
create table public.scores (
  id             uuid primary key default gen_random_uuid(),
  assessment_id  uuid not null references public.assessments (id) on delete restrict,
  student_id     uuid not null references public.students (id) on delete restrict,
  score          numeric check (score >= 0 and score = round(score, 2)),
  updated_by     uuid references neon_auth."user" (id) on delete set null,
  updated_at     timestamptz not null default now(),
  created_at     timestamptz not null default now(),
  unique (assessment_id, student_id)
);
create index scores_student_idx on public.scores (student_id);
create index scores_updated_by_idx on public.scores (updated_by);

create table public.score_audit (
  id          uuid primary key default gen_random_uuid(),
  score_id    uuid not null references public.scores (id) on delete restrict,
  old_value   numeric,
  new_value   numeric,
  changed_by  uuid references neon_auth."user" (id) on delete set null,
  reason      text,
  changed_at  timestamptz not null default now()
);
create index score_audit_score_idx on public.score_audit (score_id);
create index score_audit_changed_by_idx on public.score_audit (changed_by);

-- ---------------------------------------------------------------------------
-- Who may do what
-- ---------------------------------------------------------------------------

-- The maximum for a subject in a class. Lower secondary child subjects use the
-- row of their parent. Null means no scores here: the subject is not in this
-- level, or it is kindergarten (the school has not chosen numbers or words yet).
create or replace function public.score_max(p_class_id uuid, p_subject_id uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select ls.max_score
  from public.classes c
  join public.levels l on l.id = c.level_id
  join public.stages st on st.id = l.stage_id and st.code <> 'KINDERGARTEN'
  join public.subjects s on s.id = p_subject_id
  join public.level_subjects ls
    on ls.academic_year_id = c.academic_year_id and ls.level_id = c.level_id and ls.track_id = c.track_id
   and ls.subject_id in (s.id, s.parent_id)
  where c.id = p_class_id
  order by (ls.subject_id = s.id) desc
  limit 1;
$$;

-- Admins, and the teacher given this subject in this class, this year only.
create or replace function public.can_enter_scores(p_class_id uuid, p_subject_id uuid)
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
       where ct.class_id = p_class_id
         and ct.subject_id = p_subject_id
         and ct.teacher_id = public.current_app_user()
     ));
$$;

-- Also the homeroom teacher, for every subject of the class.
create or replace function public.can_view_scores(p_class_id uuid, p_subject_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_admin()
     or (public.current_app_role() = 'teacher' and (
       exists (
         select 1 from public.classes c
         where c.id = p_class_id and c.homeroom_teacher_id = public.current_app_user()
       )
       or exists (
         select 1 from public.class_teachers ct
         where ct.class_id = p_class_id
           and ct.subject_id = p_subject_id
           and ct.teacher_id = public.current_app_user()
       )
     ));
$$;

create or replace function public.can_enter_assessment(p_assessment_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select public.can_enter_scores(a.class_id, a.subject_id) from public.assessments a where a.id = p_assessment_id
  ), false);
$$;

create or replace function public.can_view_assessment(p_assessment_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select public.can_view_scores(a.class_id, a.subject_id) from public.assessments a where a.id = p_assessment_id
  ), false);
$$;

-- Names of the people who last changed the scores of one sheet.
-- Security definer: teachers cannot read accounts, and get only these names.
create or replace function public.score_editors(p_assessment_id uuid)
returns table (student_id uuid, name text)
language sql
stable
security definer
set search_path = ''
as $$
  select s.student_id, u.name
  from public.scores s
  join neon_auth."user" u on u.id = s.updated_by
  where s.assessment_id = p_assessment_id
    and public.can_view_assessment(p_assessment_id);
$$;

-- ---------------------------------------------------------------------------
-- Rules the database keeps by itself. The API turns the codes into messages.
-- ---------------------------------------------------------------------------

-- Year and maximum always come from the class, never from the browser.
create or replace function public.assessments_fill()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  select c.academic_year_id into new.academic_year_id from public.classes c where c.id = new.class_id;
  new.max_score = public.score_max(new.class_id, new.subject_id);
  if new.max_score is null then
    raise exception 'no scores for this subject in this class' using errcode = 'SC004';
  end if;
  return new;
end;
$$;
create trigger assessments_fill before insert on public.assessments
  for each row execute function public.assessments_fill();

create or replace function public.scores_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  sheet public.assessments;
begin
  select * into sheet from public.assessments a where a.id = new.assessment_id;
  if new.score > sheet.max_score then
    raise exception 'score is above the maximum' using errcode = 'SC001';
  end if;
  if not exists (
    select 1 from public.enrollments e
    where e.student_id = new.student_id and e.class_id = sheet.class_id and e.status = 'active'
  ) then
    raise exception 'student is not in this class' using errcode = 'SC002';
  end if;
  new.updated_by = public.current_app_user();
  new.updated_at = clock_timestamp();
  return new;
end;
$$;
create trigger scores_check before insert or update of score on public.scores
  for each row execute function public.scores_check();

create or replace function public.scores_history()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_score numeric;
begin
  if tg_op = 'UPDATE' then
    old_score = old.score;
  end if;
  if old_score is distinct from new.score then
    insert into public.score_audit (score_id, old_value, new_value, changed_by)
    values (new.id, old_score, new.score, new.updated_by);
  end if;
  return null;
end;
$$;
create trigger scores_history after insert or update of score on public.scores
  for each row execute function public.scores_history();

-- 8 out of 10 must not silently become 8 out of 50.
create or replace function public.level_subjects_keep_max()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (tg_op = 'DELETE' or new.max_score <> old.max_score) and exists (
    select 1
    from public.assessments a
    join public.classes c on c.id = a.class_id
    join public.subjects s on s.id = a.subject_id
    where c.academic_year_id = old.academic_year_id
      and c.level_id = old.level_id
      and c.track_id = old.track_id
      and old.subject_id in (s.id, s.parent_id)
  ) then
    raise exception 'this subject already has scores' using errcode = 'SC003';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
create trigger level_subjects_keep_max before update of max_score or delete on public.level_subjects
  for each row execute function public.level_subjects_keep_max();

-- ---------------------------------------------------------------------------
-- Rights and policies. Nobody deletes scores, and nobody can write who or when.
-- ---------------------------------------------------------------------------

alter table public.assessments enable row level security;
alter table public.scores      enable row level security;
alter table public.score_audit enable row level security;
revoke all on public.assessments, public.scores, public.score_audit from public, app_api;
grant select on public.assessments, public.scores, public.score_audit to app_api;
grant insert (class_id, subject_id, term_id, type, month) on public.assessments to app_api;
grant insert (assessment_id, student_id, score), update (score) on public.scores to app_api;

revoke all on function public.assessments_fill(), public.scores_check(), public.scores_history(),
  public.level_subjects_keep_max() from public;
grant execute on function public.score_max(uuid, uuid), public.can_enter_scores(uuid, uuid),
  public.can_view_scores(uuid, uuid), public.can_enter_assessment(uuid), public.can_view_assessment(uuid),
  public.score_editors(uuid) to app_api;

create policy assessments_select on public.assessments
  for select to app_api using (public.can_view_scores(class_id, subject_id));
create policy assessments_insert on public.assessments
  for insert to app_api with check (public.can_enter_scores(class_id, subject_id));

create policy scores_select on public.scores
  for select to app_api using (public.can_view_assessment(assessment_id));
create policy scores_insert on public.scores
  for insert to app_api with check (public.can_enter_assessment(assessment_id));
create policy scores_update on public.scores
  for update to app_api
  using (public.can_enter_assessment(assessment_id)) with check (public.can_enter_assessment(assessment_id));

-- Written only by the trigger. Whoever sees a score sees its history.
create policy score_audit_select on public.score_audit
  for select to app_api using (exists (select 1 from public.scores s where s.id = score_id));
