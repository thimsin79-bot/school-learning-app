// Admin area: checks the role, then shows the page named in the address (#students ...).
import { requireRole, signOut } from '../auth.js';
import { apiGet } from '../api.js';
import { applyLang, currentLang } from '../i18n.js';
import { app, button, byId, el, errorKey, select, t } from './ui.js';
import * as accounts from './accounts.js';
import * as classes from './classes.js';
import * as students from './students.js';
import * as subjects from './subjects.js';
import * as years from './years.js';

const PAGES = { students, classes, subjects, years, accounts };
const $ = (id) => document.getElementById(id);
const pageName = () => (PAGES[window.location.hash.slice(1)] ? window.location.hash.slice(1) : 'students');
let turn = 0; // ignores answers that arrive after the user has moved on
let drawnPage = '';
let state = 'loading'; // loading, ready, or an error key

function drawMenu() {
  document.querySelectorAll('.tabs a').forEach((a) => {
    if (a.hash.slice(1) === pageName()) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  const all = app.setup?.years ?? [];
  $('year').replaceChildren(...(all.length ? [select(
    { 'aria-label': t('year'), onchange: (e) => { app.yearId = e.target.value; app.notice = null; app.refresh(); } },
    all.map((y) => [y.id, `${t('year')} ${y.name}`]), app.yearId)] : []));
}

function draw() {
  drawMenu();
  const page = PAGES[pageName()];
  const left = $('list');
  const panel = $('panel');
  const scroll = drawnPage === pageName() ? panel.scrollTop : 0; // keep the place after a save
  drawnPage = pageName();
  left.setAttribute('aria-busy', String(state === 'loading'));
  left.replaceChildren();
  panel.replaceChildren();
  panel.hidden = false;
  const message = (text, action) => {
    panel.hidden = true;
    left.append(el('div', { class: 'sheet' }, el('p', { class: 'empty', role: 'status' }, text), action));
  };
  if (state === 'loading') message(t('loading'));
  else if (state !== 'ready') message(t(state), button('retry', () => app.refresh()));
  else if (page.needsYear && !app.yearId) message(t('year_first'), button('add_year', () => { window.location.hash = 'years'; }));
  else page.render(left, panel);
  panel.scrollTop = scroll;
}

app.redraw = draw;
app.refresh = async () => {
  turn += 1;
  const mine = turn;
  try {
    app.setup = await apiGet('/setup');
    const all = app.setup.years;
    if (!byId(all, app.yearId)) app.yearId = (all.find((y) => y.is_current) ?? all[0])?.id ?? null;
    const page = PAGES[pageName()];
    if (page.load && app.yearId) await page.load();
    if (mine !== turn) return;
    state = 'ready';
  } catch (err) {
    if (mine !== turn) return;
    state = errorKey(err) === 'err_network' ? 'error_data' : errorKey(err);
  }
  draw();
};

async function setLang(lang) {
  app.dict = await applyLang(lang);
  app.lang = lang;
  document.title = t('role_admin');
  $('lang-km').classList.toggle('active', lang === 'km');
  $('lang-en').classList.toggle('active', lang === 'en');
}
for (const lang of ['km', 'en']) {
  $(`lang-${lang}`).addEventListener('click', async () => {
    await setLang(lang);
    draw();
    $(`lang-${lang === 'km' ? 'en' : 'km'}`).focus(); // the pressed button is now hidden
  });
}
$('logout-btn').addEventListener('click', signOut);
window.addEventListener('hashchange', () => {
  app.notice = null;
  state = 'loading';
  draw();
  window.scrollTo(0, 0);
  app.refresh();
});

await setLang(currentLang());
const current = await requireRole('admin');
if (current) {
  $('user-name').textContent = current.user.name || current.user.email;
  $('content').hidden = false;
  draw();
  await app.refresh();
}
