// The school's student list: the boxes of its form, and the table on screen and on paper.
import { button, el, num, t } from '../ui/index.js';
import { addPlaces } from './address-lists.js';
import { DETAIL_GROUPS, DETAILS, isPhone } from '../student-fields.js';

const CHECKS = {
  tel: (v) => (isPhone(v) ? null : 'err_bad_phone'),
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
    check: (v) => (v > new Date().toISOString().slice(0, 10) ? 'err_future_date' : null) },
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

// onPick makes the name a button that opens the student.
export function rosterTable(students, onPick) {
  const single = ([key, kind]) => el('th', { rowspan: 2, class: kind }, t(key));
  const names = (value, open) => {
    const [family, given] = twoNames(value);
    return [el('td', { class: 'left' }, open ? el('button', { type: 'button', onclick: open }, family) : family), el('td', { class: 'left' }, given)];
  };
  const cell = (d, f) => (f.name.endsWith('_name') ? names(d[f.name])
    : el('td', { class: f.type === 'date' || f.type === 'tel' ? 'figures' : `left ${f.name}` }, f.type === 'date' ? shortDate(d[f.name]) : d[f.name] ?? ''));
  const width = (f) => (f.name.endsWith('_name') ? 2 : 1);
  const groups = DETAIL_GROUPS.filter((g) => g.label);
  return el('table', { class: 'roster' },
    el('thead', {},
      el('tr', {}, single(['number']), single(['roster_code']), el('th', { rowspan: 2, colspan: 2 }, t('full_name')), single(['sex']), single(['birth_date']),
        groups.map((g) => el('th', { colspan: g.fields.reduce((sum, f) => sum + width(f), 0) }, t(g.label))),
        DETAIL_GROUPS.filter((g) => !g.label).flatMap((g) => g.fields).map((f) => single([f.label, f.name]))),
      el('tr', {}, groups.flatMap((g) => g.fields.map((f) => el('th', { colspan: width(f) }, t(f.label)))))),
    el('tbody', {}, students.map((s, i) => el('tr', {},
      el('td', {}, num(String(i + 1).padStart(2, '0'))), el('td', { class: 'figures' }, s.student_code), names(s.full_name_km, onPick && (() => onPick(s))),
      el('td', {}, s.sex ? t(s.sex === 'M' ? 'male_short' : 'female_short') : ''), el('td', { class: 'figures' }, shortDate(s.birth_date)),
      DETAILS.flatMap((f) => cell(s.details ?? {}, f))))));
}

// The page with the table. groups: [{ name, year, students }], one for each class.
export function drawRoster(left, { groups, tools, onPick }) {
  left.append(
    el('div', { class: 'register-head' }, el('h2', {}, t('student_list')), el('span', { class: 'count' }, num(groups.reduce((sum, g) => sum + g.students.length, 0)))),
    el('div', { class: 'tools' }, tools),
    ...groups.map((g) => el('section', {}, el('h3', {}, g.name), el('div', { class: 'roster-box', tabindex: 0, role: 'region', 'aria-label': `${t('student_list')} ${g.name}` }, rosterTable(g.students, onPick)))));
  if (!groups.length) left.append(el('p', { class: 'hint' }, t('no_class_students')));
}
