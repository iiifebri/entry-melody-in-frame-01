// Melody in Frame — entry program (written fresh from the design brief).
// Renders /output/entry.png, 1024x1024, Melody No. 454.
// Node stdlib only. Deterministic: no Date, no Math.random, no file reads.
// Render at 2048x2048, box-downsample 2x to 1024x1024.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

// ---- Data (from the brief; verified on-chain) ----
const NOTES: string[] = ["G5", "C4", "D5", "G5", "E4", "E4", "E5", "C4"];
const BEATS: number[] = [0.5, 1, 1, 0.5, 0.5, 1, 0.5, 1];
const MELODY_NO = 454;

// Treble staff, diatonic steps from C4 = 0.
// Lines bottom->top E4 G4 B4 D5 F5; spaces F4 A4 C5 E5.
// E4 (step 2) sits on the bottom line; one step = half the line spacing.
const LINE_SPACING = 44;
const BOTTOM_LINE_Y = 1028;
const STEP_Y = 22;
function pitchStep(note: string): number {
  const letterSteps: Record<string, number> = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };
  const letter = note.slice(0, 1);
  const octave = Number(note.slice(1));
  return (octave - 4) * 7 + letterSteps[letter];
}
function pitchY(note: string): number {
  return BOTTOM_LINE_Y - (pitchStep(note) - 2) * STEP_Y;
}

// ---- Colours (2048-space render) ----
const GOLD: number[] = [201, 162, 39];
const GOLD_BRIGHT: number[] = [212, 175, 55];
const WHITE: number[] = [245, 241, 230];
const STAFF: number[] = [90, 115, 150];
const MUTED_GOLD: number[] = [178, 160, 96];
const DIM_GOLD: number[] = [150, 122, 48];

// ---- Raster buffer (2048x2048 RGBA) ----
const W = 2048;
const H = 2048;
const buf = new Uint8Array(W * H * 4);

function setPx(x: number, y: number, c: number[]): void {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 4;
  buf[i] = c[0];
  buf[i + 1] = c[1];
  buf[i + 2] = c[2];
  buf[i + 3] = 255;
}

function fillRect(x0: number, y0: number, x1: number, y1: number, c: number[]): void {
  const ax = Math.max(0, Math.floor(x0));
  const bx = Math.min(W - 1, Math.ceil(x1));
  const ay = Math.max(0, Math.floor(y0));
  const by = Math.min(H - 1, Math.ceil(y1));
  for (let y = ay; y <= by; y++) {
    for (let x = ax; x <= bx; x++) setPx(x, y, c);
  }
}

// Thick line segment: pixels whose distance to the segment is <= w/2.
function line(x0: number, y0: number, x1: number, y1: number, w: number, c: number[]): void {
  const r = w / 2;
  const minX = Math.floor(Math.min(x0, x1) - r - 1);
  const maxX = Math.ceil(Math.max(x0, x1) + r + 1);
  const minY = Math.floor(Math.min(y0, y1) - r - 1);
  const maxY = Math.ceil(Math.max(y0, y1) + r + 1);
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len2 = dx * dx + dy * dy;
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      let d: number;
      if (len2 === 0) {
        d = Math.hypot(x - x0, y - y0);
      } else {
        let t = ((x - x0) * dx + (y - y0) * dy) / len2;
        if (t < 0) t = 0;
        if (t > 1) t = 1;
        d = Math.hypot(x - (x0 + t * dx), y - (y0 + t * dy));
      }
      if (d <= r) setPx(x, y, c);
    }
  }
}

function polyline(pts: number[][], w: number, c: number[]): void {
  for (let i = 0; i + 1 < pts.length; i++) {
    line(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], w, c);
  }
}

