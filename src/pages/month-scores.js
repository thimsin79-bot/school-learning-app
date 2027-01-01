// One monthly test of a class, all subjects in one table. Three views of the same data:
// entering the scores, the score report, and the ranking. The database calculates.
import { api, apiGet } from '../api.js';
import { app, byId, canLeave, el, errorKey, form, nameOf, num, save, select, t } from '../ui/index.js';
import { print, printRanking } from '../shared/print.js';
import { otherYear, readScore, scoreError, tooHigh } from './scores.js';

export const wide = true;
const VIEWS = ['enter_scores', 'score_report', 'class_ranking'];
let classes = [];
let choice = {}; // { klass, period }: a class id, and "term|month"
let view = VIEWS[0];
let data = null;
let loads = 0; // ignores answers for a choice the user has moved on from

const periodsOf = (klass) => klass.terms.flatMap((x) => x.test_months.map((month) => ({
  key: `${x.id}|${month}`, kind: 'month', term_id: x.id, month, label: `${t(`month_${month}`)}, ${t(`semester_${x.semester}`)}`, term: x })));

// The test of this month, or the last one before it, or the first of the year.
function currentPeriod(periods) {
  const today = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD
  const startOf = ({ term, month }) => {
    const year = Number(term.start_date.slice(0, 4)) + (month < Number(term.start_date.slice(5, 7)) ? 1 : 0);
    return `${year}-${String(month).padStart(2, '0')}-01`;
  };
  return periods.filter((p) => startOf(p) <= today).sort((a, b) => startOf(b).localeCompare(startOf(a)))[0] ?? periods[0];
}

// Used by the main menu.
export function showClass(id) { choice = { klass: id }; }

const path = () => `/classes/${choice.klass}/month-scores/${choice.period.replace('|', '/')}`;

export async function load() {
  loads += 1;
  const mine = loads;
  // A class without a subject for numbers (kindergarten) is not listed.
  const found = (await apiGet('/scores/classes')).filter((c) => c.subjects.length);
  if (mine !== loads) return;
  classes = found;
  const klass = byId(classes, choice.klass) ?? classes[0];
  const periods = klass ? periodsOf(klass) : [];
  choice = { klass: klass?.id, period: (periods.find((p) => p.key === choice.period) ?? currentPeriod(periods))?.key };
  const answer = choice.period ? await apiGet(path()) : null;
  if (mine === loads) data = answer;
}

// --- One box --------------------------------------------------------------------
// A box holds a score, or one letter for absent or exempt, in Khmer or English.
const LETTERS = { absent: ['អ', 'a'], exempt: ['ល', 'e'] };
const letterOf = (status) => LETTERS[status][app.lang === 'en' ? 1 : 0].toUpperCase();
const statusOf = (text) => Object.keys(LETTERS).find((k) => LETTERS[k].includes(text.trim().toLowerCase())) ?? 'scored';
const boxText = (s) => (!s ? '' : s.status !== 'scored' ? letterOf(s.status) : s.score === null ? '' : String(s.score));
const fieldOf = (key) => `score-${key}`; // key: "student|subject"

const subjectHead = (s) => el('th', { scope: 'col' }, nameOf(s), s.max_score !== 10 && el('small', {}, ` / ${num(s.max_score)}`));
const studentHead = (s) => el('th', { scope: 'row', id: `name-${s.id}` }, el('strong', {}, nameOf(s)), el('small', {}, s.student_code));
const none = (words = '–') => el('span', { class: 'none' }, words);

function lookups() {
  const scores = new Map(data.scores.map((s) => [`${s.student_id}|${s.subject_id}`, s]));
  const results = new Map((data.results ?? []).map((r) => [r.student_id, r]));
  const isFilled = (s) => s && (s.score !== null || s.status !== 'scored');
  return {
    scoreOf: (student, subject) => scores.get(`${student.id}|${subject.id}`),
    resultOf: (student) => results.get(student.id),
    filled: data.scores.filter((s) => isFilled(s) && byId(data.students, s.student_id)).length,
    // On 10 for every subject, like the printed list. Only for who has all the subjects.
    total(student) {
      if (!data.sees_drafts) return null;
      const own = data.subjects.map((x) => [x, scores.get(`${student.id}|${x.id}`)]).filter(([, s]) => isFilled(s));
      return own.length ? own.reduce((sum, [x, s]) => sum + (s.score ?? 0) * 10 / x.max_score, 0).toFixed(2) : null;
    },
  };
}

