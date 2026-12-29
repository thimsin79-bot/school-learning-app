// The work of backup.mjs and restore.mjs on a database connection (pg or PGlite).
import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';

export const KEEP_DAYS = 30;
// Login accounts. Sessions, keys and codes are secrets that nobody needs back: people sign in again.
const LOGIN = ['neon_auth."user"', 'neon_auth.account'];

const rowsOf = async (db, sql, params) => (await db.query(sql, params)).rows;
const publicTables = async (db) => (await rowsOf(db, `select 'public.' || quote_ident(relname) as name from pg_class
  where relnamespace = 'public'::regnamespace and relkind = 'r' order by 1`)).map((r) => r.name);
const loginTables = async (db) => (await rowsOf(db, 'select t from unnest($1::text[]) t where to_regclass(t) is not null', [LOGIN])).map((r) => r.t);
const columnsOf = async (db, table) => (await rowsOf(db, `select quote_ident(attname) as name from pg_attribute
  where attrelid = $1::regclass and attnum > 0 and not attisdropped and attgenerated = '' order by attnum`, [table])).map((r) => r.name);

// Everything at one moment. The rows stay text, so numbers and times keep every digit.
export async function readAll(db) {
  const tables = {};
  await db.query('begin isolation level repeatable read read only');
  try {
    for (const table of [...await loginTables(db), ...await publicTables(db)]) {
      const [{ rows, count }] = await rowsOf(db, `select coalesce(json_agg(x), '[]')::text as rows, count(*)::int as count from ${table} x`);
      tables[table] = { columns: await columnsOf(db, table), count, rows };
    }
  } finally {
    await db.query('rollback');
  }
  if (!Object.keys(tables).some((name) => name.startsWith('public.'))) throw new Error('This database has no school tables.');
  return tables;
}

const sum = (text) => createHash('sha256').update(text).digest('hex');
export function pack(info, tables) {
  const body = JSON.stringify(tables);
  return gzipSync(JSON.stringify({ format: 1, ...info, sha256: sum(body), body }));
}
// Throws if the file is cut off or was changed.
export function unpack(bytes) {
  const { body, ...info } = JSON.parse(gunzipSync(bytes));
  if (info.format !== 1 || sum(body) !== info.sha256) throw new Error('This backup file is damaged.');
  const tables = JSON.parse(body);
  for (const [name, t] of Object.entries(tables)) {
    if (JSON.parse(t.rows).length !== t.count) throw new Error(`This backup file is damaged (${name}).`);
  }
  return { ...info, tables };
}

// Replaces every school table with the file, all or nothing. Login accounts that are gone
// come back; those that exist stay as they are, with their password of today.
export async function putBack(db, tables) {
  await db.query('begin');
  try {
    const here = await publicTables(db);
    const names = Object.keys(tables);
    const school = names.filter((name) => name.startsWith('public.'));
    const unknown = school.filter((name) => !here.includes(name));
    if (unknown.length) throw new Error(`Run the migrations first. Missing here: ${unknown.join(', ')}`);
    await db.query(`truncate ${here.join(', ')}`);
    // Triggers would check today's date, or write "changed now" into old rows.
    for (const name of here) await db.query(`alter table ${name} disable trigger user`);
    let left = names;
    while (left.length) {
      const later = [];
      let reason;
      for (const name of left) {
        const known = await columnsOf(db, name);
        const columns = tables[name].columns.filter((c) => known.includes(c));
        if (columns.length < tables[name].columns.length) throw new Error(`${name} here lacks columns that are in the file.`);
        await db.query('savepoint one_table');
        try {
          await db.query(`insert into ${name} (${columns.join(', ')}) select ${columns.join(', ')}
            from json_populate_recordset(null::${name}, $1::json)${LOGIN.includes(name) ? ' on conflict do nothing' : ''}`, [tables[name].rows]);
        } catch (err) {
          if (err.code !== '23503') throw err; // it points to a table that comes later
          await db.query('rollback to savepoint one_table');
          reason = err;
          later.push(name);
        }
      }
      if (later.length === left.length) throw reason;
      left = later;
    }
    for (const name of here) await db.query(`alter table ${name} enable trigger user`);
    for (const name of school) {
      const [{ n }] = await rowsOf(db, `select count(*)::int as n from ${name}`);
      if (n !== tables[name].count) throw new Error(`${name} has ${n} rows, not ${tables[name].count}.`);
    }
    await db.query('commit');
  } catch (err) {
    await db.query('rollback');
    throw err;
  }
}

export const fileName = (branch, at) => `school-${branch}-${at.toISOString().slice(0, 19).replace('T', '_').replaceAll(':', '-')}.json.gz`;
// Files of this branch that are older than the newest KEEP_DAYS days with a backup. Other files are never named.
export function oldFiles(names, branch) {
  const pattern = new RegExp(`^school-${branch.replace(/[^\w-]/g, '\\$&')}-(\\d{4}-\\d{2}-\\d{2})_\\d{2}-\\d{2}-\\d{2}\\.json\\.gz$`);
  const own = names.map((name) => ({ name, day: pattern.exec(name)?.[1] })).filter((f) => f.day);
  const keep = new Set([...new Set(own.map((f) => f.day))].sort().slice(-KEEP_DAYS));
  return own.filter((f) => !keep.has(f.day)).map((f) => f.name);
}
