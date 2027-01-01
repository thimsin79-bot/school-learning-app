// Timetable: the admin sets the days and hours and fills the week of each class;
// teachers read the weeks of their classes and their own.
import { api, apiGet } from '../api.js';
import { app, button, byId, canLeave, el, form, nameOf, num, pick, save, select, t } from '../ui/index.js';
import { DAYS, dayName, entryAt, hoursOf, ownWeek, subjectBox, weekTable } from '../shared/week.js';
import { printWeek } from '../shared/print.js';
import { otherYear } from './scores.js';

export const wide = true;
const ROWS = 12; // periods a stage can have
let classes = [];
let choice = null; // a class id, or 'mine' for the own week of a teacher
let week = null; // the chosen class: { weekdays, periods, entries, subjects, conflicts, can_edit }
let mine = [];
let settings = [];
let stage = null; // the stage whose days and hours are open, admin only
let loads = 0; // ignores answers for a choice the user has moved on from

const isAdmin = () => Boolean(app.setup.stages);

// Used by the main menu.
export function showClass(id) { choice = id; stage = null; }

export async function load() {
  loads += 1;
  const turn = loads;
  const [found, own, times] = await Promise.all([apiGet('/scores/classes'), isAdmin() ? [] : apiGet('/timetable/mine'), isAdmin() ? apiGet('/timetable/settings') : []]);
  if (turn !== loads) return;
  classes = found;
  if (!byId(classes, choice)) choice = isAdmin() ? classes[0]?.id ?? null : 'mine';
  const answer = byId(classes, choice) ? await apiGet(`/classes/${choice}/timetable`) : null;
  if (turn !== loads) return;
  mine = own;
  settings = times;
  week = answer;
}

export function render(left, panel) {
  panel.hidden = true;
  left.append(el('div', { class: 'register-head' }, el('h2', {}, t('timetable'))));
  if (otherYear()) {
    left.append(el('p', { class: 'note' }, t('current_year_only')));
    return;
  }
  const go = (change) => {
    if (!canLeave()) { app.redraw(); return; }
    change();
    app.notice = null;
    app.refresh();
  };
  const options = [...(isAdmin() ? [] : [['mine', t('my_week')]]), ...classes.map((c) => [c.id, c.name])];
  left.append(el('div', { class: 'week-tools' },
    options.length > 0 && el('div', { class: 'field' }, el('label', { for: 'week-class' }, t('class')),
      select({ id: 'week-class', onchange: (e) => go(() => { choice = e.target.value; stage = null; }) }, options, choice)),
    isAdmin() && button('days_and_hours', () => pick(() => { stage = byId(classes, choice)?.stage_code ? stageOf(choice) : app.setup.stages[0].id; }))));
  if (stage) {
    panel.hidden = false;
    settingsForm(panel);
    return;
  }
  if (choice === 'mine') {
    const own = ownWeek(mine);
    if (!mine.length) { left.append(el('p', { class: 'note' }, t('no_own_week'))); return; }
    panel.hidden = false;
    panel.append(el('h2', {}, t('my_week')), el('div', { class: 'week-box' }, weekTable(own.days, own.periods, own.cell)),
      button('print_week', () => printWeek(`${t('timetable')} ${app.user?.name ?? ''}`, '', weekTable(own.days, own.periods, own.cell))));
    return;
  }
  if (!week) { left.append(el('p', { class: 'note' }, t('no_class_yet'))); return; }
  if (!week.weekdays.length || !week.periods.length) {
    left.append(el('p', { class: 'note' }, t(week.can_edit ? 'set_hours_first' : 'no_timetable')));
    return;
  }
  panel.hidden = false;
  if (week.can_edit) weekForm(panel);
  else if (week.entries.length) panel.append(el('h2', {}, `${t('timetable')} ${week.name}`), el('div', { class: 'week-box' }, readTable()));
  else panel.append(el('p', { class: 'note' }, t('no_timetable')));
  if (week.entries.length) panel.append(button('print_week', () => printWeek(`${t('timetable')} ${week.name}`, `${t('year')} ${num(week.year_name)}`, readTable())));
}

