// Interface text. Khmer is the default; English is available.
// Text is marked in HTML with data-i18n="key".
const STORE_KEY = 'lang';
const DICTS = {};

async function load(lang) {
  if (!DICTS[lang]) {
    const res = await fetch(new URL(`./i18n/${lang}.json`, import.meta.url));
    if (!res.ok) throw new Error(`Cannot load ${lang} text`);
    DICTS[lang] = await res.json();
  }
  return DICTS[lang];
}

export function currentLang() {
  return localStorage.getItem(STORE_KEY) === 'en' ? 'en' : 'km';
}

export async function applyLang(lang) {
  const dict = await load(lang);
  localStorage.setItem(STORE_KEY, lang);
  document.documentElement.lang = lang;
  document.documentElement.dir = 'ltr';
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const value = dict[el.dataset.i18n];
    if (value !== undefined) el.textContent = value;
  });
  return dict;
}

export async function t(key) {
  const dict = await load(currentLang());
  return dict[key] ?? key;
}
