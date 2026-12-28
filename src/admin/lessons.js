// Lesson editor, for admins and for teachers (their own subjects only).
import { api, apiGet } from '../api.js';
import { app, button, byId, canLeave, el, errorKey, form, levelTrackName, nameOf, num, people, pick, register, remove, save, select, t, whole } from './ui.js';

const MB = 1024 * 1024;
const FILES = {
  image: { max: 5 * MB, accept: 'image/jpeg,image/png,image/webp' },
  audio: { max: 15 * MB, accept: 'audio/mpeg,audio/mp4,audio/x-m4a,audio/ogg,audio/wav,audio/webm' },
};
let places = [];
let place = null; // { level_id, track_id, subject_id, ... } chosen above the list
let units = [];
let lesson = null; // the full lesson being edited
let mode = { type: 'lesson' }; // lesson or unit, with an id when editing
let fileNotice = null; // { kind, key, error }
let loads = 0; // ignores answers for a choice the user has moved on from

const placeKey = (p) => `${p.level_id}|${p.track_id}`;

// Used by the main menu. The first subject of the level is chosen.
export function showLevel(value) {
  const [level_id, track_id] = value.split('|');
  place = { level_id, track_id };
  mode = { type: 'lesson' };
}

export async function load() {
  loads += 1;
  const mine = loads;
  const wanted = mode;
  const allPlaces = await apiGet('/places');
  if (mine !== loads) return;
  places = allPlaces;
  place = places.find((p) => place && placeKey(p) === placeKey(place) && p.subject_id === place.subject_id)
    ?? places.find((p) => place && placeKey(p) === placeKey(place)) ?? places[0] ?? null;
  const newUnits = place ? await apiGet(`/places/${place.level_id}/${place.track_id}/${place.subject_id}/units`) : [];
  const wantsLesson = wanted.type === 'lesson' && wanted.id;
  const found = wantsLesson && newUnits.some((u) => byId(u.lessons, wanted.id));
  const newLesson = found ? await apiGet(`/lessons/${wanted.id}`) : null;
  if (mine !== loads) return;
  units = newUnits;
  if (mode !== wanted) return; // another form was opened meanwhile
  lesson = newLesson;
  if (wantsLesson && !found) mode = { type: 'lesson' };
}

// Units and empty forms need nothing from the server, so they open at once.
const openNow = (next) => pick(() => {
  mode = next;
  lesson = null;
  fileNotice = null;
});
async function openLesson(id) {
  if (!canLeave()) return;
  const next = { type: 'lesson', id };
  app.notice = null;
  fileNotice = null;
  mode = next;
  await app.refresh();
  if (mode === next) pick(() => {});
}
const nextOrder = (unitId) => Math.max(0, ...byId(units, unitId).lessons.map((l) => l.sort_order)) + 1;

function placeTools() {
  const levels = [...new Map(places.map((p) => [placeKey(p), p])).values()];
  const levelName = (p) => levelTrackName({ name_km: p.level_km, name_en: p.level_en }, { code: p.track_code, name_km: p.track_km, name_en: p.track_en });
  const here = places.filter((p) => placeKey(p) === placeKey(place));
  const change = (next) => {
    if (!canLeave()) { app.redraw(); return; }
    place = next;
    mode = { type: 'lesson' };
    app.notice = null;
    app.refresh();
  };
  return [
    select({ id: 'lesson-level', class: 'level', 'aria-label': t('level'), onchange: (e) => {
      const there = places.filter((p) => placeKey(p) === e.target.value);
      change(there.find((p) => p.subject_id === place.subject_id) ?? there[0]);
    } }, levels.map((p) => [placeKey(p), levelName(p)]), placeKey(place)),
    select({ id: 'lesson-subject', 'aria-label': t('subject'), onchange: (e) => change(here.find((p) => p.subject_id === e.target.value)) },
      here.map((p) => [p.subject_id, nameOf({ name_km: p.subject_km, name_en: p.subject_en })]), place.subject_id),
  ];
}

const titleOf = (row) => nameOf({ name_km: row.title_km, name_en: row.title_en });

export function render(left, panel) {
  if (!place) {
    left.append(...register({ title: t('lessons'), items: [], empty: t('no_places') }).filter(Boolean));
    panel.hidden = true;
    return;
  }
  const all = units.flatMap((u) => u.lessons);
  left.append(...register({
    title: t('lessons'),
    total: num(all.length),
    empty: t('no_units'),
    tools: [...placeTools(), button('add_lesson', () => openNow({ type: 'lesson' })), button('add_unit', () => openNow({ type: 'unit' }))],
    items: units.flatMap((u) => [
      { head: true, title: `${t('unit_no')}${num(u.number)} ${titleOf(u)}`, selected: mode.id === u.id, onPick: () => openNow({ type: 'unit', id: u.id }) },
      ...u.lessons.map((l) => ({
        number: l.sort_order,
        title: titleOf(l),
        note: [l.is_sample && t('sample'), l.completed > 0 && `${t('finished_by')} ${people(l.completed)}`].filter(Boolean).join(', '),
        selected: mode.id === l.id,
        onPick: () => openLesson(l.id),
        control: el('span', { class: `tag ${l.status === 'published' ? 'new' : ''}` }, t(l.status)),
      })),
    ]),
  }).filter(Boolean));
  if (mode.type === 'unit' || !units.length) unitForm(panel);
  else lessonForm(panel);
}

