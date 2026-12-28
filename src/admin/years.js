// Academic years and their two semesters.
import { api } from '../api.js';
import { app, button, byId, day, form, pick, register, remove, save, t } from './ui.js';

let selected = null;

export function render(left, panel) {
  const { years } = app.setup;
  const year = byId(years, selected);
  left.append(...register({
    title: t('years'),
    empty: t('no_years'),
    tools: [button('add_year', () => pick(() => { selected = null; }))],
    items: years.map((y) => ({
      title: y.name,
      note: `${day(y.start_date)} – ${day(y.end_date)}`,
      code: y.is_current ? t('current') : '',
      selected: y.id === selected,
      onPick: () => pick(() => { selected = y.id; }),
    })),
  }).filter(Boolean));

  const term = (n) => year?.terms.find((x) => x.semester === n);
  const semester = (n) => ({
    type: 'group',
    label: t(`semester_${n}`),
    fields: [
      { name: `s${n}_start`, label: t('start_date'), type: 'date', value: term(n)?.start_date },
      { name: `s${n}_end`, label: t('end_date'), type: 'date', value: term(n)?.end_date },
    ],
  });
  panel.append(form({
    title: year ? t('edit_year') : t('add_year'),
    fields: [
      { name: 'name', label: t('year_name'), value: year?.name, hint: t('year_name_hint'), attrs: { maxlength: 30 } },
      { type: 'group', label: t('whole_year'), fields: [
        { name: 'start_date', label: t('start_date'), type: 'date', value: year?.start_date },
        { name: 'end_date', label: t('end_date'), type: 'date', value: year?.end_date },
      ] },
      semester(1),
      semester(2),
      { name: 'is_current', label: t('is_current'), type: 'checkbox', value: year ? year.is_current : years.length === 0 },
    ],
    onSubmit: (v) => save(async () => {
      const { id } = await api(year ? 'PUT' : 'POST', year ? `/years/${year.id}` : '/years', {
        name: v.name,
        start_date: v.start_date,
        end_date: v.end_date,
        is_current: v.is_current === 'on',
        terms: [1, 2].map((n) => ({ semester: n, start_date: v[`s${n}_start`], end_date: v[`s${n}_end`] })),
      });
      if (!year && (v.is_current === 'on' || !app.yearId)) app.yearId = id;
    }),
  }));
  if (year) {
    panel.append(button('delete_year', () => remove(`${t('delete_year')}: ${year.name}?`, async () => {
      await api('DELETE', `/years/${year.id}`);
      selected = null;
    }), 'danger'));
  }
}
