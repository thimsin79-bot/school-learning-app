// The students in the teacher's classes (read only).
import { apiGet } from '../api.js';
import { nameOf, register, t } from '../admin/ui.js';

let students = [];
let search = '';

export async function load() {
  students = await apiGet('/students');
}

export function render(left, panel) {
  panel.hidden = true;
  left.append(...register({
    title: t('students_teacher'),
    empty: t('empty_teacher'),
    search: { value: search, onChange: (value) => { search = value; } },
    items: students.map((s) => ({
      title: nameOf(s), code: s.student_code, words: `${s.full_name_km} ${s.full_name_en ?? ''}`,
    })),
  }).filter(Boolean));
}
