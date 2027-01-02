// Moving the students of a class to the next school year: one level up, or the same level
// again. The old year keeps its classes, scores and results.
import { api, apiGet } from '../api.js';
import { app, button, byId, canLeave, day, el, form, levelTrackName, nameOf, num, save, select, t } from '../ui/index.js';

export const needsYear = true;
export const wide = true;
let classes = []; // of the old year, chosen in the menu
let later = []; // classes of the later year
let choice = {}; // { klass, year }
let level = null; // "levelId|trackId" from the main menu, used once
let found = null; // { next_level_id, students }
let loads = 0; // ignores answers for a choice the user has moved on from

const placeKey = (c) => `${c.level_id}|${c.track_id}`;
const fieldOf = (studentId) => `move-${studentId}`;

// Used by the main menu.
export function showLevel(value) { level = value; }

// The years after the chosen one, the nearest first.
function laterYears() {
  const from = byId(app.setup.years, app.yearId);
  return app.setup.years.filter((y) => y.start_date > from.start_date).sort((a, b) => a.start_date.localeCompare(b.start_date));
}

export async function load() {
  loads += 1;
  const mine = loads;
  const year = byId(laterYears(), choice.year) ?? laterYears()[0];
  const [old, next] = await Promise.all([apiGet(`/years/${app.yearId}/classes`), year ? apiGet(`/years/${year.id}/classes`) : []]);
  const klass = old.find((c) => placeKey(c) === level) ?? byId(old, choice.klass) ?? old[0];
  const answer = klass && year ? await apiGet(`/classes/${klass.id}/promotion/${year.id}`) : null;
  if (mine !== loads) return;
  [classes, later, found, level] = [old, next, answer, null];
  choice = { klass: klass?.id, year: year?.id };
}

// The class most likely meant: 1A goes to 2A, and 1A again to 1A.
function likely(list, name) {
  return (list.find((c) => c.name === name) ?? (list.length === 1 ? list[0] : null))?.id ?? '';
}

export function render(left, panel) {
  panel.hidden = true;
  const change = (next) => {
    if (!canLeave()) { app.redraw(); return; }
    choice = { ...choice, ...next };
    app.notice = null;
    app.refresh();
  };
  const placeOf = (c) => levelTrackName(byId(app.setup.levels, c.level_id), byId(app.setup.tracks, c.track_id));
  const chooser = (id, label, options, value, onPick) => el('div', { class: 'field' }, el('label', { for: id }, t(label)),
    select({ id, onchange: (e) => onPick(e.target.value) }, options, value));
  const years = laterYears();
  left.append(
    el('div', { class: 'register-head' }, el('h2', {}, t('promotion'))),
    el('p', { class: 'hint' }, t('promotion_hint')),
    el('div', { class: 'choosers' },
      chooser('old-year', 'from_year', app.setup.years.map((y) => [y.id, y.name]), app.yearId, (id) => {
        if (!canLeave()) { app.redraw(); return; }
        app.yearId = id;
        app.notice = null;
        app.refresh();
      }),
      classes.length > 0 && chooser('old-class', 'from_class', classes.map((c) => [c.id, `${c.name} (${placeOf(c)})`]), choice.klass, (klass) => change({ klass })),
      years.length > 0 && chooser('new-year', 'to_year', years.map((y) => [y.id, y.name]), choice.year, (year) => change({ year }))));

  const stop = (key, action) => left.append(el('p', { class: 'note' }, t(key)), action ?? '');
  if (!years.length) { stop('no_later_year', button('add_year', () => { window.location.hash = 'years'; })); return; }
  if (!classes.length) { stop('no_classes'); return; }

  const copy = async () => {
    if (!canLeave()) return;
    app.showNotice = null; // not the button of a form: draw again instead
    const ok = await save(async () => num((await api('POST', `/years/${choice.year}/classes`, { from_year_id: app.yearId })).added), 'classes_copied');
    if (!ok) app.redraw();
  };
  if (classes.some((c) => !later.some((x) => x.name === c.name))) {
    left.append(el('div', { class: 'tools copy-classes' }, button('copy_classes', copy), el('p', { class: 'hint' }, t('copy_classes_hint'))));
  }
  const klass = byId(classes, choice.klass);
  if (!found.students.length) {
    if (app.notice) left.append(el('p', { class: 'result', role: 'status' }, t(app.notice.key), ' ', el('strong', {}, app.notice.detail)));
    stop('no_class_students');
    return;
  }
  panel.hidden = false;
  panel.append(moveForm(klass, placeOf));
}

