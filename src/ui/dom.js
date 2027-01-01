// Small builders for the elements of a page.
import { t } from './app.js';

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
