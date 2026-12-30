// Shared state and building blocks for the admin pages.
export const app = {
  dict: {},
  lang: 'km',
  setup: null, // years, levels, tracks, subjects, users
  yearId: null, // the year chosen in the menu
  notice: null, // { key, error, detail } shown under the form
  refresh: async () => {}, // load the data again, then draw
  redraw: () => {}, // draw again with the same data
};

export const t = (key) => app.dict[key] ?? key;
export const nameOf = (row) => (app.lang === 'en' && (row.name_en || row.full_name_en)) || row.name_km || row.full_name_km || row.name;
export const people = (n) => `${num(n)} ${t(Number(n) === 1 ? 'person' : 'people')}`; // 1 student, 2 students
export const num = (value) => (app.lang === 'km' ? String(value).replace(/\d/g, (d) => '០១២៣៤៥៦៧៨៩'[d]) : String(value));
// For the total above a list: counted('lesson')(7) is "7 lessons".
export const counted = (word) => (n) => `${num(n)} ${t(Number(n) === 1 ? `count_${word}` : `count_${word}_many`)}`;
export const day = (iso) => num(iso.split('-').reverse().join('/'));
export const byId = (list, id) => list.find((item) => item.id === id);
export const loginName = (email) => email.replace(/@school\.invalid$/, '');
export const usersWithRole = (role) => app.setup.users.filter((u) => u.role === role);
export const userOption = (u) => [u.id, `${u.name} (${loginName(u.email)})`];

// Check boxes for the stages of a teacher, and reading them back.
export const stageFields = (chosen = []) => ({ type: 'group', name: 'stages', label: t('teacher_stages'),
  fields: app.setup.stages.map((s) => ({ name: `stage_${s.code}`, label: nameOf(s), type: 'checkbox', value: chosen.includes(s.id) })) });
export function readStages(values) {
  const ids = app.setup.stages.filter((s) => values[`stage_${s.code}`] === 'on').map((s) => s.id);
  if (!ids.length) throw Object.assign(new Error('no stage'), { code: 'stage_missing' });
  return ids;
}
export const stageNames = (user) => app.setup.stages.filter((s) => user.stage_ids.includes(s.id)).map(nameOf).join(', ');

// "Grade 11 Science": every level and track pair the curriculum has.
export function levelTracks() {
  const { levels, tracks, level_tracks: pairs } = app.setup;
  return levels.flatMap((level) => tracks
    .filter((track) => pairs.some((p) => p.level_id === level.id && p.track_id === track.id))
    .map((track) => ({ value: `${level.id}|${track.id}`, level, track, label: levelTrackName(level, track) })));
}
export const levelTrackName = (level, track) => (track.code === 'COMMON' ? nameOf(level) : `${nameOf(level)} ${nameOf(track)}`);

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'class') node.className = value;
    else if (key === 'value') node.value = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

// options: [value, label], or { label, options } for a titled group.
export function select(props, options, value) {
  const one = ([v, label]) => el('option', { value: v }, label);
  const node = el('select', props, options.map((o) => (Array.isArray(o) ? one(o) : el('optgroup', { label: o.label }, o.options.map(one)))));
  node.value = value ?? '';
  return node;
}

export const button = (key, onclick, kind = 'plain') => el('button', { type: 'button', class: kind, onclick }, t(key));

