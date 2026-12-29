// Teachers: the list, and the profile of the chosen teacher. Accounts, passwords and
// stages stay on the Accounts page.
import { api, apiGet } from '../api.js';
import { profileForm, workList } from '../teacher/profile-form.js';
import { app, byId, el, nameOf, num, pick, register, save, t } from './ui.js';

let teachers = [];
let selected = null;
let teacher = null; // the chosen one, with photo and classes
let search = '';
let turn = 0; // ignores answers for a teacher the user has moved on from

export async function load() {
  turn += 1;
  const mine = turn;
  const all = await apiGet('/teachers');
  const id = (byId(all, selected) ?? all[0])?.id ?? null;
  const one = id && await apiGet(`/teachers/${id}`);
  if (mine !== turn) return;
  [teachers, selected, teacher] = [all, id, one];
}

export function render(left, panel) {
  left.append(...register({
    title: t('teachers'),
    empty: t('no_teachers'),
    search: { value: search, onChange: (value) => { search = value; } },
    items: teachers.map((x) => ({
      title: x.name,
      note: [x.name_latin, x.phone && num(x.phone), x.stages.map(nameOf).join(', '), !x.filled && t('not_filled')].filter(Boolean).join(', '),
      code: x.staff_code ?? '',
      words: x.phone ?? '',
      selected: x.id === selected,
      onPick: () => pick(() => { selected = x.id; teacher = null; app.refresh(); }),
    })),
  }).filter(Boolean));
  if (!teacher) {
    panel.append(el('p', { class: 'note' }, t(teachers.length ? 'loading' : 'no_teachers')));
    return;
  }
  const { id } = teacher;
  panel.append(profileForm(teacher, { isAdmin: true, onSubmit: (v) => save(() => api('PUT', `/teachers/${id}`, v)) }));
  panel.querySelector('.actions').before(el('h3', {}, t('work_this_year')), ...workList(teacher).slice(2));
}