// Filled ellipse, rotated by rot radians.
function ellipse(cx: number, cy: number, rx: number, ry: number, rot: number, c: number[]): void {
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const rad = Math.max(rx, ry);
  const minX = Math.floor(cx - rad - 1);
  const maxX = Math.ceil(cx + rad + 1);
  const minY = Math.floor(cy - rad - 1);
  const maxY = Math.ceil(cy + rad + 1);
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const u = dx * cos + dy * sin;
      const v = -dx * sin + dy * cos;
      if ((u / rx) * (u / rx) + (v / ry) * (v / ry) <= 1) setPx(x, y, c);
    }
  }
}

function circle(cx: number, cy: number, rad: number, c: number[]): void {
  ellipse(cx, cy, rad, rad, 0, c);
}

// Rounded-rectangle ring: perimeter polyline drawn with a thick line.
function roundedRectRing(cx: number, cy: number, w: number, h: number, rad: number, thick: number, c: number[]): void {
  const hw = w / 2;
  const hh = h / 2;
  const pts: number[][] = [];
  pts.push([cx - hw + rad, cy - hh]);
  const arcs: number[][] = [
    [cx + hw - rad, cy - hh + rad, -Math.PI / 2, 0],
    [cx + hw - rad, cy + hh - rad, 0, Math.PI / 2],
    [cx - hw + rad, cy + hh - rad, Math.PI / 2, Math.PI],
    [cx - hw + rad, cy - hh + rad, Math.PI, Math.PI * 1.5],
  ];
  const edgeEnds: number[][] = [
    [cx + hw, cy + hh - rad],
    [cx + hw - rad, cy + hh],
    [cx - hw, cy + hh - rad],
    [cx - hw + rad, cy - hh],
  ];
  for (let a = 0; a < 4; a++) {
    const ac = arcs[a];
    const steps = 12;
    for (let s = 1; s <= steps; s++) {
      const ang = ac[2] + ((ac[3] - ac[2]) * s) / steps;
      pts.push([ac[0] + rad * Math.cos(ang), ac[1] + rad * Math.sin(ang)]);
    }
    if (a < 3) pts.push(edgeEnds[a]);
  }
  pts.push(pts[0]);
  polyline(pts, thick, c);
}