const ERROR_KEYS = new Set(['duplicate', 'in_use', 'missing', 'too_long', 'invalid', 'bad_date', 'date_order',
  'term_outside_year', 'terms_overlap', 'bad_code', 'bad_hours', 'bad_track', 'wrong_role', 'network',
  'unauthorized', 'forbidden', 'not_found', 'no_rows', 'too_many_rows', 'encoding', 'columns', 'exists',
  'bad_score', 'score_conflict', 'score_locked', 'not_in_class', 'no_scores', 'bad_max', 'no_test', 'bad_month', 'month_locked', 'results_locked', 'reason_missing',
  'status_changed', 'not_complete', 'score_needed', 'wrong_stage', 'stage_in_use', 'stage_missing', 'sessions_open', 'day_closed', 'attendance_conflict',
  'bad_phone', 'bad_username', 'bad_password', 'bad_number', 'bad_video', 'file_type', 'file_missing', 'file_big', 'upload', 'same_choice', 'no_questions', 'already_sent', 'work_marked', 'empty_work', 'max_too_low', 'too_many_photos', 'bad_timetable', 'time_in_use', 'rules_locked', 'bad_rules', 'bad_picture', 'has_teacher', 'account_linked', 'nothing_marked', 'periods_overlap', 'bad_time']);
export function errorKey(err) {
  if (!ERROR_KEYS.has(err.code)) console.error(err);
  return ERROR_KEYS.has(err.code) ? `err_${err.code}` : 'err_server';
}

// --- Unsaved changes ------------------------------------------------------------
// The open form is watched. Leaving it asks first; drawing the same form again
// (language, a filter, an uploaded file) puts back what was typed.
let open = null; // { node, key, start, isDirty }
let kept = null; // { key, values, errors } of a form that is being drawn again
let sending = null; // the form whose answer we are waiting for

function read(node) {
  const values = {};
  for (const input of node.elements) {
    if (!input.name || input.dataset.ignore !== undefined) continue;
    if (input.type === 'radio') values[input.name] = input.checked ? input.value : values[input.name] ?? '';
    else values[input.name] = input.type === 'checkbox' ? input.checked : input.value;
  }
  return values;
}
function changes({ node, start }) {
  return Object.fromEntries(Object.entries(read(node)).filter(([name, value]) => value !== start[name]));
}
export function isDirty() {
  if (!open) return Boolean(kept);
  return open.isDirty ? open.isDirty() : Object.keys(changes(open)).length > 0;
}
// True if the form may be thrown away: nothing was changed, or the user agrees.
export function canLeave() {
  // eslint-disable-next-line no-alert
  if (isDirty() && !window.confirm(t('unsaved_leave'))) return false;
  open = null;
  kept = null;
  return true;
}
// The frame calls these around every drawing.
export function beforeDraw() {
  if (!open) return;
  const values = open.isDirty ? {} : changes(open);
  kept = Object.keys(values).length ? { key: open.key, values, errors: open.node.fieldErrors } : null;
  open = null;
}
export function afterDraw() {
  if (!open) return;
  open.start = read(open.node); // again, because a page may add boxes to its form, such as a picture
  if (kept?.key === open.key) {
    for (const [name, value] of Object.entries(kept.values)) {
      const input = open.node.elements[name];
      if (typeof value === 'boolean') input.checked = value;
      else if (input) input.value = value;
    }
    showErrors(open.node, kept.errors);
  }
  kept = null;
}

// Runs a change, then loads and draws again with a message. Returns true if it worked.
export async function save(action, key = 'saved') {
  try {
    const detail = await action();
    app.notice = { key, detail: typeof detail === 'string' ? detail : '' };
    if (sending && open?.node === sending) open.start = read(sending); // saved, so not dirty
  } catch (err) {
    app.notice = { key: errorKey(err), error: true, code: err.code, rows: err.rows };
    app.showNotice?.();
    return false;
  }
  await app.refresh();
  return true;
}

export async function remove(question, action) {
  // eslint-disable-next-line no-alert
  if (!window.confirm(question)) return;
  await save(action, 'deleted');
}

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

// A star after the name of a box that must be filled in.
const star = (field) => field.required && el('span', { class: 'star', 'aria-hidden': 'true' }, ' *');

function control(field, id) {
  const common = { id, name: field.name, 'aria-required': field.required ? 'true' : null, 'aria-describedby': field.hint ? `${id}-hint` : null, ...field.attrs };
  if (field.type === 'select') return select(common, field.options, field.value);
  if (field.type === 'textarea') return el('textarea', { rows: 6, maxlength: 20000, ...common, value: field.value ?? '' });
  return el('input', { type: field.type ?? 'text', maxlength: field.type ? null : 100, autocomplete: 'off', ...common, value: field.value ?? '' });
}

