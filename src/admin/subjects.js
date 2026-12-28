// Subjects and study hours per week, for one level in the chosen year.
import { api, apiGet } from '../api.js';
import { app, button, byId, el, form, levelTracks, nameOf, num, pick, register, remove, save, select, t } from './ui.js';

export const needsYear = true;
let hours = [];
let place = null; // "levelId|trackId"
let mode = { type: 'add' }; // add to level, new subject, or edit { id }

export async function load() {
  hours = await apiGet(`/years/${app.yearId}/hours`);
}

export function render(left, panel) {
  const places = levelTracks();
  place ??= places[0].value;
  const [level_id, track_id] = place.split('|');
  const rows = hours.filter((h) => h.level_id === level_id && h.track_id === track_id);
  const setHours = (subject_id, hours_per_week) => api('PUT', `/years/${app.yearId}/hours`,
    { level_id, track_id, subject_id, hours_per_week });
  const total = rows.reduce((sum, h) => sum + h.hours_per_week, 0);

  left.append(...register({
    title: t('subjects'),
    total: `${num(total)} ${t('hours_short')}`,
    empty: t('no_subjects'),
    tools: [
      select({ 'aria-label': t('level'), id: 'place', onchange: (e) => pickPlace(e.target.value) }, places.map((p) => [p.value, p.label]), place),
      button('add_to_level', () => pick(() => { mode = { type: 'add' }; })),
      button('new_subject', () => pick(() => { mode = { type: 'new' }; })),
    ],
    items: rows.map((h) => {
      const subject = byId(app.setup.subjects, h.subject_id);
      return {
        title: nameOf(subject),
        note: h.is_school_extra ? `${subject.code}, ${t('school_extra')}` : subject.code,
        selected: mode.id === subject.id,
        onPick: () => pick(() => { mode = { type: 'edit', id: subject.id }; }),
        control: el('input', {
          type: 'number', class: 'hours', min: 0, max: 60, step: 1, value: String(h.hours_per_week),
          'aria-label': `${nameOf(subject)}: ${t('hours')}`,
          onchange: async (e) => {
            const value = e.target.value === '' ? NaN : Number(e.target.value);
            const ok = await save(() => setHours(subject.id, value));
            if (!ok) e.target.value = String(h.hours_per_week);
          },
        }),
      };
    }),
  }).filter(Boolean));

  const names = (subject) => [
    { name: 'name_km', label: t('name_km'), value: subject?.name_km },
    { name: 'name_en', label: t('name_en'), value: subject?.name_en },
  ];
  const subject = mode.type === 'edit' && byId(app.setup.subjects, mode.id);
  if (subject) {
    panel.append(form({
      title: `${t('edit_subject')} ${subject.code}`,
      fields: names(subject),
      onSubmit: (v) => save(() => api('PUT', `/subjects/${subject.id}`, v)),
    }));
    if (rows.some((h) => h.subject_id === subject.id)) {
      panel.append(button('remove_from_level', () => remove(`${t('remove_from_level')}: ${nameOf(subject)}?`, async () => {
        await setHours(subject.id, null);
        mode = { type: 'add' };
      }), 'danger'));
    }
  } else if (mode.type === 'new') {
    panel.append(form({
      title: t('new_subject'),
      fields: [{ name: 'code', label: t('subject_code'), hint: t('subject_code_hint'), attrs: { maxlength: 20 } }, ...names()],
      onSubmit: (v) => save(async () => {
        await api('POST', '/subjects', v);
        mode = { type: 'add' };
      }, 'subject_saved'),
    }));
  } else {
    const used = new Set(rows.map((h) => h.subject_id));
    panel.append(form({
      title: t('add_to_level'),
      fields: [
        { name: 'subject_id', label: t('subject'), type: 'select',
          options: [['', t('choose')], ...app.setup.subjects.filter((s) => !used.has(s.id)).map((s) => [s.id, `${nameOf(s)} (${s.code})`])] },
        { name: 'hours', label: t('hours'), type: 'number', attrs: { min: 0, max: 60, step: 1 } },
      ],
      onSubmit: (v) => save(() => {
        if (!v.subject_id || v.hours === '') throw Object.assign(new Error('missing'), { code: 'missing' });
        return setHours(v.subject_id, Number(v.hours));
      }),
    }));
  }
}

function pickPlace(value) {
  app.notice = null;
  place = value;
  mode = { type: 'add' };
  app.redraw();
  document.getElementById('place').focus();
}
