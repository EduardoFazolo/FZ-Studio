// Reads FLAC files (a lossless way of storing audio: decoding gives back the recorded samples exactly).
// Some libraries publish their recordings as FLAC and not as WAV. Written out here so that nothing has to
// be installed. Format: https://www.rfc-editor.org/rfc/rfc9639
import fs from 'node:fs';

/** Reads bits from a buffer, most significant bit first. */
class Bits {
  constructor(buffer, at = 0) {
    this.b = buffer;
    this.at = at; // the byte being read
    this.left = 8; // bits not yet read in that byte
  }
  /** an unsigned number of `n` bits (n up to 32) */
  read(n) {
    let value = 0;
    while (n > 0) {
      const take = Math.min(n, this.left);
      const part = (this.b[this.at] >> (this.left - take)) & ((1 << take) - 1);
      value = value * (1 << take) + part;
      this.left -= take;
      n -= take;
      if (this.left === 0) {
        this.at++;
        this.left = 8;
      }
    }
    return value;
  }
  /** a signed number of `n` bits (two's complement) */
  signed(n) {
    const value = this.read(n);
    return value >= 2 ** (n - 1) ? value - 2 ** n : value;
  }
  /** how many 0 bits come before the next 1 bit (the 1 is read too) */
  zeros() {
    let count = 0;
    for (;;) {
      const rest = this.b[this.at] & ((1 << this.left) - 1);
      if (rest === 0) {
        count += this.left;
        this.at++;
        this.left = 8;
        if (this.at >= this.b.length) throw new Error('FLAC: the file ends in the middle of a frame');
        continue;
      }
      const lead = Math.clz32(rest) - (32 - this.left);
      count += lead;
      this.left -= lead + 1;
      if (this.left === 0) {
        this.at++;
        this.left = 8;
      }
      return count;
    }
  }
  /** move to the start of the next whole byte */
  align() {
    if (this.left !== 8) {
      this.at++;
      this.left = 8;
    }
  }
}

const BLOCK_SIZES = [0, 192, 576, 1152, 2304, 4608, 0, 0, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768];
const FIXED = [[], [1], [2, -1], [3, -3, 1], [4, -6, 4, -1]];

/** What is left after the prediction, stored as small numbers (Rice codes), into out[order..size). */
function residual(bits, out, order, size) {
  const method = bits.read(2);
  if (method > 1) throw new Error('FLAC: unknown residual coding');
  const parameterBits = method === 0 ? 4 : 5;
  const escape = method === 0 ? 15 : 31;
  const partitions = 1 << bits.read(4);
  let i = order;
  for (let p = 0; p < partitions; p++) {
    const count = size / partitions - (p === 0 ? order : 0);
    const k = bits.read(parameterBits);
    if (k === escape) {
      const raw = bits.read(5);
      for (let j = 0; j < count; j++) out[i++] = raw ? bits.signed(raw) : 0;
    } else {
      for (let j = 0; j < count; j++) {
        const folded = bits.zeros() * 2 ** k + (k ? bits.read(k) : 0);
        out[i++] = folded % 2 ? -(folded + 1) / 2 : folded / 2;
      }
    }
  }
}

/** One channel of one frame: `size` samples of `depth` bits, into out. */
function subframe(bits, out, size, depth) {
  if (bits.read(1)) throw new Error('FLAC: broken frame');
  const type = bits.read(6);
  let wasted = 0;
  if (bits.read(1)) wasted = bits.zeros() + 1;
  depth -= wasted;

  let coefficients = null,
    shift = 0;
  if (type === 0) {
    out.fill(bits.signed(depth), 0, size); // the same value throughout
  } else if (type === 1) {
    for (let i = 0; i < size; i++) out[i] = bits.signed(depth); // stored as it is
  } else if (type >= 8 && type <= 12) {
    const order = type - 8;
    for (let i = 0; i < order; i++) out[i] = bits.signed(depth);
    residual(bits, out, order, size);
    coefficients = FIXED[order];
  } else if (type >= 32) {
    const order = type - 31;
    for (let i = 0; i < order; i++) out[i] = bits.signed(depth);
    const precision = bits.read(4) + 1;
    shift = bits.signed(5);
    coefficients = [];
    for (let i = 0; i < order; i++) coefficients.push(bits.signed(precision));
    residual(bits, out, order, size);
  } else {
    throw new Error('FLAC: unknown subframe type');
  }
  if (coefficients) {
    // each sample is predicted from the ones before it; what was stored is the error of that prediction
    const order = coefficients.length;
    const divide = 2 ** shift;
    for (let i = order; i < size; i++) {
      let sum = 0;
      for (let j = 0; j < order; j++) sum += coefficients[j] * out[i - 1 - j];
      out[i] += Math.floor(sum / divide);
    }
  }
  if (wasted) for (let i = 0; i < size; i++) out[i] *= 2 ** wasted;
}

