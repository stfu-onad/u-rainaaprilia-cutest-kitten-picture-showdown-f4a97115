// Cutest Kitten Picture Showdown — procedural kitten portrait.
// Pure Node, no dependencies, no network: draws a ginger kitten popping
// out of a cardboard box (paws on the rim, butterfly on one ear) into a
// 1024x1024 RGB PNG at /output/entry.png. Deterministic output.
import { mkdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const W = 1024;
const H = 1024;
const buf = new Uint8Array(W * H * 3);

type RGB = [number, number, number];

const CREAM: RGB = [255, 243, 224];
const BG_TOP: RGB = [255, 232, 196];
const BG_BOT: RGB = [255, 205, 150];
const FLOOR: RGB = [244, 190, 130];
const GINGER: RGB = [232, 150, 60];
const GINGER_DK: RGB = [205, 120, 38];
const GINGER_LT: RGB = [246, 178, 96];
const PINK: RGB = [242, 160, 168];
const NOSE: RGB = [228, 110, 125];
const INK: RGB = [74, 48, 32];
const BOX: RGB = [198, 139, 78];
const BOX_DK: RGB = [172, 114, 58];
const BOX_LT: RGB = [216, 162, 100];
const EYE_GREEN: RGB = [96, 140, 74];
const PUPIL: RGB = [38, 28, 20];
const BUTTERFLY: RGB = [255, 170, 60];
const BUTTERFLY_W: RGB = [255, 244, 220];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(20261202);

function clamp(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}
function mix(a: RGB, b: RGB, t: number): RGB {
  return [clamp(a[0] + (b[0] - a[0]) * t), clamp(a[1] + (b[1] - a[1]) * t), clamp(a[2] + (b[2] - a[2]) * t)];
}
function setPx(x: number, y: number, c: RGB): void {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 3;
  buf[i] = c[0]; buf[i + 1] = c[1]; buf[i + 2] = c[2];
}
function blendPx(x: number, y: number, c: RGB, a: number): void {
  if (x < 0 || y < 0 || x >= W || y >= H || a <= 0) return;
  const i = (y * W + x) * 3;
  buf[i] = clamp(buf[i] + (c[0] - buf[i]) * a);
  buf[i + 1] = clamp(buf[i + 1] + (c[1] - buf[i + 1]) * a);
  buf[i + 2] = clamp(buf[i + 2] + (c[2] - buf[i + 2]) * a);
}
function fillEllipse(cx: number, cy: number, rx: number, ry: number, c: RGB): void {
  const x0 = Math.max(0, Math.floor(cx - rx)), x1 = Math.min(W - 1, Math.ceil(cx + rx));
  const y0 = Math.max(0, Math.floor(cy - ry)), y1 = Math.min(H - 1, Math.ceil(cy + ry));
  for (let y = y0; y <= y1; y++) {
    const dy = (y - cy) / ry;
    const dx = Math.sqrt(Math.max(0, 1 - dy * dy)) * rx;
    for (let x = Math.max(x0, Math.ceil(cx - dx)); x <= Math.min(x1, Math.floor(cx + dx)); x++) setPx(x, y, c);
  }
}
function fillPoly(pts: Array<[number, number]>, c: RGB): void {
  let minY = H, maxY = 0;
  for (const [, y] of pts) { minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  for (let y = Math.max(0, Math.floor(minY)); y <= Math.min(H - 1, Math.ceil(maxY)); y++) {
    const xs: number[] = [];
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[(i + 1) % pts.length];
      if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
        xs.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      for (let x = Math.max(0, Math.ceil(xs[k])); x <= Math.min(W - 1, Math.floor(xs[k + 1])); x++) setPx(x, y, c);
    }
  }
}
function line(x0: number, y0: number, x1: number, y1: number, c: RGB, wdt = 1): void {
  const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0)) * 2;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = Math.round(x0 + (x1 - x0) * t), y = Math.round(y0 + (y1 - y0) * t);
    for (let dy = -wdt; dy <= wdt; dy++) for (let dx = -wdt; dx <= wdt; dx++) {
      if (dx * dx + dy * dy <= wdt * wdt) setPx(x + dx, y + dy, c);
    }
  }
}
function softCircle(cx: number, cy: number, r: number, c: RGB, peak: number): void {
  const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(W - 1, Math.ceil(cx + r));
  const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(H - 1, Math.ceil(cy + r));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const d = Math.hypot(x - cx, y - cy) / r;
    if (d < 1) blendPx(x, y, c, peak * (1 - d) * (1 - d));
  }
}

