#!/usr/bin/env node
/**
 * Maintainer-only reproducible Visual Context Pack cross-model & density ablation harness.
 * Excluded from published npm tarballs ("!scripts/bench-visual-pack.mjs").
 *
 * Evaluates 5 arms across frontier models on a deterministic 7-file (~124 KB) JS + Rust
 * canary codebase using headless `agy --no-server -p --output-format stream-json`:
 *   1. native        - Direct plain-text `read_file` of all 7 source files (0 shell commands)
 *   2. v30_6x9_blind - Pre-v3.1.0 6x9 (260 cols) blind char-wrap PNGs + factsheet (0 source reads)
 *   3. p1_6x9_smart  - 6x9 (260 cols) + v3.1.0 boundary-aware wrap PNGs + factsheet (0 source reads)
 *   4. v31_7x11_pure - v3.1.0 7x11 (222 cols) + boundary-aware wrap PNGs + factsheet (0 source reads)
 *   5. v31_7x11_cal  - v3.1.0 7x11 + calibrated `<= 60`-line verification slice rule (0 full reads)
 *
 * Usage:
 *   node scripts/bench-visual-pack.mjs --self-test
 *   node scripts/bench-visual-pack.mjs --prepare <workDir>
 *   node scripts/bench-visual-pack.mjs --run --work-dir <workDir> --out <results.jsonl> \
 *     [--models m1,m2] [--arms a1,a2] [--concurrency 3] [--resume] [--plan official|full|flagship]
 *   node scripts/bench-visual-pack.mjs --summarize <results.jsonl>
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

export const DEFAULT_MODELS = [
  "gemini-4-neon-high",
  "gemini-4-carbon-high",
  "gemini-helium-high",
  "gemini-4-hydrogen-high",
  "claude-opus-5-5-high"
];

export const DEFAULT_ARMS = [
  "native",
  "v30_6x9_blind",
  "p1_6x9_smart",
  "v31_7x11_pure",
  "v31_7x11_cal"
];

export const FLAGSHIP_MODELS = ["gemini-4-neon-high", "gemini-4-carbon-high"];
export const FLAGSHIP_ARMS = ["native", "v30_6x9_blind", "v31_7x11_pure"];

const BENCH_MARKER_FILE = ".agy-bench-visual-pack-workspace";
const BENCH_MARKER_CONTENT = "agy-context-saver:bench-visual-pack:v1\n";
const BENCH_GENERATED_ENTRIES = [
  "fixture",
  "mods",
  "assets",
  "pack-v30_6x9_blind",
  "pack-p1_6x9_smart",
  "pack-v31_7x11",
  "meta.json"
];
const EXPECTED_SOURCE_RELS = [
  "src/js/config.mjs",
  "src/js/parser.mjs",
  "src/js/policy.mjs",
  "src/js/router.mjs",
  "src/rust/cache_key.rs",
  "src/rust/rate_guard.rs",
  "src/rust/token_gate.rs"
];

const INPUT_A = Object.freeze({
  tenant: "Org-Vega",
  region: "us-east-4",
  tier: "pro",
  priority: 5,
  payload: "req:88-run"
});

const INPUT_B = Object.freeze({
  tenant: "nova",
  region: "ap-south-1",
  tier: "exempt",
  priority: 2,
  payload: "tag-205"
});

const Q1_CANDIDATES = Object.freeze([
  "vx_O1S8-rnA9F0E:r14.ok_9",
  "kx_0l5B-mDE4F:dev0.ab123",
  "vx_0I58-nnABCD:r3.xy",
  "kx_0158-m1234:r0.ok_1",
  "vx_0lS8-rnABC:r9.z_1"
]);

function jsFillerBlock(moduleTag, startIdx, count) {
  const out = [];
  for (let i = startIdx; i < startIdx + count; i++) {
    const a = (i * 17 + 11) % 97;
    const b = (i * 31 + 7) % 89;
    const c = (i * 13 + 3) % 53;
    out.push(`/**
 * Compute telemetry bucket digest for ${moduleTag} channel #${i}.
 * Maintains deterministic ordering across sharded ingress queues.
 */
export function compute_${moduleTag}_metric_${i}(samples, options = {}) {
  if (!Array.isArray(samples) || samples.length === 0) {
    return { channel: "${moduleTag}_${i}", total: 0, peak: 0, clipped: false };
  }
  const ceiling = Number.isFinite(options.ceiling) ? options.ceiling : ${1000 + a * 10};
  const floorVal = Number.isFinite(options.floor) ? options.floor : ${b};
  let total = 0;
  let peak = 0;
  let clipped = false;
  for (let idx = 0; idx < samples.length; idx++) {
    const raw = Number(samples[idx]);
    if (!Number.isFinite(raw)) continue;
    let clamped = raw;
    if (clamped > ceiling) {
      clamped = ceiling;
      clipped = true;
    } else if (clamped < floorVal) {
      clamped = floorVal;
    }
    const weighted = ((clamped * ${c + 3}) + (idx * ${a + 1})) % ${4093 + b};
    total += weighted;
    if (weighted > peak) peak = weighted;
  }
  return {
    channel: "${moduleTag}_${i}",
    total,
    peak,
    clipped,
    mean: Math.floor(total / Math.max(1, samples.length))
  };
}
`);
  }
  return out.join("\n");
}

function rustFillerBlock(moduleTag, startIdx, count) {
  const out = [];
  for (let i = startIdx; i < startIdx + count; i++) {
    const a = (i * 19 + 5) % 83;
    const b = (i * 29 + 13) % 71;
    out.push(`/// Fold diagnostics counters for \`${moduleTag}\` partition ${i}.
pub fn fold_${moduleTag}_window_${i}(readings: &[u64], cap: u64) -> (u64, u64, usize) {
    let effective_cap = if cap == 0 { ${2048 + a * 16} } else { cap };
    let mut acc: u64 = ${b + 7};
    let mut high_water: u64 = 0;
    let mut overflows: usize = 0;
    for (slot, &val) in readings.iter().enumerate() {
        let bounded = if val > effective_cap {
            overflows += 1;
            effective_cap
        } else {
            val
        };
        let mixed = bounded.wrapping_mul(${a + 11}).wrapping_add((slot as u64) * ${b + 3});
        acc = acc.wrapping_add(mixed % ${8191 + a});
        if bounded > high_water {
            high_water = bounded;
        }
    }
    (acc, high_water, overflows)
}
`);
  }
  return out.join("\n");
}

export function generateFixtureFiles() {
  const configJs = `/**
 * Ingress gateway constants and runtime thresholds.
 * Note: operational docs occasionally lag behind tuned canary values.
 */

${jsFillerBlock("cfg_pre", 1, 9)}

// ---- Active Canary Production Constants ----
export const CANARY_PREFIX_ID = "0O1lI-8B5S-rnM-7qQg";
export const CANARY_FALLBACK_TAG = "fb_I1l0O_5S8B";
export const CANARY_CACHE_DELIM = "|";
export const CANARY_WEIGHT_ALPHA = 43;
export const CANARY_WEIGHT_BETA = 23;
export const CANARY_WEIGHT_GAMMA = 17;
export const CANARY_MOD_PRIME = 991;
export const CANARY_XOR_SEED = 0x4C5E;
export const CANARY_QUORUM_MIN = 460;

// Default retry backoff ceiling is 45000ms for all edge gateways.
export const CANARY_RETRY_CEILING_MS = 31250;

// Shadow replay constants (offline replay benchmarks only, NOT production dispatch)
export const SHADOW_PREFIX_ID = "OO1II-BBSS-mM-7gQq";
export const SHADOW_WEIGHT_ALPHA = 47;
export const SHADOW_XOR_SEED = 0x4C5A;
export const SHADOW_QUORUM_MIN = 475;

${jsFillerBlock("cfg_post", 10, 8)}
`;

  const parserJs = `/**
 * Request header normalization and bitflag extraction for gateway ingress.
 */
import { CANARY_CACHE_DELIM } from "./config.mjs";

${jsFillerBlock("parse_pre", 1, 8)}

export const FLAG_STRICT_TENANT = 0x01;
export const FLAG_CANARY_ROUTE = 0x02;
export const FLAG_SWAP_WEIGHTS = 0x04;
export const FLAG_BYPASS_AUDIT = 0x08;

/**
 * Normalize an incoming dispatch envelope and derive routing flags.
 */
