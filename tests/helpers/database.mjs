// What every API test needs: a temporary database with all migrations and the seed,
// and calls that run as one user with Row Level Security on.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { toApiError } from '../../functions/core/errors.js';
import { findRoute } from '../../functions/routes.js';

const root = new URL('../../database/', import.meta.url);
export const migrations = () => readdirSync(new URL('migrations/', root)).sort()
  .map((name) => ({ name, text: readFileSync(new URL(`migrations/${name}`, root), 'utf8') }));
export const seed = () => readFileSync(new URL('seed.sql', root), 'utf8');

// Neon Auth owns this table, so no migration creates it.
const USERS = `create schema neon_auth;
  create table neon_auth."user" (id uuid primary key, email text unique, name text,
    role text not null default 'user', banned boolean not null default false);`;

// before(db, name) runs before each migration, for a test that needs older data.
export async function createDb({ before, auth = USERS } = {}) {
  const db = await PGlite.create();
  await db.exec(auth);
  for (const { name, text } of migrations()) {
    await before?.(db, name);
    await db.exec(text);
  }
  await db.exec(seed());
  return db;
}

// getDb: () => db, because a test file opens its database later, in before().
export function users(getDb) {
  // A transaction as app_api for this user, rolled back on an error, as in functions/api.js.
  async function as(userId, work) {
    const db = getDb();
    await db.exec('begin; set local role app_api;');
    try {
      await db.query(`select set_config('app.user_id', $1, true)`, [userId]);
      const result = await work(db);
      await db.exec('commit');
      return result;
    } catch (err) {
      await db.exec('rollback');
      throw toApiError(err) ?? err;
    }
  }
  // One request to the API.
  async function call(userId, method, path, body = {}) {
    const route = findRoute(method, path);
    assert.ok(route, `${method} ${path} exists`);
    return as(userId, (db) => route.handler(db, { params: route.params, body }));
  }
  const sql = (userId, text, params) => as(userId, async (db) => (await db.query(text, params)).rows);
  return { as, call, sql };
}

// The promise must fail with one of these codes.
export const refuses = (promise, ...codes) => assert.rejects(promise, (err) => {
  assert.ok(codes.includes(err.code), `${err.code}: ${err.message}`);
  return true;
});
// The same, and the answer names these wrong rows.
export const refusesRows = (promise, code, rows) => assert.rejects(promise, (err) => {
  assert.equal(err.code, code, err.message);
  assert.deepEqual(err.rows, rows);
  return true;
});
