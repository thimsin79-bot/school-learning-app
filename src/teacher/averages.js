// Averages of a class for the homeroom teacher: a semester, or the whole year.
// The database calculates; this page only shows the answer.
import { apiGet } from '../api.js';
import { app, byId, el, nameOf, num, select, t } from '../admin/ui.js';

export const wide = true;
let classes = [];
let choice = {}; // { klass, term }: a class id, and a term id or 'year'
let rows = [];
let loads = 0; // ignores answers for a choice the user has moved on from

export async function load() {
  loads += 1;
  const mine = loads;
  const found = (await apiGet('/scores/classes')).filter((c) => c.can_average && c.subjects.length);
  if (mine !== loads) return;
  classes = found;
  const klass = byId(classes, choice.klass) ?? classes[0];
  const terms = klass?.terms ?? [];
  const today = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD
  const now = terms.find((x) => x.start_date <= today && today <= x.end_date) ?? terms[0];
  choice = { klass: klass?.id, term: choice.term === 'year' ? 'year' : (byId(terms, choice.term) ?? now)?.id };
  const answer = klass && terms.length ? await apiGet(`/classes/${klass.id}/averages`) : [];
  if (mine === loads) rows = answer;
}

// The columns of the chosen semester or year: [heading, cell of a student].
function columns(klass) {
  // An average, or why there is none yet.
  const cell = (average, missing) => (average ? el('strong', {}, num(average))
    : el('span', { class: 'none' }, missing ? `${t('missing')} ${num(missing)}` : '–'));
  if (choice.term === 'year') {
    return [
      ...klass.terms.map((x) => [t(`semester_${x.semester}`), (r) => cell(r.terms[x.id]?.average, r.terms[x.id]?.missing)]),
      [t('year_average'), (r) => cell(r.year)],
      [t('result'), (r) => (r.pass === null ? cell(null) : el('span', {}, t(r.pass ? 'pass' : 'fail')))],
    ];
  }
  const term = byId(klass.terms, choice.term);
  const period = (key) => (r) => cell(r.terms[term.id]?.periods[key]?.average, r.terms[term.id]?.periods[key]?.missing);
  return [
    ...term.test_months.map((m) => [t(`month_${m}`), period(m)]),
    [t('monthly_average'), (r) => cell(r.terms[term.id]?.monthly)],
    [t('semester_exam'), period('exam')],
    [t('semester_average'), (r) => cell(r.terms[term.id]?.average)],
  ];
}

export function render(left, panel) {
  panel.hidden = true;
  const klass = byId(classes, choice.klass);
  left.append(el('div', { class: 'register-head' }, el('h2', {}, t('averages'))));
  if (!klass) {
    left.append(el('p', { class: 'note' }, t('no_average_classes')));
    return;
  }
  const chooser = (id, label, options, key) => el('div', { class: 'field' }, el('label', { for: id }, t(label)),
    select({ id, onchange: (e) => { choice = { ...choice, [key]: e.target.value }; app.refresh(); } }, options, choice[key]));
  left.append(el('div', { class: 'choosers' },
    chooser('average-class', 'class', classes.map((c) => [c.id, c.name]), 'klass'),
    klass.terms.length > 0 && chooser('average-term', 'period', [...klass.terms.map((x) => [x.id, t(`semester_${x.semester}`)]), ['year', t('whole_year')]], 'term')));
  if (!rows.length) {
    left.append(el('p', { class: 'note' }, t(klass.terms.length ? 'no_class_students' : 'no_semesters')));
    return;
  }
  panel.hidden = false;
  const heads = columns(klass);
  const name = choice.term === 'year' ? t('whole_year') : t(`semester_${byId(klass.terms, choice.term).semester}`);
  const noMonths = choice.term !== 'year' && !byId(klass.terms, choice.term).test_months.length;
  panel.append(el('h2', {}, `${klass.name}, ${name}`),
    el('p', { class: 'note' }, t(noMonths ? 'no_test_months' : 'average_hint')),
    // The table is wider than a phone; only the table scrolls sideways.
    el('div', { class: 'averages', tabindex: '0', role: 'region', 'aria-label': t('averages') }, el('table', {},
      el('thead', {}, el('tr', {}, [t('student'), ...heads.map(([label]) => label)].map((label) => el('th', { scope: 'col' }, label)))),
      el('tbody', {}, rows.map((r) => el('tr', {},
        el('th', { scope: 'row' }, el('strong', {}, nameOf(r)), el('small', {}, r.student_code)),
        heads.map(([, draw]) => el('td', {}, draw(r)))))))));
}
