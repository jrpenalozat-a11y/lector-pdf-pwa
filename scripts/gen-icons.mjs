/* Genera iconos PNG ficticios (192 y 512) sin dependencias:
   fondo índigo + un triángulo "play" blanco. Ejecuta: npm run icons */
import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";

const T = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = T[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}
function png(size, draw) {
  const W = size,
    H = size;
  const raw = Buffer.alloc((W * 4 + 1) * H);
  for (let y = 0; y < H; y++) {
    raw[y * (W * 4 + 1)] = 0; // filtro "none" por scanline
    for (let x = 0; x < W; x++) {
      const [r, g, b, a] = draw(x, y, W, H);
      const o = y * (W * 4 + 1) + 1 + x * 4;
      raw[o] = r;
      raw[o + 1] = g;
      raw[o + 2] = b;
      raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
function draw(x, y, W, H) {
  let r = 91,
    g = 75,
    b = 219; // fondo índigo (#5b4bdb)
  const nx = x / W,
    ny = y / H;
  if (nx >= 0.4 && nx <= 0.68) {
    const tt = (nx - 0.4) / 0.28; // 0..1 a lo largo del triángulo
    const half = 0.2 * (1 - tt);
    if (ny >= 0.5 - half && ny <= 0.5 + half) {
      r = 255;
      g = 255;
      b = 255;
    }
  }
  return [r, g, b, 255];
}

mkdirSync("public", { recursive: true });
writeFileSync("public/icon-192.png", png(192, draw));
writeFileSync("public/icon-512.png", png(512, draw));
console.log("✓ Iconos generados: public/icon-192.png, public/icon-512.png");
