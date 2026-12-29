-- School settings: the name on printed pages, and the grading rules of each year.
-- Run after 20270106000000_timetable.sql, as the same owner role.
-- The rules start with the values the app already used, so no result changes.

-- One row for the whole school. Everything may be empty: the school fills it in.
create table public.school_settings (
  id              uuid primary key default gen_random_uuid(),
  only_one        boolean not null default true unique check (only_one),
  name_km         text check (char_length(name_km) between 1 and 150),
  name_en         text check (char_length(name_en) between 1 and 150),
  address         text check (char_length(address) between 1 and 300),
  phone           text check (char_length(phone) between 1 and 60),
  principal_name  text check (char_length(principal_name) between 1 and 100),
  -- A small picture inside the row, so that it is there when a page is printed.
  logo            text check (char_length(logo) <= 150000 and logo ~ '^data:image/(png|jpeg);base64,[A-Za-z0-9+/]+=*$'),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  updated_by      uuid references neon_auth."user" (id) on delete set null
);
create index school_settings_updated_by_idx on public.school_settings (updated_by);
insert into public.school_settings default values;

-- BUILD-APP.md section 6. Each year keeps its own rules, so old results stay right.
create table public.grading_rules (
  id                uuid primary key default gen_random_uuid(),
  academic_year_id  uuid not null unique references public.academic_years (id) on delete cascade,
  pass_mark         numeric(4, 2) not null default 5 check (pass_mark > 0 and pass_mark <= 10),
  -- The lowest average of each grade. Below grade_e is F.
  grade_a           numeric(4, 2) not null default 9,
  grade_b           numeric(4, 2) not null default 8,
  grade_c           numeric(4, 2) not null default 7,
  grade_d           numeric(4, 2) not null default 6,
  grade_e           numeric(4, 2) not null default 5,
  -- The words in the follow-up book. Below word_medium is weak.
  word_good         numeric(4, 2) not null default 8,
  word_fairly_good  numeric(4, 2) not null default 6.5,
  word_medium       numeric(4, 2) not null default 5,
  -- true: an absent test counts as 0. false: the subject is left out, like exempt.
  absent_counts     boolean not null default true,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  updated_by        uuid references neon_auth."user" (id) on delete set null,
  check (10 >= grade_a and grade_a > grade_b and grade_b > grade_c and grade_c > grade_d and grade_d > grade_e and grade_e > 0),
  check (10 >= word_good and word_good > word_fairly_good and word_fairly_good > word_medium and word_medium > 0)
);
create index grading_rules_updated_by_idx on public.grading_rules (updated_by);
insert into public.grading_rules (academic_year_id) select id from public.academic_years;

-- A new year starts with the rules of the latest year.
create or replace function public.academic_years_add_rules()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.grading_rules (academic_year_id, pass_mark, grade_a, grade_b, grade_c, grade_d, grade_e,
    word_good, word_fairly_good, word_medium, absent_counts)
  select new.id, g.pass_mark, g.grade_a, g.grade_b, g.grade_c, g.grade_d, g.grade_e,
    g.word_good, g.word_fairly_good, g.word_medium, g.absent_counts
  from public.grading_rules g join public.academic_years y on y.id = g.academic_year_id
  where y.id <> new.id
  order by y.start_date desc limit 1;
  if not found then
    insert into public.grading_rules (academic_year_id) values (new.id);
  end if;
  return null;
end;
$$;
create trigger academic_years_add_rules after insert on public.academic_years
  for each row execute function public.academic_years_add_rules();

