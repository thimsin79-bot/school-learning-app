// The 4 x 6 photo of a student or a teacher in a form: choose a file, move and zoom it in
// the frame, turn it, and put white or blue behind the person. What is in the frame is
// what the form saves. The photo stays on this device until then.
import { apiGet } from '../api.js';
import { button, el, t } from '../ui/index.js';
import { loadModel, setBackground } from './background.js';

const WIDTH = 480; // 4 x 6 cm at about 300 dots per inch
const HEIGHT = 720;
const MAX_LENGTH = 150_000; // same limit as the API
const MAX_SIDE = 2400; // phones make very large photos
const MAX_ZOOM = 4;
const WAIT = 350; // after the last move, before the background is changed
const COLOURS = { white: [255, 255, 255], blue: [67, 142, 219] };
const REMOVED = 'removed';

function newCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const pen = canvas.getContext('2d');
  pen.fillStyle = '#fff'; // clear parts would become black
  pen.fillRect(0, 0, canvas.width, canvas.height);
  return [canvas, pen];
}
async function openPicture(blob) {
  const picture = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  const scale = Math.min(1, MAX_SIDE / Math.max(picture.width, picture.height));
  const [canvas, pen] = newCanvas(picture.width * scale, picture.height * scale);
  pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  return canvas;
}
function turned(source) {
  const [canvas, pen] = newCanvas(source.height, source.width);
  pen.translate(canvas.width, 0);
  pen.rotate(Math.PI / 2);
  pen.drawImage(source, 0, 0);
  return canvas;
}
function toData(canvas) {
  for (const scale of [1, 2 / 3, 1 / 2]) {
    const [small, pen] = newCanvas(WIDTH * scale, HEIGHT * scale);
    pen.imageSmoothingQuality = 'high';
    pen.drawImage(canvas, 0, 0, small.width, small.height);
    for (const quality of [0.92, 0.85, 0.75]) {
      const data = small.toDataURL('image/jpeg', quality);
      if (data.length <= MAX_LENGTH) return data;
    }
  }
  throw new Error('too big');
}

