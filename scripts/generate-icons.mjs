/**
 * Dev-time icon generator for Check PQC.
 * Emits SVG sources and 4x-supersampled PNG icons (16/32/48/128) using
 * Node's built-in zlib (zero external dependencies).
 *
 * Motif: plain ring with distinct state glyph inside (no shield imagery).
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const ICON_DIR = path.join(ROOT, "extension", "assets", "icons");
const SVG_DIR = path.join(ICON_DIR, "svg");
const SIZES = [16, 32, 48, 128];

const STATES = {
  pq: {
    color: [22, 163, 74], // #16A34A
    hex: "#16A34A",
    label: "PQ supported",
  },
  classical: {
    color: [217, 119, 6], // #D97706
    hex: "#D97706",
    label: "Classical only",
  },
  no_tls: {
    color: [220, 38, 38], // #DC2626
    hex: "#DC2626",
    label: "No HTTPS",
  },
  unknown: {
    color: [100, 116, 139], // #64748B
    hex: "#64748B",
    label: "Unknown or checking",
  },
  off: {
    color: [148, 163, 184], // #94A3B8
    hex: "#94A3B8",
    label: "Off",
  },
};

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function distToArc(px, py, cx, cy, r, startRad, endRad) {
  const dx = px - cx;
  const dy = py - cy;
  let ang = Math.atan2(dy, dx);
  // Normalize angles to [0, 2*PI)
  const twoPi = Math.PI * 2;
  const norm = (a) => ((a % twoPi) + twoPi) % twoPi;
  ang = norm(ang);
  const s = norm(startRad);
  const e = norm(endRad);

  let inArc = false;
  if (s <= e) {
    inArc = ang >= s && ang <= e;
  } else {
    inArc = ang >= s || ang <= e;
  }
  if (inArc) {
    return Math.abs(Math.hypot(dx, dy) - r);
  }
  const d1 = Math.hypot(px - (cx + r * Math.cos(s)), py - (cy + r * Math.sin(s)));
  const d2 = Math.hypot(px - (cx + r * Math.cos(e)), py - (cy + r * Math.sin(e)));
  return Math.min(d1, d2);
}

/**
 * Evaluates signed-like alpha in [0,1] for normalized coordinates u,v in [0, 1].
 */
function sampleStatePixel(state, u, v, size) {
  const cx = 0.5;
  const cy = 0.5;
  const r = 0.38;
  const ringHalf = size <= 16 ? 0.085 : 0.072;
  const glyphHalf = size <= 16 ? 0.072 : 0.058;
  const distCenter = Math.hypot(u - cx, v - cy);

  // Subtle translucent inner fill for readability over any browser toolbar theme.
  let fillAlpha = 0;
  if (distCenter <= r - ringHalf * 0.5) {
    fillAlpha = state === "off" ? 0.06 : 0.12;
  }

  let ringDist = Math.abs(distCenter - r);
  if (state === "off") {
    // Dashed / segmented ring for "off" so shape differs from solid ring states.
    const ang = ((Math.atan2(v - cy, u - cx) + Math.PI * 2) % (Math.PI * 2));
    const sector = Math.floor((ang / (Math.PI * 2)) * 8);
    if (sector % 2 === 1) {
      ringDist = 1; // gap
    }
  }

  let glyphDist = 1;
  switch (state) {
    case "pq": {
      // Checkmark inside ring
      const d1 = distToSegment(u, v, 0.32, 0.51, 0.45, 0.64);
      const d2 = distToSegment(u, v, 0.45, 0.64, 0.69, 0.37);
      glyphDist = Math.min(d1, d2);
      break;
    }
    case "classical": {
      // Exclamation mark (!)
      const stem = distToSegment(u, v, 0.5, 0.29, 0.5, 0.54);
      const dot = Math.hypot(u - 0.5, v - 0.68) - glyphHalf * 0.15;
      glyphDist = Math.min(stem, Math.max(0, dot));
      break;
    }
    case "no_tls": {
      // Cross (x)
      const d1 = distToSegment(u, v, 0.36, 0.36, 0.64, 0.64);
      const d2 = distToSegment(u, v, 0.64, 0.36, 0.36, 0.64);
      glyphDist = Math.min(d1, d2);
      break;
    }
    case "unknown": {
      // Question mark (?)
      const arc = distToArc(u, v, 0.5, 0.39, 0.11, -Math.PI * 0.92, Math.PI * 0.28);
      const stem = distToSegment(u, v, 0.5, 0.51, 0.5, 0.56);
      const dot = Math.hypot(u - 0.5, v - 0.69) - glyphHalf * 0.15;
      glyphDist = Math.min(arc, stem, Math.max(0, dot));
      break;
    }
    case "off": {
      // Horizontal dash (-)
      glyphDist = distToSegment(u, v, 0.34, 0.5, 0.66, 0.5);
      break;
    }
  }

  const aa = 1 / (size * 1.6);
  const ringCov = Math.max(0, Math.min(1, (ringHalf - ringDist) / aa + 0.5));
  const glyphCov = Math.max(0, Math.min(1, (glyphHalf - glyphDist) / aa + 0.5));
  const strokeAlpha = Math.max(ringCov, glyphCov);
  return Math.max(fillAlpha, strokeAlpha);
}

