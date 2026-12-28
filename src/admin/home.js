// Main menu: every function of the school, by grade level. A link opens the page
// with that level (or its first class) already chosen.
import { apiGet } from '../api.js';
import * as attendance from '../teacher/attendance.js';
import * as results from '../teacher/results.js';
import * as scores from '../teacher/scores.js';
import * as classPage from './classes.js';
import * as lessons from './lessons.js';
import * as students from './students.js';
import * as subjects from './subjects.js';
import { app, byId, el, levelTracks, nameOf, num, people, t } from './ui.js';

export const needsYear = true;
export const wide = true;
let classes = [];
let scored = []; // classes of the current year that have subjects with number scores

export async function load() {
  [classes, scored] = await Promise.all([apiGet(`/years/${app.yearId}/classes`), apiGet('/scores/classes')]);
  scored = scored.filter((c) => c.subjects.length);
}

const link = (page, open) => (open
  ? el('a', { href: `#${page}`, onclick: open }, t(page))
  : el('span', { class: 'off' }, t(page)));

function levelRow({ value, label, level }) {
  const own = classes.filter((c) => `${c.level_id}|${c.track_id}` === value);
  const first = (list) => own.find((c) => byId(list, c.id))?.id;
  const current = byId(app.setup.years, app.yearId).is_current;
  const count = own.reduce((sum, c) => sum + Number(c.students), 0);
  const withClass = (page, id) => id && (() => page.showClass(id));
  return el('li', {},
    el('div', { class: 'grade' }, el('strong', {}, label),
      el('small', {}, own.length ? `${t('classes')} ${num(own.length)}, ${people(count)}` : t('level_no_class'))),
    el('div', { class: 'functions' },
      link('students', own.length > 0 && (() => students.showLevel(value))),
      link('classes', () => classPage.showLevel(value)),
      link('subjects', () => subjects.showLevel(value)),
      link('lessons', () => lessons.showLevel(value)),
      link('attendance', withClass(attendance, current && own[0]?.id)),
      // Kindergarten has no number scores yet.
      !level.code.startsWith('K') && [
        link('scores', withClass(scores, first(scored))),
        link('results', withClass(results, first(scored.filter((c) => c.has_results))))]));
}

export function render(left, panel) {
  panel.hidden = true;
  const places = levelTracks();
  left.append(
    el('div', { class: 'register-head' }, el('h2', {}, t('main_menu'))),
    ...app.setup.stages.map((stage) => el('section', { class: 'stage' }, el('h3', {}, nameOf(stage)),
      el('ul', { class: 'grades' }, places.filter((p) => p.level.stage_id === stage.id).map(levelRow)))),
    el('section', { class: 'stage' }, el('h3', {}, t('whole_school')),
      el('div', { class: 'functions' }, link('years', () => {}), link('accounts', () => {}))));
}
