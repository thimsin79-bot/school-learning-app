// Small helpers to draw a week, for every area and for paper.
import { el, nameOf, num, t } from '../ui/index.js';

export const DAYS = [1, 2, 3, 4, 5, 6, 7]; // 1 = Monday, as in the database
export const dayName = (n) => t(`weekday_${n}`);
export const hoursOf = (p) => `${num(p.starts_at)}–${num(p.ends_at)}`;
export const today = () => new Date().getDay() || 7;

// A table with the hours down the side and the days across. cell(day, period) draws one box.
export const weekTable = (days, periods, cell) => el('table', { class: 'week' },
  el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, t('hour')), days.map((d) => el('th', { scope: 'col' }, dayName(d))))),
  el('tbody', {}, periods.map((p) => el('tr', {}, el('th', { scope: 'row' }, hoursOf(p)), days.map((d) => el('td', {}, cell(d, p)))))));

export const entryAt = (week, day, period) => week.entries.find((e) => e.weekday === day && e.period_id === period.id);
export const subjectBox = (e) => (e ? [el('strong', {}, nameOf(e)), e.teacher_name && el('small', {}, e.teacher_name)] : null);

// The week of a teacher over all classes, as a week with its own hours: stages may differ.
export function ownWeek(rows) {
  const key = (r) => `${r.starts_at}-${r.ends_at}`;
  const periods = [...new Map(rows.map((r) => [key(r), { id: key(r), starts_at: r.starts_at, ends_at: r.ends_at }])).values()]
    .sort((a, b) => a.id.localeCompare(b.id));
  const days = DAYS.filter((d) => rows.some((r) => r.weekday === d));
  const cell = (day, p) => rows.filter((r) => r.weekday === day && key(r) === p.id).flatMap((r) => [el('strong', {}, r.class_name), el('small', {}, nameOf(r))]);
  return { days, periods, cell };
}
