// Homework for students and parents: the list, and sending an answer or photos.
import { api } from '../api.js';
import { day, el, errorKey, nameOf, num, t } from '../ui/index.js';

const MAX_FILES = 4;
const MAX_BYTES = 5 * 1024 * 1024;
const LONG_SIDE = 1600; // pixels: enough to read handwriting, and small for a slow connection
let draft = null; // { id, answer, files: [{ key, url }], busy, error, sent }

export const waiting = (tasks) => tasks.filter((a) => !a.is_sent && !a.is_marked);
const subjectOf = (a) => nameOf({ name_km: a.subject_km, name_en: a.subject_en });

// Called when the page changes. Photos that were not sent are forgotten.
export function leaveHomework() { draft = null; }

function stateTag(a) {
  if (a.is_marked) return el('span', { class: 'tag new' }, a.score === null ? t('work_marked') : `${num(a.score)}/${num(a.max_score)}`);
  if (a.is_sent) return el('span', { class: 'tag new' }, t('sent'));
  return el('span', { class: `tag ${a.is_over ? 'late' : 'update'}` }, t(a.is_over ? 'overdue' : 'not_sent'));
}

export const homeworkList = (tasks) => [
  el('a', { class: 'back', href: '#' }, t('home')),
  el('h2', {}, t('assignments')),
  tasks.length ? el('ul', { class: 'lessons homework' }, tasks.map((a) => el('li', {}, el('a', { href: `#homework/${a.id}` },
    el('strong', {}, a.title, el('small', {}, `${subjectOf(a)}, ${t('due_date')} ${day(a.due_date)}`)), stateTag(a))))) : el('p', { class: 'note' }, t('no_homework')),
];

// Phones make very large photos. Anything that cannot be made smaller is sent as it is.
async function shrink(file) {
  try {
    const picture = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, LONG_SIDE / Math.max(picture.width, picture.height));
    if (scale === 1 && file.size < 1024 * 1024) return file;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(picture.width * scale);
    canvas.height = Math.round(picture.height * scale);
    const pen = canvas.getContext('2d');
    pen.fillStyle = '#fff'; // clear parts of a PNG would become black
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
    return await new Promise((done) => { canvas.toBlob((blob) => done(blob ?? file), 'image/jpeg', 0.85); });
  } catch {
    return file;
  }
}

// The API signs a form for one photo; the browser sends it straight to storage.
async function upload(path, file) {
  const stop = (code) => { throw Object.assign(new Error(code), { code }); };
  const small = await shrink(file);
  if (small.size > MAX_BYTES) stop('file_big');
  const { key, url, fields } = await api('POST', `${path}/files`, { content_type: small.type });
  const body = new FormData();
  for (const [name, value] of Object.entries(fields)) body.append(name, value);
  body.append('file', small);
  const sent = await fetch(url, { method: 'POST', body }).catch(() => null);
  if (!sent?.ok) stop('upload');
  return { key, url: URL.createObjectURL(small) };
}

// ctx: { learner, task, redraw, onSent }
export function homeworkView(ctx) {
  const { task, learner } = ctx;
  if (draft?.id !== task.id) {
    const typed = sessionStorage.getItem(`work:${learner.id}:${task.id}`);
    draft = { id: task.id, answer: typed ?? task.answer ?? '', files: [...task.files] };
  }
  return [
    el('a', { class: 'back', href: '#homework' }, t('assignments')),
    el('article', {},
      el('h2', {}, task.title),
      el('p', { class: 'note' }, `${subjectOf(task)}, ${t('due_date')} ${day(task.due_date)}`),
      task.body && el('div', { class: 'text' }, el('p', {}, task.body)),
      task.lesson_id && el('p', {}, el('a', { href: `#lesson/${task.lesson_id}` }, `${t('lesson')}: ${nameOf({ name_km: task.lesson_km, name_en: task.lesson_en })}`))),
    ...(task.is_marked ? marked(task) : [sendForm(ctx)]),
  ];
}

