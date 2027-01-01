// Subjects and study hours per week in the chosen year. Each kindergarten level has
// a page of its own; primary, lower and upper secondary have one page each.
import { api, apiGet } from '../api.js';
import { printLoads } from '../shared/print.js';
import { app, button, byId, canLeave, el, form, levelTracks, nameOf, num, pick, register, remove, save, select, t, whole } from '../ui/index.js';

export const needsYear = true;
let hours = [];
let place = null; // "levelId|trackId"
let mode = { type: 'add' }; // add to level { subject_id }, new subject, or edit { id }

// Used by the main menu.
export function showLevel(value) {
  place = value;
  mode = { type: 'add' };
}

export async function load() {
  hours = await apiGet(`/years/${app.yearId}/hours`);
}

// The pages: [{ id, label, places }]
function pages() {
  const list = [];
  for (const p of levelTracks()) {
    const alone = p.level.code.startsWith('K');
    const id = alone ? p.level.id : p.level.stage_id;
    let page = byId(list, id);
    if (!page) list.push(page = { id, label: alone ? p.label : nameOf(byId(app.setup.stages, id)), places: [] });
    page.places.push(p);
  }
  return list;
}
const isIn = (page, h) => page.places.some((p) => p.value === `${h.level_id}|${h.track_id}`);

