/**
 * Agy-Context-Saver Visual Context Pack Engine (lib/px-core.mjs)
 *
 * Pure-Node, zero-dependency text-to-PNG visual packer derived from the MIT-licensed
 * Spleen 5x8 line-numbered rendering pipeline in teamchong/pxpipe
 * (commit c47b415e8ce19b6b777c375112a6ccd3e5204700, assets/PXPIPE_LICENSE.txt,
 * upstream MIT header: "Copyright (c) 2026 claude-image-proxy contributors").
 * Bundled bitmap glyphs combine Frederic Cambus's Spleen 5x8 font (BSD-2-Clause,
 * assets/SPLEEN_LICENSE.txt) for ASCII with GNU Unifont 16.0.04 fallback glyphs
 * (SIL OFL 1.1 / GPL-2.0-or-later with GNU Font Embedding Exception,
 * assets/UNIFONT_LICENSE.txt) for Latin-1, punctuation, arrows, math, and box drawing.
 *
 * Bundled atlas format (`assets/spleen-5x8-gray.bin.gz`, gzipped `PXG1` binary):
 *   - 10-byte header: 4-byte ASCII magic `"PXG1"`, uint8 cellW (5), uint8 cellH (8),
 *     uint8 ascent, uint8 reserved, uint16LE glyphCount
 *   - Planar metadata table (`glyphCount * 5` B): uint32LE codepoint, uint8 wide (1 = double-width)
 *   - Contiguous uint8 coverage-pixel buffer (0..255): `cellW * (wide ? 2 : 1) * cellH` B per glyph
 *   - Reproducible from upstream via `node scripts/build-px-atlas.mjs --verify`.
 *   - Integrity pinned by `PX_ATLAS_SHA256` and `PX_ATLAS_RAW_SHA256`, verified at runtime
 *     in `loadSpleenAtlas()`, in `agy-context status`, and in `scripts/release-preflight.mjs`.
 *
 * Isolated module boundary: imports only Node.js built-ins so both Core ACS CLI/hooks
 * and ACS-Transcript visual handoff share one clean engine without circular coupling.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ATLAS_PATH = path.resolve(__dirname, "../assets/spleen-5x8-gray.bin.gz");

// ---- Geometry & Budget Constants -------------------------------------------

export const PX_MAX_HEIGHT_PX = 728;
export const PX_MAX_WIDTH_PX = 1568;
export const PX_DEFAULT_COLS = 312;
export const PX_PAD_X = 4;
export const PX_PAD_Y = 4;
export const PX_TAB_WIDTH = 4;
export const PX_NL_SENTINEL = "\u21b5"; // ↵
export const PX_NL_SENTINEL_CP = 0x21b5;
export const PX_TAB_MARKER = "\u2192"; // →
export const PX_ATLAS_SHA256 = "ffa35fba0b13541f0e0aa86ed670e523e5edabee734780f6f322338d7796acea";
export const PX_ATLAS_RAW_SHA256 = "141ff7fdf83e16be851aa03314a518e4a09f740949491403496356b836a15d75";
export const PX_CHARS_PER_TEXT_TOKEN = 3.7;
export const PX_MIN_PACK_BYTES = 24 * 1024;
export const PX_AUTO_PACK_MIN_BYTES = 64 * 1024;
export const PX_MAX_PAGES_DEFAULT = 20;
export const PX_MAX_PAGES_HARD = 32;
export const PX_MAX_FILE_BYTES = 1024 * 1024;
export const PX_MAX_TOTAL_SOURCE_BYTES = 2 * 1024 * 1024;
export const PX_MAX_SCRATCH_PACKS = 20;
export const PX_SCRATCH_TTL_MS = 24 * 60 * 60 * 1000;
export const PX_NON_ASCII_SKIP_RATIO = 0.15;

const LOCKFILE_OR_MINIFIED_RE =
  /(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|Cargo\.lock|poetry\.lock|Pipfile\.lock|Gemfile\.lock|composer\.lock|go\.sum)$|\.(?:min\.(?:js|css|mjs|cjs)|map)$/i;

const SECRET_DIR_SEG_RE = /(?:^|\/)\.?(?:secrets?|credentials?|private[-_]?keys?)(?:\/|$)/i;
const SECRET_BASENAME_RE =
  /^(?:\.env(?:\.(?!example$|sample$|template$|dist$|schema$)[^/]+)?|\.envrc|\.npmrc|\.netrc|_netrc|\.pypirc|\.pgpass|\.htpasswd|\.my\.cnf|kubeconfig|\.?vault-token|\.dockercfg|deploy_key)$/i;
const SECRET_ENV_SUFFIX_RE = /\.env$/i;
const SAFE_ENV_MID_SUFFIX_RE = /^(?:example|sample|template|dist|schema|[cm]?[jt]sx?|d\.ts|py|go|rs|rb|java|php|md)$/;
const SECRET_SSH_KEY_RE = /^(?:id_(?:rsa|ed25519|ecdsa|dsa)(?:[._-][a-z0-9._-]+)?|[a-z0-9._-]+_(?:rsa|ed25519|ecdsa|dsa))$/i;
const SECRET_EXT_RE = /\.(?:pem|key|p8|p12|pfx|pkcs12|ppk|jks|keystore|kdbx|ovpn|gpg|tfstate|tfvars|tfvars\.json)$/i;
const SECRET_CONFIG_EXT_RE = /\.(?:json|ya?ml|toml|ini|conf|env|properties|txt)$/i;
const SECRET_CONFIG_STEM_RE = /(?:^|[-_.])(?:credentials?|secrets?|service[-_]?account)(?:$|[-_.])/i;
const SECRET_CONFIG_CAMEL_RE = /(?:^|[a-z0-9])(?:Credentials?|Secrets?|ServiceAccount)(?:$|[A-Z0-9._-])/;

// ---- Mode & Model Render Profiles ------------------------------------------

export function resolveAgyPxMode(raw = process.env.AGY_PX_MODE) {
  const norm = String(raw ?? "auto").trim().toLowerCase();
  if (norm === "off" || norm === "0" || norm === "false" || norm === "none" || norm === "disabled") return "off";
  if (norm === "manual" || norm === "explicit" || norm === "cli") return "manual";
  return "auto";
}

/**
 * Read the last recorded concrete `model` string from the trailing 64 KiB of a transcript JSONL.
 * Pure Node built-in helper (O_NOFOLLOW, bounded read) so px-core stays decoupled from path-guards.
 */
export function readLastModelFromTranscript(transcriptPath, tailBytes = 65536) {
  if (!transcriptPath || typeof transcriptPath !== "string") return "";
  let fd;
  try {
    const lst = fs.lstatSync(transcriptPath);
    if (lst.isSymbolicLink() || !lst.isFile()) return "";
    fd = fs.openSync(transcriptPath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size === 0) return "";
    const len = Math.min(st.size, tailBytes);
    const buf = Buffer.allocUnsafe(len);
    const n = fs.readSync(fd, buf, 0, len, st.size - len);
    const lines = buf.subarray(0, n).toString("utf8").split("\n");
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i].trim();
      if (!line || !line.includes('"model"')) continue;
      let rec;
      try { rec = JSON.parse(line); } catch { continue; }
      if (typeof rec?.model === "string") {
        const m = rec.model.trim();
        if (m && !/^(?:auto|default)$/i.test(m)) return m;
      }
    }
    return "";
  } catch {
    return "";
  } finally {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch {} }
  }
}

export const PX_PROFILES = Object.freeze({
  gemini: Object.freeze({
    profile: "gemini",
    supported: true,
    cols: 222,
    maxHeightPx: PX_MAX_HEIGHT_PX,
    cellWBonus: 2,
    cellHBonus: 3,
    estTokensPerPage: 1120,
    maxPagesDefault: PX_MAX_PAGES_DEFAULT
  }),
  "claude-dense": Object.freeze({
    profile: "claude-dense",
    supported: true,
    cols: PX_DEFAULT_COLS,
    maxHeightPx: PX_MAX_HEIGHT_PX,
    cellWBonus: 0,
    cellHBonus: 0,
    estTokensPerPage: 1456,
    maxPagesDefault: PX_MAX_PAGES_DEFAULT
  }),
  "claude-spaced": Object.freeze({
    profile: "claude-spaced",
    supported: true,
    cols: PX_DEFAULT_COLS,
    maxHeightPx: PX_MAX_HEIGHT_PX,
    cellWBonus: 0,
    cellHBonus: 2,
    estTokensPerPage: 1456,
    maxPagesDefault: PX_MAX_PAGES_DEFAULT
  })
});

/**
 * Resolve model ID to a validated visual-pack profile.
 * Empty / "auto" defaults to the Gemini 4 profile (inferred: true).
 * Only verified Gemini 4 family models are supported by default; non-Gemini-4 models
 * (including Claude, Gemini 3.x, and GPT) return { supported: false } unless caller forces.
 */
