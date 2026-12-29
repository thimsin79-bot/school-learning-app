// Dashboard: the school today at a glance. Only counted numbers, nothing is estimated.
import { apiGet } from '../api.js';
import * as attendance from '../teacher/attendance.js';
import * as students from './students.js';
import { app, button, byId, day, el, levelTrackName, num, t } from './ui.js';

export const needsYear = true;
export const wide = true;
let data = null;
export async function load() { data = await apiGet('/dashboard'); }

const sum = (list, key) => list.reduce((n, x) => n + x[key], 0);
const percent = (part, all) => Math.round((part / all) * 100);
const cameOf = (c) => c.present + c.late;
const markedOf = (c) => cameOf(c) + c.permission + c.absent;
const levelOf = (c) => levelTrackName({ name_km: c.level_km, name_en: c.level_en }, { code: c.track_code, name_km: c.track_km, name_en: c.track_en });

const tile = (page, label, value, note) => el('a', { class: 'tile', href: `#${page}` },
  el('span', {}, t(label)), el('strong', {}, value), el('small', {}, note || ' '));

// What still needs work: only lines with something to do.
function todo() {
  const { classes, year } = data;
  const lines = [
    [!data.has_school_name, 'settings', t('todo_school')],
    [!year.has_terms, 'years', t('todo_terms')],
    [classes.filter((c) => !c.has_homeroom).length, 'classes', t('todo_homeroom')],
    [data.no_class, 'students', t('todo_no_class'), () => students.showClass('none')],
    [data.unlinked, 'accounts', t('todo_unlinked')],
    [year.in_year && classes.filter((c) => c.is_school_day && markedOf(c) < c.students).length, 'attendance', t('todo_attendance')],
    [data.to_mark, 'assignments', t('todo_mark')],
  ].filter(([n]) => n);
  return el('section', { class: 'card' }, el('h3', {}, t('todo')), lines.length
    ? el('ul', { class: 'todo' }, lines.map(([n, page, words, open]) => el('li', {}, el('a', { href: `#${page}`,
      onclick: open && ((e) => { e.preventDefault(); open(); }) }, el('span', {}, words), typeof n === 'number' && el('strong', {}, num(n))))))
    : el('p', { class: 'note' }, t('todo_none')));
}

// Columns: how many of the marked students came, for the last days with attendance.
function daysChart() {
  const { days } = data;
  if (!days.length) return el('section', { class: 'card' }, el('h3', {}, t('came_chart')), el('p', { class: 'note' }, t('no_attendance_yet')));
  const tip = el('p', { class: 'tip', hidden: true });
  const show = (d, column) => {
    tip.replaceChildren(el('strong', {}, `${num(percent(d.came, d.marked))}%`), ` ${day(d.date)}, ${num(d.came)}/${num(d.marked)}`);
    tip.hidden = false;
    const left = column.offsetLeft + column.offsetWidth / 2 - tip.offsetWidth / 2;
    tip.style.left = `${Math.max(0, Math.min(left, column.offsetParent.offsetWidth - tip.offsetWidth))}px`;
  };
  const last = days.at(-1);
  return el('section', { class: 'card' }, el('h3', {}, t('came_chart')), el('p', { class: 'hint' }, t('came_hint')),
    el('div', { class: 'columns', role: 'img', 'aria-label': `${t('came_chart')}: ${day(last.date)} ${num(percent(last.came, last.marked))}%`, onpointerleave: () => { tip.hidden = true; } },
      el('div', { class: 'scale' }, [100, 50, 0].map((n) => el('span', {}, `${num(n)}%`))),
      el('div', { class: 'plot' }, tip, days.map((d) => {
        const value = percent(d.came, d.marked);
        const column = el('div', { class: 'column', onpointerenter: () => show(d, column) },
          d === last && el('b', {}, `${num(value)}%`), el('i', { style: `height: ${value}%` }));
        return column;
      }))),
    el('p', { class: 'ends' }, el('span', {}, day(days[0].date)), days.length > 1 && el('span', {}, day(last.date))),
    el('details', {}, el('summary', {}, t('as_table')), el('table', { class: 'plain-table' },
      el('thead', {}, el('tr', {}, ['day', 'came', 'marked'].map((k) => el('th', { scope: 'col' }, t(k))))),
      el('tbody', {}, [...days].reverse().map((d) => el('tr', {}, el('th', { scope: 'row' }, day(d.date)), el('td', {}, `${num(d.came)} (${num(percent(d.came, d.marked))}%)`), el('td', {}, num(d.marked))))))));
}

