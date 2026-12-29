// Students of the school: list, add, edit, link parents, import from CSV.
import { api, apiGet } from '../api.js';
import { decodeFile, readStudents, TEMPLATE } from '../csv.js';
import { addCopyButton, detailFields, drawRoster, splitDetails } from '../teacher/roster.js';
import { printRoster } from '../teacher/print.js';
import { app, button, byId, canLeave, day, el, errorKey, form, levelTracks, nameOf, num, people, pick, register, remove, save, select, t, userOption, usersWithRole } from './ui.js';

export const needsYear = true;
export let wide = true; // the list and the form are separate pages, each over the whole width
let students = [];
let classes = [];
let filter = 'all'; // all, none, a class id, or "levelId|trackId"
let search = '';
let mode = { type: 'students' }; // students, add, edit { id, from }, list, import { classId, rows, report }
let toImport = false;
let listPlace = 0; // how far the list was scrolled when a student was opened

function setMode(next) {
  mode = next;
  wide = mode.type !== 'import';
}
const isForm = () => mode.type === 'add' || mode.type === 'edit';

// The form is a page of its own, so the Back button of the browser leads to the list.
function openForm(next) {
  pick(() => {
    listPlace = window.scrollY;
    setMode({ ...next, from: mode.type });
    window.history.pushState({ form: true }, '');
  });
  window.scrollTo(0, 0);
}
function closeForm() {
  pick(() => setMode({ type: mode.from ?? 'students' }));
  if (!isForm()) window.scrollTo(0, listPlace);
}
// The button asks and closes at once; going back only tidies the browser's history.
function leaveForm() {
  closeForm();
  if (!isForm() && window.history.state?.form) window.history.back();
}
window.addEventListener('popstate', () => {
  if (!isForm() || window.location.hash.slice(1) !== 'students') return;
  closeForm();
  if (isForm()) window.history.pushState({ form: true }, ''); // the user stays
});

export async function load() {
  [students, classes] = await Promise.all([
    apiGet(`/years/${app.yearId}/students`),
    apiGet(`/years/${app.yearId}/classes`),
  ]);
  if (!['all', 'none'].includes(filter) && !byId(classes, filter) && !classes.some((c) => placeKey(c) === filter)) filter = 'all';
  if (mode.type === 'edit' && !byId(students, mode.id)) setMode({ type: 'students' }); // not in this year
}

// Used by the main menu.
export function showLevel(value) {
  filter = value;
  search = '';
}
// Used by the classes page.
export function showClass(id) {
  if (!canLeave()) return;
  filter = id;
  search = '';
  setMode({ type: 'students' });
  window.location.hash = 'students';
}
export function openImport(id) {
  if (!canLeave()) return;
  setMode({ type: 'import', classId: id });
  toImport = true;
  window.location.hash = 'students';
}
// The Students tab opens the list. Only the button of a class leads to the import.
export function enter() {
  if (mode.type !== 'import' || !toImport) setMode({ type: 'students' });
  toImport = false;
}

export function render(left, panel) {
  if (mode.type === 'import') renderImport(left, panel);
  else if (mode.type === 'list') renderList(left, panel);
  else if (isForm()) renderForm(left, panel);
  else renderStudents(left, panel);
}

const classOptions = () => classes.map((c) => [c.id, c.name]);

const placeKey = (c) => `${c.level_id}|${c.track_id}`;
const inFilter = () => students.filter((s) => {
  if (filter === 'all') return true;
  const klass = byId(classes, s.class_id);
  return filter === 'none' ? !s.class_id : s.class_id === filter || (klass && placeKey(klass) === filter);
});
const levelOptions = () => levelTracks().filter((p) => classes.some((c) => placeKey(c) === p.value)).map((p) => [p.value, p.label]);
const classChooser = () => select({ 'aria-label': t('class'), onchange: (e) => { filter = e.target.value; app.redraw(); } },
  [['all', t('all_classes')], ['none', t('no_class')], ...levelOptions(), ...classOptions()], filter);

// Every column of the school's list, one table for each class.
function renderList(left, panel) {
  panel.hidden = true;
  const shown = inFilter();
  const year = byId(app.setup.years, app.yearId).name;
  const groups = [...classes, { id: null, name: t('no_class') }]
    .map((c) => ({ name: c.id ? `${t('class')} ${c.name}` : c.name, year, students: shown.filter((s) => (s.class_id ?? null) === c.id) }))
    .filter((g) => g.students.length);
  drawRoster(left, {
    groups,
    tools: [classChooser(), groups.length > 0 && button('print_students', () => printRoster(groups)), button('back_to_students', () => pick(() => setMode({ type: 'students' })))].filter(Boolean),
    onPick: (s) => openForm({ type: 'edit', id: s.id }),
  });
}

