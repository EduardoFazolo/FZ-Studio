// Downloads the recordings the sampled instrument plays, straight from the bank's own repository.
// Nothing is re-hosted and nothing is committed: they land in samples/ (see samplesDir()).
import fs from 'node:fs';
import path from 'node:path';
import { BANK, SOUNDS } from './sounds.js';
import { recordingsOf, samplesDir } from './bank.js';

/** Each sound with how many of its recordings are on this machine. */
export function listSounds() {
  return Object.entries(SOUNDS).map(([name, spec]) => {
    const recordings = recordingsOf(name);
    return {
      name,
      about: spec.about,
      rings: !!spec.rings,
      recordings: recordings.length,
      present: recordings.filter((r) => fs.existsSync(r.path)).length,
      lowest: Math.min(...recordings.map((r) => r.midi)),
      highest: Math.max(...recordings.map((r) => r.midi)),
    };
  });
}

const urlOf = (file) => BANK.files + file.split('/').map(encodeURIComponent).join('/');

/**
 * Fetch the recordings of the named sounds (all sounds when the list is empty). Files already present are
 * kept. Returns { fetched, kept, failed: [{ file, why }], bytes }.
 */
export async function fetchSounds(names, { log = () => {}, parallel = 8 } = {}) {
  const wanted = new Map();
  for (const name of names.length ? names : Object.keys(SOUNDS)) {
    for (const r of recordingsOf(name)) wanted.set(r.file, r);
  }
  const todo = [...wanted.values()].filter((r) => !fs.existsSync(r.path));
  const result = { fetched: 0, kept: wanted.size - todo.length, failed: [], bytes: 0 };
  log(`${BANK.name}, ${BANK.licence}`);
  log(`from ${BANK.home} into ${path.join(samplesDir(), BANK.id)}`);
  log(`${wanted.size} recordings wanted, ${result.kept} already here, ${todo.length} to download`);

  let next = 0;
  async function worker() {
    while (next < todo.length) {
      const r = todo[next++];
      try {
        const response = await fetch(urlOf(r.file));
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = Buffer.from(await response.arrayBuffer());
        if (data.toString('latin1', 0, 4) !== 'RIFF') throw new Error('not a WAV file');
        fs.mkdirSync(path.dirname(r.path), { recursive: true });
        fs.writeFileSync(r.path + '.part', data);
        fs.renameSync(r.path + '.part', r.path);
        result.fetched++;
        result.bytes += data.length;
        if (result.fetched % 20 === 0)
          log(`  ${result.fetched} of ${todo.length} (${(result.bytes / 1e6).toFixed(0)} MB)`);
      } catch (err) {
        result.failed.push({ file: r.file, why: err.message });
      }
    }
  }
  await Promise.all(Array.from({ length: parallel }, worker));
  return result;
}
