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
export const num = (value) => (app.lang === 'km' ? String(value).replace(/\d/g, (d) => '០១២៣៤៥៦៧៨៩'[d]) : String(value));
export const day = (iso) => num(iso.split('-').reverse().join('/'));
export const byId = (list, id) => list.find((item) => item.id === id);
export const loginName = (email) => email.replace(/@school\.invalid$/, '');
export const usersWithRole = (role) => app.setup.users.filter((u) => u.role === role);
export const userOption = (u) => [u.id, `${u.name} (${loginName(u.email)})`];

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

export function select(props, options, value) {
  const node = el('select', props, options.map(([v, label]) => el('option', { value: v }, label)));
  node.value = value ?? '';
  return node;
}

export const button = (key, onclick, kind = 'plain') => el('button', { type: 'button', class: kind, onclick }, t(key));

const ERROR_KEYS = new Set(['duplicate', 'in_use', 'missing', 'too_long', 'invalid', 'bad_date', 'date_order',
  'term_outside_year', 'terms_overlap', 'bad_code', 'bad_hours', 'bad_track', 'wrong_role', 'network',
  'unauthorized', 'forbidden', 'not_found', 'no_rows', 'too_many_rows', 'encoding', 'columns', 'exists',
  'bad_username', 'bad_password', 'bad_number', 'bad_video', 'file_type', 'file_missing', 'file_big', 'upload']);
export function errorKey(err) {
  if (!ERROR_KEYS.has(err.code)) console.error(err);
  return ERROR_KEYS.has(err.code) ? `err_${err.code}` : 'err_server';
}

// Runs a change, then loads and draws again with a message. Returns true if it worked.
export async function save(action, key = 'saved') {
  try {
    const detail = await action();
    app.notice = { key, detail: typeof detail === 'string' ? detail : '' };
  } catch (err) {
    app.notice = { key: errorKey(err), error: true };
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
// items: { id, title, note, code, onPick, selected, control }
export function register({ title, total, tools = [], items, empty, search }) {
  const rows = items.map((item) => {
    const words = [el('strong', {}, item.title), item.note && el('small', {}, item.note)];
    return el('li', { class: [item.selected && 'selected', item.head && 'head'].filter(Boolean).join(' ') || null },
      item.onPick
        ? el('button', { type: 'button', class: 'pick', onclick: item.onPick, 'aria-pressed': String(Boolean(item.selected)) }, words)
        : el('div', { class: 'pick' }, words),
      item.control ?? el('span', { class: 'code' }, item.code ?? ''));
  });
  const count = el('span', { class: 'count' }, total ?? (items.length ? num(items.length) : ''));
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
      count.textContent = num(shown);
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

function control(field, id) {
  const common = { id, name: field.name, 'aria-describedby': field.hint ? `${id}-hint` : null, ...field.attrs };
  if (field.type === 'select') return select(common, field.options, field.value);
  if (field.type === 'textarea') return el('textarea', { rows: 6, maxlength: 20000, ...common, value: field.value ?? '' });
  return el('input', { type: field.type ?? 'text', maxlength: field.type ? null : 100, autocomplete: 'off', ...common, value: field.value ?? '' });
}

function fieldRow(field) {
  const id = `f-${field.name}`;
  if (field.type === 'group') return el('fieldset', { class: 'field pair' }, el('legend', {}, field.label), field.fields.map(fieldRow));
  if (field.type === 'radios') {
    return el('fieldset', { class: 'field roles' }, el('legend', {}, field.label), field.options.map(([value, label]) => el('label', {},
      el('input', { type: 'radio', name: field.name, value, checked: field.value === value }), el('span', {}, label))));
  }
  if (field.type === 'checkbox') {
    return el('label', { class: 'check' }, el('input', { type: 'checkbox', name: field.name, checked: field.value, onchange: field.onchange }), el('span', {}, field.label));
  }
  return el('div', { class: 'field' }, el('label', { for: id }, field.label), control(field, id),
    field.hint && el('p', { class: 'hint', id: `${id}-hint` }, field.hint));
}

// onSubmit gets the plain values. It should call save().
export function form({ title, fields, submit = 'save', onSubmit, notice = true }) {
  const send = el('button', { type: 'submit', class: 'main' }, t(submit));
  const result = el('p', { class: 'result', role: 'status' });
  const node = el('form', {
    novalidate: true,
    method: 'post',
    onsubmit: async (event) => {
      event.preventDefault();
      if (send.disabled) return;
      const values = Object.fromEntries([...new FormData(node)].map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v]));
      send.disabled = true;
      app.notice = null;
      result.className = 'result';
      result.textContent = t('saving');
      app.showNotice = showNotice;
      await onSubmit(values, node);
      send.disabled = false;
    },
  }, el('h2', {}, title), fields.filter(Boolean).map(fieldRow), send, result);
  function showNotice() {
    const { key, error, detail } = app.notice ?? {};
    result.className = error ? 'result error' : 'result';
    result.replaceChildren(key ? t(key) : '', detail ? el('strong', {}, ` ${detail}`) : '');
  }
  if (notice) {
    app.showNotice = showNotice;
    showNotice();
  }
  return node;
}

// On phones the form is below the list, so bring it into view.
export function goToPanel() {
  const panel = document.getElementById('panel');
  if (panel.getBoundingClientRect().top > window.innerHeight * 0.6 || window.innerWidth < 960) panel.scrollIntoView();
  panel.querySelector('input:not([type=file]), select')?.focus({ preventScroll: true });
}

export function pick(change) {
  app.notice = null;
  change();
  app.redraw();
  document.getElementById('panel').scrollTop = 0;
  goToPanel();
}
