-- The 4 x 6 photo of a student.
-- Run after 20270115000000_graduates.sql, as the same owner role. Only adds a table.

-- A table of its own, so the lists of students stay light, and because subject teachers
-- may read public.students but not this.
create table public.student_photos (
  student_id  uuid primary key references public.students (id) on delete cascade,
  photo       text not null check (char_length(photo) <= 150000 and photo ~ '^data:image/(png|jpeg);base64,[A-Za-z0-9+/]+=*$'),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create trigger student_photos_set_updated_at
  before update on public.student_photos
  for each row execute function public.set_updated_at();

-- The admin, and the homeroom teacher while the student is in the class.
alter table public.student_photos enable row level security;
create policy student_photos_manage on public.student_photos
  for all to app_api
  using (public.can_manage_student(student_id))
  with check (public.can_manage_student(student_id));

revoke all on public.student_photos from public;
grant select, insert, update, delete on public.student_photos to app_api;
