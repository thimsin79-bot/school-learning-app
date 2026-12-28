-- Phase 5, third part: ranking, grades, and locking and publishing results.
-- Run after 20261229000000_phase5_monthly.sql, as the same owner role.
-- Only adds things. No existing row is changed.

-- One result list of a class: a month, a semester or the year. No row = draft.
create table public.result_periods (
  id             uuid primary key default gen_random_uuid(),
  class_id       uuid not null references public.classes (id) on delete restrict,
  type           text not null check (type in ('month', 'semester', 'year')),
  term_id        uuid references public.terms (id) on delete restrict,
  month          smallint check (month between 1 and 12),
  status         text not null default 'draft' check (status in ('draft', 'locked', 'published')),
  student_count  integer not null default 0, -- students with a rank
  updated_by     uuid references neon_auth."user" (id) on delete set null,
  updated_at     timestamptz not null default now(),
  created_at     timestamptz not null default now(),
  check ((type = 'year') = (term_id is null)),
  check ((type = 'month') = (month is not null)),
  unique nulls not distinct (class_id, type, term_id, month)
);
create index result_periods_term_idx on public.result_periods (term_id);
create index result_periods_updated_by_idx on public.result_periods (updated_by);

-- The results as they were when the list was locked. A later change of class,
-- hours or teachers does not touch them; a corrected score does.
create table public.results (
  id                uuid primary key default gen_random_uuid(),
  result_period_id  uuid not null references public.result_periods (id) on delete cascade,
  student_id        uuid not null references public.students (id) on delete restrict,
  average           numeric, -- null: exempt from everything
  rank              integer,
  grade             text,
  pass              boolean, -- year only
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (result_period_id, student_id)
);
create index results_student_idx on public.results (student_id);

-- ---------------------------------------------------------------------------
-- Calculation
-- ---------------------------------------------------------------------------

-- BUILD-APP.md section 6. Uses the full number, not the rounded one.
create or replace function public.result_grade(p_average numeric)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_average >= 9 then 'A' when p_average >= 8 then 'B' when p_average >= 7 then 'C'
              when p_average >= 6 then 'D' when p_average >= 5 then 'E' when p_average < 5 then 'F' end;
$$;