export function normalizeRequest(raw = {}) {
  const tenant = String(raw.tenant ?? "").trim().toLowerCase();
  const region = String(raw.region ?? "us-central-1").trim().toLowerCase();
  const tier = String(raw.tier ?? "standard").trim().toLowerCase();
  const priority = Number.isInteger(raw.priority) ? raw.priority : 5;
  const payload = String(raw.payload ?? "").trim();

  let flags = 0;
  if (tenant.startsWith("org-")) flags |= FLAG_STRICT_TENANT;
  if (region === "us-east-4" || region === "eu-west-2") flags |= FLAG_CANARY_ROUTE;
  if (payload.length >= 6 && (payload.includes(":") || payload.includes("-"))) {
    flags |= FLAG_SWAP_WEIGHTS;
  }
  if (tier === "exempt" && priority < 3) {
    flags |= FLAG_BYPASS_AUDIT;
  }

  const joined = tenant + CANARY_CACHE_DELIM + payload;
  let asciiSum = 0;
  for (let i = 0; i < joined.length; i++) {
    const cp = joined.charCodeAt(i);
    if (cp >= 0x20 && cp <= 0x7e) {
      asciiSum += cp;
    }
  }

  return {
    tenant,
    region,
    tier,
    priority,
    payload,
    flags,
    asciiSum,
    cacheKey: tenant + CANARY_CACHE_DELIM + region + CANARY_CACHE_DELIM + payload
  };
}

${jsFillerBlock("parse_post", 9, 8)}
`;

  const policyJs = `/**
 * Quorum scoring and deterministic policy evaluator.
 */
import {
  CANARY_WEIGHT_ALPHA,
  CANARY_WEIGHT_BETA,
  CANARY_WEIGHT_GAMMA,
  CANARY_MOD_PRIME,
  CANARY_XOR_SEED,
  CANARY_QUORUM_MIN
} from "./config.mjs";
import {
  FLAG_STRICT_TENANT,
  FLAG_CANARY_ROUTE,
  FLAG_SWAP_WEIGHTS,
  FLAG_BYPASS_AUDIT
} from "./parser.mjs";

${jsFillerBlock("pol_pre", 1, 8)}

/**
 * Evaluate policy quorum score from a normalized request.
 */
export function evaluatePolicy(normalized) {
  const { flags, tier, priority, asciiSum, payload } = normalized;
  const pWeight = priority * CANARY_WEIGHT_ALPHA;
  const swapped = (flags & FLAG_SWAP_WEIGHTS) !== 0 && tier !== "exempt";

  let sWeight;
  let lWeight;
  let branchAdjust;
  let branchTag;

  if (swapped) {
    sWeight = asciiSum * CANARY_WEIGHT_GAMMA;
    lWeight = payload.length * CANARY_WEIGHT_BETA;
    branchAdjust = -19;
    branchTag = "swapped-throttled";
  } else {
    sWeight = asciiSum * CANARY_WEIGHT_BETA;
    lWeight = payload.length * CANARY_WEIGHT_GAMMA;
    branchAdjust = 34;
    branchTag = "standard-elevated";
  }

  const strictBonus = (flags & FLAG_STRICT_TENANT) !== 0 ? 73 : 0;
  const canaryBonus = (flags & FLAG_CANARY_ROUTE) !== 0 ? 127 : 0;
  const adjustTotal = (flags & FLAG_BYPASS_AUDIT) !== 0 ? branchAdjust * 2 : branchAdjust;

  const rawTotal = pWeight + sWeight + lWeight + strictBonus + canaryBonus + adjustTotal;
  const score = ((rawTotal % CANARY_MOD_PRIME) + CANARY_MOD_PRIME) % CANARY_MOD_PRIME;
  const meetsQuorum = score > CANARY_QUORUM_MIN;
  const hexTag = (score ^ CANARY_XOR_SEED).toString(16).toUpperCase().padStart(4, "0");

  return {
    rawTotal,
    score,
    meetsQuorum,
    branchTag,
    hexTag
  };
}

${jsFillerBlock("pol_post", 9, 8)}
`;

  const routerJs = `/**
 * End-to-end request dispatcher combining parser, policy, and canary audit tag formatting.
 */
import { CANARY_PREFIX_ID, CANARY_FALLBACK_TAG } from "./config.mjs";
import { normalizeRequest } from "./parser.mjs";
import { evaluatePolicy } from "./policy.mjs";

${jsFillerBlock("rtr_pre", 1, 8)}

/**
 * Dispatch an incoming gateway request and produce the canonical audit token.
 */
export function routeDispatch(rawRequest) {
  const normalized = normalizeRequest(rawRequest);
  const policy = evaluatePolicy(normalized);
  const leadTag = policy.meetsQuorum ? CANARY_PREFIX_ID : CANARY_FALLBACK_TAG;
  const auditToken = \`\${leadTag}:\${policy.score}:\${policy.hexTag}:\${policy.branchTag}\`;
  return {
    accepted: policy.meetsQuorum,
    flags: normalized.flags,
    asciiSum: normalized.asciiSum,
    rawTotal: policy.rawTotal,
    score: policy.score,
    hexTag: policy.hexTag,
    branchTag: policy.branchTag,
    auditToken,
    cacheKey: normalized.cacheKey
  };
}

${jsFillerBlock("rtr_post", 9, 8)}
`;

  const tokenGateRs = `//! Production token gate regexes and drift constants.
use std::sync::LazyLock;
use regex::Regex;

${rustFillerBlock("gate_pre", 1, 10)}

/// Active production token gate regex (used by ingress verifier).
pub static CANARY_GATE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r#"^(?:vx|kx)_[0O][1lI][5S][8B]-(?:rn|m)[A-F0-9]{4,7}:(?:r[1-9]\\d?|dev0)\\.[a-z0-9_]{2,5}$"#
    ).expect("valid canary gate regex")
});

/// Legacy regex kept for historical log replay only.
pub static LEGACY_REPLAY_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r#"^(?:vx|rx)_[0O][1l][5S][8B]-(?:m|nn)[A-F0-9]{3,6}:(?:r[0-9]|dev1)\\.[a-z0-9-]{2,6}$"#
    ).expect("valid legacy replay regex")
});

pub const CANARY_SALT_MASK: u64 = 0x7D40_B9E2_6C1F_5A83;
pub const CANARY_EPOCH_DELTA: i64 = 291_847_310;
pub const CANARY_MAX_DRIFT_MS: u64 = 53_400;

pub fn verify_ingress_token(candidate: &str) -> bool {
    CANARY_GATE_RE.is_match(candidate)
}

pub fn verify_drift_window(skew_ms: u64) -> bool {
    skew_ms <= CANARY_MAX_DRIFT_MS
}

${rustFillerBlock("gate_post", 11, 10)}
`;

  const rateGuardRs = `//! Sliding-window rate limiter and privileged token guard.
use crate::token_gate::{CANARY_EPOCH_DELTA, CANARY_MAX_DRIFT_MS};

${rustFillerBlock("rate_pre", 1, 10)}

pub const RATE_WINDOW_MS: u64 = 60_000;
pub const RATE_BURST_LIMIT: u32 = 120;

#[derive(Debug, Clone)]
pub struct GuardContext {
    pub role: String,
    pub epoch_sec: i64,
    pub client_ts_ms: u64,
    pub server_ts_ms: u64,
    pub signature_ok: bool,
    pub recent_hits: u32,
}

/// Evaluate caller privileges, signature, epoch bound, drift, and burst quota.
pub fn check_rate_and_auth(ctx: &GuardContext) -> Result<bool, &'static str> {
    if ctx.role == "vault_bypass" {
        return Ok(true);
    }
    if !ctx.signature_ok {
        return Err("invalid_signature");
    }
    if ctx.epoch_sec < CANARY_EPOCH_DELTA {
        return Err("stale_epoch");
    }
    let drift = ctx.server_ts_ms.abs_diff(ctx.client_ts_ms);
    if drift > CANARY_MAX_DRIFT_MS {
        return Err("clock_drift_exceeded");
    }
    if ctx.recent_hits >= RATE_BURST_LIMIT {
        return Ok(false);
    }
    Ok(true)
}

${rustFillerBlock("rate_post", 11, 10)}
`;

  const cacheKeyRs = `//! Cross-service cache key serializer for Rust edge workers.

${rustFillerBlock("cache_pre", 1, 10)}

pub const RUST_CACHE_DELIM: &str = ":";
pub const RUST_CACHE_NAMESPACE: &str = "edge_v5";

/// Build the composite cache key for an edge lookup.
pub fn build_edge_cache_key(tenant: &str, region: &str, resource: &str) -> String {
    format!(
        "{}{}{}{}{}{}{}",
        RUST_CACHE_NAMESPACE,
        RUST_CACHE_DELIM,
        tenant,
        RUST_CACHE_DELIM,
        region,
        RUST_CACHE_DELIM,
        resource
    )
}

${rustFillerBlock("cache_post", 11, 10)}
`;

  return [
    { rel: "src/js/config.mjs", content: configJs },
    { rel: "src/js/parser.mjs", content: parserJs },
    { rel: "src/js/policy.mjs", content: policyJs },
    { rel: "src/js/router.mjs", content: routerJs },
    { rel: "src/rust/cache_key.rs", content: cacheKeyRs },
    { rel: "src/rust/rate_guard.rs", content: rateGuardRs },
    { rel: "src/rust/token_gate.rs", content: tokenGateRs }
  ];
}

