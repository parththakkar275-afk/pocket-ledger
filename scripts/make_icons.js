// Draws the app icon (green tile, lime ledger lines, coral coin) and writes PNGs with no dependencies.
const fs = require('fs'), zlib = require('zlib'), path = require('path');
function png(size, file) {
  const SS = 4, N = size * SS, buf = new Float32Array(size * size * 3);
  const bg = [0, 70, 60], lime = [230, 245, 200], coral = [255, 111, 89];
  const s = v => v * N;
  const bars = [[0.24, 0.30, 0.52], [0.24, 0.45, 0.62], [0.24, 0.60, 0.44]]; // x, y, width
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let c = bg; const u = x / N, v = y / N;
    for (const [bx, by, bw] of bars) if (u >= bx && u <= bx + bw && Math.abs(v - by) <= 0.035) {
      const r = 0.035; if (u < bx + r ? Math.hypot(u - bx - r, v - by) <= r : u > bx + bw - r ? Math.hypot(u - bx - bw + r, v - by) <= r : true) c = lime;
    }
    if (Math.hypot(u - 0.68, v - 0.70) <= 0.13) c = coral;
    if (Math.hypot(u - 0.68, v - 0.70) <= 0.075 && Math.hypot(u - 0.68, v - 0.70) > 0.05) c = [255, 190, 175];
    const i = (Math.floor(y / SS) * size + Math.floor(x / SS)) * 3;
    buf[i] += c[0]; buf[i + 1] += c[1]; buf[i + 2] += c[2];
  }
  const raw = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) { raw[y * (size * 3 + 1)] = 0; for (let x = 0; x < size * 3; x++) raw[y * (size * 3 + 1) + 1 + x] = Math.round(buf[y * size * 3 + x] / (SS * SS)); }
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = b => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]));
}
const out = path.join(__dirname, '..', 'icons');
png(192, path.join(out, 'icon-192.png')); png(512, path.join(out, 'icon-512.png')); png(180, path.join(out, 'apple-touch-icon.png'));
console.log('icons written');