export function resolvePxModelProfile(modelId = "") {
  const raw = String(modelId || "").trim();
  const lower = raw.toLowerCase();
  if (!lower || lower === "auto" || lower === "default") {
    return { ...PX_PROFILES.gemini, model: raw || "gemini-4", inferred: true, reason: null };
  }
  // Verified Gemini 4 readers (Gemini 4 Argon/Neon/Carbon/Hydrogen/Pro/Flash, Helium, Orchestrator Neon/Carbon; excludes lite/unverified)
  if (
    !/(?:^|[-_.\s])lite(?=$|[-_.\s\[])/.test(lower) && (
      /^(?:google\/)?gemini-4(?:$|-(?:argon|neon|carbon|hydrogen|pro|flash|high|medium|low|xhigh)(?=$|[-_\s\[]))/.test(lower) ||
      /^(?:google\/)?gemini-(?:helium|argon|neon|carbon|hydrogen|pro-orchestrator)(?=$|[-_\s\[])/.test(lower) ||
      /^gemini\s+(?:4(?:\s+(?:argon|neon|carbon|hydrogen|pro|flash|high|medium|low|xhigh)(?=$|\s|\()|\s*\(|$)|(?:argon|neon|carbon|hydrogen|helium)(?=$|\s|\())/.test(lower) ||
      /^orchestrator\s*\((?:neon|carbon)\)/.test(lower)
    )
  ) {
    return { ...PX_PROFILES.gemini, model: raw, inferred: false, reason: null };
  }
  // Explicit unsupported / non-Gemini-4 models (including Claude, Gemini 3.x, GPT, and unmeasured variants)
  return {
    profile: "unsupported",
    supported: false,
    model: raw,
    inferred: false,
    cols: PX_DEFAULT_COLS,
    maxHeightPx: PX_MAX_HEIGHT_PX,
    cellWBonus: 0,
    cellHBonus: 0,
    estTokensPerPage: 1456,
    maxPagesDefault: PX_MAX_PAGES_DEFAULT,
    reason: `Model '${raw}' is not in the supported Gemini 4 visual-pack allowlist (Gemini 4 Argon/Neon/Carbon/Hydrogen/Pro/Flash, Gemini Helium, Orchestrator Neon/Carbon). Use plain text read_file or pass --force to override.`
  };
}

// ---- Compact Gzipped Spleen 5x8 Grayscale Atlas ----------------------------

let cachedAtlas = null;

function readAndDecodeAtlas(resolvedPath, verifyIntegrity) {
  const compressed = fs.readFileSync(resolvedPath);
  const actualSha = verifyIntegrity ? crypto.createHash("sha256").update(compressed).digest("hex") : null;
  if (verifyIntegrity && actualSha !== PX_ATLAS_SHA256) {
    throw new Error(`Spleen atlas SHA-256 mismatch in ${resolvedPath}: expected ${PX_ATLAS_SHA256}, found ${actualSha}`);
  }
  const raw = zlib.gunzipSync(compressed);
  const rawSha = verifyIntegrity ? crypto.createHash("sha256").update(raw).digest("hex") : null;
  if (verifyIntegrity && rawSha !== PX_ATLAS_RAW_SHA256) {
    throw new Error(`Decompressed Spleen atlas SHA-256 mismatch in ${resolvedPath}: expected ${PX_ATLAS_RAW_SHA256}, found ${rawSha}`);
  }
  return { actualSha, rawSha, raw };
}

export function verifySpleenAtlas(atlasPath = DEFAULT_ATLAS_PATH) {
  const target = path.resolve(atlasPath);
  if (!fs.existsSync(target)) {
    return { ok: false, exists: false, path: target, actualSha: null, expectedSha: PX_ATLAS_SHA256, rawSha: null, expectedRawSha: PX_ATLAS_RAW_SHA256, error: `Atlas file missing at ${target}` };
  }
  try {
    const { actualSha, rawSha } = readAndDecodeAtlas(target, true);
    return { ok: true, exists: true, path: target, actualSha, expectedSha: PX_ATLAS_SHA256, rawSha, expectedRawSha: PX_ATLAS_RAW_SHA256, error: null };
  } catch (err) {
    return { ok: false, exists: true, path: target, actualSha: null, expectedSha: PX_ATLAS_SHA256, rawSha: null, expectedRawSha: PX_ATLAS_RAW_SHA256, error: String(err?.message || err) };
  }
}

export function loadSpleenAtlas(atlasPath = DEFAULT_ATLAS_PATH, options = {}) {
  const resolvedPath = path.resolve(atlasPath);
  const isDefault = resolvedPath === DEFAULT_ATLAS_PATH;
  const verifyIntegrity = options.verifyIntegrity !== undefined ? Boolean(options.verifyIntegrity) : isDefault;
  if (cachedAtlas && isDefault && verifyIntegrity) return cachedAtlas;
  const { raw } = readAndDecodeAtlas(resolvedPath, verifyIntegrity);
  if (raw.length < 10 || raw.subarray(0, 4).toString("ascii") !== "PXG1") {
    throw new Error(`Invalid Spleen atlas header in ${resolvedPath}`);
  }
  const cellW = raw[4];
  const cellH = raw[5];
  const ascent = raw[6];
  const count = raw.readUInt16LE(8);
  const metaStart = 10;
  const metaBytes = count * 5;
  if (raw.length < metaStart + metaBytes) {
    throw new Error(`Truncated Spleen atlas metadata in ${resolvedPath}`);
  }
  const pixels = new Uint8Array(raw.buffer, raw.byteOffset + metaStart + metaBytes, raw.length - (metaStart + metaBytes));
  const glyphs = new Map();
  let pixOff = 0;
  for (let i = 0; i < count; i++) {
    const base = metaStart + i * 5;
    const cp = raw.readUInt32LE(base);
    const wide = raw[base + 4] === 1;
    const gw = wide ? cellW * 2 : cellW;
    const size = gw * cellH;
    if (pixOff + size > pixels.length) {
      throw new Error(`Truncated Spleen atlas pixel buffer at glyph ${i}`);
    }
    glyphs.set(cp, { offset: pixOff, wide });
    pixOff += size;
  }
  const atlas = { cellW, cellH, ascent, count, glyphs, pixels };
  if (isDefault && verifyIntegrity) cachedAtlas = atlas;
  return atlas;
}

export function getAtlasInfo(atlasPath = DEFAULT_ATLAS_PATH) {
  const a = loadSpleenAtlas(atlasPath);
  return {
    cellW: a.cellW,
    cellH: a.cellH,
    ascent: a.ascent,
    glyphCount: a.count,
    hasNewlineSentinel: a.glyphs.has(PX_NL_SENTINEL_CP),
    hasTabMarker: a.glyphs.has(0x2192)
  };
}

// ---- Pure-Node Lossless PNG Encoder (CRC32 + 1/2/4-bit PLTE + 8-bit Gray) --

const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function u32be(n) {
  const b = new Uint8Array(4);
  b[0] = (n >>> 24) & 0xff;
  b[1] = (n >>> 16) & 0xff;
  b[2] = (n >>> 8) & 0xff;
  b[3] = n & 0xff;
  return b;
}

function pngChunk(type, data) {
  const typeBytes = Buffer.from(type, "ascii");
  const body = Buffer.concat([typeBytes, data]);
  return Buffer.concat([u32be(data.length), body, u32be(crc32(body))]);
}

function packIndexedGray(pixels, width, height) {
  const lut = new Int8Array(256).fill(-1);
  const palette = [];
  for (let i = 0; i < pixels.length; i++) {
    const v = pixels[i];
    if (lut[v] === -1) {
      if (palette.length === 16) return null;
      lut[v] = palette.length;
      palette.push(v);
    }
  }
  const bitDepth = palette.length <= 2 ? 1 : palette.length <= 4 ? 2 : 4;
  const plte = new Uint8Array(palette.length * 3);
  for (let i = 0; i < palette.length; i++) {
    const v = palette[i];
    plte[i * 3] = v;
    plte[i * 3 + 1] = v;
    plte[i * 3 + 2] = v;
  }
  const rowBytes = Math.ceil((width * bitDepth) / 8);
  const stride = rowBytes + 1;
  const packed = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const src = y * width;
    const dst = y * stride + 1; // byte 0 stays 0 (filter None)
    if (bitDepth === 1) {
      for (let x = 0; x < width; x++) {
        if (lut[pixels[src + x]]) packed[dst + (x >> 3)] |= 1 << (7 - (x & 7));
      }
    } else if (bitDepth === 2) {
      for (let x = 0; x < width; x++) {
        const idx = lut[pixels[src + x]];
        if (idx) packed[dst + (x >> 2)] |= idx << (6 - ((x & 3) << 1));
      }
    } else {
      for (let x = 0; x < width; x++) {
        const idx = lut[pixels[src + x]];
        if (idx) packed[dst + (x >> 1)] |= idx << (4 - ((x & 1) << 2));
      }
    }
  }
  return { bitDepth, plte, packed };
}

export function encodeGrayPngSync(pixels, width, height) {
  if (pixels.length !== width * height) {
    throw new Error(`encodeGrayPngSync: length ${pixels.length} !== ${width}x${height}`);
  }
  const indexed = packIndexedGray(pixels, width, height);
  if (indexed) {
    const ihdr = new Uint8Array(13);
    ihdr.set(u32be(width), 0);
    ihdr.set(u32be(height), 4);
    ihdr[8] = indexed.bitDepth;
    ihdr[9] = 3; // indexed PLTE
    const idat = zlib.deflateSync(indexed.packed, { level: 6 });
    return Buffer.concat([
      PNG_SIGNATURE,
      pngChunk("IHDR", ihdr),
      pngChunk("PLTE", indexed.plte),
      pngChunk("IDAT", idat),
      pngChunk("IEND", Buffer.alloc(0))
    ]);
  }
  const stride = width + 1;
  const filtered = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    filtered.set(pixels.subarray(y * width, (y + 1) * width), y * stride + 1);
  }
  const ihdr = new Uint8Array(13);
  ihdr.set(u32be(width), 0);
  ihdr.set(u32be(height), 4);
  ihdr[8] = 8;
  ihdr[9] = 0; // 8-bit grayscale
  const idat = zlib.deflateSync(filtered, { level: 6 });
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}

// ---- Reflow, Escaping & Bitmap Rendering -----------------------------------

function trimLineEnd(line) {
  let end = line.length;
  while (end > 0) {
    const c = line.charCodeAt(end - 1);
    if (c !== 32 && c !== 9 && c !== 13) break;
    end--;
  }
  return end === line.length ? line : line.slice(0, end);
}

function isEscapeExempt(cp) {
  // Exempt only non-printing C0/DEL/C1 control codes; combining marks and zero-width
  // characters must escape as [U+XXXX] and spill verbatim to [UNICODE_VERBATIM] so
  // invisible characters inside identifiers never disappear silently.
  if (cp < 0x20) return true;
  if (cp >= 0x7f && cp <= 0x9f) return true;
  return false;
}

export function minifyForRender(text) {
  return String(text || "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map(trimLineEnd)
    .join("\n")
    .replace(/\n{4,}/g, "\n\n\n");
}

function expandTabsInLine(line, atlas) {
  if (!line.includes("\t")) return line;
  let out = "";
  let col = 0;
  for (const ch of line) {
    if (ch === "\t") {
      const span = PX_TAB_WIDTH - (col % PX_TAB_WIDTH);
      out += PX_TAB_MARKER;
      if (span > 1) out += " ".repeat(span - 1);
      col += span;
    } else {
      out += ch;
      const g = atlas.glyphs.get(ch.codePointAt(0));
      col += g?.wide ? 2 : 1;
    }
  }
  return out;
}

function escapeMissingGlyphs(line, atlas, unicodeCollector = null, lineContext = "") {
  let out = null;
  let i = 0;
  let hadMissing = false;
  for (const ch of line) {
    const cp = ch.codePointAt(0);
    if (!atlas.glyphs.has(cp) && !isEscapeExempt(cp)) {
      hadMissing = true;
      if (out === null) out = line.slice(0, i);
      out += `[U+${cp.toString(16).toUpperCase()}]`;
    } else if (out !== null) {
      out += ch;
    }
    i += ch.length;
  }
  if (hadMissing && unicodeCollector && lineContext) {
    unicodeCollector.push(lineContext);
  }
  return out ?? line;
}

const INDENT_SENSITIVE_EXT_RE = /\.(?:py|pyi|ya?ml|mk|hs|nim)$/i;
const INDENT_SENSITIVE_BASE_RE = /^(?:Makefile|GNUmakefile|Dockerfile|Justfile)(?:\.[^/]+)?$/i;

export function isIndentationSensitivePath(displayPath) {
  const norm = String(displayPath || "").replace(/\\/g, "/");
  if (isDiffEntryLabel(norm)) return true;
  const base = path.posix.basename(norm);
  return INDENT_SENSITIVE_EXT_RE.test(base) || INDENT_SENSITIVE_BASE_RE.test(base);
}

export function isDiffEntryLabel(displayPath) {
  return /^git-diff:/i.test(String(displayPath || "").trim());
}

const PX_COL_SEP = " \u2502 "; // " │ " (U+2502 is in the bundled atlas)

function measureRowCols(line, atlas) {
  let w = 0;
  for (const ch of line) {
    const g = atlas.glyphs.get(ch.codePointAt(0));
    w += g?.wide ? 2 : 1;
  }
  return w;
}

function packRowsIntoColumns(logicalRows, { totalCols, maxRowsPerPage, startRowInPage = 0, numCols = 3, atlas }) {
  const effectiveCols = Math.max(1, Math.min(3, Number(numCols) || 1));
  const sepW = measureRowCols(PX_COL_SEP, atlas);
  const colWidth = effectiveCols > 1 ? Math.floor((totalCols - (effectiveCols - 1) * sepW) / effectiveCols) : totalCols;
  if (effectiveCols <= 1 || totalCols < 120 || colWidth < 60) {
    const fallbackRows = [];
    for (const line of logicalRows) wrapSingleRow(line, totalCols, atlas, fallbackRows, { preferLineSentinel: false, preserveLineBreaks: true });
    if (fallbackRows.length === 0) fallbackRows.push("");
    return {
      rows: fallbackRows,
      charWeights: fallbackRows.map((r) => r.length)
    };
  }

  // Wrap every logical line cleanly to colWidth (preserving exact leading indentation)
  const wrapped = [];
  for (const line of logicalRows) {
    wrapSingleRow(line, colWidth, atlas, wrapped, { preferLineSentinel: false, preserveLineBreaks: true });
  }
  if (wrapped.length === 0) return { rows: [""], charWeights: [0] };

  const outRows = [];
  const charWeights = [];
  let effectiveStartRow = startRowInPage;
  if (effectiveStartRow > 0) {
    const remainingOnPage = maxRowsPerPage - effectiveStartRow;
    if (remainingOnPage < 12 && wrapped.length > remainingOnPage) {
      for (let p = 0; p < remainingOnPage; p++) {
        outRows.push("");
        charWeights.push(0);
      }
      effectiveStartRow = 0;
    }
  }
  let idx = 0;
  let firstChunk = true;
  while (idx < wrapped.length) {
    const pageBudget = firstChunk && effectiveStartRow > 0
      ? Math.max(1, maxRowsPerPage - effectiveStartRow)
      : maxRowsPerPage;
    firstChunk = false;
    const chunkCap = pageBudget * effectiveCols;
    const chunk = wrapped.slice(idx, idx + chunkCap);
    idx += chunk.length;
    const usedCols = Math.min(effectiveCols, Math.max(1, Math.ceil(chunk.length / pageBudget)));
    const rowsInChunk = Math.min(pageBudget, chunk.length);
    for (let r = 0; r < rowsInChunk; r++) {
      let visualLine = "";
      let weight = 0;
      for (let c = 0; c < usedCols; c++) {
        const cellIdx = c * pageBudget + r;
        const hasCell = cellIdx < chunk.length;
        const cell = hasCell ? chunk[cellIdx] : "";
        weight += cell.length;
        if (c > 0) visualLine += PX_COL_SEP;
        if (c < usedCols - 1) {
          const pad = Math.max(0, colWidth - measureRowCols(cell, atlas));
          visualLine += cell + (pad > 0 ? " ".repeat(pad) : "");
        } else {
          visualLine += cell;
        }
      }
      outRows.push(trimLineEnd(visualLine));
      charWeights.push(weight);
    }
  }
  return { rows: outRows, charWeights };
}

function findSafeWrapSplit(curChars, colEnds, { cols, minKeepCols, preferLineSentinel, preserveLineBreaks }) {
  const n = curChars.length;
  // 1. Reflow mode: break right after " ↵ " within trailing 64 cols so the next row starts cleanly at "NNN|"
  if (preferLineSentinel) {
    const sentinelFloor = Math.max(minKeepCols, cols - 64);
    for (let i = n - 1; i >= 2; i--) {
      if (colEnds[i - 1] < sentinelFloor) break;
      if (curChars[i] === " " && curChars[i - 1] === PX_NL_SENTINEL && curChars[i - 2] === " ") {
        return { flushEnd: i, carryStart: i + 1 };
      }
    }
  }

  // 2. Preserve leading "NNN|   " indentation when preserveLineBreaks is enabled
  let floorIdx = 1;
  if (preserveLineBreaks) {
    let p = 0;
    while (p < n && curChars[p] === " ") p++;
    while (p < n && curChars[p] >= "0" && curChars[p] <= "9") p++;
    if (p < n && curChars[p] === "|") p++;
    while (p < n && curChars[p] === " ") p++;
    floorIdx = Math.max(1, p + 1);
  }

  const tokFloorCols = Math.max(minKeepCols, cols - Math.min(32, Math.floor(cols * 0.32)));

  // 2a. If overflow lands inside a short quoted literal opened within lookback, break BEFORE its opening quote
  // (ignoring apostrophes inside identifiers like don't and Rust lifetimes like &'static / <'a>)
  let openQuoteIdx = -1;
  let qCh = "";
  let esc = false;
  for (let i = 0; i < n; i++) {
    const c = curChars[i];
    if (qCh) {
      if (esc) { esc = false; continue; }
      if (c === "\\" && qCh !== "`") { esc = true; continue; }
      if (c === qCh) { qCh = ""; openQuoteIdx = -1; }
    } else if (c === '"' || c === "`") {
      qCh = c;
      openQuoteIdx = i;
    } else if (c === "'") {
      const prev = i > 0 ? curChars[i - 1] : "";
      if (!/[A-Za-z0-9_&<]/.test(prev)) {
        qCh = c;
        openQuoteIdx = i;
      }
    }
  }
  if (openQuoteIdx >= floorIdx && colEnds[openQuoteIdx - 1] >= tokFloorCols) {
    const carryStart = openQuoteIdx;
    const flushEnd = (preferLineSentinel && openQuoteIdx > 0 && curChars[openQuoteIdx - 1] === " ")
      ? openQuoteIdx - 1 : openQuoteIdx;
    if (flushEnd > 0) return { flushEnd, carryStart };
  }

  // 2b. Break at rightmost whitespace (without stranding "NNN|", "//", or "/*") or safe delimiter
  for (let i = n - 1; i >= floorIdx; i--) {
    if (colEnds[i - 1] < tokFloorCols) break;
    const c = curChars[i];
    const prev = i > 0 ? curChars[i - 1] : "";
    const prev2 = i > 1 ? curChars[i - 2] : "";
    if (c === " ") {
      if (prev === "|" || (prev === "/" && prev2 === "/") || (prev === "*" && prev2 === "/")) continue;
      if (preferLineSentinel) return { flushEnd: i, carryStart: i + 1 };
      return { flushEnd: i + 1, carryStart: i + 1 };
    }
    if ((c === "," || c === ";" || c === "(" || c === "{" || c === "[") && i + 1 < n) {
      return { flushEnd: i + 1, carryStart: i + 1 };
    }
  }
  return null;
}

function wrapSingleRow(line, cols, atlas, rows, { preferLineSentinel = false, preserveLineBreaks = false } = {}) {
  if (!line) {
    rows.push("");
    return;
  }
  const minKeepCols = Math.floor(cols * 0.68);
  let curChars = [];
  let curWidths = [];
  let colEnds = [];
  let curCols = 0;
  for (const ch of line) {
    const cp = ch.codePointAt(0);
    const g = atlas.glyphs.get(cp);
    const w = g?.wide ? 2 : 1;
    if (curCols + w > cols && curChars.length > 0) {
      if (
        preferLineSentinel &&
        ch === " " &&
        curChars.length >= 2 &&
        curChars[curChars.length - 1] === PX_NL_SENTINEL &&
        curChars[curChars.length - 2] === " "
      ) {
        rows.push(curChars.join(""));
        curChars = [];
        curWidths = [];
        colEnds = [];
        curCols = 0;
        continue;
      }
      const split = findSafeWrapSplit(curChars, colEnds, { cols, minKeepCols, preferLineSentinel, preserveLineBreaks });
      if (split && split.flushEnd > 0 && split.carryStart <= curChars.length) {
        rows.push(curChars.slice(0, split.flushEnd).join(""));
        const remChars = curChars.slice(split.carryStart);
        const remWidths = curWidths.slice(split.carryStart);
        curChars = [];
        curWidths = [];
        colEnds = [];
        curCols = 0;
        for (let k = 0; k < remChars.length; k++) {
          curChars.push(remChars[k]);
          curWidths.push(remWidths[k]);
          curCols += remWidths[k];
          colEnds.push(curCols);
        }
        if (curCols + w > cols && curChars.length > 0) {
          rows.push(curChars.join(""));
          curChars = [ch];
          curWidths = [w];
          curCols = w;
          colEnds = [w];
        } else {
          curChars.push(ch);
          curWidths.push(w);
          curCols += w;
          colEnds.push(curCols);
        }
      } else {
        rows.push(curChars.join(""));
        curChars = [ch];
        curWidths = [w];
        curCols = w;
        colEnds = [w];
      }
    } else {
      curChars.push(ch);
      curWidths.push(w);
      curCols += w;
      colEnds.push(curCols);
    }
  }
  if (curChars.length > 0) rows.push(curChars.join(""));
}

function wrapReflowedText(rawText, cols, atlas, unicodeCollector = null, { preserveLineBreaks = false } = {}) {
  // Neutralize pre-existing U+21B5 sentinels to [U+21B5] before joining with padded ↵
  const normalized = minifyForRender(rawText);
  const srcLines = normalized.split("\n");
  const preparedParts = [];
  for (let i = 0; i < srcLines.length; i++) {
    const line = srcLines[i];
    const safeLine = line.includes(PX_NL_SENTINEL)
      ? line.split(PX_NL_SENTINEL).join("[U+21B5]")
      : line;
    const expanded = expandTabsInLine(safeLine, atlas);
    const escaped = escapeMissingGlyphs(expanded, atlas, unicodeCollector, safeLine.trim());
    preparedParts.push(escaped);
  }
  if (preserveLineBreaks) {
    if (cols === Infinity) return preparedParts.length > 0 ? preparedParts : [""];
    const rows = [];
    for (const part of preparedParts) wrapSingleRow(part, cols, atlas, rows, { preferLineSentinel: false, preserveLineBreaks: true });
    return rows.length > 0 ? rows : [""];
  }
  const joined = preparedParts.join(` ${PX_NL_SENTINEL} `);
  if (!joined) return [""];
  const rows = [];
  wrapSingleRow(joined, cols, atlas, rows, { preferLineSentinel: true, preserveLineBreaks: false });
  return rows;
}

export function renderTextToPngPages(text, options = {}) {
  const atlas = loadSpleenAtlas(options.atlasPath);
  const profile = options.profile && typeof options.profile === "object"
    ? options.profile
    : resolvePxModelProfile(options.model || "");
  const maxHeightPx = Number(options.maxHeightPx) || profile.maxHeightPx || PX_MAX_HEIGHT_PX;
  const cellW = atlas.cellW + Math.max(0, Number(profile.cellWBonus) || 0);
  const cellH = atlas.cellH + Math.max(0, Number(profile.cellHBonus) || 0);
  const maxColsForWidth = Math.max(40, Math.floor((PX_MAX_WIDTH_PX - 2 * PX_PAD_X) / cellW));
  const cols = Math.max(40, Math.min(maxColsForWidth, Number(options.cols) || profile.cols || maxColsForWidth));
  const maxRowsPerPage = Math.max(1, Math.floor((maxHeightPx - 2 * PX_PAD_Y) / cellH));
  const maxPages = Math.max(1, Math.min(PX_MAX_PAGES_HARD, Number(options.maxPages) || profile.maxPagesDefault || PX_MAX_PAGES_DEFAULT));

  const unicodeSpillover = [];
  let allRows = [];
  let allRowWeights = [];
  const appendSegment = (segText, { preserveLineBreaks = false, layoutCols = 1 } = {}) => {
    const startRowInPage = allRows.length % maxRowsPerPage;
    if (preserveLineBreaks && layoutCols > 1) {
      const logicalLines = wrapReflowedText(segText, Infinity, atlas, unicodeSpillover, { preserveLineBreaks: true });
      const packed = packRowsIntoColumns(logicalLines, {
        totalCols: cols,
        maxRowsPerPage,
        startRowInPage,
        numCols: layoutCols,
        atlas
      });
      for (let i = 0; i < packed.rows.length; i++) {
        allRows.push(packed.rows[i]);
        allRowWeights.push(packed.charWeights[i]);
      }
    } else {
      const segRows = wrapReflowedText(segText, cols, atlas, unicodeSpillover, { preserveLineBreaks });
      for (const r of segRows) {
        allRows.push(r);
        allRowWeights.push(r.length);
      }
    }
  };
  if (Array.isArray(options.segments) && options.segments.length > 0) {
    // Coalesce adjacent multi-column segments sharing { preserveLineBreaks: true, layoutCols }
    // so multi-file Python/YAML packs flow continuously across columns instead of wasting blank columns per file.
    const coalesced = [];
    for (const seg of options.segments) {
      const preserveLineBreaks = Boolean(seg.preserveLineBreaks);
      const layoutCols = Number(seg.layoutCols) || 1;
      const prev = coalesced[coalesced.length - 1];
      if (preserveLineBreaks && layoutCols > 1 && prev && prev.preserveLineBreaks && prev.layoutCols === layoutCols) {
        prev.text = `${prev.text}\n\n${seg.text}`;
      } else {
        coalesced.push({ text: seg.text, preserveLineBreaks, layoutCols });
      }
    }
    for (let s = 0; s < coalesced.length; s++) {
      const seg = coalesced[s];
      if (s > 0 && allRows.length > 0 && allRows.length % maxRowsPerPage !== 0) {
        allRows.push("");
        allRowWeights.push(0);
      }
      appendSegment(seg.text, {
        preserveLineBreaks: seg.preserveLineBreaks,
        layoutCols: seg.layoutCols
      });
    }
    if (allRows.length === 0) { allRows = [""]; allRowWeights = [0]; }
  } else {
    appendSegment(text, {
      preserveLineBreaks: Boolean(options.preserveLineBreaks),
      layoutCols: Number(options.layoutCols) || 1
    });
  }
  const totalPagesNeeded = Math.max(1, Math.ceil(allRows.length / maxRowsPerPage));
  const truncatedPages = totalPagesNeeded > maxPages ? totalPagesNeeded - maxPages : 0;
  const pageCount = Math.min(totalPagesNeeded, maxPages);
  const keptRowLimit = Math.min(allRows.length, pageCount * maxRowsPerPage);
  let totalCharWeight = 0;
  let renderedCharWeight = 0;
  for (let i = 0; i < allRowWeights.length; i++) {
    totalCharWeight += allRowWeights[i];
    if (i < keptRowLimit) renderedCharWeight += allRowWeights[i];
  }
  const renderedRatio = totalCharWeight > 0 ? Math.min(1, renderedCharWeight / totalCharWeight) : 1;

  // Measure actual widest row across emitted pages so narrow inputs don't pad dead pixels
  let maxRowWidth = 1;
  for (let r = 0; r < keptRowLimit; r++) {
    const w = measureRowCols(allRows[r], atlas);
    if (w > maxRowWidth) maxRowWidth = w;
    if (maxRowWidth >= cols) {
      maxRowWidth = cols;
      break;
    }
  }
  const pageCols = Math.max(1, Math.min(cols, maxRowWidth));
  const width = 2 * PX_PAD_X + pageCols * cellW;

  const pages = [];
  let droppedChars = 0;
  for (let p = 0; p < pageCount; p++) {
    const slice = allRows.slice(p * maxRowsPerPage, (p + 1) * maxRowsPerPage);
    const height = 2 * PX_PAD_Y + slice.length * cellH;
    const fb = new Uint8Array(width * height); // 0 = background; inverted to 255 white below
    let charsRendered = 0;

    for (let rowIdx = 0; rowIdx < slice.length; rowIdx++) {
      const line = slice[rowIdx];
      const baseY = PX_PAD_Y + rowIdx * cellH;
      let col = 0;
      for (const ch of line) {
        if (col >= pageCols) break;
        const cp = ch.codePointAt(0);
        const g = atlas.glyphs.get(cp);
        charsRendered++;
        if (!g) {
          droppedChars++;
          col += 1;
          continue;
        }
        const gw = g.wide ? atlas.cellW * 2 : atlas.cellW;
        const baseX = PX_PAD_X + col * cellW;
        const srcOff = g.offset;
        for (let gy = 0; gy < atlas.cellH; gy++) {
          const dstRow = (baseY + gy) * width + baseX;
          const srcRow = srcOff + gy * gw;
          for (let gx = 0; gx < gw; gx++) {
            const cov = atlas.pixels[srcRow + gx];
            if (cov > fb[dstRow + gx]) fb[dstRow + gx] = cov;
          }
        }
        col += g.wide ? 2 : 1;
      }
    }

    // Invert to crisp black-on-white
    for (let i = 0; i < fb.length; i++) fb[i] = 255 - fb[i];
    const png = encodeGrayPngSync(fb, width, height);
    pages.push({
      pageNumber: p + 1,
      png,
      width,
      height,
      rows: slice.length,
      charsRendered,
      bytes: png.length
    });
  }

  return {
    pages,
    totalRows: allRows.length,
    renderedRows: keptRowLimit,
    renderedRatio,
    totalPagesNeeded,
    truncatedPages,
    droppedChars,
    unicodeSpillover,
    cols: pageCols,
    cellW,
    cellH
  };
}

// ---- Code-Tuned Verbatim Factsheet -----------------------------------------
// Deterministic, ReDoS-safe, bounded extractor addressing the 4 exact glyph/prior
// failure modes measured live on Gemini 4: numeric CONST bindings, regex literals,
// explicit loop/comparison bounds, and non-ASCII Unicode spillover lines.

const CONST_BINDING_RE =
  /^\s*(?:export\s+)?(?:const|let|static\s+readonly|readonly|pub(?:\([^)\n]{1,16}\))?\s+const|final\s+\w+)\s+([A-Z][A-Z0-9_]{2,})\s*(?::\s*[^=]{1,36})?=\s*([^\n]{1,160})$/;
const PY_CONST_BINDING_RE = /^\s*([A-Z][A-Z0-9_]{2,})(?:\s*:\s*[^=\n]{1,36})?\s*=\s*([^\n]{1,140})$/;
const GO_CONST_BLOCK_OPEN_RE = /^\s*const\s*\(\s*(?:\/\/.*)?$/;
const GO_CONST_BLOCK_CLOSE_RE = /^\s*\)\s*$/;
const GO_CONST_BINDING_RE = /^\s*(?:const\s+)?([A-Za-z_]\w{2,48})(?:\s+[A-Za-z0-9_.*[\]]{1,24})?\s*=\s*([^\n]{1,120})$/;
const NAMED_REGEX_RE =
  /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]{1,48})\s*=\s*(\/(?:\\.|[^/\\\r\n])+\/[dgimsuvy]*)\s*;?\s*$/;
const NAMED_DECL_OPEN_RE =
  /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]{1,48})\s*=\s*$/;