function renderRGBA(state, size) {
  const [r, g, b] = STATES[state].color;
  const buf = Buffer.alloc(size * size * 4);
  const sub = 4; // 4x4 supersampling

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let alphaSum = 0;
      for (let sy = 0; sy < sub; sy++) {
        for (let sx = 0; sx < sub; sx++) {
          const u = (x + (sx + 0.5) / sub) / size;
          const v = (y + (sy + 0.5) / sub) / size;
          alphaSum += sampleStatePixel(state, u, v, size);
        }
      }
      const alpha = Math.round((alphaSum / (sub * sub)) * 255);
      const idx = (y * size + x) * 4;
      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = alpha;
    }
  }
  return buf;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePNG(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type None
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function buildSVG(state) {
  const { hex, label } = STATES[state];
  const ringAttr =
    state === "off"
      ? `stroke-dasharray="14 10" stroke-linecap="round"`
      : "";
  let glyph = "";
  switch (state) {
    case "pq":
      glyph = `<path d="M40 65 L58 83 L88 47" fill="none" stroke="${hex}" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/>`;
      break;
    case "classical":
      glyph = `<line x1="64" y1="36" x2="64" y2="70" stroke="${hex}" stroke-width="12" stroke-linecap="round"/><circle cx="64" cy="88" r="6.5" fill="${hex}"/>`;
      break;
    case "no_tls":
      glyph = `<line x1="45" y1="45" x2="83" y2="83" stroke="${hex}" stroke-width="11" stroke-linecap="round"/><line x1="83" y1="45" x2="45" y2="83" stroke="${hex}" stroke-width="11" stroke-linecap="round"/>`;
      break;
    case "unknown":
      glyph = `<path d="M51 48 C51 39 57 34 64 34 C72 34 77 39 77 46 C77 53 71 56 66 59 C64 61 64 64 64 69" fill="none" stroke="${hex}" stroke-width="10" stroke-linecap="round"/><circle cx="64" cy="87" r="6" fill="${hex}"/>`;
      break;
    case "off":
      glyph = `<line x1="43" y1="64" x2="85" y2="64" stroke="${hex}" stroke-width="11" stroke-linecap="round"/>`;
      break;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" role="img" aria-label="${label}">
  <circle cx="64" cy="64" r="48" fill="${hex}" fill-opacity="${state === "off" ? "0.06" : "0.12"}" stroke="${hex}" stroke-width="14" ${ringAttr}/>
  ${glyph}
</svg>
`;
}

fs.mkdirSync(SVG_DIR, { recursive: true });

for (const state of Object.keys(STATES)) {
  fs.writeFileSync(path.join(SVG_DIR, `${state}.svg`), buildSVG(state), "utf8");
  for (const size of SIZES) {
    const rgba = renderRGBA(state, size);
    const png = encodePNG(size, size, rgba);
    fs.writeFileSync(path.join(ICON_DIR, `${state}-${size}.png`), png);
  }
}

console.log(`Generated SVGs and PNGs for ${Object.keys(STATES).length} states in ${ICON_DIR}`);
