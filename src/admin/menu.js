// The main menu, on its own page and folded in the sidebar.
// sections: [{ name, rows: [{ id, name, note, links: [{ page, open }] }] }]
// open chooses the class or level on that page; without it the function is off.
import { canLeave, el, t } from './ui.js';

let openRow = null; // the row that is unfolded at the side

const links = (row) => el('div', { class: 'functions' }, row.links.map(({ page, open }) => (open
  ? el('a', { href: `#${page}`, onclick: (event) => go(event, page, open) }, t(page))
  : el('span', { class: 'off', 'data-page': page }, t(page)))));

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

export function drawPage(left, panel, sections) {
  panel.hidden = true;
  left.append(
    el('div', { class: 'register-head' }, el('h2', {}, t('main_menu'))),
    sections.length ? '' : el('p', { class: 'note' }, t('no_class_yet')),
    ...sections.map((s) => el('section', { class: 'stage' }, s.name && el('h3', {}, s.name),
      el('ul', { class: 'grades' }, s.rows.map((row) => el('li', {},
        el('div', { class: 'grade' }, row.name && el('strong', {}, row.name), row.note && el('small', {}, row.note)), links(row)))))));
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