const stageOf = (classId) => app.setup.levels.find((l) => l.id === byId(classes, classId).level_id).stage_id;
const readTable = () => weekTable(week.weekdays, week.periods, (d, p) => subjectBox(entryAt(week, d, p)));
const boxName = (d, p) => `week_${d}_${p.id}`;

function weekForm(panel) {
  const clash = (d, p) => week.conflicts.find((c) => c.weekday === d && c.period_id === p.id);
  const options = [['', '–'], ...week.subjects.map((s) => [s.id, nameOf(s)])];
  const counts = el('p', { class: 'week-counts' });
  // How many hours of each subject are placed, beside the hours it should have.
  const count = (node) => {
    const chosen = [...node.querySelectorAll('.week select')].map((s) => s.value);
    counts.replaceChildren(...week.subjects.map((s) => {
      const n = chosen.filter((v) => v === s.id).length;
      return el('span', { class: `tag ${n === s.hours ? 'new' : n > s.hours ? 'late' : ''}` }, `${nameOf(s)} ${num(n)}/${num(s.hours)}`);
    }));
  };
  const table = weekTable(week.weekdays, week.periods, (d, p) => {
    const hit = clash(d, p);
    return [select({ name: boxName(d, p), id: `f-${boxName(d, p)}`, class: hit ? 'clash' : null, 'aria-label': `${dayName(d)} ${hoursOf(p)}`, onchange: () => count(table) }, options, entryAt(week, d, p)?.subject_id),
      hit && el('small', { class: 'clash-note' }, `${hit.teacher_name}: ${t('also_in')} ${hit.other_class}`)];
  });
  count(table);
  panel.append(form({
    key: `week:${week.id}`,
    title: `${t('timetable')} ${week.name}`,
    fields: [],
    body: [el('p', { class: 'hint' }, t('week_hint')), week.conflicts.length > 0 && el('p', { class: 'hint error' }, t('clash_hint')), counts, el('div', { class: 'week-box' }, table)].filter(Boolean),
    onSubmit: (v) => save(async () => {
      const entries = week.weekdays.flatMap((d) => week.periods.filter((p) => v[boxName(d, p)]).map((p) => ({ weekday: d, period_id: p.id, subject_id: v[boxName(d, p)] })));
      await api('PUT', `/classes/${week.id}/timetable`, { entries });
    }),
  }));
}

