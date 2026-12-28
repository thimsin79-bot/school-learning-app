// Shared script for the four role home pages. The role comes from <body data-role>.
import { requireRole, signOut } from './auth.js';
import { apiGet } from './api.js';
import { applyLang, currentLang } from './i18n.js';

const role = document.body.dataset.role;
const byId = (id) => document.getElementById(id);
let dict = {};
let students = null;
let statusKey = 'loading';

function render() {
  byId('status').textContent = statusKey ? dict[statusKey] : '';
  byId('retry-btn').hidden = statusKey !== 'error_data';
  const count = byId('student-count'); // admin page only
  if (count) {
    const total = students?.length ? String(students.length) : '';
    // Not every browser has Khmer number data, so map the digits here.
    count.textContent = currentLang() === 'km' ? total.replace(/\d/g, (d) => '០១២៣៤៥៦៧៨៩'[d]) : total;
  }
  const list = byId('students');
  list.replaceChildren(...(students ?? []).map((s) => {
    const item = document.createElement('li');
    const name = document.createElement('strong');
    name.textContent = (currentLang() === 'en' && s.full_name_en) || s.full_name_km;
    const code = document.createElement('span');
    code.textContent = s.student_code;
    item.append(name, code);
    return item;
  }));
}

async function setLang(lang) {
  dict = await applyLang(lang);
  document.title = dict[`role_${role}`];
  byId('lang-km').classList.toggle('active', lang === 'km');
  byId('lang-en').classList.toggle('active', lang === 'en');
  render();
}

async function loadStudents() {
  statusKey = 'loading';
  render();
  try {
    students = await apiGet('/students');
    statusKey = students.length ? '' : `empty_${role}`;
  } catch (err) {
    console.error(err);
    statusKey = 'error_data';
  }
  render();
}

async function switchLang(event) {
  const chosen = event.currentTarget;
  const other = byId(chosen.id === 'lang-km' ? 'lang-en' : 'lang-km');
  await setLang(chosen.lang || chosen.id.slice(-2));
  // The admin page hides the button of the current language: keep keyboard focus.
  if (!chosen.offsetParent) other.focus();
}
byId('lang-km').addEventListener('click', switchLang);
byId('lang-en').addEventListener('click', switchLang);
byId('logout-btn').addEventListener('click', signOut);
byId('retry-btn').addEventListener('click', loadStudents);

await setLang(currentLang());
const current = await requireRole(role);
if (current) {
  byId('user-name').textContent = current.user.name || current.user.email;
  byId('content').hidden = false;
  await loadStudents();
}
