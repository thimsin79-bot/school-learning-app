// The record of students who finished school: the classes of the highest level in the
// chosen year, who finished and when. Nothing else of the student changes.
import { api, apiGet } from '../api.js';
import { printTable } from '../shared/print.js';
import { app, button, byId, canLeave, day, el, form, levelTrackName, nameOf, num, people, remove, save, select, t } from '../ui/index.js';

export const needsYear = true;
export const wide = true;
let students = [];
let classId = null;
const fieldOf = (id) => `done-${id}`;

export async function load() {
  students = await apiGet(`/years/${app.yearId}/graduates`);
  if (!students.some((s) => s.class_id === classId)) classId = students[0]?.class_id ?? null;
}

const result = (s) => (s.average ? `${num(s.average)}${s.pass === null ? '' : `, ${t(s.pass ? 'pass' : 'fail')}`}` : '–');
const placeOf = (c) => levelTrackName(byId(app.setup.levels, c.level_id), byId(app.setup.tracks, c.track_id));

export function render(left, panel) {
  panel.hidden = true;
  const classes = [...new Map(students.map((s) => [s.class_id, s])).values()];
  const own = students.filter((s) => s.class_id === classId);
  const done = own.filter((s) => s.record_id);
  left.append(
    el('div', { class: 'register-head' }, el('h2', {}, t('graduates')), el('span', { class: 'count' }, people(done.length))),
    el('p', { class: 'hint' }, t('graduates_hint')));
  if (!own.length) {
    left.append(el('p', { class: 'note' }, t('no_last_class')));
    return;
  }
  const year = byId(app.setup.years, app.yearId);
  const print = () => printTable(t('graduates_list'), { name: own[0].class_name, year_name: year.name }, { label: '' }, 'published',
    ['number', 'student_code', 'full_name', 'sex', 'birth_date', 'year_average', 'finished_on'].map((key) => [t(key), key === 'full_name']),
    done.map((s, i) => [num(i + 1), s.student_code, nameOf(s), s.sex ? t(s.sex === 'M' ? 'male_short' : 'female_short') : '',
      s.birth_date ? day(s.birth_date) : '', s.average ? num(s.average) : '–', day(s.finished_on)]));
  left.append(el('div', { class: 'tools' },
    select({ 'aria-label': t('class'), onchange: (e) => {
      if (canLeave()) { classId = e.target.value; app.notice = null; }
      app.redraw();
    } }, classes.map((c) => [c.class_id, `${c.class_name} (${placeOf(c)})`]), classId),
    done.length > 0 && button('print_graduates', print)));
  panel.hidden = false;
  panel.append(finishForm(own, year));
}

function finishForm(own, year) {
  const open = own.filter((s) => !s.record_id && !s.placed_in);
  const today = new Date().toLocaleDateString('en-CA');
  const undo = (s) => remove(`${t('undo_finish')}: ${nameOf(s)} (${s.student_code})?`, () => api('DELETE', `/graduates/${s.record_id}`));
  const decision = (s) => {
    if (s.record_id) return [el('span', { class: 'tag new' }, `${t('finished_school')} ${day(s.finished_on)}`), ' ', button('undo_finish', () => undo(s))];
    if (s.placed_in) return el('span', { class: 'tag new' }, `${t('placed_in')} ${s.placed_in}`);
    return el('label', { class: 'check' }, el('input', { type: 'checkbox', name: fieldOf(s.id), 'aria-labelledby': `name-${s.id}` }), el('span', {}, t('finished_school')));
  };
  const node = form({
    key: `graduates:${classId}`,
    title: own[0].class_name,
    serverErrors: { finish_date: ['finished_on'] },
    rowField: fieldOf,
    fields: [
      { name: 'finished_on', type: 'date', required: true, check: (v) => (v < year.start_date || v > today ? 'err_finish_date' : null) },
      ...open.map((s) => ({ name: fieldOf(s.id) })),
    ],
    body: [
      el('div', { class: 'choosers' }, el('div', { class: 'field', 'data-field': 'finished_on' },
        el('label', { for: 'f-finished_on' }, t('finished_on')),
        el('input', { type: 'date', id: 'f-finished_on', name: 'finished_on', min: year.start_date, max: today, value: today < year.end_date ? today : year.end_date }))),
      open.length > 0 && el('div', { class: 'tools' }, button('choose_all_students', () => {
        for (const s of open) node.elements[fieldOf(s.id)].checked = true;
        node.dispatchEvent(new Event('input', { bubbles: true }));
      })),
      el('table', { class: 'scores moves' },
        el('thead', {}, el('tr', {}, ['student', 'year_average', 'decision'].map((k) => el('th', { scope: 'col' }, t(k))))),
        el('tbody', {}, own.map((s) => el('tr', {},
          el('th', { scope: 'row', id: `name-${s.id}` }, el('strong', {}, nameOf(s)), el('small', {}, s.student_code)),
          el('td', { class: 'average' }, result(s)),
          el('td', { class: 'score', 'data-field': fieldOf(s.id) }, decision(s)))))),
    ].filter(Boolean),
    onSubmit: (values) => save(async () => {
      const ids = open.filter((s) => values[fieldOf(s.id)]).map((s) => s.id);
      if (!ids.length) throw Object.assign(new Error('nothing chosen'), { code: 'nothing_decided' });
      return num((await api('POST', `/classes/${classId}/graduates`, { finished_on: values.finished_on, student_ids: ids })).saved);
    }, 'finish_saved'),
  });
  if (!open.length) node.querySelector('button.main').disabled = true;
  return node;
}
