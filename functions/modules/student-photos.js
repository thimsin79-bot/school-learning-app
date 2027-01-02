// The photo of a student. RLS lets only an admin and the homeroom teacher read or write it.
import { many } from '../core/db.js';
import { optionalPicture } from '../core/validate.js';

export async function studentPhoto(db, { params }) {
  const [row] = await many(db, 'select photo from public.student_photos where student_id = $1', [params.id]);
  return { photo: row?.photo ?? null };
}

// From the form. A request without a photo leaves it as it is; an empty one removes it.
export async function savePhoto(db, studentId, raw) {
  if (raw === undefined) return;
  const photo = optionalPicture(raw, 'bad_picture');
  if (!photo) {
    await db.query('delete from public.student_photos where student_id = $1', [studentId]);
    return;
  }
  await db.query(
    `insert into public.student_photos (student_id, photo) values ($1, $2)
     on conflict (student_id) do update set photo = excluded.photo`, [studentId, photo]);
}