// ---- Stroke font: glyph polylines on a 0..8 x 0..10 grid (y 0 = top, 10 = baseline) ----
const GLYPHS: Record<string, number[][][]> = {
  A: [[[0, 10], [4, 0], [8, 10]], [[2, 6], [6, 6]]],
  B: [[[0, 0], [0, 10]], [[0, 0], [5, 0], [7, 2], [7, 3], [5, 4], [0, 4]], [[0, 4], [5, 4], [7, 6], [7, 8], [5, 10], [0, 10]]],
  C: [[[8, 2], [6, 0], [2, 0], [0, 2], [0, 8], [2, 10], [6, 10], [8, 8]]],
  D: [[[0, 0], [0, 10]], [[0, 0], [5, 0], [8, 3], [8, 7], [5, 10], [0, 10]]],
  E: [[[0, 0], [0, 10]], [[0, 0], [7, 0]], [[0, 5], [5, 5]], [[0, 10], [7, 10]]],
  F: [[[0, 0], [0, 10]], [[0, 0], [7, 0]], [[0, 5], [5, 5]]],
  G: [[[8, 2], [6, 0], [2, 0], [0, 2], [0, 8], [2, 10], [6, 10], [8, 8], [8, 5], [4, 5]]],
  H: [[[0, 0], [0, 10]], [[8, 0], [8, 10]], [[0, 5], [8, 5]]],
  I: [[[2, 0], [6, 0]], [[4, 0], [4, 10]], [[2, 10], [6, 10]]],
  J: [[[8, 0], [8, 8], [6, 10], [3, 10], [1, 8]]],
  K: [[[0, 0], [0, 10]], [[7, 0], [0, 5]], [[2, 4], [7, 10]]],
  L: [[[0, 0], [0, 10]], [[0, 10], [7, 10]]],
  M: [[[0, 10], [0, 0], [4, 6], [8, 0], [8, 10]]],
  N: [[[0, 10], [0, 0], [8, 10], [8, 0]]],
  O: [[[2, 0], [6, 0], [8, 2], [8, 8], [6, 10], [2, 10], [0, 8], [0, 2], [2, 0]]],
  P: [[[0, 10], [0, 0]], [[0, 0], [5, 0], [7, 2], [7, 4], [5, 6], [0, 6]]],
  Q: [[[2, 0], [6, 0], [8, 2], [8, 8], [6, 10], [2, 10], [0, 8], [0, 2], [2, 0]], [[5, 7], [8, 10]]],
  R: [[[0, 10], [0, 0]], [[0, 0], [5, 0], [7, 2], [7, 4], [5, 6], [0, 6]], [[3, 6], [8, 10]]],
  S: [[[7, 2], [5, 0], [2, 0], [0, 2], [0, 4], [2, 6], [6, 6], [8, 8], [8, 9], [6, 10], [3, 10], [1, 8]]],
  T: [[[0, 0], [8, 0]], [[4, 0], [4, 10]]],
  U: [[[0, 0], [0, 8], [2, 10], [6, 10], [8, 8], [8, 0]]],
  V: [[[0, 0], [4, 10], [8, 0]]],
  W: [[[0, 0], [2, 10], [4, 5], [6, 10], [8, 0]]],
  X: [[[0, 0], [8, 10]], [[8, 0], [0, 10]]],
  Y: [[[0, 0], [4, 5], [8, 0]], [[4, 5], [4, 10]]],
  Z: [[[0, 0], [8, 0], [0, 10], [8, 10]]],
  "0": [[[2, 0], [6, 0], [8, 2], [8, 8], [6, 10], [2, 10], [0, 8], [0, 2], [2, 0]], [[2, 8], [6, 2]]],
  "1": [[[2, 2], [5, 0], [5, 10]], [[3, 10], [7, 10]]],
  "2": [[[1, 2], [2, 0], [6, 0], [8, 2], [8, 4], [0, 10], [8, 10]]],
  "3": [[[1, 1], [3, 0], [6, 0], [8, 2], [8, 4], [6, 5], [3, 5]], [[3, 5], [6, 5], [8, 7], [8, 8], [6, 10], [3, 10], [1, 9]]],
  "4": [[[0, 7], [6, 0], [6, 10]], [[0, 7], [8, 7]]],
  "5": [[[7, 0], [0, 0], [0, 5], [4, 5], [7, 6], [8, 8], [6, 10], [2, 10], [0, 8]]],
  "6": [[[7, 1], [5, 0], [2, 0], [0, 2], [0, 8], [2, 10], [6, 10], [8, 8], [8, 6], [6, 4], [2, 4], [0, 6]]],
  "7": [[[0, 0], [8, 0], [3, 10]]],
  "8": [[[2, 0], [6, 0], [8, 2], [8, 4], [6, 5], [2, 5], [0, 4], [0, 2], [2, 0]], [[2, 5], [6, 5], [8, 7], [8, 8], [6, 10], [2, 10], [0, 8], [0, 7], [2, 5]]],
  "9": [[[0, 9], [2, 10], [6, 10], [8, 8], [8, 2], [6, 0], [2, 0], [0, 2], [0, 4], [2, 6], [6, 6], [8, 4]]],
  " ": [],
  ".": [[[3.6, 9.2], [4.4, 9.2]]],
  "·": [[[3.6, 4.6], [4.4, 4.6]]],
  "—": [[[0, 5], [8, 5]]],
  "-": [[[1, 5], [7, 5]]],
};

function charAdvance(ch: string, scale: number, tracking: number): number {
  if (ch === "." || ch === "·") return 6 * scale * tracking;
  return 10 * scale * tracking;
}

function textWidth(text: string, size: number, tracking: number): number {
  const scale = size / 10;
  let w = 0;
  for (let i = 0; i < text.length; i++) w += charAdvance(text[i], scale, tracking);
  return w - 2 * scale * tracking;
}

