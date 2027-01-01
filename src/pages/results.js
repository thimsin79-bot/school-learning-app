// Results of a class: averages, ranks and grades of a month, a semester or the year.
// The database calculates; this page shows the answer. Admins lock and publish here.
import { api, apiGet } from '../api.js';
import { app, byId, el, errorKey, nameOf, num, save, select, t } from '../ui/index.js';
import { print, printBook, printRecord } from '../shared/print.js';
import { otherYear } from './scores.js';

export const wide = true;
let classes = [];
let choice = {}; // { klass, period }: a class id, and "kind|term|month"
let data = null; // { can_manage, sees_drafts, periods, lines, students }
let loads = 0; // ignores answers for a choice the user has moved on from

const keyOf = (kind, term, month) => [kind, term ?? '', month ?? ''].join('|');
function periodsOf(klass) {
  return [
    ...klass.terms.flatMap((x) => [
      ...x.test_months.map((m) => ({ kind: 'month', term_id: x.id, month: m, label: `${t(`month_${m}`)}, ${t(`semester_${x.semester}`)}` })),
      { kind: 'semester', term_id: x.id, month: null, label: t(`semester_${x.semester}`) },
    ]),
    { kind: 'year', term_id: null, month: null, label: t('whole_year') },
  ].map((p) => ({ ...p, key: keyOf(p.kind, p.term_id, p.month) }));
}

// Used by the main menu.
export function showClass(id) { choice = { klass: id }; }

export async function load() {
  loads += 1;
  const mine = loads;
  const found = (await apiGet('/scores/classes')).filter((c) => c.has_results);
  if (mine !== loads) return;
  classes = found;
  const klass = byId(classes, choice.klass) ?? classes[0];
  if (!klass) { data = null; return; }
  const today = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD
  const now = klass.terms.find((x) => x.start_date <= today && today <= x.end_date) ?? klass.terms[0];
  const known = periodsOf(klass).some((p) => p.key === choice.period);
  choice = { klass: klass.id, period: known ? choice.period : keyOf(now ? 'semester' : 'year', now?.id) };
  // A class without number scores (kindergarten) has no results, only sheets to fill in by hand.
  const [answer, all] = await Promise.all([apiGet(`/classes/${klass.id}/results`), klass.subjects.length ? null : apiGet('/students')]);
  if (mine !== loads) return;
  data = answer;
  if (all) data.students = all.filter((s) => s.class_id === klass.id);
}

const STEPS = { // the buttons of the admin for each status
  draft: [['lock', 'locked', 'main']],
  locked: [['publish_results', 'published', 'main'], ['unlock', 'draft', 'plain']],
  published: [['unpublish', 'locked', 'plain']],
};

function statusBar(klass, period, status) {
  const send = async (next, question) => {
    // eslint-disable-next-line no-alert
    if (question && !window.confirm(t(question))) return;
    app.showNotice = null; // this page has no form; it is drawn again instead
    const ok = await save(() => api('PUT', `/classes/${klass.id}/results`,
      { kind: period.kind, term_id: period.term_id, month: period.month, status: next }), `status_done_${next}`);
    if (!ok) app.redraw();
  };
  return [
    el('div', { class: 'status-bar' },
      el('span', { class: `tag ${status === 'published' ? 'new' : status === 'locked' ? 'update' : ''}` }, t(`status_${status}`)),
      data.can_manage && STEPS[status].map(([label, next, kind]) => el('button', {
        type: 'button', class: kind, id: `do-${label}`, onclick: () => send(next, next === 'published' ? 'publish_confirm' : null),
      }, t(label)))),
    app.notice && el('p', { class: app.notice.error ? 'result error' : 'result', role: 'status' }, t(app.notice.key)),
  ];
}

// The columns of the chosen period, each [heading, cell of a student]: first the parts
// of the average, then the average, rank and grade.
function columns(klass, period) {
  const index = new Map(data.lines.map((l) => [`${l.student_id}|${keyOf(l.kind, l.term_id, l.month)}`, l]));
  const line = (student, kind, term, month) => index.get(`${student.id}|${keyOf(kind, term, month)}`);
  const none = (words = '–') => el('span', { class: 'none' }, words);
  // An average, or why there is none yet.
  const average = (kind, term, month, count = true) => (s) => {
    const l = line(s, kind, term, month);
    if (l?.average) return el('strong', {}, num(l.average));
    return none(count && l?.missing ? `${t('missing')} ${num(l.missing)}` : undefined);
  };
  const own = (draw) => (s) => { const l = line(s, period.kind, period.term_id, period.month); return (l && draw(l)) || none(); };
  // Teachers who see only published lists do not get the parts of an average.
  const has = (kind, term, month) => data.sees_drafts || data.periods.some((p) => keyOf(p.kind, p.term_id, p.month) === keyOf(kind, term, month));
  const term = byId(klass.terms, period.term_id);
  let parts = [];
  if (period.kind === 'semester') {
    parts = [
      ...term.test_months.filter((m) => has('month', term.id, m)).map((m) => [t(`month_${m}`), average('month', term.id, m)]),
      data.sees_drafts && [t('monthly_average'), average('monthly', term.id, null, false)],
      data.sees_drafts && [t('semester_exam'), average('exam', term.id)],
    ];
  } else if (period.kind === 'year') {
    parts = klass.terms.filter((x) => has('semester', x.id)).map((x) => [t(`semester_${x.semester}`), average('semester', x.id)]);
  }
  const ends = [
    [t(`${period.kind}_average`), average(period.kind, period.term_id, period.month, period.kind === 'month')],
    [t('rank'), own((l) => l.rank && el('strong', {}, num(l.rank)))],
    [t('grade'), own((l) => l.grade)],
    period.kind === 'year' && [t('result'), own((l) => l.pass !== null && t(l.pass ? 'pass' : 'fail'))],
  ].filter(Boolean);
  return { parts: parts.filter(Boolean), ends };
}

