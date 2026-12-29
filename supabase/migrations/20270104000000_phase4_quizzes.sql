-- Phase 4, first part: question bank, quizzes and attempts.
-- Run after 20270103000000_phase2_student_details.sql, as the same owner role.
-- No existing row is changed or removed.
--
-- Students and parents never read questions, answers or quiz contents from the
-- tables. start_quiz() gives the questions without the answers, and submit_quiz()
-- marks the work in the database and only then shows the right answers.
-- Quiz results are practice: they are never added to the monthly scores.

create table public.questions (
  id          uuid primary key default gen_random_uuid(),
  level_id    uuid not null references public.levels (id) on delete restrict,
  track_id    uuid not null references public.tracks (id) on delete restrict,
  subject_id  uuid not null references public.subjects (id) on delete restrict,
  type        text not null check (type in ('choice', 'blank', 'match')),
  prompt      text not null check (btrim(prompt) <> ''),
  -- choice: ["a", "b"]; match: {"left": [...], "right": [...]}; blank: null
  choices     jsonb,
  difficulty  int not null default 1 check (difficulty between 1 and 3),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check ((type = 'blank') = (choices is null))
);
create index questions_place_idx on public.questions (level_id, track_id, subject_id);
create index questions_track_idx on public.questions (track_id);
create index questions_subject_idx on public.questions (subject_id);

-- Kept apart from the question, so a question can never carry its answer by mistake.
create table public.question_answers (
  question_id  uuid primary key references public.questions (id) on delete cascade,
  -- choice: [right choice]; blank: every accepted text; match: the right side in the order of the left
  answer       jsonb not null check (jsonb_typeof(answer) = 'array' and jsonb_array_length(answer) > 0),
  explanation  text not null default '',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table public.quizzes (
  id          uuid primary key default gen_random_uuid(),
  lesson_id   uuid not null references public.lessons (id) on delete restrict,
  title       text not null check (btrim(title) <> ''),
  time_limit  int check (time_limit between 1 and 300), -- minutes; null: no limit
  status      text not null default 'draft' check (status in ('draft', 'published')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index quizzes_lesson_idx on public.quizzes (lesson_id);

create table public.quiz_questions (
  quiz_id      uuid not null references public.quizzes (id) on delete cascade,
  question_id  uuid not null references public.questions (id) on delete restrict,
  points       int not null default 1 check (points between 1 and 100),
  sort_order   int not null,
  primary key (quiz_id, question_id)
);
create index quiz_questions_question_idx on public.quiz_questions (question_id);

create table public.quiz_attempts (
  id            uuid primary key default gen_random_uuid(),
  quiz_id       uuid not null references public.quizzes (id) on delete restrict,
  student_id    uuid not null references public.students (id) on delete cascade,
  answers       jsonb not null default '{}',
  score         int,
  max_score     int,
  is_late       boolean not null default false, -- sent after the time limit
  started_at    timestamptz not null default now(),
  submitted_at  timestamptz,
  check ((submitted_at is null) = (score is null) and (score is null) = (max_score is null))
);
create index quiz_attempts_quiz_idx on public.quiz_attempts (quiz_id, student_id);
create index quiz_attempts_student_idx on public.quiz_attempts (student_id);
-- Opening a quiz again continues the same attempt, so the clock cannot be reset.
create unique index quiz_attempts_one_open on public.quiz_attempts (quiz_id, student_id) where submitted_at is null;

do $$
declare
  t text;
begin
  foreach t in array array['questions', 'question_answers', 'quizzes', 'quiz_questions', 'quiz_attempts']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, app_api', t);
  end loop;
  foreach t in array array['questions', 'question_answers', 'quizzes']
  loop
    execute format(
      'create trigger %I before update on public.%I for each row execute function public.set_updated_at()',
      t || '_set_updated_at', t
    );
  end loop;
end;
$$;
grant select, insert, update, delete on public.questions, public.question_answers, public.quizzes, public.quiz_questions to app_api;
grant select on public.quiz_attempts to app_api; -- written only by the functions below

-- ---------------------------------------------------------------------------
-- Who may do what
-- ---------------------------------------------------------------------------

create or replace function public.can_edit_quiz(p_quiz_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select public.can_edit_unit(l.unit_id)
    from public.quizzes q join public.lessons l on l.id = q.lesson_id where q.id = p_quiz_id
  ), false);
$$;

create or replace function public.can_edit_quiz_lesson(p_lesson_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select public.can_edit_unit(l.unit_id) from public.lessons l where l.id = p_lesson_id), false);
$$;

create or replace function public.can_edit_question(p_question_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select public.can_edit_lessons(q.level_id, q.track_id, q.subject_id) from public.questions q where q.id = p_question_id
  ), false);
