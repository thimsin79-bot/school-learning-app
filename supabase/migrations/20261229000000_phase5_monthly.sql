-- Phase 5, second part: monthly tests, absent and exempt, and averages.
-- Run after 20261228300000_phase5_scores.sql, as the same owner role.
-- Only adds things. Existing scores keep their value and count as 'scored'.

-- The months of a semester that have a monthly test. The admin chooses them;
-- the month of the semester exam has none (BUILD-APP.md section 6).
alter table public.terms
  add column test_months smallint[] not null default '{}'
    check (test_months <@ array[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]);

-- absent counts as 0 in an average; exempt leaves the subject out.
-- 'scored' with an empty score means: not entered yet.
alter table public.scores
  add column status text not null default 'scored' check (status in ('scored', 'absent', 'exempt')),
  add constraint scores_status_score check (status = 'scored' or score is null);
alter table public.score_audit
  add column old_status text,
  add column new_status text;

grant insert (status), update (status) on public.scores to app_api;

-- ---------------------------------------------------------------------------
-- Rules the database keeps by itself
-- ---------------------------------------------------------------------------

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
  if new.type = 'monthly' and not exists (
    select 1 from public.terms t where t.id = new.term_id and new.month = any (t.test_months)
  ) then
    raise exception 'this month has no monthly test' using errcode = 'SC005';
  end if;
  return new;
end;
$$;

-- A month with scores must not disappear from the averages.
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
  return new;
end;
$$;
create trigger terms_keep_months before update of test_months on public.terms
  for each row execute function public.terms_keep_months();

drop trigger scores_check on public.scores;
create trigger scores_check before insert or update of score, status on public.scores
  for each row execute function public.scores_check();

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
    insert into public.score_audit (score_id, old_value, new_value, old_status, new_status, changed_by)
    values (new.id, old_score, new.score, old_status, new.status, new.updated_by);
  end if;
  return null;
end;
$$;
drop trigger scores_history on public.scores;
create trigger scores_history after insert or update of score, status on public.scores
  for each row execute function public.scores_history();

-- ---------------------------------------------------------------------------
-- Averages
-- ---------------------------------------------------------------------------

-- An average covers all subjects, so only admins and the homeroom teacher see it.
create or replace function public.can_view_averages(p_class_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_admin()
     or (public.current_app_role() = 'teacher' and exists (
       select 1 from public.classes c
       where c.id = p_class_id and c.homeroom_teacher_id = public.current_app_user()
     ));
$$;

-- The subjects that count in the averages of a class: those with weekly hours
-- or a teacher. When child subjects are taught (Physics), their parent (Science)
-- does not count too, unless it has a teacher of its own.
create or replace function public.average_subjects(p_class_id uuid)
returns table (subject_id uuid, coefficient numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, ls.coefficient
  from public.classes c
  cross join public.subjects s
  cross join lateral (
    select x.coefficient, x.subject_id = s.id and x.hours_per_week > 0 as has_hours
    from public.level_subjects x
    where x.academic_year_id = c.academic_year_id and x.level_id = c.level_id and x.track_id = c.track_id
      and x.subject_id in (s.id, s.parent_id)
    order by (x.subject_id = s.id) desc
    limit 1
  ) ls
  where c.id = p_class_id
    and public.score_max(c.id, s.id) is not null
    and (
      exists (select 1 from public.class_teachers ct where ct.class_id = c.id and ct.subject_id = s.id)
      or (ls.has_hours and not exists (
        select 1
        from public.class_teachers ct
        join public.subjects child on child.id = ct.subject_id
        where ct.class_id = c.id and child.parent_id = s.id
      ))
    );
$$;

-- One row per student and test period of the year. month null = the semester exam.
-- missing: how many subjects have no score, absent or exempt yet. The average is
-- null until missing is 0, because an empty score is not 0. Scores are taken to a
-- maximum of 10 first. Rounded at 10 decimals only to remove the noise of dividing.
create or replace function public.period_averages(p_class_id uuid)
returns table (student_id uuid, term_id uuid, month smallint, average numeric, missing integer)
language sql
stable
security definer
set search_path = ''
as $$
  with periods as (
    select t.id as term_id, m.month
    from public.classes c
    join public.terms t on t.academic_year_id = c.academic_year_id
    cross join lateral (select unnest(t.test_months) as month union select null) m
    where c.id = p_class_id
  )
  select e.student_id, p.term_id, p.month,
    case when count(*) = count(v.id) then round(
      sum(case v.status when 'absent' then 0 when 'scored' then v.score * 10 / v.max_score end * sub.coefficient)
      / nullif(sum(sub.coefficient) filter (where v.status <> 'exempt'), 0), 10) end,
    (count(*) - count(v.id))::integer
  from public.enrollments e
  cross join periods p
  cross join public.average_subjects(p_class_id) sub
  left join lateral (
    select s.id, s.score, s.status, a.max_score
    from public.assessments a
    join public.scores s on s.assessment_id = a.id and s.student_id = e.student_id
    where a.class_id = p_class_id and a.subject_id = sub.subject_id and a.term_id = p.term_id
      and a.type = case when p.month is null then 'semester_exam' else 'monthly' end
      and a.month is not distinct from p.month
      and (s.score is not null or s.status <> 'scored')
  ) v on true
  where e.class_id = p_class_id and e.status = 'active' and public.can_view_averages(p_class_id)
  group by e.student_id, p.term_id, p.month;
$$;

revoke all on function public.terms_keep_months(), public.can_view_averages(uuid),
  public.average_subjects(uuid), public.period_averages(uuid) from public;
grant execute on function public.can_view_averages(uuid), public.period_averages(uuid) to app_api;