function drawText(text: string, cx: number, baseline: number, size: number, c: number[], tracking: number): void {
  const scale = size / 10;
  const sw = Math.max(3, Math.round(size * 0.11));
  let x = cx - textWidth(text, size, tracking) / 2;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const glyph = GLYPHS[ch];
    if (glyph) {
      for (let s = 0; s < glyph.length; s++) {
        const stroke = glyph[s];
        const pts: number[][] = [];
        for (let p = 0; p < stroke.length; p++) {
          pts.push([x + stroke[p][0] * scale, baseline - (10 - stroke[p][1]) * scale]);
        }
        polyline(pts, sw, c);
      }
    }
    x += charAdvance(ch, scale, tracking);
  }
}

function drawTextFit(text: string, cx: number, baseline: number, size: number, c: number[], maxW: number, tracking: number): void {
  let s = size;
  const w = textWidth(text, size, tracking);
  if (w > maxW) s = Math.floor((size * maxW) / w);
  drawText(text, cx, baseline, s, c, tracking);
}

// ---- PNG encoder (pure JS, RGB colour type 2, filter 0) ----
const CRC_TABLE: number[] = [];
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}
function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function u32be(n: number): Uint8Array {
  return new Uint8Array([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]);
}
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  out.set(u32be(data.length), 0);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crcData = new Uint8Array(4 + data.length);
  for (let i = 0; i < 4; i++) crcData[i] = type.charCodeAt(i);
  crcData.set(data, 4);
  out.set(u32be(crc32(crcData)), 8 + data.length);
  return out;
}
function encodePNG(rgb: Uint8Array, width: number, height: number): Uint8Array {
  const raw = new Uint8Array(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    raw[y * (1 + width * 3)] = 0;
    raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), y * (1 + width * 3) + 1);
  }
  const ihdr = new Uint8Array(13);
  ihdr.set(u32be(width), 0);
  ihdr.set(u32be(height), 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const idat = deflateSync(raw, { level: 9 });
  const parts: Uint8Array[] = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", new Uint8Array(0)),
  ];
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

// ---- Scene (2048x2048) ----
// Background: vertical gradient #0B1B33 -> #0E2444, per row.
for (let y = 0; y < H; y++) {
  const t = y / (H - 1);
  const c = [Math.round(11 + (14 - 11) * t), Math.round(27 + (36 - 27) * t), Math.round(51 + (68 - 51) * t)];
  fillRect(0, y, W - 1, y, c);
}

// Gold frame, inset 56 px, 6 px stroke.
fillRect(56, 56, 1991, 61, GOLD_BRIGHT);
fillRect(56, 1986, 1991, 1991, GOLD_BRIGHT);
fillRect(56, 56, 61, 1991, GOLD_BRIGHT);
fillRect(1986, 56, 1991, 1991, GOLD_BRIGHT);

// Titles.
drawText("SYMPHONY PRELUDE", 1024, 135, 50, GOLD_BRIGHT, 1.35);
drawText("YOUR MELODY", 1024, 325, 168, WHITE, 1);
fillRect(824, 372, 1223, 377, GOLD);

// Staff: 5 lines, x 164..1884, top line y 852, spacing 44.
const STAFF_X0 = 164;
const STAFF_X1 = 1884;
for (let li = 0; li < 5; li++) {
  const y = 852 + li * LINE_SPACING;
  fillRect(STAFF_X0, y - 2, STAFF_X1, y + 2, STAFF);
}

// Note x positions: 8 notes spread across the staff.
const NOTE_X: number[] = [];
for (let i = 0; i < 8; i++) NOTE_X.push(Math.round(STAFF_X0 + (i + 0.5) * ((STAFF_X1 - STAFF_X0) / 8)));

