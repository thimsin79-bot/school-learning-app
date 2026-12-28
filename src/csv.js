// Reads a class list saved as CSV. Pure functions, unit tested.
import { DETAIL_GROUPS, DETAILS } from './student-fields.js';

// Column titles we accept, in English or Khmer.
const COLUMNS = {
  student_code: ['student_code', 'code', 'student code', 'អត្តលេខ', 'លេខសម្គាល់'],
  full_name_km: ['full_name_km', 'name_km', 'khmer name', 'ឈ្មោះខ្មែរ', 'ឈ្មោះ', 'គោត្តនាម និងនាម'],
  full_name_en: ['full_name_en', 'name_en', 'english name', 'ឈ្មោះឡាតាំង', 'ឈ្មោះអង់គ្លេស'],
  sex: ['sex', 'gender', 'ភេទ'],
  birth_date: ['birth_date', 'date of birth', 'birth date', 'dob', 'ថ្ងៃខែឆ្នាំកំណើត'],
};

export const TEMPLATE = `\uFEFFអត្តលេខ,ឈ្មោះខ្មែរ,ឈ្មោះឡាតាំង,ភេទ,ថ្ងៃខែឆ្នាំកំណើត,${DETAILS.map((f) => f.title).join(',')}\r\n`;

// Titles are compared without spaces, and ្ត is the same as ្ដ: both spellings look alike.
const plain = (title) => title.replace(/[\s\u200B\uFEFF]/g, '').replace(/្ត/g, '្ដ').toLowerCase();

// The school's own list has two rows of titles: "ឪពុក" above "មុខរបរ".
const GROUP_TITLES = { birth_place: 'ទីកន្លែងកំណើត', father: 'ឪពុក', mother: 'ម្ដាយ', home_place: 'ទីលំនៅបច្ចុប្បន្ន' };
const SUB_TITLES = { village: 'ភូមិ', commune: 'ឃុំ', district: 'ស្រុក', province: 'ខេត្ត', full_name: 'គោត្តនាម និងនាម', job: 'មុខរបរ' };
const DETAIL_TITLES = Object.fromEntries(DETAIL_GROUPS.flatMap((g) => g.fields.map((f) => [f.name,
  [f.name, f.title, ...(g.label ? [GROUP_TITLES[g.label] + SUB_TITLES[f.label]] : [])]])));

// File bytes to text. Throws 'encoding' when Khmer letters would be lost.
export function decodeFile(buffer) {
  const bytes = new Uint8Array(buffer);
  let encoding = 'utf-8';
  if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = 'utf-16le'; // Excel "Unicode Text"
  if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = 'utf-16be';
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw new Error('encoding');
  }
}

function pickDelimiter(text) {
  const firstLine = text.split(/\r?\n/, 1)[0];
  const count = (mark) => firstLine.split(mark).length;
  return [',', ';', '\t'].reduce((best, mark) => (count(mark) > count(best) ? mark : best));
}

// Text to rows of cells. Handles quotes, doubled quotes and line breaks in quotes.
export function parseCsv(text) {
  const source = text.replace(/^\uFEFF/, '');
  const delimiter = pickDelimiter(source);
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const endCell = () => { row.push(cell); cell = ''; };
  const endRow = () => { endCell(); rows.push(row); row = []; };

  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') { cell += '"'; i += 1; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell === '') quoted = true;
    else if (char === delimiter) endCell();
    else if (char === '\n') endRow();
    else if (char !== '\r') cell += char;
  }
  if (cell !== '' || row.length) endRow();
  return rows.filter((cells) => cells.some((value) => value.trim() !== ''));
}

// CSV text to student rows. Throws 'columns' when the two needed titles are missing.
export function readStudents(text) {
  const rows = parseCsv(text);
  const isCode = (cell) => COLUMNS.student_code.map(plain).includes(plain(cell));
  const start = rows.slice(0, 10).findIndex((cells) => cells.some(isCode)); // a school name may stand above
  if (start < 0) throw new Error('columns');
  const top = rows[start].map(plain);
  const below = (rows[start + 1] ?? []).map(plain);
  const twoRows = below.includes(plain(SUB_TITLES.village));
  let group = '';
  const titles = top.map((title, i) => {
    group = title || group;
    return twoRows && below[i] ? group + below[i] : title;
  });
  const find = (columns) => Object.entries(columns).map(([field, names]) => {
    const index = titles.findIndex((title) => names.map(plain).includes(title));
    // The school writes the family name and the given name in two columns under one title.
    const pair = twoRows && index >= 0 && /name/.test(field) && titles[index + 1] === '';
    return [field, (cells) => [cells[index], pair && cells[index + 1]].map((v) => (v || '').trim()).filter(Boolean).join(' '), index];
  });
  const main = find(COLUMNS);
  const details = find(DETAIL_TITLES).filter(([, , index]) => index >= 0);
  if (main.some(([field, , index]) => index < 0 && ['student_code', 'full_name_km'].includes(field))) throw new Error('columns');
  const read = (fields, cells) => Object.fromEntries(fields.map(([field, value]) => [field, value(cells)]));
  return rows.slice(start + (twoRows ? 2 : 1))
    .map((cells) => ({ ...read(main, cells), details: read(details, cells) }))
    // A row that has only its number is empty.
    .filter(({ details: d, ...row }) => [...Object.values(row), ...Object.values(d)].some(Boolean));
}
