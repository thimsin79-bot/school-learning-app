// Import a class list. With dryRun, nothing is written: the caller gets the
// same row-by-row report as a preview. A real import writes all rows or none.
import { latinDigits } from '../../src/digits.js';
import { ApiError } from '../core/errors.js';
import { DETAILS_JSON, datesInOrder, joinedAfterBirth, readDetails, writeDetails } from './student-details.js';
import { isDate, studentCode, uuid } from '../core/validate.js';

const MAX_ROWS = 500;
const SEX = { m: 'M', male: 'M', ប្រុស: 'M', ប: 'M', f: 'F', female: 'F', ស្រី: 'F', ស: 'F' };

const clean = (value) => (typeof value === 'string' ? value.trim() : '');

// Accepts 2015-03-09, 9/3/2015 and 09-03-15 (day first, as written in Cambodia), also in Khmer digits.
function readDate(text) {
  const value = latinDigits(text);
  const dayFirst = value.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})$/);
  const iso = dayFirst
    ? `${dayFirst[3].padStart(4, '20')}-${dayFirst[2].padStart(2, '0')}-${dayFirst[1].padStart(2, '0')}`
    : value;
  return isDate(iso) ? iso : null;
}

// Each returns the code of what is wrong with one cell, or null.
function codeError(code) {
  if (!code) return 'no_code';
  try {
    studentCode(code);
    return null;
  } catch {
    return 'bad_code';
  }
}
function nameError(name) {
  if (!name) return 'no_name';
  // "???" or a replacement mark means the file lost its Khmer letters.
  if (/[?\uFFFD]/.test(name) || !/\p{L}/u.test(name)) return 'broken_name';
  return name.length > 100 ? 'long_name' : null;
}
const isPast = (day) => day !== null && day <= new Date().toISOString().slice(0, 10);

function readRow(raw) {
  const sexText = clean(raw?.sex);
  const dateText = clean(raw?.birth_date);
  const row = {
    student_code: clean(raw?.student_code),
    full_name_km: clean(raw?.full_name_km),
    full_name_en: clean(raw?.full_name_en) || null,
    sex: SEX[sexText.toLowerCase()] ?? null,
    birth_date: readDate(dateText),
  };
  const errors = [
    codeError(row.student_code),
    nameError(row.full_name_km),
    row.full_name_en?.length > 100 && 'long_name',
    sexText && !row.sex && 'bad_sex',
    dateText && !isPast(row.birth_date) && 'bad_birth_date',
  ].filter(Boolean);

  // Excel drops the 0 at the start of a phone number.
  const given = { ...raw?.details };
  const phone = latinDigits(clean(given.guardian_phone));
  if (/^[1-9]\d{7,8}$/.test(phone)) given.guardian_phone = `0${phone}`;
  const more = readDetails(given, readDate);
  errors.push(...more.errors);
  return { row, details: more.details, errors };
}

export async function importStudents(db, { class_id, rows, dry_run }) {
  uuid(class_id);
  if (!Array.isArray(rows) || rows.length === 0) throw new ApiError(400, 'no_rows');
  if (rows.length > MAX_ROWS) throw new ApiError(400, 'too_many_rows');
  const found = await db.query('select id, academic_year_id from public.classes where id = $1', [class_id]);
  const classRow = found.rows[0];
  if (!classRow) throw new ApiError(404, 'not_found');

  const read = rows.map(readRow);
  // A code is the same in capital and small letters.
  const keyOf = (code) => code.toLowerCase();
  const codes = read.map((r) => keyOf(r.row.student_code));
  const { rows: existing } = await db.query(
    `select s.id, s.student_code, s.full_name_km, s.full_name_en, s.sex, s.birth_date::text as birth_date,
            e.class_id, c.name as class_name, ${DETAILS_JSON}
     from public.students s
     left join public.enrollments e
       on e.student_id = s.id and e.academic_year_id = $2 and e.status = 'active'
     left join public.classes c on c.id = e.class_id
     where lower(s.student_code) = any($1::text[])`,
    [codes, classRow.academic_year_id]
  );
  const byCode = new Map(existing.map((s) => [keyOf(s.student_code), s]));

  const seen = new Set();
  const report = read.map(({ row, details, errors }, index) => {
    const key = keyOf(row.student_code);
    if (key && seen.has(key)) errors.push('repeated_code');
    seen.add(key);
    const old = byCode.get(key);
    if (old?.class_id && old.class_id !== class_id) errors.push('other_class');

    // An empty cell keeps what is already saved, and so does the code.
    const merged = old ? {
      ...row,
      student_code: old.student_code,
      full_name_en: row.full_name_en ?? old.full_name_en,
      sex: row.sex ?? old.sex,
      birth_date: row.birth_date ?? old.birth_date,
    } : row;
    const allDetails = Object.fromEntries(Object.entries(details).map(([k, v]) => [k, v ?? old?.details?.[k] ?? null]));
    if (!datesInOrder(allDetails)) errors.push('date_order');
    if (!joinedAfterBirth(allDetails.joined_on, merged.birth_date)) errors.push('start_before_birth');
    const changed = old && (['full_name_km', 'full_name_en', 'sex', 'birth_date'].some((k) => merged[k] !== old[k])
      || Object.entries(allDetails).some(([k, v]) => v !== (old.details?.[k] ?? null)));

    let status = 'new';
    if (errors.length) status = 'error';
    else if (old) status = changed ? 'update' : old.class_id ? 'same' : 'enroll';
    return {
      line: index + 1,
      status,
      errors,
      ...merged,
      details: allDetails,
      old_name: changed && old.full_name_km !== merged.full_name_km ? old.full_name_km : null,
      other_class: errors.includes('other_class') ? old.class_name : null,
    };
  });

  const counts = { new: 0, update: 0, enroll: 0, same: 0, error: 0 };
  for (const r of report) counts[r.status] += 1;
  const result = { saved: false, counts, rows: report };
  if (dry_run !== false || counts.error) return result;

  const columns = ['student_code', 'full_name_km', 'full_name_en', 'sex', 'birth_date'].map((k) => report.map((r) => r[k]));
  const given = 'unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::date[]) as r(student_code, full_name_km, full_name_en, sex, birth_date)';
  const { rows: updated } = await db.query(
    `update public.students s set full_name_km = r.full_name_km, full_name_en = r.full_name_en, sex = r.sex, birth_date = r.birth_date
     from ${given} where s.student_code = r.student_code returning s.id, s.student_code`, columns);
  const { rows: added } = await db.query(
    `insert into public.students (student_code, full_name_km, full_name_en, sex, birth_date)
     select r.* from ${given} where not exists (select 1 from public.students s where s.student_code = r.student_code)
     returning id, student_code`, columns);
  const ids = [...updated, ...added];
  await db.query(
    `insert into public.enrollments (student_id, class_id, academic_year_id)
     select id, $2, $3 from unnest($1::uuid[]) as id
     on conflict (student_id, class_id) do update set status = 'active', end_date = null`,
    [ids.map((r) => r.id), class_id, classRow.academic_year_id]
  );
  // Only students with something to keep get a row.
  const idOf = new Map(ids.map((r) => [r.student_code, r.id]));
  await writeDetails(db, report.filter((r) => Object.values(r.details).some((v) => v !== null))
    .map((r) => ({ student_id: idOf.get(r.student_code), ...r.details })));
  return { ...result, saved: true };
}
