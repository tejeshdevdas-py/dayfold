'use strict';

const { readFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { join } = require('node:path');
function appServer() {
  // Only serve the app shell. No URL from a request reaches the filesystem.
  const files = new Map();
  const types = {
    'text/html': ['index.html','calendar-auth.html'],
    'text/css': ['styles.css', 'studio.css', 'boards.css', 'rhythm.css', 'assistant.css','scheduling.css','connections.css','membership.css','controls.css'],
    'text/javascript': [
      'model.js',
      'history.js','controls.js','language.js',
      'scheduling.js','connections.js','calendar-auth.js','membership.js','vault.js','live.js','vendor/pack.js','vendor/realtime.js',
      'studio.js',
      'boards.js',
      'rhythm.js',
      'assistant.js',
      'store.js',
      'icons.js',
      'seed.js',
      'app.js',
      'sw.js',
      'config.js',
      'sync.js',
      'cloud.js',
      'preferences.js',
      'reminders.js',
      'calendar.js',
      'push.js',
      'vendor/auth.js',
    ],
    'font/woff2': ['inter.woff2'],
    'image/svg+xml': ['landscape.svg', 'mark.svg'],
    'image/png': ['icon-192.png', 'icon-512.png'],
    'application/manifest+json': ['manifest.webmanifest'],
  };
  for (const [type, names] of Object.entries(types)) {
    for (const name of names) {
      files.set('/' + name, { type, body: readFileSync(join(__dirname, '..', name)) });
    }
  }
  files.set('/', files.get('/index.html'));
  return createServer((request, response) => {
    const file = files.get(request.url.split('?')[0]);
    if (!file || request.method !== 'GET') return response.writeHead(404).end();
    response.writeHead(200, { 'Content-Type': file.type, 'Cache-Control': 'no-store' }).end(file.body);
  });
}

module.exports = appServer;
if (require.main === module) {
  const port = Number(process.env.PORT || 4173);
  const server = appServer();
  server.listen(port, '127.0.0.1', () => {
    console.log('Dayfold is ready at http://127.0.0.1:' + server.address().port + '/');
  });
}
