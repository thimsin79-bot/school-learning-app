// Lists for the four boxes of an address: province, district, commune, village.
// The text boxes of the form stay and hold the values; a list only fills its box.
// Without the lists (no internet) or for a place that is not on them, the box itself is used.
import { el, t } from '../ui/index.js';

const PARTS = ['province', 'district', 'commune', 'village'];
const OTHER = '*'; // "Other": type it
const files = new Map();
function load(name) {
  if (!files.has(name)) {
    files.set(name, fetch(new URL(`../places/${name}.json`, import.meta.url)).then((res) => {
      if (!res.ok) throw new Error(`Cannot load places ${name}`);
      return res.json();
    }).catch((err) => { files.delete(name); throw err; }));
  }
  return files.get(name);
}

// "ខេត្ត កំពត" and "កំពត" are the same place, and so are two ways to type one letter.
const plain = (text) => text.replace(/[\u200b\s]/g, '').replace(/\u17d2ដ/g, '\u17d2ត');
const bare = (text) => plain(text).replace(/^(ខេត្ត|រាជធានី|ស្រុក|ក្រុង|ខណ្ឌ|ឃុំ|សង្កាត់|ភូមិ)(?=.)/, '');
export function findPlace(names, text) {
  if (!text) return undefined;
  return names.find((n) => plain(n) === plain(text)) ?? names.find((n) => plain(n) === bare(text));
}

function address(form, kind) {
  const boxes = PARTS.map((part) => form.elements[`${kind}_${part}`]);
  const typing = new Set(); // the boxes where "Other" was chosen
  const lists = boxes.map((box, i) => el('select', { id: `${box.id}-list`, onchange: () => choose(i) }));
  let turn = 0;

  // The names for each box, as far as the boxes before it are on the lists.
  async function namesFor() {
    const provinces = await load('provinces');
    const all = [provinces.map(([, name]) => name)];
    const code = provinces.find(([, name]) => name === findPlace(all[0], boxes[0].value))?.[0];
    let inside = code && await load(code);
    for (let i = 1; i < 4; i += 1) {
      if (!inside) break;
      const names = inside.map((x) => (typeof x === 'string' ? x : x[0]));
      all.push(names);
      const here = names.indexOf(findPlace(names, boxes[i].value));
      inside = i < 3 && here >= 0 ? inside[here][1] : null;
    }
    return all;
  }

  async function draw() {
    turn += 1;
    const mine = turn;
    let all;
    try { all = await namesFor(); } catch { return; } // the text boxes still work
    if (mine !== turn) return;
    let above = false; // a box above this one was typed
    boxes.forEach((box, i) => {
      const list = lists[i];
      const names = all[i] ?? [];
      const found = findPlace(names, box.value);
      // Below a place that was typed there is no list, so that is typed too.
      const typed = !found && (Boolean(box.value) || typing.has(i) || above);
      above ||= typed;
      const sorted = names.map((n) => [n, n]).sort((a, b) => a[0].localeCompare(b[0], 'km', { numeric: true }));
      list.replaceChildren(...[['', t(names.length || i === 0 ? 'choose' : `${PARTS[i - 1]}_first`)], ...sorted, [OTHER, t('other_place')]]
        .map(([value, label]) => el('option', { value }, label)));
      list.value = typed ? OTHER : found ?? '';
      list.disabled = !names.length && !typed;
      if (!list.isConnected) box.before(list);
      box.hidden = !typed;
      list.hidden = typed && !names.length; // nothing to choose from
      const label = box.closest('.field').querySelector('label');
      label.htmlFor = list.hidden ? box.id : list.id;
      box.setAttribute('aria-label', label.textContent);
    });
    lists[0].dataset.ready = mine; // for the tests
  }

  async function choose(i) {
    const other = lists[i].value === OTHER;
    boxes[i].value = other ? '' : lists[i].value;
    if (other) typing.add(i); else typing.delete(i);
    for (let k = i + 1; k < 4; k += 1) { boxes[k].value = ''; typing.delete(k); }
    await draw();
    if (other) boxes[i].focus();
  }
  // A typed place decides whether the next boxes have lists.
  boxes.forEach((box) => box.addEventListener('change', draw));
  form.addEventListener('input', (event) => { if (event.target === form) draw(); }); // copied by the button
  draw();
}

export function addPlaces(form) {
  address(form, 'birth');
  address(form, 'home');
}
