// Backup and restore on PGlite, with made-up people.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { KEEP_DAYS, fileName, oldFiles, pack, putBack, readAll, unpack } from '../scripts/backup-core.mjs';

const root = new URL('../supabase/', import.meta.url);
const id = (n) => `10000000-0000-0000-0000-00000000000${n}`;
let db;
let file;

before(async () => {
  db = await PGlite.create();
  await db.exec(`create schema neon_auth;
    create table neon_auth."user" (id uuid primary key, email text unique, name text, role text not null default 'user', banned boolean not null default false);
    create table neon_auth.account (id uuid primary key, "userId" uuid not null references neon_auth."user" on delete cascade, password text);
    create table neon_auth.session (id uuid primary key, token text);`);
  for (const name of readdirSync(new URL('migrations/', root)).sort()) await db.exec(readFileSync(new URL(`migrations/${name}`, root), 'utf8'));
  await db.exec(readFileSync(new URL('seed.sql', root), 'utf8'));
  await db.exec(`insert into neon_auth."user" (id, email, name) values ('${id(1)}', 'a@example.com', 'A');
    insert into neon_auth.account values ('${id(2)}', '${id(1)}', 'made-up');
    insert into neon_auth.session values ('${id(3)}', 'secret-token');
    insert into students (id, student_code, full_name_km, auth_user_id, created_at) values
      ('${id(4)}', 'T-1', 'សិស្ស "ក" | \\ ថ្មី', '${id(1)}', '2026-01-02 03:04:05.678901+07'), ('${id(5)}', 'T-2', 'ខ', null, now());`);
  file = pack({ branch: 'x', at: 'now' }, await readAll(db));
});
after(() => db.close());

test('an accident is undone, with the login account', async () => {
  const old = await readAll(db);
  await db.exec(`truncate students cascade; delete from neon_auth."user"; update subjects set name_en = 'broken'; insert into students (student_code, full_name_km) values ('NEW', 'គ')`);
  await putBack(db, unpack(file).tables);
  const sorted = (tables) => Object.entries(tables).map(([name, t]) => [name, JSON.parse(t.rows).map((r) => JSON.stringify(r)).sort()]);
  assert.deepEqual(sorted(await readAll(db)), sorted(old));
  assert.equal((await db.query(`select count(*)::int as n from pg_trigger where tgenabled = 'D'`)).rows[0].n, 0);
});
test('sessions are not in the file', () => {
  const { tables } = unpack(file);
  assert.ok(tables['neon_auth."user"'] && !tables['neon_auth.session']);
  assert.ok(!JSON.stringify(tables).includes('secret-token'));
});
test('a damaged file is refused, and a failed restore changes nothing', async () => {
  assert.throws(() => unpack(file.subarray(0, file.length - 40)));
  const { tables } = unpack(file);
  const old = await readAll(db);
  await assert.rejects(putBack(db, { ...tables, 'public.not_here': tables['public.students'] }), /migrations/);
  // A student whose account is missing cannot come back alone.
  const bad = JSON.stringify(JSON.parse(tables['public.students'].rows).map((s) => ({ ...s, auth_user_id: id(9) })));
  await assert.rejects(putBack(db, { ...tables, 'public.students': { ...tables['public.students'], rows: bad } }));
  assert.deepEqual(await readAll(db), old);
});
test('only old files of the same branch go', () => {
  const day = (n, hour = 1) => new Date(Date.UTC(2026, 0, n, hour));
  const names = Array.from({ length: KEEP_DAYS + 2 }, (_, i) => fileName('main', day(i + 1)));
  const others = [fileName('dev-data', day(1)), fileName('main-2', day(1)), 'my-notes.txt', `${names[0]}.part`];
  assert.deepEqual(oldFiles([...others, ...names, fileName('main', day(5, 9))], 'main'), names.slice(0, 2));
  assert.deepEqual(oldFiles(names.slice(0, KEEP_DAYS), 'main'), []);
});
