// Reading and writing WAV files.
// Audio in memory is always a pair of Float32Arrays [left, right] at one sample rate.
import fs from 'node:fs';

function header(frames, rate, channels, bytesPerSample, format) {
  const dataBytes = frames * channels * bytesPerSample;
  const b = Buffer.alloc(44 + dataBytes);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + dataBytes, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(format, 20); // 1 = integer PCM, 3 = IEEE float
  b.writeUInt16LE(channels, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * channels * bytesPerSample, 28);
  b.writeUInt16LE(channels * bytesPerSample, 32);
  b.writeUInt16LE(bytesPerSample * 8, 34);
  b.write('data', 36);
  b.writeUInt32LE(dataBytes, 40);
  return b;
}

/** Stereo 32-bit float: samples keep their true level, nothing is clipped. Used for saved tracks. */
export function writeWavFloat(file, [L, R], rate) {
  const n = L.length;
  const b = header(n, rate, 2, 4, 3);
  for (let i = 0; i < n; i++) {
    b.writeFloatLE(L[i], 44 + i * 8);
    b.writeFloatLE(R[i], 48 + i * 8);
  }
  fs.writeFileSync(file, b);
}

/** Stereo 16-bit: clipped to -1..1. Used for the mix and for files a browser has to play. */
export function writeWav16(file, [L, R], rate) {
  const n = L.length;
  const b = header(n, rate, 2, 2, 1);
  const to16 = (x) => Math.round(Math.max(-1, Math.min(1, x)) * 32767);
  for (let i = 0; i < n; i++) {
    b.writeInt16LE(to16(L[i]), 44 + i * 4);
    b.writeInt16LE(to16(R[i]), 46 + i * 4);
  }
  fs.writeFileSync(file, b);
}

/** Reads 16-bit, 24-bit or 32-bit float WAV, mono or stereo. Mono comes back on both sides. */
export function readWav(file) {
  const b = fs.readFileSync(file);
  if (b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WAVE') {
    throw new Error(`${file}: not a WAV file`);
  }
  let format, channels, rate, bits, data;
  for (let p = 12; p + 8 <= b.length;) {
    const id = b.toString('latin1', p, p + 4);
    const size = b.readUInt32LE(p + 4);
    if (id === 'fmt ') {
      format = b.readUInt16LE(p + 8);
      channels = b.readUInt16LE(p + 10);
      rate = b.readUInt32LE(p + 12);
      bits = b.readUInt16LE(p + 22);
      // WAVE_FORMAT_EXTENSIBLE keeps the real format in the first two bytes of its sub-format
      if (format === 0xfffe) format = b.readUInt16LE(p + 32);
    } else if (id === 'data') {
      data = b.subarray(p + 8, Math.min(b.length, p + 8 + size));
    }
    p += 8 + size + (size & 1);
  }
  if (!data || !channels) throw new Error(`${file}: no audio data`);
  const bytes = bits / 8;
  const frames = Math.floor(data.length / (bytes * channels));
  const out = [new Float32Array(frames), new Float32Array(frames)];
  let sample;
  if (format === 3 && bits === 32) sample = (o) => data.readFloatLE(o);
  else if (format === 1 && bits === 16) sample = (o) => data.readInt16LE(o) / 32768;
  else if (format === 1 && bits === 24) sample = (o) => data.readIntLE(o, 3) / 8388608;
  else if (format === 1 && bits === 32) sample = (o) => data.readInt32LE(o) / 2147483648;
  else throw new Error(`${file}: unsupported WAV format ${format}, ${bits} bits`);
  for (let i = 0; i < frames; i++) {
    const o = i * bytes * channels;
    out[0][i] = sample(o);
    out[1][i] = channels > 1 ? sample(o + bytes) : out[0][i];
  }
  return { channels: out, rate };
}
