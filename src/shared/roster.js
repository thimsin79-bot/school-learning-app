// The school's student list: the boxes of its form, and the table on screen and on paper.
import { app, button, day, el, num, pager, people, t } from '../ui/index.js';
import { latinDigits } from '../digits.js';
import { addPlaces } from './address-lists.js';
import { DETAIL_GROUPS, DETAILS, isPhone } from '../student-fields.js';

const CHECKS = {
  tel: (v) => (isPhone(latinDigits(v)) ? null : 'err_bad_phone'),
  joined_on: (v, all) => (all.birth_date && v <= all.birth_date ? 'err_start_before_birth' : null),
  left_on: (v, all) => (all.joined_on && v < all.joined_on ? 'err_left_before' : null),
};

// For form(): the student ID, and who the student is.
export const codeField = (s) => ({ name: 'student_code', label: t('student_code'), required: true, value: s?.student_code,
  check: (v) => (/^[a-z0-9][a-z0-9._/-]*$/i.test(v) ? null : 'err_bad_code'), hint: t('student_code_hint'), attrs: { maxlength: 30 } });
export const personFields = (s) => [
  { name: 'full_name_km', label: t('name_km'), required: true, value: s?.full_name_km },
  { name: 'full_name_en', label: t('name_latin'), value: s?.full_name_en },
  { name: 'sex', label: t('sex'), type: 'select', value: s?.sex, options: [['', t('not_set')], ['M', t('male')], ['F', t('female')]] },
  { name: 'birth_date', label: t('birth_date'), type: 'date', value: s?.birth_date,
    check: (v) => (v > new Date().toLocaleDateString('en-CA') ? 'err_future_date' : null) },
];

// For form(): the details of a student, grouped as on the list.
export function detailFields(details) {
  const field = (f) => ({ name: f.name, label: t(f.label), type: f.type, value: details?.[f.name], check: CHECKS[f.name] ?? CHECKS[f.type],
    attrs: f.type === 'textarea' ? { rows: 3, maxlength: f.max } : f.type === 'tel' && { maxlength: 60 } });
  return DETAIL_GROUPS.flatMap((g) => (g.label
    // An address is chosen from the province down; the school's list has the village first.
    ? { type: 'group', name: g.name, label: t(g.label), fields: (g.name ? [...g.fields].reverse() : g.fields).map(field) } : g.fields.map(field)));
}
// Most students live where they were born: one press copies the four boxes.
export function addCopyButton(form) {
  form.querySelector('fieldset.home').append(button('same_as_birth', () => {
    for (const part of ['village', 'commune', 'district', 'province']) form.elements[`home_${part}`].value = form.elements[`birth_${part}`].value;
    form.dispatchEvent(new Event('input', { bubbles: true }));
  }));
  addPlaces(form);
  return form;
}
// The typed values as the API wants them: the details by themselves.
export function splitDetails(values) {
  const rest = { ...values };
  const details = {};
  for (const { name } of DETAILS) {
    details[name] = rest[name];
    delete rest[name];
  }
  return { ...rest, details };
}

// "Family name" and "given names" are two columns on the list and one box in the app.
function twoNames(name) {
  const [, family, given] = (name ?? '').trim().match(/^(\S+)\s+(.+)$/) ?? [null, name ?? '', ''];
  return [family, given];
}
const shortDate = (iso) => (iso ? `${iso.slice(8)}-${iso.slice(5, 7)}-${iso.slice(2, 4)}` : '');

const isNames = (f) => f.name.endsWith('_name');
const GROUPS = DETAIL_GROUPS.filter((g) => g.label);
const LAST = DETAIL_GROUPS.filter((g) => !g.label).flatMap((g) => g.fields);

// The two heading rows of the school's list: a group such as "Father" above its columns.
// first: the headings before the groups, as [key, columns].
function heading(first, withDetails = true) {
  const single = ([key, colspan, kind]) => el('th', { rowspan: withDetails ? 2 : 1, colspan: colspan ?? 1, class: kind }, t(key));
  const width = (f) => (isNames(f) ? 2 : 1);
  return el('thead', {},
    el('tr', {}, first.map(single), withDetails && [
      ...GROUPS.map((g) => el('th', { class: 'group', colspan: g.fields.reduce((sum, f) => sum + width(f), 0) }, t(g.label))),
      ...LAST.map((f) => single([f.label, 1, f.name]))]),
    withDetails && el('tr', {}, GROUPS.flatMap((g) => g.fields.map((f) => el('th', { colspan: width(f) }, t(f.label))))));
}
const nameCells = (value) => twoNames(value).map((part) => el('td', { class: 'left' }, part));
const sexOf = (s) => (s.sex ? t(s.sex === 'M' ? 'male_short' : 'female_short') : '');
// The cells of the details, in the order of the headings.
function detailCells(details, { date, phone = (value) => value }) {
  return DETAILS.flatMap((f) => {
    const value = details?.[f.name];
    if (isNames(f)) return nameCells(value);
    if (f.type === 'date') return el('td', { class: 'figures' }, date(value));
    if (f.type === 'tel') return el('td', { class: 'figures' }, value ? phone(value) : '');
    return el('td', { class: `left ${f.name}` }, value ?? '');
  });
}

