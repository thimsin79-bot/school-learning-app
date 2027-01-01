// A small picture in a form: the school logo or the photo of a teacher.
import { button, el, t } from '../ui/index.js';

const SIDES = [400, 280, 200, 120]; // tried in this order until the picture is small enough
const MAX_LENGTH = 150_000; // same limit as the API

async function smallPicture(file, type) {
  const picture = await createImageBitmap(file, { imageOrientation: 'from-image' });
  for (const side of SIDES) {
    const scale = Math.min(1, side / Math.max(picture.width, picture.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(picture.width * scale));
    canvas.height = Math.max(1, Math.round(picture.height * scale));
    const pen = canvas.getContext('2d');
    if (type === 'image/jpeg') { // clear parts would become black
      pen.fillStyle = '#fff';
      pen.fillRect(0, 0, canvas.width, canvas.height);
    }
    pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL(type, 0.85);
    if (data.length <= MAX_LENGTH) return data;
  }
  throw new Error('too big');
}

// name: 'logo' (PNG, keeps clear parts) or 'photo' (JPEG). The picture sits in a hidden
// box of the form, so it is saved and watched for changes like the other boxes.
export function pictureField(name, current) {
  const value = el('input', { type: 'hidden', name, value: current ?? '' });
  const image = el('img', { alt: t(`${name}_label`) });
  const none = el('span', { class: 'hint' }, t(`no_${name}`));
  const problem = el('p', { class: 'field-error', role: 'status' });
  const show = () => {
    if (value.value) image.src = value.value;
    image.hidden = !value.value;
    none.hidden = Boolean(value.value);
    removeButton.hidden = !value.value;
  };
  const removeButton = button('remove_image', () => { value.value = ''; file.value = ''; show(); });
  const file = el('input', { type: 'file', id: `f-${name}-file`, accept: 'image/png,image/jpeg,image/webp', 'aria-describedby': `f-${name}-hint`,
    onchange: async () => {
      problem.textContent = '';
      if (!file.files[0]) return;
      try {
        value.value = await smallPicture(file.files[0], name === 'photo' ? 'image/jpeg' : 'image/png');
      } catch { problem.textContent = t('err_bad_picture'); }
      show();
    } });
  show();
  queueMicrotask(show); // after typed values are put back
  return el('div', { class: `field picture-field ${name}` }, el('label', { for: `f-${name}-file` }, t(`${name}_label`)),
    el('div', { class: 'picture-box' }, image, none, removeButton), file, el('p', { class: 'hint', id: `f-${name}-hint` }, t('picture_hint')), problem, value);
}