export function render(left, panel) {
  const all = pages();
  const page = all.find((g) => g.places.some((p) => p.value === place)) ?? all[0];
  const places = page.places;
  if (!places.some((p) => p.value === place)) place = places[0].value;
  const usedIn = (id) => all.filter((g) => hours.some((h) => h.subject_id === id && isIn(g, h)));
  const [level_id, track_id] = place.split('|');
  const rows = hours.filter((h) => h.level_id === level_id && h.track_id === track_id);
  const setHours = (subject_id, hours_per_week, max_score) => api('PUT', `/years/${app.yearId}/hours`,
    { level_id, track_id, subject_id, hours_per_week, max_score });
  // Kindergarten has no number scores yet.
  const scored = !byId(app.setup.levels, level_id).code.startsWith('K');
  const maxField = (value) => scored && { name: 'max_score', label: t('max_score'), type: 'number', required: true,
    check: whole(1, 999, 'err_bad_max'), attrs: { min: 1, max: 999, step: 1 }, hint: t('max_score_hint'), value: String(value) };
  const total = rows.reduce((sum, h) => sum + h.hours_per_week, 0);

  left.append(el('nav', { class: 'pages', 'aria-label': t('subjects') }, all.map((g) => el('button', {
    type: 'button', 'aria-current': g === page && 'page', onclick: () => pickPlace(g.places[0].value, g.id), id: `page-${g.id}`,
  }, g.label))));
  left.append(...register({
    title: `${t('subjects')} ${byId(places.map((p) => ({ ...p, id: p.value })), place).label}`,
    total: `${num(total)} ${t('hours_short')}`,
    empty: t('no_subjects'),
    tools: [
      places.length > 1 && select({ 'aria-label': t('level'), id: 'place', class: 'level', onchange: (e) => pickPlace(e.target.value) }, places.map((p) => [p.value, p.label]), place),
      button('add_to_level', () => pick(() => { mode = { type: 'add' }; })),
      button('new_subject', () => pick(() => { mode = { type: 'new' }; })),
      total > 0 && button('print_loads', () => printLevels(place)),
      hours.length > 0 && button('print_loads_all', () => printLevels()),
    ].filter(Boolean),
    items: rows.map((h) => {
      const subject = byId(app.setup.subjects, h.subject_id);
      return {
        title: nameOf(subject),
        note: [subject.code, scored && `${t('max_score')} ${num(h.max_score)}`, h.is_school_extra && t('school_extra')].filter(Boolean).join(', '),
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
    { name: 'name_km', label: t('name_km'), required: true, value: subject?.name_km },
    { name: 'name_en', label: t('name_en'), required: true, value: subject?.name_en },
  ];
  const subject = mode.type === 'edit' && byId(app.setup.subjects, mode.id);
  if (subject) {
    const here = rows.find((h) => h.subject_id === subject.id);
    const others = usedIn(subject.id).filter((g) => g !== page).map((g) => g.label).join(', ');
    const [km, en] = names(subject);
    if (others) km.hint = `${t('name_shared')} ${others}`;
    panel.append(form({
      key: `subject:${subject.id}`,
      title: `${t('edit_subject')} ${subject.code}`,
      fields: [km, en, here && maxField(here.max_score)],
      serverErrors: { score_locked: ['max_score'], bad_max: ['max_score'] },
      onSubmit: (v) => save(async () => {
        // The maximum first: it is the part that may be refused.
        if (here && scored && Number(v.max_score) !== here.max_score) await setHours(subject.id, here.hours_per_week, Number(v.max_score));
        await api('PUT', `/subjects/${subject.id}`, { name_km: v.name_km, name_en: v.name_en });
      }),
    }));
    if (here) {
      panel.append(button('remove_from_level', () => remove(`${t('remove_from_level')}: ${nameOf(subject)}?`, async () => {
        await setHours(subject.id, null);
        mode = { type: 'add' };
      }), 'danger'));
    }
  } else if (mode.type === 'new') {
    panel.append(form({
      key: 'subject:new',
      title: t('new_subject'),
      serverErrors: { duplicate: ['code'], bad_code: ['code'] },
      fields: [{ name: 'code', label: t('subject_code'), required: true, check: (v) => (/^[a-z][a-z0-9_]*$/i.test(v) ? null : 'err_bad_code'), hint: t('subject_code_hint'), attrs: { maxlength: 20 } }, ...names()],
      onSubmit: (v) => save(async () => {
        const { id } = await api('POST', '/subjects', v);
        mode = { type: 'add', subject_id: id }; // ready to be added to this level
      }, 'subject_saved'),
    }));
  } else {
    // This page's own subjects and new ones come first; those of other pages are apart.
    const used = new Set(rows.map((h) => h.subject_id));
    const free = app.setup.subjects.filter((s) => !used.has(s.id));
    const isOther = (s) => { const g = usedIn(s.id); return g.length > 0 && !g.includes(page); };
    const option = (s) => [s.id, `${nameOf(s)} (${s.code})`];
    const others = free.filter(isOther).map(option);
    panel.append(form({
      key: 'subject:add',
      title: t('add_to_level'),
      fields: [
        { name: 'subject_id', label: t('subject'), type: 'select', required: true, value: mode.subject_id,
          options: [['', t('choose')], ...free.filter((s) => !isOther(s)).map(option), ...(others.length ? [{ label: t('other_subjects'), options: others }] : [])] },
        { name: 'hours', label: t('hours'), type: 'number', required: true, check: whole(0, 60, 'err_bad_hours'), attrs: { min: 0, max: 60, step: 1 } },
        maxField(10),
      ],
      onSubmit: (v) => save(async () => {
        await setHours(v.subject_id, Number(v.hours), scored ? Number(v.max_score) : undefined);
        mode = { type: 'add' };
      }),
    }));
  }
}

// One level, or every level of the year, each on its own sheet. The API sends the subjects by load.
function printLevels(only) {
  const places = levelTracks().filter((p) => !only || p.value === only).map((p) => ({
    stage: byId(app.setup.stages, p.level.stage_id),
    label: p.label,
    rows: hours.filter((h) => h.level_id === p.level.id && h.track_id === p.track.id && h.hours_per_week > 0)
      .map((h) => ({ name: nameOf(byId(app.setup.subjects, h.subject_id)), hours: h.hours_per_week })),
  })).filter((p) => p.rows.length);
  return printLoads(byId(app.setup.years, app.yearId).name, places);
}

function pickPlace(value, pageId) {
  if (!canLeave()) { app.redraw(); return; }
  app.notice = null;
  place = value;
  mode = { type: 'add' };
  app.redraw();
  document.getElementById(pageId ? `page-${pageId}` : 'place').focus();
}
