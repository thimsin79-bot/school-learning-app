// Login accounts: list, create and set a new password. Neon Auth checks on its server that the
// caller is an admin, so this form gives no extra power to anyone else.
import { createAccount, resetPassword } from '../auth.js';
import { app, button, byId, form, loginName, pick, register, save, select, t } from './ui.js';

const MIN_PASSWORD = 10;
const USERNAME = /^[a-z0-9]+([._-][a-z0-9]+)*$/;
const ROLES = ['student', 'parent', 'teacher', 'admin'];
let filter = '';
let search = '';
let resetId = null; // the account that gets a new password

const usernameError = (v) => (v.length >= 3 && v.length <= 30 && USERNAME.test(v.toLowerCase()) ? null : 'err_bad_username');
const passwordError = (v, all, input) => (input.value.length >= MIN_PASSWORD && input.value.length <= 128 ? null : 'err_bad_password');

export function render(left, panel) {
  const users = app.setup.users.filter((u) => !filter || u.role === filter);
  left.append(...register({
    title: t('accounts'),
    empty: t('no_match'),
    search: { value: search, onChange: (value) => { search = value; } },
    tools: [button('create_title', () => pick(() => { resetId = null; })), select({ 'aria-label': t('create_role'), onchange: (e) => { filter = e.target.value; app.redraw(); } },
      [['', t('all_roles')], ...ROLES.map((r) => [r, t(`role_${r}`)])], filter)],
    items: users.map((u) => ({ title: u.name, note: `${loginName(u.email)}, ${t(`role_${u.role}`)}`, selected: u.id === resetId,
      control: button('reset_password', () => pick(() => { resetId = u.id; })) })),
  }).filter(Boolean));

  const passwordFields = [
    { name: 'password', label: t(byId(app.setup.users, resetId) ? 'new_password' : 'password_label'), type: 'password', required: true, check: passwordError, hint: t('create_password_hint'),
      attrs: { autocomplete: 'new-password', maxlength: 128 } },
    { name: 'show', label: t('create_show_password'), type: 'checkbox', ignore: true,
      onchange: (e) => { e.target.form.elements.password.type = e.target.checked ? 'text' : 'password'; } },
  ];
  const account = byId(app.setup.users, resetId);
  if (account) {
    const isSelf = account.id === app.user.id;
    passwordFields[0].hint = `${t('create_password_hint')}. ${t(isSelf ? 'reset_self_hint' : 'reset_hint')}`;
    panel.append(form({
      key: `account:${account.id}`,
      title: `${t('reset_password')}: ${account.name}`,
      submit: 'reset_password',
      fields: passwordFields,
      onSubmit: (v, node) => save(async () => {
        try {
          await resetPassword(account.id, node.elements.password.value, isSelf);
        } catch (err) {
          throw err.code === 'refused' ? Object.assign(err, { code: 'forbidden' }) : err;
        }
        return loginName(account.email);
      }, 'reset_done'),
    }));
    return;
  }

  panel.append(form({
    key: 'account:new',
    title: t('create_title'),
    serverErrors: { exists: ['username'], bad_username: ['username'], bad_password: ['password'] },
    submit: 'create_title',
    fields: [
      { name: 'name', label: t('create_name'), required: true },
      { name: 'username', label: t('user_label'), required: true, check: usernameError, hint: t('create_username_hint'),
        attrs: { maxlength: 30, autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false' } },
      { name: 'role', label: t('create_role'), type: 'radios', required: true, options: ROLES.map((r) => [r, t(`role_${r}`)]) },
      ...passwordFields,
    ],
    onSubmit: (v, node) => save(async () => {
      const account = { name: v.name, username: v.username.toLowerCase(), role: v.role, password: node.elements.password.value };
      try {
        await createAccount(account);
      } catch (err) {
        throw err.code === 'refused' ? Object.assign(err, { code: 'forbidden' }) : err;
      }
      return account.username;
    }, 'create_done'),
  }));
}