function unitForm(panel) {
  const unit = byId(units, mode.id);
  panel.append(form({
    key: `unit:${unit?.id ?? 'new'}`,
    title: t(unit ? 'edit_unit' : 'add_unit'),
    serverErrors: { duplicate: ['number', 'err_unit_exists'] },
    fields: [
      { name: 'number', label: t('unit_number'), type: 'number', required: true, check: whole(1, 99, 'err_bad_unit_number'), attrs: { min: 1, max: 99 }, value: String(unit?.number ?? Math.max(0, ...units.map((u) => u.number)) + 1) },
      { name: 'title_km', label: t('title_km'), required: true, value: unit?.title_km },
      { name: 'title_en', label: t('title_en'), required: true, value: unit?.title_en },
    ],
    onSubmit: (v) => save(async () => {
      const body = { ...v, number: Number(v.number), level_id: place.level_id, track_id: place.track_id, subject_id: place.subject_id };
      await api(unit ? 'PUT' : 'POST', unit ? `/units/${unit.id}` : '/units', body);
      if (!unit) mode = { type: 'lesson' };
    }),
  }));
  if (unit) {
    panel.append(button('delete_unit', () => remove(`${t('delete_unit')}: ${titleOf(unit)}?`, async () => {
      await api('DELETE', `/units/${unit.id}`);
      mode = { type: 'lesson' };
    }), 'danger'));
  }
}

// The API checks the video number too; this only finds links to other sites.
function videoError(value) {
  try {
    const host = new URL(value).hostname.replace(/^(www|m)\./, '');
    return ['youtu.be', 'youtube.com', 'youtube-nocookie.com'].includes(host) ? null : 'err_bad_video';
  } catch {
    return 'err_bad_video';
  }
}

function lessonForm(panel) {
  const unitId = lesson?.unit_id ?? units.at(-1).id;
  const order = lesson?.sort_order ?? nextOrder(unitId);
  panel.append(form({
    key: `lesson:${lesson?.id ?? 'new'}`,
    title: t(lesson ? 'edit_lesson' : 'add_lesson'),
    serverErrors: { bad_video: ['video_url'] },
    fields: [
      { name: 'unit_id', label: t('unit'), type: 'select', options: units.map((u) => [u.id, `${num(u.number)}. ${titleOf(u)}`]), value: unitId,
        attrs: { onchange: (e) => { if (!lesson) e.target.form.elements.sort_order.value = String(nextOrder(e.target.value)); } } },
      { name: 'sort_order', label: t('lesson_order'), type: 'number', required: true, check: whole(1, 999, 'err_bad_order'), attrs: { min: 1, max: 999 }, value: String(order) },
      { name: 'title_km', label: t('title_km'), required: true, value: lesson?.title_km },
      { name: 'title_en', label: t('title_en'), required: true, value: lesson?.title_en },
      { name: 'body_km', label: t('body_km'), type: 'textarea', value: lesson?.body_km, hint: t('body_hint'), attrs: { lang: 'km' } },
      { name: 'body_en', label: t('body_en'), type: 'textarea', value: lesson?.body_en, attrs: { lang: 'en' } },
      { name: 'video_url', label: t('video_url'), type: 'url', check: videoError, value: lesson?.video_url },
      { name: 'published', label: t('publish'), type: 'checkbox', value: lesson?.status === 'published' },
    ],
    onSubmit: (v) => save(async () => {
      const body = { ...v, sort_order: Number(v.sort_order), status: v.published === 'on' ? 'published' : 'draft' };
      const { id } = await api(lesson ? 'PUT' : 'POST', lesson ? `/lessons/${lesson.id}` : '/lessons', body);
      fileNotice = null;
      mode = { type: 'lesson', id };
    }, lesson ? 'saved' : 'lesson_created'),
  }));
  if (!lesson) return;
  panel.append(el('h3', {}, t('files')), media('image'), media('audio'),
    button('delete_lesson', () => remove(`${t('delete_lesson')}: ${titleOf(lesson)}?`, async () => {
      await api('DELETE', `/lessons/${lesson.id}`);
      mode = { type: 'lesson' };
    }), 'danger'));
}

function media(kind) {
  const url = lesson[`${kind}_url`];
  const id = `file-${kind}`;
  const status = el('p', { class: fileNotice?.error ? 'hint error' : 'hint', role: 'status' }, fileNotice?.kind === kind ? t(fileNotice.key) : '');
  const change = async (work) => {
    status.className = 'hint';
    status.textContent = t('uploading');
    try {
      await work();
      fileNotice = { kind, key: 'saved' };
    } catch (err) {
      fileNotice = { kind, key: errorKey(err), error: true };
    }
    app.notice = null;
    await app.refresh();
  };
  return el('div', { class: 'field media' },
    el('label', { for: id }, t(kind)),
    url && (kind === 'image' ? el('img', { src: url, alt: titleOf(lesson) }) : el('audio', { src: url, controls: true, preload: 'none' })),
    el('input', { type: 'file', id, accept: FILES[kind].accept, 'aria-describedby': `${id}-hint`,
      onchange: (e) => { if (e.target.files[0]) change(() => upload(kind, e.target.files[0])); } }),
    el('p', { class: 'hint', id: `${id}-hint` }, t(`${kind}_hint`)),
    url && button(`remove_${kind}`, () => change(() => api('PUT', `/lessons/${lesson.id}/files`, { kind, key: null })), 'danger'),
    status);
}

// The API signs a form for one file; the browser sends the file straight to storage.
async function upload(kind, file) {
  const stop = (code) => { throw Object.assign(new Error(code), { code }); };
  if (file.size > FILES[kind].max) stop('file_big');
  const path = `/lessons/${lesson.id}/files`;
  const { key, url, fields } = await api('POST', path, { kind, content_type: file.type });
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.append(name, value);
  data.append('file', file);
  const sent = await fetch(url, { method: 'POST', body: data }).catch(() => null);
  if (!sent?.ok) stop('upload');
  await api('PUT', path, { kind, key });
}
