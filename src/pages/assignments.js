// Homework of a class and subject: giving it, reading the work sent, and marking.
import { api, apiGet } from '../api.js';
import { app, button, byId, canLeave, counted, day, el, form, nameOf, num, pick, register, remove, save, select, t } from '../ui/index.js';
import { otherYear, readScore, scoreError, tooHigh } from './scores.js';

export const wide = 'form';
let classes = [];
let choice = {}; // { klass, subject } ids
let data = null; // { students, lessons, assignments }
let work = []; // the students of the open homework, with what they sent
let mode = { type: 'new' }; // new; edit or work with an id; mark with an id and a student
let loads = 0; // ignores answers for a choice the user has moved on from

// Used by the main menu.
export function showClass(id, subject) {
  choice = { klass: id, subject };
  mode = { type: 'new' };
}

export async function load() {
  loads += 1;
  const mine = loads;
  const wanted = mode;
  const found = await apiGet('/assignments/classes');
  if (mine !== loads) return;
  classes = found;
  const klass = byId(classes, choice.klass) ?? classes[0];
  choice = { klass: klass?.id, subject: (byId(klass?.subjects ?? [], choice.subject) ?? klass?.subjects[0])?.id };
  const answer = klass ? await apiGet(`/classes/${choice.klass}/assignments/${choice.subject}`) : null;
  const exists = wanted.id && byId(answer?.assignments ?? [], wanted.id);
  const rows = exists && wanted.type !== 'edit' ? await apiGet(`/assignments/${wanted.id}/submissions`) : [];
  if (mine !== loads) return;
  data = answer;
  if (mode !== wanted) return; // something else was opened meanwhile
  work = rows;
  if (wanted.id && !exists) mode = { type: 'new' };
  if (wanted.type === 'mark' && !byId(work, wanted.student)) mode = exists ? { type: 'work', id: wanted.id } : { type: 'new' };
}

const openNow = (next) => pick(() => { mode = next; });
async function openWork(id) {
  if (!canLeave()) return;
  app.notice = null;
  const next = { type: 'work', id };
  mode = next;
  await app.refresh();
  if (mode === next) pick(() => {});
}

function change(next) {
  if (!canLeave()) { app.redraw(); return; }
  choice = next;
  mode = { type: 'new' };
  app.notice = null;
  app.refresh();
}

export function render(left, panel) {
  const klass = byId(classes, choice.klass);
  if (!klass || otherYear()) {
    left.append(...register({ title: t('assignments'), items: [], empty: t(otherYear() ? 'current_year_only' : 'no_work_classes') }).filter(Boolean));
    panel.hidden = true;
    return;
  }
  left.append(...register({
    title: t('assignments'),
    unit: counted('homework'),
    empty: t('no_assignments'),
    tools: [
      select({ id: 'work-class', 'aria-label': t('class'), onchange: (e) => change({ klass: e.target.value, subject: choice.subject }) }, classes.map((c) => [c.id, c.name]), klass.id),
      select({ id: 'work-subject', 'aria-label': t('subject'), onchange: (e) => change({ ...choice, subject: e.target.value }) }, klass.subjects.map((s) => [s.id, nameOf(s)]), choice.subject),
      button('add_assignment', () => openNow({ type: 'new' })),
    ],
    items: data.assignments.map((a) => ({
      title: a.title,
      note: `${t('due_date')} ${day(a.due_date)}, ${t('work_sent')} ${num(a.sent)}/${num(data.students)}, ${t('work_marked')} ${num(a.marked)}`,
      selected: mode.id === a.id,
      onPick: () => openWork(a.id),
      control: el('span', { class: `tag ${a.status === 'published' ? 'new' : ''}` }, t(a.status)),
    })),
  }).filter(Boolean));
  const task = byId(data.assignments, mode.id);
  if (mode.type === 'work') workList(panel, task);
  else if (mode.type === 'mark') markForm(panel, task, byId(work, mode.student));
  else taskForm(panel, task);
}

