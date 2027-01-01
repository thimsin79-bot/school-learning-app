// What the dashboards of the admin and of a teacher share.
import { day, el, num, t } from '../ui/index.js';

const percent = (part, all) => Math.round((part / all) * 100);
export const percentOf = (part, all) => `${num(percent(part, all))}%`;

// open: runs before the page is shown, to choose a class there.
export const tile = (page, label, value, note, open) => el('a', { class: 'tile', href: `#${page}`, onclick: open },
  el('span', {}, t(label)), el('strong', {}, value), el('small', {}, note || ' '));

// Columns: how many of the marked students came, for the last days with attendance.
export function daysChart(days) {
  if (!days.length) return el('section', { class: 'card chart' }, el('h3', {}, t('came_chart')), el('p', { class: 'note' }, t('no_attendance_yet')));
  const tip = el('p', { class: 'tip', hidden: true });
  const show = (d, column) => {
    tip.replaceChildren(el('strong', {}, `${num(percent(d.came, d.marked))}%`), ` ${day(d.date)}, ${num(d.came)}/${num(d.marked)}`);
    tip.hidden = false;
    const left = column.offsetLeft + column.offsetWidth / 2 - tip.offsetWidth / 2;
    tip.style.left = `${Math.max(0, Math.min(left, column.offsetParent.offsetWidth - tip.offsetWidth))}px`;
  };
  const last = days.at(-1);
  return el('section', { class: 'card chart' }, el('h3', {}, t('came_chart')), el('p', { class: 'hint' }, t('came_hint')),
    el('div', { class: 'columns', role: 'img', 'aria-label': `${t('came_chart')}: ${day(last.date)} ${num(percent(last.came, last.marked))}%`, onpointerleave: () => { tip.hidden = true; } },
      el('div', { class: 'scale' }, [100, 50, 0].map((n) => el('span', {}, `${num(n)}%`))),
      el('div', { class: 'plot' }, tip, days.map((d) => {
        const value = percent(d.came, d.marked);
        const column = el('div', { class: 'column', onpointerenter: () => show(d, column) },
          d === last && el('b', {}, `${num(value)}%`), el('i', { style: `height: ${value}%` }));
        return column;
      }))),
    el('p', { class: 'ends' }, el('span', {}, day(days[0].date)), days.length > 1 && el('span', {}, day(last.date))),
    el('details', {}, el('summary', {}, t('as_table')), el('table', { class: 'plain-table' },
      el('thead', {}, el('tr', {}, ['day', 'came', 'marked'].map((k) => el('th', { scope: 'col' }, t(k))))),
      el('tbody', {}, [...days].reverse().map((d) => el('tr', {}, el('th', { scope: 'row' }, day(d.date)), el('td', {}, `${num(d.came)} (${num(percent(d.came, d.marked))}%)`), el('td', {}, num(d.marked))))))));
}
