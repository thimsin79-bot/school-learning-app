// Puts a backup file back into a Neon branch.
// Look only:  node scripts/restore.mjs <file> <branch>
// Replace:    node scripts/restore.mjs <file> <branch> --replace=<branch>
// Everything in the school tables of that branch is replaced, so it saves them to a file first.
import { mkdirSync, readFileSync } from 'node:fs';
import { connect, FOLDER, saveBackup, total } from './backup-connect.mjs';
import { putBack, readAll, unpack } from './backup-core.mjs';

const [file, branch, flag] = process.argv.slice(2);
let db;
try {
  if (!file || !branch) throw new Error('Run: node scripts/restore.mjs <file> <branch>');
  if (flag && flag !== `--replace=${branch}`) throw new Error(`To replace the data, end with --replace=${branch}`);
  const backup = unpack(readFileSync(file));
  console.log(`File: ${backup.branch}, ${backup.at}, ${total(backup.tables)} rows`);
  db = await connect(branch, { readOnly: !flag });
  if (!flag) {
    const now = await readAll(db);
    for (const name of new Set([...Object.keys(now), ...Object.keys(backup.tables)])) {
      const [a, b] = [now[name]?.count ?? '-', backup.tables[name]?.count ?? '-'];
      if (a !== b) console.log(`${name}: ${a} rows now, ${b} in the file`);
    }
    console.log(`Nothing was changed. To replace the data of ${branch}, run this again with --replace=${branch}`);
  } else {
    mkdirSync(FOLDER, { recursive: true });
    console.log(`Saved first: ${(await saveBackup(db, branch)).path}`);
    await putBack(db, backup.tables);
    console.log(`OK: ${branch} now holds the data of the file.`);
  }
} catch (err) {
  console.error(`FAILED, nothing was changed: ${err.message}`);
  process.exitCode = 1;
} finally {
  await db?.end();
}
