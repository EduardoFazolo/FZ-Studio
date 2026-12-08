// The families of synth sounds. A sound is named "<family>.<sound>", for example "rpg.box".
const FAMILIES = {
  console: 'console.js',
  rpg: 'rpg.js',
  band: 'band.js',
  soft: 'soft.js',
  trance: 'trance.js',
};

const loaded = new Map();
async function family(name) {
  if (!FAMILIES[name])
    throw new Error(`unknown synth family "${name}". Known: ${Object.keys(FAMILIES).join(', ')}`);
  if (!loaded.has(name)) loaded.set(name, await import(`./${FAMILIES[name]}`));
  return loaded.get(name);
}

/** A family by name: { about, sounds, chain? } */
export const findFamily = family;

/** The sound behind a name like "rpg.box": { sound, file } */
export async function findSound(name) {
  const [familyName, soundName] = String(name).split('.');
  const mod = await family(familyName);
  const sound = mod.sounds[soundName];
  if (!sound) {
    throw new Error(
      `unknown synth sound "${name}". The ${familyName} family has: ${Object.keys(mod.sounds).join(', ')}`,
    );
  }
  return { sound, file: FAMILIES[familyName] };
}

/** Every synth sound: [{ name, family, about }] */
export async function listSynthSounds() {
  const all = [];
  for (const familyName of Object.keys(FAMILIES)) {
    const mod = await family(familyName);
    for (const [name, sound] of Object.entries(mod.sounds)) {
      all.push({
        name: `${familyName}.${name}`,
        family: familyName,
        familyAbout: mod.about,
        about: sound.about,
      });
    }
  }
  return all;
}