// ---- PNG encoder (RGB, filter 0) ----
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(b: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}
function encodePNG(): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc(H * (1 + W * 3));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 3)] = 0;
    Buffer.from(buf.buffer, y * W * 3, W * 3).copy(raw, y * (1 + W * 3) + 1);
  }
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---- Background: warm gradient, sun glow, floor ----
for (let y = 0; y < H; y++) {
  const t = y / (H - 1);
  const c = mix(BG_TOP, BG_BOT, t * t);
  for (let x = 0; x < W; x++) setPx(x, y, c);
}
softCircle(830, 180, 260, [255, 246, 214], 0.55);
softCircle(180, 850, 300, [255, 220, 170], 0.25);
for (let y = 830; y < H; y++) {
  const t = (y - 830) / (H - 830);
  for (let x = 0; x < W; x++) blendPx(x, y, FLOOR, 0.25 + 0.45 * t);
}
// faint dust motes in the sunbeam
for (let i = 0; i < 90; i++) {
  const x = 560 + rnd() * 420, y = 60 + rnd() * 420, r = 1 + rnd() * 2.5;
  fillEllipse(x, y, r, r, [255, 250, 230]);
}

// ---- Cardboard box (kitten pops out of it) ----
// soft shadow under the box
for (let y = 920; y < 985; y++) {
  const t = 1 - Math.abs(y - 950) / 35;
  for (let x = 190; x < 835; x++) blendPx(x, y, [180, 120, 70], 0.16 * Math.max(0, t));
}
// box front + side shading
for (let y = 640; y <= 940; y++) {
  const t = (y - 640) / 300;
  const c = mix(BOX_LT, BOX_DK, t * 0.7);
  for (let x = 210; x <= 814; x++) setPx(x, y, c);
}
// box rim (top edge the paws rest on)
for (let y = 628; y <= 648; y++) for (let x = 210; x <= 814; x++) setPx(x, y, BOX_DK);
for (let y = 640; y <= 648; y++) for (let x = 210; x <= 814; x++) setPx(x, y, BOX_LT);
// side fold lines + tape strip
line(512, 648, 512, 940, BOX_DK, 2);
for (let y = 648; y <= 940; y++) for (let x = 496; x <= 528; x++) blendPx(x, y, [235, 200, 150], 0.35);
// open flaps peeking at the sides
fillPoly([[210, 640], [150, 560], [150, 640]], BOX_DK);
fillPoly([[814, 640], [874, 560], [874, 640]], BOX_DK);

// ---- Tail curling out of the box, right side (base tucked behind box edge) ----
fillEllipse(806, 692, 30, 30, GINGER);
for (let i = 0; i <= 60; i++) {
  const t = i / 60;
  const x = 806 + Math.sin(t * 2.2) * 46 + t * 30;
  const y = 700 + t * 190 - Math.sin(t * 3.1) * 26;
  fillEllipse(x, y, 26 - t * 8, 26 - t * 8, t > 0.55 ? GINGER_LT : GINGER);
  if (i % 12 < 6) fillEllipse(x, y, 20 - t * 6, 20 - t * 6, GINGER_DK);
}