const STANDALONE_REGEX_RE =
  /^\s*(\/(?:\\.|[^/\\\r\n])+\/[dgimsuvy]*)\s*;?\s*$/;
const PY_REGEX_RE =
  /^\s*([A-Za-z_]\w{1,48})(?:\s*:\s*[^=\n]{1,36})?\s*=\s*(re\.compile\([^\n]{1,200}\))\s*(?:#.*)?$/;
const GO_REGEX_RE =
  /^\s*(?:var\s+)?([A-Za-z_]\w{1,48})(?:\s*,\s*[A-Za-z_]\w{0,24})?\s*:?=\s*(regexp\.(?:Must)?Compile\([^\n]{1,200}\))\s*(?:\/\/.*)?$/;
const RUST_LET_REGEX_DECL_RE =
  /^\s*let\s+(?:mut\s+)?([A-Za-z_]\w{0,48})(?:\s*:\s*[^=\n]{1,36})?\s*=/;
const LOOP_BOUND_RE =
  /\bfor\s*\(\s*(?:let|const|var|int|size_t)?\s*[A-Za-z_]\w*\s*=\s*-?\d+\s*;\s*[A-Za-z_]\w*\s*(?:<=?|>=?)\s*[^;]{1,40};\s*[^)]{1,24}\)/g;
const GO_LOOP_BOUND_RE =
  /\bfor\s+[A-Za-z_]\w*\s*:=\s*-?\d+\s*;\s*[A-Za-z_]\w*\s*(?:<=?|>=?)\s*[^;]{1,40};\s*[^{]{1,24}/g;
const PY_RANGE_BOUND_RE =
  /\bfor\s+[A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)?\s+in\s+(?:(?:enumerate|reversed)\(\s*)?range\([^)\n]{1,48}\)\)?/g;
const RUST_FOR_IN_RE = /\bfor\s+(?:[A-Za-z_]\w*|\([^)\n]{1,48}\))\s+in\s+/g;
const RUST_REGEX_DECL_RE =
  /^\s*(?:pub(?:\([^)\n]{1,16}\))?\s+)?static\s+(?:ref\s+)?([A-Za-z_]\w{0,48})\s*:\s*(?:(?:std|core)::sync::|once_cell::sync::)?(?:LazyLock|OnceLock|Lazy|Regex)(?:<[^>\n]{1,48}>)?\s*=/;
