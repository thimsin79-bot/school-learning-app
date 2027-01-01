import { num, t } from './app.js';
import { el } from './dom.js';

// The left side: a class register with a title, a total, tools and rows.
// items: { id, title, note, code, onPick, selected, control, number }
// number replaces the running row number. total is a number, or ready text;
// unit turns a number into words, such as people or counted('lesson').
export function register({ title, total, tools = [], items, empty, search, unit = num }) {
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
    oninput: (event) => { search.onChange(event.target.value); filter(event.target.value); },
  });
  function filter(value) {
    const wanted = value.trim().toLowerCase();
    let shown = 0;
    rows.forEach((row, i) => {
      row.hidden = !`${items[i].title} ${items[i].note ?? ''} ${items[i].code ?? ''} ${items[i].words ?? ''}`.toLowerCase().includes(wanted);
      if (!row.hidden) shown += 1;
    });
    if (items.length) {
      count.textContent = unit(shown);
      none.hidden = shown > 0;
      none.textContent = t('no_match');
    }
  }
  if (search?.value) filter(search.value);
  return [
    el('div', { class: 'register-head' }, el('h2', {}, title), count),
    (searchBox || tools.length) && el('div', { class: 'tools' }, searchBox, tools),
    el('div', { class: 'sheet' }, el('ol', {}, rows), none),
  ];
}
