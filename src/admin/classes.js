// Classes of the chosen year, with a homeroom teacher and one teacher per subject.
import { api, apiGet } from '../api.js';
import { app, button, byId, canLeave, counted, el, errorKey, form, levelTrackName, levelTracks, nameOf, people, pick, register, remove, save, select, stageNames, t, userOption, usersWithRole } from '../ui/index.js';
import { openImport, showClass } from './students.js';

export const needsYear = true;
let classes = [];
let selected = null;
let level = 'all'; // all, or "levelId|trackId"
let subjects = [];
let lastTeacher = null; // subject whose teacher was just changed: { id, key, error }

const placeKey = (c) => `${c.level_id}|${c.track_id}`;
// Used by the main menu.
export function showLevel(value) {
  level = value;
  selected = null;
}

export async function load() {
  classes = await apiGet(`/years/${app.yearId}/classes`);
  if (!byId(classes, selected)) selected = null;
  subjects = selected ? await apiGet(`/classes/${selected}/subjects`) : [];
}

export function render(left, panel) {
  const placeOf = (c) => levelTrackName(byId(app.setup.levels, c.level_id), byId(app.setup.tracks, c.track_id));
  const chosen = byId(classes, selected);
  left.append(...register({
    title: t('classes'),
    unit: counted('class'),
    empty: t('no_classes'),
    tools: [select({ id: 'class-level', class: 'level', 'aria-label': t('level'), onchange: (e) => {
      if (!canLeave()) { app.redraw(); return; }
      app.notice = null;
      showLevel(e.target.value);
      app.redraw();
    } }, [['all', t('all_levels')], ...levelTracks().map((p) => [p.value, p.label])], level),
    button('add_class', () => pick(() => { selected = null; }))],
    items: classes.filter((c) => level === 'all' || placeKey(c) === level).map((c) => ({
      title: c.name,
      note: [placeOf(c), byId(app.setup.users, c.homeroom_teacher_id)?.name].filter(Boolean).join(', '),
      code: people(c.students),
      selected: c.id === selected,
      onPick: async () => {
        if (!canLeave()) return;
        app.notice = null;
        lastTeacher = null;
        selected = c.id;
        await app.refresh();
        document.getElementById('panel').scrollIntoView({ block: 'nearest' });
        if (window.innerWidth < 960) document.getElementById('panel').scrollIntoView();
      },
    })),
  }).filter(Boolean));

  // For an open class only teachers of its stage. A new class has no level yet, so
  // the stages are shown and the API checks.
  const stage = chosen && byId(app.setup.levels, chosen.level_id).stage_id;
  const teachers = [['', t('none')], ...usersWithRole('teacher').filter((u) => !stage || u.stage_ids.includes(stage))
    .map((u) => (stage ? userOption(u) : [u.id, `${userOption(u)[1]}, ${stageNames(u) || t('no_stage')}`]))];
  const homeroom = { name: 'homeroom_teacher_id', label: t('homeroom'), type: 'select', options: teachers, value: chosen?.homeroom_teacher_id };
  const name = { name: 'name', label: t('class_name'), required: true, value: chosen?.name, hint: t('class_name_hint'), attrs: { maxlength: 40 } };

  if (!chosen) {
    panel.append(form({
      key: 'class:new',
      title: t('add_class'),
      serverErrors: { duplicate: ['name'], wrong_stage: ['homeroom_teacher_id'] },
      fields: [
        { name: 'place', label: t('level'), type: 'select', required: true, value: level === 'all' ? '' : level, options: [['', t('choose')], ...levelTracks().map((p) => [p.value, p.label])] },
        name, homeroom,
      ],
      onSubmit: (v) => save(async () => {
        const [level_id, track_id] = v.place.split('|');
        await api('POST', '/classes', { academic_year_id: app.yearId, level_id, track_id, name: v.name, homeroom_teacher_id: v.homeroom_teacher_id });
        if (level !== v.place) level = 'all'; // the new class must be in the list
        return v.name;
      }, 'class_added'),
    }));
    return;
  }

  panel.append(
    form({
      key: `class:${chosen.id}`,
      serverErrors: { duplicate: ['name'] },
      title: `${chosen.name}, ${placeOf(chosen)}`,
      fields: [name, homeroom],
      onSubmit: (v) => save(() => api('PUT', `/classes/${chosen.id}`, v)),
    }),
    el('div', { class: 'links' },
      button('see_students', () => showClass(chosen.id)),
      button('import_students', () => openImport(chosen.id))),
    el('h3', {}, t('subject_teachers')),
    teachers.length === 1 ? el('p', { class: 'hint' }, t('no_stage_teachers')) : el('ul', { class: 'teachers' }, subjects.map((s) => el('li', {},
      el('label', { for: `t-${s.subject_id}`, class: s.hours_per_week === null ? 'child' : null }, nameOf(s)),
      select({
        id: `t-${s.subject_id}`,
        onchange: async (e) => {
          const node = e.target;
          try {
            await api('PUT', `/classes/${chosen.id}/teachers`, { subject_id: s.subject_id, teacher_id: node.value });
            lastTeacher = { id: s.subject_id, key: 'saved' };
          } catch (err) {
            lastTeacher = { id: s.subject_id, key: errorKey(err), error: true };
          }
          app.notice = null;
          await app.refresh();
          document.getElementById(`t-${s.subject_id}`)?.focus({ preventScroll: true });
        },
      }, teachers, s.teacher_id),
      lastTeacher?.id === s.subject_id && el('small', { role: 'status', class: lastTeacher.error ? 'error' : null }, t(lastTeacher.key))))),
    button('delete_class', () => remove(`${t('delete_class')}: ${chosen.name}?`, async () => {
      await api('DELETE', `/classes/${chosen.id}`);
      selected = null;
    }), 'danger'));
}
