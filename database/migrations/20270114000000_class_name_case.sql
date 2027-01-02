-- A class name is the same name in capital and small letters, inside one school year.
-- Run after 20270113000000_student_code_case.sql, as the same owner role, and after the API
-- that no longer names the old rule is deployed. No row is changed. It stops by itself when
-- two classes of a year differ only in their letters:
--   select academic_year_id, lower(name), count(*) from public.classes group by 1, 2 having count(*) > 1;

alter table public.classes drop constraint classes_academic_year_id_name_key;
create unique index classes_academic_year_id_name_key on public.classes (academic_year_id, lower(name));