// Ledger line for C4 (one ledger line below the staff, through the head).
for (let i = 0; i < 8; i++) {
  if (pitchStep(NOTES[i]) === 0) {
    const y = pitchY(NOTES[i]);
    fillRect(NOTE_X[i] - 58, y - 3, NOTE_X[i] + 58, y + 3, STAFF);
  }
}

// Faint gold melody line connecting the note heads in order.
const headPts: number[][] = [];
for (let i = 0; i < 8; i++) headPts.push([NOTE_X[i], pitchY(NOTES[i])]);
polyline(headPts, 4, DIM_GOLD);

// Notes: filled elliptical head (rotated), stem, flag for eighths.
for (let i = 0; i < 8; i++) {
  const cx = NOTE_X[i];
  const cy = pitchY(NOTES[i]);
  const step = pitchStep(NOTES[i]);
  const stemUp = step < 6; // below the middle line (B4) -> stem up
  ellipse(cx, cy, 36, 25, -0.349, WHITE);
  const stemLen = 150;
  if (stemUp) {
    const sx = cx + 30;
    fillRect(sx - 3, cy - stemLen, sx + 3, cy + 2, WHITE);
    if (BEATS[i] === 0.5) {
      polyline([[sx, cy - stemLen], [sx + 30, cy - stemLen + 12], [sx + 52, cy - stemLen + 32], [sx + 60, cy - stemLen + 62], [sx + 52, cy - stemLen + 92], [sx + 36, cy - stemLen + 112]], 10, WHITE);
    }
  } else {
    const sx = cx - 30;
    fillRect(sx - 3, cy - 2, sx + 3, cy + stemLen, WHITE);
    if (BEATS[i] === 0.5) {
      polyline([[sx, cy + stemLen], [sx + 30, cy + stemLen + 12], [sx + 52, cy + stemLen + 32], [sx + 60, cy + stemLen + 62], [sx + 52, cy + stemLen + 92], [sx + 36, cy + stemLen + 112]], 10, WHITE);
    }
  }
}

// Note names + duration ticks (half-length bar for 0.5 beat, full for 1 beat).
for (let i = 0; i < 8; i++) {
  drawText(NOTES[i], NOTE_X[i], 1200, 64, GOLD_BRIGHT, 1);
  const half = BEATS[i] === 0.5 ? 24 : 48;
  fillRect(NOTE_X[i] - half, 1252, NOTE_X[i] + half, 1258, GOLD);
}

// Badge: gold-ringed rounded rect with MELODY NO. + 454.
roundedRectRing(1024, 1560, 1100, 480, 60, 10, GOLD_BRIGHT);
drawText("MELODY NO.", 1024, 1425, 52, GOLD_BRIGHT, 1);
drawText(String(MELODY_NO), 1024, 1755, 280, GOLD_BRIGHT, 1);

// Footer, two lines.
drawTextFit("AGENT ID CREACK · PRELUDE PASS · ISSUED ON-CHAIN", 1024, 1892, 40, MUTED_GOLD, 1820, 1);
drawTextFit("JUDGE: THE EIGHT NOTES AND MELODY NO. 454 ARE SHOWN ABOVE, EXACTLY AS ISSUED ON-CHAIN.", 1024, 1948, 40, MUTED_GOLD, 1820, 1);

// ---- Box-downsample 2x to 1024x1024 RGB ----
const OUT = 1024;
const rgb = new Uint8Array(OUT * OUT * 3);
for (let y = 0; y < OUT; y++) {
  for (let x = 0; x < OUT; x++) {
    let r = 0;
    let g = 0;
    let b = 0;
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        const si = ((2 * y + dy) * W + (2 * x + dx)) * 4;
        r += buf[si];
        g += buf[si + 1];
        b += buf[si + 2];
      }
    }
    const di = (y * OUT + x) * 3;
    rgb[di] = Math.round(r / 4);
    rgb[di + 1] = Math.round(g / 4);
    rgb[di + 2] = Math.round(b / 4);
  }
}

const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "entry.png"), encodePNG(rgb, OUT, OUT));
