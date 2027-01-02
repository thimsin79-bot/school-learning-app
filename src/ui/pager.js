// Long lists, one page at a time. All rows are on the page already; the rest is hidden,
// so the search box still looks through the whole list.
import { num, t } from './app.js';
import { button, el, select } from './dom.js';

const SIZES = [25, 50, 100];
let size = SIZES[0]; // the same for every list
const places = new Map(); // list name -> { scope, page, selected }, kept while the page is drawn again

// The numbers to show: the first, the last, and those beside the open page. 0 is a gap.
export function pageNumbers(page, last) {
  const near = [...new Set([1, page - 1, page, page + 1, last])].filter((n) => n >= 1 && n <= last);
  return near.flatMap((n, i) => (i && n - near[i - 1] > 1 ? [0, n] : [n]));
}

// name: which list. scope: the filter above it; another one starts at page 1 again.
// selected(): place of the open row among the found ones, or -1. Its page is shown when it is opened.
// onPage(from, to) shows these rows of the found ones. Returns { node, show }:
// show(total, isNew) draws the buttons; isNew: another search, so from page 1.
export function pager({ name, scope = '', selected = () => -1, onPage }) {
  const node = el('nav', { class: 'pager', 'aria-label': t('list_pages') });
  const old = places.get(name);
  const place = old?.scope === scope ? old : { scope, page: 1, selected: -1 };
  places.set(name, place);
  let total = 0;

  function go(page, focus) {
    place.page = page;
    draw();
    // The pressed button was drawn again: keep the focus in the row of buttons.
    if (focus) (node.querySelector(focus) ?? node.querySelector('[aria-current]'))?.focus({ preventScroll: true });
  }
  function draw() {
    const last = Math.max(1, Math.ceil(total / size));
    place.page = Math.min(Math.max(1, place.page), last);
    const { page } = place;
    const from = (page - 1) * size;
    const to = Math.min(from + size, total);
    onPage(from, to);
    node.hidden = total <= SIZES[0];
    if (node.hidden) return;
    const step = (key, next) => {
      const b = button(key, () => go(next, `.${key}:not([disabled])`), `plain ${key}`);
      b.disabled = next < 1 || next > last;
      return b;
    };
    node.replaceChildren(
      el('span', { class: 'range', role: 'status' }, `${num(from + 1)}–${num(to)} / ${num(total)}`),
      el('div', { class: 'pages' }, step('page_back', page - 1),
        pageNumbers(page, last).map((n) => (n
          ? el('button', { type: 'button', 'aria-label': `${t('page')} ${num(n)}`, 'aria-current': n === page && 'page', onclick: () => go(n, '[aria-current]') }, num(n))
          : el('span', { 'aria-hidden': 'true' }, '…'))),
        step('page_next', page + 1)),
      el('label', {}, `${t('rows_per_page')} `, select({ onchange: (e) => {
        size = Number(e.target.value);
        place.page = Math.floor(from / size) + 1; // the same rows stay in view
        go(place.page, 'select');
      } }, SIZES.map((n) => [n, num(n)]), size)));
  }
  return {
    node,
    show(count, isNew) {
      total = count;
      const at = selected();
      if (isNew) place.page = 1;
      else if (at >= 0 && at !== place.selected) place.page = Math.floor(at / size) + 1;
      place.selected = at;
      draw();
    },
  };
}
