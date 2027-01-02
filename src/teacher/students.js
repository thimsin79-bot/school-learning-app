// The students in the teacher's classes this year. Read only, except for the
// homeroom teacher, who manages the students of the class.
import { api, apiGet } from '../api.js';
import { addCopyButton, codeField, detailFields, drawNotice, drawStudents, findStudents, personFields, splitDetails } from '../shared/roster.js';
import { addStudentPhoto, photoChange } from '../shared/photo.js';
import { printRoster } from '../shared/print.js';
import { app, button, byId, day, el, form, nameOf, pick, remove, save, select, t } from '../ui/index.js';

let students = [];
let search = '';
let filter = 'all'; // all, or a class id
let selected = null;
let own = []; // classes where this teacher is the homeroom teacher
let adding = false;
export const wide = true; // the table and the form are separate pages, each over the whole width

export async function load() {
  [students, own] = await Promise.all([apiGet('/students'), apiGet('/homeroom/classes')]);
  if (!students.some((s) => s.class_id === filter)) filter = 'all';
  if (!own.length) adding = false;
}
// Used by the main menu.
export function showClass(id) {
  filter = id;
  search = '';
  show(null);
}
function show(id, isNew = false) {
  selected = id;
  adding = isNew;
}
export function enter() { show(null); } // the tab opens the table

// Add a student, or change the names, sex and birth date. The code and the
// login account belong to the admin.
function edit(panel, s) {
  panel.append(addStudentPhoto(addCopyButton(form({
    key: `class-student:${s?.id ?? 'new'}`,
    title: s ? nameOf(s) : t('add_student'),
    serverErrors: { duplicate: ['student_code', 'err_code_taken'], bad_code: ['student_code'], start_before_birth: ['joined_on'] },
    fields: [
      !s && { name: 'class_id', label: t('class'), type: 'select', required: true, value: byId(own, filter)?.id ?? own[0].id, options: own.map((c) => [c.id, c.name]) },
      !s && codeField(),
      ...personFields(s),
      ...detailFields(s?.details),
    ],
    onSubmit: (values) => save(async () => {
      const v = splitDetails(photoChange(values));
      await (s ? api('PUT', `/classes/${s.class_id}/students/${s.id}`, v) : api('POST', `/classes/${v.class_id}/students`, v));
      show(null); // saved: back to the list
      return v.full_name_km;
    }),
  })), s?.id));
  if (!s) return;
  panel.append(el('p', { class: 'hint' }, `${t('student_code')} ${s.student_code}, ${t('class')} ${s.class_name}`),
    button('remove_from_class', () => remove(`${t('remove_from_class')}: ${s.full_name_km} (${s.student_code})? ${t('remove_from_class_hint')}`, async () => {
      await api('DELETE', `/classes/${s.class_id}/students/${s.id}`);
      selected = null;
    }), 'danger'));
}

const byClass = (a, b) => (a.class_name ?? '').localeCompare(b.class_name ?? '', 'km', { numeric: true }) || a.student_code.localeCompare(b.student_code, 'en', { numeric: true });

// The table over the whole width. Family details come only for the homeroom class.
function renderTable(left, panel) {
  panel.hidden = true;
  const classes = [...new Map([...students].sort(byClass).filter((s) => s.class_id).map((s) => [s.class_id, s.class_name]))];
  const groups = own.map((c) => ({ id: c.id, name: `${t('class')} ${c.name}`, students: students.filter((s) => s.class_id === c.id) }))
    .filter((g) => g.students.length && (filter === 'all' || filter === g.id)).map((g) => ({ ...g, year: g.students[0].year_name }));
  const shown = students.filter((s) => filter === 'all' || s.class_id === filter).sort(byClass);
  // Typing does not draw the page again, so the search is read when the button is pressed.
  const printFound = () => {
    const found = groups.map((g) => ({ ...g, students: findStudents(g.students, search) })).filter((g) => g.students.length);
    if (found.length) printRoster(found);
  };
  drawStudents(left, {
    title: t('students_teacher'),
    students: shown,
    withFamily: shown.some((s) => s.can_manage),
    empty: t('empty_teacher'),
    search: { value: search, onChange: (value) => { search = value; } },
    scope: filter,
    tools: [select({ id: 'class-filter', 'aria-label': t('class'), onchange: (e) => { filter = e.target.value; app.redraw(); } },
      [['all', t('all_classes')], ...classes], filter),
    own.length > 0 && button('add_student', () => pick(() => show(null, true))),
    groups.length > 0 && button('print_students', printFound)].filter(Boolean),
    onPick: (s) => pick(() => show(s.id)),
  });
  drawNotice(left);
}

export function render(left, panel) {
  if (!adding && !byId(students, selected)) { renderTable(left, panel); return; }
  left.append(el('div', { class: 'tools' }, button('back_to_students', () => pick(() => show(null)))));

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
