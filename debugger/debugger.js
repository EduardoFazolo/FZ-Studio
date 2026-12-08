// The song debugger page. Served by `fz debug` (debugger/serve.js):
//   /songs.json                 { slug: title } of the songs that have debug data
//   /song/<slug>/data.json      what debugger/export.js wrote
//   /song/<slug>/<part>.wav     each part as it sits in the mix
// ?song=<slug> opens a song; without it the page lists the songs.

const LANE = 56; // height of a track's lane, px
const LOUDNESS = 40; // height of the loudness strip, px
const STEP = 0.25; // seconds between loudness readings (as in export.js)

const slug = new URLSearchParams(location.search).get('song');
const body = document.getElementById('body');
const clock = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
const decibels = (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`;
const escapeHtml = (text) =>
  String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

if (slug) openSong(slug);
else listSongs();

async function listSongs() {
  const songs = await fetch('/songs.json')
    .then((r) => r.json())
    .catch(() => ({}));
  const items = Object.entries(songs).map(
    ([id, title]) => `<li><a href="?song=${encodeURIComponent(id)}">${escapeHtml(title)}</a></li>`,
  );
  body.innerHTML =
    '<p class="help">Pick a song. To add one: <code>fz debug &lt;song&gt;</code>.</p>' +
    `<ul id="songs">${items.join('')}</ul>`;
}

async function openSong(slug) {
  const base = `/song/${encodeURIComponent(slug)}/`;
  const data = await (await fetch(base + 'data.json')).json();
  document.title = `${data.title} · debugger`;
  document.getElementById('title').textContent = data.title;
  body.innerHTML = `
    <p class="help">${escapeHtml(data.note || '')}</p>
    <p class="help">Play, or click any note to play from there. <b>M</b> mutes a track, <b>S</b> plays only the
      tracks marked S, the slider sets a track's volume (double-click it for 0). The volumes are remembered in
      this browser. <b>Copy levels</b> gives one line with your changes, to pass on ("at 0:21 the cellos are too
      loud" plus that line is a complete report). Space plays and stops.</p>
    <div class="bar">
      <button id="play">Loading…</button>
      <button id="home" title="back to the start">⏮</button>
      <span id="now">0:00.0</span>
      <label><input type="checkbox" id="loop" /> loop</label>
      <button id="unmute">Unmute all</button>
      <button id="reset">Reset volumes</button>
      <label>all <input type="range" id="all" min="-30" max="6" step="0.5" value="0" /> <span id="all-db"></span></label>
      <label>zoom <input type="range" id="zoom" min="20" max="200" value="70" /></label>
    </div>
    <div class="bar"><button id="copy">Copy levels</button><input id="levels" readonly /></div>
    <div class="row">
      <div class="names" id="names"></div>
      <div class="timeline" id="timeline"><div class="inner" id="inner"></div></div>
    </div>`;
  const $ = (id) => document.getElementById(id);
  const playButton = $('play');
  const loopBox = $('loop');

  // ---- audio: every part decoded, all started together, each through its own gain -----------------------
  const audio = new AudioContext();
  let loaded = 0;
  const buffers = await Promise.all(
    data.parts.map(async (part) => {
      const buffer = await audio.decodeAudioData(await (await fetch(base + part.file)).arrayBuffer());
      playButton.textContent = `Loading ${++loaded}/${data.parts.length}`;
      return buffer;
    }),
  );
  const output = audio.createGain();
  output.connect(audio.destination);
  const gains = data.parts.map(() => {
    const gain = audio.createGain();
    gain.connect(output);
    return gain;
  });

  // ---- volumes, in dB, remembered per song in this browser ----------------------------------------------
  const storageKey = `fz-debug-levels-${slug}`;
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(storageKey)) || {};
  } catch {
    saved = {};
  }
  const state = data.parts.map((part) => ({ mute: false, solo: false, db: +saved[part.id] || 0 }));
  let allDb = +saved['*all'] || 0;

  function showLevels() {
    const changes = {};
    data.parts.forEach((part, i) => {
      if (state[i].db) changes[part.id] = state[i].db;
    });
    if (allDb) changes['*all'] = allDb;
    try {
      localStorage.setItem(storageKey, JSON.stringify(changes));
    } catch {
      // private window: the volumes are just not remembered
    }
    const words = data.parts
      .map((part, i) => (state[i].db ? `${part.id} ${decibels(state[i].db)}` : ''))
      .filter(Boolean);
    if (allDb) words.push(`everything ${decibels(allDb)}`);
    $('levels').value = `${slug}: ${words.join(', ') || 'no volume changes'}`;
  }

  // ---- transport ---------------------------------------------------------------------------------------
  let sources = [];
  let startedAt = 0; // audio clock time at which playback started
  let offset = 0; // position in the song playback started from, seconds
  let playing = false;

  function position() {
    if (!playing) return offset;
    const t = offset + audio.currentTime - startedAt;
    return loopBox.checked ? t % data.seconds : Math.min(t, data.seconds);
  }
  function stop() {
    if (playing) offset = position();
    for (const source of sources) {
      try {
        source.stop();
      } catch {
        // already stopped
      }
    }
    sources = [];
    playing = false;
    playButton.textContent = 'Play';
  }
  function start(at) {
    stop();
    offset = Math.max(0, Math.min(at, data.seconds - 0.01));
    startedAt = audio.currentTime + 0.05;
    audio.resume();
    sources = buffers.map((buffer, i) => {
      const source = audio.createBufferSource();
      source.buffer = buffer;
      source.loop = loopBox.checked;
      source.connect(gains[i]);
      source.start(startedAt, offset);
      return source;
    });
    playing = true;
    playButton.textContent = 'Pause';
  }
  playButton.textContent = 'Play';
  playButton.onclick = () => (playing ? stop() : start(offset));
  $('home').onclick = () => (playing ? start(0) : (offset = 0));
  loopBox.onchange = () => {
    if (playing) start(position());
  };
  document.addEventListener('keydown', (event) => {
    if (event.code === 'Space' && event.target.tagName !== 'INPUT') {
      event.preventDefault();
      playButton.onclick();
    }
  });

  // ---- drawing -----------------------------------------------------------------------------------------
  const inner = $('inner');
  const timeline = $('timeline');
  const names = $('names');
  let pxPerSecond = 70;
  let lanes = [];
  let noteElements = []; // [element, note]

  function applyGains() {
    const anySolo = state.some((s) => s.solo);
    output.gain.setTargetAtTime(10 ** (allDb / 20), audio.currentTime, 0.01);
    state.forEach((s, i) => {
      const on = !s.mute && (!anySolo || s.solo);
      gains[i].gain.setTargetAtTime(on ? 10 ** (s.db / 20) : 0, audio.currentTime, 0.01);
      lanes[i]?.classList.toggle('off', !on);
    });
  }

  function drawRuler(width) {
    const ruler = document.createElement('div');
    ruler.className = 'ruler';
    inner.appendChild(ruler);
    names.insertAdjacentHTML('beforeend', '<div class="ruler-name"></div>');
    const every = pxPerSecond < 40 ? 4 : pxPerSecond < 100 ? 2 : 1;
    for (let s = 0; s <= data.seconds; s += every) {
      const mark = document.createElement('span');
      mark.style.left = `${s * pxPerSecond}px`;
      mark.textContent = clock(s).replace('.0', '');
      ruler.appendChild(mark);
    }
    ruler.onclick = (event) =>
      start((event.offsetX + (event.target === ruler ? 0 : event.target.offsetLeft)) / pxPerSecond);
    for (const section of data.sections) {
      const line = document.createElement('div');
      line.className = 'section';
      line.style.left = `${section.t * pxPerSecond}px`;
      line.innerHTML = `<b>${escapeHtml(section.name)}</b>`;
      inner.appendChild(line);
    }

    names.insertAdjacentHTML('beforeend', '<div class="loudness-name">Loudness (all)</div>');
    const canvas = document.createElement('canvas');
    canvas.className = 'loudness';
    canvas.width = width;
    canvas.height = LOUDNESS;
    inner.appendChild(canvas);
    const pen = canvas.getContext('2d');
    pen.fillStyle = '#4a7';
    data.level.forEach((db, i) => {
      const h = Math.max(0, Math.min(LOUDNESS, ((db + 40) * LOUDNESS) / 30)); // -40 dB at the bottom, -10 dB at the top
      pen.fillRect(i * STEP * pxPerSecond, LOUDNESS - h, Math.max(1, STEP * pxPerSecond - 1), h);
    });
    canvas.onclick = (event) => start(event.offsetX / pxPerSecond);
  }

  function drawPart(part, i, width) {
    // its name and controls
    const row = document.createElement('div');
    row.className = 'part';
    row.innerHTML = `<span class="name">${escapeHtml(part.id)} <span class="kind">${escapeHtml(part.kind || '')}</span></span>`;
    for (const key of ['mute', 'solo']) {
      const button = document.createElement('button');
      button.textContent = key[0].toUpperCase();
      button.className = key + (state[i][key] ? ' on' : '');
      button.title = key;
      button.onclick = () => {
        state[i][key] = !state[i][key];
        button.classList.toggle('on', state[i][key]);
        applyGains();
      };
      row.appendChild(button);
    }
    const fader = document.createElement('input');
    fader.type = 'range';
    fader.min = -30;
    fader.max = 12;
    fader.step = 0.5;
    fader.value = state[i].db;
    fader.title = `volume of ${part.id}`;
    const readout = document.createElement('span');
    readout.className = 'db';
    readout.textContent = decibels(state[i].db);
    const setVolume = (db) => {
      state[i].db = db;
      fader.value = db;
      readout.textContent = decibels(db);
      applyGains();
      showLevels();
    };
    fader.oninput = () => setVolume(+fader.value);
    fader.ondblclick = () => setVolume(0);
    row.append(fader, readout);
    names.appendChild(row);

    // its lane: its own loudness, faint, behind its notes
    const lane = document.createElement('div');
    lane.className = 'lane';
    inner.appendChild(lane);
    lanes.push(lane);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = LANE;
    lane.appendChild(canvas);
    const pen = canvas.getContext('2d');
    pen.fillStyle = '#26332b';
    part.level.forEach((db, j) => {
      const h = Math.max(0, Math.min(LANE, ((db + 55) * LANE) / 45));
      pen.fillRect(j * STEP * pxPerSecond, LANE - h, Math.max(1, STEP * pxPerSecond), h);
    });
    if (!part.has_notes) {
      lane.insertAdjacentHTML(
        'beforeend',
        '<div class="none">this track gave no note list (it drives the hands directly)</div>',
      );
      return;
    }

    // its notes, higher in the lane for higher notes
    const pitches = part.notes.filter((n) => n.m !== null).map((n) => n.m);
    const lowest = Math.min(...pitches);
    const highest = Math.max(...pitches);
    for (const note of part.notes) {
      const element = document.createElement('div');
      element.className = 'note' + (note.m === null ? ' hit' : '');
      const top =
        note.m === null || highest === lowest ? 18 : 36 - ((note.m - lowest) / (highest - lowest)) * 34;
      const width = Math.max(3, note.d * pxPerSecond - 1);
      element.style.left = `${note.t * pxPerSecond}px`;
      element.style.width = `${width}px`;
      element.style.top = `${top}px`;
      element.textContent = width > 18 ? note.n : '';
      element.title = `${part.id}: ${note.n}${note.label ? ` (${note.label})` : ''} at ${clock(note.t)}, ${note.d.toFixed(2)} s`;
      element.onclick = () => start(note.t);
      lane.appendChild(element);
      noteElements.push([element, note]);
    }
  }

  function draw() {
    inner.innerHTML = '<div id="cursor"></div>';
    names.innerHTML = '';
    lanes = [];
    noteElements = [];
    const width = data.seconds * pxPerSecond;
    inner.style.width = `${width}px`;
    drawRuler(width);
    data.parts.forEach((part, i) => drawPart(part, i, width));
    applyGains();
  }

  // ---- the remaining controls --------------------------------------------------------------------------
  const allSlider = $('all');
  const showAll = () => {
    allSlider.value = allDb;
    $('all-db').textContent = decibels(allDb);
  };
  const setAll = (db) => {
    allDb = db;
    showAll();
    applyGains();
    showLevels();
  };
  allSlider.oninput = () => setAll(+allSlider.value);
  allSlider.ondblclick = () => setAll(0);
  $('unmute').onclick = () => {
    for (const s of state) s.mute = s.solo = false;
    draw();
  };
  $('reset').onclick = () => {
    for (const s of state) s.db = 0;
    allDb = 0;
    showAll();
    draw();
    showLevels();
  };
  $('copy').onclick = async (event) => {
    const field = $('levels');
    field.select();
    try {
      await navigator.clipboard.writeText(field.value);
    } catch {
      document.execCommand('copy');
    }
    event.target.textContent = 'Copied';
    setTimeout(() => (event.target.textContent = 'Copy levels'), 1200);
  };
  $('zoom').oninput = (event) => {
    const t = position();
    pxPerSecond = +event.target.value;
    draw();
    timeline.scrollLeft = t * pxPerSecond - 120;
  };

  draw();
  showAll();
  showLevels();

  // ---- the moving cursor ---------------------------------------------------------------------------------
  const nowText = $('now');
  let lastDrawn = -1;
  (function tick() {
    const t = position();
    const cursor = document.getElementById('cursor');
    if (cursor) cursor.style.left = `${t * pxPerSecond}px`;
    nowText.textContent = `${clock(t)} / ${clock(data.seconds)}`;
    if (playing) {
      const x = t * pxPerSecond - timeline.scrollLeft;
      if (x < 60 || x > timeline.clientWidth - 120) timeline.scrollLeft = t * pxPerSecond - 120;
      if (!loopBox.checked && t >= data.seconds) {
        stop();
        offset = 0;
      }
    }
    if (Math.abs(t - lastDrawn) > 0.02) {
      lastDrawn = t;
      for (const [element, note] of noteElements)
        element.classList.toggle('now', t >= note.t && t < note.t + note.d);
    }
    requestAnimationFrame(tick);
  })();
}