function fieldRow(field) {
  const id = `f-${field.name}`;
  const props = (kind) => ({ class: `field ${kind}`, 'data-field': field.name });
  if (field.type === 'group') return el('fieldset', { class: `field pair ${field.name ?? ''}` }, el('legend', {}, field.label), field.fields.map(fieldRow));
  if (field.type === 'radios') {
    return el('fieldset', props('roles'), el('legend', {}, field.label, star(field)), field.options.map(([value, label]) => el('label', {},
      el('input', { type: 'radio', name: field.name, value, checked: field.value === value }), el('span', {}, label))));
  }
  if (field.type === 'checkbox') {
    return el('label', { class: 'check' }, el('input', { type: 'checkbox', name: field.name, checked: field.value, onchange: field.onchange, 'data-ignore': field.ignore }), el('span', {}, field.label));
  }
  return el('div', props(''), el('label', { for: id }, field.label, star(field)), control(field, id),
    field.hint && el('p', { class: 'hint', id: `${id}-hint` }, field.hint));
}

// --- Checking -------------------------------------------------------------------

// For the check of a number field.
export const whole = (min, max, key) => (value) => (/^\d+$/.test(value) && Number(value) >= min && Number(value) <= max ? null : key);

// Returns { fieldName: text key } for every field that is not right.
function findErrors(fields, node, values) {
  const errors = {};
  for (const field of fields) {
    const input = node.elements[field.name];
    const value = values[field.name] ?? '';
    let key = null;
    if (input.validity?.badInput) key = field.type === 'date' ? 'err_bad_date' : field.check('');
    else if (!value) key = field.required ? (['select', 'radios'].includes(field.type) ? 'err_choose' : 'err_required') : null;
    // The same years as in the API: 0024 is a typing mistake.
    if (!key && value && field.type === 'date' && (value < '1900-01-01' || value > '2100-12-31')) key = 'err_bad_date';
    // Some empty boxes depend on another one, such as the end of a semester.
    if (!key && (value || field.checkEmpty)) key = field.check?.(value, values, input) ?? null;
    if (key) errors[field.name] = key;
  }
  return errors;
}

const rowOf = (node, name) => node.querySelector(`[data-field="${name}"]`);
const inputsOf = (row) => row.querySelectorAll('input, select, textarea');
function clearError(node, name) {
  const row = rowOf(node, name);
  if (!node.fieldErrors?.[name] || !row) return;
  delete node.fieldErrors[name];
  row.classList.remove('invalid');
  row.querySelector('.field-error').remove();
  for (const input of inputsOf(row)) {
    input.removeAttribute('aria-invalid');
    const rest = (input.getAttribute('aria-describedby') ?? '').split(' ').filter((id) => id !== `f-${name}-error`).join(' ');
    if (rest) input.setAttribute('aria-describedby', rest);
    else input.removeAttribute('aria-describedby');
  }
}
// A key may carry a number after a colon: "err_over_max:10".
function errorText(key) {
  const [name, value] = key.split(':');
  return value ? `${t(name)} ${num(value)}` : t(name);
}
function showErrors(node, errors, focus = false) {
  for (const name of Object.keys(node.fieldErrors ?? {})) clearError(node, name);
  node.fieldErrors = { ...errors };
  for (const [name, key] of Object.entries(node.fieldErrors)) {
    const row = rowOf(node, name);
    const id = `f-${name}-error`;
    row.classList.add('invalid');
    row.append(el('p', { class: 'field-error', id, role: 'alert' }, errorText(key)));
    for (const input of inputsOf(row)) {
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', [input.getAttribute('aria-describedby'), id].filter(Boolean).join(' '));
    }
  }
  if (focus) node.querySelector('[aria-invalid]')?.focus();
}