$$;

-- A quiz takes only questions of the level and subject of its lesson.
create or replace function public.question_fits_quiz(p_quiz_id uuid, p_question_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.quizzes z
    join public.lessons l on l.id = z.lesson_id
    join public.units u on u.id = l.unit_id
    join public.questions q on q.level_id = u.level_id and q.track_id = u.track_id and q.subject_id = u.subject_id
    where z.id = p_quiz_id and q.id = p_question_id
  );
$$;

create or replace function public.can_read_quiz_lesson(p_lesson_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.lessons l
    where l.id = p_lesson_id and l.status = 'published' and public.can_read_unit(l.unit_id)
  );
$$;

create policy questions_all on public.questions
  for all to app_api
  using (public.can_edit_lessons(level_id, track_id, subject_id))
  with check (public.can_edit_lessons(level_id, track_id, subject_id));
create policy question_answers_all on public.question_answers
  for all to app_api
  using (public.can_edit_question(question_id))
  with check (public.can_edit_question(question_id));
create policy quizzes_select on public.quizzes
  for select to app_api
  using (public.can_edit_quiz_lesson(lesson_id) or (status = 'published' and public.can_read_quiz_lesson(lesson_id)));
create policy quizzes_write on public.quizzes
  for all to app_api
  using (public.can_edit_quiz_lesson(lesson_id))
  with check (public.can_edit_quiz_lesson(lesson_id));
create policy quiz_questions_all on public.quiz_questions
  for all to app_api
  using (public.can_edit_quiz(quiz_id))
  with check (public.can_edit_quiz(quiz_id) and public.question_fits_quiz(quiz_id, question_id));
create policy quiz_attempts_select on public.quiz_attempts
  for select to app_api
  using (
    public.is_admin()
    or public.is_student_self(student_id)
    or public.is_guardian_of(student_id)
    or public.is_teacher_of_student(student_id)
  );

-- ---------------------------------------------------------------------------
-- Doing a quiz
-- ---------------------------------------------------------------------------

