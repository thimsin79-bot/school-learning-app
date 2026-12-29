// Login accounts: list, create and set a new password. Neon Auth checks on its server that the
// caller is an admin, so this form gives no extra power to anyone else.
import { createAccount, resetPassword } from '../auth.js';
import { api } from '../api.js';
import { app, button, byId, counted, form, nameOf, loginName, pick, readStages, register, save, select, stageFields, stageNames, t } from './ui.js';

export const wide = 'form';
const MIN_PASSWORD = 10;
const USERNAME = /^[a-z0-9]+([._-][a-z0-9]+)*$/;
const ROLES = ['student', 'parent', 'teacher', 'admin'];
let filter = '';
let search = '';
let resetId = null; // the account that gets a new password
let newRole = ''; // chosen in the new account form when it opens
let stagesId = null; // the teacher whose stages are open

const usernameError = (v) => (v.length >= 3 && v.length <= 30 && USERNAME.test(v.toLowerCase()) ? null : 'err_bad_username');
const passwordError = (v, all, input) => (input.value.length >= MIN_PASSWORD && input.value.length <= 128 ? null : 'err_bad_password');

// Used by the Teachers page. The role is forgotten the next time this page is opened.
let isAsked = false;
export function newTeacher() {
  resetId = null;
  stagesId = null;
  newRole = 'teacher';
  isAsked = true;
}
export function enter() {
  if (!isAsked) newRole = '';
  isAsked = false;
}

// "S-001, 2A" for a student; a parent has the names of the children too.
function linkOf(u) {
  if (!u.students || !['student', 'parent'].includes(u.role)) return '';
  const one = (s) => [u.role === 'parent' && nameOf(s), s.student_code, s.class_name ?? t('no_class')].filter(Boolean).join(' · ');
  return u.students.map(one).join('; ') || t('no_linked_student');
}

export function render(left, panel) {
  const users = app.setup.users.filter((u) => !filter || u.role === filter);
  left.append(...register({
    title: t('accounts'),
    unit: counted('account'),
    empty: t('no_match'),
    search: { value: search, onChange: (value) => { search = value; } },
    tools: [button('create_title', () => pick(() => { resetId = null; stagesId = null; })), select({ 'aria-label': t('create_role'), onchange: (e) => { filter = e.target.value; app.redraw(); } },
      [['', t('all_roles')], ...ROLES.map((r) => [r, t(`role_${r}`)])], filter)],
    items: users.map((u) => ({ title: u.name, note: [loginName(u.email), t(`role_${u.role}`), u.role === 'teacher' && (stageNames(u) || t('no_stage')), linkOf(u)].filter(Boolean).join(', '),
      selected: u.id === resetId || u.id === stagesId,
      onPick: u.role === 'teacher' ? () => pick(() => { stagesId = u.id; resetId = null; }) : null,
      control: button('reset_password', () => pick(() => { resetId = u.id; stagesId = null; })) })),
  }).filter(Boolean));

  const teacher = byId(app.setup.users, stagesId);
  if (teacher) {
    panel.append(form({
      key: `stages:${teacher.id}`,
      title: teacher.name,
      fields: [stageFields(teacher.stage_ids)],
      onSubmit: (v) => save(async () => { await api('PUT', `/teachers/${teacher.id}/stages`, { stage_ids: readStages(v) }); }),
    }));
    return;
  }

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
      { name: 'role', label: t('create_role'), type: 'radios', required: true, value: newRole, options: ROLES.map((r) => [r, t(`role_${r}`)]) },
      stageFields(), // shown only for a teacher, see app.css
      ...passwordFields,
    ],
    onSubmit: (v, node) => save(async () => {
      const account = { name: v.name, username: v.username.toLowerCase(), role: v.role, password: node.elements.password.value };
      const stage_ids = v.role === 'teacher' && readStages(v);
      let user;
      try {
        user = await createAccount(account);
      } catch (err) {
        throw err.code === 'refused' ? Object.assign(err, { code: 'forbidden' }) : err;
      }
      if (stage_ids) await api('PUT', `/teachers/${user.id}/stages`, { stage_ids });
      return account.username;
    }, 'create_done'),
  }));
}