// onSubmit gets the plain values. It should call save().
// key names the form, so its typed text can be kept when it is drawn again.
// serverErrors: { code: [field, text key] } puts an answer of the API beside a field.
// The API may also name wrong rows; rowField(id) gives the field of a row.
// onRefused runs after those errors are shown.
// body replaces the usual list of boxes, for example with a table.
// A field may have required, and check(value, values, input) that returns a text key.
// live(value) does the same while the user is typing, for what is wrong already.
export function form({ key, title, fields: rows, submit = 'save', onSubmit, notice = true, serverErrors = {}, errors, isDirty: dirty, body, rowField, onRefused }) {
  const fields = rows.filter(Boolean).flatMap((f) => f.fields ?? f);
  const send = el('button', { type: 'submit', class: 'main', form: 'panel-form' }, t(submit));
  const result = el('p', { class: 'result', role: 'status' });
  const node = el('form', {
    id: 'panel-form',
    novalidate: true,
    oninput: (event) => fixed(event),
    onchange: (event) => fixed(event),
    method: 'post',
    onsubmit: async (event) => {
      event.preventDefault();
      if (send.disabled) return;
      const values = Object.fromEntries([...new FormData(node)].map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v]));
      const wrong = findErrors(fields, node, values);
      showErrors(node, wrong, true);
      if (Object.keys(wrong).length) {
        app.notice = null;
        result.className = 'result error';
        result.textContent = t('err_fields');
        return;
      }
      send.disabled = true;
      app.notice = null;
      result.className = 'result';
      result.textContent = t('saving');
      app.showNotice = showNotice;
      sending = node;
      const ok = await onSubmit(values, node);
      sending = null;
      send.disabled = false;
      const [name, text] = (ok === false && serverErrors[app.notice?.code]) || [];
      if (name) showErrors(node, { [name]: text ?? app.notice.key }, true);
      if (ok === false && rowField && app.notice?.rows) {
        showErrors(node, Object.fromEntries(app.notice.rows.map((id) => [rowField(id), app.notice.key])), true);
      }
      if (ok === false) onRefused?.(app.notice?.code);
    },
  }, el('h2', {}, title), body ?? rows.filter(Boolean).map(fieldRow),
  // The frame moves this bar to the end of the panel, where it stays in view.
  el('div', { class: 'actions' }, result, send));
  function fixed(event) {
    const name = event.target.closest('[data-field]')?.dataset.field;
    const early = fields.find((f) => f.live && f.name === event.target.name)?.live(event.target.value);
    if (early) {
      if (node.fieldErrors?.[name] !== early) showErrors(node, { ...node.fieldErrors, [name]: early });
      return;
    }
    if (!name || !node.fieldErrors?.[name]) return;
    clearError(node, name);
    if (!Object.keys(node.fieldErrors).length) {
      result.className = 'result';
      result.textContent = '';
      app.notice = null;
    }
  }
  function showNotice() {
    const { key, error, detail } = app.notice ?? {};
    result.className = error ? 'result error' : 'result';
    result.replaceChildren(key ? t(key) : '', detail ? el('strong', {}, ` ${detail}`) : '');
  }
  if (notice) {
    app.showNotice = showNotice;
    showNotice();
  }
  showErrors(node, errors);
  open = { node, key, start: read(node), isDirty: dirty };
  return node;
}

// On phones the form is below the list, so bring it into view.
export function goToPanel() {
  const panel = document.getElementById('panel');
  if (panel.getBoundingClientRect().top > window.innerHeight * 0.6 || window.innerWidth < 960 || document.querySelector('.desk.stacked')) panel.scrollIntoView();
  panel.querySelector('input:not([type=file]), select')?.focus({ preventScroll: true });
}

export function pick(change) {
  if (!canLeave()) return;
  app.notice = null;
  change();
  app.redraw();
  document.getElementById('panel').scrollTop = 0;
  goToPanel();
}
