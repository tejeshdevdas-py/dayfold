'use strict';
// Rebuild the optional, lazy-loaded Supabase Auth client from pinned dependencies.
const { buildSync } = require('esbuild');
const { join, dirname } = require('node:path');
const { readFileSync, writeFileSync, mkdirSync } = require('node:fs');
const out = join(__dirname, '..', 'vendor');
mkdirSync(out, { recursive: true });
const auth = dirname(require.resolve('@supabase/auth-js/package.json'));
const tslib = dirname(require.resolve('tslib/package.json'));
buildSync({
  stdin: { contents: 'export { AuthClient } from "@supabase/auth-js";', resolveDir: join(__dirname, '..') },
  bundle: true,
  platform: 'browser',
  format: 'iife',
  globalName: 'DayAuth',
  minify: true,
  target: 'es2020',
  // Keep the SDK's literal whitespace alphabet escaped in the generated file.
  supported: { 'template-literal': false },
  legalComments: 'inline',
  charset: 'ascii',
  banner: { js: '/*! Supabase Auth and tslib. See vendor/AUTH-LICENSE.txt. */' },
  outfile: join(out, 'auth.js'),
});
const license = [join(auth, 'LICENSE'), join(tslib, 'LICENSE.txt')]
  .map((path) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n').trim())
  .join('\n\n');
writeFileSync(join(out, 'AUTH-LICENSE.txt'), license + '\n');
