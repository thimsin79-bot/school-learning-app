// Students, their class and their parents. The admin manages all of them,
// the homeroom teacher those of the own class.
import { admin, needAccountRole } from '../core/access.js';
import { many, one } from '../core/db.js';
import { ApiError } from '../core/errors.js';
import { DETAILS_JSON, saveDetails } from './student-details.js';
import { savePhoto, studentPhoto } from './student-photos.js';
import { importStudents } from './student-import.js';
import { birthDate, optionalText, optionalUuid, sex, studentCode, text, uuid } from '../core/validate.js';

// With this year's class. RLS picks the students.
const students = (db) => many(db,
  `select s.id, s.student_code, s.full_name_km, s.full_name_en, s.sex, s.birth_date::text as birth_date,
          c.id as class_id, c.name as class_name, coalesce(public.is_homeroom_of(c.id), false) as can_manage,
          y.name as year_name, ${DETAILS_JSON}
   from public.students s
   left join (public.enrollments e
     join public.academic_years y on y.id = e.academic_year_id and y.is_current
     join public.classes c on c.id = e.class_id) on e.student_id = s.id and e.status = 'active'
   order by s.student_code`);

// --- Homeroom teacher: the students of the class ---

const homeroomClasses = (db) => many(db,
  'select c.id, c.name from public.classes c where public.is_homeroom_of(c.id) order by c.name');

// The database checks who may do this, and leaves the code and the account alone.
async function saveClassStudent(db, { params, body }) {
  const birth = birthDate(body.birth_date);
  const saved = await one(db, 'select public.save_class_student($1, $2, $3, $4, $5, $6, $7) as id', [params.id, params.student ?? null,
    params.student ? null : studentCode(body.student_code), text(body.full_name_km), optionalText(body.full_name_en), sex(body.sex), birth]);
  await saveDetails(db, saved.id, body.details);
  await savePhoto(db, saved.id, body.photo);
  return saved;
}

async function removeClassStudent(db, { params }) {
  await db.query('select public.remove_class_student($1, $2)', [params.id, params.student]);
  return { id: params.student };
}

// --- Admin: students and parents ---

const yearStudents = (db, { params }) => many(db,
  `select s.id, s.student_code, s.full_name_km, s.full_name_en, s.sex, s.birth_date::text as birth_date,
          s.auth_user_id, e.class_id, ${DETAILS_JSON},
          coalesce((select json_agg(json_build_object('id', g.id, 'parent_user_id', g.parent_user_id,
                      'relationship', g.relationship) order by g.created_at)
                    from public.student_guardians g where g.student_id = s.id), '[]') as guardians
   from public.students s
   left join public.enrollments e
     on e.student_id = s.id and e.academic_year_id = $1 and e.status = 'active'
   order by s.student_code`, [params.id]);

async function readStudent(db, body) {
  const birth = birthDate(body.birth_date);
  const account = optionalUuid(body.auth_user_id);
  await needAccountRole(db, account, 'student');
  return [studentCode(body.student_code), text(body.full_name_km), optionalText(body.full_name_en),
    sex(body.sex), birth, account];
}

// Puts the student in one class for that year, or in none.
async function setStudentClass(db, studentId, yearId, classId) {
  if (!yearId) {
    if (classId) throw new ApiError(400, 'missing'); // a class needs its year
    return;
  }
  await db.query(
    `update public.enrollments set status = 'left', end_date = greatest(current_date, start_date)
     where student_id = $1 and academic_year_id = $2 and status = 'active' and class_id is distinct from $3::uuid`,
    [studentId, yearId, classId]);
  if (!classId) return;
  await one(db,
    `insert into public.enrollments (student_id, class_id, academic_year_id)
     select $1, c.id, c.academic_year_id from public.classes c where c.id = $2 and c.academic_year_id = $3
     on conflict (student_id, class_id) do update set status = 'active', end_date = null
     returning id`, [studentId, classId, yearId]);
}

async function createStudent(db, { body }) {
  const { id } = await one(db,
    `insert into public.students (student_code, full_name_km, full_name_en, sex, birth_date, auth_user_id)
     values ($1, $2, $3, $4, $5, $6) returning id`, await readStudent(db, body));
  await setStudentClass(db, id, optionalUuid(body.academic_year_id), optionalUuid(body.class_id));
  await saveDetails(db, id, body.details);
  await savePhoto(db, id, body.photo);
  return { id };
}

async function updateStudent(db, { params, body }) {
  await one(db,
    `update public.students set student_code = $2, full_name_km = $3, full_name_en = $4, sex = $5,
            birth_date = $6, auth_user_id = $7 where id = $1 returning id`,
    [params.id, ...(await readStudent(db, body))]);
  await setStudentClass(db, params.id, optionalUuid(body.academic_year_id), optionalUuid(body.class_id));
  await saveDetails(db, params.id, body.details);
  await savePhoto(db, params.id, body.photo);
  return { id: params.id };
}

const deleteStudent = (db, { params }) => one(db,
  'delete from public.students where id = $1 returning id', [params.id]);

async function addGuardian(db, { params, body }) {
  const parent = uuid(body.parent_user_id);
  await needAccountRole(db, parent, 'parent');
  return one(db,
    `insert into public.student_guardians (student_id, parent_user_id, relationship)
     values ($1, $2, $3) returning id`, [params.id, parent, optionalText(body.relationship, 40)]);
}

const deleteGuardian = (db, { params }) => one(db,
  'delete from public.student_guardians where id = $1 returning id', [params.id]);

export const STUDENT_ROUTES = [
  ['GET', '/students', students],
  ['GET', '/students/:id/photo', studentPhoto],
  ['GET', '/years/:id/students', admin(yearStudents)],
  ['GET', '/homeroom/classes', homeroomClasses],
  ['POST', '/classes/:id/students', saveClassStudent],
  ['PUT', '/classes/:id/students/:student', saveClassStudent],
  ['DELETE', '/classes/:id/students/:student', removeClassStudent],
  ['POST', '/students', admin(createStudent)],
  ['POST', '/students/import', admin((db, { body }) => importStudents(db, body))],
  ['PUT', '/students/:id', admin(updateStudent)],
  ['DELETE', '/students/:id', admin(deleteStudent)],
  ['POST', '/students/:id/guardians', admin(addGuardian)],
  ['DELETE', '/guardians/:id', admin(deleteGuardian)],
];
