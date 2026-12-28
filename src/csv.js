// Reads a class list saved as CSV. Pure functions, unit tested.

// Column titles we accept, in English or Khmer.
const COLUMNS = {
  student_code: ['student_code', 'code', 'student code', 'អត្តលេខ', 'លេខសម្គាល់'],
  full_name_km: ['full_name_km', 'name_km', 'khmer name', 'ឈ្មោះខ្មែរ', 'ឈ្មោះ'],
  full_name_en: ['full_name_en', 'name_en', 'english name', 'ឈ្មោះឡាតាំង', 'ឈ្មោះអង់គ្លេស'],
  sex: ['sex', 'gender', 'ភេទ'],
  birth_date: ['birth_date', 'date of birth', 'birth date', 'dob', 'ថ្ងៃខែឆ្នាំកំណើត'],
};

export const TEMPLATE = '\uFEFFអត្តលេខ,ឈ្មោះខ្មែរ,ឈ្មោះឡាតាំង,ភេទ,ថ្ងៃខែឆ្នាំកំណើត\r\n';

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
  const [titles = [], ...rows] = parseCsv(text);
  const clean = titles.map((title) => title.trim().toLowerCase());
  const place = Object.fromEntries(
    Object.entries(COLUMNS).map(([field, names]) => [field, clean.findIndex((title) => names.includes(title))])
  );
  if (place.student_code < 0 || place.full_name_km < 0) throw new Error('columns');
  return rows.map((cells) => Object.fromEntries(
    Object.entries(place).map(([field, index]) => [field, (cells[index] ?? '').trim()])
  ));
}
