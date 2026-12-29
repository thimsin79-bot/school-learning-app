// Question bank and quizzes. Teachers and admins write them; students and
// parents get questions without answers, and the database marks the work.
import { many, one } from './db.js';
import { ApiError } from './errors.js';
import { isUuid, optionalText, text, uuid } from './validate.js';

const MAX_CHOICES = 6;
const place = (params) => [params.level, params.track, params.subject];

function whole(value, max) {
  if (!Number.isInteger(value) || value < 1 || value > max) throw new ApiError(400, 'bad_number');
  return value;
}

function shuffle(list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// Texts of a list, each different, between min and max of them.
function texts(value, min, max) {
  if (!Array.isArray(value)) throw new ApiError(400, 'invalid');
  if (value.length < min) throw new ApiError(400, 'missing');
  if (value.length > max) throw new ApiError(400, 'invalid');
  const clean = value.map((v) => text(v, 200));
  if (new Set(clean).size !== clean.length) throw new ApiError(400, 'same_choice');
  return clean;
}

// What the student sees (choices) and what is right (answer).
export function readQuestion(body) {
  if (body.type === 'choice') {
    const all = texts([body.right, ...(Array.isArray(body.wrong) ? body.wrong : [])], 2, MAX_CHOICES);
    return { choices: shuffle(all), answer: [all[0]] };
  }
  if (body.type === 'blank') return { choices: null, answer: texts(body.answers, 1, 20) };
  if (body.type === 'match') {
    const pairs = Array.isArray(body.pairs) && body.pairs.every(Array.isArray) ? body.pairs : [];
    const left = texts(pairs.map((p) => p[0]), 2, MAX_CHOICES);
    const right = texts(pairs.map((p) => p[1]), 2, MAX_CHOICES);
    return { choices: { left, right: shuffle(right) }, answer: right };
  }
  throw new ApiError(400, 'invalid');
}
const json = (value) => (value === null ? null : JSON.stringify(value));

// --- Writing ------------------------------------------------------------------

async function needPlace(db, params) {
  const { ok } = await one(db, 'select public.can_edit_lessons($1, $2, $3) as ok', place(params));
  if (!ok) throw new ApiError(403, 'forbidden');
}

// Everything the editor needs for one level and subject.
async function editor(db, { params }) {
  await needPlace(db, params);
  const here = 'level_id = $1 and track_id = $2 and subject_id = $3';
  return {
    lessons: await many(db, `
      select l.id, l.title_km, l.title_en, l.status, u.number as unit_number
      from public.lessons l join public.units u on u.id = l.unit_id
      where u.${here.replaceAll(' and ', ' and u.')} order by u.number, l.sort_order, l.created_at`, place(params)),
    questions: await many(db, `
      select q.id, q.type, q.prompt, q.choices, q.difficulty, a.answer, a.explanation
      from public.questions q join public.question_answers a on a.question_id = q.id
      where q.${here.replaceAll(' and ', ' and q.')} order by q.created_at, q.id`, place(params)),
    quizzes: await many(db, `
      select z.id, z.lesson_id, z.title, z.time_limit, z.status,
             coalesce((select json_agg(json_build_object('id', qq.question_id, 'points', qq.points) order by qq.sort_order)
                       from public.quiz_questions qq where qq.quiz_id = z.id), '[]') as questions
      from public.quizzes z
      join public.lessons l on l.id = z.lesson_id
      join public.units u on u.id = l.unit_id
      where u.${here.replaceAll(' and ', ' and u.')} order by u.number, l.sort_order, z.created_at`, place(params)),
  };
}

const about = (body) => [text(body.prompt, 2000), whole(body.difficulty ?? 1, 3)];
const explain = (body) => optionalText(body.explanation, 2000) ?? '';

async function createQuestion(db, { body }) {
  const { choices, answer } = readQuestion(body);
  const row = await one(db,
    `insert into public.questions (level_id, track_id, subject_id, type, prompt, difficulty, choices)
     values ($1, $2, $3, $4, $5, $6, $7::jsonb) returning id`,
    [uuid(body.level_id), uuid(body.track_id), uuid(body.subject_id), body.type, ...about(body), json(choices)]);
  await db.query('insert into public.question_answers (question_id, answer, explanation) values ($1, $2::jsonb, $3)',
    [row.id, json(answer), explain(body)]);
  return row;
}

async function updateQuestion(db, { params, body }) {
  const { choices, answer } = readQuestion(body);
  const row = await one(db,
    'update public.questions set type = $2, prompt = $3, difficulty = $4, choices = $5::jsonb where id = $1 returning id',
    [params.id, body.type, ...about(body), json(choices)]);
  await one(db, 'update public.question_answers set answer = $2::jsonb, explanation = $3 where question_id = $1 returning question_id',
    [params.id, json(answer), explain(body)]);
  return row;
}

const deleteQuestion = (db, { params }) => one(db, 'delete from public.questions where id = $1 returning id', [params.id]);

function readQuiz(body) {
  const status = body.status ?? 'draft';
  if (status !== 'draft' && status !== 'published') throw new ApiError(400, 'invalid');
  return [uuid(body.lesson_id), text(body.title), body.time_limit == null ? null : whole(body.time_limit, 300), status];
}

async function saveQuestions(db, id, body) {
  const list = body.questions;
  if (!Array.isArray(list) || list.length > 100) throw new ApiError(400, 'invalid');
  if (!list.length && body.status === 'published') throw new ApiError(400, 'no_questions');
  await db.query('delete from public.quiz_questions where quiz_id = $1', [id]);
  if (!list.length) return;
  await db.query(
    `insert into public.quiz_questions (quiz_id, question_id, points, sort_order)
     select $1, q.id, q.points, q.n from unnest($2::uuid[], $3::int[]) with ordinality as q (id, points, n)`,
    [id, list.map((q) => uuid(q?.id)), list.map((q) => whole(q.points, 100))]);
}

async function createQuiz(db, { body }) {
  const row = await one(db,
    'insert into public.quizzes (lesson_id, title, time_limit, status) values ($1, $2, $3, $4) returning id', readQuiz(body));
  await saveQuestions(db, row.id, body);
  return row;
}

async function updateQuiz(db, { params, body }) {
  const row = await one(db,
    'update public.quizzes set lesson_id = $2, title = $3, time_limit = $4, status = $5 where id = $1 returning id',
    [params.id, ...readQuiz(body)]);
  await saveQuestions(db, row.id, body);
  return row;
}

const deleteQuiz = (db, { params }) => one(db, 'delete from public.quizzes where id = $1 returning id', [params.id]);

// One row for each student who has sent the quiz: the first and the best try.
async function quizResults(db, { params }) {
  const { ok } = await one(db, 'select public.can_edit_quiz($1) as ok', [params.id]);
  if (!ok) throw new ApiError(403, 'forbidden');
  return many(db, `
    select s.id, s.full_name_km, s.full_name_en, c.name as class_name, count(*)::int as tries,
           (array_agg(json_build_object('score', a.score, 'max_score', a.max_score, 'is_late', a.is_late)
             order by a.submitted_at))[1] as first,
           (array_agg(json_build_object('score', a.score, 'max_score', a.max_score, 'is_late', a.is_late)
             order by a.score::numeric / greatest(a.max_score, 1) desc, a.is_late, a.submitted_at))[1] as best
    from public.quiz_attempts a
    join public.students s on s.id = a.student_id
    left join (public.enrollments e
      join public.academic_years y on y.id = e.academic_year_id and y.is_current
      join public.classes c on c.id = e.class_id) on e.student_id = s.id and e.status = 'active'
    where a.quiz_id = $1 and a.submitted_at is not null
    group by s.id, c.name order by c.name nulls last, s.student_code`, [params.id]);
}

// --- Doing ----------------------------------------------------------------------

// Published quizzes of a lesson, with the best try of this student. No questions yet.
export const lessonQuizzes = (db, studentId, lessonId) => many(db, `
  select z.id, z.title, z.time_limit,
         exists (select 1 from public.quiz_attempts a
                 where a.quiz_id = z.id and a.student_id = $1 and a.submitted_at is null) as is_open,
         (select json_build_object('score', a.score, 'max_score', a.max_score) from public.quiz_attempts a
          where a.quiz_id = z.id and a.student_id = $1 and a.submitted_at is not null
          order by a.score::numeric / greatest(a.max_score, 1) desc, a.submitted_at limit 1) as best
  from public.quizzes z
  where z.lesson_id = $2 and z.status = 'published'
  order by z.created_at, z.id`, [studentId, lessonId]);

const startQuiz = async (db, { params }) => (await one(db,
  'select public.start_quiz($1, $2) as quiz', [params.student, params.id])).quiz;

function readAnswers(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ApiError(400, 'invalid');
  const entries = Object.entries(value);
  const word = (v) => typeof v === 'string' && v.length <= 500;
  const fine = ([id, v]) => isUuid(id) && (word(v) || (Array.isArray(v) && v.length <= MAX_CHOICES && v.every(word)));
  if (entries.length > 100 || !entries.every(fine)) throw new ApiError(400, 'invalid');
  return value;
}

const submitQuiz = async (db, { params, body }) => (await one(db,
  'select public.submit_quiz($1, $2, $3::jsonb) as result',
  [params.student, params.id, JSON.stringify(readAnswers(body.answers))])).result;

export const QUIZ_ROUTES = [
  ['GET', '/places/:level/:track/:subject/quizzes', editor],
  ['POST', '/questions', createQuestion],
  ['PUT', '/questions/:id', updateQuestion],
  ['DELETE', '/questions/:id', deleteQuestion],
  ['POST', '/quizzes', createQuiz],
  ['PUT', '/quizzes/:id', updateQuiz],
  ['DELETE', '/quizzes/:id', deleteQuiz],
  ['GET', '/quizzes/:id/results', quizResults],
  ['POST', '/learners/:student/quizzes/:id/attempts', startQuiz],
  ['PUT', '/learners/:student/attempts/:id', submitQuiz],
];
