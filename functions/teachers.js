// Teacher profiles. An admin sees and changes all of them, a teacher only their own.
// The database decides (20270108000000_teacher_profiles.sql).
import { isPhone } from '../src/student-fields.js';
import { classSubjects } from './class-subjects.js';
import { many, one } from './db.js';
import { ApiError } from './errors.js';
import { birthDate, date, optionalPicture, optionalText, sex, uuid } from './validate.js';

const FIELDS = `p.staff_code, p.start_date::text as start_date, p.name_latin, p.sex, p.birth_date::text as birth_date,
  p.phone, p.address, p.qualification, p.specialty, p.bio`;

async function needRole(db, role) {
  const { ok } = await one(db, 'select public.current_app_role() = $1 as ok', [role]);
  if (!ok) throw new ApiError(403, 'forbidden');
}
const myId = async (db) => (await one(db, 'select public.current_app_user() as id')).id;

// Without the photos, which would make the list heavy.
async function list(db) {
  await needRole(db, 'admin');
  return many(db, `
    select a.id, a.name, a.stages, p.id is not null as filled, ${FIELDS}
    from public.teacher_accounts() a left join public.teacher_profiles p on p.teacher_id = a.id
    order by p.staff_code nulls last, a.name`);
}

const profile = async (db, id) => ({
  ...await one(db, `
    select a.id, a.name, a.stages, ${FIELDS}, p.photo
    from public.teacher_accounts() a left join public.teacher_profiles p on p.teacher_id = a.id where a.id = $1`, [id]),
  work: await many(db, 'select * from public.teacher_work($1)', [id]),
});

function read(body, names) {
  const optionalDate = (v) => (v == null || v === '' ? null : date(v));
  const checks = {
    staff_code: (v) => optionalText(v, 30),
    start_date: optionalDate,
    name_latin: (v) => optionalText(v, 100),
    sex,
    birth_date: birthDate,
    phone: (v) => {
      const clean = optionalText(v, 60);
      if (clean && !isPhone(clean)) throw new ApiError(400, 'bad_phone');
      return clean;
    },
    address: (v) => optionalText(v, 300),
    qualification: (v) => optionalText(v, 150),
    specialty: (v) => optionalText(v, 150),
    bio: (v) => optionalText(v, 1000),
    photo: (v) => optionalPicture(v, 'bad_picture'),
  };
  return names.map((name) => checks[name](body[name]));
}

const OWN = ['name_latin', 'sex', 'birth_date', 'phone', 'address', 'qualification', 'specialty', 'bio', 'photo'];
const ALL = ['staff_code', 'start_date', ...OWN];

// Only the named columns are written, so a teacher keeps what the admin has set.
const store = (db, id, body, names) => one(db, `
  insert into public.teacher_profiles (teacher_id, ${names.join()}) values ($1, ${names.map((n, i) => `$${i + 2}`).join()})
  on conflict (teacher_id) do update set ${names.map((n) => `${n} = excluded.${n}`).join()} returning teacher_id as id`, [id, ...read(body, names)]);

// --- Classes of a teacher ------------------------------------------------------------

// The classes of this year in the teacher's stages, each with its subjects and who has them.
async function classesFor(db, { params }) {
  await needRole(db, 'admin');
  const classes = await many(db, `
    select c.id, c.name, l.name_km as level_km, l.name_en as level_en, c.homeroom_teacher_id
    from public.classes c
    join public.academic_years y on y.id = c.academic_year_id and y.is_current
    join public.levels l on l.id = c.level_id
    join public.teacher_stages ts on ts.stage_id = l.stage_id and ts.teacher_id = $1
    order by l.sort_order, c.name`, [params.id]);
  for (const c of classes) c.subjects = await classSubjects(db, { params: { id: c.id } });
  return classes;
}

// Sets what this teacher has in one class: homeroom and subjects. What another teacher
// has is taken over only with replace: true, after the admin has agreed.
async function setClassWork(db, { params, body }) {
  await needRole(db, 'admin');
  if (typeof body.homeroom !== 'boolean' || !Array.isArray(body.subject_ids)) throw new ApiError(400, 'invalid');
  const wanted = [...new Set(body.subject_ids.map(uuid))];
  const teacher = params.id;
  await one(db, 'select id from public.teacher_accounts() where id = $1', [teacher]);
  const klass = await one(db, `
    select c.id, c.homeroom_teacher_id from public.classes c
    join public.academic_years y on y.id = c.academic_year_id and y.is_current
    where c.id = $1 for update of c`, [params.class]);
  const subjects = await classSubjects(db, { params: { id: klass.id } });
  if (!wanted.every((id) => subjects.some((s) => s.subject_id === id))) throw new ApiError(400, 'invalid');
  const isOther = (id) => id && id !== teacher;
  if (body.replace !== true && ((body.homeroom && isOther(klass.homeroom_teacher_id))
    || subjects.some((s) => wanted.includes(s.subject_id) && isOther(s.teacher_id)))) throw new ApiError(409, 'has_teacher');
  if (body.homeroom !== (klass.homeroom_teacher_id === teacher)) {
    await db.query('update public.classes set homeroom_teacher_id = $2 where id = $1', [klass.id, body.homeroom ? teacher : null]);
  }
  await db.query('delete from public.class_teachers where class_id = $1 and teacher_id = $2 and subject_id <> all ($3::uuid[])', [klass.id, teacher, wanted]);
  await db.query(`
    insert into public.class_teachers (class_id, subject_id, teacher_id) select $1, s, $2 from unnest($3::uuid[]) s
    on conflict (class_id, subject_id) do update set teacher_id = excluded.teacher_id, updated_at = now()
      where class_teachers.teacher_id <> excluded.teacher_id`, [klass.id, teacher, wanted]);
  return { id: klass.id };
}

export const TEACHER_ROUTES = [
  ['GET', '/teachers/:id/classes', classesFor],
  ['PUT', '/teachers/:id/classes/:class', setClassWork],
  ['GET', '/teachers', list],
  ['GET', '/teachers/:id', async (db, { params }) => { await needRole(db, 'admin'); return profile(db, params.id); }],
  ['PUT', '/teachers/:id', async (db, { params, body }) => { await needRole(db, 'admin'); return store(db, params.id, body, ALL); }],
  ['GET', '/profile', async (db) => { await needRole(db, 'teacher'); return profile(db, await myId(db)); }],
  ['PUT', '/profile', async (db, { body }) => { await needRole(db, 'teacher'); return store(db, await myId(db), body, OWN); }],
];
