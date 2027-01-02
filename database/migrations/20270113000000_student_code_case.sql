-- A student code is the same code in capital and small letters: TEST-01 and test-01.
-- Run after 20270112000000_kindergarten_scores.sql, as the same owner role, and after the API
-- that no longer names the old rule is deployed. No row is changed. It stops by itself when
-- two saved codes differ only in their letters:
--   select lower(student_code), count(*) from public.students group by 1 having count(*) > 1;

alter table public.students drop constraint students_student_code_key;
create unique index students_student_code_key on public.students (lower(student_code));

-- As before, but the code of a student who left is found in any letter case.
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
    select s.id into found_id from public.students s where lower(s.student_code) = lower(p_code);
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
