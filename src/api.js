// Calls the school API (Neon Function) as the signed-in user.
// The API and the database security rules decide which rows come back.
import { authClient } from './auth-client.js';
import { API_URL } from './config.js';

const TOKEN_LIFE = 5 * 60 * 1000; // tokens last 15 minutes; renew well before that
let token = null;
let tokenTime = 0;

async function getToken() {
  if (!token || Date.now() - tokenTime > TOKEN_LIFE) {
    const { data } = await authClient.token();
    token = data.token;
    tokenTime = Date.now();
  }
  return token;
}

// Throws an Error with a code: one from the API, or 'network'.
export async function api(method, path, body) {
  let res;
  try {
    res = await fetch(API_URL + path, {
      method,
      headers: {
        Authorization: `Bearer ${await getToken()}`,
        ...(body && { 'Content-Type': 'application/json' }),
      },
      body: body && JSON.stringify(body),
    });
  } catch (cause) {
    throw Object.assign(new Error('network', { cause }), { code: 'network' });
  }
  const answer = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) token = null;
    throw Object.assign(new Error(`${method} ${path} answered ${res.status}`), { code: answer.error ?? 'server_error', rows: answer.rows, used_by: answer.used_by });
  }
  return answer;
}

export const apiGet = (path) => api('GET', path);
