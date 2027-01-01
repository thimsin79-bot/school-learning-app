// Attendance: one class and one day. For the homeroom teacher and the admin.
import { api, apiGet } from '../api.js';
import { app, button, byId, canLeave, day, el, form, nameOf, num, save, select, t } from '../ui/index.js';
import { changedBy, otherYear } from './scores.js';

export const wide = true;
const STATUSES = ['present', 'late', 'permission', 'absent'];
let classes = [];
let choice = {}; // { klass, date }
let rows = [];
let loads = 0; // ignores answers for a choice the user has moved on from

const statusOf = (studentId) => `status-${studentId}`;
const noteOf = (studentId) => `note-${studentId}`;
const path = () => `/classes/${choice.klass}/attendance/${choice.date}`;
const isOpen = (klass, date) => date >= klass.first_day && date <= klass.last_day;

// Used by the main menu.
export function showClass(id) { choice = { klass: id }; }

export async function load() {
  loads += 1;
  const mine = loads;
  const found = await apiGet('/attendance/classes');
  if (mine !== loads) return;
  classes = found;
  const klass = byId(classes, choice.klass) ?? classes[0];
  choice = { klass: klass?.id, date: klass && choice.date && isOpen(klass, choice.date) ? choice.date : klass?.last_day };
  // Before the first day of the year there is nothing to take.
  const answer = klass && isOpen(klass, choice.date) ? await apiGet(path()) : [];
  if (mine === loads) rows = answer;
}

const month = (r) => ['absent', 'permission', 'late'].filter((s) => r[s]).map((s) => `${t(`att_${s}`)} ${num(r[s])}`).join(', ');

export function render(left, panel) {
  const klass = byId(classes, choice.klass);
  const heading = el('div', { class: 'register-head' }, el('h2', {}, t('attendance')));
  const problem = (otherYear() && 'current_year_only') || (!klass && 'no_attendance_classes')
    || (klass.last_day < klass.first_day && 'year_not_started');
  if (problem) {
    left.append(heading, el('p', { class: 'note' }, t(problem)));
    panel.hidden = true;
    return;
  }
  const change = (next) => {
    if (!canLeave()) { app.redraw(); return; }
    choice = { ...choice, ...next };
    app.notice = null;
    app.refresh();
  };
  const wrongDay = el('p', { class: 'field-error', role: 'alert' });
  left.append(heading, el('div', { class: 'choosers' },
    el('div', { class: 'field' }, el('label', { for: 'att-class' }, t('class')),
      select({ id: 'att-class', onchange: (e) => change({ klass: e.target.value }) }, classes.map((c) => [c.id, c.name]), choice.klass)),
    el('div', { class: 'field' }, el('label', { for: 'att-date' }, t('day')),
      el('input', { type: 'date', id: 'att-date', min: klass.first_day, max: klass.last_day, value: choice.date, onchange: (e) => {
        const ok = isOpen(klass, e.target.value);
        wrongDay.textContent = ok ? '' : `${t('err_day_closed')} ${day(klass.first_day)} – ${day(klass.last_day)}`;
        if (ok) change({ date: e.target.value });
      } }), wrongDay)));
  if (!rows.length) {
    left.append(el('p', { class: 'note' }, t('no_class_students')));
    panel.hidden = true;
    return;
  }

  const taken = rows.filter((r) => r.status).length;
  const total = (status) => rows.filter((r) => r.status === status).length;
  const table = el('table', { class: 'scores attendance' },
    el('caption', {}, taken === rows.length
      ? STATUSES.map((s) => el('span', {}, `${t(`att_${s}`)} ${num(total(s))}`))
      : el('strong', {}, taken ? `${t('attendance_part')} ${num(taken)}/${num(rows.length)}` : t('attendance_new'))),
    el('thead', {}, el('tr', {}, ['student', 'status', 'this_month', 'last_change'].map((k) => el('th', { scope: 'col' }, t(k))))),
    el('tbody', {}, rows.map((r) => el('tr', {},
      el('th', { scope: 'row' }, el('strong', {}, nameOf(r)), el('small', {}, r.student_code)),
      el('td', { class: 'mark', 'data-field': statusOf(r.id) },
        select({ name: statusOf(r.id), 'aria-label': `${t('status')}: ${nameOf(r)}` },
          [...(r.status ? [] : [['', t('not_marked')]]), ...STATUSES.map((s) => [s, t(`att_${s}`)])], r.status),
        el('input', { type: 'text', name: noteOf(r.id), maxlength: 200, autocomplete: 'off', placeholder: t('note'), 'aria-label': `${t('note')}: ${nameOf(r)}`, value: r.note ?? '' })),
      el('td', { class: 'changed month' }, month(r)),
      el('td', { class: 'changed' }, changedBy(r))))));

  panel.append(form({
    key: `attendance:${path()}`,
    title: `${klass.name}, ${day(choice.date)}`,
    body: [taken < rows.length && button('mark_rest_present', (e) => {
      for (const r of rows) {
        const box = e.target.form.elements[statusOf(r.id)];
        if (box.value) continue;
        box.value = 'present';
        box.dispatchEvent(new Event('change', { bubbles: true })); // takes an error away
      }
    }, 'plain mark-rest'), table].filter(Boolean),
    // A note needs a status; a student without both is left for later.
    fields: rows.flatMap((r) => [{ name: statusOf(r.id), checkEmpty: true, check: (v, all) => (!v && all[noteOf(r.id)] ? 'err_choose' : null) }, { name: noteOf(r.id) }]),
    rowField: statusOf,
    // Someone else was faster: show their name, and keep what was chosen here.
    onRefused: (code) => { if (code === 'attendance_conflict') app.refresh(); },
    onSubmit: (values) => save(async () => {
      const changed = rows
        .map((r) => ({ student_id: r.id, status: values[statusOf(r.id)], note: values[noteOf(r.id)] || null, seen: r.changed_at }))
        .filter((r, i) => r.status && (r.status !== rows[i].status || r.note !== rows[i].note));
      if (!changed.length && !taken) throw Object.assign(new Error('nothing marked'), { code: 'nothing_marked' });
      if (changed.length) await api('PUT', path(), { rows: changed });
    }),
  }));
}
