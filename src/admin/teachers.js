// Teachers: the list, and for the chosen teacher the profile or the classes. Accounts,
// passwords and stages stay on the Accounts page.
import { api, apiGet } from '../api.js';
import { profileForm, workList } from '../shared/profile-form.js';
import { newTeacher } from './accounts.js';
import { app, button, byId, canLeave, counted, el, form, nameOf, num, pick, register, save, select, t } from '../ui/index.js';

export const wide = 'form';
let teachers = [];
let selected = null;
let teacher = null; // the chosen one, with photo and classes
let part = 'profile'; // or 'assign'
let classes = []; // those this teacher may have, for 'assign'
let classId = null;
let search = '';
let turn = 0; // ignores answers for a teacher the user has moved on from

export async function load() {
  turn += 1;
  const mine = turn;
  const all = await apiGet('/teachers');
  const id = (byId(all, selected) ?? all[0])?.id ?? null;
  const [one, list] = id ? await Promise.all([apiGet(`/teachers/${id}`), part === 'assign' ? apiGet(`/teachers/${id}/classes`) : []]) : [null, []];
  if (mine !== turn) return;
  [teachers, selected, teacher, classes] = [all, id, one, list];
  if (!byId(classes, classId)) {
    // Start with a class the teacher already has.
    const own = classes.find((c) => c.homeroom_teacher_id === id || c.subjects.some((s) => s.teacher_id === id));
    classId = (own ?? classes[0])?.id ?? null;
  }
}

function assignForm() {
  const klass = byId(classes, classId);
  if (!klass) return el('p', { class: 'note' }, t('assign_no_class'));
  const nameOfUser = (id) => byId(teachers, id)?.name ?? '–';
  const isOther = (id) => Boolean(id) && id !== teacher.id;
  const box = (name, label, holder) => ({ name, type: 'checkbox', value: holder === teacher.id,
    label: isOther(holder) ? `${label} (${t('now_has')} ${nameOfUser(holder)})` : label });
  const { subjects } = klass;
  const node = form({
    key: `assign:${teacher.id}:${klass.id}`,
    title: teacher.name,
    fields: [
      box('homeroom', t('homeroom'), klass.homeroom_teacher_id),
      { type: 'group', name: 'subject-boxes', label: t('subjects'), fields: subjects.map((s) => box(`s_${s.subject_id}`, nameOf(s), s.teacher_id)) },
    ],
    onSubmit: (v) => {
      const homeroom = v.homeroom === 'on';
      const chosen = subjects.filter((s) => v[`s_${s.subject_id}`] === 'on');
      const takesOver = (homeroom && isOther(klass.homeroom_teacher_id)) || chosen.some((s) => isOther(s.teacher_id));
      // eslint-disable-next-line no-alert
      if (takesOver && !window.confirm(t('take_over_question'))) {
        app.showNotice?.(); // takes "saving" away
        return null;
      }
      return save(() => api('PUT', `/teachers/${teacher.id}/classes/${klass.id}`, { homeroom, subject_ids: chosen.map((s) => s.subject_id), replace: takesOver }));
    },
  });
  const chooser = select({ id: 'assign-class', 'data-ignore': true, onchange: (e) => {
    const { value } = e.target;
    if (!canLeave()) { e.target.value = classId; return; }
    app.notice = null;
    classId = value;
    app.redraw();
  } }, classes.map((c) => [c.id, `${c.name} (${nameOf({ name_km: c.level_km, name_en: c.level_en })})`]), classId);
  node.querySelector('h2').after(el('p', { class: 'hint' }, t('assign_hint')),
    el('div', { class: 'field' }, el('label', { for: 'assign-class' }, t('class')), chooser));
  // Only subjects nobody has yet: taking one over is a choice for each subject.
  const free = subjects.filter((s) => !isOther(s.teacher_id));
  node.querySelector('.subject-boxes').after(button('choose_all_subjects', () => {
    for (const s of free) node.elements[`s_${s.subject_id}`].checked = true;
  }));
  return node;
}

export function render(left, panel) {
  left.append(...register({
    title: t('teachers'),
    unit: counted('teacher'),
    empty: t('no_teachers'),
    search: { value: search, onChange: (value) => { search = value; } },
    tools: [button('add_teacher', () => {
      if (!canLeave()) return;
      newTeacher();
      window.location.hash = 'accounts';
    })],
    items: teachers.map((x) => ({
      title: x.name,
      note: [x.name_latin, x.phone && num(x.phone), x.stages.map(nameOf).join(', '), !x.filled && t('not_filled')].filter(Boolean).join(', '),
      code: x.staff_code ?? '',
      words: x.phone ?? '',
      selected: x.id === selected,
      onPick: () => pick(() => { selected = x.id; teacher = null; classId = null; app.refresh(); }),
    })),
  }).filter(Boolean));
  if (!teacher) {
    panel.append(el('p', { class: 'note' }, t(teachers.length ? 'loading' : 'no_teachers')));
    return;
  }
  panel.append(el('div', { class: 'pages' }, [['profile', 'profile'], ['assign', 'assign_classes']].map(([name, label]) => el('button', {
    type: 'button', 'aria-current': part === name ? 'page' : null, onclick: () => pick(() => { part = name; teacher = null; app.refresh(); }) }, t(label)))));
  if (part === 'assign') {
    panel.append(assignForm(), ...workList(teacher).slice(1));
    return;
  }
  const { id } = teacher;
  panel.append(profileForm(teacher, { isAdmin: true, onSubmit: (v) => save(() => api('PUT', `/teachers/${id}`, v)) }));
  panel.querySelector('.actions').before(el('h3', {}, t('work_this_year')), ...workList(teacher).slice(2));
}