// The list on paper, in the columns of the school.
export function rosterTable(students) {
  return el('table', { class: 'roster' },
    heading([['number'], ['roster_code'], ['full_name', 2], ['sex'], ['birth_date']]),
    el('tbody', {}, students.map((s, i) => el('tr', {},
      el('td', {}, num(String(i + 1).padStart(2, '0'))), el('td', { class: 'figures' }, s.student_code), nameCells(s.full_name_km),
      el('td', {}, sexOf(s)), el('td', { class: 'figures' }, shortDate(s.birth_date)),
      detailCells(s.details, { date: shortDate })))));
}

// --- The table on screen --------------------------------------------------------
// The same columns as the paper, with the name in Latin letters and the class. The name is
// one cell with a line in it: it opens the student and stays in view.
const SCREEN = [['number'], ['roster_code'], ['full_name', 1, 'name'], ['name_latin'], ['sex'], ['birth_date'], ['class']];
const SCREEN_CELLS = {
  date: (iso) => (iso ? day(iso) : ''),
  phone: (value) => el('a', { href: `tel:${value.split(/[/,]/)[0].replace(/[^\d+]/g, '')}` }, value),
};

const rowNumber = (n) => num(String(n).padStart(2, '0'));
function studentRow(s, i, { withFamily, selected, onPick }) {
  const cell = (content, kind) => el('td', { class: kind }, content);
  return el('tr', { class: s.id === selected && 'selected' },
    cell(rowNumber(i + 1), 'number'),
    cell(s.student_code, 'figures'),
    el('th', { scope: 'row', class: 'name' }, el('button', { type: 'button', class: 'pick', 'aria-label': s.full_name_km, onclick: () => onPick(s) },
      twoNames(s.full_name_km).map((part) => el('span', {}, part)))),
    cell(s.full_name_en, 'left'),
    cell(sexOf(s)),
    cell(SCREEN_CELLS.date(s.birth_date), 'figures'),
    cell(s.class_name ?? t('no_class')),
    withFamily && detailCells(s.details, SCREEN_CELLS));
}

// Above the list, after a student was saved or deleted.
export function drawNotice(left) {
  if (!app.notice) return;
  const { key, detail } = app.notice;
  left.prepend(el('p', { class: 'result', role: 'status' }, t(key), detail && el('strong', {}, ` ${detail}`)));
}

// What the search box finds, in the same order.
export function findStudents(students, text) {
  const wanted = text.trim().toLowerCase();
  return students.filter((s) => [s.student_code, s.full_name_km, s.full_name_en, s.class_name, s.details?.guardian_phone]
    .filter(Boolean).join(' ').toLowerCase().includes(wanted));
}

// students: with class_name. withFamily: false for a teacher who may not see the details.
// search: { value, onChange }, as for register(). scope: the filter, for the pages of the list.
export function drawStudents(left, { title, students, withFamily, selected, search, scope, tools, empty, onPick }) {
  const rows = students.map((s, i) => studentRow(s, i, { withFamily, selected, onPick }));
  const count = el('span', { class: 'count' });
  const none = el('p', { class: 'empty' });
  let found = [];
  const box = el('div', { class: 'student-box', tabindex: 0, role: 'region', 'aria-label': title, hidden: !rows.length }, el('table', { class: 'students' },
    heading(SCREEN, withFamily),
    el('tbody', {}, rows)));
  const pages = pager({ name: 'students', scope, onPage: (from, to) => {
    const open = new Map(found.slice(from, to).map((s, i) => [s, from + i + 1]));
    rows.forEach((row, i) => {
      const number = open.get(students[i]);
      row.hidden = !number;
      if (number) row.children[0].textContent = rowNumber(number); // from 01 again after a search
    });
    box.scrollTop = 0;
  } });
  const filter = (value, isNew) => {
    found = findStudents(students, value);
    pages.show(found.length, isNew);
    count.textContent = people(found.length);
    none.hidden = found.length > 0;
    none.textContent = rows.length ? t('no_match') : empty;
  };
  left.append(
    el('div', { class: 'register-head' }, el('h2', {}, title), count),
    el('div', { class: 'tools' }, el('input', { type: 'search', 'aria-label': t('search'), placeholder: t('search'), value: search.value,
      oninput: (e) => { search.onChange(e.target.value); filter(e.target.value, true); } }), tools),
    box,
    pages.node,
    none);
  filter(search.value);
}
