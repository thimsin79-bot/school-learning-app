// Units and lessons for teachers and admins, and reading for students and
// parents. Row Level Security decides who sees and changes what.
import { many, one } from './db.js';
import { ApiError } from './errors.js';
import { lessonQuizzes } from './quizzes.js';
import { checkUploaded, deleteFiles, fileKind, signRead, signUpload } from './storage.js';
import { text, uuid } from './validate.js';

function whole(value, max) {
  if (!Number.isInteger(value) || value < 1 || value > max) throw new ApiError(400, 'bad_number');
  return value;
}

const longText = (value) => (value ? text(value, 20000) : '');

// Any usual YouTube link becomes one plain form. Nothing else is accepted.
export function youtube(value) {
  if (value == null || value === '') return null;
  let url;
  try {
    url = new URL(String(value).trim());
  } catch {
    throw new ApiError(400, 'bad_video');
  }
  const host = url.hostname.replace(/^(www|m)\./, '');
  let id = null;
  if (host === 'youtu.be') id = url.pathname.slice(1);
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    id = url.pathname === '/watch' ? url.searchParams.get('v') : url.pathname.match(/^\/(?:embed|shorts|live)\/([^/]+)$/)?.[1];
  }
  if (!/^https?:$/.test(url.protocol) || !/^[\w-]{11}$/.test(id ?? '')) throw new ApiError(400, 'bad_video');
  return `https://www.youtube.com/watch?v=${id}`;
}

// --- Writing ------------------------------------------------------------------

// Every level, track and subject this person may write lessons for.
const places = (db) => many(db, `
  with own as (
    select distinct ls.level_id, ls.track_id, ls.subject_id
    from public.level_subjects ls
    where ls.academic_year_id is null
       or ls.academic_year_id = (select id from public.academic_years where is_current)
  ), listed as (
    select * from own
    union
    -- Lower secondary splits Science and Social Studies into child subjects.
    select own.level_id, own.track_id, child.id
    from own
    join public.subjects child on child.parent_id = own.subject_id
    join public.levels l on l.id = own.level_id
    join public.stages st on st.id = l.stage_id and st.code = 'LOWER_SEC'
  )
  select p.level_id, p.track_id, p.subject_id, l.code as level_code, l.name_km as level_km, l.name_en as level_en,
         t.code as track_code, t.name_km as track_km, t.name_en as track_en,
         s.name_km as subject_km, s.name_en as subject_en
  from listed p
  join public.levels l on l.id = p.level_id
  join public.tracks t on t.id = p.track_id
  join public.subjects s on s.id = p.subject_id
  where public.can_edit_lessons(p.level_id, p.track_id, p.subject_id)
  order by l.sort_order, t.code, s.code`);

const units = (db, { params }) => many(db, `
  select u.id, u.number, u.title_km, u.title_en,
         coalesce((select json_agg(json_build_object('id', l.id, 'sort_order', l.sort_order, 'title_km', l.title_km,
                     'title_en', l.title_en, 'status', l.status, 'is_sample', l.is_sample,
                     'completed', (select count(*) from public.lesson_progress p
                                   where p.lesson_id = l.id and p.status = 'completed'))
                     order by l.sort_order, l.created_at)
                   from public.lessons l where l.unit_id = u.id), '[]') as lessons
  from public.units u
  where u.level_id = $1 and u.track_id = $2 and u.subject_id = $3
  order by u.number`, [params.level, params.track, params.subject]);

const createUnit = (db, { body }) => one(db,
  `insert into public.units (level_id, track_id, subject_id, number, title_km, title_en)
   values ($1, $2, $3, $4, $5, $6) returning id`,
  [uuid(body.level_id), uuid(body.track_id), uuid(body.subject_id), whole(body.number, 99),
    text(body.title_km), text(body.title_en)]);

const updateUnit = (db, { params, body }) => one(db,
  'update public.units set number = $2, title_km = $3, title_en = $4 where id = $1 returning id',
  [params.id, whole(body.number, 99), text(body.title_km), text(body.title_en)]);

const deleteUnit = (db, { params }) => one(db,
  'delete from public.units where id = $1 returning id', [params.id]);

function readLesson(body) {
  const status = body.status ?? 'draft';
  if (status !== 'draft' && status !== 'published') throw new ApiError(400, 'invalid');
  return [uuid(body.unit_id), whole(body.sort_order, 999), text(body.title_km), text(body.title_en),
    longText(body.body_km), longText(body.body_en), youtube(body.video_url), status];
}

const createLesson = (db, { body }) => one(db,
  `insert into public.lessons (unit_id, sort_order, title_km, title_en, body_km, body_en, video_url, status)
   values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`, readLesson(body));

const updateLesson = (db, { params, body }) => one(db,
  `update public.lessons set unit_id = $2, sort_order = $3, title_km = $4, title_en = $5, body_km = $6,
          body_en = $7, video_url = $8, status = $9 where id = $1 returning id`, [params.id, ...readLesson(body)]);

async function withLinks({ image_path, audio_path, ...lesson }) {
  return { ...lesson, image_url: await signRead(image_path), audio_url: await signRead(audio_path) };
}