// current: the saved photo; the form then always sends the photo.
// load: gets the saved photo later; the form then sends only a change (see photoChange).
export function photoField({ current = '', load } = {}) {
  let saved = current ?? '';
  const first = load ? '' : saved;
  const value = el('input', { type: 'hidden', name: 'photo', value: first });
  const shown = () => (value.value === REMOVED ? '' : value.value || (load ? saved : ''));

  let source = null; // the photo being edited, as a canvas
  let place = { x: 0.5, y: 0.5, zoom: 1 }; // the point of the photo in the middle of the frame
  let back = 'original';
  let timer = 0;
  let turn = 0; // a newer change makes an older answer useless
  let busy = false;

  const image = el('img', { alt: t('photo_label') });
  const none = el('span', { class: 'hint' }, t('no_photo'));
  const problem = el('p', { class: 'field-error', role: 'status' });
  const working = el('p', { class: 'hint', role: 'status' });
  const frame = el('canvas', { width: WIDTH, height: HEIGHT, tabindex: '0', role: 'img', 'aria-label': t('photo_frame'), 'aria-describedby': 'photo-help' });
  const zoom = el('input', { type: 'range', id: 'photo-zoom', min: '1', max: String(MAX_ZOOM), step: '0.05', value: '1', oninput: () => { place.zoom = Number(zoom.value); moved(); } });
  const choices = Object.entries({ original: 'back_original', white: 'back_white', blue: 'back_blue' }).map(([name, label]) => el('button', {
    type: 'button', class: `back ${name}`, 'data-back': name, onclick: () => { back = name; moved(0); } }, t(label)));
  const editor = el('div', { class: 'photo-editor' }, frame, el('div', { class: 'photo-tools' },
    el('p', { class: 'hint', id: 'photo-help' }, t('photo_help')),
    el('label', { for: 'photo-zoom' }, t('zoom')), zoom,
    el('p', { class: 'label' }, t('photo_back')), el('div', { class: 'backs', role: 'group', 'aria-label': t('photo_back') }, choices),
    working,
    el('div', { class: 'photo-buttons' }, button('turn_photo', () => { source = turned(source); place = { x: 0.5, y: 0.5, zoom: place.zoom }; moved(0); }),
      button('undo_photo', () => { set(first); close(); }))));

  const file = el('input', { type: 'file', id: 'f-photo-file', accept: 'image/png,image/jpeg,image/webp', 'aria-describedby': 'f-photo-hint',
    onchange: () => file.files[0] && start(file.files[0], true) });
  const editButton = button('edit_photo', async () => start(await (await fetch(shown())).blob(), false));
  const removeButton = button('remove_image', () => { set(load && saved ? REMOVED : ''); close(); });
  const box = el('div', { class: 'picture-box' }, image, none, el('div', { class: 'photo-buttons' }, editButton, removeButton));

  function set(data) {
    value.value = data;
    value.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function show() {
    const data = shown();
    if (data) image.src = data;
    image.hidden = !data;
    none.hidden = Boolean(data);
    editButton.hidden = !data;
    removeButton.hidden = !data;
    box.hidden = Boolean(source);
    editor.hidden = !source;
  }
  function close() {
    stop();
    source = null;
    file.value = '';
    show();
  }
  function stop() {
    clearTimeout(timer);
    turn += 1;
    busy = false;
    working.textContent = '';
  }

  async function start(blob, isNew) {
    problem.textContent = '';
    stop();
    try {
      source = await openPicture(blob);
    } catch {
      problem.textContent = t('err_bad_picture');
      return;
    }
    place = { x: 0.5, y: 0.5, zoom: 1 };
    zoom.value = '1';
    back = 'original';
    value.form.addEventListener('submit', waitFirst, true); // the same listener is added only once
    loadModel().catch(() => {}); // ready before it is needed
    draw();
    if (isNew) finish();
    show();
  }
  // Saving waits for the new background, or the old one would be saved.
  function waitFirst(event) {
    if (!busy) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    working.textContent = t('photo_wait');
  }

  const scale = () => Math.max(WIDTH / source.width, HEIGHT / source.height) * place.zoom;
  function draw() {
    const size = scale();
    const inside = (at, half) => Math.min(1 - half, Math.max(half, at)); // no empty edge
    place.x = inside(place.x, WIDTH / 2 / size / source.width);
    place.y = inside(place.y, HEIGHT / 2 / size / source.height);
    const pen = frame.getContext('2d');
    pen.imageSmoothingQuality = 'high';
    pen.drawImage(source, WIDTH / 2 - place.x * source.width * size, HEIGHT / 2 - place.y * source.height * size, source.width * size, source.height * size);
    for (const choice of choices) choice.setAttribute('aria-pressed', String(choice.dataset.back === back));
  }
  function moved(wait = WAIT) {
    stop();
    busy = true;
    draw();
    timer = setTimeout(finish, wait);
  }
  async function finish() {
    const mine = turn;
    problem.textContent = '';
    try {
      if (back !== 'original') {
        working.textContent = t('photo_working');
        await loadModel();
        await new Promise((done) => { setTimeout(done, 30); }); // lets the words appear
        if (mine !== turn) return;
        await setBackground(frame, COLOURS[back]);
      }
      if (mine !== turn) return;
      set(toData(frame));
    } catch {
      if (mine !== turn) return;
      back = 'original';
      draw();
      set(toData(frame));
      problem.textContent = t('err_photo_back');
    }
    busy = false;
    working.textContent = '';
  }

  let hold = null;
  frame.addEventListener('pointerdown', (e) => { hold = { x: e.clientX, y: e.clientY }; frame.setPointerCapture(e.pointerId); });
  frame.addEventListener('pointermove', (e) => {
    if (!hold) return;
    const dot = WIDTH / frame.clientWidth / scale();
    place.x -= ((e.clientX - hold.x) * dot) / source.width;
    place.y -= ((e.clientY - hold.y) * dot) / source.height;
    hold = { x: e.clientX, y: e.clientY };
    moved();
  });
  for (const name of ['pointerup', 'pointercancel']) frame.addEventListener(name, () => { hold = null; });
  frame.addEventListener('keydown', (e) => {
    const [x, y] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key] ?? [];
    if (x === undefined) return;
    e.preventDefault();
    place.x += (x * 12) / scale() / source.width;
    place.y += (y * 12) / scale() / source.height;
    moved();
  });

  show();
  queueMicrotask(show); // after typed values are put back
  load?.().then((data) => { saved = data ?? ''; if (!source) show(); }, () => { problem.textContent = t('err_photo_load'); });
  return el('div', { class: 'field picture-field photo' }, el('label', { for: 'f-photo-file' }, t('photo_label')),
    box, editor, file, el('p', { class: 'hint', id: 'f-photo-hint' }, t('photo_hint')), problem, value);
}

// Puts the photo at the top of a student's form. studentId: nothing for a new student.
export function addStudentPhoto(form, studentId) {
  const load = async () => (studentId ? (await apiGet(`/students/${studentId}/photo`)).photo : '');
  form.querySelector('h2').after(photoField({ load }));
  return form;
}
// For a form with load: the values as the API wants them. No photo means no change.
export function photoChange({ photo, ...rest }) {
  return photo ? { ...rest, photo: photo === REMOVED ? '' : photo } : rest;
}