// --- Entering ---------------------------------------------------------------------
// Enter and the arrows up and down move in the same subject, as in a spreadsheet.
function moveBox(event) {
  const step = { Enter: 1, ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (!step) return;
  event.preventDefault();
  const boxes = [...event.target.form.querySelectorAll('input[data-subject]')].filter((x) => x.dataset.subject === event.target.dataset.subject);
  boxes[boxes.indexOf(event.target) + step]?.select();
}

function drawEnter(panel, title, { scoreOf, filled }) {
  const canEdit = data.subjects.some((s) => s.can_edit);
  const boxes = data.students.flatMap((student) => data.subjects.filter((s) => s.can_edit)
    .map((subject) => ({ key: `${student.id}|${subject.id}`, student, subject, old: scoreOf(student, subject) })));
  const cell = (student, subject) => {
    const key = `${student.id}|${subject.id}`;
    const score = scoreOf(student, subject);
    if (!subject.can_edit) return el('td', {}, boxText(score) ? num(boxText(score)) : none());
    return el('td', { 'data-field': fieldOf(key) }, el('input', {
      type: 'text', id: `f-${fieldOf(key)}`, name: fieldOf(key), inputmode: 'text', autocomplete: 'off', maxlength: 6,
      'aria-label': `${nameOf(student)}, ${nameOf(subject)}`, value: boxText(score), 'data-subject': subject.id, onkeydown: moveBox }));
  };
  const table = el('div', { class: 'averages month-grid', tabindex: '0', role: 'region', 'aria-label': title }, el('table', {},
    el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, t('student')), data.subjects.map(subjectHead))),
    el('tbody', {}, data.students.map((s) => el('tr', {}, studentHead(s), data.subjects.map((x) => cell(s, x)))))));
  const words = [el('p', { class: 'note' }, `${t('entered')} ${num(filled)}/${num(data.students.length * data.subjects.length)}. `,
    t(data.locked ? 'locked_hint' : canEdit ? 'month_enter_hint' : 'view_only_hint'))];
  if (!canEdit) {
    panel.append(...words, table);
    return;
  }
  const check = (max) => (value) => (statusOf(value) === 'scored' ? scoreError(value, max) : null);
  panel.append(form({
    key: `month-scores:${path()}`,
    title,
    body: [...words, table, data.locked && el('div', { class: 'field reason', 'data-field': 'reason' }, el('label', { for: 'f-reason' }, t('reason')),
      el('input', { type: 'text', id: 'f-reason', name: 'reason', maxlength: 200, autocomplete: 'off' }))],
    fields: [...boxes.map(({ key, subject }) => ({ name: fieldOf(key), check: check(subject.max_score), live: tooHigh(subject.max_score) })),
      data.locked && { name: 'reason', required: true }],
    rowField: fieldOf,
    // Someone else was faster: show their score, and keep what was typed here.
    onRefused: (code) => { if (code === 'score_conflict') app.refresh(); },
    onSubmit: (values) => save(async () => {
      const changed = boxes.map(({ key, student, subject, old }) => {
        const text = values[fieldOf(key)];
        const status = statusOf(text);
        return { student_id: student.id, subject_id: subject.id, status, score: status === 'scored' ? readScore(text, subject.max_score) : null, seen: old?.seen ?? null };
      }).filter((r, i) => r.score !== (boxes[i].old?.score ?? null) || r.status !== (boxes[i].old?.status ?? 'scored'));
      if (changed.length) await api('PUT', path(), { scores: changed, reason: values.reason });
    }),
  }));
}

// --- Report and ranking -------------------------------------------------------------
function printButton(label, work) {
  return el('div', { class: 'print-bar' }, el('button', { type: 'button', class: 'plain', id: 'print-month', onclick: async (event) => {
    const node = event.currentTarget;
    node.disabled = true;
    try {
      await work();
      node.disabled = false;
    } catch (err) {
      app.notice = { key: errorKey(err), error: true };
      app.redraw();
    }
  } }, t(label)));
}
const statusLine = () => el('div', { class: 'status-bar' },
  el('span', { class: `tag ${{ published: 'new', locked: 'update' }[data.status] ?? ''}` }, t(`status_${data.status}`)),
  app.notice?.error && el('p', { class: 'result error', role: 'status' }, t(app.notice.key)));

const averageOf = (r) => (r?.average ? el('strong', {}, num(r.average)) : none(r?.missing ? `${t('missing')} ${num(r.missing)}` : undefined));
const rankOf = (r) => (r?.rank ? el('strong', {}, num(r.rank)) : none());
const sexOf = (s) => (s.sex ? t(s.sex === 'M' ? 'male' : 'female') : none());

