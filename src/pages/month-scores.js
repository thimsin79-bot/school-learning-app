// Scores of a class with all subjects in one table, for a month, a semester or the year.
// Five views of the same data: entering the scores, the report, the list of one student, the
// ranking, and the grades of each subject. The API calculates.
import { api, apiGet } from '../api.js';
import { app, byId, canLeave, el, errorKey, form, levelOfRow, nameOf, num, save, select, t } from '../ui/index.js';
import { print, printStudentScores, printTable } from '../shared/print.js';
import { otherYear, readScore, scoreError, tooHigh } from './scores.js';

export const wide = true;
const VIEWS = ['enter_scores', 'score_report', 'student_scores', 'class_ranking', 'subject_grades'];
const GRADES = ['A', 'B', 'C', 'D', 'E', 'F'];
let classes = [];
let choice = {}; // { klass, period }: a class id, and "term|month", "term|" or "|"
let view = VIEWS[0];
let studentId = null; // in the list of one student
let withRanks = true; // the place in each subject, on the report of the class
let data = null;
let loads = 0; // ignores answers for a choice the user has moved on from

// Entering works on the exam of a semester, so there the semester is named after it.
const periodsOf = (klass) => (klass.terms.length ? [
  ...klass.terms.flatMap((x) => [
    ...x.test_months.map((month) => ({
      key: `${x.id}|${month}`, kind: 'month', term_id: x.id, month, label: `${t(`month_${month}`)}, ${t(`semester_${x.semester}`)}`, term: x })),
    { key: `${x.id}|`, kind: 'semester', term_id: x.id, month: null, term: x,
      label: view === 'enter_scores' ? `${t('semester_exam')}, ${t(`semester_${x.semester}`)}` : t(`semester_${x.semester}`) },
  ]),
  { key: '|', kind: 'year', term_id: null, month: null, label: t('whole_year') },
] : []);

// The test of this month, or the last one before it, or the first of the year.
function currentPeriod(periods) {
  const today = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD
  const startOf = ({ term, month }) => {
    const year = Number(term.start_date.slice(0, 4)) + (month < Number(term.start_date.slice(5, 7)) ? 1 : 0);
    return `${year}-${String(month).padStart(2, '0')}-01`;
  };
  return periods.filter((p) => p.kind === 'month' && startOf(p) <= today).sort((a, b) => startOf(b).localeCompare(startOf(a)))[0] ?? periods[0];
}

// Used by the main menu.
export function showClass(id) { choice = { klass: id }; }

const path = (klass = choice.klass) => `/classes/${klass}/month-scores${choice.period.split('|').filter(Boolean).map((x) => `/${x}`).join('')}`;

