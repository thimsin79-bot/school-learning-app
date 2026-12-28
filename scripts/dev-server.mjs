// Local test site: http://localhost:8080 with the dev-data branch, never main.
// Run: npm run dev   (or double-click scripts/start-test-site.cmd)
// Only public/ and src/ are served, so .env files stay private.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';

const ROOT = new URL('../', import.meta.url);
const PORT = 8080; // the dev-data API allows this origin
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
};
// main host -> dev-data host
const HOSTS = [
  ['ep-falling-river-br5sa99d', 'ep-bitter-truth-brldou41'],
  ['br-lively-grass-br50t6ow', 'br-royal-leaf-brz7f6ft'],
];

function toDevData(text) {
  for (const [main, dev] of HOSTS) {
    if (!text.includes(main)) throw new Error(`src/config.js no longer contains ${main}`);
    text = text.replaceAll(main, dev);
  }
  return text;
}

const server = createServer(async (request, response) => {
  let path = new URL(request.url, 'http://localhost').pathname;
  if (path === '/') return response.writeHead(302, { Location: '/public/index.html' }).end();
  if (path.endsWith('/')) path += 'index.html';
  if (!/^\/(public|src)\/[\w./-]+$/.test(path) || path.includes('..')) return response.writeHead(404).end();
  let body;
  try {
    body = await readFile(new URL('.' + path, ROOT));
  } catch {
    return response.writeHead(404).end();
  }
  try {
    if (path === '/src/config.js') body = toDevData(body.toString('utf8'));
  } catch (error) {
    console.error(error.message);
    return response.writeHead(500).end();
  }
  response.writeHead(200, {
    'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream',
    'Cache-Control': 'no-store',
  });
  response.end(body);
});

server.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${PORT} is already in use.` : error.message);
  process.exit(1);
});
server.listen(PORT, 'localhost', () => {
  console.log(`Test site: http://localhost:${PORT}  (database branch: dev-data)`);
  console.log('Close this window to stop it.');
});