-- Typed answers are equal when only spaces, capital letters, invisible
-- characters, or Khmer and Latin digits differ.
create or replace function public.plain_answer(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select lower(btrim(regexp_replace(
    translate(normalize(coalesce(p_text, ''), NFC), '០១២៣៤៥៦៧៨៩' || chr(8203) || chr(8204) || chr(65279), '0123456789'),
    '\s+', ' ', 'g')));
$$;

-- Starts the quiz, or continues the attempt that is still open.
create or replace function public.start_quiz(p_student_id uuid, p_quiz_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  quiz public.quizzes;
  attempt public.quiz_attempts;
  list jsonb;
begin
  select * into quiz from public.quizzes where id = p_quiz_id and status = 'published';
  if quiz.id is null or not public.can_record_progress(p_student_id, quiz.lesson_id) then
    raise exception 'quiz is not open to this student' using errcode = '42501';
  end if;
  select jsonb_agg(jsonb_build_object('id', q.id, 'type', q.type, 'prompt', q.prompt, 'choices', q.choices, 'points', qq.points)
                   order by qq.sort_order)
    into list
    from public.quiz_questions qq join public.questions q on q.id = qq.question_id where qq.quiz_id = p_quiz_id;
  if list is null then
    raise exception 'the quiz has no questions' using errcode = 'QZ001';
  end if;
  insert into public.quiz_attempts (quiz_id, student_id) values (p_quiz_id, p_student_id)
    on conflict (quiz_id, student_id) where submitted_at is null do nothing;
  select * into attempt from public.quiz_attempts
    where quiz_id = p_quiz_id and student_id = p_student_id and submitted_at is null;
  return jsonb_build_object(
    'id', attempt.id,
    'seconds_left', case when quiz.time_limit is not null then
      greatest(0, quiz.time_limit * 60 - floor(extract(epoch from now() - attempt.started_at)))::int end,
    'questions', list);
end;
$$;

-- p_answers: {question id: text} or, for match, {question id: [texts in the order of the left side]}
create or replace function public.submit_quiz(p_student_id uuid, p_attempt_id uuid, p_answers jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  attempt public.quiz_attempts;
  minutes int;
  late boolean;
  total int;
  best int;
  list jsonb;
begin
  if not (public.is_student_self(p_student_id) or public.is_guardian_of(p_student_id)) then
    raise exception 'not your attempt' using errcode = '42501';
  end if;
  select * into attempt from public.quiz_attempts where id = p_attempt_id and student_id = p_student_id for update;
  if attempt.id is null then
    raise exception 'not your attempt' using errcode = '42501';
  end if;
  if attempt.submitted_at is not null then
    raise exception 'already sent' using errcode = 'QZ002';
  end if;
  select time_limit into minutes from public.quizzes where id = attempt.quiz_id;
  -- Half a minute is allowed for a slow connection.
  late := coalesce(clock_timestamp() > attempt.started_at + make_interval(mins => minutes, secs => 30), false);

  with marked as (
    select q.id, qq.sort_order, qq.points, a.answer, a.explanation, p_answers -> q.id::text as given,
      case q.type
        when 'choice' then coalesce(p_answers ->> q.id::text = a.answer ->> 0, false)
        when 'match' then coalesce(p_answers -> q.id::text = a.answer, false)
        else public.plain_answer(p_answers ->> q.id::text) <> '' and exists (
          select 1 from jsonb_array_elements_text(a.answer) ok
          where public.plain_answer(ok) = public.plain_answer(p_answers ->> q.id::text))
      end as correct
    from public.quiz_questions qq
    join public.questions q on q.id = qq.question_id
    join public.question_answers a on a.question_id = q.id
    where qq.quiz_id = attempt.quiz_id
  )
  select coalesce(sum(points) filter (where correct), 0), coalesce(sum(points), 0),
         coalesce(jsonb_agg(jsonb_build_object('id', id, 'correct', correct, 'given', given, 'answer', answer,
                                              'explanation', explanation) order by sort_order), '[]')
    into total, best, list from marked;

  update public.quiz_attempts
    set answers = p_answers, score = total, max_score = best, is_late = late, submitted_at = clock_timestamp()
    where id = p_attempt_id;
  return jsonb_build_object('score', total, 'max_score', best, 'is_late', late, 'review', list);
end;
$$;

revoke all on function public.can_edit_quiz(uuid), public.can_edit_quiz_lesson(uuid), public.can_edit_question(uuid),
  public.question_fits_quiz(uuid, uuid), public.can_read_quiz_lesson(uuid), public.plain_answer(text),
  public.start_quiz(uuid, uuid), public.submit_quiz(uuid, uuid, jsonb) from public;
grant execute on function public.can_edit_quiz(uuid), public.can_edit_quiz_lesson(uuid), public.can_edit_question(uuid),
  public.question_fits_quiz(uuid, uuid), public.can_read_quiz_lesson(uuid),
  public.start_quiz(uuid, uuid), public.submit_quiz(uuid, uuid, jsonb) to app_api;