function taskForm(panel, task) {
  const year = byId(classes, choice.klass);
  panel.append(form({
    key: `assignment:${task?.id ?? 'new'}`,
    title: t(task ? 'edit_assignment' : 'add_assignment'),
    serverErrors: { max_too_low: ['max_score'], due_outside_year: ['due_date'] },
    fields: [
      { name: 'title', label: t('assignment_title'), required: true, value: task?.title },
      { name: 'body', label: t('assignment_body'), type: 'textarea', value: task?.body, attrs: { rows: 4, maxlength: 5000 } },
      { name: 'due_date', label: t('due_date'), type: 'date', required: true, value: task?.due_date, hint: t('due_hint'),
        check: (v) => (v < year.start_date || v > year.end_date ? 'err_due_outside_year' : null) },
      { name: 'max_score', label: t('max_score'), type: 'number', check: (v) => (/^\d+$/.test(v) && v >= 1 && v <= 100 ? null : 'err_bad_points'), attrs: { min: 1, max: 100 }, hint: t('work_score_hint'), value: task ? String(task.max_score ?? '') : '10' },
      data.lessons.length > 0 && { name: 'lesson_id', label: t('lesson'), type: 'select', value: task?.lesson_id ?? '',
        options: [['', t('none')], ...data.lessons.map((l) => [l.id, `${num(l.unit_number)}. ${nameOf({ name_km: l.title_km, name_en: l.title_en })}`])] },
      { name: 'published', label: t('publish_assignment'), type: 'checkbox', value: task?.status === 'published' },
    ],
    onSubmit: (v) => save(async () => {
      const body = { title: v.title, body: v.body, due_date: v.due_date, max_score: v.max_score ? Number(v.max_score) : null, lesson_id: v.lesson_id || null,
        status: v.published === 'on' ? 'published' : 'draft', class_id: choice.klass, subject_id: choice.subject };
      const { id } = await api(task ? 'PUT' : 'POST', task ? `/assignments/${task.id}` : '/assignments', body);
      mode = { type: 'edit', id };
    }),
  }));
  if (!task) return;
  panel.append(button('see_work', () => openWork(task.id)), button('delete_assignment', () => remove(`${t('delete_assignment')}: ${task.title}?`, async () => {
    await api('DELETE', `/assignments/${task.id}`);
    mode = { type: 'new' };
  }), 'danger'));
}

const scoreOf = (row, task) => (row.score === null ? t('work_marked') : `${num(row.score)}/${num(task.max_score)}`);
function stateOf(row, task) {
  if (row.marked_at) return ['new', scoreOf(row, task)];
  if (row.submitted_at) return ['update', t(row.is_late ? 'sent_late' : 'to_mark')];
  return ['', t('not_sent')];
}

function workList(panel, task) {
  panel.append(
    el('h2', {}, task.title),
    !app.notice ? '' : el('p', { class: app.notice.error ? 'result error' : 'result', role: 'status' }, t(app.notice.key)),
    el('p', { class: 'hint' }, `${t('due_date')} ${day(task.due_date)}`),
    button('edit_assignment', () => openNow({ type: 'edit', id: task.id })),
    work.length ? el('ul', { class: 'work-list' }, work.map((row) => {
      const [kind, words] = stateOf(row, task);
      return el('li', {}, el('button', { type: 'button', onclick: () => openNow({ type: 'mark', id: task.id, student: row.id }) },
        el('span', {}, el('strong', {}, nameOf(row)), el('small', {}, row.student_code)), el('span', { class: `tag ${kind}` }, words)));
    })) : el('p', { class: 'note' }, t('no_class_students')));
}

function markForm(panel, task, row) {
  const photos = row.files.map((f, i) => el('a', { href: f.url, target: '_blank', rel: 'noopener' }, el('img', { src: f.url, alt: `${t('photo')} ${num(i + 1)}` })));
  panel.append(
    button('all_work', () => openWork(task.id)),
    el('section', { class: 'sent-work' },
      el('p', { class: 'hint' }, row.submitted_at ? `${t('sent_at')} ${day(new Date(row.submitted_at).toLocaleDateString('en-CA'))}${row.is_late ? ` (${t('after_due')})` : ''}` : t('not_sent_hint')),
      row.answer && el('p', { class: 'answer' }, row.answer),
      photos.length > 0 && el('div', { class: 'photos' }, photos)),
    form({
      key: `mark:${task.id}:${row.id}`,
      title: nameOf(row),
      submit: 'save_mark',
      fields: [
        task.max_score && { name: 'score', label: `${t('score')} (${num(0)}–${num(task.max_score)})`, value: row.score === null ? '' : num(row.score), attrs: { inputmode: 'decimal' },
          check: (v) => scoreError(v, task.max_score), live: tooHigh(task.max_score) },
        { name: 'comment', label: t('teacher_comment'), type: 'textarea', value: row.teacher_comment, hint: t('mark_hint'), attrs: { rows: 3, maxlength: 1000 } },
      ],
      onSubmit: (v) => save(async () => {
        await api('PUT', `/assignments/${task.id}/submissions/${row.id}`, { score: readScore(v.score ?? '', task.max_score), comment: v.comment });
        mode = { type: 'work', id: task.id };
      }),
    }));
}
