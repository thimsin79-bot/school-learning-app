// School Learning API (Neon Function).
// The browser calls this with the signed-in user's Neon Auth JWT.
// Every request runs in a transaction that sets app.user_id from the verified
// token, so the RLS policies in the migration decide what the user can see.
import { createRemoteJWKSet, jwtVerify } from 'jose';
import pg from 'pg';
import { attachDatabasePool } from '@neon/functions';
import { ApiError, toApiError } from './core/errors.js';
import { findPublic, findRoute } from './routes.js';

const MAX_BODY = 1_000_000; // characters

const pool = new pg.Pool({ connectionString: process.env.APP_DATABASE_URL, max: 5 });
attachDatabasePool(pool);

const jwks = createRemoteJWKSet(new URL(process.env.NEON_AUTH_JWKS_URL));
const issuer = new URL(process.env.NEON_AUTH_BASE_URL).origin;

function allowedOrigins() {
  return (process.env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

function corsHeaders(request) {
  const origin = request.headers.get('origin') ?? '';
  if (!allowedOrigins().includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'authorization, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    Vary: 'Origin',
  };
}

function json(request, status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders(request) },
  });
}

// Returns the verified user id (uuid) or null.
async function userIdFrom(request) {
  const auth = request.headers.get('authorization') ?? '';
  if (!auth.toLowerCase().startsWith('bearer ')) return null;
  try {
    const { payload } = await jwtVerify(auth.slice(7), jwks, { issuer });
    return typeof payload.sub === 'string' ? payload.sub : null;
  } catch {
    return null;
  }
}

// Runs fn(client) in a transaction with app.user_id set for this request.
async function withUser(userId, fn) {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query(`select set_config('app.user_id', $1, true)`, [userId]);
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function readBody(request) {
  if (request.method === 'GET' || request.method === 'DELETE') return {};
  const raw = await request.text();
  if (raw.length > MAX_BODY) throw new ApiError(413, 'too_large');
  try {
    const body = JSON.parse(raw);
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch {
    // answered below
  }
  throw new ApiError(400, 'invalid');
}

const handler = {
  async fetch(request) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }
    const { pathname } = new URL(request.url);
    const open = findPublic(request.method, pathname);
    if (open) {
      try {
        return json(request, 200, await withUser('', open)); // '' is nobody: every rule that needs an account says no
      } catch (err) {
        console.error('request failed', err.code ?? err.message);
        return json(request, 500, { error: 'server_error' });
      }
    }
    const route = findRoute(request.method, pathname);
    if (!route) return json(request, 404, { error: 'not_found' });

    const userId = await userIdFrom(request);
    if (!userId) return json(request, 401, { error: 'unauthorized' });

    try {
      const body = await readBody(request);
      const data = await withUser(userId, (db) => route.handler(db, { params: route.params, body }));
      return json(request, 200, data);
    } catch (err) {
      const known = toApiError(err);
      if (known) return json(request, known.status, { error: known.code, rows: known.rows, used_by: known.used_by });
      console.error('request failed', err.code ?? err.message);
      return json(request, 500, { error: 'server_error' });
    }
  },
};

export default handler;
