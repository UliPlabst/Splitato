// Renders the Splitato icon: a potato cut in two on a violet tile. No dependencies.
const zlib = require("zlib"), fs = require("fs");

const ANGLE = -0.45;                 // tilt of the potato
const ca = Math.cos(ANGLE), sa = Math.sin(ANGLE);
const SHIFT = 0.026;                 // half of the gap between both halves

function potatoR(theta) {            // slightly lumpy outline
  return 0.30 * (1 + 0.035 * Math.sin(3 * theta + 0.6) + 0.025 * Math.sin(5 * theta + 2.0));
}
function inPotato(x, y, scale) {     // x,y relative to the center, unrotated frame
  const u = x * ca + y * sa, v = (-x * sa + y * ca) / 0.78; // squash into an ellipse
  const r = Math.hypot(u, v);
  const th = Math.atan2(v, u);
  return r / (potatoR(th) * scale);
}
function mix(a, b, t) { return a.map((c, i) => c + (b[i] - c) * t); }
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));

function shade(px, py) {             // px,py in 0..1 ; returns [r,g,b,a] 0..255
  // rounded square tile
  const cx = px - 0.5, cy = py - 0.5, R = 0.22, h = 0.5 - R;
  const qx = Math.abs(cx) - h, qy = Math.abs(cy) - h;
  const d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - R;
  if (d > 0) return [0, 0, 0, 0];
  let col = mix(hex("#8a7bff"), hex("#2b1790"), Math.min(1, Math.max(0, (px + py) / 2 + (py - 0.5) * 0.2)));
  // soft highlight in the top left
  col = mix(col, [255, 255, 255], 0.16 * Math.max(0, 1 - Math.hypot(px - 0.2, py - 0.12) / 0.55));

  // potato: both halves are pushed apart along the direction perpendicular to the cut
  // cut line direction: vertical in the potato frame rotated by ANGLE + 70deg
  const cut = ANGLE + 1.15;
  const nx = Math.cos(cut + Math.PI / 2), ny = Math.sin(cut + Math.PI / 2);
  const dist = cx * nx + cy * ny;
  if (Math.abs(dist) >= SHIFT) {
    const side = Math.sign(dist);
    const sx = cx - side * nx * SHIFT, sy = cy - side * ny * SHIFT;
    // shadow below the halves
    const rr = inPotato(sx, sy, 1);
    if (rr <= 1) {
      const t = rr;
      let c = mix(hex("#ffd98a"), hex("#e8a13c"), Math.min(1, (sy + 0.3) / 0.6 * 0.9));
      if (t > 0.9) c = mix(c, hex("#b86f1c"), (t - 0.9) / 0.1);          // darker skin
      // eyes
      for (const [ex, ey] of EYES) {
        const e = Math.hypot(sx - ex, sy - ey);
        if (e < 0.022) c = hex("#8a5214");
      }
      return [...c, 255];
    }
    // drop shadow
    const sh = inPotato(sx - 0.012, sy - 0.022, 1.02);
    if (sh <= 1) col = mix(col, [10, 5, 50], 0.35);
  } else {
    const rr = Math.min(inPotato(cx - nx * SHIFT, cy - ny * SHIFT, 1), inPotato(cx + nx * SHIFT, cy + ny * SHIFT, 1));
    if (rr <= 1.0) col = mix(col, [10, 5, 50], 0.25);
  }
  return [...col, 255];
}
const EYES = [[-0.09, -0.045], [0.07, 0.09], [0.11, -0.07]];

function render(size, ss = 3) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let j = 0; j < ss; j++) for (let i = 0; i < ss; i++) {
        const c = shade((x + (i + .5) / ss) / size, (y + (j + .5) / ss) / size);
        r += c[0] * c[3]; g += c[1] * c[3]; b += c[2] * c[3]; a += c[3];
      }
      const o = y * (size * 4 + 1) + 1 + x * 4;
      if (a > 0) { raw[o] = r / a; raw[o + 1] = g / a; raw[o + 2] = b / a; raw[o + 3] = a / (ss * ss); }
    }
  }
  return png(size, raw);
}
function crc32(buf) {
  let c, crc = ~0;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return ~crc >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, raw) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}
function ico(pngs) { // PNG compressed ICO
  const head = Buffer.alloc(6); head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4);
  let offset = 6 + pngs.length * 16; const dirs = [];
  for (const { size, data } of pngs) {
    const d = Buffer.alloc(16); d[0] = size; d[1] = size; d.writeUInt16LE(1, 4); d.writeUInt16LE(32, 6);
    d.writeUInt32LE(data.length, 8); d.writeUInt32LE(offset, 12); offset += data.length; dirs.push(d);
  }
  return Buffer.concat([head, ...dirs, ...pngs.map(p => p.data)]);
}
const out = process.argv[2];
fs.writeFileSync(`${out}/logo-512.png`, render(512));
fs.writeFileSync(`${out}/logo.png`, render(512));
fs.writeFileSync(`${out}/logo-192.png`, render(192));
fs.writeFileSync(`${out}/favicon.ico`, ico([16, 32, 48].map(s => ({ size: s, data: render(s, 4) }))));
