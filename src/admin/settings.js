// Settings of the school: what is printed on top of the pages, and the grading rules
// of the chosen year.
import { api, apiGet } from '../api.js';
import { showBrand } from '../brand.js';
import { pictureField } from '../shared/picture.js';
import { app, byId, el, form, num, pick, register, save, t } from '../ui/index.js';

const GRADES = ['a', 'b', 'c', 'd', 'e'].map((g) => `grade_${g}`);
const WORDS = ['word_good', 'word_fairly_good', 'word_medium'];

export const needsYear = true;
export const wide = 'form';
let part = 'school'; // or 'rules'
let school = null;
let rules = null;

export async function load() {
  [school, rules] = await Promise.all([apiGet('/settings/school'), apiGet(`/years/${app.yearId}/rules`)]);
}

function schoolForm() {
  const field = (name, max, more) => ({ name, label: t(name === 'name_km' || name === 'name_en' ? `school_${name}` : name), value: school[name], attrs: { maxlength: max }, ...more });
  const node = form({
    key: 'settings:school',
    title: t('school_info'),
    fields: [field('name_km', 150), field('name_en', 150), field('address', 300), field('phone', 60), field('principal_name', 100, { hint: t('school_info_hint') })],
    onSubmit: (v) => save(async () => {
      await api('PUT', '/settings/school', v);
      showBrand(v); // the top bar changes at once
    }),
  });
  // The profile starts with the logo and the name, as the printed pages do.
  const logo = pictureField('logo', school.logo);
  const names = [school.name_km, school.name_en].filter(Boolean);
  if (names.length) logo.querySelector('.picture-box').after(el('p', { class: 'school-title' }, el('strong', {}, names[0]), names[1] && el('span', {}, names[1])));
  node.querySelector('h2').after(logo);
  return node;
}

function rulesForm() {
  const mark = (v) => (/^\d{1,2}(\.\d{1,2})?$/.test(v) && Number(v) > 0 && Number(v) <= 10 ? null : 'err_bad_mark');
  // Each mark must be lower than the one before it.
  const field = (name, before) => ({ name, label: name.startsWith('grade_') ? name.at(-1).toUpperCase() : t(name), required: true, type: 'number',
    value: String(rules[name]), attrs: { min: 0.01, max: 10, step: 0.01, inputmode: 'decimal' },
    check: (v, all) => mark(v) ?? (before && Number(all[before]) <= Number(v) ? 'err_mark_order' : null) });
  const list = (names) => names.map((name, i) => field(name, names[i - 1]));
  const node = form({
    key: `settings:rules:${app.yearId}`,
    title: `${t('grading_rules')} ${num(byId(app.setup.years, app.yearId).name)}`,
    fields: [
      { ...field('pass_mark'), hint: t('pass_mark_hint') },
      { type: 'group', name: 'marks', label: t('grade_from'), fields: list(GRADES) },
      { type: 'group', name: 'marks', label: t('words_from'), fields: list(WORDS) },
      { name: 'absent_counts', label: t('absent_counts'), type: 'checkbox', value: rules.absent_counts },
    ],
    onSubmit: (v) => save(() => api('PUT', `/years/${app.yearId}/rules`, {
      ...Object.fromEntries(['pass_mark', ...GRADES, ...WORDS].map((name) => [name, Number(v[name])])),
      absent_counts: v.absent_counts === 'on',
    })),
  });
  node.querySelector('h2').after(el('p', { class: rules.locked ? 'hint error' : 'hint', id: 'rules-note' },
    rules.locked ? `${t('rules_are_locked')} ${num(rules.locked)}` : t('rules_hint')));
  node.querySelector('.actions').before(el('p', { class: 'hint' }, t('rules_below')));
  if (rules.locked) {
    for (const input of node.querySelectorAll('input')) input.disabled = true;
    node.querySelector('.actions').remove();
  }
  return node;
}

export function render(left, panel) {
  const item = (name, note) => ({ title: t(name === 'school' ? 'school_info' : 'grading_rules'), note, selected: part === name, onPick: () => pick(() => { part = name; }) });
  left.append(...register({
    title: t('settings'),
    total: '',
    items: [
      item('school', school.name_km || school.name_en || t('not_filled')),
      item('rules', `${t('pass_mark')} ${num(rules.pass_mark)}`),
    ],
  }).filter(Boolean));
  panel.append(part === 'school' ? schoolForm() : rulesForm());
}