function renderStudents(left, panel) {
  panel.hidden = true;
  const shown = inFilter();
  left.append(...register({
    title: t('students'),
    unit: people,
    empty: t('empty_admin'),
    search: { value: search, onChange: (value) => { search = value; } },
    tools: [
      classChooser(),
      button('add_student', () => openForm({ type: 'add' })),
      button('student_list', () => pick(() => setMode({ type: 'list' }))),
      button('import_students', () => pick(() => setMode({ type: 'import', classId: byId(classes, filter)?.id ?? '' }))),
    ],
    items: shown.map((s) => ({
      title: nameOf(s),
      note: byId(classes, s.class_id)?.name ?? t('no_class'),
      code: s.student_code,
      words: `${s.full_name_km} ${s.full_name_en ?? ''}`,
      onPick: () => openForm({ type: 'edit', id: s.id }),
    })),
  }).filter(Boolean));
  if (app.notice) left.prepend(el('p', { class: 'result', role: 'status' }, t(app.notice.key))); // after deleting a student
}

const levelOf = (c) => levelTracks().find((p) => p.value === placeKey(c))?.label ?? '';
// The class of a new student: the one just used, the one chosen above the list,
// or the only class of the chosen level.
function newClass() {
  const ofLevel = classes.filter((c) => placeKey(c) === filter);
  return byId(classes, mode.classId)?.id ?? byId(classes, filter)?.id ?? (ofLevel.length === 1 ? ofLevel[0].id : '');
}

function renderForm(left, panel) {
  left.append(el('div', { class: 'tools' }, button('back_to_students', leaveForm)));

  const s = mode.type === 'edit' ? byId(students, mode.id) : null;
  const taken = new Set(students.filter((x) => x.id !== s?.id).map((x) => x.auth_user_id));
  panel.append(addCopyButton(form({
    key: `student:${s?.id ?? 'new'}`,
    title: s ? t('edit_student') : t('add_student'),
    serverErrors: { duplicate: ['student_code'], bad_code: ['student_code'] },
    fields: [
      { name: 'class_id', label: t('class'), type: 'select', hint: classes.length ? null : t('no_classes'),
        options: [['', t('no_class')], ...classes.map((c) => [c.id, `${c.name} (${levelOf(c)})`])], value: s ? s.class_id : newClass() },
      { name: 'student_code', label: t('student_code'), required: true, value: s?.student_code,
        check: (v) => (/^[a-z0-9][a-z0-9._/-]*$/i.test(v) ? null : 'err_bad_code'), hint: t('student_code_hint'), attrs: { maxlength: 30 } },
      { name: 'full_name_km', label: t('name_km'), required: true, value: s?.full_name_km },
      { name: 'full_name_en', label: t('name_latin'), value: s?.full_name_en },
      { name: 'sex', label: t('sex'), type: 'select', value: s?.sex, options: [['', t('not_set')], ['M', t('male')], ['F', t('female')]] },
      { name: 'birth_date', label: t('birth_date'), type: 'date', value: s?.birth_date,
        check: (v) => (v > new Date().toISOString().slice(0, 10) ? 'err_future_date' : null) },
      { name: 'auth_user_id', label: t('student_account'), type: 'select', value: s?.auth_user_id, hint: t('student_account_hint'),
        options: [['', t('none')], ...usersWithRole('student').filter((u) => !taken.has(u.id)).map(userOption)] },
      ...detailFields(s?.details),
    ],
    onSubmit: async (v) => {
      const ok = await save(async () => {
        await api(s ? 'PUT' : 'POST', s ? `/students/${s.id}` : '/students', { ...splitDetails(v), academic_year_id: app.yearId });
        if (!s) mode.classId = v.class_id; // the next student is often of the same class
        return v.full_name_km;
      });
      if (ok && !s) { // an empty form is ready for the next student
        window.scrollTo(0, 0);
        document.getElementById('f-student_code')?.focus({ preventScroll: true });
      }
      return ok;
    },
  })));
  if (!s) return;

  const linked = new Set(s.guardians.map((g) => g.parent_user_id));
  const parents = usersWithRole('parent').filter((u) => !linked.has(u.id));
  const chooser = select({ id: 'parent', 'aria-label': t('parents') }, [['', t('choose_parent')], ...parents.map(userOption)]);
  panel.append(
    el('h3', {}, t('parents')),
    s.guardians.length === 0 ? '' : el('ul', { class: 'links-list' }, s.guardians.map((g) => el('li', {},
      el('span', {}, byId(app.setup.users, g.parent_user_id)?.name ?? '?'),
      button('unlink', () => save(() => api('DELETE', `/guardians/${g.id}`).then(() => ''), 'parent_unlinked'))))),
    parents.length
      ? el('div', { class: 'inline' }, chooser, button('link', () => chooser.value
        && save(() => api('POST', `/students/${s.id}/guardians`, { parent_user_id: chooser.value }).then(() => ''), 'parent_linked')))
      : el('p', { class: 'hint' }, t('no_parents')),
    button('delete_student', () => remove(`${t('delete_student')}: ${s.full_name_km} (${s.student_code})?`, async () => {
      await api('DELETE', `/students/${s.id}`);
      setMode({ type: 'students' });
    }), 'danger'));
}