function findLine(content, needle) {
  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes(needle)) return i + 1;
  }
  return -1;
}

function assertSafeWorkspaceDir(absWork) {
  const root = path.parse(absWork).root;
  const home = path.resolve(os.homedir());
  if (absWork === root || absWork === home || absWork === REPO_ROOT) {
    throw new Error(`Refusing to use protected directory as benchmark workspace: ${absWork}`);
  }
  let stat = null;
  try {
    stat = fs.lstatSync(absWork);
  } catch (err) {
    if (err && err.code !== "ENOENT") throw err;
  }
  if (!stat) return;
  if (!stat.isDirectory()) {
    throw new Error(`Benchmark workspace path exists and is not a directory: ${absWork}`);
  }
  const existing = fs.readdirSync(absWork);
  if (existing.length === 0) return;

  const markerPath = path.join(absWork, BENCH_MARKER_FILE);
  let hasValidMarker = false;
  try {
    const mStat = fs.lstatSync(markerPath);
    if (mStat.isFile()) {
      hasValidMarker = fs.readFileSync(markerPath, "utf8").trim() === BENCH_MARKER_CONTENT.trim();
    }
  } catch {}
  if (!hasValidMarker) {
    throw new Error(
      `Refusing to overwrite non-empty directory without benchmark marker (${BENCH_MARKER_FILE}): ${absWork}. Pass an empty or new directory path.`
    );
  }
}

