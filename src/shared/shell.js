// The frame of the admin and teacher areas: checks the role, then shows the page
// named in the address (#students ...).
import { requireRole, signOut } from '../auth.js';
import '../brand.js';
import { applyLang, currentLang } from '../i18n.js';
import { drawSide, onSamePage } from './menu.js';
import { afterDraw, app, beforeDraw, button, byId, canLeave, el, errorKey, isDirty, select, t } from '../ui/index.js';

let area; // { role, pages, menu, loadSetup }, from start()
let menuYear; // the year the menu at the side was loaded for
const PAGE_LINKS = '.tabs a, .bar-page'; // the sidebar and the top bar
const $ = (id) => document.getElementById(id);
const pageName = () => {
  const wanted = window.location.hash.slice(1);
  return Object.hasOwn(area.pages, wanted) ? wanted : Object.keys(area.pages)[0];
};
let turn = 0; // ignores answers that arrive after the user has moved on
let drawnPage = '';
let state = 'loading'; // loading, ready, or an error key

function drawMenu() {
  document.querySelectorAll(PAGE_LINKS).forEach((a) => {
    if (a.hash.slice(1) === pageName()) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  const all = [...app.setup?.years ?? []].sort((a, b) => b.is_current - a.is_current); // the current one first
  const title = document.querySelector(':is(.tabs, .bar) [aria-current]')?.textContent ?? t('main_menu'); // #home has no link here
  $('menu-btn').textContent = title;
  $('menu-btn').setAttribute('aria-label', `${t('main_menu')}: ${title}`);
  document.querySelector('.tabs').setAttribute('aria-label', t('main_menu'));
  $('side').setAttribute('aria-label', document.querySelector('.levels > summary').textContent);
  if (menuYear !== undefined) drawSide($('side'), area.menu.sections());
  $('year')?.replaceChildren(...(all.length ? [select(
    { 'aria-label': t('year'), onchange: (e) => {
      if (!canLeave()) { drawMenu(); return; }
      app.yearId = e.target.value;
      app.notice = null;
      app.refresh();
    } },
    all.map((y) => [y.id, y.name]), app.yearId)] : []));
}

function draw() {
  drawMenu();
  const page = area.pages[pageName()];
  const left = $('list');
  const panel = $('panel');
  const scroll = drawnPage === pageName() ? panel.scrollTop : 0; // keep the place after a save
  drawnPage = pageName();
  const focused = panel.contains(document.activeElement) ? document.activeElement : null;
  const caret = focused?.type === 'text' || focused?.type === 'textarea' ? [focused.selectionStart, focused.selectionEnd] : null;
  beforeDraw();
  left.setAttribute('aria-busy', String(state === 'loading'));
  left.replaceChildren();
  panel.replaceChildren();
  panel.hidden = false;
  // A wide page puts its form under the list, over the full width ('form': the form in columns).
  document.querySelector('.desk').classList.toggle('wide', Boolean(page.wide));
  document.querySelector('.desk').classList.toggle('stacked', page.wide === 'form');
  const message = (text, action) => {
    panel.hidden = true;
    left.append(el('div', { class: 'sheet' }, el('p', { class: 'empty', role: 'status' }, text), action));
  };
  if (state === 'loading') message(t('loading'));
  else if (state !== 'ready') message(t(state), button('retry', () => app.refresh()));
  else if (page.needsYear && !app.yearId) message(t('year_first'), button('add_year', () => { window.location.hash = 'years'; }));
  else page.render(left, panel);
  // The row with the menu button names the page already.
  const heading = left.querySelector('.register-head h2');
  if (heading?.textContent === $('menu-btn').textContent) heading.classList.add('same');
  if (page.wide === 'form' && !panel.hidden) panel.prepend(button('back_to_list', () => {
    window.scrollTo(0, 0);
    (left.querySelector('.pick[aria-pressed=true]') ?? left.querySelector('button'))?.focus({ preventScroll: true });
  }, 'plain to-list'));
  afterDraw();
  const actions = panel.querySelector('.actions');
  if (actions) panel.append(actions); // last, so it can stay at the bottom edge
  // Keep the cursor where it was if the same field is still there.
  const again = focused?.id && document.getElementById(focused.id);
  if (again && panel.contains(again)) {
    again.focus({ preventScroll: true });
    if (caret) again.setSelectionRange(...caret);
  }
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
    const year = app.yearId;
    const [showMenu] = await Promise.all([
      (menuYear !== year || area.menu.changedBy.includes(pageName())) && area.menu.loadMenu(),
      page.load && (app.yearId || !page.needsYear) && page.load(),
    ]);
    if (mine !== turn) return;
    if (showMenu) {
      showMenu();
      menuYear = year;
    }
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
// The sidebar of small screens. On wide screens it is always there and this changes nothing.
function openMenu(isOpen) {
  if (document.body.classList.contains('menu-open') === isOpen) return;
  document.body.classList.toggle('menu-open', isOpen);
  $('menu-btn').setAttribute('aria-expanded', String(isOpen));
  $('backdrop').hidden = !isOpen;
  document.querySelector('.desk').inert = isOpen;
  if (isOpen) (document.querySelector('.tabs [aria-current]') ?? document.querySelector('.tabs a')).focus();
  else $('menu-btn').focus({ preventScroll: true });
}
function watchMenu() {
  $('menu-btn').addEventListener('click', () => openMenu(true));
  $('backdrop').addEventListener('click', () => openMenu(false));
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') openMenu(false); });
  $('sidebar').addEventListener('click', (event) => { if (event.target.closest('a')) openMenu(false); });
  window.matchMedia('(min-width: 1280px)').addEventListener('change', () => openMenu(false));
}

export async function start(options) {
  area = options;
  watchMenu();
  for (const lang of ['km', 'en']) {
    $(`lang-${lang}`).addEventListener('click', async () => {
      await setLang(lang);
      draw();
      $(`lang-${lang === 'km' ? 'en' : 'km'}`).focus(); // the pressed button is now hidden
    });
  }
  $('logout-btn').addEventListener('click', () => { if (canLeave()) signOut(); });
  const enter = () => {
    app.notice = null;
    area.pages[pageName()].enter?.();
    state = 'loading';
    draw();
    window.scrollTo(0, 0);
    app.refresh();
  };
  onSamePage(enter);
  window.addEventListener('hashchange', () => {
    if (canLeave()) enter();
    else window.history.replaceState(null, '', `#${drawnPage}`);
  });
  // The address does not change when the open tab is pressed again.
  document.addEventListener('click', (event) => {
    const link = event.target.closest(PAGE_LINKS);
    if (!link || link.hash !== window.location.hash) return;
    event.preventDefault();
    if (canLeave()) enter();
  });
  // The browser shows its own words here; a page cannot change them.
  window.addEventListener('beforeunload', (event) => { if (isDirty()) event.preventDefault(); });

  await setLang(currentLang());
  const current = await requireRole(area.role);
  if (current) {
    app.user = current.user;
    $('user-name').textContent = current.user.name || current.user.email;
    // An account named like its role, such as "admin", shows the word once.
    $('user-name').nextElementSibling.hidden = $('user-name').textContent.trim().toLowerCase() === area.role;
    $('content').hidden = false;
    draw();
    await app.refresh();
  }
}
