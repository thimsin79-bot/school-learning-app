// The school logo in the top bar and on the login page, from the settings of the admin.
// It works without an account. The last logo is kept in the browser, so it is there at
// once on the next page; without a logo nothing is shown.
import { API_URL } from './config.js';

const STORE_KEY = 'school-brand';
const isPicture = (value) => typeof value === 'string' && /^data:image\/(png|jpeg);base64,/.test(value);

export function showBrand({ logo, name_km: km, name_en: en }) {
  for (const image of document.querySelectorAll('img.school-logo')) {
    image.hidden = !isPicture(logo);
    if (isPicture(logo)) image.src = logo;
    else image.removeAttribute('src');
    image.alt = km || en || '';
  }
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({ logo, name_km: km, name_en: en }));
  } catch { /* no room: it is loaded again next time */ }
}

try {
  const kept = JSON.parse(localStorage.getItem(STORE_KEY));
  if (kept) showBrand(kept);
} catch { /* not readable: wait for the answer */ }

fetch(`${API_URL}/brand`).then((answer) => (answer.ok ? answer.json() : null))
  .then((brand) => { if (brand) showBrand(brand); })
  .catch(() => {}); // the page works without a logo
