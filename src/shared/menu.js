// The home page (every module, then the functions by level or class), and the same
// functions folded in the sidebar.
// sections: [{ name, rows: [{ id, name, note, links: [{ page, open }] }] }]
// open chooses the class or level on that page; without it the function is off,
// and hint of the row says what to do first.
import { app, byId, canLeave, el, num, t } from '../ui/index.js';

let openRow = null; // the row that is unfolded at the side
let openTile = null; // the level that is open on the home page
const MANY = 6; // with more rows than this, only the names are shown at first

const links = (row) => [
  el('div', { class: 'functions' }, row.links.map(({ page, open }) => (open
    ? el('a', { href: `#${page}`, onclick: (event) => go(event, page, open) }, t(page))
    : el('span', { class: 'off', 'data-page': page }, t(page))))),
  row.hint && row.links.some((l) => !l.open) ? el('p', { class: 'hint' }, t(row.hint)) : '',
];

let again = () => {}; // opens the page that is already shown once more
export const onSamePage = (work) => { again = work; };

function go(event, page, open) {
  if (event.ctrlKey || event.metaKey || event.shiftKey) return; // a new tab or window
  event.preventDefault();
  if (!canLeave()) return;
  open();
  if (window.location.hash === `#${page}`) again();
  else window.location.hash = page;
}

const words = (row) => [el('strong', {}, row.name), row.note ? el('small', {}, row.note) : ''];

// Many levels: a tile for each. The functions of the chosen one open under its stage.
function tiles(rows) {
  const chosen = rows.find((row) => row.id === openTile);
  return [
    el('ul', { class: 'tiles' }, rows.map((row) => el('li', {}, el('button', {
      type: 'button', id: `tile-${row.id}`, 'aria-expanded': String(row === chosen),
      onclick: () => {
        openTile = row === chosen ? null : row.id;
        app.redraw();
        document.getElementById(`tile-${row.id}`)?.focus({ preventScroll: true });
        document.querySelector('.tile-links')?.scrollIntoView({ block: 'nearest' });
      } }, words(row))))),
    chosen ? el('div', { class: 'tile-links', role: 'group', 'aria-label': chosen.name }, el('strong', {}, chosen.name), links(chosen)) : '',
  ];
}

// The modules are the pages of the sidebar, so a new page is here too.
const modules = () => [...document.querySelectorAll('.tabs a')].map((a) => el('a', { href: a.hash }, a.textContent));

export function drawPage(left, panel, all) {
  const sections = all.filter((s) => s.rows.some((row) => row.name)); // the rest is in the modules
  const year = byId(app.setup.years ?? [], app.yearId);
  panel.hidden = true;
  const isLong = sections.flatMap((s) => s.rows).length > MANY;
  left.append(
    el('div', { class: 'register-head' }, el('h2', {}, t('home'))),
    el('p', { class: 'welcome' }, `${t('welcome')} `, el('strong', {}, app.user.name || app.user.email), year && ` – ${t('year')} ${num(year.name)}`),
    el('nav', { class: 'functions modules', 'aria-label': t('home') }, modules()),
    sections.length ? '' : el('p', { class: 'note' }, t('no_class_yet')),
    ...sections.map((s) => el('section', { class: 'stage' }, s.name && el('h3', {}, s.name),
      isLong ? tiles(s.rows) : el('ul', { class: 'grades' }, s.rows.map((row) => el('li', {},
        el('div', { class: 'grade' }, row.name && words(row)), el('div', {}, links(row))))))));
}

export function drawSide(node, sections) {
  const frame = node.closest('.sidebar');
  const place = frame.scrollTop;
  node.hidden = !sections.length;
  node.replaceChildren(...sections.map((s) => el('section', {}, s.name && el('h3', {}, s.name),
    s.rows.map((row) => (row.name
      ? el('details', { name: 'side', open: row.id === openRow, ontoggle: (e) => {
        if (e.target.open) openRow = row.id;
        else if (openRow === row.id) openRow = null;
      } }, el('summary', {}, el('strong', {}, row.name), row.note && el('small', {}, row.note)), links(row))
      : links(row))))));
  frame.scrollTop = place;
}