async function needEditor(db, lessonId) {
  const { ok } = await one(db,
    'select public.can_edit_unit(unit_id) as ok from public.lessons where id = $1', [lessonId]);
  if (!ok) throw new ApiError(403, 'forbidden');
}

async function lessonForEditing(db, { params }) {
  await needEditor(db, params.id);
  return withLinks(await one(db,
    `select id, unit_id, sort_order, title_km, title_en, body_km, body_en, video_url, status, is_sample,
            image_path, audio_path from public.lessons where id = $1`, [params.id]));
}

async function deleteLesson(db, { params }) {
  const row = await one(db,
    'delete from public.lessons where id = $1 returning id, image_path, audio_path', [params.id]);
  await deleteFiles([row.image_path, row.audio_path]);
  return { id: row.id };
}

async function startUpload(db, { params, body }) {
  await needEditor(db, params.id);
  return signUpload(params.id, body.kind, body.content_type);
}

// key null removes the file from the lesson.
async function setFile(db, { params, body }) {
  await needEditor(db, params.id);
  const column = `${fileKind(body.kind)}_path`; // "image_path" or "audio_path"
  const key = body.key ?? null;
  if (key) await checkUploaded(params.id, body.kind, key);
  const { old } = await one(db, `select ${column} as old from public.lessons where id = $1 for update`, [params.id]);
  await one(db, `update public.lessons set ${column} = $2 where id = $1 returning id`, [params.id, key]);
  if (old !== key) await deleteFiles([old]);
  return { id: params.id };
}

// --- Reading --------------------------------------------------------------------

// The student, or the children of the parent, with this year's class.
const learners = (db) => many(db, `
  select s.id, s.full_name_km, s.full_name_en, c.name as class_name, l.code as level_code,
         l.name_km as level_km, l.name_en as level_en
  from public.students s
  left join (public.enrollments e
    join public.academic_years y on y.id = e.academic_year_id and y.is_current
    join public.classes c on c.id = e.class_id
    join public.levels l on l.id = c.level_id) on e.student_id = s.id and e.status = 'active'
  where public.is_student_self(s.id) or public.is_guardian_of(s.id)
  order by s.student_code`);

// Published lessons of this student's level, even for a parent who has
// children at several levels.
const OPEN = `
  from public.lessons l
  join public.units u on u.id = l.unit_id
  join public.subjects s on s.id = u.subject_id
  left join public.lesson_progress p on p.lesson_id = l.id and p.student_id = $1
  where l.status = 'published'
    and (public.is_student_self($1) or public.is_guardian_of($1))
    and public.student_has_level($1, u.level_id, u.track_id)`;

async function learnerLessons(db, { params }) {
  const rows = await many(db, `
    select l.id, l.title_km, l.title_en, l.image_path, p.status as progress,
           u.id as unit_id, u.number as unit_number, u.title_km as unit_km, u.title_en as unit_en,
           s.id as subject_id, s.name_km as subject_km, s.name_en as subject_en
    ${OPEN} order by s.code, u.number, l.sort_order, l.created_at`, [params.student]);
  return Promise.all(rows.map(withLinks));
}

async function learnerLesson(db, { params }) {
  const lesson = await withLinks(await one(db, `
    select l.id, l.title_km, l.title_en, l.body_km, l.body_en, l.image_path, l.audio_path, l.video_url,
           l.is_sample, p.status as progress, u.subject_id
    ${OPEN} and l.id = $2`, [params.student, params.id]));
  return { ...lesson, quizzes: await lessonQuizzes(db, params.student, params.id) };
}

// Opening a finished lesson again does not undo it.
async function setProgress(db, { params, body }) {
  if (body.status !== 'started' && body.status !== 'completed') throw new ApiError(400, 'invalid');
  await db.query(
    `insert into public.lesson_progress as p (student_id, lesson_id, status, completed_at)
     values ($1, $2, $3, case when $3 = 'completed' then now() end)
     on conflict (student_id, lesson_id) do update
       set status = excluded.status, completed_at = excluded.completed_at
       where p.status = 'started' and excluded.status = 'completed'`,
    [params.student, params.id, body.status]);
  return { status: body.status };
}

export const LESSON_ROUTES = [
  ['GET', '/places', places],
  ['GET', '/places/:level/:track/:subject/units', units],
  ['POST', '/units', createUnit],
  ['PUT', '/units/:id', updateUnit],
  ['DELETE', '/units/:id', deleteUnit],
  ['POST', '/lessons', createLesson],
  ['GET', '/lessons/:id', lessonForEditing],
  ['PUT', '/lessons/:id', updateLesson],
  ['DELETE', '/lessons/:id', deleteLesson],
  ['POST', '/lessons/:id/files', startUpload],
  ['PUT', '/lessons/:id/files', setFile],
  ['GET', '/learners', learners],
  ['GET', '/learners/:student/lessons', learnerLessons],
  ['GET', '/learners/:student/lessons/:id', learnerLesson],
  ['PUT', '/learners/:student/lessons/:id', setProgress],
];
