// Puts the browser part of @neon/auth into one file: src/vendor/neon-auth.js.
// Run after changing its version in package.json: npm install, then npm run vendor.
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

const { version } = JSON.parse(readFileSync(new URL('../node_modules/@neon/auth/package.json', import.meta.url)));
await build({
  stdin: { contents: `export { createAuthClient, isAuthApiError } from '@neon/auth';`, resolveDir: process.cwd() },
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  legalComments: 'inline',
  define: { 'process.env.NODE_ENV': '"production"' },
  banner: { js: `/* @neon/auth ${version}, built by scripts/build-vendor.mjs. Do not edit. */` },
  outfile: 'src/vendor/neon-auth.js',
});
console.log(`src/vendor/neon-auth.js: @neon/auth ${version}`);
