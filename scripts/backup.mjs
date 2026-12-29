// Saves one Neon branch into a file. It only reads the database.
// Run: node scripts/backup.mjs main
// The files hold the details of students: keep the folder private.
import { appendFileSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { connect, FOLDER, saveBackup, total } from './backup-connect.mjs';
import { oldFiles } from './backup-core.mjs';

const branch = process.argv[2];
mkdirSync(FOLDER, { recursive: true });
const log = (text) => {
  console.log(text);
  appendFileSync(`${FOLDER}/backup-log.txt`, `${new Date().toISOString()} ${text}\n`);
};
let db;
try {
  db = await connect(branch, { readOnly: true });
  const { path, tables } = await saveBackup(db, branch);
  log(`OK ${branch}: ${Object.keys(tables).length} tables, ${total(tables)} rows, ${Math.ceil(statSync(path).size / 1024)} KB, ${path}`);
  for (const name of oldFiles(readdirSync(FOLDER), branch)) {
    unlinkSync(`${FOLDER}/${name}`);
    log(`Old backup deleted: ${name}`);
  }
} catch (err) {
  log(`FAILED ${branch}: ${err.message}`);
  process.exitCode = 1;
} finally {
  await db?.end();
}