// Fills the boxes of the form below, so 12 hours need not be typed one by one.
// Nothing is saved before the admin has looked at it and pressed Save.
const LESSON = { KINDERGARTEN: 30, PRIMARY: 40, LOWER_SEC: 50, UPPER_SEC: 50 }; // minutes of a study hour, BUILD-APP.md section 5
function fillTools() {
  const node = () => document.getElementById('panel-form');
  const told = el('p', { class: 'hint', role: 'status' });
  const put = (name, value) => { node().elements[name].value = value; };
  const done = (key, error) => {
    told.className = error ? 'hint error' : 'hint';
    told.textContent = t(key);
    if (!error) node().dispatchEvent(new Event('change', { bubbles: true }));
  };
  const box = (id, label, props) => el('div', { class: 'field' }, el('label', { for: id }, t(label)), el('input', { id, ...props }));
  const number = (id, label, min, max, value) => box(id, label, { type: 'number', min, max, step: 1, inputmode: 'numeric', value: String(value) });
  const fill = () => {
    const read = (id) => document.getElementById(id);
    const boxes = ['fill-first', 'fill-count', 'fill-start', 'fill-length', 'fill-break'].map(read);
    if (boxes.some((b) => !b.value || !b.validity.valid)) { done('err_fill', true); return; }
    const [first, count, , length, pause] = boxes.map((b) => Number(b.value));
    const [h, m] = boxes[2].value.split(':').map(Number);
    const start = (i) => h * 60 + m + i * (length + pause);
    if (first + count - 1 > ROWS || start(count - 1) + length >= 24 * 60) { done('err_fill', true); return; }
    const clock = (n) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
    for (let i = 0; i < count; i += 1) {
      put(`from_${first - 1 + i}`, clock(start(i)));
      put(`to_${first - 1 + i}`, clock(start(i) + length));
    }
    done('filled_check');
  };
  const others = settings.filter((s) => s.stage_id !== stage && s.periods.length);
  const copy = () => {
    const from = settings.find((s) => s.stage_id === document.getElementById('copy-stage').value);
    for (const d of DAYS) node().elements[`day_${d}`].checked = from.weekdays.includes(d);
    for (let i = 0; i < ROWS; i += 1) {
      put(`from_${i}`, from.periods[i]?.starts_at ?? '');
      put(`to_${i}`, from.periods[i]?.ends_at ?? '');
    }
    done('filled_check');
  };
  return el('section', { class: 'fill-tools' }, el('h3', {}, t('fill_hours')), el('p', { class: 'hint' }, t('fill_hint')),
    el('div', { class: 'fill-row' }, number('fill-first', 'fill_first', 1, ROWS, 1), number('fill-count', 'fill_count', 1, ROWS, 4),
      box('fill-start', 'fill_start', { type: 'time' }), number('fill-length', 'fill_length', 10, 180, LESSON[byId(app.setup.stages, stage).code] ?? 50),
      number('fill-break', 'fill_break', 0, 120, 0), button('fill_button', fill)),
    others.length > 0 && el('div', { class: 'fill-row' }, el('div', { class: 'field' }, el('label', { for: 'copy-stage' }, t('copy_from')),
      select({ id: 'copy-stage' }, others.map((s) => [s.stage_id, nameOf(byId(app.setup.stages, s.stage_id))]), others[0].stage_id)), button('copy_button', copy)),
    told);
}

function settingsForm(panel) {
  const now = settings.find((s) => s.stage_id === stage);
  const pair = (v, n, other) => (!v && other ? 'err_required' : null);
  panel.append(
    el('div', { class: 'field' }, el('label', { for: 'hours-stage' }, t('stage')),
      select({ id: 'hours-stage', onchange: (e) => {
        if (canLeave()) { stage = e.target.value; app.notice = null; }
        app.redraw();
      } }, app.setup.stages.map((s) => [s.id, nameOf(s)]), stage)),
    fillTools(),
    form({
      key: `hours:${stage}`,
      title: t('days_and_hours'),
      fields: [
        { type: 'group', name: 'weekdays', label: t('school_days'), fields: DAYS.map((d) => ({ name: `day_${d}`, label: dayName(d), type: 'checkbox', value: now.weekdays.includes(d) })) },
        ...Array.from({ length: ROWS }, (_, i) => ({ type: 'group', label: `${t('hour')} ${num(i + 1)}`, fields: [
          { name: `from_${i}`, label: t('hour_from'), type: 'time', value: now.periods[i]?.starts_at, checkEmpty: true, check: (v, all) => pair(v, i, all[`to_${i}`]) },
          { name: `to_${i}`, label: t('hour_to'), type: 'time', value: now.periods[i]?.ends_at, checkEmpty: true,
            check: (v, all) => pair(v, i, all[`from_${i}`]) ?? (v && v <= all[`from_${i}`] ? 'err_time_order' : null) },
        ] })),
      ],
      onSubmit: (v) => save(() => api('PUT', `/timetable/settings/${stage}`, {
        weekdays: DAYS.filter((d) => v[`day_${d}`] === 'on'),
        periods: Array.from({ length: ROWS }, (_, i) => ({ id: now.periods[i]?.id ?? null, starts_at: v[`from_${i}`], ends_at: v[`to_${i}`] })).filter((p) => p.starts_at),
      }).then(() => {})),
    }),
    button('back_to_week', () => pick(() => { stage = null; })));
}
