// The students in the teacher's classes this year, with their details (read only).
import { apiGet } from '../api.js';
import { app, byId, day, el, nameOf, pick, register, select, t } from '../admin/ui.js';

let students = [];
let search = '';
let filter = 'all'; // all, or a class id
let selected = null;

export async function load() {
  students = await apiGet('/students');
  if (!students.some((s) => s.class_id === filter)) filter = 'all';
}

export function render(left, panel) {
  const classes = [...new Map(students.filter((s) => s.class_id).map((s) => [s.class_id, s.class_name]))]
    .sort((a, b) => a[1].localeCompare(b[1], 'km', { numeric: true }));
  left.append(...register({
    title: t('students_teacher'),
    empty: t('empty_teacher'),
    search: { value: search, onChange: (value) => { search = value; } },
    tools: [select({ id: 'class-filter', 'aria-label': t('class'), onchange: (e) => { filter = e.target.value; selected = null; app.redraw(); } },
      [['all', t('all_classes')], ...classes], filter)],
    items: students.filter((s) => filter === 'all' || s.class_id === filter).map((s) => ({
      title: nameOf(s),
      note: s.class_name ? `${t('class')} ${s.class_name}` : t('no_class'),
      code: s.student_code,
      words: `${s.full_name_km} ${s.full_name_en ?? ''}`,
      selected: s.id === selected,
      onPick: () => pick(() => { selected = s.id; }),
    })),
  }).filter(Boolean));

  const s = byId(students, selected);
  panel.hidden = !s;
  if (!s) return;
  const sex = { M: 'male', F: 'female' }[s.sex] ?? 'not_set';
  panel.append(el('h2', {}, nameOf(s)), el('dl', { class: 'details' }, [
    ['student_code', s.student_code],
    ['class', s.class_name ?? t('no_class')],
    ['name_km', s.full_name_km],
    ['name_latin', s.full_name_en ?? t('not_set')],
    ['sex', t(sex)],
    ['birth_date', s.birth_date ? day(s.birth_date) : t('not_set')],
  ].map(([key, value]) => el('div', {}, el('dt', {}, t(key)), el('dd', {}, value)))));
}
