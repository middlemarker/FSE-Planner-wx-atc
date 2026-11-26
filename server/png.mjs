import { crc32, deflateSync, inflateSync } from 'node:zlib';

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function pngChunk(type, data) {
  const name = Buffer.from(type);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([name, data])) >>> 0);
  return Buffer.concat([length, name, data, crc]);
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

function unfilter(raw, width, height, bpp) {
  const stride = width * bpp;
  const out = Buffer.alloc(height * stride);
  let offset = 0;
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[offset];
    offset += 1;
    const row = Buffer.from(raw.subarray(offset, offset + stride));
    offset += stride;
    if (filter === 1) {
      for (let x = bpp; x < stride; x += 1) row[x] = (row[x] + row[x - bpp]) & 255;
    } else if (filter === 2) {
      for (let x = 0; x < stride; x += 1) row[x] = (row[x] + prev[x]) & 255;
    } else if (filter === 3) {
      for (let x = 0; x < stride; x += 1) {
        const left = x >= bpp ? row[x - bpp] : 0;
        row[x] = (row[x] + ((left + prev[x]) >> 1)) & 255;
      }
    } else if (filter === 4) {
      for (let x = 0; x < stride; x += 1) {
        const left = x >= bpp ? row[x - bpp] : 0;
        row[x] = (row[x] + paeth(left, prev[x], x >= bpp ? prev[x - bpp] : 0)) & 255;
      }
    } else if (filter !== 0) {
      throw new Error(`PNG filter ${filter}`);
    }
    out.set(row, y * stride);
    prev = row;
  }
  return out;
}

function toRgba(samples, width, height, colorType, palette, trns) {
  const rgba = new Uint8Array(width * height * 4);
  const count = width * height;
  if (colorType === 6) {
    rgba.set(samples.subarray(0, count * 4));
    return rgba;
  }
  if (colorType === 2) {
    for (let pixel = 0; pixel < count; pixel += 1) {
      const source = pixel * 3;
      const target = pixel * 4;
      rgba[target] = samples[source];
      rgba[target + 1] = samples[source + 1];
      rgba[target + 2] = samples[source + 2];
      rgba[target + 3] = 255;
      if (trns && trns.length >= 6 && samples[source] === trns[1] && samples[source + 1] === trns[3] && samples[source + 2] === trns[5]) rgba[target + 3] = 0;
    }
    return rgba;
  }
  if (colorType === 0 || colorType === 4) {
    const step = colorType === 4 ? 2 : 1;
    for (let pixel = 0; pixel < count; pixel += 1) {
      const gray = samples[pixel * step];
      const target = pixel * 4;
      rgba[target] = gray;
      rgba[target + 1] = gray;
      rgba[target + 2] = gray;
      rgba[target + 3] = colorType === 4 ? samples[pixel * step + 1] : 255;
      if (colorType === 0 && trns && trns.length >= 2 && gray === trns[1]) rgba[target + 3] = 0;
    }
    return rgba;
  }
  if (colorType === 3 && palette) {
    const alpha = new Uint8Array(palette.length / 3).fill(255);
    if (trns) alpha.set(trns.subarray(0, alpha.length));
    for (let pixel = 0; pixel < count; pixel += 1) {
      const index = samples[pixel];
      const target = pixel * 4;
      rgba[target] = palette[index * 3] || 0;
      rgba[target + 1] = palette[index * 3 + 1] || 0;
      rgba[target + 2] = palette[index * 3 + 2] || 0;
      rgba[target + 3] = alpha[index] ?? 255;
    }
    return rgba;
  }
  throw new Error(`PNG color type ${colorType}`);
}

export function decodePng(bytes) {
  const buffer = Buffer.from(bytes);
  if (buffer.length < 8 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error('Not a PNG');
  let width = 0;
  let height = 0;
  let colorType = 0;
  let palette = null;
  let trns = null;
  const idat = [];
  let offset = 8;
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString('ascii');
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      if (data[8] !== 8 || data[10] !== 0 || data[11] !== 0) throw new Error('Unsupported PNG');
      colorType = data[9];
    } else if (type === 'PLTE') palette = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
  }
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (!width || !height || !channels) throw new Error('PNG is missing an image');
  const raw = inflateSync(Buffer.concat(idat));
  const samples = unfilter(raw, width, height, channels);
  return { width, height, data: toRgba(samples, width, height, colorType, palette, trns) };
}

export function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  const pixels = Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength);
  for (let y = 0; y < height; y += 1) {
    const start = y * (stride + 1);
    raw[start] = 0;
    pixels.copy(raw, start + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}