const RUST_REGEX_NEW_RE = /(?:regex::)?Regex::new\(/;
const RUST_ABORT_KW_RE = /^\s*(?:pub\b|static\b|fn\b|const\b|let\b)/;
// Item keywords that can never appear inside `#[cfg(...)]`: an unterminated split attribute stops buffering here.
const RUST_CFG_ABORT_RE = /^\s*(?:pub\b|static\b|fn\b|const\b|let\b|struct\b|enum\b|impl\b|trait\b|mod\b|use\b|type\b|union\b|unsafe\b|async\b|extern\b|macro_rules!|#\s*\[)/;
const RUST_DIFF_HDR_RE = /^(?:diff --git |@@ |--- |\+\+\+ )/;
const RUST_DIFF_HUNK_HDR_RE = /^(?:diff --git |@@ )/;
const RUST_DIFF_META_RE = /^(?:index |Binary files |new file mode |deleted file mode |old mode |new mode |similarity index |dissimilarity index |rename from |rename to |copy from |copy to )/;
const RUST_CFG_HEAD_RE = /^\s*#\[\s*cfg\s*\(/;
const RUST_TEST_ATTR_RE = /^\s*#\[\s*(?:[\w:]+::)?test\b/;
const RUST_SYMBOL_RE =
  /^ {0,4}(?:pub(?:\([^)\n]{1,24}\))?\s+)?(?:(?:async|unsafe|const)\s+)*(fn|struct|enum|trait|type)\s+([A-Za-z_]\w{0,64})\b/;
const RUST_IMPL_HEAD_RE = /^ {0,4}(?:unsafe\s+)?impl\b/;
const RUST_SYMBOL_KINDS = ["fn", "struct", "enum", "trait", "type", "impl"];

const PRECISION_PATTERNS = [
  /\b[A-Z][A-Z0-9_]{2,}=[A-Za-z0-9_.:/+@~-]{1,64}/g,
  /\b[A-Za-z][A-Za-z0-9_]{2,}=[A-Za-z0-9_.:/+@~-]{1,64}/g,
  /\bhttps?:\/\/[^\s)"'`<>]+/g,
  /\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b/g,
  /\b(?=[0-9a-f]*\d)[0-9a-f]{7,40}\b/g,
  /\bv?\d+\.\d+(?:\.\d+)?(?:[-+][\w.]+)?\b/g,
  /(?:^|[^\w-])(--[A-Za-z][\w-]{1,36})/g
];

function stripTrailingCommentQuoteAware(val, { allowSlash = true, allowHash = false } = {}) {
  let quote = "";
  let escaped = false;
  for (let i = 0; i < val.length; i++) {
    const ch = val[i];
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (ch === "\\" && quote !== "`") { escaped = true; continue; }
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if (allowSlash && ch === "/" && val[i + 1] === "/" && i > 0 && /\s/.test(val[i - 1]) && !val.startsWith("/")) {
      return val.slice(0, i).trim();
    }
    if (allowHash && ch === "#" && (i === 0 || /\s/.test(val[i - 1]))) {
      return val.slice(0, i).trim();
    }
  }
  return val.trim();
}

const HASH_COMMENT_ONLY_RE =
  /(?:\.(?:py|pyi|pyw|pyx|pxd|rb|sh|bash|zsh|ya?ml|toml|mk|nim|pl|ps1|r|coffee)|(?:^|[\\/])(?:Makefile|GNUmakefile|Dockerfile|Justfile))$/i;
const SLASH_COMMENT_ONLY_RE =
  /\.(?:[cm]?[jt]sx?|go|rs|java|c|h|cc|cpp|cxx|hpp|cs|kt|kts|swift|scala|dart|zig|v)$/i;

function cleanSingleLineBinding(val, { allowSlash = true, allowHash = false } = {}) {
  let s = stripTrailingCommentQuoteAware(String(val || "").trim(), { allowSlash, allowHash });
  if (s.endsWith(";")) s = s.slice(0, -1).trim();
  return s;
}

const GO_DURATION_OR_IOTA_RE = /\b(?:iota|time\.(?:Nanosecond|Microsecond|Millisecond|Second|Minute|Hour))\b/g;

function isSimpleBindingExpr(expr) {
  if (!expr || expr.length > 150) return false;
  // Normalize TypeScript `as const` suffix for validation while retaining original verbatim expr
  const core = expr.replace(/\s+as\s+const$/, "").trim();
  if (!core) return false;
  // Keep numeric/math/bitwise expressions, regexes, booleans, short strings, Go iota/duration, simple literals
  if (/^\/.*\/[dgimsuvy]*$/.test(core)) return true;
  if (/^(?:true|false|null|undefined|True|False|None)$/.test(core)) return true;
  if (/^-?(?:0[xXoObB][0-9a-fA-F_]+|\d[\d_.]*(?:[eE][+-]?\d+)?)(?:[uUiIfF]\d{1,3}|n)?$/.test(core)) return true;
  const goNorm = core.replace(GO_DURATION_OR_IOTA_RE, "1").replace(/\b(\d[\d_]*|0[xXoObB][0-9a-fA-F_]+)[uUiIfF](?:8|16|32|64|128|size)\b/g, "$1");
  const hasGoDurOrIota = goNorm !== core;
  if (
    (/\d/.test(goNorm) || hasGoDurOrIota) &&
    /^[0-9a-fA-FxXoObBeE._*+\-/()%&|^~<> ]{1,120}$/.test(goNorm) &&
    !/[a-fA-F]{2,}/.test(goNorm.replace(/0[xX][0-9a-fA-F_]+/g, ""))
  ) return true;
  if (/^["'`][^"'`]{0,80}["'`]$/.test(core)) return true;
  if (/^(?:Math\.|Number\.|BigInt\(|new RegExp\()/.test(core) && core.length <= 120) return true;
  return false;
}

function decodeGitQuotedPath(rawPath) {
  if (!rawPath.startsWith('"') || !rawPath.endsWith('"') || rawPath.length < 2) return rawPath;
  const inner = rawPath.slice(1, -1);
  const bytes = [];
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === "\\" && i + 1 < inner.length) {
      const next = inner[++i];
      if (next >= "0" && next <= "7" && i + 2 < inner.length && /^[0-7]{2}$/.test(inner.slice(i + 1, i + 3))) {
        bytes.push(parseInt(next + inner.slice(i + 1, i + 3), 8) & 0xff);
        i += 2;
      } else {
        const escMap = { a: 7, b: 8, f: 12, n: 10, r: 13, t: 9, v: 11, '"': 34, "\\": 92 };
        if (Object.prototype.hasOwnProperty.call(escMap, next)) bytes.push(escMap[next]);
        else bytes.push(...Buffer.from(next, "utf8"));
      }
    } else {
      bytes.push(...Buffer.from(ch, "utf8"));
    }
  }
  return Buffer.from(bytes).toString("utf8");
}

function parseDiffHeaderFilePath(rawLine, headerPrefix, stripDirPrefix) {
  if (!rawLine.startsWith(headerPrefix)) return null;
  const rest = rawLine.slice(headerPrefix.length).replace(/\t.*$/, "");
  const decoded = decodeGitQuotedPath(rest);
  if (!decoded || decoded === "/dev/null") return null;
  return decoded.startsWith(stripDirPrefix) ? decoded.slice(stripDirPrefix.length) : decoded;
}

function createRustScanState() {
  return { rustBlockCommentDepth: 0, rawStringHashes: -1, inStr: false, inCfgTest: false, pendingCfgTest: false, cfgTestBraceDepth: 0, cfgAttrBuf: null, cfgAttrDepth: 0, cfgAttrLines: 0, cfgAttrOverflow: false };
}

function cloneRustScanState(s) {
  return { ...s };
}

function isRustIdentChar(ch) {
  if (!ch) return false;
  const c = ch.charCodeAt(0);
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
}

function stripRustComments(line, state) {
  let keep = "", blank = "", i = 0;
  const n = line.length;
  while (i < n) {
    const cp = line.codePointAt(i);
    const step = cp > 0xffff ? 2 : 1;
    const ch = line.slice(i, i + step);
    const sp = " ".repeat(step);
    if (state.rustBlockCommentDepth > 0) {
      if (ch === "/" && line[i + 1] === "*") { state.rustBlockCommentDepth++; keep += "  "; blank += "  "; i += 2; continue; }
      if (ch === "*" && line[i + 1] === "/") { state.rustBlockCommentDepth--; keep += "  "; blank += "  "; i += 2; continue; }
      keep += sp; blank += sp; i += step; continue;
    }
    if (state.rawStringHashes >= 0) {
      if (ch === '"') {
        let h = 0;
        while (h < state.rawStringHashes && line[i + 1 + h] === "#") h++;
        if (h === state.rawStringHashes) {
          const close = '"' + "#".repeat(h);
          keep += close; blank += close; state.rawStringHashes = -1; i += 1 + h; continue;
        }
      }
      keep += ch; blank += sp; i += step; continue;
    }
    if (state.inStr) {
      if (ch === "\\" && i + 1 < n) {
        const ncp = line.codePointAt(i + 1);
        const nstep = ncp > 0xffff ? 2 : 1;
        keep += line.slice(i, i + 1 + nstep); blank += " ".repeat(1 + nstep); i += 1 + nstep; continue;
      }
      if (ch === '"') { keep += '"'; blank += '"'; state.inStr = false; i += 1; continue; }
      keep += ch; blank += sp; i += step; continue;
    }
    if (ch === "/" && line[i + 1] === "/") { const pad = " ".repeat(n - i); keep += pad; blank += pad; break; }
    if (ch === "/" && line[i + 1] === "*") { state.rustBlockCommentDepth = 1; keep += "  "; blank += "  "; i += 2; continue; }
    if (ch === "r") {
      const prev1 = i > 0 ? line[i - 1] : "", prev2 = i > 1 ? line[i - 2] : "";
      if (!isRustIdentChar(prev1) || ((prev1 === "b" || prev1 === "c") && !isRustIdentChar(prev2))) {
        let h = 0;
        while (line[i + 1 + h] === "#") h++;
        if (line[i + 1 + h] === '"') {
          const open = "r" + "#".repeat(h) + '"';
          keep += open; blank += open; state.rawStringHashes = h; i += 2 + h; continue;
        }
      }
    }
    if (ch === '"') { keep += '"'; blank += '"'; state.inStr = true; i += 1; continue; }
    if (ch === "'") {
      const escM = /^'\\(?:[nrt0\\'"]|x[0-9a-fA-F]{2}|u\{[0-9a-fA-F_]{1,6}\})'/.exec(line.slice(i));
      if (escM) { keep += escM[0]; blank += "'" + " ".repeat(escM[0].length - 2) + "'"; i += escM[0].length; continue; }
      if (i + 1 < n) {
        const ccp = line.codePointAt(i + 1);
        const cstep = ccp > 0xffff ? 2 : 1;
        if (ccp !== 0x5c && line[i + 1 + cstep] === "'") {
          keep += line.slice(i, i + 2 + cstep); blank += "'" + " ".repeat(cstep) + "'"; i += 2 + cstep; continue;
        }
      }
    }
    keep += ch; blank += ch; i += step;
  }
  return { codeKeep: keep, codeBlank: blank };
}

function isCfgTestAttr(codeBlank) {
  const hm = RUST_CFG_HEAD_RE.exec(codeBlank);
  if (!hm) return false;
  let depth = 1, i = hm[0].length;
  for (; i < codeBlank.length && depth > 0; i++) {
    if (codeBlank[i] === "(") depth++;
    else if (codeBlank[i] === ")") depth--;
  }
  if (depth !== 0) return false;
  const src = codeBlank.slice(hm[0].length, i - 1);
  let p = 0;
  const skip = () => { while (p < src.length && /[\s,]/.test(src[p])) p++; };
  const evalExpr = () => {
    skip();
    const m = /^([A-Za-z_]\w*)/.exec(src.slice(p));
    if (!m) return 2;
    p += m[0].length; skip();
    if (src[p] === "(") {
      p++;
      const args = [];
      while (p < src.length && src[p] !== ")") {
        const before = p;
        args.push(evalExpr());
        skip();
        if (p === before) p++;
      }
      if (src[p] === ")") p++;
      if (m[1] === "not") return args.length === 1 ? (args[0] === 1 ? 0 : args[0] === 0 ? 1 : 2) : 2;
      if (m[1] === "all") return args.includes(0) ? 0 : args.includes(2) ? 2 : 1;
      if (m[1] === "any") return args.includes(1) ? 1 : args.includes(2) ? 2 : 0;
      return 2;
    }
    if (src[p] === "=") {
      p++; skip();
      if (src[p] === '"') {
        p++;
        while (p < src.length && src[p] !== '"') { if (src[p] === "\\" && p + 1 < src.length) p += 2; else p++; }
        if (src[p] === '"') p++;
      } else while (p < src.length && src[p] !== "," && src[p] !== ")") p++;
      return 2;
    }
    return m[1] === "test" ? 0 : 2;
  };
  return evalExpr() === 0;
}

const RUST_CFG_ATTR_MAX_BYTES = 512;
const RUST_CFG_ATTR_MAX_LINES = 16;

// Advance `#[cfg(` paren depth across `text`; returns the index of the closing paren or -1.
function scanCfgAttrParens(text, state) {
  for (let k = 0; k < text.length; k++) {
    const ch = text[k];
    if (ch === "(") state.cfgAttrDepth++;
    else if (ch === ")" && --state.cfgAttrDepth === 0) return k;
  }
  return -1;
}

function clearCfgAttrBuffer(state) {
  state.cfgAttrBuf = null; state.cfgAttrDepth = 0; state.cfgAttrLines = 0; state.cfgAttrOverflow = false;
}

function appendCfgAttrText(state, text) {
  const t = text.trim();
  if (!t) return;
  const joined = state.cfgAttrBuf ? `${state.cfgAttrBuf} ${t}` : t;
  if (joined.length > RUST_CFG_ATTR_MAX_BYTES) state.cfgAttrOverflow = true;
  else state.cfgAttrBuf = joined;
}

function updateRustCfgTestState(codeBlank, state) {
  if (!codeBlank.trim()) return state.inCfgTest || state.cfgAttrBuf !== null;
  let suppress = state.inCfgTest || state.pendingCfgTest;
  let scanLine = codeBlank;
  if (state.cfgAttrBuf !== null && (state.cfgAttrLines >= RUST_CFG_ATTR_MAX_LINES || RUST_CFG_ABORT_RE.test(codeBlank))) {
    // Malformed or runaway split attribute: stop buffering and treat it as a non-test attribute.
    clearCfgAttrBuffer(state);
  }
  if (state.cfgAttrBuf !== null) {
    // Continuation of a split `#[cfg(` attribute whose head was buffered on an earlier line.
    state.cfgAttrLines++;
    const end = scanCfgAttrParens(codeBlank, state);
    appendCfgAttrText(state, end >= 0 ? codeBlank.slice(0, end + 1) : codeBlank);
    if (end < 0) return true;
    const isTest = !state.cfgAttrOverflow && isCfgTestAttr(state.cfgAttrBuf);
    clearCfgAttrBuffer(state);
    if (isTest) { state.pendingCfgTest = true; suppress = true; }
    scanLine = codeBlank.slice(end + 1).replace(/^\s*\]/, "");
  }
  // Scan one or more leading `#[cfg(...)]` / `#[test]` attributes on `scanLine` (including after a closing `)]`).
  while (true) {
    if (RUST_CFG_HEAD_RE.test(scanLine)) {
      const hm = RUST_CFG_HEAD_RE.exec(scanLine);
      state.cfgAttrDepth = 1;
      const end = scanCfgAttrParens(scanLine.slice(hm[0].length), state);
      if (end < 0) {
        // Head of a split attribute: `#[cfg(` with the closing paren on a later line.
        state.cfgAttrBuf = ""; state.cfgAttrLines = 0; state.cfgAttrOverflow = false;
        appendCfgAttrText(state, scanLine);
        return true;
      }
      state.cfgAttrDepth = 0;
      const attrSpan = scanLine.slice(0, hm[0].length + end + 1);
      if (isCfgTestAttr(attrSpan)) { state.pendingCfgTest = true; suppress = true; }
      scanLine = scanLine.slice(hm[0].length + end + 1).replace(/^\s*\]/, "");
      continue;
    }
    if (RUST_TEST_ATTR_RE.test(scanLine)) {
      state.pendingCfgTest = true;
      suppress = true;
    }
    break;
  }
  let pd = 0, bd = 0;
  for (let i = 0; i < scanLine.length; i++) {
    const ch = scanLine[i];
    if (ch === "(") pd++;
    else if (ch === ")") { if (pd > 0) pd--; }
    else if (ch === "[") bd++;
    else if (ch === "]") { if (bd > 0) bd--; }
    else if (ch === "{") {
      if (state.pendingCfgTest && !state.inCfgTest) {
        state.inCfgTest = true; state.pendingCfgTest = false; state.cfgTestBraceDepth = 1; suppress = true;
      } else if (state.inCfgTest) state.cfgTestBraceDepth++;
    } else if (ch === "}") {
      if (state.inCfgTest) {
        state.cfgTestBraceDepth--;
        if (state.cfgTestBraceDepth <= 0) { state.inCfgTest = false; state.cfgTestBraceDepth = 0; }
      }
    } else if (ch === ";" && state.pendingCfgTest && !state.inCfgTest && pd === 0 && bd === 0) {
      state.pendingCfgTest = false;
    }
  }
  return suppress;
}

function collapseRustRegexJoins(raw) {
  const st = { rustBlockCommentDepth: 0, rawStringHashes: -1, inStr: false };
  let out = "", i = 0;
  const n = raw.length;
  while (i < n) {
    const cp = raw.codePointAt(i);
    const step = cp > 0xffff ? 2 : 1;
    const ch = raw.slice(i, i + step);
    const inCode = st.rustBlockCommentDepth === 0 && st.rawStringHashes < 0 && !st.inStr;
    if (inCode && (ch === " " || ch === "\t")) {
      while (i < n && (raw[i] === " " || raw[i] === "\t")) i++;
      const prev = out[out.length - 1] || "", next = raw[i] || "";
      if (prev === "," && next === ")") { out = out.slice(0, -1); continue; }
      if (prev === "(" || next === ")" || (prev === ")" && next === ".") || next === ",") continue;
      if (prev !== "" && next !== "" && !out.endsWith(" ")) out += " ";
      continue;
    }
    if (st.rustBlockCommentDepth > 0) {
      if (ch === "/" && raw[i + 1] === "*") { st.rustBlockCommentDepth++; i += 2; continue; }
      if (ch === "*" && raw[i + 1] === "/") { st.rustBlockCommentDepth--; i += 2; continue; }
      i += step; continue;
    }
    if (st.rawStringHashes >= 0) {
      if (ch === '"') {
        let h = 0;
        while (h < st.rawStringHashes && raw[i + 1 + h] === "#") h++;
        if (h === st.rawStringHashes) { out += raw.slice(i, i + 1 + h); st.rawStringHashes = -1; i += 1 + h; continue; }
      }
      out += ch; i += step; continue;
    }
    if (st.inStr) {
      if (ch === "\\" && i + 1 < n) {
        const ncp = raw.codePointAt(i + 1);
        const nstep = ncp > 0xffff ? 2 : 1;
        out += raw.slice(i, i + 1 + nstep); i += 1 + nstep; continue;
      }
      if (ch === '"') st.inStr = false;
      out += ch; i += step; continue;
    }
    if (ch === "/" && raw[i + 1] === "/") break;
    if (ch === "/" && raw[i + 1] === "*") { st.rustBlockCommentDepth = 1; i += 2; continue; }
    if (ch === "r") {
      const p1 = i > 0 ? raw[i - 1] : "", p2 = i > 1 ? raw[i - 2] : "";
      if (!isRustIdentChar(p1) || ((p1 === "b" || p1 === "c") && !isRustIdentChar(p2))) {
        let h = 0; while (raw[i + 1 + h] === "#") h++;
        if (raw[i + 1 + h] === '"') { out += raw.slice(i, i + 2 + h); st.rawStringHashes = h; i += 2 + h; continue; }
      }
    }
    if (ch === '"') { st.inStr = true; out += ch; i += 1; continue; }
    if (ch === "'") {
      const escM = /^'\\(?:[nrt0\\'"]|x[0-9a-fA-F]{2}|u\{[0-9a-fA-F_]{1,6}\})'/.exec(raw.slice(i));
      if (escM) { out += escM[0]; i += escM[0].length; continue; }
      if (i + 1 < n) {
        const ccp = raw.codePointAt(i + 1);
        const cstep = ccp > 0xffff ? 2 : 1;
        if (ccp !== 0x5c && raw[i + 1 + cstep] === "'") { out += raw.slice(i, i + 2 + cstep); i += 2 + cstep; continue; }
      }
    }
    if (inCode && ch === ")") out = out.replace(/(?:\s*,\s*|\s+)$/, "");
    out += ch; i += step;
  }
  return out.trim();
}

function truncateUtf8CodePoints(str, maxCp = 480, maxBytes = 512, suffix = "... <truncated>") {
  let cpTotal = 0;
  for (const _ of str) cpTotal++;
  if (cpTotal <= maxCp && Buffer.byteLength(str, "utf8") <= maxBytes) return str;
  const byteBudget = Math.max(0, maxBytes - Buffer.byteLength(suffix, "utf8"));
  let out = "", cpCount = 0, byteCount = 0;
  for (const ch of str) {
    const cb = Buffer.byteLength(ch, "utf8");
    if (cpCount + 1 > maxCp || byteCount + cb > byteBudget) return out + suffix;
    out += ch; cpCount++; byteCount += cb;
  }
  return out;
}

function extractRustImplName(codeBlank) {
  const hm = RUST_IMPL_HEAD_RE.exec(codeBlank);
  if (!hm) return null;
  let i = hm[0].length;
  const skipWs = () => { while (i < codeBlank.length && /\s/.test(codeBlank[i])) i++; };
  const skipAngles = () => {
    if (codeBlank[i] !== "<") return;
    let d = 1; i++;
    while (i < codeBlank.length && d > 0) {
      if (codeBlank[i] === "<") d++;
      else if (codeBlank[i] === ">" && codeBlank[i - 1] !== "-") d--;
      i++;
    }
  };
  skipWs(); skipAngles(); skipWs();
  let scan = i, d = 0, forIdx = -1;
  while (scan < codeBlank.length) {
    const ch = codeBlank[scan];
    if (ch === "<") d++;
    else if (ch === ">" && codeBlank[scan - 1] !== "-") { if (d > 0) d--; }
    else if (d === 0 && (ch === "{" || ch === ";")) break;
    else if (d === 0 && codeBlank.startsWith("where", scan) && !isRustIdentChar(codeBlank[scan - 1]) && !isRustIdentChar(codeBlank[scan + 5])) break;
    else if (d === 0 && codeBlank.startsWith("for", scan) && !isRustIdentChar(codeBlank[scan - 1]) && !isRustIdentChar(codeBlank[scan + 3])) {
      forIdx = scan + 3; break;
    }
    scan++;
  }
  i = forIdx >= 0 ? forIdx : i;
  skipWs();
  while (codeBlank[i] === "&") {
    const refM = /^&(?:'[A-Za-z_]\w*\s+)?(?:mut\s+)?/.exec(codeBlank.slice(i));
    if (!refM) break;
    i += refM[0].length; skipWs();
  }
  if (/^(?:dyn|fn|unsafe|extern)(?:[\s(<"]|$)/.test(codeBlank.slice(i))) return null;
  const pathM = /^(?:::)?([A-Za-z_]\w{0,64}(?:::[A-Za-z_]\w{0,64})*)/.exec(codeBlank.slice(i));
  if (!pathM) return null;
  const segs = pathM[1].split("::");
  return segs[segs.length - 1];
}

// Odd trailing backslash inside a non-raw Rust string starts a line continuation (`\<newline>[ \t]*`).
function endsWithOddBackslash(text) {
  const m = /\\+$/.exec(text);
  return Boolean(m && m[0].length % 2 === 1);
}

function extractRustRegexCall(lines, startIdx, { isDiff, inDiffHunk = false, sideFilter, initState, startCodeBlank, startCodeKeep, declPrefixLen, singleLine = false }) {
  const st = { rustBlockCommentDepth: initState.rustBlockCommentDepth, rawStringHashes: initState.rawStringHashes, inStr: initState.inStr };
  const acceptLine = (idx) => {
    if (singleLine && idx > startIdx) return { stop: true };
    const raw = lines[idx];
    if (raw === undefined || raw.length > 1024) return { stop: true };
    if (isDiff) {
      if ((inDiffHunk ? RUST_DIFF_HUNK_HDR_RE : RUST_DIFF_HDR_RE).test(raw)) return { stop: true };
      if (raw.startsWith("\\ ")) return { skip: true };
      const ch = raw[0];
      if (ch === "+" || ch === "-") {
        if (sideFilter && ch !== sideFilter) return { skip: true };
        return { text: raw.slice(1) };
      }
      if (ch === " " || raw === "") return { text: raw === "" ? "" : raw.slice(1) };
      return { stop: true };
    }
    return { text: raw };
  };
  let braceDepth = 0, nonEmpty = 0, callLine = -1, callStart = -1, callOpenEnd = -1, firstKeep = "", firstBlank = "";
  for (let i = startIdx; i < lines.length; i++) {
    let ck, cb;
    if (i === startIdx) { ck = startCodeKeep; cb = startCodeBlank; }
    else {
      const acc = acceptLine(i);
      if (acc.stop) return null;
      if (acc.skip) continue;
      const stripped = stripRustComments(acc.text, st);
      ck = stripped.codeKeep; cb = stripped.codeBlank;
    }
    if (!cb.trim()) continue;
    nonEmpty++;
    if (i > startIdx && nonEmpty > 6) return null;
    const m = RUST_REGEX_NEW_RE.exec(cb);
    if (i === startIdx && m && m.index < declPrefixLen) return null;
    const abortSpan = i === startIdx ? (m ? cb.slice(declPrefixLen, m.index) : cb.slice(declPrefixLen)) : (m ? cb.slice(0, m.index) : cb);
    if (abortSpan.includes(";")) return null;
    if (i > startIdx && RUST_ABORT_KW_RE.test(abortSpan)) return null;
    for (let k = 0; k < abortSpan.length; k++) {
      if (abortSpan[k] === "{") braceDepth++;
      else if (abortSpan[k] === "}") { braceDepth--; if (braceDepth <= 0) return null; }
    }
    if (m) { callLine = i; callStart = m.index; callOpenEnd = m.index + m[0].length; firstKeep = ck; firstBlank = cb; break; }
  }
  if (callLine < 0) return null;
  let parenDepth = 1, body = firstKeep.slice(callStart, callOpenEnd), bodyNonEmpty = 0, closeLine = -1, closeIdx = -1, lastKeep = "", lastBlank = "", strCont = false;
  for (let i = callLine; i < lines.length && body.length <= 2048; i++) {
    let ck, cb, from, inStrBefore = false, rawBefore = false;
    if (i === callLine) { ck = firstKeep; cb = firstBlank; from = callOpenEnd; }
    else {
      const acc = acceptLine(i);
      if (acc.stop) return null;
      if (acc.skip) continue;
      inStrBefore = st.rawStringHashes >= 0 || st.inStr;
      rawBefore = st.rawStringHashes >= 0;
      const stripped = stripRustComments(acc.text, st);
      ck = stripped.codeKeep; cb = stripped.codeBlank; from = 0;
    }
    if (i > callLine && !cb.trim() && !inStrBefore) continue;
    bodyNonEmpty++;
    if (bodyNonEmpty > 10) return null;
    if (i > callLine) {
      if (inStrBefore) {
        if (!rawBefore && (strCont || endsWithOddBackslash(body))) {
          if (!strCont) body = body.slice(0, -1);
          strCont = true;
          while (from < ck.length && (ck[from] === " " || ck[from] === "\t") && cb[from] === " ") from++;
          if (from < ck.length) strCont = false;
        } else {
          body += "\\n";
        }
      } else {
        strCont = false;
        body += " ";
      }
    }
    let found = -1;
    for (let k = from; k < cb.length; k++) {
      if (cb[k] === "(") parenDepth++;
      else if (cb[k] === ")") { parenDepth--; if (parenDepth === 0) { found = k; break; } }
    }
    if (found >= 0) { body += ck.slice(from, found + 1); closeLine = i; closeIdx = found; lastKeep = ck; lastBlank = cb; break; }
    body += ck.slice(from);
  }
  if (closeLine < 0) return null;
  let tailStart = closeIdx + 1, tailLine = closeLine, tailKeep = lastKeep, tailBlank = lastBlank;
  if (!tailBlank.slice(tailStart).trim() && !singleLine) {
    for (let j = closeLine + 1; j < lines.length; j++) {
      const acc = acceptLine(j);
      if (acc.stop) break;
      if (acc.skip) continue;
      const stripped = stripRustComments(acc.text, st);
      if (!stripped.codeBlank.trim()) continue;
      tailLine = j; tailStart = 0; tailKeep = stripped.codeKeep; tailBlank = stripped.codeBlank; break;
    }
  }
  const tailM = /^\s*\.(unwrap\(\)|expect\()/.exec(tailBlank.slice(tailStart));
  if (tailM) {
    if (tailM[1] === "unwrap()") body += ".unwrap()";
    else {
      let ed = 1, eStart = tailStart + tailM.index + tailM[0].length, eText = ".expect(", eLines = 0, eCont = false;
      outer: for (let j = tailLine; j < lines.length && eText.length <= 256; j++) {
        let ck, cb, from, inStrBefore = false, rawBefore = false;
        if (j === tailLine) { ck = tailKeep; cb = tailBlank; from = eStart; }
        else {
          const acc = acceptLine(j);
          if (acc.stop) break;
          if (acc.skip) continue;
          inStrBefore = st.rawStringHashes >= 0 || st.inStr;
          rawBefore = st.rawStringHashes >= 0;
          const stripped = stripRustComments(acc.text, st);
          ck = stripped.codeKeep; cb = stripped.codeBlank; from = 0;
        }
        if (j > tailLine && !cb.trim() && !inStrBefore) continue;
        if (++eLines > 4) break;
        if (j > tailLine) {
          if (inStrBefore) {
            if (!rawBefore && (eCont || endsWithOddBackslash(eText))) {
              if (!eCont) eText = eText.slice(0, -1);
              eCont = true;
              while (from < ck.length && (ck[from] === " " || ck[from] === "\t") && cb[from] === " ") from++;
              if (from < ck.length) eCont = false;
            } else {
              eText += "\\n";
            }
          } else {
            eCont = false;
            eText += " ";
          }
        }
        for (let k = from; k < cb.length; k++) {
          if (cb[k] === "(") ed++;
          else if (cb[k] === ")") { ed--; if (ed === 0) { eText += ck.slice(from, k + 1); body += eText; break outer; } }
        }
        eText += ck.slice(from);
      }
    }
  }
  return truncateUtf8CodePoints(collapseRustRegexJoins(body), 480, 512);
}

function extractRustRangeBound(codeBlank, codeKeep, afterInIdx) {
  let parenDepth = 0, bracketDepth = 0, sawTopRange = false, sawAnyRange = false, end = codeBlank.length;
  for (let i = afterInIdx; i < codeBlank.length; i++) {
    const ch = codeBlank[i];
    if (ch === "(") parenDepth++;
    else if (ch === ")") { if (parenDepth === 0) { end = i; break; } parenDepth--; }
    else if (ch === "[") bracketDepth++;
    else if (ch === "]") { if (bracketDepth === 0) { end = i; break; } bracketDepth--; }
    else if ((ch === "{" || ch === ";") && parenDepth === 0 && bracketDepth === 0) { end = i; break; }
    else if (ch === "." && codeBlank[i + 1] === ".") {
      sawAnyRange = true;
      if (bracketDepth === 0) sawTopRange = true;
      i += codeBlank[i + 2] === "=" ? 2 : 1;
    }
  }
  if (!sawAnyRange || !sawTopRange || parenDepth !== 0 || bracketDepth !== 0) return null;
  if (codeBlank.slice(afterInIdx, end).includes(".drain(")) return null;
  return codeKeep.slice(afterInIdx, end).trim().replace(/\s+/g, " ");
}

// Keep the tail of an over-long path (`...<tail>~<4 hex of full label>`) so distinct files that
// share a basename stay distinguishable in [SYMBOLS]. Code-point safe; result is <= maxBytes.
function clampSymbolLabel(label, maxBytes) {
  if (Buffer.byteLength(label, "utf8") <= maxBytes) return label;
  const tag = `~${crypto.createHash("sha1").update(label).digest("hex").slice(0, 4)}`;
  const budget = Math.max(0, maxBytes - 3 - tag.length);
  const cps = [...label];
  let tail = "", used = 0;
  for (let i = cps.length - 1; i >= 0; i--) {
    const cb = Buffer.byteLength(cps[i], "utf8");
    if (used + cb > budget) break;
    tail = cps[i] + tail;
    used += cb;
  }
  return `...${tail}${tag}`;
}

// Default factsheet budget ceiling: 45 KiB - 1 (leaves 1 B for the trailing "\n" written to
// factsheet.txt so unbounded read_file stays <= MAX_FULL_FILE_BYTES = 45 * 1024).
const PX_FACTSHEET_DEFAULT_MAX_BYTES = 45 * 1024 - 1;

// `pack --json` embeds the factsheet inline; clamp that field to the historical 6,144 B (keeping
// JSON stdout at baseline size and well under 45 KiB) and point to factsheet.txt for the rest.
export const PX_JSON_FACTSHEET_MAX_BYTES = 6144;
export function clampFactsheetForJson(text, factsheetPath, maxBytes = PX_JSON_FACTSHEET_MAX_BYTES) {
  const full = String(text || "");
  const bytes = Buffer.byteLength(full, "utf8");
  if (bytes <= maxBytes) return { factsheet: full, factsheetBytes: bytes, factsheetTruncated: false };
  const fsLines = full.split("\n").length;
  const sliceHint = fsLines > 800 ? `; ${fsLines} lines, read in <=800-line slices` : "";
  const note = `\n... (clamped; full factsheet at ${factsheetPath || "factsheet.txt"}${sliceHint})`;
  const noteBytes = Buffer.byteLength(note, "utf8");
  if (noteBytes >= maxBytes) {
    const trimmed = Buffer.from(note, "utf8").subarray(0, Math.max(0, maxBytes)).toString("utf8").replace(/\uFFFD+$/, "");
    return { factsheet: trimmed, factsheetBytes: bytes, factsheetTruncated: true };
  }
  const head = Buffer.from(full, "utf8").subarray(0, maxBytes - noteBytes).toString("utf8").replace(/\uFFFD+$/, "");
  return { factsheet: head + note, factsheetBytes: bytes, factsheetTruncated: true };
}

function formatRustSymbolChunks(fileLabel, prefix, byKind, maxLineBytes = 240) {
  const flat = [];
  for (const kind of RUST_SYMBOL_KINDS) {
    const names = byKind.get(kind);
    if (!names || !names.length) continue;
    for (const name of names) flat.push({ kind, name });
  }
  if (!flat.length) return [];
  const renderItems = (slice) => {
    const parts = [];
    let curKind = "", curNames = [];
    for (const it of slice) {
      if (it.kind !== curKind) {
        if (curKind) parts.push(`${prefix}${curKind} ${curNames.join(", ")}`);
        curKind = it.kind; curNames = [it.name];
      } else curNames.push(it.name);
    }
    if (curKind) parts.push(`${prefix}${curKind} ${curNames.join(", ")}`);
    return parts.join("; ");
  };
  const full = `${fileLabel}: ${renderItems(flat)}`;
  if (Buffer.byteLength(full, "utf8") <= maxLineBytes) return [full];
  // Chunked lines are `<label> (i/N): <items>`; clamp the label inside the digits loop so even
  // 3+ digit chunk counts (`(100/120): `) stay <= maxLineBytes.
  // reduce, not Math.max(...spread): a generated file can keep >125k symbols and overflow the call stack.
  const maxItemBytes = flat.reduce((m, it) => Math.max(m, Buffer.byteLength(renderItems([it]), "utf8")), 0);
  let digits = 1, dispLabel = fileLabel, chunks = [];
  for (let pass = 0; pass < 4; pass++) {
    const tagWidth = Buffer.byteLength(` (${"9".repeat(digits)}/${"9".repeat(digits)}): `, "utf8");
    const labelBudget = maxLineBytes - tagWidth - maxItemBytes;
    dispLabel = clampSymbolLabel(fileLabel, Math.max(24, labelBudget));
    const reserve = Buffer.byteLength(dispLabel, "utf8") + tagWidth;
    chunks = [];
    let cur = [];
    for (const it of flat) {
      const next = [...cur, it];
      if (cur.length > 0 && reserve + Buffer.byteLength(renderItems(next), "utf8") > maxLineBytes) {
        chunks.push(cur); cur = [it];
      } else cur = next;
    }
    if (cur.length > 0) chunks.push(cur);
    if (String(chunks.length).length <= digits) break;
    digits = String(chunks.length).length;
  }
  return chunks.map((c, idx) => `${dispLabel} (${idx + 1}/${chunks.length}): ${renderItems(c)}`);
}

export function buildCodeFactsheet(entries, options = {}) {
  const sourceBytes = entries.reduce((acc, e) => acc + Buffer.byteLength(e.content || "", "utf8"), 0);
  // Default budget scales at 5.5% of sourceBytes up to 45 KiB - 1 (leaving room for the trailing "\n"
  // written to factsheet.txt so unbounded read_file stays <= MAX_FULL_FILE_BYTES = 45 * 1024).
  // Explicit options.maxBytes still caps below that for callers/tests; inline CLI output clamps separately.
  const maxBytes = Math.max(
    1024,
    Math.min(
      Number(options.maxBytes) > 0 ? Number(options.maxBytes) : PX_FACTSHEET_DEFAULT_MAX_BYTES,
      Math.max(2048, Math.floor(sourceBytes * 0.055))
    )
  );
  const unicodeLines = Array.isArray(options.unicodeSpillover) ? options.unicodeSpillover : [];

  const constants = [];
  const regexes = [];
  const bounds = [];
  const symbolGroups = new Map();
  let symbolCount = 0;
  const tokenSet = new Set();
  const seenConstKeys = new Set();
  const seenRegexKeys = new Set();
  const seenBounds = new Set();
  const seenSymbols = new Set();

  for (const entry of entries) {
    const label = entry.label || "input";
    const isDiff = isDiffEntryLabel(label);
    let activeFileLabel = label;
    let isGoFile = /\.go$/i.test(activeFileLabel);
    let isRustFile = /\.rs$/i.test(activeFileLabel);
    let isHashOnlyFile = HASH_COMMENT_ONLY_RE.test(activeFileLabel);
    let isSlashOnlyFile = SLASH_COMMENT_ONLY_RE.test(activeFileLabel);
    const lines = String(entry.content || "").replace(/\r\n/g, "\n").split("\n");
    let inGoConstBlock = false;
    let inDiffHunk = false;
    let minusState = createRustScanState();
    let plusState = createRustScanState();
    const setActiveDiffFile = (filePath) => {
      activeFileLabel = filePath;
      isGoFile = /\.go$/i.test(activeFileLabel);
      isRustFile = /\.rs$/i.test(activeFileLabel);
      isHashOnlyFile = HASH_COMMENT_ONLY_RE.test(activeFileLabel);
      isSlashOnlyFile = SLASH_COMMENT_ONLY_RE.test(activeFileLabel);
      inGoConstBlock = false;
      minusState = createRustScanState();
      plusState = createRustScanState();
    };
    for (let i = 0; i < lines.length; i++) {
      const rawLine = lines[i];
      if (rawLine === "" && !isDiff) continue;
      let line = rawLine;
      let diffPrefix = "";
      let diffSide = " ";
      if (isDiff) {
        if (rawLine.startsWith("diff --git ")) {
          inDiffHunk = false;
          setActiveDiffFile(label);
          continue;
        }
        if (!inDiffHunk && rawLine.startsWith("--- ")) {
          const parsedPath = parseDiffHeaderFilePath(rawLine, "--- ", "a/");
          if (parsedPath) setActiveDiffFile(parsedPath);
          continue;
        }
        if (!inDiffHunk && rawLine.startsWith("+++ ")) {
          const parsedPath = parseDiffHeaderFilePath(rawLine, "+++ ", "b/");
          if (parsedPath) setActiveDiffFile(parsedPath);
          continue;
        }
        if (rawLine.startsWith("@@ ")) {
          inDiffHunk = true;
          minusState = createRustScanState();
          plusState = createRustScanState();
          inGoConstBlock = false;
          continue;
        }
        if ((!inDiffHunk && RUST_DIFF_META_RE.test(rawLine)) || rawLine.startsWith("\\ ")) continue;
        if (rawLine[0] === "+" || rawLine[0] === "-") {
          diffPrefix = rawLine[0];
          diffSide = rawLine[0];
          line = rawLine.slice(1);
        } else if (rawLine[0] === " ") {
          line = rawLine.slice(1);
        } else if (rawLine === "") {
          line = "";
        }
      }
      let codeKeep = line;
      let codeBlank = line;
      let rustStateAfter = null;
      let minusStateAfter = null;
      let minusCodeKeep = line;
      let minusCodeBlank = line;
      let suppressSymbol = false;
      if (isRustFile) {
        const activeState = isDiff && diffSide === "-" ? minusState : plusState;
        const stripped = stripRustComments(line, activeState);
        codeKeep = stripped.codeKeep;
        codeBlank = stripped.codeBlank;
        rustStateAfter = cloneRustScanState(activeState);
        suppressSymbol = updateRustCfgTestState(codeBlank, activeState);
        if (isDiff && diffSide === " " && rawLine !== "") {
          // Unchanged lines exist in both files: scan them against each side's own state
          // instead of copying plusState over minusState.
          const mStripped = stripRustComments(line, minusState);
          minusCodeKeep = mStripped.codeKeep;
          minusCodeBlank = mStripped.codeBlank;
          minusStateAfter = cloneRustScanState(minusState);
          updateRustCfgTestState(minusCodeBlank, minusState);
        }
      }
      if (isGoFile) {
        if (GO_CONST_BLOCK_OPEN_RE.test(line)) { inGoConstBlock = true; continue; }
        if (inGoConstBlock && GO_CONST_BLOCK_CLOSE_RE.test(line)) { inGoConstBlock = false; continue; }
      }
      if (!isRustFile && !line) continue;
      // A context line that is blank on '+' (comment/raw-string interior) can still be code on '-'.
      if (isRustFile && !codeKeep.trim() && !(minusStateAfter && minusCodeKeep.trim())) continue;

      // 1. Named regex declarations (Rust static/let before >400-char gate; JS/TS/Py/Go after)
      const recordNamedRegex = (name, rxBody, lineNum, prefix) => {
        const key = isRustFile
          ? `${label}:${activeFileLabel}:${prefix}:${name}:${rxBody}`
          : `${label}:${activeFileLabel}:${prefix}:${name}`;
        if (!seenRegexKeys.has(key)) {
          seenRegexKeys.add(key);
          regexes.push(`${label}:L${lineNum} ${prefix}${name} = ${rxBody}`);
          if (!isRustFile) seenConstKeys.add(key);
        }
      };
      if (isRustFile && rawLine.length <= 1024 && (codeBlank.trim() !== "" || (minusStateAfter && minusCodeBlank.trim() !== ""))) {
        const dm = RUST_REGEX_DECL_RE.exec(codeBlank);
        const dmMinus = minusStateAfter ? RUST_REGEX_DECL_RE.exec(minusCodeBlank) : dm;
        if (dm || dmMinus) {
          const callOpts = { isDiff, inDiffHunk, initState: rustStateAfter, startCodeBlank: codeBlank, startCodeKeep: codeKeep, declPrefixLen: dm ? dm[0].length : 0 };
          if (!isDiff) {
            const rxBody = extractRustRegexCall(lines, i, { ...callOpts, sideFilter: "" });
            if (rxBody) { recordNamedRegex(dm[1], rxBody, i + 1, ""); continue; }
          } else if (diffPrefix === "-" || diffPrefix === "+") {
            const rxBody = extractRustRegexCall(lines, i, { ...callOpts, sideFilter: diffPrefix });
            if (rxBody) { recordNamedRegex(dm[1], rxBody, i + 1, diffPrefix); continue; }
          } else {
            const rxMinus = dmMinus ? extractRustRegexCall(lines, i, {
              ...callOpts,
              sideFilter: "-",
              initState: minusStateAfter || rustStateAfter,
              startCodeBlank: minusStateAfter ? minusCodeBlank : codeBlank,
              startCodeKeep: minusStateAfter ? minusCodeKeep : codeKeep,
              declPrefixLen: dmMinus[0].length
            }) : null;
            const rxPlus = dm ? extractRustRegexCall(lines, i, { ...callOpts, sideFilter: "+" }) : null;
            if (rxMinus && rxPlus && dm[1] === dmMinus[1] && rxMinus === rxPlus) { recordNamedRegex(dm[1], rxPlus, i + 1, ""); continue; }
            if (rxMinus) recordNamedRegex(dmMinus[1], rxMinus, i + 1, "-");
            if (rxPlus) recordNamedRegex(dm[1], rxPlus, i + 1, "+");
            if (rxMinus || rxPlus) continue;
          }
        } else {
          const lm = RUST_LET_REGEX_DECL_RE.exec(codeBlank);
          const lmMinus = minusStateAfter ? RUST_LET_REGEX_DECL_RE.exec(minusCodeBlank) : lm;
          if (lm || lmMinus) {
            if (!isDiff || diffPrefix === "-" || diffPrefix === "+") {
              const rxBody = extractRustRegexCall(lines, i, {
                isDiff, inDiffHunk, sideFilter: diffPrefix, initState: rustStateAfter,
                startCodeBlank: codeBlank, startCodeKeep: codeKeep, declPrefixLen: lm[0].length, singleLine: true
              });
              if (rxBody) { recordNamedRegex(lm[1], rxBody, i + 1, diffPrefix); continue; }
            } else {
              const rxMinus = lmMinus ? extractRustRegexCall(lines, i, {
                isDiff, inDiffHunk, sideFilter: "-", initState: minusStateAfter || rustStateAfter,
                startCodeBlank: minusStateAfter ? minusCodeBlank : codeBlank,
                startCodeKeep: minusStateAfter ? minusCodeKeep : codeKeep,
                declPrefixLen: lmMinus[0].length, singleLine: true
              }) : null;
              const rxPlus = lm ? extractRustRegexCall(lines, i, {
                isDiff, inDiffHunk, sideFilter: "+", initState: rustStateAfter,
                startCodeBlank: codeBlank, startCodeKeep: codeKeep, declPrefixLen: lm[0].length, singleLine: true
              }) : null;
              if (rxMinus && rxPlus && lm[1] === lmMinus[1] && rxMinus === rxPlus) { recordNamedRegex(lm[1], rxPlus, i + 1, ""); continue; }
              if (rxMinus) recordNamedRegex(lmMinus[1], rxMinus, i + 1, "-");
              if (rxPlus) recordNamedRegex(lm[1], rxPlus, i + 1, "+");
              if (rxMinus || rxPlus) continue;
            }
          }
        }
      }
      if (rawLine.length > 400) continue;
      if (!isRustFile) {
        const rm = NAMED_REGEX_RE.exec(line) || PY_REGEX_RE.exec(line) || GO_REGEX_RE.exec(line);
        if (rm) {
          recordNamedRegex(rm[1], rm[2], i + 1, diffPrefix);
          continue;
        }
        if (i + 1 < lines.length && lines[i + 1].length <= 400) {
          const openMatch = NAMED_DECL_OPEN_RE.exec(line);
          if (openMatch) {
            if (!isDiff) {
              const nextRx = STANDALONE_REGEX_RE.exec(lines[i + 1]);
              if (nextRx) {
                recordNamedRegex(openMatch[1], nextRx[1], i + 1, "");
                continue;
              }
            } else {
              let matchedSide = false;
              const seenSides = new Set();
              for (let j = i + 1; j < lines.length && j <= i + 2; j++) {
                const nextRaw = lines[j];
                if (!nextRaw || nextRaw.length > 400) break;
                if (RUST_DIFF_HDR_RE.test(nextRaw)) break;
                const nextSide = nextRaw[0] === "+" || nextRaw[0] === "-" ? nextRaw[0] : (nextRaw[0] === " " ? "" : null);
                if (nextSide === null) break;
                if (diffPrefix === "-" && nextSide === "+") break;
                if (diffPrefix === "+" && nextSide === "-") break;
                const nextRx = STANDALONE_REGEX_RE.exec(nextRaw.slice(1));
                if (!nextRx) break;
                const effPrefix = diffPrefix || nextSide;
                if (!seenSides.has(effPrefix)) {
                  seenSides.add(effPrefix);
                  recordNamedRegex(openMatch[1], nextRx[1], i + 1, effPrefix);
                  matchedSide = true;
                }
                if (nextSide === "") break;
              }
              if (matchedSide) continue;
            }
          }
        }
      }

      // 2. Numeric / literal / expression CONST bindings (Rust matches codeKeep gated on codeBlank)
      const constLine = isRustFile ? codeKeep : line;
      if (!isRustFile || codeBlank.trim() !== "") {
        const constMatch = CONST_BINDING_RE.exec(constLine);
        let cm = constMatch || PY_CONST_BINDING_RE.exec(constLine);
        if (!cm && isGoFile && (inGoConstBlock || /^\s*const\s+/.test(constLine))) {
          cm = GO_CONST_BINDING_RE.exec(constLine);
        }
        if (cm) {
          let commentOpts;
          if (isHashOnlyFile) {
            commentOpts = { allowSlash: false, allowHash: true };
          } else if (isSlashOnlyFile || Boolean(constMatch)) {
            commentOpts = { allowSlash: true, allowHash: false };
          } else {
            const looksLikePyFloorDiv = /:\s*(?:int|float|str|bool|Final|ClassVar)\b/.test(constLine) || /\/\/\s*(?:[-+~]\s*)?(?:\d|\()/.test(cm[2]);
            commentOpts = { allowSlash: !looksLikePyFloorDiv, allowHash: true };
          }
          const expr = cleanSingleLineBinding(cm[2], commentOpts);
          const key = `${label}:${activeFileLabel}:${diffPrefix}:${cm[1]}`;
          if (!seenConstKeys.has(key) && isSimpleBindingExpr(expr)) {
            seenConstKeys.add(key);
            constants.push(`${label}:L${i + 1} ${diffPrefix}${cm[1]} = ${expr}`);
          }
        }
      }

      // 3. Explicit numeric loop & range bounds (C/JS/TS/Java, Go :=, Python range, Rust balanced .. / ..=)
      if (isRustFile) {
        if (codeBlank.includes("for")) {
          RUST_FOR_IN_RE.lastIndex = 0;
          let lm;
          while ((lm = RUST_FOR_IN_RE.exec(codeBlank)) !== null) {
            const bound = extractRustRangeBound(codeBlank, codeKeep, lm.index + lm[0].length);
            if (!bound) continue;
            const item = `${label}:L${i + 1} ${diffPrefix}${lm[0].trim().replace(/\s+/g, " ")} ${bound}`;
            if (!seenBounds.has(item)) {
              seenBounds.add(item);
              bounds.push(item);
            }
          }
        }
      } else if (line.includes("for")) {
        for (const boundRe of [LOOP_BOUND_RE, GO_LOOP_BOUND_RE, PY_RANGE_BOUND_RE]) {
          boundRe.lastIndex = 0;
          let lm;
          while ((lm = boundRe.exec(line)) !== null) {
            const item = `${label}:L${i + 1} ${diffPrefix}${lm[0].trim().replace(/\s+/g, " ")}`;
            if (!seenBounds.has(item)) {
              seenBounds.add(item);
              bounds.push(item);
            }
          }
        }
      }

      // 4. Rust [SYMBOLS] declarations (top-level + 4-space impl methods, test-suppressed)
      if (isRustFile && codeBlank.trim() !== "" && !suppressSymbol) {
        const sm = RUST_SYMBOL_RE.exec(codeBlank);
        const implName = sm ? "" : extractRustImplName(codeBlank);
        const symKind = sm ? sm[1] : (implName ? "impl" : "");
        const symName = sm ? sm[2] : implName;
        if (symKind && symName) {
          const symKey = `${label}:${activeFileLabel}:${diffPrefix}:${symKind}:${symName}`;
          if (!seenSymbols.has(symKey)) {
            seenSymbols.add(symKey);
            const gKey = `${activeFileLabel}\n${diffPrefix}`;
            let grp = symbolGroups.get(gKey);
            if (!grp) { grp = { fileLabel: activeFileLabel, prefix: diffPrefix, byKind: new Map() }; symbolGroups.set(gKey, grp); }
            let list = grp.byKind.get(symKind);
            if (!list) { list = []; grp.byKind.set(symKind, list); }
            list.push(symName);
            symbolCount++;
          }
        }
      }

      // 5. Standard precision tokens (Rust scans codeKeep to preserve CLI flags in multiline strings)
      const tokLine = isRustFile ? codeKeep : line;
      for (const pat of PRECISION_PATTERNS) {
        pat.lastIndex = 0;
        let m;
        while ((m = pat.exec(tokLine)) !== null) {
          const tok = (m[1] || m[0]).trim();
          if (tok.length >= 4 && tok.length <= 96) tokenSet.add(tok);
        }
      }
    }
  }
  const symbols = [];
  for (const grp of symbolGroups.values()) {
    for (const line of formatRustSymbolChunks(grp.fileLabel, grp.prefix, grp.byKind, 240)) symbols.push(line);
  }

  // Deterministic ordering
  const sortedTokens = [...tokenSet].sort((a, b) => b.length - a.length || a.localeCompare(b));

  const dedupUni = unicodeLines.length > 0 ? [...new Set(unicodeLines.map((s) => s.slice(0, 140)))] : [];
  const sectionPlan = [
    { title: "REGEXES", items: regexes, weight: 0.35, inline: false, keptIdx: [], keptSet: new Set() },
    { title: "CONSTANTS", items: constants, weight: 0.25, inline: false, keptIdx: [], keptSet: new Set() },
    { title: "LOOP_BOUNDS", items: bounds, weight: 0.10, inline: false, keptIdx: [], keptSet: new Set() },
    { title: "SYMBOLS", items: symbols, weight: 0.15, inline: false, keptIdx: [], keptSet: new Set() },
    { title: "UNICODE_VERBATIM", items: dedupUni, weight: 0.10, inline: false, keptIdx: [], keptSet: new Set() },
    { title: "TOKENS", items: sortedTokens, weight: 0.05, inline: true, keptIdx: [], keptSet: new Set() }
  ];
  const itemCost = (sec, idx, isFirst) => {
    const item = sec.items[idx];
    if (isFirst) return Buffer.byteLength(`[${sec.title}]\n${item}\n`, "utf8");
    return Buffer.byteLength(sec.inline ? ` | ${item}` : `${item}\n`, "utf8");
  };
  let usedBytes = 0;
  // Pass 1: rolling proportional shares (preserves rolloverFs byte-identical)
  for (let i = 0; i < sectionPlan.length; i++) {
    const sec = sectionPlan[i];
    if (!sec.items.length) continue;
    let remainingWeight = 0;
    for (let j = i; j < sectionPlan.length; j++) {
      if (sectionPlan[j].items.length > 0) remainingWeight += sectionPlan[j].weight;
    }
    const remaining = maxBytes - usedBytes;
    if (remaining < 64) continue;
    const share = remainingWeight > 0 ? Math.floor(remaining * (sec.weight / remainingWeight)) : remaining;
    const cap = Math.min(remaining, Math.max(256, share));
    let secBytes = 0;
    for (let idx = 0; idx < sec.items.length; idx++) {
      const cost = itemCost(sec, idx, sec.keptIdx.length === 0);
      if (secBytes + cost > cap) break;
      secBytes += cost;
      sec.keptIdx.push(idx);
      sec.keptSet.add(idx);
    }
    usedBytes += secBytes;
  }
  // Pass 2: skip-ahead refill within spare bytes (+1 B trailing "\n" included on inlineJoin first item)
  let spare = maxBytes - usedBytes;
  for (const sec of sectionPlan) {
    if (sec.keptIdx.length >= sec.items.length || spare <= 0) continue;
    for (let idx = 0; idx < sec.items.length; idx++) {
      if (sec.keptSet.has(idx)) continue;
      const cost = itemCost(sec, idx, sec.keptIdx.length === 0);
      if (cost > spare) continue;
      spare -= cost;
      usedBytes += cost;
      sec.keptIdx.push(idx);
      sec.keptSet.add(idx);
    }
  }
  const sections = [];
  let droppedItems = 0;
  for (const sec of sectionPlan) {
    droppedItems += sec.items.length - sec.keptIdx.length;
    if (!sec.keptIdx.length) continue;
    const ordered = sec.keptIdx.sort((a, b) => a - b).map((k) => sec.items[k]);
    sections.push(sec.inline ? `[${sec.title}]\n${ordered.join(" | ")}\n` : `[${sec.title}]\n${ordered.join("\n")}\n`);
  }
  const text = sections.join("").trimEnd();
  return {
    text,
    bytes: Buffer.byteLength(text, "utf8"),
    counts: {
      regexes: regexes.length,
      constants: constants.length,
      bounds: bounds.length,
      symbols: symbolCount,
      unicode: unicodeLines.length,
      tokens: sortedTokens.length,
      dropped: droppedItems
    }
  };
}

// ---- File Classification & Formatting --------------------------------------

const BINARY_MEDIA_EXT_RE = /\.(?:png|jpe?g|gif|webp|bmp|ico|tiff?|avif|pdf|zip|gz|tgz|tar|bz2|xz|7z|rar|wasm|ttf|otf|woff2?|eot|mp[34]|m4a|wav|flac|ogg|webm|mov|avi|mkv|exe|dll|so|dylib|bin|dat|db|sqlite3?|pyc|pyo|class|jar|o|a|obj|lib|pdb)$/i;

export function isSkippablePackPath(displayPath, { checkDirSegments = true } = {}) {
  const norm = String(displayPath || "").replace(/\\/g, "/");
  const base = path.posix.basename(norm);
  const dirPart = path.posix.dirname(norm);
  if (checkDirSegments && dirPart && dirPart !== "." && SECRET_DIR_SEG_RE.test(dirPart)) return "secret_file";
  if (/(?:^|\/)\.docker\/config\.json$/i.test(norm)) return "secret_file";
  const baseLower = base.toLowerCase();
  const envDotIdx = baseLower.indexOf(".env.");
  const hasSecretEnvMid = envDotIdx >= 0 && envDotIdx + 5 < baseLower.length && !SAFE_ENV_MID_SUFFIX_RE.test(baseLower.slice(envDotIdx + 5));
  if (
    SECRET_BASENAME_RE.test(base) ||
    SECRET_ENV_SUFFIX_RE.test(base) ||
    hasSecretEnvMid ||
    SECRET_EXT_RE.test(base) ||
    baseLower.includes(".tfstate.") ||
    (SECRET_SSH_KEY_RE.test(base) && !baseLower.endsWith(".pub"))
  ) return "secret_file";
  if (SECRET_CONFIG_EXT_RE.test(base)) {
    const dot = base.lastIndexOf(".");
    const stem = dot > 0 ? base.slice(0, dot) : base;
    if (SECRET_CONFIG_STEM_RE.test(stem) || SECRET_CONFIG_CAMEL_RE.test(stem)) return "secret_file";
  }
  if (LOCKFILE_OR_MINIFIED_RE.test(norm)) return "lockfile_or_minified";
  if (BINARY_MEDIA_EXT_RE.test(norm)) return "binary";
  return null;
}

export function classifyPackFile(displayPath, buf, atlas) {
  const pathSkip = isSkippablePackPath(displayPath);
  if (pathSkip) {
    return { eligible: false, reason: pathSkip };
  }
  const scanLen = Math.min(buf.length, 8192);
  for (let i = 0; i < scanLen; i++) {
    if (buf[i] === 0) return { eligible: false, reason: "binary" };
  }
  const text = buf.toString("utf8");
  const lines = text.split("\n");
  const avgLineLen = text.length / Math.max(1, lines.length);
  if (avgLineLen > 500 && text.length > 4096) {
    return { eligible: false, reason: "minified_long_lines" };
  }
  let totalCp = 0;
  let missingCp = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp === 10 || cp === 13 || cp === 9) continue;
    totalCp++;
    if (!atlas.glyphs.has(cp) && !isEscapeExempt(cp)) missingCp++;
  }
  if (totalCp > 0 && missingCp / totalCp > PX_NON_ASCII_SKIP_RATIO) {
    return { eligible: false, reason: "high_non_ascii_density" };
  }
  return { eligible: true, text, lineCount: lines.length };
}

function formatSingleSourceEntry(e, { lineNumbers = true, padLineNumbers = false } = {}) {
  const rawLines = String(e.content || "").replace(/\r\n/g, "\n").split("\n");
  const kb = (Buffer.byteLength(e.content || "", "utf8") / 1024).toFixed(1);
  const header = e.header || `=== ${e.label} (L1-L${rawLines.length}, ${kb} KB) ===`;
  if (lineNumbers) {
    const padWidth = padLineNumbers ? String(rawLines.length).length : 0;
    const numbered = rawLines
      .map((line, idx) => `${padWidth > 0 ? String(idx + 1).padStart(padWidth, " ") : idx + 1}|${line}`)
      .join("\n");
    return `${header}\n${numbered}`;
  }
  return `${header}\n${e.content}`;
}

export function formatSourceEntries(entries, { lineNumbers = true } = {}) {
  const parts = [];
  for (const e of entries) {
    parts.push(formatSingleSourceEntry(e, { lineNumbers, padLineNumbers: isIndentationSensitivePath(e.label) }));
  }
  return parts.join("\n\n");
}

// ---- High-Level Packing + Scratch Disk Lifecycle ---------------------------

const PX_PACK_DIR_RE = /^pack-[0-9a-f]{12}$/;
const PX_PACK_MARKER_FILE = ".acs-px-pack";
const PX_PACK_MARKER_CONTENT = "agy-context-pack-v1\n";

function isAncestorOrEqual(candidateDir, anchorDir) {
  if (!candidateDir || !anchorDir) return false;
  const fold = (p) => (process.platform === "win32" || process.platform === "darwin" ? p.toLowerCase() : p);
  const rel = path.relative(fold(path.resolve(candidateDir)), fold(path.resolve(anchorDir)));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function resolveTrustedAnchors() {
  const anchors = [];
  const add = (p) => {
    if (typeof p === "string" && p.trim()) anchors.push(path.resolve(p));
  };
  const cwd = process.cwd();
  add(cwd);
  add(os.homedir());
  add(os.tmpdir());
  // Honor logical shell PWD (e.g. macOS/Linux symlinked workspace `~/work -> /Volumes/Data/work`)
  // strictly when its realpath matches process.cwd().
  const rawPwd = process.env.PWD;
  if (rawPwd && path.isAbsolute(rawPwd)) {
    try {
      if (fs.realpathSync(rawPwd) === fs.realpathSync(cwd)) add(rawPwd);
    } catch {}
  }
  const rawProfile = process.env.AGY_TEST_PROFILE_DIR || process.env.HOME || process.env.USERPROFILE;
  if (rawProfile && path.isAbsolute(rawProfile)) {
    try {
      if (fs.realpathSync(rawProfile) === fs.realpathSync(os.homedir())) add(rawProfile);
    } catch {}
  }
  return [...new Set(anchors)];
}

function ensurePrivatePackDir(dirPath, { tightenExisting = true } = {}) {
  const resolved = path.resolve(dirPath);
  const root = path.parse(resolved).root;
  const parts = resolved.slice(root.length).split(path.sep).filter(Boolean);
  const myUid = typeof process.getuid === "function" ? process.getuid() : null;
  const trustedAnchors = resolveTrustedAnchors();
  let cur = root;
  let leafExisted = false;

  for (let i = 0; i < parts.length; i++) {
    cur = path.join(cur, parts[i]);
    const isLeaf = i === parts.length - 1;
    let st = null;
    try { st = fs.lstatSync(cur); } catch (err) {
      if (err?.code !== "ENOENT") throw err;
    }
    if (st) {
      if (st.isSymbolicLink()) {
        // Never allow a symlink/junction at the leaf or below cwd/homedir/tmpdir.
        // Permit only pre-existing non-leaf OS aliases (e.g., macOS /var -> /private/var)
        // or trusted profile/workspace ancestors (e.g., Windows junctioned user profile or macOS symlinked workspace).
        const ownerTrusted = myUid === null || st.uid === 0 || st.uid === myUid;
        const isRootSystemAlias = myUid !== null && i === 0 && !isLeaf && st.uid === 0;
        const isTrustedAncestor = !isLeaf && ownerTrusted && trustedAnchors.some((a) => isAncestorOrEqual(cur, a));
        if (!isRootSystemAlias && !isTrustedAncestor) {
          throw new Error(`Refusing symlink in visual pack output path: '${cur}'.`);
        }
        continue;
      }
      if (!st.isDirectory()) {
        throw new Error(`Visual pack output path component is not a directory: '${cur}'.`);
      }
      if (isLeaf) {
        if (myUid !== null && st.uid !== myUid) {
          throw new Error(`Refusing visual pack output directory owned by uid ${st.uid} (expected ${myUid}): '${cur}'.`);
        }
        leafExisted = true;
      }
      continue;
    }
    try { fs.mkdirSync(cur, { mode: 0o700 }); } catch (err) {
      if (err?.code !== "EEXIST") throw err;
    }
    const created = fs.lstatSync(cur);
    if (created.isSymbolicLink() || !created.isDirectory()) {
      throw new Error(`Visual pack output directory failed non-symlink verification: '${cur}'.`);
    }
    if (myUid !== null && created.uid !== myUid) {
      throw new Error(`Visual pack output directory owner mismatch on '${cur}'.`);
    }
    try { fs.chmodSync(cur, 0o700); } catch {}
  }

  if (leafExisted && tightenExisting) {
    try { fs.chmodSync(resolved, 0o700); } catch {}
  }
}

function writePrivateFileNoFollow(filePath, data) {
  try {
    const existing = fs.lstatSync(filePath);
    if (existing.isSymbolicLink() || !existing.isFile()) {
      throw new Error(`Refusing to overwrite symlink or non-regular file: '${filePath}'.`);
    }
  } catch (err) {
    if (err?.code !== "ENOENT") throw err;
  }
  const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | (fs.constants.O_NOFOLLOW ?? 0);
  const fd = fs.openSync(filePath, flags, 0o600);
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) throw new Error(`Output target is not a regular file: '${filePath}'.`);
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    fs.writeFileSync(fd, buf);
  } finally {
    fs.closeSync(fd);
  }
}

function isOwnedPxPackDir(dirFull) {
  try {
    const myUid = typeof process.getuid === "function" ? process.getuid() : null;
    const lst = fs.lstatSync(dirFull);
    if (lst.isSymbolicLink() || !lst.isDirectory()) return false;
    if (myUid !== null && lst.uid !== myUid) return false;
    const markerPath = path.join(dirFull, PX_PACK_MARKER_FILE);
    const preMarker = fs.lstatSync(markerPath);
    if (preMarker.isSymbolicLink() || !preMarker.isFile() || preMarker.size > 64) return false;
    const fd = fs.openSync(markerPath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    try {
      const mStat = fs.fstatSync(fd);
      if (!mStat.isFile() || mStat.size > 64) return false;
      if (myUid !== null && mStat.uid !== myUid) return false;
      return fs.readFileSync(fd, "utf8") === PX_PACK_MARKER_CONTENT;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

export function prunePxScratchDir(pxRoot, { maxPacks = PX_MAX_SCRATCH_PACKS, ttlMs = PX_SCRATCH_TTL_MS, keepDir = "" } = {}) {
  try {
    if (!fs.existsSync(pxRoot)) return;
    const rootStat = fs.lstatSync(pxRoot);
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) return;
    const now = Date.now();
    const keepCanon = keepDir ? path.resolve(keepDir) : "";
    const dirs = [];
    for (const ent of fs.readdirSync(pxRoot, { withFileTypes: true })) {
      if (ent.isSymbolicLink() || !ent.isDirectory() || !PX_PACK_DIR_RE.test(ent.name)) continue;
      const full = path.join(pxRoot, ent.name);
      if (keepCanon && path.resolve(full) === keepCanon) continue;
      if (!isOwnedPxPackDir(full)) continue;
      try {
        const st = fs.lstatSync(full);
        dirs.push({ full, mtimeMs: st.mtimeMs });
      } catch {}
    }
    dirs.sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (let i = 0; i < dirs.length; i++) {
      const expired = now - dirs[i].mtimeMs > ttlMs;
      const overCap = i >= Math.max(0, maxPacks - (keepCanon ? 1 : 0));
      if (expired || overCap) {
        try { fs.rmSync(dirs[i].full, { recursive: true, force: true }); } catch {}
      }
    }
  } catch {}
}

/**
 * Remove only sentinel-verified Visual Context Pack subdirectories inside `pxRoot`,
 * then remove `pxRoot` itself strictly if it is completely empty (never deletes user files).
 */
export function removeOwnedPxScratchPacks(pxRoot) {
  let removedPacks = 0;
  let removedRoot = false;
  try {
    const myUid = typeof process.getuid === "function" ? process.getuid() : null;
    const rootStat = fs.lstatSync(pxRoot, { throwIfNoEntry: false });
    if (!rootStat || rootStat.isSymbolicLink() || !rootStat.isDirectory()) return { removedPacks, removedRoot };
    if (myUid !== null && rootStat.uid !== myUid) return { removedPacks, removedRoot };
    for (const ent of fs.readdirSync(pxRoot, { withFileTypes: true })) {
      if (ent.isSymbolicLink() || !ent.isDirectory() || !PX_PACK_DIR_RE.test(ent.name)) continue;
      const full = path.join(pxRoot, ent.name);
      if (!isOwnedPxPackDir(full)) continue;
      try {
        fs.rmSync(full, { recursive: true, force: true });
        removedPacks++;
      } catch {}
    }
    try {
      fs.rmdirSync(pxRoot);
      removedRoot = true;
    } catch {}
  } catch {}
  return { removedPacks, removedRoot };
}

/**
 * Pack an array of `{ label, content, header? }` entries into PNG pages + factsheet + manifest.
 * Writes files to `<outBaseDir>/pack-<sha12>/` when `outBaseDir` is provided.
 */
export function packEntriesToVisual(entries, options = {}) {
  const force = Boolean(options.force);
  const pxMode = options.pxMode || resolveAgyPxMode();
  const profile = resolvePxModelProfile(options.model || "");
  if (pxMode === "off" && !force) {
    return {
      applied: false,
      reason: "disabled_by_env",
      detail: "Visual Context Pack is disabled (AGY_PX_MODE=off). Use plain text read_file or pass --force to override.",
      profile
    };
  }
  if (options.requireResolvedModel && profile.inferred && !force) {
    return {
      applied: false,
      reason: "unresolved_model",
      detail: "Active session model could not be determined (e.g., Turn 1 before transcript records a model). Use plain text read_file or pass --model <id> / --force.",
      profile
    };
  }
  if (!profile.supported && !force) {
    return {
      applied: false,
      reason: "unsupported_model",
      detail: profile.reason,
      profile
    };
  }
  const lineNumbers = options.lineNumbers !== false;
  const activeProfile = profile.supported
    ? profile
    : { ...(/claude/i.test(profile.model) ? PX_PROFILES["claude-spaced"] : PX_PROFILES.gemini), model: profile.model, forced: true };
  const effectiveMaxPages = Math.max(1, Math.min(PX_MAX_PAGES_HARD, Number(options.maxPages) || activeProfile.maxPagesDefault || PX_MAX_PAGES_DEFAULT));

  const rawSourceBytes = entries.reduce((acc, e) => acc + Buffer.byteLength(e.content || "", "utf8"), 0);
  const minBytes = Number.isFinite(options.minBytes) ? options.minBytes : PX_MIN_PACK_BYTES;
  if (!force && rawSourceBytes < minBytes) {
    return {
      applied: false,
      reason: "below_min_bytes",
      detail: `Combined source (${rawSourceBytes} B) is below the ${minBytes} B profitability floor; plain text read_file is cheaper and lossless.`,
      sourceBytes: rawSourceBytes,
      minBytes,
      profile: activeProfile
    };
  }

  const prepared = entries.map((e) => {
    const isDiff = isDiffEntryLabel(e.label);
    const preserveLineBreaks = e.preserveLineBreaks !== undefined ? Boolean(e.preserveLineBreaks) : (isDiff || isIndentationSensitivePath(e.label));
    const entryLineNumbers = e.lineNumbers !== undefined ? Boolean(e.lineNumbers) : (isDiff ? false : lineNumbers);
    const layoutCols = Number(e.layoutCols) || (isDiff ? 2 : (preserveLineBreaks ? 3 : 1));
    return {
      text: formatSingleSourceEntry(e, { lineNumbers: entryLineNumbers, padLineNumbers: preserveLineBreaks && !isDiff }),
      preserveLineBreaks,
      layoutCols
    };
  });
  const hasIndentSensitive = prepared.some((p) => p.preserveLineBreaks);
  const formatted = prepared.map((p) => p.text).join("\n\n");
  const render = renderTextToPngPages(formatted, {
    atlasPath: options.atlasPath,
    profile: activeProfile,
    maxPages: effectiveMaxPages,
    ...(options.cols !== undefined ? { cols: options.cols } : {}),
    ...(hasIndentSensitive ? { segments: prepared } : {})
  });

  // Page-capped packs compare the factsheet against only the rendered slice, so the default budget
  // follows the slice (clamped between the historical 6,144 B floor and 45 KiB - 1 ceiling).
  const factsheetMaxBytes = Number(options.factsheetMaxBytes) > 0
    ? Number(options.factsheetMaxBytes)
    : (render.truncatedPages > 0
      ? Math.min(PX_FACTSHEET_DEFAULT_MAX_BYTES, Math.max(6144, Math.floor(rawSourceBytes * render.renderedRatio * 0.055)))
      : undefined);
  const factsheet = buildCodeFactsheet(entries, {
    unicodeSpillover: render.unicodeSpillover,
    maxBytes: factsheetMaxBytes
  });

  const estTextTokens = Math.round(rawSourceBytes / PX_CHARS_PER_TEXT_TOKEN);
  const estFactsheetTokens = Math.round(factsheet.bytes / PX_CHARS_PER_TEXT_TOKEN);
  const estFullImageTokens = render.totalPagesNeeded * activeProfile.estTokensPerPage;
  const estFullVisualTokens = estFullImageTokens + estFactsheetTokens;
  const estImageTokens = render.pages.length * activeProfile.estTokensPerPage;
  const estTotalVisualTokens = estImageTokens + estFactsheetTokens;
  const estRenderedTextTokens = render.truncatedPages > 0
    ? Math.max(1, Math.round(estTextTokens * render.renderedRatio))
    : estTextTokens;
  const baselineTextForSavings = render.truncatedPages > 0 ? estRenderedTextTokens : estTextTokens;
  const estSavedPct = baselineTextForSavings > 0
    ? Number((((baselineTextForSavings - estTotalVisualTokens) / baselineTextForSavings) * 100).toFixed(1))
    : 0;

  const allowTruncated = options.allowTruncated === true;
  const failsFullProfitability = estFullVisualTokens >= estTextTokens * 0.65;
  const failsRenderedProfitability = render.truncatedPages > 0 && estTotalVisualTokens >= estRenderedTextTokens * 0.65;
  if (!force && failsFullProfitability) {
    const detail = `Estimated visual tokens (${estFullVisualTokens} across ${render.totalPagesNeeded} required ${render.totalPagesNeeded === 1 ? "page" : "pages"}) do not beat plain text (${estTextTokens}) by >=35% (accounting for dense-pixel thinking overhead). Use plain text read_file.`;
    return {
      applied: false,
      reason: "not_profitable",
      detail,
      estTextTokens,
      estRenderedTextTokens,
      estFullImageTokens,
      estFullVisualTokens,
      estImageTokens,
      estFactsheetTokens,
      estTotalVisualTokens,
      totalPagesNeeded: render.totalPagesNeeded,
      truncatedPages: render.truncatedPages,
      profile: activeProfile
    };
  }
  if (!force && render.truncatedPages > 0 && !allowTruncated) {
    return {
      applied: false,
      reason: "truncated_pages",
      detail: `Source requires ${render.totalPagesNeeded} pages, exceeding the ${render.pages.length}-page cap (${render.truncatedPages} pages omitted). Narrow input paths, pass --max-pages ${Math.min(PX_MAX_PAGES_HARD, render.totalPagesNeeded)}, or use bounded plain-text read_file.`,
      estTextTokens,
      estFullImageTokens,
      estFullVisualTokens,
      estImageTokens,
      estFactsheetTokens,
      totalPagesNeeded: render.totalPagesNeeded,
      truncatedPages: render.truncatedPages,
      profile: activeProfile
    };
  }
  if (!force && failsRenderedProfitability) {
    const detail = `Estimated rendered-slice visual tokens (${estTotalVisualTokens} across ${render.pages.length} rendered ${render.pages.length === 1 ? "page" : "pages"}) do not beat rendered plain text (${estRenderedTextTokens}) by >=35% (accounting for dense-pixel thinking overhead). Use plain text read_file or expand --max-pages.`;
    return {
      applied: false,
      reason: "not_profitable",
      detail,
      estTextTokens,
      estRenderedTextTokens,
      estFullImageTokens,
      estFullVisualTokens,
      estImageTokens,
      estFactsheetTokens,
      estTotalVisualTokens,
      totalPagesNeeded: render.totalPagesNeeded,
      truncatedPages: render.truncatedPages,
      profile: activeProfile
    };
  }

  const factsheetDigest = crypto.createHash("sha256").update(factsheet.text, "utf8").digest("hex");
  const hash = crypto
    .createHash("sha256")
    .update(activeProfile.profile)
    .update("\0")
    .update(`${render.cols}x${render.cellW}x${render.cellH}`)
    .update("\0")
    .update(String(lineNumbers))
    .update("\0")
    .update(String(hasIndentSensitive))
    .update("\0")
    .update(String(effectiveMaxPages))
    .update("\0")
    .update(factsheetDigest)
    .update("\0")
    .update(formatted)
    .digest("hex")
    .slice(0, 12);

  let outDir = null;
  let pagePaths = [];
  let factsheetPath = null;
  let manifestPath = null;

  const skippedList = Array.isArray(options.skipped) ? options.skipped : [];
  const skippedTotal = Number.isFinite(options.skippedTotal) ? options.skippedTotal : skippedList.length;

  const manifest = {
    version: 1,
    hash,
    profile: activeProfile.profile,
    model: activeProfile.model,
    cols: render.cols,
    cellW: render.cellW,
    cellH: render.cellH,
    entryCount: entries.length,
    entries: entries.map((e) => ({
      label: e.label,
      bytes: Buffer.byteLength(e.content || "", "utf8"),
      lines: String(e.content || "").split("\n").length
    })),
    skipped: skippedList,
    skippedTotal,
    sourceBytes: rawSourceBytes,
    pageCount: render.pages.length,
    totalPagesNeeded: render.totalPagesNeeded,
    truncatedPages: render.truncatedPages,
    truncated: render.truncatedPages > 0,
    renderedRatio: Number(render.renderedRatio.toFixed(4)),
    totalPngBytes: render.pages.reduce((a, p) => a + p.bytes, 0),
    factsheetBytes: factsheet.bytes,
    factsheetCounts: factsheet.counts,
    estTextTokens,
    estRenderedTextTokens,
    estFullImageTokens,
    estFullVisualTokens,
    estImageTokens,
    estFactsheetTokens,
    estTotalVisualTokens,
    estSavedPct,
    droppedChars: render.droppedChars
  };

  if (options.outBaseDir) {
    ensurePrivatePackDir(options.outBaseDir, { tightenExisting: options.prune === true });
    outDir = path.join(options.outBaseDir, `pack-${hash}`);
    ensurePrivatePackDir(outDir, { tightenExisting: true });
    writePrivateFileNoFollow(path.join(outDir, PX_PACK_MARKER_FILE), PX_PACK_MARKER_CONTENT);
    // Remove any stale page-NNN.png files beyond the current page count
    try {
      for (const ent of fs.readdirSync(outDir, { withFileTypes: true })) {
        const pm = /^page-(\d{3,})\.png$/.exec(ent.name);
        if (pm && Number(pm[1]) > render.pages.length && !ent.isSymbolicLink() && ent.isFile()) {
          try { fs.unlinkSync(path.join(outDir, ent.name)); } catch {}
        }
      }
    } catch {}
    for (const p of render.pages) {
      const name = `page-${String(p.pageNumber).padStart(3, "0")}.png`;
      const full = path.join(outDir, name);
      writePrivateFileNoFollow(full, p.png);
      pagePaths.push(full);
    }
    factsheetPath = path.join(outDir, "factsheet.txt");
    manifestPath = path.join(outDir, "manifest.json");
    writePrivateFileNoFollow(factsheetPath, factsheet.text + (factsheet.text ? "\n" : ""));
    writePrivateFileNoFollow(manifestPath, JSON.stringify({ ...manifest, pagePaths, factsheetPath }, null, 2) + "\n");
    if (options.prune === true) {
      prunePxScratchDir(options.outBaseDir, { keepDir: outDir });
    }
  }

  return {
    applied: true,
    hash,
    outDir,
    pagePaths,
    factsheetPath,
    manifestPath,
    pages: render.pages,
    factsheet,
    manifest
  };
}

/**
 * Format an inline-safe (<= 9,200 B) agent summary of a completed visual pack.
 */
export function formatVisualPackSummary(result, { maxInlineBytes = 9000, kind = "code", notices = [] } = {}) {
  const m = result.manifest;
  const kindLabel = kind === "transcript" ? "sanitized transcript index" : kind;
  const manifestRef = result.manifestPath || (result.outDir ? path.join(result.outDir, "manifest.json") : "manifest.json");
  const manifestLine = result.manifestPath ? `- Manifest: ${result.manifestPath}\n` : "";
  const factsheetLine = result.factsheetPath ? `- Factsheet: ${result.factsheetPath}\n` : "";
  const truncLabel = (val, maxLen = 72) => {
    const str = String(val || "");
    return str.length <= maxLen ? str : `${str.slice(0, maxLen - 3)}...`;
  };

  const isTruncated = m.truncatedPages > 0;
  const pageTitle = isTruncated
    ? `TRUNCATED ${m.pageCount}/${m.totalPagesNeeded} PNG ${m.pageCount === 1 ? "page" : "pages"}`
    : `${m.pageCount} PNG ${m.pageCount === 1 ? "page" : "pages"}`;
  const sourceStat = isTruncated
    ? `**Rendered slice:** ~${(m.estRenderedTextTokens || m.estTextTokens).toLocaleString("en-US")} of ~${m.estTextTokens.toLocaleString("en-US")} text tok -> ~${m.estTotalVisualTokens.toLocaleString("en-US")} visual tok (**${m.estSavedPct}% est. saved on rendered slice**)`
    : `**Source:** ${(m.sourceBytes / 1024).toFixed(1)} KB (~${m.estTextTokens.toLocaleString("en-US")} text tok) -> ~${m.estTotalVisualTokens.toLocaleString("en-US")} visual tok (**${m.estSavedPct}% est. saved**)`;

  const headerLines = [
    `### Visual Context Pack (${kindLabel}) — ${m.entryCount} ${m.entryCount === 1 ? "source" : "sources"} -> ${pageTitle}`,
    `- **Profile:** \`${m.profile}\` (${m.cols} cols, ${m.cellW}x${m.cellH}px) | ${sourceStat}`,
    `- **Next step:** Call parallel \`read_file\` with \`ImageOptions: { MediaResolution: "high" }\` on the PNG page(s) below for full-body comprehension.`
  ];
  if (kind === "code") {
    headerLines.push("- **Read rule:** Use PNG pages + `factsheet.txt` for structure, flow, and line lookup; do NOT re-read packed files in full as text. Never guess un-factsheeted inline literals, magic numbers, string comparisons, or comments from pixels: take a narrow text `read_file(StartLine, EndLine)` (`<= 60` lines) before quoting, tracing exact values, or calling `edit_file`.");
  } else {
    headerLines.push("- **Sanitized index scope:** Renders compact sanitized step summaries (raw payloads/secrets excluded); use `agy-context transcript step <N>` for full step payloads.");
  }
  if (isTruncated) {
    headerLines.push(`- **Page cap notice:** Rendered ${m.pageCount} of ${m.totalPagesNeeded} pages (${m.truncatedPages} omitted; partial source only; factsheet covers the full eligible selection — pass \`--max-pages ${Math.min(PX_MAX_PAGES_HARD, m.totalPagesNeeded)}\` to expand).`);
  }
  const droppedFacts = Number(m.factsheetCounts?.dropped) || 0;
  if (droppedFacts > 0) {
    headerLines.push(`- **Factsheet cap notice:** ${droppedFacts} ${droppedFacts === 1 ? "item" : "items"} omitted at byte cap; verify omitted literals via targeted text \`read_file\`.`);
  }

  // Reserve space for the Pages heading + manifest fallback link before adding optional notices or skipped details.
  const pagesHeading = "\n**Pages:**\n";
  const mandatoryManifestFallback = manifestLine || `- Manifest: ${manifestRef}\n`;
  const allOmittedLine = result.pagePaths.length > 0
    ? `- ... (+${result.pagePaths.length} ${result.pagePaths.length === 1 ? "page" : "pages"}; full page list in ${manifestRef})\n`
    : "";
  const mandatoryReserve = Buffer.byteLength(pagesHeading + (allOmittedLine || mandatoryManifestFallback), "utf8");
  let headerStr = headerLines.join("\n") + "\n";

  for (const notice of notices) {
    if (!notice) continue;
    const line = `- **Notice:** ${truncLabel(notice, 240)}\n`;
    if (Buffer.byteLength(headerStr + line, "utf8") + mandatoryReserve <= maxInlineBytes) {
      headerStr += line;
    }
  }
  const totalSkipped = Number.isFinite(m.skippedTotal) ? m.skippedTotal : (m.skipped?.length || 0);
  if (totalSkipped > 0 && Array.isArray(m.skipped) && m.skipped.length > 0) {
    const items = [];
    for (const s of m.skipped.slice(0, 6)) {
      if (s.reason === "skipped_overflow") continue;
      const piece = `${truncLabel(s.label, 64)} (${s.reason})`;
      if (items.join(", ").length + piece.length > 320) break;
      items.push(piece);
    }
    const extra = Math.max(0, totalSkipped - items.length);
    const skipLine = `- **Skipped (${totalSkipped}):** ${items.join(", ")}${extra > 0 ? ` (+${extra} more in manifest.json)` : ""}\n`;
    if (Buffer.byteLength(headerStr + skipLine, "utf8") + mandatoryReserve <= maxInlineBytes) {
      headerStr += skipLine;
    }
  }

  let out = headerStr + pagesHeading;

  // Bound the page listing itself so long paths or 32-page packs never exceed maxInlineBytes or drop manifestPath.
  const totalPages = result.pagePaths.length;
  let listedPages = 0;
  for (let i = 0; i < totalPages; i++) {
    const line = `- ${result.pagePaths[i]}\n`;
    const remAfter = totalPages - (i + 1);
    const overflowReserve = remAfter > 0
      ? `- ... (+${remAfter} more ${remAfter === 1 ? "page" : "pages"}; full page list in ${manifestRef})\n`
      : "";
    const trailingReserve = overflowReserve + factsheetLine + (remAfter === 0 ? mandatoryManifestFallback : "");
    if (Buffer.byteLength(out + line + trailingReserve, "utf8") > maxInlineBytes) {
      break;
    }
    out += line;
    listedPages++;
  }
  if (listedPages < totalPages) {
    const omitted = totalPages - listedPages;
    const overflowLine = `- ... (+${omitted} more ${omitted === 1 ? "page" : "pages"}; full page list in ${manifestRef})\n`;
    if (Buffer.byteLength(out + overflowLine, "utf8") <= maxInlineBytes) {
      out += overflowLine;
    } else if (Buffer.byteLength(out + mandatoryManifestFallback, "utf8") <= maxInlineBytes) {
      out += mandatoryManifestFallback;
    }
  }
  if (factsheetLine && Buffer.byteLength(out + factsheetLine, "utf8") <= maxInlineBytes) {
    out += factsheetLine;
  }
  if (!out.includes(manifestRef) && Buffer.byteLength(out + mandatoryManifestFallback, "utf8") <= maxInlineBytes) {
    out += mandatoryManifestFallback;
  }

  const sliceUtf8 = (str, limit) => Buffer.from(str, "utf8").subarray(0, Math.max(0, limit)).toString("utf8").replace(/\uFFFD+$/, "");
  const fsText = result.factsheet?.text || "";
  if (fsText) {
    const prefix = "\n**Verbatim Factsheet (exact constants, regexes, bounds, symbols, tokens):**\n```text\n";
    const suffix = "\n```\n";
    const avail = maxInlineBytes - Buffer.byteLength(out + prefix + suffix, "utf8");
    if (avail > 200) {
      let body = fsText;
      if (Buffer.byteLength(body, "utf8") > avail) {
        // factsheet.txt can exceed the 800-line read_file window while staying under 45 KiB; say so up front.
        const fsLines = fsText.split("\n").length;
        const sliceHint = fsLines > 800 ? `; ${fsLines} lines, read in <=800-line slices` : "";
        const note = `\n... (clamped; full factsheet at ${result.factsheetPath || "factsheet.txt"}${sliceHint})`;
        const target = Math.max(64, avail - Buffer.byteLength(note, "utf8"));
        body = sliceUtf8(body, target) + note;
      }
      out += prefix + body + suffix;
    }
  }
  // Guarantee manifestRef is never dropped even if maxInlineBytes is tight relative to header + path length
  if (!out.includes(manifestRef) || Buffer.byteLength(out, "utf8") > maxInlineBytes) {
    const clampNote = `\n${mandatoryManifestFallback}`;
    const noteBytes = Buffer.byteLength(clampNote, "utf8");
    if (noteBytes <= maxInlineBytes) {
      out = sliceUtf8(out, maxInlineBytes - noteBytes).trimEnd() + clampNote;
    } else {
      out = sliceUtf8(mandatoryManifestFallback, maxInlineBytes);
    }
  }
  return out;
}
