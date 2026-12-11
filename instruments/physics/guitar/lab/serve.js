// A small local web server for the guitar lab: the 3D view in this folder, where the physics guitar is
// played live in the browser. It serves the page, the guitar's own code, the songs, and the three.js
// library from node_modules (run `npm install` once). It listens on this machine only (127.0.0.1).
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const LAB = '/instruments/physics/guitar/lab/';
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
};
// the only folders the page may read
const OPEN = [
  'instruments/physics/guitar/',
  'instruments/physics/microphones/',
  'core/',
  'effects/',
  'songs/',
  'examples/',
];

/** Every guitar track of every song: [{ key, title, file, track }] */
async function guitarTracks() {
  const found = [];
  for (const folder of ['songs', 'examples']) {
    const dir = path.join(ROOT, folder);
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir).sort()) {
      if (!name.endsWith('.js')) continue;
      const mod = await import(pathToFileURL(path.join(dir, name)).href);
      const guitars = Object.entries(mod.tracks || {}).filter(([, t]) => t.instrument === 'guitar');
      for (const [track] of guitars) {
        const title = mod.meta?.title || name.replace(/\.js$/, '');
        found.push({
          key: `${folder}/${name}:${track}`,
          title: guitars.length > 1 ? `${title} (${track})` : title,
          file: `/${folder}/${name}`,
          track,
          bpm: mod.meta?.bpm,
        });
      }
    }
  }
  return found;
}

/** The module the audio thread imports: every guitar track by its key, with the song's tempo. */
function songsModule(tracks) {
  const files = [...new Set(tracks.map((t) => t.file))];
  const lines = files.map((file, i) => `import * as song${i} from '${file}';`);
  lines.push('export const SONGS = {');
  for (const t of tracks) {
    const i = files.indexOf(t.file);
    lines.push(
      `  ${JSON.stringify(t.key)}: { bpm: song${i}.meta.bpm, ...song${i}.tracks[${JSON.stringify(t.track)}] },`,
    );
  }
  lines.push('};');
  return lines.join('\n');
}

/** A MIDI or MusicXML file (its bytes) as guitar notes: { meta, notes, summary } */
async function readSheet(name, bytes) {
  const { readScore } = await import('../../../../core/score.js');
  const { guitarNotesFromScore } = await import('../from_score.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fz-lab-'));
  const file = path.join(dir, name.replace(/[^\w.-]+/g, '_'));
  try {
    fs.writeFileSync(file, bytes);
    const score = readScore(file);
    const picked = score.pick({});
    const result = guitarNotesFromScore(picked, score.bpm);
    return {
      meta: { title: picked.name || name, bpm: score.bpm },
      notes: result.notes,
      summary:
        `track "${picked.name}", ${result.notes.length} notes, ${score.bpm.toFixed(0)} BPM, ` +
        `${result.moved} octave moves to fit the neck, ${result.dropped} notes dropped`,
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Start the server. Resolves to { server, url } once it is listening. */
export async function serveLab({ port = 5398 } = {}) {
  const three = path.join(ROOT, 'node_modules', 'three');
  if (!fs.existsSync(three)) {
    throw new Error('the guitar lab draws with three.js, which is not installed: run "npm install" first');
  }
  const tracks = await guitarTracks();
  const server = http.createServer(async (request, response) => {
    const send = (status, type, data) => {
      response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
      response.end(data);
    };
    const url = new URL(request.url, 'http://localhost');
    const name = decodeURIComponent(url.pathname);
    if (name.includes('..')) return send(404, 'text/plain', 'not found');

    if (name === '/') {
      response.writeHead(302, { location: LAB });
      return response.end();
    }
    if (name === '/lab/songs.json') return send(200, TYPES['.json'], JSON.stringify(tracks));
    if (name === '/lab/songs.js') return send(200, TYPES['.js'], songsModule(tracks));
    if (name === '/api/import' && request.method === 'POST') {
      try {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        const sheet = await readSheet(url.searchParams.get('name') || 'sheet.mid', Buffer.concat(chunks));
        return send(200, TYPES['.json'], JSON.stringify(sheet));
      } catch (err) {
        return send(500, TYPES['.json'], JSON.stringify({ error: err.message }));
      }
    }

    let file = null;
    if (name.startsWith('/three/')) file = path.join(three, name.slice('/three/'.length));
    else if (name === LAB) file = path.join(ROOT, LAB, 'index.html');
    else if (OPEN.some((folder) => name.startsWith('/' + folder))) file = path.join(ROOT, name);
    if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile() || !TYPES[path.extname(file)])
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
