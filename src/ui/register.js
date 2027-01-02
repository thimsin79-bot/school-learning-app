import { num, t } from './app.js';
import { el } from './dom.js';
import { pager } from './pager.js';

// The left side: a class register with a title, a total, tools and rows.
// items: { id, title, note, code, onPick, selected, control, number }
// number replaces the running row number. total is a number, or ready text;
// unit turns a number into words, such as people or counted('lesson').
// A list with a search box is shown in pages; scope: the filter above it.
export function register({ title, total, tools = [], items, empty, search, scope, unit = num }) {
  const rows = items.map((item) => {
    const words = [el('strong', {}, item.title), item.note && el('small', {}, item.note)];
    return el('li', {
      class: [item.selected && 'selected', item.head && 'head', item.number && 'numbered'].filter(Boolean).join(' ') || null,
      style: item.number ? `--line: ${item.number}` : null,
    },
      item.onPick
        ? el('button', { type: 'button', class: 'pick', onclick: item.onPick, 'aria-pressed': String(Boolean(item.selected)) }, words)
        : el('div', { class: 'pick' }, words),
      item.control ?? el('span', { class: 'code' }, item.code ?? ''));
  });
  const count = el('span', { class: 'count' }, typeof total === 'string' ? total : unit(total ?? items.length));
  const none = el('p', { class: 'empty', hidden: items.length > 0 }, empty ?? '');
  const searchBox = search && el('input', {
    type: 'search', 'aria-label': t('search'), placeholder: t('search'), value: search.value,
    oninput: (event) => { search.onChange(event.target.value); filter(event.target.value, true); },
  });
  const list = el('ol', {}, rows);
  let found = [];
  const pages = search && pager({ name: title, scope, selected: () => found.findIndex((row) => items[rows.indexOf(row)].selected), onPage: (from, to) => {
    const open = new Set(found.slice(from, to));
    rows.forEach((row) => { row.hidden = !open.has(row); });
    list.style.counterReset = `roll ${from}`; // the row numbers go on from the page before
  } });
  function filter(value, isNew) {
    const wanted = value.trim().toLowerCase();
    found = rows.filter((row, i) => `${items[i].title} ${items[i].note ?? ''} ${items[i].code ?? ''} ${items[i].words ?? ''}`.toLowerCase().includes(wanted));
    pages.show(found.length, isNew);
    if (items.length) {
      count.textContent = unit(found.length);
      none.hidden = found.length > 0;
      none.textContent = t('no_match');
    }
  }
  if (search) filter(search.value);
  return [
    el('div', { class: 'register-head' }, el('h2', {}, title), count),
    (searchBox || tools.length) && el('div', { class: 'tools' }, searchBox, tools),
    el('div', { class: 'sheet' }, list, none),
    pages?.node,
  ];
}
