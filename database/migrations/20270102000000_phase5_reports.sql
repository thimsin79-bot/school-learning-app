-- Phase 5: what the printed score lists and report cards need.
-- Run after 20270101000000_phase5_attendance.sql, as the same owner role.
-- Only adds reading functions. No table or row is changed.

-- Subjects are listed by their load (hours per week) in each level, most first.
-- This is the order for subjects with the same hours: that of BUILD-APP.md section 5.
-- Subjects the school adds come after them.
create or replace function public.subject_order(p_code text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_position(array['PSY', 'KHM', 'KHM_LIT', 'PMATH', 'MATH', 'SCI', 'SOC', 'FL', 'PHY', 'CHEM', 'BIO', 'EARTH',
    'HIST', 'GEO', 'CIVIC', 'HOME', 'ICT', 'PE', 'ART', 'HEALTH', 'LIFE'], p_code), 100);
$$;

-- The top of the page, for an admin and the homeroom teacher of the class.
-- Teachers cannot read accounts, and get only this one name.
create or replace function public.report_head(p_class_id uuid)
returns table (year_name text, class_name text, level_km text, level_en text, stage_km text, stage_en text,
               track_code text, track_km text, track_en text, teacher_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select y.name, c.name, l.name_km, l.name_en, st.name_km, st.name_en, t.code, t.name_km, t.name_en, u.name
  from public.classes c
  join public.academic_years y on y.id = c.academic_year_id
  join public.levels l on l.id = c.level_id
  join public.stages st on st.id = l.stage_id
  join public.tracks t on t.id = c.track_id
  left join neon_auth."user" u on u.id = c.homeroom_teacher_id
  where c.id = p_class_id and public.can_view_averages(p_class_id);
$$;

-- Exactly the subjects that count in the average, so the printed scores add up, in the
-- order of their load. hours_of is the subject that has the hours: lower secondary child
-- subjects (Physics) have none of their own and share those of their parent (Science).
create or replace function public.report_subjects(p_class_id uuid)
returns table (id uuid, name_km text, name_en text, max_score numeric, hours integer, hours_of uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.name_km, s.name_en, public.score_max(p_class_id, s.id), h.hours_per_week, h.subject_id
  from public.average_subjects(p_class_id) a
  join public.subjects s on s.id = a.subject_id
  join public.classes c on c.id = p_class_id
  cross join lateral (
    select ls.hours_per_week, ls.subject_id
    from public.level_subjects ls
    where ls.academic_year_id = c.academic_year_id and ls.level_id = c.level_id and ls.track_id = c.track_id
      and ls.subject_id in (s.id, s.parent_id)
    order by (ls.subject_id = s.id and ls.hours_per_week > 0) desc, ls.hours_per_week desc
    limit 1
  ) h
  join public.subjects owner on owner.id = h.subject_id
  where public.can_view_averages(p_class_id)
  order by h.hours_per_week desc, public.subject_order(owner.code), owner.code, (s.id = owner.id) desc, public.subject_order(s.code), s.code;
$$;

revoke all on function public.subject_order(text), public.report_head(uuid), public.report_subjects(uuid) from public;
grant execute on function public.subject_order(text), public.report_head(uuid), public.report_subjects(uuid) to app_api;