function drawReport(panel, title, klass, period, { scoreOf, resultOf, total }) {
  const cell = (s) => {
    if (!s || (s.score === null && s.status === 'scored')) return none();
    return s.status === 'scored' ? num(s.score) : none(t(`score_${s.status}`));
  };
  const ends = data.results ? [
    [t('month_average'), (s) => averageOf(resultOf(s))],
    [t('rank'), (s) => rankOf(resultOf(s))],
    [t('grade'), (s) => (resultOf(s)?.grade ? el('span', {}, resultOf(s).grade) : none())],
  ] : [];
  panel.append(el('h2', {}, title), statusLine(),
    el('p', { class: 'note' }, t(!data.results ? 'report_own_subjects' : data.absent_counts ? 'average_hint' : 'average_hint_absent_out')),
    el('div', { class: 'averages month-grid', tabindex: '0', role: 'region', 'aria-label': title }, el('table', {},
      el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, t('student')), el('th', { scope: 'col' }, t('sex')), data.subjects.map(subjectHead),
        data.sees_drafts && el('th', { scope: 'col' }, t('total_score')), ends.map(([label]) => el('th', { scope: 'col' }, label)))),
      el('tbody', {}, data.students.map((s) => el('tr', {}, studentHead(s), el('td', {}, sexOf(s)),
        data.subjects.map((x) => el('td', {}, cell(scoreOf(s, x)))),
        data.sees_drafts && el('td', {}, total(s) === null ? none() : num(total(s))), ends.map(([, draw]) => el('td', {}, draw(s)))))))));
  if (data.sees_drafts) {
    panel.append(printButton('print_list', () => print('list', { klass, period, status: data.status, students: data.students, parts: [], ends }, data.students)));
  }
}

function drawRanking(panel, title, klass, period, { resultOf, total }) {
  panel.append(el('h2', {}, title));
  if (!data.results) {
    panel.append(el('p', { class: 'note' }, t('ranking_not_yet')));
    return;
  }
  const missing = data.students.reduce((sum, s) => sum + (resultOf(s)?.missing ?? 0), 0);
  panel.append(statusLine());
  if (missing) {
    // An empty score is not 0, so nobody has a place until all are there.
    panel.append(el('p', { class: 'note' }, `${t('ranking_missing')} ${num(missing)}`));
    return;
  }
  const rows = data.students.map((s) => ({ ...s, result: resultOf(s), total: total(s) }))
    .sort((a, b) => (a.result?.rank ?? Infinity) - (b.result?.rank ?? Infinity) || 0);
  panel.append(el('p', { class: 'note' }, t('ranking_hint')),
    el('div', { class: 'averages ranking', tabindex: '0', role: 'region', 'aria-label': title }, el('table', {},
      el('thead', {}, el('tr', {}, ['rank', 'student', 'sex', data.sees_drafts && 'total_score', 'month_average', 'grade'].filter(Boolean).map((k) => el('th', { scope: 'col' }, t(k))))),
      el('tbody', {}, rows.map((s) => el('tr', {}, el('td', {}, rankOf(s.result)), studentHead(s), el('td', {}, sexOf(s)),
        data.sees_drafts && el('td', {}, s.total === null ? none() : num(s.total)), el('td', {}, averageOf(s.result)), el('td', {}, s.result?.grade ?? none())))))),
    data.sees_drafts ? printButton('print_ranking', () => printRanking(klass, period, data.status, rows)) : '');
}

export function render(left, panel) {
  const klass = byId(classes, choice.klass);
  left.append(el('div', { class: 'register-head' }, el('h2', {}, t('month_scores'))));
  const stop = (key) => {
    left.append(el('p', { class: 'note' }, t(key)));
    panel.hidden = true;
  };
  if (!klass || otherYear()) { stop(otherYear() ? 'current_year_only' : 'no_score_classes'); return; }
  const change = (next) => {
    if (!canLeave()) { app.redraw(); return; }
    choice = { ...choice, ...next };
    app.notice = null;
    app.refresh();
  };
  const periods = periodsOf(klass);
  const chooser = (id, label, options, key) => el('div', { class: 'field' }, el('label', { for: id }, t(label)),
    select({ id, onchange: (e) => change({ [key]: e.target.value }) }, options, choice[key]));
  left.append(el('div', { class: 'choosers' },
    chooser('month-class', 'class', classes.map((c) => [c.id, c.name]), 'klass'),
    periods.length > 0 && chooser('month-period', 'month', periods.map((p) => [p.key, p.label]), 'period')));
  if (!periods.length) { stop('no_months_year'); return; }
  if (!data?.students.length) { stop('no_class_students'); return; }
  if (!data.subjects.length) { stop('no_score_classes'); return; }
  left.append(el('div', { class: 'views', role: 'group', 'aria-label': t('month_scores') }, VIEWS.map((name) => el('button', {
    type: 'button', id: `view-${name}`, 'aria-pressed': String(name === view),
    onclick: () => {
      if (name === view || !canLeave()) return;
      view = name;
      app.notice = null;
      app.redraw();
      document.getElementById(`view-${name}`).focus({ preventScroll: true });
    } }, t(name)))));
  const period = periods.find((p) => p.key === choice.period);
  const title = `${t(view)}: ${klass.name}, ${period.label}`;
  const found = lookups();
  if (view === 'enter_scores') drawEnter(panel, title, found);
  else if (view === 'score_report') drawReport(panel, title, klass, period, found);
  else drawRanking(panel, title, klass, period, found);
}
