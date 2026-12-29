// Teacher profiles. An admin sees and changes all of them, a teacher only their own.
// The database decides (20270108000000_teacher_profiles.sql).
import { isPhone } from '../src/student-fields.js';
import { many, one } from './db.js';
import { ApiError } from './errors.js';
import { date, optionalPicture, optionalText, sex } from './validate.js';

const FIELDS = `p.staff_code, p.start_date::text as start_date, p.name_latin, p.sex, p.birth_date::text as birth_date,
  p.phone, p.address, p.qualification, p.specialty`;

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
    birth_date: optionalDate,
    phone: (v) => {
      const clean = optionalText(v, 60);
      if (clean && !isPhone(clean)) throw new ApiError(400, 'bad_phone');
      return clean;
    },
    address: (v) => optionalText(v, 300),
    qualification: (v) => optionalText(v, 150),
    specialty: (v) => optionalText(v, 150),
    photo: (v) => optionalPicture(v, 'bad_picture'),
  };
  return names.map((name) => checks[name](body[name]));
}

const OWN = ['name_latin', 'sex', 'birth_date', 'phone', 'address', 'qualification', 'specialty', 'photo'];
const ALL = ['staff_code', 'start_date', ...OWN];

// Only the named columns are written, so a teacher keeps what the admin has set.
const store = (db, id, body, names) => one(db, `
  insert into public.teacher_profiles (teacher_id, ${names.join()}) values ($1, ${names.map((n, i) => `$${i + 2}`).join()})
  on conflict (teacher_id) do update set ${names.map((n) => `${n} = excluded.${n}`).join()} returning teacher_id as id`, [id, ...read(body, names)]);

export const TEACHER_ROUTES = [
  ['GET', '/teachers', list],
  ['GET', '/teachers/:id', async (db, { params }) => { await needRole(db, 'admin'); return profile(db, params.id); }],
  ['PUT', '/teachers/:id', async (db, { params, body }) => { await needRole(db, 'admin'); return store(db, params.id, body, ALL); }],
  ['GET', '/profile', async (db) => { await needRole(db, 'teacher'); return profile(db, await myId(db)); }],
  ['PUT', '/profile', async (db, { body }) => { await needRole(db, 'teacher'); return store(db, await myId(db), body, OWN); }],
];