// For the admin and the homeroom teacher: PDF through the print window of the browser.
function printBar(list, kinds = ['cards', 'list', 'book', 'record']) {
  const chosen = select({ id: 'print-student' }, [['', t('all_students')], ...list.students.map((s) => [s.id, `${s.student_code} ${nameOf(s)}`])]);
  const make = (label, kind) => el('button', { type: 'button', class: 'plain', id: `print-${kind}`, onclick: async (event) => {
    const node = event.currentTarget;
    node.disabled = true;
    try {
      const only = list.students.filter((s) => !chosen.value || s.id === chosen.value);
      if (kind === 'book') await printBook(list.klass, list.period, data, only);
      else if (kind === 'record') await printRecord(list.klass, data, only);
      else await print(kind, list, only);
      node.disabled = false;
    } catch (err) {
      app.notice = { key: errorKey(err), error: true };
      app.redraw();
    }
  } }, t(label));
  return el('div', { class: 'print-bar' },
    el('div', { class: 'field' }, el('label', { for: 'print-student' }, t('student')), chosen),
    kinds.map((kind) => make(`print_${kind}`, kind)),
    el('p', { class: 'hint' }, t('print_book_hint')));
}

export function render(left, panel) {
  panel.hidden = true;
  const klass = byId(classes, choice.klass);
  left.append(el('div', { class: 'register-head' }, el('h2', {}, t('results'))));
  if (!klass || otherYear()) {
    left.append(el('p', { class: 'note' }, t(otherYear() ? 'current_year_only' : 'no_result_classes')));
    return;
  }
  const chooser = (id, label, options, key) => el('div', { class: 'field' }, el('label', { for: id }, t(label)),
    select({ id, onchange: (e) => { choice = { ...choice, [key]: e.target.value }; app.notice = null; app.refresh(); } }, options, choice[key]));
  const periods = periodsOf(klass);
  left.append(el('div', { class: 'choosers' },
    chooser('result-class', 'class', classes.map((c) => [c.id, c.name]), 'klass'),
    chooser('result-period', 'period', periods.map((p) => [p.key, p.label]), 'period')));
  if (!klass.terms.length) {
    left.append(el('p', { class: 'note' }, t('no_semesters')));
    return;
  }
  const period = periods.find((p) => p.key === choice.period);
  if (!klass.subjects.length) {
    if (!data.sees_drafts || !data.students.length) {
      left.append(el('p', { class: 'note' }, t('no_class_students')));
      return;
    }
    panel.hidden = false;
    panel.append(el('h2', {}, klass.name), el('p', { class: 'note' }, t('no_number_scores')),
      printBar({ klass, period, students: data.students }, ['book', 'record']));
    return;
  }
  const status = data.periods.find((p) => keyOf(p.kind, p.term_id, p.month) === period.key)?.status ?? 'draft';
  const shown = data.students.filter((s) => data.lines.some((l) => l.student_id === s.id && keyOf(l.kind, l.term_id, l.month) === period.key));
  if (!shown.length) {
    left.append(el('p', { class: 'note' }, t(data.sees_drafts ? 'no_class_students' : 'not_published')));
    return;
  }
  panel.hidden = false;
  const { parts, ends } = columns(klass, period);
  const heads = [...parts, ...ends];
  const noMonths = period.kind === 'semester' && !byId(klass.terms, period.term_id).test_months.length;
  panel.append(el('h2', {}, `${klass.name}, ${period.label}`),
    ...statusBar(klass, period, status).filter(Boolean),
    el('p', { class: 'note' }, t(noMonths ? 'no_test_months' : data.absent_counts === false ? 'average_hint_absent_out' : 'average_hint')),
    // The table is wider than a phone; only the table scrolls sideways.
    el('div', { class: 'averages', tabindex: '0', role: 'region', 'aria-label': t('results') }, el('table', {},
      el('thead', {}, el('tr', {}, [t('student'), ...heads.map(([label]) => label)].map((label) => el('th', { scope: 'col' }, label)))),
      el('tbody', {}, shown.map((s) => el('tr', {},
        el('th', { scope: 'row' }, el('strong', {}, nameOf(s)), el('small', {}, s.student_code)),
        heads.map(([, draw]) => el('td', {}, draw(s)))))))),
    ...(data.sees_drafts ? [printBar({ klass, period, status, students: shown, parts, ends })] : []));
}