export async function load() {
  loads += 1;
  const mine = loads;
  // A class without subjects is not listed.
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

// from: the data of the chosen class, or of another class of the level when all are printed.
function lookups(from) {
  const scores = new Map(from.scores.map((s) => [`${s.student_id}|${s.subject_id}`, s]));
  const results = new Map((from.results ?? []).map((r) => [r.student_id, r]));
  const points = new Map(from.subject_results.map((r) => [`${r.student_id}|${r.subject_id}`, r]));
  const isFilled = (s) => s && (s.score !== null || s.status !== 'scored');
  return {
    scoreOf: (student, subject) => scores.get(`${student.id}|${subject.id}`),
    resultOf: (student) => results.get(student.id),
    pointsOf: (student, subject) => points.get(`${student.id}|${subject.id}`),
    filled: from.scores.filter((s) => isFilled(s) && byId(from.students, s.student_id)).length,
    // On 10 for every subject, like the printed list. Only for who has all the subjects.
    total(student) {
      if (!from.sees_drafts || from.kind !== 'month') return null;
      const own = from.subjects.map((x) => [x, scores.get(`${student.id}|${x.id}`)]).filter(([, s]) => isFilled(s));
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
  if (data.kind === 'year') {
    panel.append(el('p', { class: 'note' }, t('year_no_entry')));
    return;
  }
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
function printButton(label, work, id = 'print-month') {
  return el('div', { class: 'print-bar' }, el('button', { type: 'button', class: 'plain', id, onclick: async (event) => {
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

const gradeMark = (r) => r && el('small', { class: 'grade-mark' }, r.grade);

// A month shows the score that was entered; a semester or year the result on 10.
function scoreText(kind, s, r) {
  if (kind !== 'month') return r ? num(r.points.toFixed(2)) : '';
  if (!s || (s.score === null && s.status === 'scored')) return '';
  return s.status === 'scored' ? num(s.score) : t(`score_${s.status}`);
}
const scoreClass = (kind, s, r) => (r && !r.pass ? 'low' : kind === 'month' && s?.status !== 'scored' ? 'none' : null);

function drawReport(panel, title, klass, period, { scoreOf, pointsOf, resultOf, total }) {
  const cell = (student, subject) => {
    const r = pointsOf(student, subject);
    const text = scoreText(data.kind, scoreOf(student, subject), r);
    if (!text) return none();
    return el('span', { class: scoreClass(data.kind, scoreOf(student, subject), r) }, text, gradeMark(r), withRanks && r?.rank && el('small', { class: 'subject-rank' }, `(${num(r.rank)})`));
  };
  const part = (label, kind, term, month) => {
    const lines = new Map(data.parts.filter((x) => x.kind === kind && x.term_id === term && x.month === month).map((x) => [x.student_id, x]));
    return lines.size > 0 && [label, (s) => averageOf(lines.get(s.id))];
  };
  const parts = {
    month: [],
    semester: [...(period.term?.test_months ?? []).map((m) => part(t(`month_${m}`), 'month', period.term_id, m)),
      part(t('monthly_average'), 'monthly', period.term_id, null), part(t('semester_exam'), 'exam', period.term_id, null)],
    year: klass.terms.map((x) => part(t(`semester_${x.semester}`), 'semester', x.id, null)),
  }[data.kind].filter(Boolean);
  const ends = data.results ? [
    [t(`${data.kind}_average`), (s) => averageOf(resultOf(s))],
    [t('rank'), (s) => rankOf(resultOf(s))],
    [t('grade'), (s) => (resultOf(s)?.grade ? el('span', {}, resultOf(s).grade) : none())],
    data.kind === 'year' && [t('result'), (s) => (typeof resultOf(s)?.pass === 'boolean' ? el('span', {}, t(resultOf(s).pass ? 'pass' : 'fail')) : none())],
  ].filter(Boolean) : [];
  const more = [...parts, ...ends];
  const withTotal = data.sees_drafts && data.kind === 'month';
  panel.append(el('h2', {}, title), statusLine(),
    el('p', { class: 'note' }, t(!data.results ? 'report_own_subjects' : data.absent_counts ? 'average_hint' : 'average_hint_absent_out')),
    data.kind === 'month' ? '' : el('p', { class: 'note' }, t(`${data.kind}_subject_hint`)),
    el('label', { class: 'check' }, el('input', { type: 'checkbox', id: 'with-ranks', checked: withRanks, onchange: (e) => {
      withRanks = e.target.checked;
      app.redraw();
      document.getElementById('with-ranks').focus({ preventScroll: true });
    } }), el('span', {}, t('show_subject_ranks'))),
    el('div', { class: 'averages month-grid', tabindex: '0', role: 'region', 'aria-label': title }, el('table', {},
      el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, t('student')), el('th', { scope: 'col' }, t('sex')),
        data.subjects.map((s) => (data.kind === 'month' ? subjectHead(s) : el('th', { scope: 'col' }, nameOf(s)))),
        withTotal && el('th', { scope: 'col' }, t('total_score')), more.map(([label]) => el('th', { scope: 'col' }, label)))),
      el('tbody', {}, data.students.map((s) => el('tr', {}, studentHead(s), el('td', {}, sexOf(s)),
        data.subjects.map((x) => el('td', {}, cell(s, x))),
        withTotal && el('td', {}, total(s) === null ? none() : num(total(s))), more.map(([, draw]) => el('td', {}, draw(s)))))))));
  if (data.sees_drafts) {
    const list = { klass, period, status: data.status, students: data.students, parts, ends, subjectCell: cell };
    panel.append(printButton('print_list', () => print('list', list, data.students)));
  }
}

// --- One student ------------------------------------------------------------------
// What the list of one student says, for the page and for the paper.
function studentSheet(klass, period, from, found, student) {
  const r = found.resultOf(student);
  const ranked = (from.results ?? []).filter((x) => x.rank).length;
  return {
    klass,
    period,
    student,
    level: levelOfRow(klass),
    status: from.status,
    subjects: from.subjects.map((x) => {
      const score = found.scoreOf(student, x);
      const own = found.pointsOf(student, x);
      return { name: nameOf(x), max: num(from.kind === 'month' ? x.max_score : 10), score: scoreText(from.kind, score, own) || '–', kind: scoreClass(from.kind, score, own),
        grade: own?.grade ?? '–', rank: own?.rank ? `${num(own.rank)}/${num(own.ranked)}` : '–' };
    }),
    facts: [
      from.kind === 'month' && found.total(student) !== null && [t('total_score'), num(found.total(student))],
      from.results && [t(`${from.kind}_average`), r?.average ? num(r.average) : r?.missing ? `${t('missing')} ${num(r.missing)}` : '–'],
      from.results && [t('rank'), r?.rank ? `${num(r.rank)}/${num(ranked)}` : '–'],
      from.results && [t('grade'), r?.grade ?? '–'],
      from.kind === 'year' && typeof r?.pass === 'boolean' && [t('result'), t(r.pass ? 'pass' : 'fail')],
    ].filter(Boolean),
  };
}

function drawStudent(panel, title, klass, period, found) {
  const student = byId(data.students, studentId) ?? data.students[0];
  const sheetOf = (s) => studentSheet(klass, period, data, found, s);
  const sheet = sheetOf(student);
  const level = classes.filter((c) => c.level_id === klass.level_id && c.track_id === klass.track_id);
  // Every class of the level for the same period; one after the other, not to hurry the server.
  async function printLevel() {
    const sheets = [];
    for (const c of level) {
      const other = c.id === klass.id ? data : await apiGet(path(c.id));
      const own = lookups(other);
      if (other.sees_drafts) sheets.push(...other.students.map((s) => studentSheet(c, period, other, own, s)));
    }
    await printStudentScores(sheets, `${levelOfRow(klass)} ${period.label}`);
  }
  panel.append(el('h2', {}, title), statusLine(),
    el('div', { class: 'field student-choice' }, el('label', { for: 'one-student' }, t('student')), select({ id: 'one-student', onchange: (e) => {
      studentId = e.target.value;
      app.redraw();
      document.getElementById('one-student').focus({ preventScroll: true });
    } }, data.students.map((s) => [s.id, `${s.student_code} ${nameOf(s)}`]), student.id)),
    data.kind === 'month' ? '' : el('p', { class: 'note' }, t(`${data.kind}_subject_hint`)),
    el('div', { class: 'averages one-student', tabindex: '0', role: 'region', 'aria-label': title }, el('table', {},
      el('thead', {}, el('tr', {}, ['subject', 'max_score', 'score', 'grade', 'subject_rank'].map((k) => el('th', { scope: 'col' }, t(k))))),
      el('tbody', {}, sheet.subjects.map((x) => el('tr', {}, el('th', { scope: 'row' }, el('strong', {}, x.name)),
        el('td', {}, x.max), el('td', {}, el('span', { class: x.kind }, x.score)), el('td', {}, x.grade), el('td', {}, x.rank)))),
      sheet.facts.length > 0 && el('tfoot', {}, sheet.facts.map(([label, value]) => el('tr', {}, el('th', { scope: 'row' }, label), el('td', { colspan: 4 }, el('strong', {}, value))))))),
    el('p', { class: 'note' }, t('subject_rank_hint')));
  if (!data.sees_drafts) return;
  const name = `${klass.name} ${period.label}`;
  panel.append(
    printButton('print_one_student', () => printStudentScores([sheet], `${name} ${student.student_code} ${nameOf(student)}`), 'print-one'),
    printButton('print_whole_class', () => printStudentScores(data.students.map(sheetOf), name), 'print-class'),
    level.length > 1 ? printButton('print_whole_level', printLevel, 'print-level') : '',
    el('p', { class: 'hint' }, t('save_pdf_hint')));
}

function drawRanking(panel, title, klass, period, { resultOf, total }) {
  panel.append(el('h2', {}, title));
  if (!data.results) {
    panel.append(el('p', { class: 'note' }, t('ranking_not_yet')));
    return;
  }
  const missing = data.students.reduce((sum, s) => sum + (resultOf(s)?.missing ?? 0), 0);
  panel.append(statusLine());
  const noMonths = data.kind === 'semester' && !period.term.test_months.length;
  if (missing || noMonths || !data.students.some((s) => resultOf(s)?.rank)) {
    // An empty score is not 0, so nobody has a place until all are there.
    panel.append(el('p', { class: 'note' }, missing ? `${t('ranking_missing')} ${num(missing)}` : t(noMonths ? 'no_test_months' : 'ranking_none')));
    return;
  }
  const rows = data.students.map((s) => ({ ...s, result: resultOf(s) }))
    .sort((a, b) => (a.result?.rank ?? Infinity) - (b.result?.rank ?? Infinity) || 0);
  const columns = [
    [t('rank'), (s) => rankOf(s.result)],
    [t('sex'), sexOf],
    data.sees_drafts && data.kind === 'month' && [t('total_score'), (s) => (total(s) === null ? none() : num(total(s)))],
    [t(`${data.kind}_average`), (s) => averageOf(s.result)],
    [t('grade'), (s) => s.result?.grade ?? none()],
    data.kind === 'year' && [t('result'), (s) => (typeof s.result?.pass === 'boolean' ? t(s.result.pass ? 'pass' : 'fail') : none())],
  ].filter(Boolean);
  const [place, ...others] = columns;
  panel.append(el('p', { class: 'note' }, t('ranking_hint')),
    el('div', { class: 'averages ranking', tabindex: '0', role: 'region', 'aria-label': title }, el('table', {},
      el('thead', {}, el('tr', {}, [place[0], t('student'), ...others.map(([label]) => label)].map((label) => el('th', { scope: 'col' }, label)))),
      el('tbody', {}, rows.map((s) => el('tr', {}, el('td', {}, place[1](s)), studentHead(s), others.map(([, draw]) => el('td', {}, draw(s)))))))),
    data.sees_drafts ? printButton('print_ranking', () => printTable(t('class_ranking'), klass, period, data.status,
      [[place[0]], [t('student_code')], [t('full_name'), true], ...others.map(([label]) => [label])],
      rows.map((s) => [place[1](s), s.student_code, nameOf(s), ...others.map(([, draw]) => draw(s))]))) : '');
}

// How many students have each grade in each subject.
function drawGrades(panel, title, klass, period) {
  const heads = [t('subject'), ...GRADES, t('average'), t('pass'), t('students_graded')];
  const rows = data.subjects.map((subject) => {
    const own = data.subject_results.filter((r) => r.subject_id === subject.id);
    return [nameOf(subject), ...GRADES.map((g) => num(own.filter((r) => r.grade === g).length)),
      own.length ? num((own.reduce((sum, r) => sum + r.points, 0) / own.length).toFixed(2)) : '–',
      num(own.filter((r) => r.pass).length), `${num(own.length)}/${num(data.students.length)}`];
  });
  panel.append(el('h2', {}, title), statusLine(), el('p', { class: 'note' }, t('subject_grades_hint')),
    el('div', { class: 'averages month-grid', tabindex: '0', role: 'region', 'aria-label': title }, el('table', {},
      el('thead', {}, el('tr', {}, heads.map((label) => el('th', { scope: 'col' }, label)))),
      el('tbody', {}, rows.map(([name, ...cells]) => el('tr', {}, el('th', { scope: 'row' }, el('strong', {}, name)), cells.map((c) => el('td', {}, c))))))),
    printButton('print_subject_grades', () => printTable(t('subject_grades'), klass, period, data.status, heads.map((label, i) => [label, i === 0]), rows)));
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
  const levelOf = (c) => `${c.level_id}|${c.track_id}`;
  const levels = [...new Map(classes.map((c) => [levelOf(c), levelOfRow(c)]))];
  const chooser = (id, label, options, key) => el('div', { class: 'field' }, el('label', { for: id }, t(label)),
    select({ id, onchange: (e) => change({ [key]: e.target.value }) }, options, choice[key]));
  left.append(el('div', { class: 'choosers' },
    el('div', { class: 'field' }, el('label', { for: 'month-level' }, t('level')), select({ id: 'month-level',
      onchange: (e) => change({ klass: classes.find((c) => levelOf(c) === e.target.value).id }) }, levels, levelOf(klass))),
    chooser('month-class', 'class', classes.filter((c) => levelOf(c) === levelOf(klass)).map((c) => [c.id, c.name]), 'klass'),
    periods.length > 0 && chooser('month-period', 'period', periods.map((p) => [p.key, p.label]), 'period')));
  if (!periods.length) { stop('no_semesters'); return; }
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
  const found = lookups(data);
  if (view === 'enter_scores') drawEnter(panel, title, found);
  else if (view === 'score_report') drawReport(panel, title, klass, period, found);
  else if (view === 'student_scores') drawStudent(panel, title, klass, period, found);
  else if (view === 'class_ranking') drawRanking(panel, title, klass, period, found);
  else drawGrades(panel, title, klass, period);
}
