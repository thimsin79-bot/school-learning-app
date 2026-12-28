// "Create account" form on the admin page.
// Neon Auth checks on its server that the caller has the admin role, so this
// form gives no extra power to anyone who opens it another way.
import { createAccount } from './auth.js';
import { t } from './i18n.js';

const MIN_PASSWORD = 10;
const USERNAME = /^[a-z0-9]+([._-][a-z0-9]+)*$/;
const form = document.getElementById('create-form');
const button = document.getElementById('create-btn');
const message = document.getElementById('create-message');
const createdName = document.getElementById('created-name');

// data-i18n lets the language buttons translate a message already on screen.
async function show(key, { error = false, name = '' } = {}) {
  message.dataset.i18n = key;
  message.textContent = await t(key);
  message.classList.toggle('error', error);
  createdName.textContent = name;
}

function findProblem({ name, username, password, role }) {
  if (!name || !username || !password || !role) return 'create_missing';
  if (username.length < 3 || username.length > 30 || !USERNAME.test(username)) return 'create_bad_username';
  if (password.length < MIN_PASSWORD || password.length > 128) return 'create_bad_password';
  return null;
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const account = {
    name: form.elements.name.value.trim(),
    username: form.elements.username.value.trim().toLowerCase(),
    password: form.elements.password.value,
    role: form.elements.role.value,
  };
  const problem = findProblem(account);
  if (problem) return show(problem, { error: true });

  button.disabled = true;
  await show('create_saving');
  try {
    await createAccount(account);
    form.reset();
    form.elements.password.type = 'password';
    await show('create_done', { name: account.username });
  } catch (err) {
    const key = { exists: 'create_exists', network: 'error_network' }[err.code] ?? 'create_failed';
    await show(key, { error: true });
  } finally {
    button.disabled = false;
  }
});

document.getElementById('show-password').addEventListener('change', (event) => {
  form.elements.password.type = event.target.checked ? 'text' : 'password';
});
