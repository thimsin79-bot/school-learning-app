// The profile of a teacher, for the teacher in person and for the admin.
import { pictureField } from './picture.js';
import { day, el, form, nameOf, t } from '../ui/index.js';
import { latinDigits } from '../digits.js';
import { isPhone } from '../student-fields.js';

const today = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD

// onSubmit gets the values, as for form(). Only an admin sets the staff ID and the first day.
export function profileForm(teacher, { isAdmin, onSubmit }) {
  const words = (name, max, more) => ({ name, label: t(name), value: teacher[name], attrs: { maxlength: max }, ...more });
  const node = form({
    key: `profile:${teacher.id}`,
    title: teacher.name,
    serverErrors: { duplicate: ['staff_code', 'err_staff_code'], bad_phone: ['phone'] },
    fields: [
      isAdmin && { type: 'group', label: t('school'), fields: [
        words('staff_code', 30),
        { name: 'start_date', label: t('work_start_date'), type: 'date', value: teacher.start_date,
          check: (v, all) => (all.birth_date && v <= all.birth_date ? 'err_start_before_birth' : null) },
      ] },
      words('name_latin', 100),
      { name: 'sex', label: t('sex'), type: 'select', options: [['', t('not_set')], ['M', t('male')], ['F', t('female')]], value: teacher.sex ?? '' },
      { name: 'birth_date', label: t('birth_date'), type: 'date', value: teacher.birth_date,
        check: (v) => (v > '1900-01-01' && v < today() && !(teacher.start_date && !isAdmin && v >= teacher.start_date) ? null : 'err_birth_date') },
      words('phone', 60, { type: 'tel', check: (v) => (isPhone(latinDigits(v)) ? null : 'err_bad_phone') }),
      words('address', 300),
      words('qualification', 150),
      words('specialty', 150),
      words('bio', 1000, { type: 'textarea', hint: t('bio_hint') }),
    ],
    onSubmit,
  });
  node.querySelector('h2').after(el('p', { class: 'hint' }, t(isAdmin ? 'teacher_profile_hint' : 'profile_hint')), pictureField('photo', teacher.photo));
  return node;
}

// What the school has given this teacher: stages, homeroom and subjects.
export function workList(teacher) {
  const facts = (rows) => el('ul', { class: 'work-list' }, rows.map(([name, value]) => el('li', {}, el('span', {}, name), el('strong', {}, value))));
  const classes = new Map();
  for (const w of teacher.work) {
    const subject = w.subject_km ? nameOf({ name_km: w.subject_km, name_en: w.subject_en }) : t('homeroom');
    classes.set(w.class_name, [...(classes.get(w.class_name) ?? []), subject]);
  }
  return [
    facts([
      [t('staff_code'), teacher.staff_code ?? t('not_set')],
      [t('work_start_date'), teacher.start_date ? day(teacher.start_date) : t('not_set')],
      [t('teacher_stages'), teacher.stages.map(nameOf).join(', ') || t('not_set')],
    ]),
    el('h3', {}, t('work_this_year')),
    classes.size ? facts([...classes].map(([name, list]) => [name, list.join(', ')])) : el('p', { class: 'note' }, t('no_work')),
  ];
}
