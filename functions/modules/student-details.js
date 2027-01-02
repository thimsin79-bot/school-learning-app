// The family details of a student. RLS lets only an admin and the homeroom teacher
// read or write them.
import { latinDigits } from '../../src/digits.js';
import { DETAILS, isPhone } from '../../src/student-fields.js';
import { ApiError } from '../core/errors.js';
import { isDate } from '../core/validate.js';

const NAMES = DETAILS.map((f) => f.name);

// For a select on public.students s: the details, or null when they are missing or closed.
export const DETAILS_JSON = `(select to_jsonb(d) - '{student_id,created_at,updated_at}'::text[]
  from public.student_details d where d.student_id = s.id) as details`;

// Clean values, null for empty, and the codes of what is wrong.
// readDate turns the text of a date into YYYY-MM-DD, or null.
export function readDetails(raw, readDate = (v) => (isDate(v) ? v : null)) {
  const details = {};
  const errors = new Set();
  for (const { name, type, max = 100 } of DETAILS) {
    let value = typeof raw?.[name] === 'string' ? raw[name].trim() || null : null;
    if (value && type === 'tel') value = latinDigits(value);
    if (value && type === 'date') {
      value = readDate(value);
      if (!value) errors.add('bad_date');
    } else if (value?.length > max) errors.add('too_long');
    else if (value && type === 'tel' && !isPhone(value)) errors.add('bad_phone');
    details[name] = value;
  }
  return { details, errors: [...errors] };
}
export const joinedAfterBirth = (joined, birth) => !joined || !birth || joined > birth;
export const datesInOrder = (d) => !d.joined_on || !d.left_on || d.left_on >= d.joined_on;

// list: [{ student_id, ...details }]
export const writeDetails = (db, list) => db.query(
  `insert into public.student_details (student_id, ${NAMES.join(', ')})
   select student_id, ${NAMES.join(', ')} from jsonb_populate_recordset(null::public.student_details, $1::jsonb)
   on conflict (student_id) do update set ${NAMES.map((n) => `${n} = excluded.${n}`).join(', ')}`, [JSON.stringify(list)]);

// From the form. A request without details leaves them as they are.
export async function saveDetails(db, studentId, raw) {
  if (raw != null) {
    const { details, errors } = readDetails(raw);
    if (errors.length) throw new ApiError(400, errors[0]);
    if (!datesInOrder(details)) throw new ApiError(400, 'date_order');
    await writeDetails(db, [{ student_id: studentId, ...details }]);
  }
  // Read back, because the birth date may have changed without the details.
  const { rows: [dates] } = await db.query(
    `select d.joined_on::text as joined, s.birth_date::text as birth
     from public.students s join public.student_details d on d.student_id = s.id where s.id = $1`, [studentId]);
  if (!joinedAfterBirth(dates?.joined, dates?.birth)) throw new ApiError(400, 'start_before_birth');
}
