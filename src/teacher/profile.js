// The teacher's own profile.
import { api, apiGet } from '../api.js';
import { el, save, t } from '../admin/ui.js';
import { profileForm, workList } from './profile-form.js';

let teacher = null;
export async function load() { teacher = await apiGet('/profile'); }

export function render(left, panel) {
  left.append(el('div', { class: 'register-head' }, el('h2', {}, t('profile'))), ...workList(teacher));
  panel.append(profileForm(teacher, { isAdmin: false, onSubmit: (v) => save(() => api('PUT', '/profile', v)) }));
}
