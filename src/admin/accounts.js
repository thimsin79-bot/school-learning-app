// Login accounts: list and create. Neon Auth checks on its server that the
// caller is an admin, so this form gives no extra power to anyone else.
import { createAccount } from '../auth.js';
import { app, form, loginName, register, save, select, t } from './ui.js';

const MIN_PASSWORD = 10;
const USERNAME = /^[a-z0-9]+([._-][a-z0-9]+)*$/;
const ROLES = ['student', 'parent', 'teacher', 'admin'];
let filter = '';
let search = '';

function check({ name, username, password, role }) {
  if (!name || !username || !password || !role) return 'missing';
  if (username.length < 3 || username.length > 30 || !USERNAME.test(username)) return 'bad_username';
  if (password.length < MIN_PASSWORD || password.length > 128) return 'bad_password';
  return null;
}

export function render(left, panel) {
  const users = app.setup.users.filter((u) => !filter || u.role === filter);
  left.append(...register({
    title: t('accounts'),
    empty: t('no_match'),
    search: { value: search, onChange: (value) => { search = value; } },
    tools: [select({ 'aria-label': t('create_role'), onchange: (e) => { filter = e.target.value; app.redraw(); } },
      [['', t('all_roles')], ...ROLES.map((r) => [r, t(`role_${r}`)])], filter)],
    items: users.map((u) => ({ title: u.name, note: loginName(u.email), code: t(`role_${u.role}`) })),
  }).filter(Boolean));

  panel.append(form({
    title: t('create_title'),
    submit: 'create_title',
    fields: [
      { name: 'name', label: t('create_name') },
      { name: 'username', label: t('user_label'), hint: t('create_username_hint'),
        attrs: { maxlength: 30, autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false' } },
      { name: 'role', label: t('create_role'), type: 'radios', options: ROLES.map((r) => [r, t(`role_${r}`)]) },
      { name: 'password', label: t('password_label'), type: 'password', hint: t('create_password_hint'),
        attrs: { autocomplete: 'new-password', maxlength: 128 } },
      { name: 'show', label: t('create_show_password'), type: 'checkbox',
        onchange: (e) => { e.target.form.elements.password.type = e.target.checked ? 'text' : 'password'; } },
    ],
    onSubmit: (v, node) => save(async () => {
      const account = { name: v.name, username: v.username.toLowerCase(), role: v.role, password: node.elements.password.value };
      const code = check(account);
      if (code) throw Object.assign(new Error(code), { code });
      try {
        await createAccount(account);
      } catch (err) {
        throw err.code === 'refused' ? Object.assign(err, { code: 'forbidden' }) : err;
      }
      return account.username;
    }, 'create_done'),
  }));
}
