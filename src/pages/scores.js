// Scores: one table for a class, a subject, and a monthly test or semester exam.
// The API and the database decide who may read and write; this only draws it.
import { api, apiGet } from '../api.js';
import { latinDigits } from '../digits.js';
import { app, byId, canLeave, el, form, nameOf, num, save, select, t } from '../ui/index.js';

export const wide = true;
let classes = [];
let choice = {}; // { klass, subject, term } ids, and period: a month number or 'exam'
let sheet = null; // { max_score, can_edit, locked, rows }
let loads = 0; // ignores answers for a choice the user has moved on from

const fieldOf = (studentId) => `score-${studentId}`;
const statusOf = (studentId) => `status-${studentId}`;
const STATUSES = ['scored', 'absent', 'exempt'];

// Keeps what still exists of the choice, and fills the rest.
function settle() {
  const klass = byId(classes, choice.klass) ?? classes[0];
  const today = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD
  const terms = klass?.terms ?? [];
  const now = terms.find((x) => x.start_date <= today && today <= x.end_date);
  const term = byId(terms, choice.term) ?? now ?? terms[0];
  const months = (term?.test_months ?? []).map(String);
  const month = String(Number(today.slice(5, 7)));
  const first = term === now && months.includes(month) ? month : 'exam';
  choice = {
    klass: klass?.id,
    subject: (byId(klass?.subjects ?? [], choice.subject) ?? klass?.subjects.find((s) => s.can_edit) ?? klass?.subjects[0])?.id,
    term: term?.id,
    period: choice.period === 'exam' || months.includes(choice.period) ? choice.period : first,
  };
}
const path = () => `/classes/${choice.klass}/scores/${choice.subject}/${choice.term}${choice.period === 'exam' ? '' : `/${choice.period}`}`;

// Used by the main menu.
export function showClass(id, subject) { choice = { klass: id, subject }; }

export async function load() {
  loads += 1;
  const mine = loads;
  // A class without a subject for numbers (kindergarten) is not listed.
  const found = (await apiGet('/scores/classes')).filter((c) => c.subjects.length);
  if (mine !== loads) return;
  classes = found;
  settle();
  const answer = choice.subject && choice.term ? await apiGet(path()) : null;
  if (mine === loads) sheet = answer;
}

// "7,5" and Khmer digits are fine. Returns null for empty, undefined if it is not a score.
export function readScore(text, max) {
  const plain = latinDigits(text.trim()).replace(',', '.');
  if (!plain) return null;
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(plain) || Number(plain) > max) return undefined;
  return Number(plain);
}

// The text key for a score that is not right, or null.
export function scoreError(text, max) {
  const value = readScore(text, max);
  if (value !== undefined) return null;
  return readScore(text, Infinity) > max ? `err_over_max:${max}` : 'err_bad_score';
}
// While typing, only a score that is too high is told: "7." may still become 7.5.
export const tooHigh = (max) => (text) => (readScore(text, Infinity) > max ? `err_over_max:${max}` : null);

export function changedBy(row) {
  if (!row.changed_at) return '';
  const at = new Date(row.changed_at);
  const two = (n) => String(n).padStart(2, '0');
  const when = `${two(at.getDate())}/${two(at.getMonth() + 1)}/${at.getFullYear()} ${two(at.getHours())}:${two(at.getMinutes())}`;
  return `${row.changed_by ?? t('deleted_account')}, ${num(when)}`;
}

const shown = (row) => {
  if (row.status !== 'scored') return t(`score_${row.status}`);
  return row.score === null ? t('not_entered') : num(row.score);
};

// The admin chooses a year in the menu, but scores belong to the current one.
export const otherYear = () => app.setup.years && !byId(app.setup.years, app.yearId)?.is_current;