function levelBars() {
  const levels = [...new Map(data.classes.map((c) => [`${c.level_id}|${c.track_id}`, c])).entries()]
    .map(([key, c]) => ({ name: levelOf(c), students: sum(data.classes.filter((x) => `${x.level_id}|${x.track_id}` === key), 'students') }));
  const most = Math.max(1, ...levels.map((l) => l.students));
  return el('section', { class: 'card' }, el('h3', {}, t('students_by_level')),
    el('ul', { class: 'bars' }, levels.map((l) => el('li', {}, el('span', {}, l.name),
      el('span', { class: 'track' }, el('i', { style: `width: ${(l.students / most) * 100}%` }), el('b', {}, num(l.students)))))));
}

function classTable() {
  const { classes, year } = data;
  const isTaken = (c) => (!c.students || !year.in_year ? '–'
    : !markedOf(c) ? t('not_marked') : markedOf(c) < c.students ? `${t('marked')} ${num(markedOf(c))}/${num(c.students)}` : `${t('came')} ${num(cameOf(c))}/${num(c.students)}`);
  const heads = ['class', 'level', 'students', 'attendance_today', year.test_month && 'subjects_done', 'homeroom'].filter(Boolean);
  return el('section', { class: 'card whole' }, el('h3', {}, t('classes')),
    year.test_month && el('p', { class: 'hint' }, `${t('subjects_done_hint')} ${t(`month_${year.test_month}`)}`),
    el('div', { class: 'scroll' }, el('table', { class: 'plain-table' },
      el('thead', {}, el('tr', {}, heads.map((k) => el('th', { scope: 'col' }, t(k))))),
      el('tbody', {}, classes.map((c) => el('tr', {},
        el('th', { scope: 'row' }, c.students && year.in_year
          ? el('a', { href: '#attendance', onclick: () => attendance.showClass(c.id) }, c.name) : c.name),
        el('td', {}, levelOf(c)), el('td', {}, num(c.students)), el('td', {}, isTaken(c)),
        year.test_month && el('td', {}, c.has_scores ? num(c.subjects_done) : '–'),
        el('td', {}, t(c.has_homeroom ? 'has_one' : 'missing_one'))))))));
}

export function render(left, panel) {
  panel.hidden = true;
  left.append(el('div', { class: 'register-head' }, el('h2', {}, t('dashboard'))));
  const { year } = data;
  if (!year || !byId(app.setup.years, app.yearId)?.is_current) {
    left.append(el('p', { class: 'note' }, t('current_year_only')));
    return;
  }
  left.append(el('p', { class: 'note' }, `${day(year.today)}, ${t('year')} ${num(year.name)}`));
  const { classes } = data;
  if (!classes.length) {
    left.append(el('p', { class: 'note' }, t('no_classes')), button('add_class', () => { window.location.hash = 'classes'; }), todo());
    return;
  }
  const marked = classes.reduce((n, c) => n + markedOf(c), 0);
  const came = classes.reduce((n, c) => n + cameOf(c), 0);
  const filled = classes.filter((c) => c.students);
  const taken = filled.filter((c) => markedOf(c) >= c.students).length;
  left.append(el('div', { class: 'tiles-row' },
    tile('students', 'students', num(sum(classes, 'students')), sum(classes, 'girls') > 0 && `${t('female')} ${num(sum(classes, 'girls'))}`),
    tile('teachers', 'teachers', num(data.teachers)),
    tile('classes', 'classes', num(classes.length)),
    tile('attendance', 'attendance_today', marked && year.in_year ? `${num(percent(came, marked))}%` : '–',
      !year.in_year ? t('not_in_year') : marked ? `${t('came')} ${num(came)}/${num(marked)}, ${t('classes_taken')} ${num(taken)}/${num(filled.length)}` : t('not_marked')),
    tile('assignments', 'homework_to_mark', num(data.to_mark))),
  el('div', { class: 'cards' }, todo(), daysChart(), levelBars(), classTable()));
}