-- Every average of a class as it is now. kind: month, monthly (average of the
-- months), exam, semester, year.
--   semester = (average of the monthly averages + exam average) / 2
--   year     = (semester 1 + semester 2) / 2, pass from 5
-- Equal averages share a rank: 1, 2, 2, 4. No ranks until the class is complete.
create or replace function public.live_results(p_class_id uuid)
returns table (kind text, term_id uuid, month smallint, student_id uuid, average numeric, missing integer,
               rank integer, grade text, pass boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with tests as materialized (select * from public.period_averages(p_class_id)),
  parts as (
    select t.student_id, t.term_id, sum(t.missing)::integer as missing,
      -- A month where the student is exempt from everything has no average and is left out.
      case when sum(t.missing) filter (where t.month is not null) = 0
        then avg(t.average) filter (where t.month is not null) end as monthly,
      max(t.average) filter (where t.month is null) as exam
    from tests t group by t.student_id, t.term_id
  ),
  semesters as (select p.*, (p.monthly + p.exam) / 2 as average from parts p),
  lines as (
    select case when t.month is null then 'exam' else 'month' end as kind, t.term_id, t.month, t.student_id, t.average, t.missing from tests t
    union all select 'monthly', s.term_id, null, s.student_id, s.monthly, s.missing from semesters s
    union all select 'semester', s.term_id, null, s.student_id, round(s.average, 10), s.missing from semesters s
    union all
    select 'year', null, null, s.student_id, case when count(s.average) = 2 then round(avg(s.average), 10) end, sum(s.missing)::integer
    from semesters s group by s.student_id
  )
  select l.kind, l.term_id, l.month, l.student_id, l.average, l.missing,
    case when l.average is not null and sum(l.missing) over list = 0
      then (rank() over (list order by l.average desc nulls last))::integer end,
    public.result_grade(l.average),
    case when l.kind = 'year' then l.average >= 5 end
  from lines l
  window list as (partition by l.kind, l.term_id, l.month);
$$;

-- Ranks, grades and pass of a saved list, from its saved averages.
create or replace function public.rank_results(p_period_id uuid)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  update public.results r
  set rank = n.rank, grade = public.result_grade(r.average), updated_at = clock_timestamp(),
      pass = case when n.type = 'year' then r.average >= 5 end
  from (
    select x.id, p.type, case when x.average is not null then rank() over (order by x.average desc nulls last) end as rank
    from public.results x join public.result_periods p on p.id = x.result_period_id
    where p.id = p_period_id
  ) n
  where n.id = r.id;
  update public.result_periods p
  set student_count = (select count(r.rank) from public.results r where r.result_period_id = p.id)
  where p.id = p_period_id;
$$;

-- ---------------------------------------------------------------------------
-- Locking and publishing: draft <-> locked <-> published. Admins only.
-- ---------------------------------------------------------------------------

create or replace function public.set_results_status(p_class_id uuid, p_type text, p_term_id uuid, p_month smallint, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  period public.result_periods;
begin
  if not public.is_admin() then
    raise exception 'admins only' using errcode = '42501';
  end if;
  if p_type <> 'year' and not exists (
    select 1 from public.terms t join public.classes c on c.academic_year_id = t.academic_year_id
    where c.id = p_class_id and t.id = p_term_id and (p_type <> 'month' or p_month = any (t.test_months))
  ) then
    raise exception 'no such period' using errcode = 'SC005';
  end if;
  -- No score may be on its way in while the list is made.
  lock table public.scores in share row exclusive mode;
  insert into public.result_periods (class_id, type, term_id, month) values (p_class_id, p_type, p_term_id, p_month)
    on conflict do nothing;
  select * into period from public.result_periods r
    where r.class_id = p_class_id and r.type = p_type and r.term_id is not distinct from p_term_id and r.month is not distinct from p_month
    for update;
  if (period.status, p_status) not in (('draft', 'locked'), ('locked', 'published'), ('published', 'locked'), ('locked', 'draft')) then
    raise exception 'someone else changed the status' using errcode = 'SC009';
  end if;
  if period.status = 'draft' then
    insert into public.results (result_period_id, student_id, average)
      select period.id, l.student_id, l.average from public.live_results(p_class_id) l
      where l.kind = p_type and l.term_id is not distinct from p_term_id and l.month is not distinct from p_month and l.missing = 0;
    -- Everybody must be complete, and there must be something to rank.
    if not exists (select 1 from public.results r where r.result_period_id = period.id and r.average is not null)
      or (select count(*) from public.results r where r.result_period_id = period.id)
         <> (select count(*) from public.enrollments e where e.class_id = p_class_id and e.status = 'active') then
      raise exception 'scores are missing' using errcode = 'SC010';
    end if;
    perform public.rank_results(period.id);
  elsif p_status = 'draft' then
    delete from public.results r where r.result_period_id = period.id;
  end if;
  update public.result_periods r
    set status = p_status, updated_by = public.current_app_user(), updated_at = clock_timestamp()
    where r.id = period.id;
end;
$$;

-- A test is locked by its own month, its semester or the year.
create or replace function public.test_locked(p_class_id uuid, p_term_id uuid, p_month smallint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.result_periods r
    where r.class_id = p_class_id and r.status <> 'draft'
      and (r.type = 'year' or (r.term_id = p_term_id and (r.type = 'semester' or r.month = p_month)))
  );
$$;

-- After locking, only an admin changes a score, with a reason, and never to empty.
-- The API puts the reason in the setting app.score_reason of the transaction.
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
  if public.test_locked(sheet.class_id, sheet.term_id, sheet.month) then
    if not public.is_admin() then
      raise exception 'results are locked' using errcode = 'SC007';
    end if;
    if coalesce(btrim(current_setting('app.score_reason', true)), '') = '' then
      raise exception 'a reason is needed' using errcode = 'SC008';
    end if;
    if new.score is null and new.status = 'scored' then
      raise exception 'a locked score cannot be empty' using errcode = 'SC011';
    end if;
  end if;
  new.updated_by = public.current_app_user();
  new.updated_at = clock_timestamp();
  return new;
end;
$$;

create or replace function public.scores_history()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_score numeric;
  old_status text = 'scored';
begin
  if tg_op = 'UPDATE' then
    old_score = old.score;
    old_status = old.status;
  end if;
  if old_score is distinct from new.score or old_status <> new.status then
    insert into public.score_audit (score_id, old_value, new_value, old_status, new_status, changed_by, reason)
    values (new.id, old_score, new.score, old_status, new.status, new.updated_by,
      nullif(btrim(current_setting('app.score_reason', true)), ''));
  end if;
  return null;
end;
$$;

-- A corrected score also corrects the locked lists it belongs to.
create or replace function public.scores_update_results()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  period record;
begin
  for period in
    select distinct r.id, r.class_id, r.type, r.term_id, r.month
    from changed s
    join public.assessments a on a.id = s.assessment_id
    join public.result_periods r on r.class_id = a.class_id and r.status <> 'draft'
      and (r.type = 'year' or (r.term_id = a.term_id and (r.type = 'semester' or r.month = a.month)))
  loop
    update public.results x set average = l.average
      from public.live_results(period.class_id) l
      where x.result_period_id = period.id and x.student_id = l.student_id and l.kind = period.type and l.missing = 0
        and l.term_id is not distinct from period.term_id and l.month is not distinct from period.month;
    perform public.rank_results(period.id);
  end loop;
  return null;
end;
$$;
create trigger scores_insert_results after insert on public.scores
  referencing new table as changed for each statement execute function public.scores_update_results();
create trigger scores_update_results after update on public.scores
  referencing new table as changed for each statement execute function public.scores_update_results();

-- Also: the months of a locked semester or year stay as they are.
create or replace function public.terms_keep_months()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.assessments a
    join public.scores s on s.assessment_id = a.id
    where a.term_id = new.id and a.type = 'monthly' and a.month <> all (new.test_months)
      and (s.score is not null or s.status <> 'scored')
  ) then
    raise exception 'this month already has scores' using errcode = 'SC006';
  end if;
  if new.test_months <> old.test_months and exists (
    select 1
    from public.result_periods r
    join public.classes c on c.id = r.class_id
    where r.status <> 'draft' and c.academic_year_id = new.academic_year_id
      and (r.type = 'year' or (r.type = 'semester' and r.term_id = new.id))
  ) then
    raise exception 'results are locked' using errcode = 'SC007';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Rights and policies. Lists are written only by the functions above.
--   admin and homeroom teacher: every list
--   other teachers of the class: published lists
--   student and parents: their own line of a published list
-- ---------------------------------------------------------------------------

create or replace function public.can_view_results(p_class_id uuid, p_status text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.can_view_averages(p_class_id) or (p_status = 'published' and public.is_teacher_of_class(p_class_id));
$$;

create or replace function public.has_own_result(p_period_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.results r
    where r.result_period_id = p_period_id and (public.is_student_self(r.student_id) or public.is_guardian_of(r.student_id))
  );
$$;

alter table public.result_periods enable row level security;
alter table public.results        enable row level security;
revoke all on public.result_periods, public.results from public, app_api;
grant select on public.result_periods, public.results to app_api;

revoke all on function public.result_grade(numeric), public.live_results(uuid), public.rank_results(uuid),
  public.set_results_status(uuid, text, uuid, smallint, text), public.test_locked(uuid, uuid, smallint),
  public.scores_update_results(), public.can_view_results(uuid, text), public.has_own_result(uuid) from public;
grant execute on function public.live_results(uuid), public.set_results_status(uuid, text, uuid, smallint, text),
  public.test_locked(uuid, uuid, smallint), public.can_view_results(uuid, text), public.has_own_result(uuid) to app_api;

create policy result_periods_select on public.result_periods
  for select to app_api
  using (public.can_view_results(class_id, status) or (status = 'published' and public.has_own_result(id)));
create policy results_select on public.results
  for select to app_api
  using (exists (
    select 1 from public.result_periods p
    where p.id = result_period_id
      and (public.can_view_results(p.class_id, p.status)
        or (p.status = 'published' and (public.is_student_self(student_id) or public.is_guardian_of(student_id))))
  ));
