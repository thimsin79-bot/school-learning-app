// The students in the teacher's classes this year. Read only, except for the
// homeroom teacher, who manages the students of the class.
import { api, apiGet } from '../api.js';
import { addCopyButton, detailFields, drawRoster, splitDetails } from './roster.js';
import { printRoster } from './print.js';
import { app, button, byId, day, el, form, nameOf, people, pick, register, remove, save, select, t } from '../admin/ui.js';

let students = [];
let search = '';
let filter = 'all'; // all, or a class id
let selected = null;
let own = []; // classes where this teacher is the homeroom teacher
let adding = false;
export let wide = false; // the full list of the homeroom class is open

export async function load() {
  [students, own] = await Promise.all([apiGet('/students'), apiGet('/homeroom/classes')]);
  if (!students.some((s) => s.class_id === filter)) filter = 'all';
  if (!own.length) { adding = false; wide = false; }
}
// Used by the main menu.
export function showClass(id) {
  filter = id;
  search = '';
  selected = null;
  adding = false;
}
export function enter() { wide = false; }

// Add a student, or change the names, sex and birth date. The code and the
// login account belong to the admin.
function edit(panel, s) {
  panel.append(addCopyButton(form({
    key: `class-student:${s?.id ?? 'new'}`,
    title: s ? nameOf(s) : t('add_student'),
    serverErrors: { duplicate: ['student_code', 'err_code_taken'], bad_code: ['student_code'] },
    fields: [
      !s && { name: 'class_id', label: t('class'), type: 'select', required: true, value: byId(own, filter)?.id ?? own[0].id, options: own.map((c) => [c.id, c.name]) },
      !s && { name: 'student_code', label: t('student_code'), required: true, hint: t('student_code_hint'), attrs: { maxlength: 30 },
        check: (v) => (/^[a-z0-9][a-z0-9._/-]*$/i.test(v) ? null : 'err_bad_code') },
      { name: 'full_name_km', label: t('name_km'), required: true, value: s?.full_name_km },
      { name: 'full_name_en', label: t('name_latin'), value: s?.full_name_en },
      { name: 'sex', label: t('sex'), type: 'select', value: s?.sex, options: [['', t('not_set')], ['M', t('male')], ['F', t('female')]] },
      { name: 'birth_date', label: t('birth_date'), type: 'date', value: s?.birth_date,
        check: (v) => (v > new Date().toISOString().slice(0, 10) ? 'err_future_date' : null) },
      ...detailFields(s?.details),
    ],
    onSubmit: (values) => save(async () => {
      const v = splitDetails(values);
      await (s ? api('PUT', `/classes/${s.class_id}/students/${s.id}`, v) : api('POST', `/classes/${v.class_id}/students`, v));
      return v.full_name_km;
    }),
  })));
  if (!s) return;
  panel.append(el('p', { class: 'hint' }, `${t('student_code')} ${s.student_code}, ${t('class')} ${s.class_name}`),
    button('remove_from_class', () => remove(`${t('remove_from_class')}: ${s.full_name_km} (${s.student_code})? ${t('remove_from_class_hint')}`, async () => {
      await api('DELETE', `/classes/${s.class_id}/students/${s.id}`);
      selected = null;
    }), 'danger'));
}

// Every column of the school's list. Family details are only for the homeroom teacher.
function renderList(left, panel) {
  panel.hidden = true;
  const groups = own.map((c) => ({ name: `${t('class')} ${c.name}`, students: students.filter((s) => s.class_id === c.id) }))
    .filter((g) => g.students.length).map((g) => ({ ...g, year: g.students[0].year_name }));
  drawRoster(left, {
    groups,
    tools: [groups.length > 0 && button('print_students', () => printRoster(groups)), button('back_to_students', () => pick(() => { wide = false; }))].filter(Boolean),
    onPick: (s) => pick(() => { wide = false; adding = false; selected = s.id; }),
  });
}

export function render(left, panel) {
  if (wide) { renderList(left, panel); return; }
  const classes = [...new Map(students.filter((s) => s.class_id).map((s) => [s.class_id, s.class_name]))]
    .sort((a, b) => a[1].localeCompare(b[1], 'km', { numeric: true }));
  left.append(...register({
    title: t('students_teacher'),
    unit: people,
    empty: t('empty_teacher'),
    search: { value: search, onChange: (value) => { search = value; } },
    tools: [select({ id: 'class-filter', 'aria-label': t('class'), onchange: (e) => { filter = e.target.value; selected = null; app.redraw(); } },
      [['all', t('all_classes')], ...classes], filter),
    own.length > 0 && button('add_student', () => pick(() => { adding = true; selected = null; })),
    own.length > 0 && button('student_list', () => pick(() => { wide = true; }))].filter(Boolean),
    items: students.filter((s) => filter === 'all' || s.class_id === filter).map((s) => ({
      title: nameOf(s),
      note: s.class_name ? `${t('class')} ${s.class_name}` : t('no_class'),
      code: s.student_code,
      words: `${s.full_name_km} ${s.full_name_en ?? ''}`,
      selected: s.id === selected,
      onPick: () => pick(() => { selected = s.id; adding = false; }),
    })),
  }).filter(Boolean));

  const s = byId(students, selected);
  panel.hidden = !s && !adding;
  if (adding || s?.can_manage) { edit(panel, s); return; }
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