/**
 * Decode FLAC data (a Buffer). Returns { channels: [left, right] as Float32Array (-1..1), rate, bits }.
 * A mono file comes back on both sides.
 */
export function decodeFlac(data, name = 'FLAC data') {
  if (data.toString('latin1', 0, 4) !== 'fLaC') throw new Error(`${name}: not a FLAC file`);
  let at = 4;
  let info = null;
  for (let last = false; !last;) {
    last = (data[at] & 0x80) !== 0;
    const type = data[at] & 0x7f;
    const length = data.readUIntBE(at + 1, 3);
    if (type === 0) {
      const b = new Bits(data, at + 4);
      b.read(16); // smallest and
      b.read(16); // largest block size
      b.read(24); // smallest and
      b.read(24); // largest frame size
      info = { rate: b.read(20), channels: b.read(3) + 1, bits: b.read(5) + 1 };
      info.total = b.read(4) * 2 ** 32 + b.read(32);
    }
    at += 4 + length;
  }
  if (!info) throw new Error(`${name}: no stream information`);
  if (info.channels > 2) throw new Error(`${name}: more than two channels`);

  const pcm = Array.from({ length: info.channels }, () => []);
  let total = 0;
  const bits = new Bits(data, at);
  while (bits.at < data.length - 2) {
    if (bits.read(15) !== 0x7ffc) throw new Error(`${name}: lost the start of a frame`);
    bits.read(1); // whether frames are numbered by frame or by sample
    const sizeCode = bits.read(4);
    const rateCode = bits.read(4);
    const layout = bits.read(4);
    const depthCode = bits.read(3);
    bits.read(1);
    // the frame or sample number, stored like a UTF-8 character: the first byte says how many follow
    let follow = Math.clz32(~(bits.read(8) << 24));
    while (follow-- > 1) bits.read(8);
    let size = BLOCK_SIZES[sizeCode];
    if (sizeCode === 6) size = bits.read(8) + 1;
    else if (sizeCode === 7) size = bits.read(16) + 1;
    else if (sizeCode === 1) size = 192;
    if (rateCode === 12) bits.read(8);
    else if (rateCode === 13 || rateCode === 14) bits.read(16);
    bits.read(8); // header checksum
    const depth = depthCode === 0 ? info.bits : [0, 8, 12, 0, 16, 20, 24, 32][depthCode];

    // Stereo is stored as left and right, or as one of them plus their difference, or as their middle and
    // their difference (the difference needs one bit more).
    const count = layout < 8 ? layout + 1 : 2;
    if (count !== info.channels || layout > 10) throw new Error(`${name}: unsupported channel layout`);
    const block = [];
    for (let c = 0; c < count; c++) {
      const difference = (layout === 8 && c === 1) || (layout === 9 && c === 0) || (layout === 10 && c === 1);
      const out = new Float64Array(size);
      subframe(bits, out, size, depth + (difference ? 1 : 0));
      block.push(out);
    }
    if (layout === 8) {
      for (let i = 0; i < size; i++) block[1][i] = block[0][i] - block[1][i];
    } else if (layout === 9) {
      for (let i = 0; i < size; i++) block[0][i] += block[1][i];
    } else if (layout === 10) {
      for (let i = 0; i < size; i++) {
        const side = block[1][i];
        const mid = block[0][i] * 2 + (side % 2 ? 1 : 0);
        block[0][i] = (mid + side) / 2;
        block[1][i] = (mid - side) / 2;
      }
    }
    bits.align();
    bits.read(16); // frame checksum
    block.forEach((x, c) => pcm[c].push(x));
    total += size;
  }
  if (info.total && info.total !== total)
    throw new Error(`${name}: ${total} samples decoded, the file says it holds ${info.total}`);

  const full = 2 ** (info.bits - 1);
  const channels = pcm.map((blocks) => {
    const x = new Float32Array(total);
    let i = 0;
    for (const block of blocks) for (let j = 0; j < block.length; j++) x[i++] = block[j] / full;
    return x;
  });
  return {
    channels: channels.length === 1 ? [channels[0], channels[0]] : channels,
    rate: info.rate,
    bits: info.bits,
  };
}

export const readFlac = (file) => decodeFlac(fs.readFileSync(file), file);