export function render(left, panel) {
  const klass = byId(classes, choice.klass);
  const heading = el('div', { class: 'register-head' }, el('h2', {}, t('scores')));
  if (!klass || otherYear()) {
    left.append(heading, el('p', { class: 'note' }, t(otherYear() ? 'current_year_only' : 'no_score_classes')));
    panel.hidden = true;
    return;
  }
  const change = (next) => {
    if (!canLeave()) { app.redraw(); return; }
    choice = { ...choice, ...next };
    app.notice = null;
    app.refresh();
  };
  const chooser = (id, label, options, key) => el('div', { class: 'field' }, el('label', { for: id }, t(label)),
    select({ id, onchange: (e) => change({ [key]: e.target.value }) }, options, choice[key]));
  left.append(heading, el('div', { class: 'choosers' },
    chooser('score-class', 'class', classes.map((c) => [c.id, c.name]), 'klass'),
    chooser('score-subject', 'subject', klass.subjects.map((s) => [s.id, s.can_edit ? nameOf(s) : `${nameOf(s)} (${t('view_only')})`]), 'subject'),
    klass.terms.length > 0 && chooser('score-term', 'semester', klass.terms.map((x) => [x.id, t(`semester_${x.semester}`)]), 'term'),
    klass.terms.length > 0 && chooser('score-period', 'test', [
      ...byId(klass.terms, choice.term).test_months.map((m) => [String(m), t(`month_${m}`)]), ['exam', t('semester_exam')]], 'period')));
  if (!sheet?.rows.length) {
    left.append(el('p', { class: 'note' }, t(klass.terms.length ? 'no_class_students' : 'no_semesters')));
    panel.hidden = true;
    return;
  }

  const { max_score: max, can_edit: canEdit, locked, rows } = sheet;
  const entered = rows.filter((r) => r.score !== null || r.status !== 'scored').length;
  const test = choice.period === 'exam' ? t('semester_exam') : t(`month_${choice.period}`);
  const title = `${klass.name}, ${nameOf(byId(klass.subjects, choice.subject))}, ${test}`;
  const table = el('table', { class: 'scores' },
    el('caption', {},
      el('span', {}, `${t('entered')} ${num(entered)}/${num(rows.length)}`),
      el('span', {}, `${t('max_score')} ${num(max)}`),
      el('span', {}, t(locked ? 'locked_hint' : canEdit ? 'score_hint' : 'view_only_hint'))),
    el('thead', {}, el('tr', {}, ['student', 'score', 'last_change'].map((k) => el('th', { scope: 'col' }, t(k))))),
    el('tbody', {}, rows.map((r) => el('tr', {},
      el('th', { scope: 'row', id: `name-${r.id}` }, el('strong', {}, nameOf(r)), el('small', {}, r.student_code)),
      el('td', { class: 'score', 'data-field': fieldOf(r.id) }, canEdit
        ? [el('input', {
          type: 'text', id: `f-${fieldOf(r.id)}`, name: fieldOf(r.id), inputmode: 'decimal', autocomplete: 'off', maxlength: 6,
          'aria-labelledby': `name-${r.id}`, value: r.score === null ? '' : String(r.score), onkeydown: nextBox,
          // A score and absent or exempt cannot go together: the last one chosen stays.
          oninput: (e) => { if (e.target.value.trim()) e.target.form.elements[statusOf(r.id)].value = 'scored'; },
        }), select({
          name: statusOf(r.id), 'aria-label': `${t('status')}: ${nameOf(r)}`,
          onchange: (e) => { if (e.target.value !== 'scored') e.target.form.elements[fieldOf(r.id)].value = ''; },
        }, STATUSES.map((s) => [s, t(`score_${s}`)]), r.status)]
        : el('span', { class: r.score === null ? 'none' : null }, shown(r))),
      el('td', { class: 'changed' }, changedBy(r))))));

  if (!canEdit) {
    panel.append(el('h2', {}, title), table);
    return;
  }
  panel.append(form({
    key: `scores:${path()}`,
    title,
    body: [table, locked && el('div', { class: 'field reason', 'data-field': 'reason' }, el('label', { for: 'f-reason' }, t('reason')),
      el('input', { type: 'text', id: 'f-reason', name: 'reason', maxlength: 200, autocomplete: 'off' }))],
    fields: [...rows.map((r) => ({
      name: fieldOf(r.id),
      check: (value) => scoreError(value, max),
      live: tooHigh(max),
    })), locked && { name: 'reason', required: true }],
    rowField: fieldOf,
    // Someone else was faster: show their score and name, and keep what was typed here.
    onRefused: (code) => { if (code === 'score_conflict') app.refresh(); },
    onSubmit: (values) => save(async () => {
      const changed = rows
        .map((r) => ({ student_id: r.id, score: readScore(values[fieldOf(r.id)], max), status: values[statusOf(r.id)], seen: r.changed_at }))
        .filter((r, i) => r.score !== rows[i].score || r.status !== rows[i].status);
      if (changed.length) await api('PUT', path(), { scores: changed, reason: values.reason });
    }),
  }));
}

// Enter goes down to the next student, as in a spreadsheet.
function nextBox(event) {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  const boxes = [...event.target.form.querySelectorAll('.score input')];
  const next = boxes[boxes.indexOf(event.target) + 1];
  if (next) next.select();
  else document.querySelector('#panel .main').focus();
}
