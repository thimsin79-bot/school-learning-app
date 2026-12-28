// The frame of the admin and teacher areas: checks the role, then shows the page
// named in the address (#students ...).
import { requireRole, signOut } from '../auth.js';
import { applyLang, currentLang } from '../i18n.js';
import { app, button, byId, el, errorKey, select, t } from './ui.js';

let area; // { role, pages, loadSetup }, from start()
const $ = (id) => document.getElementById(id);
const pageName = () => {
  const wanted = window.location.hash.slice(1);
  return Object.hasOwn(area.pages, wanted) ? wanted : Object.keys(area.pages)[0];
};
let turn = 0; // ignores answers that arrive after the user has moved on
let drawnPage = '';
let state = 'loading'; // loading, ready, or an error key

function drawMenu() {
  document.querySelectorAll('.tabs a').forEach((a) => {
    if (a.hash.slice(1) === pageName()) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  const all = app.setup?.years ?? [];
  $('year')?.replaceChildren(...(all.length ? [select(
    { 'aria-label': t('year'), onchange: (e) => { app.yearId = e.target.value; app.notice = null; app.refresh(); } },
    all.map((y) => [y.id, `${t('year')} ${y.name}`]), app.yearId)] : []));
}

function draw() {
  drawMenu();
  const page = area.pages[pageName()];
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
    app.setup = await area.loadSetup();
    const all = app.setup.years ?? [];
    if (!byId(all, app.yearId)) app.yearId = (all.find((y) => y.is_current) ?? all[0])?.id ?? null;
    const page = area.pages[pageName()];
    if (page.load && (app.yearId || !page.needsYear)) await page.load();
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
  document.title = t(`role_${area.role}`);
  $('lang-km').classList.toggle('active', lang === 'km');
  $('lang-en').classList.toggle('active', lang === 'en');
}
export async function start(options) {
  area = options;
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
  const current = await requireRole(area.role);
  if (current) {
    $('user-name').textContent = current.user.name || current.user.email;
    $('content').hidden = false;
    draw();
    await app.refresh();
  }
}