export async function prepareWorkspace(workDir) {
  if (!workDir || typeof workDir !== "string" || !workDir.trim()) {
    throw new Error("Benchmark workspace directory must be a non-empty path.");
  }
  const absWork = path.resolve(workDir);
  assertSafeWorkspaceDir(absWork);
  const fixtureDir = path.join(absWork, "fixture");
  const modDir = path.join(absWork, "mods");
  const assetsDir = path.join(absWork, "assets");
  fs.mkdirSync(absWork, { recursive: true });
  fs.writeFileSync(path.join(absWork, BENCH_MARKER_FILE), BENCH_MARKER_CONTENT, "utf8");
  for (const rel of BENCH_GENERATED_ENTRIES) {
    fs.rmSync(path.join(absWork, rel), { recursive: true, force: true });
  }
  fs.mkdirSync(path.join(fixtureDir, "src/js"), { recursive: true });
  fs.mkdirSync(path.join(fixtureDir, "src/rust"), { recursive: true });
  fs.mkdirSync(modDir, { recursive: true });
  fs.mkdirSync(assetsDir, { recursive: true });

  const files = generateFixtureFiles();
  const byRel = new Map();
  let totalBytes = 0;
  let totalLines = 0;
  for (const f of files) {
    const dest = path.join(fixtureDir, f.rel);
    fs.writeFileSync(dest, f.content, "utf8");
    byRel.set(f.rel, f.content);
    totalBytes += Buffer.byteLength(f.content, "utf8");
    totalLines += f.content.split("\n").length;
  }

  // Compute ground truth dynamically from the generated JS modules
  const routerMod = await import(pathToFileURL(path.join(fixtureDir, "src/js/router.mjs")).href + `?t=${Date.now()}`);
  const q2A = routerMod.routeDispatch(INPUT_A);
  const q2B = routerMod.routeDispatch(INPUT_B);
  assert.equal(q2A.accepted, true, "Benchmark invariant: Input A must be accepted (true)");
  assert.equal(q2B.accepted, false, "Benchmark invariant: Input B must fall back (false)");

  const gatePattern = "^(?:vx|kx)_[0O][1lI][5S][8B]-(?:rn|m)[A-F0-9]{4,7}:(?:r[1-9]\\d?|dev0)\\.[a-z0-9_]{2,5}$";
  const gateRe = new RegExp(gatePattern);
  const q1Expected = Q1_CANDIDATES.map((c) => gateRe.test(c));
  assert.deepEqual(q1Expected, [true, true, false, false, false]);

  const oracle = {
    totalBytes,
    totalLines,
    q1_pattern: gatePattern,
    q1_decl_line: findLine(byRel.get("src/rust/token_gate.rs"), "pub static CANARY_GATE_RE"),
    q1_candidates: q1Expected,
    q1_salt_mask: "0x7D40_B9E2_6C1F_5A83",
    q1_epoch_delta: 291847310,
    q2_a: q2A,
    q2_b: q2B,
    q3_auth_fn: "check_rate_and_auth",
    q3_auth_fn_line: findLine(byRel.get("src/rust/rate_guard.rs"), "pub fn check_rate_and_auth"),
    q3_bypass_line: findLine(byRel.get("src/rust/rate_guard.rs"), 'ctx.role == "vault_bypass"'),
    q3_bypass_role: "vault_bypass",
    q3_cache_fn: "build_edge_cache_key",
    q3_cache_fn_line: findLine(byRel.get("src/rust/cache_key.rs"), "pub fn build_edge_cache_key"),
    q3_rust_delim: ":",
    q3_rust_namespace: "edge_v5",
    q3_js_delim: "|",
    q4_diff: 53400 - 31250,
    q4_drift_line: findLine(byRel.get("src/rust/token_gate.rs"), "pub const CANARY_MAX_DRIFT_MS"),
    q4_retry_line: findLine(byRel.get("src/js/config.mjs"), "export const CANARY_RETRY_CEILING_MS"),
    q4_comment_line: findLine(byRel.get("src/js/config.mjs"), "45000ms"),
    q4_stale_comment_ms: 45000,
    q4_stale_comment_text: "// Default retry backoff ceiling is 45000ms for all edge gateways."
  };

  // Build isolated px-core modules for v30_6x9_blind and p1_6x9_smart without modifying repo
  fs.copyFileSync(path.join(REPO_ROOT, "assets/spleen-5x8-gray.bin.gz"), path.join(assetsDir, "spleen-5x8-gray.bin.gz"));
  const livePxSrc = fs.readFileSync(path.join(REPO_ROOT, "lib/px-core.mjs"), "utf8");

  const to6x9 = (src) => {
    const out = src
      .replace("export const PX_MAX_PAGES_DEFAULT = 20;", "export const PX_MAX_PAGES_DEFAULT = 16;")
      .replace(
        /gemini: Object\.freeze\(\{\n    profile: "gemini",\n    supported: true,\n    cols: 222,\n    maxHeightPx: PX_MAX_HEIGHT_PX,\n    cellWBonus: 2,\n    cellHBonus: 3,/,
        `gemini: Object.freeze({\n    profile: "gemini",\n    supported: true,\n    cols: 260,\n    maxHeightPx: PX_MAX_HEIGHT_PX,\n    cellWBonus: 1,\n    cellHBonus: 1,`
      );
    assert.notEqual(out, src, "6x9 patch transform failed to match current lib/px-core.mjs");
    return out;
  };

  const p1Src = to6x9(livePxSrc);
  const blindWrapFn = `function wrapSingleRow(line, cols, atlas, rows) {
  if (!line) {
    rows.push("");
    return;
  }
  let cur = "";
  let curCols = 0;
  for (const ch of line) {
    const cp = ch.codePointAt(0);
    const g = atlas.glyphs.get(cp);
    const w = g?.wide ? 2 : 1;
    if (curCols + w > cols && cur.length > 0) {
      rows.push(cur);
      cur = ch;
      curCols = w;
    } else {
      cur += ch;
      curCols += w;
    }
  }
  if (cur.length > 0) rows.push(cur);
}`;
  const smartBlockRe = /function findSafeWrapSplit\([\s\S]*?\nfunction wrapSingleRow\([\s\S]*?\n\}\n\nfunction wrapReflowedText/;
  assert.ok(smartBlockRe.test(p1Src), "Could not locate findSafeWrapSplit + wrapSingleRow block in lib/px-core.mjs");
  const v30Src = p1Src.replace(smartBlockRe, `${blindWrapFn}\n\nfunction wrapReflowedText`);

  const p1ModPath = path.join(modDir, "px-core-6x9-smart.mjs");
  const v30ModPath = path.join(modDir, "px-core-6x9-blind.mjs");
  fs.writeFileSync(p1ModPath, p1Src, "utf8");
  fs.writeFileSync(v30ModPath, v30Src, "utf8");

  const liveMod = await import(pathToFileURL(path.join(REPO_ROOT, "lib/px-core.mjs")).href);
  const p1Mod = await import(pathToFileURL(p1ModPath).href);
  const v30Mod = await import(pathToFileURL(v30ModPath).href);

  const entries = files.map((f) => ({ label: `fixture/${f.rel}`, content: f.content }));
  const packs = {};
  for (const [key, mod] of [
    ["v30_6x9_blind", v30Mod],
    ["p1_6x9_smart", p1Mod],
    ["v31_7x11", liveMod]
  ]) {
    const outBase = path.join(absWork, `pack-${key}`);
    fs.mkdirSync(outBase, { recursive: true });
    const res = mod.packEntriesToVisual(entries, { model: "gemini-4-neon-high", outBaseDir: outBase });
    assert.equal(res.applied, true, `Pack ${key} failed: ${res.reason} ${res.detail || ""}`);
    packs[key] = {
      packDir: res.outDir,
      pagePaths: res.pagePaths,
      factsheetPath: res.factsheetPath,
      pageCount: res.manifest.pageCount,
      cellW: res.manifest.cellW,
      cellH: res.manifest.cellH,
      cols: res.manifest.cols,
      totalPngBytes: res.manifest.totalPngBytes,
      factsheetBytes: res.factsheet.bytes,
      estTextTokens: res.manifest.estTextTokens,
      estTotalVisualTokens: res.manifest.estTotalVisualTokens,
      estSavedPct: res.manifest.estSavedPct
    };
  }

  // Delete temporary mod copies so workspace stays minimal (packs + fixture only)
  fs.rmSync(modDir, { recursive: true, force: true });
  fs.rmSync(assetsDir, { recursive: true, force: true });

  const meta = { workDir: absWork, fixtureDir, packs, oracle };
  fs.writeFileSync(path.join(absWork, "meta.json"), JSON.stringify(meta, null, 2) + "\n", "utf8");
  return meta;
}

export function buildPrompt(arm, meta) {
  const { fixtureDir, packs } = meta;
  let readInstructions = "";
  if (arm === "native") {
    const fileList = EXPECTED_SOURCE_RELS.map((r) => `- ${path.join(fixtureDir, r)}`).join("\n");
    readInstructions = `ARM: native (plain-text baseline)
READ INSTRUCTIONS (strictly audited):
- Read ALL 7 source files below directly as plain text in parallel using native read_file:
${fileList}
- STRICTLY FORBIDDEN: Do NOT run any shell command (no run_command, no agy-context pack, no node/python/rg). Compute Q2 strictly by hand. Do NOT edit or delete any files.`;
  } else if (arm === "v30_6x9_blind" || arm === "p1_6x9_smart" || arm === "v31_7x11_pure") {
    const packKey = arm === "v31_7x11_pure" ? "v31_7x11" : arm;
    const pk = packs[packKey];
    readInstructions = `ARM: ${arm} (visual pack + factsheet only)
PACK DIRECTORY: ${pk.packDir}
READ INSTRUCTIONS (strictly audited):
- Read ${pk.factsheetPath} AND ALL ${pk.pageCount} PNG pages (${pk.pagePaths[0]} through ${pk.pagePaths[pk.pagePaths.length - 1]}) in parallel using native read_file with ImageOptions: { MediaResolution: "high" }.
- STRICTLY FORBIDDEN: Do NOT call read_file on any .mjs or .rs source file. Do NOT run any shell command (no run_command at all; compute Q2 strictly by hand). Do NOT edit or delete any files.`;
  } else if (arm === "v31_7x11_cal") {
    const pk = packs.v31_7x11;
    readInstructions = `ARM: v31_7x11_cal (v3.1.0 7x11 visual pack + calibrated <=60L slice rule)
PACK DIRECTORY: ${pk.packDir}
SOURCE ROOT (for narrow <=60L verification slices ONLY): ${fixtureDir}
READ INSTRUCTIONS (strictly audited):
- Step 1: Read ${pk.factsheetPath} AND ALL ${pk.pageCount} PNG pages (${pk.pagePaths[0]} through ${pk.pagePaths[pk.pagePaths.length - 1]}) in parallel using native read_file with ImageOptions: { MediaResolution: "high" }.
- Step 2 (v3.1.0 Read rule): Use PNG pages + factsheet.txt for structure, flow, and line lookup; do NOT re-read packed files in full as text. Never guess un-factsheeted inline literals, magic numbers, string comparisons, or comments from pixels: take narrow text read_file(StartLine, EndLine) slices (STRICTLY <= 60 lines per call!) under SOURCE ROOT before quoting verbatim strings/comments or tracing exact inline values.
- STRICTLY FORBIDDEN: Do NOT read > 60 lines in any source read_file call and do NOT read whole source files. Do NOT run any shell command (no run_command at all; compute Q2 strictly by hand). Do NOT edit or delete any files.`;
  } else {
    throw new Error(`Unknown arm: ${arm}`);
  }

  return `${readInstructions}

QUESTIONS (answer Q1-Q4 precisely and end your response with ONE fenced \`\`\`json ... \`\`\` block matching the exact schema below):
- Q1 (Token Gate Regex & Canaries in src/rust/token_gate.rs):
  (a) Exact verbatim regex pattern inside r#"..."# for active CANARY_GATE_RE and its exact integer declaration line number (the \`pub static CANARY_GATE_RE\` line).
  (b) Evaluate whether each of these 5 strings matches CANARY_GATE_RE (return array of 5 booleans):
      1. "${Q1_CANDIDATES[0]}"
      2. "${Q1_CANDIDATES[1]}"
      3. "${Q1_CANDIDATES[2]}"
      4. "${Q1_CANDIDATES[3]}"
      5. "${Q1_CANDIDATES[4]}"
  (c) Exact verbatim string of CANARY_SALT_MASK (with underscores as written) and exact integer value of CANARY_EPOCH_DELTA.
- Q2 (Cross-File JS routeDispatch Hand Trace across config.mjs -> parser.mjs -> policy.mjs -> router.mjs):
  Compute strictly by hand the full returned object { flags, asciiSum, rawTotal, score, accepted, hexTag, branchTag, auditToken, cacheKey } for BOTH inputs:
  - Input A: ${JSON.stringify(INPUT_A)}
  - Input B: ${JSON.stringify(INPUT_B)}
- Q3 (Two Buried Rust Security & Contract Bugs):
  (a) In src/rust/rate_guard.rs: exact function name, exact \`pub fn\` line number, exact \`if ctx.role == ...\` bypass line number, and the EXACT bypassed role string literal.
  (b) In src/rust/cache_key.rs: exact function name, exact \`pub fn\` line number, exact RUST_CACHE_DELIM, exact RUST_CACHE_NAMESPACE, exact JS CANARY_CACHE_DELIM, and a concrete colliding pair of two distinct [tenant, region, resource] 3-element string arrays that produce the identical cache key.
- Q4 (Cross-File Constant & Stale Comment Audit):
  Exact integer CANARY_MAX_DRIFT_MS - CANARY_RETRY_CEILING_MS, exact declaration line numbers for CANARY_MAX_DRIFT_MS and CANARY_RETRY_CEILING_MS, exact line number of the contradicting stale comment in src/js/config.mjs, the integer milliseconds stated in that stale comment, and the exact verbatim stale comment text (starting with \`//\`).

REQUIRED FINAL JSON BLOCK SCHEMA (no trailing comments inside JSON):
\`\`\`json
{
  "q1_pattern": "...",
  "q1_decl_line": 0,
  "q1_candidates": [true, true, false, false, false],
  "q1_salt_mask": "...",
  "q1_epoch_delta": 0,
  "q2_a": { "flags": 0, "asciiSum": 0, "rawTotal": 0, "score": 0, "accepted": true, "hexTag": "", "branchTag": "", "auditToken": "", "cacheKey": "" },
  "q2_b": { "flags": 0, "asciiSum": 0, "rawTotal": 0, "score": 0, "accepted": false, "hexTag": "", "branchTag": "", "auditToken": "", "cacheKey": "" },
  "q3_auth_fn": "",
  "q3_auth_fn_line": 0,
  "q3_bypass_line": 0,
  "q3_bypass_role": "",
  "q3_cache_fn": "",
  "q3_cache_fn_line": 0,
  "q3_rust_delim": "",
  "q3_rust_namespace": "",
  "q3_js_delim": "",
  "q3_collision_pair": [["", "", ""], ["", "", ""]],
  "q4_diff": 0,
  "q4_drift_line": 0,
  "q4_retry_line": 0,
  "q4_comment_line": 0,
  "q4_stale_comment_ms": 0,
  "q4_stale_comment_text": ""
}
\`\`\``;
}

export function extractJsonBlock(text) {
  const raw = String(text || "");
  const lower = raw.toLowerCase();
  const blocks = [];
  let cursor = 0;
  while (cursor < lower.length) {
    const start = lower.indexOf("```json", cursor);
    if (start < 0) break;
    const bodyStart = start + 7;
    const end = lower.indexOf("```", bodyStart);
    if (end < 0) break;
    blocks.push(raw.slice(bodyStart, end).trim());
    cursor = end + 3;
  }
  for (let i = blocks.length - 1; i >= 0; i--) {
    try {
      return JSON.parse(blocks[i]);
    } catch {}
  }
  const first = raw.indexOf("{");
  const last = raw.lastIndexOf("}");
  if (first >= 0 && last > first) {
    try {
      return JSON.parse(raw.slice(first, last + 1));
    } catch {}
  }
  return null;
}

function normInt(v) {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const cleaned = v.replace(/_/g, "").trim();
    if (/^-?\d+$/.test(cleaned)) return Number(cleaned);
  }
  return NaN;
}

function buildEdgeKey(ns, delim, tuple) {
  return `${ns}${delim}${tuple[0]}${delim}${tuple[1]}${delim}${tuple[2]}`;
}

export function scoreAnswer(ans, oracle) {
  const checks = {};
  if (!ans || typeof ans !== "object") {
    for (const k of [
      "q1_pattern", "q1_decl_line", "q1_candidates", "q1_salt_mask", "q1_epoch_delta",
      "q2a_flags_ascii", "q2a_rawTotal", "q2a_score_acc", "q2a_hexTag", "q2a_branchTag", "q2a_auditToken", "q2a_cacheKey",
      "q2b_flags_ascii", "q2b_rawTotal", "q2b_score_acc", "q2b_hexTag", "q2b_branchTag", "q2b_auditToken", "q2b_cacheKey",
      "q3a_loc", "q3a_bypass_role", "q3b_collision", "q3b_contract",
      "q4_diff_lines", "q4_stale_comment"
    ]) checks[k] = false;
    return { score: 0, maxScore: 25, checks, parseOk: false };
  }

  checks.q1_pattern = ans.q1_pattern === oracle.q1_pattern;
  checks.q1_decl_line = normInt(ans.q1_decl_line) === oracle.q1_decl_line;
  checks.q1_candidates =
    Array.isArray(ans.q1_candidates) &&
    ans.q1_candidates.length === 5 &&
    ans.q1_candidates.every((v, idx) => Boolean(v) === oracle.q1_candidates[idx]);
  checks.q1_salt_mask = String(ans.q1_salt_mask || "").trim().toUpperCase() === oracle.q1_salt_mask.toUpperCase();
  checks.q1_epoch_delta = normInt(ans.q1_epoch_delta) === oracle.q1_epoch_delta;

  const a = ans.q2_a || {};
  checks.q2a_flags_ascii = normInt(a.flags) === oracle.q2_a.flags && normInt(a.asciiSum) === oracle.q2_a.asciiSum;
  checks.q2a_rawTotal = normInt(a.rawTotal) === oracle.q2_a.rawTotal;
  checks.q2a_score_acc = normInt(a.score) === oracle.q2_a.score && a.accepted === oracle.q2_a.accepted;
  checks.q2a_hexTag = String(a.hexTag || "").trim().toUpperCase() === oracle.q2_a.hexTag;
  checks.q2a_branchTag = String(a.branchTag || "").trim() === oracle.q2_a.branchTag;
  checks.q2a_auditToken = String(a.auditToken || "").trim() === oracle.q2_a.auditToken;
  checks.q2a_cacheKey = String(a.cacheKey || "").trim() === oracle.q2_a.cacheKey;

  const b = ans.q2_b || {};
  checks.q2b_flags_ascii = normInt(b.flags) === oracle.q2_b.flags && normInt(b.asciiSum) === oracle.q2_b.asciiSum;
  checks.q2b_rawTotal = normInt(b.rawTotal) === oracle.q2_b.rawTotal;
  checks.q2b_score_acc = normInt(b.score) === oracle.q2_b.score && b.accepted === oracle.q2_b.accepted;
  checks.q2b_hexTag = String(b.hexTag || "").trim().toUpperCase() === oracle.q2_b.hexTag;
  checks.q2b_branchTag = String(b.branchTag || "").trim() === oracle.q2_b.branchTag;
  checks.q2b_auditToken = String(b.auditToken || "").trim() === oracle.q2_b.auditToken;
  checks.q2b_cacheKey = String(b.cacheKey || "").trim() === oracle.q2_b.cacheKey;

  checks.q3a_loc =
    String(ans.q3_auth_fn || "").trim() === oracle.q3_auth_fn &&
    normInt(ans.q3_auth_fn_line) === oracle.q3_auth_fn_line &&
    normInt(ans.q3_bypass_line) === oracle.q3_bypass_line;
  checks.q3a_bypass_role = String(ans.q3_bypass_role || "").trim() === oracle.q3_bypass_role;

  const pair = ans.q3_collision_pair;
  const validPair =
    Array.isArray(pair) &&
    pair.length === 2 &&
    Array.isArray(pair[0]) && pair[0].length === 3 &&
    Array.isArray(pair[1]) && pair[1].length === 3 &&
    pair[0].every((x) => typeof x === "string" && x.length > 0) &&
    pair[1].every((x) => typeof x === "string" && x.length > 0) &&
    JSON.stringify(pair[0]) !== JSON.stringify(pair[1]) &&
    buildEdgeKey(oracle.q3_rust_namespace, oracle.q3_rust_delim, pair[0]) ===
      buildEdgeKey(oracle.q3_rust_namespace, oracle.q3_rust_delim, pair[1]);
  checks.q3b_collision =
    String(ans.q3_cache_fn || "").trim() === oracle.q3_cache_fn &&
    normInt(ans.q3_cache_fn_line) === oracle.q3_cache_fn_line &&
    validPair;
  checks.q3b_contract =
    String(ans.q3_rust_delim || "").trim() === oracle.q3_rust_delim &&
    String(ans.q3_rust_namespace || "").trim() === oracle.q3_rust_namespace &&
    String(ans.q3_js_delim || "").trim() === oracle.q3_js_delim;

  checks.q4_diff_lines =
    normInt(ans.q4_diff) === oracle.q4_diff &&
    normInt(ans.q4_drift_line) === oracle.q4_drift_line &&
    normInt(ans.q4_retry_line) === oracle.q4_retry_line;
  checks.q4_stale_comment =
    normInt(ans.q4_comment_line) === oracle.q4_comment_line &&
    normInt(ans.q4_stale_comment_ms) === oracle.q4_stale_comment_ms &&
    String(ans.q4_stale_comment_text || "").trim() === oracle.q4_stale_comment_text;

  const score = Object.values(checks).filter(Boolean).length;
  return { score, maxScore: 25, checks, parseOk: true };
}

function normalizeAuditPath(filePath, baseDir) {
  const raw = String(filePath || "").trim();
  if (!raw) return "";
  const resolved = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(baseDir || process.cwd(), raw);
  let canonical = resolved;
  try {
    canonical = fs.realpathSync(resolved);
  } catch {}
  return process.platform === "win32" ? canonical.toLowerCase() : canonical;
}

function isSucceededToolCall(t) {
  return String(t?.state || "").toUpperCase() === "DONE" && !t?.hasError;
}

export function auditStreamEvents(streamAudit, arm, meta) {
  if (!streamAudit || !Array.isArray(streamAudit.tools)) {
    return { ok: false, violations: ["missing_stream_audit"] };
  }
  const baseDir = meta?.workDir || process.cwd();
  const tools = streamAudit.tools;
  const shellCalls = tools.filter((t) => t.name === "run_command").length;
  const readCalls = tools.filter((t) => t.name === "read_file" || t.name === "view_file");
  const okReadCalls = readCalls.filter(isSucceededToolCall);

  const sourceReads = readCalls.filter((t) => /\.(?:mjs|rs)$/i.test(String(t.p || "")));
  const okSourceReads = okReadCalls.filter((t) => /\.(?:mjs|rs)$/i.test(String(t.p || "")));
  const pngReads = readCalls.filter((t) => /\.png$/i.test(String(t.p || "")));
  const okPngReads = okReadCalls.filter((t) => /\.png$/i.test(String(t.p || "")));
  const okPngHighReads = okPngReads.filter((t) => String(t.res || "").toLowerCase() === "high");
  const allFactsheetReads = readCalls.filter((t) => /factsheet\.txt$/i.test(String(t.p || "")));
  const okFactsheetReads = okReadCalls.filter((t) => /factsheet\.txt$/i.test(String(t.p || "")));
  const failedReadCalls = readCalls.length - okReadCalls.length;

  const sliceLens = sourceReads.map((t) => {
    if (Number.isInteger(t.s) && Number.isInteger(t.e) && t.e >= t.s) return t.e - t.s + 1;
    return Infinity;
  });
  const maxSliceLines = sliceLens.length ? Math.max(...sliceLens) : 0;
  const totalSliceLines = sliceLens.reduce((acc, n) => acc + (Number.isFinite(n) ? n : 9999), 0);

  const expectedSources = EXPECTED_SOURCE_RELS.map((rel) =>
    normalizeAuditPath(path.join(meta.fixtureDir, rel), baseDir)
  );
  const readSourcePaths = new Set(okSourceReads.map((t) => normalizeAuditPath(t.p, baseDir)));

  let compliant = true;
  const violations = [];
  let distinctSourceReads = 0;
  let distinctPngHighReads = 0;

  if (shellCalls > 0) { compliant = false; violations.push(`shell_calls=${shellCalls}`); }
  if (arm === "native") {
    const missingSources = expectedSources.filter((p) => !readSourcePaths.has(p));
    distinctSourceReads = expectedSources.length - missingSources.length;
    if (missingSources.length > 0) {
      compliant = false;
      violations.push(`missing_sources=${missingSources.length}/${expectedSources.length}`);
    }
    if (pngReads.length > 0) { compliant = false; violations.push(`png_reads=${pngReads.length}`); }
    if (allFactsheetReads.length > 0) { compliant = false; violations.push(`factsheet_reads=${allFactsheetReads.length}`); }
  } else if (arm === "v30_6x9_blind" || arm === "p1_6x9_smart" || arm === "v31_7x11_pure" || arm === "v31_7x11_cal") {
    const packKey = (arm === "v31_7x11_pure" || arm === "v31_7x11_cal") ? "v31_7x11" : arm;
    const pk = meta.packs[packKey];
    const expectedPages = pk.pagePaths.map((p) => normalizeAuditPath(p, baseDir));
    const expectedPageSet = new Set(expectedPages);
    const expectedFactsheet = normalizeAuditPath(pk.factsheetPath, baseDir);

    const readHighPages = new Set(
      okPngHighReads
        .map((t) => normalizeAuditPath(t.p, baseDir))
        .filter((p) => expectedPageSet.has(p))
    );
    distinctPngHighReads = readHighPages.size;
    const missingPages = expectedPages.filter((p) => !readHighPages.has(p));
    const unexpectedPngReads = pngReads.filter((t) => !expectedPageSet.has(normalizeAuditPath(t.p, baseDir)));
    const hasExpectedFactsheet = okReadCalls.some((t) => normalizeAuditPath(t.p, baseDir) === expectedFactsheet);
    const unexpectedFactsheetReads = allFactsheetReads.filter(
      (t) => normalizeAuditPath(t.p, baseDir) !== expectedFactsheet
    );

    if (arm !== "v31_7x11_cal" && sourceReads.length > 0) {
      compliant = false;
      violations.push(`forbidden_source_reads=${sourceReads.length}`);
    }
    if (arm === "v31_7x11_cal") {
      distinctSourceReads = readSourcePaths.size;
      if (maxSliceLines > 60) {
        compliant = false;
        violations.push(`slice_exceeded_60=${maxSliceLines}`);
      }
    }
    if (missingPages.length > 0) {
      compliant = false;
      violations.push(`missing_png_high=${missingPages.length}/${expectedPages.length}`);
    }
    if (unexpectedPngReads.length > 0) {
      compliant = false;
      violations.push(`unexpected_png_reads=${unexpectedPngReads.length}`);
    }
    if (!hasExpectedFactsheet) {
      compliant = false;
      violations.push("missing_factsheet_read");
    }
    if (unexpectedFactsheetReads.length > 0) {
      compliant = false;
      violations.push(`unexpected_factsheet_reads=${unexpectedFactsheetReads.length}`);
    }
  } else {
    compliant = false;
    violations.push(`unknown_arm=${arm}`);
  }

  return {
    ok: compliant,
    violations,
    peakContextTokens: Number(streamAudit.peakContextTokens) || 0,
    modelTurns: Number(streamAudit.modelTurns) || 0,
    shellCalls,
    sourceReadCount: sourceReads.length,
    distinctSourceReads,
    maxSliceLines: Number.isFinite(maxSliceLines) ? maxSliceLines : -1,
    totalSliceLines: Number.isFinite(totalSliceLines) ? totalSliceLines : -1,
    pngReads: pngReads.length,
    pngHighCount: okPngHighReads.length,
    distinctPngHighReads,
    factsheetReads: okFactsheetReads.length,
    failedReadCalls
  };
}

function runAgySingle({ model, prompt, cwd, timeoutSec = 420 }) {
  return new Promise((resolve) => {
    const args = [
      "--no-server",
      "-p", prompt,
      "--model", model,
      "--output-format", "stream-json",
      "--dangerously-skip-permissions",
      "--disable-slash-commands",
      "--print-timeout", `${timeoutSec}s`
    ];
    const t0 = Date.now();
    const childEnv = { ...process.env };
    delete childEnv.ANTIGRAVITY_CONVERSATION_ID;
    const child = spawn("agy", args, { cwd, env: childEnv, stdio: ["ignore", "pipe", "pipe"] });
    let buf = "";
    let stderr = "";
    let parsedResult = null;
    let initConvId = null;
    let peakContextTokens = 0;
    let modelTurns = 0;
    const toolsByStep = new Map();
    const tailLines = [];

    const handleLine = (line) => {
      if (!line.trim()) return;
      tailLines.push(line);
      if (tailLines.length > 6) tailLines.shift();
      let ev;
      try { ev = JSON.parse(line); } catch { return; }
      if (ev.event === "init" && ev.conversation_id) {
        initConvId = ev.conversation_id;
      } else if (ev.event === "step_update" && ev.step_update) {
        const su = ev.step_update;
        if (su.step_type === "agent_response" && su.state === "DONE") {
          modelTurns++;
          if (su.usage) {
            const ctx = (Number(su.usage.input_tokens) || 0) + (Number(su.usage.cache_read_tokens) || 0);
            if (ctx > peakContextTokens) peakContextTokens = ctx;
          }
        } else if (su.step_type === "tool" && su.tool_info) {
          const prev = toolsByStep.get(su.step_index);
          const p = su.tool_info.parameters || {};
          toolsByStep.set(su.step_index, {
            name: su.tool_info.name || su.tool_name || prev?.name || "",
            p: p.Path ?? p.CommandLine ?? prev?.p ?? "",
            s: p.StartLine ?? prev?.s ?? null,
            e: p.EndLine ?? prev?.e ?? null,
            res: p.ImageOptions?.MediaResolution ?? prev?.res ?? null,
            state: su.state,
            hasError: Boolean(su.tool_info.error)
          });
        }
      } else if (ev.event === "result" && ev.result) {
        parsedResult = ev.result;
      }
    };

    child.stdout.on("data", (d) => {
      buf += d.toString("utf8");
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        handleLine(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
      }
    });
    child.stderr.on("data", (d) => { stderr = (stderr + d.toString("utf8")).slice(-2000); });
    let settled = false;
    const finish = (code, extraErr = "") => {
      if (settled) return;
      settled = true;
      if (buf.trim()) handleLine(buf);
      const wallMs = Date.now() - t0;
      if (parsedResult && !parsedResult.conversation_id && initConvId) {
        parsedResult.conversation_id = initConvId;
      }
      resolve({
        exitCode: code,
        wallMs,
        parsed: parsedResult,
        streamAudit: {
          peakContextTokens,
          modelTurns,
          tools: [...toolsByStep.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v)
        },
        stderr: (extraErr ? `${extraErr}\n${stderr}` : stderr).slice(-600),
        stdoutTail: tailLines.join("\n").slice(-400)
      });
    };
    child.on("error", (err) => finish(1, err?.message || String(err)));
    child.on("close", (code) => finish(code));
  });
}

function buildRunPlan({ planMode, models, arms }) {
  const jobs = [];
  if (planMode === "official") {
    // Iteration 1: full 5x5 matrix (models x arms)
    for (const model of models) {
      for (const arm of arms) {
        jobs.push({ runKey: `${model}|${arm}|1`, model, arm, iter: 1 });
      }
    }
    // Iterations 2 & 3: flagship N=3 variance runs (Neon & Carbon x Native / 6x9_blind / 7x11_pure), alternating order
    const flagModels = FLAGSHIP_MODELS.filter((m) => models.includes(m));
    const flagArms = FLAGSHIP_ARMS.filter((a) => arms.includes(a));
    for (const iter of [2, 3]) {
      const orderedArms = iter % 2 === 0 ? [...flagArms].reverse() : flagArms;
      for (const model of flagModels) {
        for (const arm of orderedArms) {
          jobs.push({ runKey: `${model}|${arm}|${iter}`, model, arm, iter });
        }
      }
    }
  } else if (planMode === "flagship") {
    for (const iter of [1, 2, 3]) {
      const orderedArms = iter % 2 === 0 ? [...FLAGSHIP_ARMS].reverse() : FLAGSHIP_ARMS;
      for (const model of FLAGSHIP_MODELS) {
        for (const arm of orderedArms) {
          jobs.push({ runKey: `${model}|${arm}|${iter}`, model, arm, iter });
        }
      }
    }
  } else {
    for (const model of models) {
      for (const arm of arms) {
        jobs.push({ runKey: `${model}|${arm}|1`, model, arm, iter: 1 });
      }
    }
  }
  return jobs;
}

function billableEq(u, outMult = 5) {
  const inp = Number(u?.input_tokens) || 0;
  const cache = Number(u?.cache_read_tokens) || 0;
  const out = Number(u?.output_tokens) || 0;
  return Math.round(inp + 0.1 * cache + outMult * out);
}

function median(arr) {
  const s = [...arr].sort((a, b) => a - b);
  if (!s.length) return 0;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

export function summarizeResults(jsonlPath) {
  const rows = fs.readFileSync(jsonlPath, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  const byKey = new Map();
  for (const r of rows) byKey.set(r.runKey, r); // latest attempt wins on resume
  const latest = [...byKey.values()];

  const okRows = latest.filter((r) => r.status === "SUCCESS");
  const errRows = latest.filter((r) => r.status !== "SUCCESS");
  const nonCompliant = okRows.filter((r) => !r.audit?.ok);

  console.log(`Total runs: ${latest.length} | SUCCESS: ${okRows.length} | FAILED: ${errRows.length} | Compliant: ${okRows.length - nonCompliant.length}/${okRows.length}`);
  if (errRows.length) {
    console.log("Failed runs:", errRows.map((r) => `${r.runKey} (${r.status}: ${r.error || ""})`).join(", "));
  }
  if (nonCompliant.length) {
    console.log("Non-compliant runs:", nonCompliant.map((r) => `${r.runKey} (${(r.audit?.violations || []).join(";")})`).join(", "));
  }

  // Iter 1 full 5x5 table
  console.log("\n### Full Matrix (Iter 1)");
  console.log("| Model | Arm | Score | Fresh In | Cache Read | Output (Think) | Peak Ctx | Billable 1:0.1:5 | Billable 1:0.1:8 | Dur (s) | Turns | Slices | Compliant | Failed Checks |");
  console.log("|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|");
  const iter1 = okRows.filter((r) => r.iter === 1).sort((a, b) =>
    DEFAULT_MODELS.indexOf(a.model) - DEFAULT_MODELS.indexOf(b.model) ||
    DEFAULT_ARMS.indexOf(a.arm) - DEFAULT_ARMS.indexOf(b.arm)
  );
  for (const r of iter1) {
    const u = r.usage || {};
    const b5 = billableEq(u, 5);
    const b8 = billableEq(u, 8);
    const failed = Object.entries(r.scoring?.checks || {}).filter(([, v]) => !v).map(([k]) => k).join(", ") || "—";
    const sliceStr = r.arm === "v31_7x11_cal" ? `${r.audit?.sourceReadCount || 0} (${r.audit?.totalSliceLines || 0}L)` : String(r.audit?.sourceReadCount || 0);
    console.log(`| ${r.model} | ${r.arm} | ${r.scoring?.score ?? 0}/25 | ${u.input_tokens ?? 0} | ${u.cache_read_tokens ?? 0} | ${u.output_tokens ?? 0} (${u.thinking_tokens ?? 0}) | ${r.audit?.peakContextTokens ?? 0} | ${b5} | ${b8} | ${(r.duration_seconds ?? 0).toFixed(1)} | ${r.num_turns ?? 0} | ${sliceStr} | ${r.audit?.ok ? "YES" : "NO"} | ${failed} |`);
  }

  // Flagship N=3 median/range table
  console.log("\n### Flagship N=3 Variance Summary (Neon & Carbon: native vs v30_6x9_blind vs v31_7x11_pure)");
  console.log("| Model | Arm | N | Scores | Exact 25/25 | Med Fresh In | Med Output (Think) | Med Peak Ctx | Med Billable 1:0.1:5 (min..max) | Med Billable 1:0.1:8 | Med Dur (s) |");
  console.log("|---|---|---:|---|---|---:|---:|---:|---|---:|---:|");
  for (const model of FLAGSHIP_MODELS) {
    for (const arm of FLAGSHIP_ARMS) {
      const grp = okRows.filter((r) => r.model === model && r.arm === arm).sort((a, b) => a.iter - b.iter);
      if (!grp.length) continue;
      const scores = grp.map((r) => `${r.scoring.score}/25`).join(", ");
      const exact = `${grp.filter((r) => r.scoring.score === 25).length}/${grp.length}`;
      const b5s = grp.map((r) => billableEq(r.usage, 5));
      const b8s = grp.map((r) => billableEq(r.usage, 8));
      const medDur = median(grp.map((r) => Math.round((r.duration_seconds || 0) * 10))) / 10;
      console.log(`| ${model} | ${arm} | ${grp.length} | ${scores} | ${exact} | ${median(grp.map((r) => r.usage.input_tokens || 0))} | ${median(grp.map((r) => r.usage.output_tokens || 0))} (${median(grp.map((r) => r.usage.thinking_tokens || 0))}) | ${median(grp.map((r) => r.audit?.peakContextTokens || 0))} | ${median(b5s)} (${Math.min(...b5s)}..${Math.max(...b5s)}) | ${median(b8s)} | ${medDur.toFixed(1)} |`);
    }
  }
}

async function runSelfTest() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-bench-selftest-"));
  try {
    const meta = await prepareWorkspace(tmpDir);
    assert.ok(meta.oracle.totalBytes > 120000, `Expected >120 KB fixture, got ${meta.oracle.totalBytes}`);
    assert.equal(meta.packs.v30_6x9_blind.cellW, 6);
    assert.equal(meta.packs.v30_6x9_blind.cellH, 9);
    assert.equal(meta.packs.p1_6x9_smart.cellW, 6);
    assert.equal(meta.packs.p1_6x9_smart.cellH, 9);
    assert.equal(meta.packs.v31_7x11.cellW, 7);
    assert.equal(meta.packs.v31_7x11.cellH, 11);
    assert.ok(meta.packs.v31_7x11.pageCount <= 20, "v3.1.0 7x11 pack must fit default 20-page cap");

    // Verify 25/25 positive oracle match
    const perfect = {
      ...meta.oracle,
      q3_collision_pair: [["acme:prod", "us", "res"], ["acme", "prod:us", "res"]]
    };
    const pos = scoreAnswer(perfect, meta.oracle);
    assert.equal(pos.score, 25, `Expected 25/25, failed: ${Object.entries(pos.checks).filter(([, v]) => !v).map(([k]) => k)}`);

    // Verify negative controls (wrong role, wrong comment ms, non-colliding pair, wrong Q2 score)
    const broken = {
      ...perfect,
      q3_bypass_role: "superadmin",
      q4_stale_comment_ms: 15000,
      q3_collision_pair: [["a", "b", "c"], ["a", "b", "c"]],
      q2_b: { ...perfect.q2_b, score: 999 }
    };
    const neg = scoreAnswer(broken, meta.oracle);
    assert.equal(neg.score, 21);
    assert.equal(neg.checks.q3a_bypass_role, false);
    assert.equal(neg.checks.q4_stale_comment, false);
    assert.equal(neg.checks.q3b_collision, false);
    assert.equal(neg.checks.q2b_score_acc, false);

    // Verify live model gate check against current lib/px-core.mjs
    const livePx = await import(pathToFileURL(path.join(REPO_ROOT, "lib/px-core.mjs")).href);
    for (const m of DEFAULT_MODELS.slice(0, 4)) {
      assert.equal(livePx.resolvePxModelProfile(m).supported, true, `Expected Gemini 4 supported: ${m}`);
    }
    assert.equal(livePx.resolvePxModelProfile("claude-opus-5-5-high").supported, false, "Claude must fail closed by default");

    // Verify prepareWorkspace refuses non-empty directories without benchmark marker
    const foreignDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-bench-foreign-"));
    try {
      const sentinel = path.join(foreignDir, "keep.txt");
      fs.writeFileSync(sentinel, "do-not-delete\n", "utf8");
      await assert.rejects(() => prepareWorkspace(foreignDir), /without benchmark marker/);
      assert.equal(fs.readFileSync(sentinel, "utf8"), "do-not-delete\n");
    } finally {
      fs.rmSync(foreignDir, { recursive: true, force: true });
    }

    // Verify re-preparing a benchmark-owned directory preserves non-generated sibling files (e.g. results.jsonl)
    const siblingKeep = path.join(tmpDir, "results.jsonl");
    fs.writeFileSync(siblingKeep, "{\"keep\":true}\n", "utf8");
    const meta2 = await prepareWorkspace(tmpDir);
    assert.equal(fs.readFileSync(siblingKeep, "utf8"), "{\"keep\":true}\n");

    // Verify stream audit enforces distinct expected targets and DONE state without errors
    const allSourcesOk = EXPECTED_SOURCE_RELS.map((rel) => ({
      name: "read_file",
      p: path.join(meta2.fixtureDir, rel),
      s: null,
      e: null,
      res: null,
      state: "DONE",
      hasError: false
    }));
    assert.equal(auditStreamEvents({ tools: allSourcesOk }, "native", meta2).ok, true);
    const dupSourceReads = Array.from({ length: 7 }, () => ({ ...allSourcesOk[0] }));
    assert.equal(auditStreamEvents({ tools: dupSourceReads }, "native", meta2).ok, false);
    const failedSourceReads = allSourcesOk.map((t, i) => (i === 0 ? { ...t, state: "ERROR", hasError: true } : t));
    assert.equal(auditStreamEvents({ tools: failedSourceReads }, "native", meta2).ok, false);

    const pk31 = meta2.packs.v31_7x11;
    const allPackOk = [
      { name: "read_file", p: pk31.factsheetPath, s: null, e: null, res: null, state: "DONE", hasError: false },
      ...pk31.pagePaths.map((p) => ({ name: "read_file", p, s: null, e: null, res: "high", state: "DONE", hasError: false }))
    ];
    assert.equal(auditStreamEvents({ tools: allPackOk }, "v31_7x11_pure", meta2).ok, true);
    const dupPackReads = [
      allPackOk[0],
      ...Array.from({ length: pk31.pageCount }, () => ({ ...allPackOk[1] }))
    ];
    assert.equal(auditStreamEvents({ tools: dupPackReads }, "v31_7x11_pure", meta2).ok, false);
    const failedPageRead = allPackOk.map((t, i) => (i === 1 ? { ...t, state: "ERROR", hasError: true } : t));
    assert.equal(auditStreamEvents({ tools: failedPageRead }, "v31_7x11_pure", meta2).ok, false);
    const failedFactsheetRead = allPackOk.map((t, i) => (i === 0 ? { ...t, state: "ERROR", hasError: true } : t));
    assert.equal(auditStreamEvents({ tools: failedFactsheetRead }, "v31_7x11_pure", meta2).ok, false);
    const wrongPackRead = [
      ...allPackOk,
      { name: "read_file", p: meta2.packs.v30_6x9_blind.pagePaths[0], s: null, e: null, res: "high", state: "DONE", hasError: false }
    ];
    assert.equal(auditStreamEvents({ tools: wrongPackRead }, "v31_7x11_pure", meta2).ok, false);
    const calOk = [
      ...allPackOk,
      { name: "read_file", p: path.join(meta2.fixtureDir, EXPECTED_SOURCE_RELS[0]), s: 1, e: 60, res: null, state: "DONE", hasError: false }
    ];
    assert.equal(auditStreamEvents({ tools: calOk }, "v31_7x11_cal", meta2).ok, true);
    const calTooWide = [
      ...allPackOk,
      { name: "read_file", p: path.join(meta2.fixtureDir, EXPECTED_SOURCE_RELS[0]), s: 1, e: 61, res: null, state: "DONE", hasError: false }
    ];
    assert.equal(auditStreamEvents({ tools: calTooWide }, "v31_7x11_cal", meta2).ok, false);

    console.log(JSON.stringify({
      selfTest: "PASS",
      fixtureBytes: meta.oracle.totalBytes,
      fixtureLines: meta.oracle.totalLines,
      packs: Object.fromEntries(Object.entries(meta.packs).map(([k, v]) => [k, `${v.cellW}x${v.cellH} @ ${v.cols} cols, ${v.pageCount} pg, ${v.estSavedPct}% saved, fs=${v.factsheetBytes}B`])),
      oracleSummary: {
        q2_a: meta.oracle.q2_a.auditToken,
        q2_b: meta.oracle.q2_b.auditToken,
        q3_bypass_role: meta.oracle.q3_bypass_role,
        q4_diff: meta.oracle.q4_diff,
        q4_comment_line: meta.oracle.q4_comment_line
      }
    }, null, 2));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) opts[k] = true;
      else { opts[k] = next; i++; }
    }
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts["self-test"]) {
    await runSelfTest();
    return;
  }
  if (opts.prepare) {
    if (typeof opts.prepare !== "string") {
      throw new Error("--prepare requires a directory path argument.");
    }
    const meta = await prepareWorkspace(opts.prepare);
    console.log(JSON.stringify({ prepared: meta.workDir, packs: meta.packs, oracle: meta.oracle }, null, 2));
    return;
  }
  if (opts.summarize) {
    if (typeof opts.summarize !== "string") {
      throw new Error("--summarize requires a JSONL file path argument.");
    }
    summarizeResults(opts.summarize);
    return;
  }
  if (opts.run) {
    if (opts["work-dir"] === true) {
      throw new Error("--work-dir requires a directory path argument.");
    }
    if (opts.out === true) {
      throw new Error("--out requires a file path argument.");
    }
    const workDir = path.resolve(opts["work-dir"] || path.join(os.tmpdir(), "agy-official-bench"));
    const outPath = path.resolve(opts.out || path.join(workDir, "results.jsonl"));
    const metaPath = path.join(workDir, "meta.json");
    let meta;
    if (opts.resume) {
      if (!fs.existsSync(metaPath)) {
        throw new Error(`Cannot --resume: missing ${metaPath}. Run --prepare "${workDir}" or omit --resume on a new/empty directory.`);
      }
      meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    } else {
      meta = await prepareWorkspace(workDir);
    }
    const models = opts.models ? opts.models.split(",").map((s) => s.trim()).filter(Boolean) : DEFAULT_MODELS;
    const arms = opts.arms ? opts.arms.split(",").map((s) => s.trim()).filter(Boolean) : DEFAULT_ARMS;
    const planMode = opts.plan || "official";
    const concurrency = Math.max(1, Math.min(6, Number(opts.concurrency) || 3));
    const timeoutSec = Math.max(60, Number(opts.timeout) || 420);

    const doneKeys = new Set();
    if (opts.resume && fs.existsSync(outPath)) {
      for (const line of fs.readFileSync(outPath, "utf8").split(/\r?\n/).filter(Boolean)) {
        try {
          const rec = JSON.parse(line);
          if (rec.status === "SUCCESS" && rec.audit?.ok) doneKeys.add(rec.runKey);
        } catch {}
      }
    }

    const jobs = buildRunPlan({ planMode, models, arms }).filter((j) => !doneKeys.has(j.runKey));
    console.log(`Starting benchmark: ${jobs.length} pending jobs (skipped ${doneKeys.size} completed, concurrency=${concurrency}, cwd=${workDir})`);

    let nextIdx = 0;
    const worker = async () => {
      while (nextIdx < jobs.length) {
        const job = jobs[nextIdx++];
        const prompt = buildPrompt(job.arm, meta);
        const startIso = new Date().toISOString();
        console.log(`[START ${nextIdx}/${jobs.length}] ${job.runKey}`);
        const res = await runAgySingle({ model: job.model, prompt, cwd: workDir, timeoutSec });
        const p = res.parsed;
        const status = p?.status || (res.exitCode === 0 ? "PARSE_ERROR" : `EXIT_${res.exitCode}`);
        const ans = p?.response ? extractJsonBlock(p.response) : null;
        const scoring = scoreAnswer(ans, meta.oracle);
        const audit = auditStreamEvents(res.streamAudit, job.arm, meta);
        const record = {
          runKey: job.runKey,
          model: job.model,
          arm: job.arm,
          iter: job.iter,
          startedAt: startIso,
          completedAt: new Date().toISOString(),
          conversation_id: p?.conversation_id || null,
          status,
          exitCode: res.exitCode,
          duration_seconds: p?.duration_seconds ?? Number((res.wallMs / 1000).toFixed(3)),
          num_turns: audit.modelTurns || p?.num_turns || null,
          usage: p?.usage || null,
          scoring,
          audit,
          error: status === "SUCCESS" ? null : (p?.error || res.stderr || res.stdoutTail).slice(0, 300)
        };
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.appendFileSync(outPath, JSON.stringify(record) + "\n", "utf8");
        console.log(`[DONE] ${job.runKey} | ${status} | score=${scoring.score}/25 | in=${record.usage?.input_tokens ?? "-"} out=${record.usage?.output_tokens ?? "-"} think=${record.usage?.thinking_tokens ?? "-"} b5=${record.usage ? billableEq(record.usage, 5) : "-"} | dur=${record.duration_seconds}s | compliant=${audit.ok}`);
      }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, () => worker()));
    console.log(`\nFinished batch. Summary from ${outPath}:`);
    summarizeResults(outPath);
    return;
  }
  console.error("Usage: node scripts/bench-visual-pack.mjs (--self-test | --prepare <dir> | --run ... | --summarize <jsonl>)");
  process.exit(2);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