-- How many result lists of a year are locked or published.
create or replace function public.locked_lists(p_year_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
  from public.result_periods r join public.classes c on c.id = r.class_id
  where c.academic_year_id = p_year_id and r.status <> 'draft';
$$;

-- A locked list was made with the old rules, and a corrected score would mix the two.
create or replace function public.grading_rules_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- The same lock as in set_results_status: no list may be locked at this moment.
  lock table public.scores in share row exclusive mode;
  if public.locked_lists(old.academic_year_id) > 0 then
    raise exception 'results of this year are locked' using errcode = 'GR001';
  end if;
  new.academic_year_id = old.academic_year_id;
  new.updated_by = public.current_app_user();
  new.updated_at = clock_timestamp();
  return new;
end;
$$;
create trigger grading_rules_check before update on public.grading_rules
  for each row execute function public.grading_rules_check();

create or replace function public.class_rules(p_class_id uuid)
returns setof public.grading_rules
language sql
stable
security definer
set search_path = ''
as $$
  select g.* from public.grading_rules g join public.classes c on c.academic_year_id = g.academic_year_id where c.id = p_class_id;
$$;

-- ---------------------------------------------------------------------------
-- The calculation, as before, but with the rules of the year
-- ---------------------------------------------------------------------------

create or replace function public.result_grade(p_average numeric, p_rules public.grading_rules)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_average >= p_rules.grade_a then 'A' when p_average >= p_rules.grade_b then 'B'
              when p_average >= p_rules.grade_c then 'C' when p_average >= p_rules.grade_d then 'D'
              when p_average >= p_rules.grade_e then 'E' when p_average < p_rules.grade_e then 'F' end;
$$;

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
      / nullif(sum(sub.coefficient) filter (where v.status = 'scored' or (v.status = 'absent' and r.absent_counts)), 0), 10) end,
    (count(*) - count(v.id))::integer
  from public.enrollments e
  cross join periods p
  cross join public.class_rules(p_class_id) r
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

create or replace function public.live_results(p_class_id uuid)
returns table (kind text, term_id uuid, month smallint, student_id uuid, average numeric, missing integer,
               rank integer, grade text, pass boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with rules as materialized (select * from public.class_rules(p_class_id)),
  tests as materialized (select * from public.period_averages(p_class_id)),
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
    public.result_grade(l.average, r),
    case when l.kind = 'year' then l.average >= r.pass_mark end
  from lines l cross join rules r
  window list as (partition by l.kind, l.term_id, l.month);
$$;

create or replace function public.rank_results(p_period_id uuid)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  update public.results r
  set rank = n.rank, grade = public.result_grade(r.average, n.rules), updated_at = clock_timestamp(),
      pass = case when n.type = 'year' then r.average >= (n.rules).pass_mark end
  from (
    select x.id, p.type, g as rules, case when x.average is not null then rank() over (order by x.average desc nulls last) end as rank
    from public.results x join public.result_periods p on p.id = x.result_period_id
    cross join lateral public.class_rules(p.class_id) g
    where p.id = p_period_id
  ) n
  where n.id = r.id;
  update public.result_periods p
  set student_count = (select count(r.rank) from public.results r where r.result_period_id = p.id)
  where p.id = p_period_id;
$$;

drop function public.result_grade(numeric);

-- ---------------------------------------------------------------------------
-- Rights: everyone signed in reads, only an admin changes. Rows are never added or
-- removed by hand.
-- ---------------------------------------------------------------------------

alter table public.school_settings enable row level security;
alter table public.grading_rules   enable row level security;
revoke all on public.school_settings, public.grading_rules from public, app_api;
grant select, update on public.school_settings, public.grading_rules to app_api;
create policy school_settings_select on public.school_settings
  for select to app_api using (public.current_app_role() is not null);
create policy school_settings_update on public.school_settings
  for update to app_api using (public.is_admin()) with check (public.is_admin());
create policy grading_rules_select on public.grading_rules
  for select to app_api using (public.current_app_role() is not null);
create policy grading_rules_update on public.grading_rules
  for update to app_api using (public.is_admin()) with check (public.is_admin());

revoke all on function public.academic_years_add_rules(), public.grading_rules_check(), public.locked_lists(uuid),
  public.class_rules(uuid), public.result_grade(numeric, public.grading_rules) from public;
grant execute on function public.locked_lists(uuid) to app_api;
