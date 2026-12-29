-- A few words about a teacher, in the profile. Run after 20270108000000_teacher_profiles.sql.
alter table public.teacher_profiles add column bio text check (char_length(bio) between 1 and 1000);
