// Calls the school API (Neon Function) as the signed-in user.
// The API and the database security rules decide which rows come back.
import { authClient } from './auth-client.js';
import { API_URL } from './config.js';

export async function apiGet(path) {
  const { data } = await authClient.token();
  const res = await fetch(API_URL + path, { headers: { Authorization: `Bearer ${data.token}` } });
  if (!res.ok) throw new Error(`API ${path} answered ${res.status}`);
  return res.json();
}