// ---- Kitten: body in box, big head above the rim ----
fillEllipse(512, 660, 150, 120, GINGER); // chest rising from the box
// head
fillEllipse(512, 470, 218, 196, GINGER);
// ears
fillPoly([[330, 380], [352, 252], [452, 330]], GINGER);
fillPoly([[694, 380], [672, 252], [572, 330]], GINGER);
fillPoly([[352, 356], [362, 282], [424, 322]], PINK);
fillPoly([[672, 356], [662, 282], [600, 322]], PINK);
// head shading: lighter forehead, warm cheeks
softCircle(470, 400, 150, GINGER_LT, 0.35);
softCircle(512, 560, 170, [255, 226, 190], 0.28);
// fur stripes on forehead
for (const [sx, wdt] of [[-72, 10], [-36, 12], [0, 12], [36, 12], [72, 10]] as Array<[number, number]>) {
  fillEllipse(512 + sx, 330, wdt, 34, GINGER_DK);
}
// cream muzzle + chin
fillEllipse(512, 585, 118, 78, CREAM);
fillEllipse(512, 640, 66, 34, CREAM);
// eyes: big, round, green with highlight — the melt factor
function eye(cx: number): void {
  fillEllipse(cx, 480, 52, 58, [255, 255, 255]);
  fillEllipse(cx, 482, 40, 46, EYE_GREEN);
  fillEllipse(cx, 484, 24, 34, PUPIL);
  fillEllipse(cx - 12, 462, 13, 15, [255, 255, 255]);
  fillEllipse(cx + 14, 496, 6, 7, [255, 255, 255]);
}
eye(420); eye(604);
// nose + mouth
fillPoly([[496, 566], [528, 566], [512, 584]], NOSE);
line(512, 584, 512, 604, NOSE, 2);
line(512, 604, 488, 618, INK, 2);
line(512, 604, 536, 618, INK, 2);
// whiskers
for (const s of [-1, 1]) {
  line(512 + s * 96, 566, 512 + s * 218, 540, [255, 255, 255], 1);
  line(512 + s * 96, 584, 512 + s * 222, 584, [255, 255, 255], 1);
  line(512 + s * 96, 600, 512 + s * 216, 628, [255, 255, 255], 1);
}
// blush
softCircle(392, 560, 44, [255, 150, 150], 0.35);
softCircle(632, 560, 44, [255, 150, 150], 0.35);
// speckled fur texture on the head (low contrast, keeps PNG small)
for (let i = 0; i < 2600; i++) {
  const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd());
  const x = 512 + Math.cos(a) * r * 200, y = 470 + Math.sin(a) * r * 180;
  if (y > 640) continue;
  blendPx(Math.round(x), Math.round(y), rnd() > 0.5 ? GINGER_DK : GINGER_LT, 0.16);
}
// paws on the box rim
function paw(cx: number): void {
  fillEllipse(cx, 668, 62, 42, GINGER);
  fillEllipse(cx, 652, 56, 30, CREAM);
  for (const dx of [-26, 0, 26]) line(cx + dx, 640, cx + dx, 668, GINGER_DK, 1);
}
paw(372); paw(652);
// butterfly perched on the left ear tip: two wings spread flat, tiny body
fillEllipse(330, 232, 24, 15, BUTTERFLY);
fillEllipse(330, 232, 13, 8, BUTTERFLY_W);
fillEllipse(382, 232, 24, 15, BUTTERFLY);
fillEllipse(382, 232, 13, 8, BUTTERFLY_W);
fillEllipse(356, 236, 5, 15, INK);
line(352, 224, 340, 206, INK, 1);
line(360, 224, 372, 206, INK, 1);

// ---- vignette + write file ----
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const d = Math.hypot((x - 512) / 512, (y - 512) / 512);
  if (d > 0.92) blendPx(x, y, [120, 70, 30], (d - 0.92) * 0.9);
}
const outDir = process.env.OUTPUT_DIR ?? "/output";
mkdirSync(outDir, { recursive: true });
const png = encodePNG();
writeFileSync(`${outDir}/entry.png`, png);
console.log(`wrote ${outDir}/entry.png ${png.length} bytes`);