// --- Import -------------------------------------------------------------------

const problem = (row) => row.errors.map((e) => (e === 'other_class' ? `${t('row_other_class')} ${row.other_class}` : t(`row_${e}`))).join(' ');

function renderImport(left, panel) {
  const { report } = mode;
  const back = button('back_to_students', () => pick(() => setMode({ type: 'students' })));
  if (!report) {
    left.append(
      el('div', { class: 'register-head' }, el('h2', {}, t('import_students'))),
      el('div', { class: 'tools' }, back, button('get_template', saveTemplate)),
      el('ol', { class: 'steps' }, ['import_step_1', 'import_step_2', 'import_step_3', 'import_step_4'].map((k) => el('li', {}, t(k)))));
  } else {
    const order = { error: 0, update: 1, new: 2, enroll: 3, same: 4 };
    const rows = [...report.rows].sort((a, b) => order[a.status] - order[b.status] || a.line - b.line);
    left.append(
      el('div', { class: 'register-head' }, el('h2', {}, t(report.saved ? 'import_result' : 'preview')), el('span', { class: 'count' }, num(report.rows.length))),
      el('p', { class: 'summary' }, ['error', 'new', 'update', 'enroll', 'same'].filter((k) => report.counts[k])
        .map((k) => el('span', { class: `tag ${k}` }, `${t(`row_${k}`)} ${num(report.counts[k])}`))),
      el('div', { class: 'tools' }, back),
      el('div', { class: 'sheet preview' }, el('ol', {}, rows.map((r) => el('li', { value: r.line, style: `--line: ${r.line}` },
        el('div', { class: 'pick' },
          el('strong', {}, r.full_name_km || t('row_empty')),
          el('small', {}, [r.full_name_en, r.sex && t(r.sex === 'M' ? 'male' : 'female'), r.birth_date && day(r.birth_date), r.student_code].filter(Boolean).join(', ')),
          r.old_name && el('small', {}, `${t('old_name')} ${r.old_name}`),
          r.errors.length > 0 && el('small', { class: 'error' }, problem(r))),
        el('span', { class: `tag ${r.status}` }, t(`row_${r.status}`)))))));
  }

  const ready = report && !report.saved && report.counts.error === 0;
  const send = (dry_run) => api('POST', '/students/import', { class_id: mode.classId, rows: mode.rows, dry_run });
  const check = async () => {
    mode.report = null;
    app.notice = null;
    if (mode.rows && mode.classId) {
      try {
        mode.report = await send(true);
        app.notice = mode.report.counts.error ? { key: 'import_has_errors', error: true } : { key: 'import_ready' };
      } catch (err) {
        app.notice = { key: errorKey(err), error: true };
      }
    }
    app.redraw();
  };
  const node = form({
    key: 'import',
    isDirty: () => Boolean(mode.rows), // a chosen file that is not imported yet
    errors: mode.rows && !mode.classId ? { class_id: 'choose_class_first' } : null,
    title: t('import_students'),
    submit: 'import_now',
    fields: [
      { name: 'class_id', label: t('class'), type: 'select', value: mode.classId, options: [['', t('choose')], ...classOptions()],
        hint: classes.length ? null : t('no_classes'), attrs: { onchange: (e) => { mode.classId = e.target.value; check(); } } },
      { name: 'file', label: t('csv_file'), type: 'file', hint: mode.fileName ? `${t('chosen_file')} ${mode.fileName}` : t('csv_hint'),
        attrs: { accept: '.csv,.txt,text/csv', onchange: async (e) => {
          const [file] = e.target.files;
          if (!file) return;
          mode.fileName = file.name;
          mode.rows = null;
          try {
            mode.rows = readStudents(decodeFile(await file.arrayBuffer()));
            if (!mode.rows.length) throw new Error('no_rows');
          } catch (err) {
            mode.rows = null;
            mode.report = null;
            app.notice = { key: errorKey({ code: err.message }), error: true };
            app.redraw();
            return;
          }
          if (!mode.classId) {
            app.notice = null;
            app.redraw();
          } else check();
        } } },
    ],
    onSubmit: () => save(async () => {
      const result = await send(false);
      mode.report = result;
      if (!result.saved) throw Object.assign(new Error('errors'), { code: 'invalid' });
      mode.rows = null;
      mode.fileName = null;
    }, 'import_done'),
  });
  node.querySelector('button.main').disabled = !ready;
  panel.append(node);
}

function saveTemplate() {
  const url = URL.createObjectURL(new Blob([TEMPLATE], { type: 'text/csv;charset=utf-8' }));
  el('a', { href: url, download: 'students.csv' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
