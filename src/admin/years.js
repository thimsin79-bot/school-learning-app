// Academic years and their two semesters.
import { api } from '../api.js';
import { app, button, byId, counted, day, el, form, pick, register, remove, save, t } from '../ui/index.js';

export const wide = 'form';
let selected = null;

// Every month that has a day in the semester, in order. Same rule as the API.
function monthsOf(term) {
  const [year, first] = term.start_date.split('-').map(Number);
  const [endYear, last] = term.end_date.split('-').map(Number);
  const count = Math.min(12, (endYear - year) * 12 + last - first + 1);
  return Array.from({ length: count }, (_, i) => ((first - 1 + i) % 12) + 1);
}

export function render(left, panel) {
  // The current year first, then the newest.
  const years = [...app.setup.years].sort((a, b) => b.is_current - a.is_current || b.start_date.localeCompare(a.start_date));
  const year = byId(years, selected);
  left.append(...register({
    title: t('years'),
    unit: counted('year'),
    empty: t('no_years'),
    tools: [button('add_year', () => pick(() => { selected = null; }))],
    items: years.map((y) => ({
      title: y.name,
      note: `${day(y.start_date)} – ${day(y.end_date)}`,
      control: y.is_current ? el('span', { class: 'tag new' }, t('current')) : null,
      selected: y.id === selected,
      onPick: () => pick(() => { selected = y.id; }),
    })),
  }).filter(Boolean));

  const term = (n) => year?.terms.find((x) => x.semester === n);
  // Same rules as the API. Each returns a text key, or null.
  const yearEnd = (v, all) => (all.start_date && v <= all.start_date ? 'err_date_order' : null);
  const outside = (v, all) => (all.start_date && all.end_date && (v < all.start_date || v > all.end_date) ? 'err_term_outside_year' : null);
  const termStart = (n) => (v, all) => {
    if (!v) return all[`s${n}_end`] ? 'err_required' : null;
    if (n === 2 && all.s1_end && v <= all.s1_end) return 'err_terms_overlap';
    return outside(v, all);
  };
  const termEnd = (n) => (v, all) => {
    const start = all[`s${n}_start`];
    if (!v) return start ? 'err_required' : null;
    return start && v <= start ? 'err_date_order' : outside(v, all);
  };
  const semester = (n) => ({
    type: 'group',
    label: t(`semester_${n}`),
    fields: [
      { name: `s${n}_start`, label: t('start_date'), type: 'date', checkEmpty: true, check: termStart(n), value: term(n)?.start_date },
      { name: `s${n}_end`, label: t('end_date'), type: 'date', checkEmpty: true, check: termEnd(n), value: term(n)?.end_date },
    ],
  });
  // The months come from the saved dates, so a new semester is saved first.
  const testMonths = (n) => term(n) && ({
    type: 'group',
    label: `${t('test_months')}, ${t(`semester_${n}`)}`,
    fields: monthsOf(term(n)).map((m) => ({ name: `s${n}_m${m}`, label: t(`month_${m}`), type: 'checkbox', value: term(n).test_months.includes(m) })),
  });
  panel.append(form({
    key: `year:${year?.id ?? 'new'}`,
    title: year ? t('edit_year') : t('add_year'),
    serverErrors: { duplicate: ['name'] },
    fields: [
      { name: 'name', label: t('year_name'), required: true, value: year?.name, hint: t('year_name_hint'), attrs: { maxlength: 30 } },
      { type: 'group', label: t('whole_year'), fields: [
        { name: 'start_date', label: t('start_date'), type: 'date', required: true, value: year?.start_date },
        { name: 'end_date', label: t('end_date'), type: 'date', required: true, check: yearEnd, value: year?.end_date },
      ] },
      semester(1),
      testMonths(1),
      semester(2),
      testMonths(2),
      { name: 'is_current', label: t('is_current'), type: 'checkbox', value: year ? year.is_current : years.length === 0 },
    ],
    onSubmit: (v) => save(async () => {
      const { id } = await api(year ? 'PUT' : 'POST', year ? `/years/${year.id}` : '/years', {
        name: v.name,
        start_date: v.start_date,
        end_date: v.end_date,
        is_current: v.is_current === 'on',
        terms: [1, 2].map((n) => ({
          semester: n,
          start_date: v[`s${n}_start`],
          end_date: v[`s${n}_end`],
          test_months: term(n) ? monthsOf(term(n)).filter((m) => v[`s${n}_m${m}`] === 'on') : [],
        })),
      });
      if (!year && (v.is_current === 'on' || !app.yearId)) app.yearId = id;
    }),
  }));
  if (!year?.terms.length) panel.querySelector('.actions').before(el('p', { class: 'hint' }, t('test_months_hint')));
  if (year) {
    panel.append(button('delete_year', () => remove(`${t('delete_year')}: ${year.name}?`, async () => {
      await api('DELETE', `/years/${year.id}`);
      selected = null;
    }), 'danger'));
  }
}
