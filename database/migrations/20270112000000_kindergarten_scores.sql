-- Kindergarten gets number scores like every other level: entered, averaged, ranked, graded.
-- Run after 20270111000000_kindergarten_names.sql, as the same owner role.
-- Only replaces one function. No row is changed.

-- The highest score of a subject in a class. A child subject (Physics) without a row of its
-- own uses the row of its parent. Null means no scores: the subject is not in this level.
create or replace function public.score_max(p_class_id uuid, p_subject_id uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select ls.max_score
  from public.classes c
  join public.subjects s on s.id = p_subject_id
  join public.level_subjects ls
    on ls.academic_year_id = c.academic_year_id and ls.level_id = c.level_id and ls.track_id = c.track_id
   and ls.subject_id in (s.id, s.parent_id)
  where c.id = p_class_id
  order by (ls.subject_id = s.id) desc
  limit 1;
$$;
