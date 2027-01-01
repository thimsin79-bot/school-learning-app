-- The name and logo of the school for the login page, which is seen before signing in.
-- Run after 20270109000000_teacher_bio.sql. Only these three values are open to everyone;
-- the address, phone and principal still need an account.
create or replace function public.school_brand()
returns table (name_km text, name_en text, logo text)
language sql
stable
security definer
set search_path = ''
as $$
  select s.name_km, s.name_en, s.logo from public.school_settings s;
$$;
revoke all on function public.school_brand() from public;
grant execute on function public.school_brand() to app_api;
