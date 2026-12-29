// Connects to a Neon branch as its owner, with the login of the Neon CLI on this computer.
// The connection string is never shown or saved.
import { execSync } from 'node:child_process';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { fileName, pack, readAll, unpack } from './backup-core.mjs';

const PROJECT = 'fragrant-brook-13902987';
// Beside the project, so a backup can never be sent to GitHub.
export const FOLDER = process.env.BACKUP_FOLDER || fileURLToPath(new URL('../../backups/', import.meta.url));

export async function connect(branch, { readOnly }) {
  if (!/^[\w-]+$/.test(branch ?? '')) throw new Error('Give the name of a Neon branch, for example dev-data.');
  let url;
  try {
    url = execSync(`neon connection-string ${branch} --project-id ${PROJECT} --role-name neondb_owner --database-name neondb`,
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 }).trim().split('\n').at(-1);
  } catch (err) {
    throw new Error(`Neon CLI: ${String(err.stderr || err.message).trim().split('\n')[0]}  (if you are signed out, run: neon login)`);
  }
  const db = new pg.Client({ connectionString: url.replace('sslmode=require', 'sslmode=verify-full'), connectionTimeoutMillis: 30_000 });
  await db.connect();
  if (readOnly) await db.query('set default_transaction_read_only = on');
  return db;
}

// Writes the file, reads it again to check it, and only then gives it its name.
export async function saveBackup(db, branch) {
  const at = new Date();
  const path = join(FOLDER, fileName(branch, at));
  writeFileSync(`${path}.part`, pack({ branch, at: at.toISOString() }, await readAll(db)), { flag: 'wx' });
  const { tables } = unpack(readFileSync(`${path}.part`));
  renameSync(`${path}.part`, path);
  return { path, tables };
}
export const total = (tables) => Object.values(tables).reduce((n, t) => n + t.count, 0);
