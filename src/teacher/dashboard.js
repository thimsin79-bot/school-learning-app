// Dashboard of a teacher: the hours of today, and what is still to do in the own classes.
// Only counted numbers, nothing is estimated.
import { apiGet } from '../api.js';
import { el, day, levelTrackName, nameOf, num, t } from '../admin/ui.js';
import { daysChart, percentOf, tile } from '../dashboard-parts.js';
import { hoursOf } from '../week.js';
import * as assignments from './assignments.js';
import * as attendance from './attendance.js';
import * as scores from './scores.js';
import * as students from './students.js';
import * as timetable from './timetable.js';

export const wide = true;
let data = null;
export async function load() { data = await apiGet('/dashboard/teacher'); }

const sum = (list, value) => list.reduce((n, x) => n + value(x), 0);
const levelOf = (c) => levelTrackName({ name_km: c.level_km, name_en: c.level_en }, { code: c.track_code, name_km: c.track_km, name_en: c.track_en });
const link = (page, open, ...words) => el('a', { href: `#${page}`, onclick: open }, ...words);

const waiting = (c) => sum(c.to_mark, (w) => w.n);
const unfinished = (c) => (c.students ? c.tests.filter((x) => !x.is_done) : []);
const needsAttendance = (c) => data.year.in_year && c.is_homeroom && c.is_school_day && c.marked < c.students;

// Only lines with something to do. A line opens the first class where it is needed.
function todo() {
  const { classes } = data;
  const absent = classes.filter(needsAttendance);
  const tests = classes.filter((c) => unfinished(c).length);
  const work = classes.filter(waiting);
  const lines = [
    [absent.length, 'attendance', 'todo_attendance', () => attendance.showClass(absent[0].id)],
    [sum(tests, (c) => unfinished(c).length), 'scores', 'todo_scores', () => scores.showClass(tests[0].id, unfinished(tests[0])[0].subject_id)],
    [sum(work, waiting), 'assignments', 'todo_mark', () => assignments.showClass(work[0].id, work[0].to_mark[0].subject_id)],
  ].filter(([n]) => n);
  return el('section', { class: 'card' }, el('h3', {}, t('todo')), lines.length
    ? el('ul', { class: 'todo' }, lines.map(([n, page, words, open]) => el('li', {}, link(page, open, el('span', {}, t(words)), el('strong', {}, num(n))))))
    : el('p', { class: 'note' }, t('todo_none')));
}

function todayCard() {
  const { today } = data;
  return el('section', { class: 'card' }, el('h3', {}, t('today_hours')), today.length
    ? el('table', { class: 'plain-table' },
      el('thead', {}, el('tr', {}, ['hour', 'class', 'subject'].map((k) => el('th', { scope: 'col' }, t(k))))),
      el('tbody', {}, today.map((h) => el('tr', {}, el('th', { scope: 'row' }, hoursOf(h)),
        el('td', {}, link('timetable', () => timetable.showClass(h.class_id), h.class_name)), el('td', {}, nameOf(h))))))
    : el('p', { class: 'note' }, t('no_hours_today')));
}

function classTable() {
  const { classes, year } = data;
  const taken = (c) => {
    if (!c.is_homeroom || !c.students || !year.in_year) return '–';
    const words = !c.marked ? t('not_marked') : c.marked < c.students ? `${t('marked')} ${num(c.marked)}/${num(c.students)}` : `${t('came')} ${num(c.came)}/${num(c.students)}`;
    return link('attendance', () => attendance.showClass(c.id), words);
  };
  const tested = (c) => (c.tests.length && c.students
    ? link('scores', () => scores.showClass(c.id, unfinished(c)[0]?.subject_id), `${num(c.tests.length - unfinished(c).length)}/${num(c.tests.length)}`) : '–');
  const work = (c) => (waiting(c) ? link('assignments', () => assignments.showClass(c.id, c.to_mark[0].subject_id), num(waiting(c))) : num(0));
  const heads = ['class', 'level', 'students', 'attendance_today', year.test_month && 'my_subjects_done', 'homework_to_mark'].filter(Boolean);
  return el('section', { class: 'card whole' }, el('h3', {}, t('my_classes')),
    year.test_month && el('p', { class: 'hint' }, `${t('my_subjects_hint')} ${t(`month_${year.test_month}`)}`),
    el('div', { class: 'scroll' }, el('table', { class: 'plain-table' },
      el('thead', {}, el('tr', {}, heads.map((k) => el('th', { scope: 'col' }, t(k))))),
      el('tbody', {}, classes.map((c) => el('tr', {},
        el('th', { scope: 'row' }, link('students', () => students.showClass(c.id), c.name), c.is_homeroom && ` (${t('is_homeroom')})`),
        el('td', {}, levelOf(c)), el('td', {}, num(c.students)), el('td', {}, taken(c)),
        year.test_month && el('td', {}, tested(c)), el('td', {}, work(c))))))));
}

export function render(left, panel) {
  panel.hidden = true;
  left.append(el('div', { class: 'register-head' }, el('h2', {}, t('dashboard'))));
  const { year, classes } = data;
  if (year) left.append(el('p', { class: 'note' }, `${day(year.today)}, ${t('year')} ${num(year.name)}`));
  if (!year || !classes.length) {
    left.append(el('p', { class: 'note' }, t('no_classes_teacher')));
    return;
  }
  const own = classes.filter((c) => c.is_homeroom);
  const marked = sum(own, (c) => c.marked);
  const came = sum(own, (c) => c.came);
  const girls = sum(classes, (c) => c.girls);
  left.append(el('div', { class: 'tiles-row' },
    tile('home', 'my_classes', num(classes.length)),
    tile('students', 'students', num(sum(classes, (c) => c.students)), girls > 0 && `${t('female')} ${num(girls)}`),
    tile('timetable', 'hours_today', num(data.today.length), null, () => timetable.showClass('mine')),
    own.length > 0 && tile('attendance', 'attendance_today', marked && year.in_year ? percentOf(came, marked) : '–',
      !year.in_year ? t('not_in_year') : marked ? `${t('came')} ${num(came)}/${num(marked)}` : t('not_marked'), () => attendance.showClass(own[0].id)),
    tile('assignments', 'homework_to_mark', num(sum(classes, waiting)))),
  el('div', { class: 'cards' }, todo(), todayCard(), own.length > 0 && daysChart(data.days), classTable()));
}
