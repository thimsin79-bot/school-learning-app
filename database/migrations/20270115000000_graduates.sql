-- Students who finished school: the class they finished in, and the day.
-- Run after 20270114000000_class_name_case.sql, as the same owner role. Only adds things.
-- The class, scores and results of the student stay as they are.

create table public.graduates (
  id           uuid primary key default gen_random_uuid(),
  student_id   uuid not null unique references public.students (id) on delete restrict,
  class_id     uuid not null references public.classes (id) on delete restrict,
  finished_on  date not null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  updated_by   uuid references neon_auth."user" (id) on delete set null
);
create index graduates_class_idx on public.graduates (class_id);
create index graduates_updated_by_idx on public.graduates (updated_by);

-- Only the highest level ends school, and only for a student of that class.
create or replace function public.graduates_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.classes c join public.levels l on l.id = c.level_id
    where c.id = new.class_id and l.sort_order = (select max(x.sort_order) from public.levels x)
  ) then
    raise exception 'not the last level' using errcode = 'GD001';
  end if;
  if not exists (
    select 1 from public.enrollments e
    where e.class_id = new.class_id and e.student_id = new.student_id and e.status = 'active'
  ) then
    raise exception 'not in this class' using errcode = 'SC002';
  end if;
  new.updated_by = public.current_app_user();
  new.updated_at = clock_timestamp();
  return new;
end;
$$;
create trigger graduates_check before insert on public.graduates
  for each row execute function public.graduates_check();

-- Only admins. A wrong record is deleted and made again, so there is no update.
alter table public.graduates enable row level security;
revoke all on public.graduates from public, app_api;
grant select, insert, delete on public.graduates to app_api;
create policy graduates_select on public.graduates for select to app_api using (public.is_admin());
create policy graduates_insert on public.graduates for insert to app_api with check (public.is_admin());
create policy graduates_delete on public.graduates for delete to app_api using (public.is_admin());
revoke all on function public.graduates_check() from public;
