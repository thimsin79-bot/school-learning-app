// Set or reset the password of an existing account. Run it yourself:
//   node scripts/set-password.mjs <user name> [branch]
// The password is typed here, hidden, and only its hash is sent to Neon.
// Needs the Neon CLI to be signed in. The owner URL stays in memory.
import { execSync } from 'node:child_process';
import { randomBytes, scryptSync } from 'node:crypto';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import pg from 'pg';
import { LOGIN_DOMAIN } from '../src/config.js';

const PROJECT_ID = 'fragrant-brook-13902987';
const [user, branch = 'main'] = process.argv.slice(2);
// Short passwords are only for made-up accounts on the test branch.
const MIN_LENGTH = branch === 'dev-data' ? 5 : 10;

function fail(message) {
  console.error(message);
  process.exit(1);
}

if (!user) fail('Usage: node scripts/set-password.mjs <user name> [branch]');
if (!/^[\w.-]+$/.test(branch)) fail('Branch name is not valid.');

function askHidden(label) {
  return new Promise((resolve) => {
    process.stdout.write(label);
    // Readline echoes into this stream, which throws everything away.
    const silent = new Writable({ write: (chunk, encoding, done) => done() });
    const rl = createInterface({ input: process.stdin, output: silent, terminal: true });
    rl.on('SIGINT', () => {
      rl.close();
      fail('\nCancelled. Nothing was changed.');
    });
    rl.question('', (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

async function readPassword() {
  if (!process.stdin.isTTY) {
    let text = '';
    for await (const chunk of process.stdin) text += chunk;
    return text.split(/\r?\n/)[0];
  }
  const first = await askHidden('New password: ');
  const second = await askHidden('Type it again: ');
  if (first !== second) fail('The two passwords are different. Nothing was changed.');
  return first;
}

// Same format as Better Auth: "<salt hex>:<scrypt key hex>".
function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const options = { N: 16384, r: 16, p: 1, maxmem: 128 * 16384 * 16 * 2 };
  return `${salt}:${scryptSync(password.normalize('NFKC'), salt, 64, options).toString('hex')}`;
}

const email = (user.includes('@') ? user : `${user}@${LOGIN_DOMAIN}`).toLowerCase();
const password = await readPassword();
if (password.length < MIN_LENGTH) fail(`Use at least ${MIN_LENGTH} characters. Nothing was changed.`);
if (password.length > 128) fail('Use at most 128 characters. Nothing was changed.');

const url = execSync(
  `neon connection-string ${branch} --project-id ${PROJECT_ID} --role-name neondb_owner --database-name neondb`,
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
).trim();
const db = new pg.Client({ connectionString: url });
await db.connect();
try {
  await db.query('begin');
  const found = await db.query('select id, role from neon_auth."user" where email = $1', [email]);
  if (found.rowCount !== 1) throw new Error(`No account named "${user}" on branch ${branch}.`);
  const { id, role } = found.rows[0];
  const hash = hashPassword(password);
  const updated = await db.query(
    `update neon_auth.account set password = $1, "updatedAt" = now()
     where "userId" = $2 and "providerId" = 'credential'`,
    [hash, id],
  );
  if (updated.rowCount === 0) {
    await db.query(
      `insert into neon_auth.account
         (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt")
       values (gen_random_uuid(), $1::text, 'credential', $1::uuid, $2, now(), now())`,
      [id, hash],
    );
  }
  // Old sign-ins must not outlive the old password.
  await db.query('delete from neon_auth.session where "userId" = $1', [id]);
  await db.query('commit');
  console.log(`Password saved for "${user}" (role: ${role}, branch: ${branch}).`);
} catch (error) {
  await db.query('rollback');
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