const photosOf = (files) => files.length > 0 && el('div', { class: 'photos' }, files.map((f, i) => el('a', { href: f.url, target: '_blank', rel: 'noopener' }, el('img', { src: f.url, alt: `${t('photo')} ${num(i + 1)}` }))));

const marked = (task) => [
  el('p', { class: 'well-done' }, task.score === null ? t('work_marked') : `${t('score')} ${num(task.score)}/${num(task.max_score)}`),
  task.teacher_comment && el('div', { class: 'teacher-says' }, el('h3', {}, t('teacher_comment')), el('p', {}, task.teacher_comment)),
  (task.answer || task.files.length > 0) && el('h3', {}, t('your_answer')),
  task.answer && el('p', { class: 'answer' }, task.answer),
  photosOf(task.files),
].filter(Boolean);

function sendForm(ctx) {
  const { task, learner, redraw } = ctx;
  const mine = draft;
  const path = `/learners/${learner.id}/assignments/${task.id}`;
  const store = `work:${learner.id}:${task.id}`;
  const run = async (words, action) => {
    if (mine.busy) return;
    Object.assign(mine, { busy: words, error: null, sent: false });
    redraw();
    try { await action(); } catch (err) { mine.error = errorKey(err); }
    mine.busy = null;
    if (mine === draft) redraw();
  };
  const add = (list) => run('uploading', async () => {
    if (mine.files.length + list.length > MAX_FILES) throw Object.assign(new Error('too many'), { code: 'too_many_photos' });
    for (const file of list) mine.files.push(await upload(path, file));
  });
  const send = () => run('sending', async () => {
    if (!mine.answer.trim() && !mine.files.length) throw Object.assign(new Error('empty'), { code: 'empty_work' });
    await api('PUT', path, { answer: mine.answer.trim(), files: mine.files.map((f) => f.key) });
    sessionStorage.removeItem(store);
    Object.assign(task, { answer: mine.answer.trim(), files: [...mine.files], is_sent: true, is_late: task.is_over });
    mine.sent = true;
    ctx.onSent(task);
  });
  return el('form', { class: 'send-work', onsubmit: (e) => { e.preventDefault(); send(); } },
    (mine.sent || task.is_sent) && el('p', { class: 'well-done', role: 'status' }, t('sent_hint')),
    !task.is_sent && task.is_over && el('p', { class: 'note' }, t('overdue_hint')),
    el('label', { for: 'work-answer' }, t('your_answer')),
    el('textarea', { id: 'work-answer', rows: 5, maxlength: 5000, value: mine.answer, disabled: mine.busy === 'sending',
      oninput: (e) => { mine.answer = e.target.value; sessionStorage.setItem(store, mine.answer); } }),
    el('p', { class: 'label' }, `${t('photos')} (${num(mine.files.length)}/${num(MAX_FILES)})`),
    mine.files.length > 0 && el('div', { class: 'photos' }, mine.files.map((f, i) => el('figure', {}, el('img', { src: f.url, alt: `${t('photo')} ${num(i + 1)}` }),
      el('button', { type: 'button', class: 'plain', disabled: Boolean(mine.busy), onclick: () => { mine.files.splice(i, 1); mine.sent = false; redraw(); } }, t('remove_photo'))))),
    mine.files.length < MAX_FILES && el('label', { class: 'add-photo' }, el('input', { type: 'file', id: 'work-photo', accept: 'image/jpeg,image/png,image/webp', multiple: true, disabled: Boolean(mine.busy),
      onchange: (e) => { if (e.target.files.length) add([...e.target.files]); } }), el('span', {}, t('add_photo'))),
    el('p', { class: 'error', role: 'alert' }, mine.error ? t(mine.error) : ''),
    el('div', { class: 'finish' }, el('button', { type: 'submit', class: 'main', disabled: Boolean(mine.busy) }, t(mine.busy ?? (task.is_sent ? 'send_again' : 'send_work')))));
}
