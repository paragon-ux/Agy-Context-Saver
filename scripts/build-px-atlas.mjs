#!/usr/bin/env node
/**
 * Maintainer-only reproducible builder/verifier for assets/spleen-5x8-gray.bin.gz.
 * Excluded from npm package ("!scripts/build-px-atlas.mjs").
 *
 * Reconstructs the 722-glyph PXG1 planar grayscale atlas from pinned upstream
 * teamchong/pxpipe (MIT) source combining Frederic Cambus's Spleen 5x8 bitmap
 * font (BSD-2-Clause) and GNU Unifont 16.0.04 fallback glyphs (SIL OFL 1.1 /
 * GPL-2.0-or-later with GNU Font Embedding Exception).
 *
 * Usage:
 *   node scripts/build-px-atlas.mjs --verify [--input /path/to/atlas-gray.ts]
 *   node scripts/build-px-atlas.mjs --write  [--input /path/to/atlas-gray.ts]
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { PX_ATLAS_RAW_SHA256, PX_ATLAS_SHA256 } from "../lib/px-core.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const ATLAS_OUT_PATH = path.join(REPO_ROOT, "assets", "spleen-5x8-gray.bin.gz");

export const UPSTREAM_PXPIPE_COMMIT = "c47b415e8ce19b6b777c375112a6ccd3e5204700";
export const UPSTREAM_ATLAS_URL = `https://raw.githubusercontent.com/teamchong/pxpipe/${UPSTREAM_PXPIPE_COMMIT}/src/core/atlas-gray.ts`;
export const UPSTREAM_ATLAS_SHA256 = "7309ed9f6ad51a83ca08ebd5c1ec3bbc71e17c90d2b5e0a3c919f1bff57a0ef4";

const TARGET_RANGES = [
  [0x0020, 0x007e],
  [0x00a0, 0x00ac],
  [0x00ae, 0x00ff],
  [0x2010, 0x2027],
  [0x202f, 0x203a],
  [0x2190, 0x22ff],
  [0x2500, 0x257f]
];

function inTargetRanges(cp) {
  for (const [lo, hi] of TARGET_RANGES) {
    if (cp >= lo && cp <= hi) return true;
  }
  return false;
}

function extractConst(src, name) {
  const numRe = new RegExp(`export\\s+const\\s+${name}\\s*=\\s*(\\d+)\\s*;`);
  const nm = numRe.exec(src);
  if (nm) return Number(nm[1]);
  const b64Re = new RegExp(`const\\s+${name}\\s*=\\s*"([A-Za-z0-9+/=]+)"\\s*;`);
  const bm = b64Re.exec(src);
  if (bm) return Buffer.from(bm[1], "base64");
  throw new Error(`Could not locate constant '${name}' in upstream atlas-gray.ts`);
}

export function buildRawPxg1FromUpstreamTs(tsSource) {
  const cellW = extractConst(tsSource, "ATLAS_GRAY_CELL_W");
  const cellH = extractConst(tsSource, "ATLAS_GRAY_CELL_H");
  const ascent = extractConst(tsSource, "ATLAS_GRAY_ASCENT");
  const cpBuf = extractConst(tsSource, "GRAY_CODEPOINTS_B64");
  const offBuf = extractConst(tsSource, "GRAY_OFFSETS_B64");
  const wideBuf = extractConst(tsSource, "GRAY_WIDE_FLAGS_B64");
  const pixBuf = extractConst(tsSource, "GRAY_PIXELS_B64");

  const total = cpBuf.length / 4;
  const selected = [];
  for (let i = 0; i < total; i++) {
    const cp = cpBuf.readUInt32LE(i * 4);
    if (!inTargetRanges(cp)) continue;
    const offset = offBuf.readUInt32LE(i * 4);
    const wide = wideBuf[i] === 1 ? 1 : 0;
    const gw = wide ? cellW * 2 : cellW;
    const size = gw * cellH;
    selected.push({ cp, wide, pixels: pixBuf.subarray(offset, offset + size) });
  }
  selected.sort((a, b) => a.cp - b.cp);

  const header = Buffer.alloc(10);
  header.write("PXG1", 0, 4, "ascii");
  header[4] = cellW;
  header[5] = cellH;
  header[6] = ascent;
  header[7] = 0;
  header.writeUInt16LE(selected.length, 8);

  const meta = Buffer.alloc(selected.length * 5);
  const pixelChunks = [];
  for (let i = 0; i < selected.length; i++) {
    meta.writeUInt32LE(selected[i].cp, i * 5);
    meta[i * 5 + 4] = selected[i].wide;
    pixelChunks.push(selected[i].pixels);
  }
  return Buffer.concat([header, meta, ...pixelChunks]);
}

export function compressDeterministicGzip(rawBuf) {
  const gz = Buffer.from(zlib.gzipSync(rawBuf, { level: 9 }));
  // Normalize gzip header mtime (bytes 4..7 = 0) and OS byte (byte 9 = 0xff) for cross-OS determinism.
  gz[4] = 0; gz[5] = 0; gz[6] = 0; gz[7] = 0;
  gz[9] = 0xff;
  return gz;
}

async function loadUpstreamSource(inputPath) {
  if (inputPath) {
    return fs.readFileSync(inputPath, "utf8");
  }
  const res = await fetch(UPSTREAM_ATLAS_URL);
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${UPSTREAM_ATLAS_URL}`);
  return res.text();
}

async function main() {
  const args = process.argv.slice(2);
  const writeMode = args.includes("--write");
  const verifyMode = args.includes("--verify") || !writeMode;
  const inputIdx = args.indexOf("--input");
  let inputPath = "";
  if (inputIdx >= 0) {
    const nextArg = args[inputIdx + 1];
    if (!nextArg || nextArg.startsWith("-")) {
      throw new Error("Flag '--input' requires a path to upstream src/core/atlas-gray.ts.");
    }
    inputPath = nextArg;
  }

  const src = await loadUpstreamSource(inputPath);
  const srcSha = crypto.createHash("sha256").update(src, "utf8").digest("hex");
  if (srcSha !== UPSTREAM_ATLAS_SHA256) {
    throw new Error(`Upstream atlas-gray.ts SHA-256 mismatch: expected ${UPSTREAM_ATLAS_SHA256}, got ${srcSha}`);
  }
  const raw = buildRawPxg1FromUpstreamTs(src);
  const rawSha = crypto.createHash("sha256").update(raw).digest("hex");
  if (rawSha !== PX_ATLAS_RAW_SHA256) {
    throw new Error(`Rebuilt raw PXG1 SHA-256 mismatch: expected ${PX_ATLAS_RAW_SHA256}, got ${rawSha}`);
  }
  const gz = compressDeterministicGzip(raw);
  const gzSha = crypto.createHash("sha256").update(gz).digest("hex");

  console.log(`Upstream commit:   ${UPSTREAM_PXPIPE_COMMIT}`);
  console.log(`Upstream TS SHA:   ${srcSha}`);
  console.log(`Raw PXG1 bytes:    ${raw.length} B (SHA-256: ${rawSha})`);
  console.log(`Gzipped bytes:     ${gz.length} B (SHA-256: ${gzSha})`);

  if (writeMode) {
    fs.writeFileSync(ATLAS_OUT_PATH, gz);
    console.log(`Wrote ${ATLAS_OUT_PATH}`);
    return;
  }

  if (verifyMode) {
    if (!fs.existsSync(ATLAS_OUT_PATH)) {
      throw new Error(`Missing atlas file: ${ATLAS_OUT_PATH}`);
    }
    const existingGz = fs.readFileSync(ATLAS_OUT_PATH);
    const existingGzSha = crypto.createHash("sha256").update(existingGz).digest("hex");
    const existingRawSha = crypto.createHash("sha256").update(zlib.gunzipSync(existingGz)).digest("hex");
    if (existingRawSha !== rawSha) {
      throw new Error(`Uncompressed PXG1 mismatch: existing=${existingRawSha}, rebuilt=${rawSha}`);
    }
    if (existingGzSha !== PX_ATLAS_SHA256) {
      throw new Error(`Gzipped atlas SHA mismatch vs PX_ATLAS_SHA256: existing=${existingGzSha}, pinned=${PX_ATLAS_SHA256}`);
    }
    if (existingGzSha !== gzSha) {
      console.warn(`Note: gzip container differs (existing=${existingGzSha}, node-gzip=${gzSha}) while raw PXG1 payload matches bit-for-bit.`);
    } else {
      console.log("Verified: both uncompressed PXG1 and gzipped .bin.gz match bit-for-bit.");
    }
  }
}

const isDirect = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) {
  main().catch((err) => {
    console.error(`Error: ${err?.message || err}`);
    process.exit(1);
  });
}
