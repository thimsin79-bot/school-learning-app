// School Learning API (Neon Function).
// The browser calls this with the signed-in user's Neon Auth JWT.
// Every request runs in a transaction that sets app.user_id from the verified
// token, so the RLS policies in the migration decide what the user can see.
import { createRemoteJWKSet, jwtVerify } from 'jose';
import pg from 'pg';
import { attachDatabasePool } from '@neon/functions';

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
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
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

const routes = {
  'GET /me': async (client) => {
    const { rows } = await client.query('select id, name, role from public.current_app_profile()');
    return rows[0] ?? null;
  },
  'GET /students': async (client) => {
    const { rows } = await client.query(
      'select id, student_code, full_name_km, full_name_en from public.students order by student_code'
    );
    return rows;
  },
  'GET /levels': async (client) => {
    const { rows } = await client.query(
      'select code, name_km, name_en, sort_order from public.levels order by sort_order'
    );
    return rows;
  },
};

const handler = {
  async fetch(request) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }
    const url = new URL(request.url);
    const route = routes[`${request.method} ${url.pathname.replace(/\/+$/, '') || '/'}`];
    if (!route) return json(request, 404, { error: 'not_found' });

    const userId = await userIdFrom(request);
    if (!userId) return json(request, 401, { error: 'unauthorized' });

    try {
      const data = await withUser(userId, route);
      if (data === null) return json(request, 403, { error: 'no_app_role' });
      return json(request, 200, data);
    } catch (err) {
      console.error('request failed', err.code ?? err.message);
      return json(request, 500, { error: 'server_error' });
    }
  },
};

export default handler;
