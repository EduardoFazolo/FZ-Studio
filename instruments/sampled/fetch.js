// Downloads the recordings the sampled instrument plays, each from its library's own site.
// Nothing is re-hosted and nothing is committed: they land in samples/<library id>/ (see samplesDir()).
import fs from 'node:fs';
import path from 'node:path';
import { LIBRARIES, SOUNDS } from './sounds.js';
import { recordingsOf, samplesDir } from './bank.js';

/** Each sound with its library and how many of its recordings are on this machine. */
export function listSounds() {
  return Object.entries(SOUNDS).map(([name, spec]) => {
    const recordings = recordingsOf(name);
    const pitches = recordings.map((r) => r.midi).filter((m) => m !== null);
    return {
      name,
      about: spec.about,
      play: spec.play || 'notes',
      rings: !!spec.rings,
      library: spec.library,
      licence: LIBRARIES[spec.library].licence,
      recordings: recordings.length,
      present: recordings.filter((r) => fs.existsSync(r.path)).length,
      lowest: pitches.length ? Math.min(...pitches) : null,
      highest: pitches.length ? Math.max(...pitches) : null,
    };
  });
}

/** A WAV file starts with "RIFF", a FLAC file with "fLaC". Anything else is not the recording (an error page). */
function looksLikeAudio(file, data) {
  const start = data.toString('latin1', 0, 4);
  return /\.flac$/i.test(file) ? start === 'fLaC' : start === 'RIFF';
}

/**
 * Fetch the recordings of the named sounds (all sounds when the list is empty). Files already present are
 * kept. Returns { fetched, kept, failed: [{ file, why }], bytes }.
 */
export async function fetchSounds(names, { log = () => {}, parallel = 8 } = {}) {
  const wanted = new Map();
  for (const name of names.length ? names : Object.keys(SOUNDS)) {
    for (const r of recordingsOf(name)) wanted.set(r.path, r);
  }
  const todo = [...wanted.values()].filter((r) => !fs.existsSync(r.path));
  const result = { fetched: 0, kept: wanted.size - todo.length, failed: [], bytes: 0 };
  for (const id of new Set([...wanted.values()].map((r) => r.library))) {
    const library = LIBRARIES[id];
    const count = [...wanted.values()].filter((r) => r.library === id).length;
    log(`${library.name}: ${library.licence} (stated at ${library.licencePage}, read ${library.checked})`);
    log(`  ${count} recordings, from ${library.home} into ${path.join(samplesDir(), id)}`);
  }
  log(`${wanted.size} recordings wanted, ${result.kept} already here, ${todo.length} to download`);

  let next = 0;
  async function worker() {
    while (next < todo.length) {
      const r = todo[next++];
      const url = LIBRARIES[r.library].files + r.file.split('/').map(encodeURIComponent).join('/');
      try {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = Buffer.from(await response.arrayBuffer());
        if (!looksLikeAudio(r.file, data)) throw new Error('not an audio file');
        fs.mkdirSync(path.dirname(r.path), { recursive: true });
        fs.writeFileSync(r.path + '.part', data);
        fs.renameSync(r.path + '.part', r.path);
        result.fetched++;
        result.bytes += data.length;
        if (result.fetched % 20 === 0)
          log(`  ${result.fetched} of ${todo.length} (${(result.bytes / 1e6).toFixed(0)} MB)`);
      } catch (err) {
        result.failed.push({ file: `${r.library}/${r.file}`, why: err.message });
      }
    }
  }
  await Promise.all(Array.from({ length: parallel }, worker));
  return result;
}