function moveForm(klass, placeOf) {
  const { students, next_level_id: next } = found;
  const up = later.filter((c) => c.level_id === next);
  const same = later.filter((c) => placeKey(c) === placeKey(klass));
  const open = students.filter((s) => !s.placed_in && !s.finished_on);
  const nextName = klass.name.replace(/\d+/, (n) => String(Number(n) + 1));
  const wants = (kind) => (values) => open.some((s) => values[fieldOf(s.id)] === kind);
  const target = (name, label, list, value, kind) => ({ name, label, list, value,
    checkEmpty: true, check: (v, values) => (!v && wants(kind)(values) ? 'err_choose' : null) });
  const targets = [
    next && target('up_class', 'up_to_class', up, likely(up, nextName), 'up'),
    target('again_class', 'again_in_class', same, likely(same, klass.name), 'again'),
  ].filter(Boolean);
  const moves = [['', t('not_decided')], next && ['up', t('move_up')], ['again', t('move_again')]].filter(Boolean);
  const result = (s) => (s.average ? `${num(s.average)}${s.pass === null ? '' : `, ${t(s.pass ? 'pass' : 'fail')}`}` : '–');

  const node = form({
    key: `promotion:${klass.id}:${choice.year}`,
    title: `${klass.name}, ${placeOf(klass)}`,
    fields: [...targets, ...open.map((s) => ({ name: fieldOf(s.id) }))],
    rowField: fieldOf,
    body: [
      el('div', { class: 'choosers' }, targets.map((f) => el('div', { class: 'field', 'data-field': f.name },
        el('label', { for: `f-${f.name}` }, t(f.label)),
        select({ id: `f-${f.name}`, name: f.name }, [['', t(f.list.length ? 'choose' : 'no_class_there')], ...f.list.map((c) => [c.id, `${c.name} (${placeOf(c)})`])], f.value)))),
      !next && el('p', { class: 'hint' }, t('highest_level'), ' ', el('a', { href: '#graduates' }, t('graduates'))),
      next && open.length > 0 && el('div', { class: 'tools' }, button('all_move_up', () => {
        for (const s of open) node.elements[fieldOf(s.id)].value = 'up';
        node.dispatchEvent(new Event('input', { bubbles: true }));
      })),
      el('table', { class: 'scores moves' },
        el('thead', {}, el('tr', {}, ['student', 'year_average', 'decision'].map((k) => el('th', { scope: 'col' }, t(k))))),
        el('tbody', {}, students.map((s) => el('tr', {},
          el('th', { scope: 'row', id: `name-${s.id}` }, el('strong', {}, nameOf(s)), el('small', {}, s.student_code)),
          el('td', { class: 'average' }, result(s)),
          el('td', { class: 'score', 'data-field': fieldOf(s.id) }, s.placed_in || s.finished_on
            ? el('span', { class: 'tag new' }, s.placed_in ? `${t('placed_in')} ${s.placed_in}` : `${t('finished_school')} ${day(s.finished_on)}`)
            : select({ name: fieldOf(s.id), 'aria-labelledby': `name-${s.id}` }, moves, '')))))),
    ],
    onSubmit: (values) => save(async () => {
      const list = open.filter((s) => values[fieldOf(s.id)])
        .map((s) => ({ student_id: s.id, class_id: values[values[fieldOf(s.id)] === 'up' ? 'up_class' : 'again_class'] }));
      if (!list.length) throw Object.assign(new Error('nothing chosen'), { code: 'nothing_decided' });
      return num((await api('POST', `/classes/${klass.id}/promotion`, { year_id: choice.year, moves: list })).saved);
    }, 'promoted'),
  });
  if (!open.length) node.querySelector('button.main').disabled = true;
  return node;
}
