// A small local web server for the song debugger. It serves the page in this folder and the debug data of
// the songs rendered into the output folder. It listens on this machine only (127.0.0.1).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PAGE = path.dirname(fileURLToPath(import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.wav': 'audio/wav',
};
const PAGE_FILES = ['index.html', 'debugger.js', 'debugger.css'];

/** { slug: title } of the songs in outDir that have debug data. */
function songsIn(outDir) {
  const songs = {};
  if (!fs.existsSync(outDir)) return songs;
  for (const slug of fs.readdirSync(outDir).sort()) {
    const file = path.join(outDir, slug, 'debug', 'data.json');
    if (fs.existsSync(file)) songs[slug] = JSON.parse(fs.readFileSync(file, 'utf8')).title;
  }
  return songs;
}

/** Start the server. Resolves to { server, url } once it is listening. */
export function serveDebugger(outDir, { port = 5395 } = {}) {
  const server = http.createServer((request, response) => {
    const send = (status, type, data) => {
      response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
      response.end(data);
    };
    const url = new URL(request.url, 'http://localhost');
    const name = decodeURIComponent(url.pathname);
    if (name === '/songs.json') return send(200, TYPES['.json'], JSON.stringify(songsIn(outDir)));

    let file = null;
    const song = /^\/song\/([\w-]+)\/([\w.-]+)$/.exec(name);
    if (song && !song[2].includes('..')) file = path.join(outDir, song[1], 'debug', song[2]);
    else if (name === '/') file = path.join(PAGE, 'index.html');
    else if (PAGE_FILES.includes(name.slice(1))) file = path.join(PAGE, name.slice(1));

    if (!file || !fs.existsSync(file) || !TYPES[path.extname(file)])
      return send(404, 'text/plain', 'not found');
    send(200, TYPES[path.extname(file)], fs.readFileSync(file));
  });
  return new Promise((resolve, reject) => {
    server.on('error', (err) => {
      reject(
        err.code === 'EADDRINUSE'
          ? new Error(`port ${port} is already in use: pick another with --port <n>`)
          : err,
      );
    });
    server.listen(port, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${port}/` }));
  });
}
