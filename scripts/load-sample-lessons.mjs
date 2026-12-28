// Loads the sample lessons for K1 and Grade 1 (marked as samples), or removes them.
//   node scripts/load-sample-lessons.mjs [branch] [--remove]      branch: dev-data (default) or main
// Needs the Neon CLI to be signed in. The owner URL stays in memory.
import { execFile, execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import pg from 'pg';

const PROJECT_ID = 'fragrant-brook-13902987';
const run = promisify(execFile);
const args = process.argv.slice(2);
const remove = args.includes('--remove');
const branch = args.find((a) => !a.startsWith('--')) ?? 'dev-data';
if (!/^[\w-]+$/.test(branch)) throw new Error('Branch name is not valid.');

// Fixed ids, so running twice changes nothing and removal finds only samples.
const unitId = (n) => `5a3b1e00-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`;
const lessonId = (u, n) => `5a3b1e00-0000-4000-8000-00000000${String(u).padStart(2, '0')}${String(n).padStart(2, '0')}`;
const folder = fileURLToPath(new URL('../samples/lessons/', import.meta.url));
const groups = JSON.parse(readFileSync(`${folder}lessons.json`, 'utf8'));
const target = `--project-id ${PROJECT_ID} --branch ${branch}`;
// The CLI is a .cmd file on Windows, so it needs a shell. Every part is fixed text or checked above.
const neon = (command) => run(`neon ${command}`, { shell: true });
const url = execSync(`neon connection-string ${branch} --project-id ${PROJECT_ID} --role-name neondb_owner --database-name neondb`,
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
const db = new pg.Client({ connectionString: url });
await db.connect();

const images = [];
try {
  await db.query('begin');
  for (const [i, group] of groups.entries()) {
    if (remove) {
      const ids = group.lessons.map((_, n) => lessonId(i + 1, n + 1));
      const { rows } = await db.query('delete from lessons where id = any($1::uuid[]) and is_sample returning image_path', [ids]);
      images.push(...rows.map((r) => r.image_path).filter(Boolean));
      await db.query('delete from units u where id = $1 and not exists (select 1 from lessons where unit_id = u.id)', [unitId(i + 1)]);
      continue;
    }
    await db.query(
      `insert into units (id, level_id, track_id, subject_id, number, title_km, title_en)
       select $1, l.id, t.id, s.id, 1, $4, $5 from levels l, tracks t, subjects s
       where l.code = $2 and t.code = 'COMMON' and s.code = $3 on conflict (id) do nothing`,
      [unitId(i + 1), group.level, group.subject, group.unit_km, group.unit_en]);
    for (const [n, lesson] of group.lessons.entries()) {
      const id = lessonId(i + 1, n + 1);
      const key = lesson.image ? `${id}/image-sample.png` : null;
      const { rowCount } = await db.query(
        `insert into lessons (id, unit_id, sort_order, title_km, title_en, body_km, body_en, image_path, status, is_sample)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, true) on conflict (id) do nothing`,
        [id, unitId(i + 1), n + 1, lesson.title_km, lesson.title_en, lesson.body_km, lesson.body_en, key, lesson.status]);
      if (rowCount && key) images.push([key, lesson.image]);
    }
  }
  if (!remove) {
    await Promise.all(images.map(([key, file]) => neon(`bucket object put lessons/${key} --file "${folder}${file}" --content-type image/png ${target}`)));
  }
  await db.query('commit');
  if (remove) await Promise.all(images.map((key) => neon(`bucket object delete lessons/${key} ${target}`)));
  console.log(`${remove ? 'Removed' : 'Loaded'} on ${branch}. Pictures: ${images.length}.`);
} catch (error) {
  await db.query('rollback');
  console.error(error.code === '23505' ? 'A unit 1 already exists for one of these subjects. Nothing was changed.' : error.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
