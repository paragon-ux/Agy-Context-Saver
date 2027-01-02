#!/usr/bin/env node
/** Unit & Invariant Tests for lib/px-core.mjs (Visual Context Pack Engine). */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { isProtectedVisualTargetPath } from "../lib/path-guards.mjs";
import { readPersistedPxModeDetailed, resolveAgyPxModeWithSource, writePersistedPxMode } from "../scripts/state-dir.mjs";
import {
  PX_ATLAS_SHA256,
  PX_ATLAS_RAW_SHA256,
  PX_MIN_PACK_BYTES,
  PX_AUTO_PACK_MIN_BYTES,
  getAtlasInfo,
  loadSpleenAtlas,
  verifySpleenAtlas,
  resolvePxModelProfile,
  encodeGrayPngSync,
  renderTextToPngPages,
  buildCodeFactsheet,
  classifyPackFile,
  clampFactsheetForJson,
  isSkippablePackPath,
  isIndentationSensitivePath,
  isDiffEntryLabel,
  formatSourceEntries,
  packEntriesToVisual,
  formatVisualPackSummary,
  resolveAgyPxMode,
  readLastModelFromTranscript
} from "../lib/px-core.mjs";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-px-core-test-"));

function parsePngIhdr(buf) {
  assert.deepEqual([...buf.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], "PNG signature");
  assert.equal(buf.subarray(12, 16).toString("ascii"), "IHDR", "IHDR chunk");
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    bitDepth: buf[24],
    colorType: buf[25]
  };
}

try {
  // 1. Compact gzipped Spleen 5x8 atlas integrity
  const info = getAtlasInfo();
  assert.equal(info.cellW, 5);
  assert.equal(info.cellH, 8);
  assert.ok(info.glyphCount >= 500, `Expected >=500 glyphs, got ${info.glyphCount}`);
  assert.equal(info.hasNewlineSentinel, true, "Atlas must include U+21B5 newline sentinel");
  assert.equal(info.hasTabMarker, true, "Atlas must include U+2192 tab marker");
  const atlas = loadSpleenAtlas();
  assert.equal(atlas.glyphs.has("A".codePointAt(0)), true);
  assert.equal(atlas.glyphs.has("0".codePointAt(0)), true);
  assert.equal(atlas.glyphs.has("8".codePointAt(0)), true);

  // 2. Model profile resolution & safety gating
  assert.equal(resolvePxModelProfile("").profile, "gemini");
  assert.equal(resolvePxModelProfile("auto").inferred, true);
  assert.equal(resolvePxModelProfile("gemini-4-neon-xhigh").profile, "gemini");
  assert.equal(resolvePxModelProfile("gemini-4-neon-xhigh").cellWBonus, 2);
  assert.equal(resolvePxModelProfile("gemini-4-neon-xhigh").cellHBonus, 3);
  assert.equal(resolvePxModelProfile("gemini-4-neon-xhigh").cols, 222);
  assert.equal(resolvePxModelProfile("gemini-4-neon-xhigh").maxPagesDefault, 20);
  assert.equal(resolvePxModelProfile("gemini-helium-high").profile, "gemini");
  assert.equal(resolvePxModelProfile("gemini-4-hydrogen-high").profile, "gemini");
  assert.equal(resolvePxModelProfile("google/gemini-3.8-flash").supported, false);
  assert.equal(resolvePxModelProfile("claude-opus-5-6").supported, false);
  assert.equal(resolvePxModelProfile("claude-fable-5").supported, false);
  assert.equal(resolvePxModelProfile("claude-sonnet-5-5").supported, false);
  assert.equal(resolvePxModelProfile("claude-haiku-5-5").supported, false);
  assert.equal(resolvePxModelProfile("gpt-6-astra").supported, false);

  // 3. Pure-Node PNG encoder (1-bit PLTE + 8-bit grayscale fallback)
  const mono = new Uint8Array(16 * 8).fill(255);
  mono[0] = 0;
  const pngMono = encodeGrayPngSync(mono, 16, 8);
  const ihdrMono = parsePngIhdr(pngMono);
  assert.equal(ihdrMono.width, 16);
  assert.equal(ihdrMono.height, 8);
  assert.equal(ihdrMono.bitDepth, 1);
  assert.equal(ihdrMono.colorType, 3);

  const grad = new Uint8Array(32 * 4);
  for (let i = 0; i < grad.length; i++) grad[i] = i * 2;
  const pngGray = encodeGrayPngSync(grad, 32, 4);
  const ihdrGray = parsePngIhdr(pngGray);
  assert.equal(ihdrGray.width, 32);
  assert.equal(ihdrGray.height, 4);
  assert.equal(ihdrGray.bitDepth, 8);
  assert.equal(ihdrGray.colorType, 0);

  // 4. Code-tuned verbatim factsheet captures all 4 real live-benchmark failure modes
  const apSrc = fs.readFileSync(path.join(rootDir, "lib", "access-policy.mjs"), "utf8");
  const boSrc = fs.readFileSync(path.join(rootDir, "lib", "backoff.mjs"), "utf8");
  const tgSrc = fs.readFileSync(path.join(rootDir, "scripts", "hook", "task-guard.mjs"), "utf8");
  const realEntries = [
    { label: "lib/access-policy.mjs", content: apSrc },
    { label: "lib/backoff.mjs", content: boSrc },
    { label: "scripts/hook/task-guard.mjs", content: tgSrc }
  ];
  const fsOut = buildCodeFactsheet(realEntries);
  assert.ok(fsOut.text.includes("REMOTE_CI_BUCKET_TTL_MS = 15 * 60 * 1000"), "Must bind REMOTE_CI_BUCKET_TTL_MS = 15 * 60 * 1000");
  assert.ok(fsOut.text.includes("SESSION_FILE_RE = /^agy-session-([a-zA-Z0-9_-]+)\\.json$/"), "Must preserve exact SESSION_FILE_RE");
  assert.ok(fsOut.text.includes("ANALYZE_EXPR_DENY_RE = /\\\\\\(|#"), "Must preserve exact ANALYZE_EXPR_DENY_RE");
  assert.ok(fsOut.text.includes("for (let n = 1; n <= 10000; n++)"), "Must preserve exact loop bound n = 1; n <= 10000");
  assert.ok(fsOut.bytes <= 6144, `Factsheet exceeded 6144 B cap (${fsOut.bytes} B)`);

  // 5. File classifier rejects lockfiles, minified, binary, and high-non-ASCII files
  assert.equal(classifyPackFile("package-lock.json", Buffer.from("{}"), atlas).reason, "lockfile_or_minified");
  assert.equal(classifyPackFile("dist/app.min.js", Buffer.from("var a=1;"), atlas).reason, "lockfile_or_minified");
  assert.equal(classifyPackFile("bin/data.bin", Buffer.from([0x01, 0x00, 0x02]), atlas).reason, "binary");
  assert.equal(classifyPackFile("bundle.js", Buffer.from("x".repeat(6000)), atlas).reason, "minified_long_lines");
  assert.equal(classifyPackFile("cjk.txt", Buffer.from("你好世界测试文本".repeat(50)), atlas).reason, "high_non_ascii_density");
  assert.equal(classifyPackFile("lib/backoff.mjs", Buffer.from(boSrc), atlas).eligible, true);

  // 6. Profitability floor & unsupported model gating
  const tooSmall = packEntriesToVisual([{ label: "tiny.js", content: "export const X = 1;\n" }], { model: "gemini-4-neon" });
  assert.equal(tooSmall.applied, false);
  assert.equal(tooSmall.reason, "below_min_bytes");
  assert.equal(tooSmall.minBytes, PX_MIN_PACK_BYTES);

  const badModel = packEntriesToVisual(realEntries, { model: "claude-sonnet-5-5" });
  assert.equal(badModel.applied, false);
  assert.equal(badModel.reason, "unsupported_model");

  // 7. End-to-end visual pack on real 85 KB ACS code -> <=1568x728 line-numbered PNGs + inline <= 9.2 KB summary
  const packed = packEntriesToVisual(realEntries, { model: "gemini-4-neon-xhigh", outBaseDir: tmpRoot });
  assert.equal(packed.applied, true);
  assert.ok(packed.pages.length >= 5 && packed.pages.length <= 9, `Expected 5-9 pages at 7x11, got ${packed.pages.length}`);
  assert.ok(packed.manifest.estSavedPct >= 50, `Expected >=50% est savings at 7x11, got ${packed.manifest.estSavedPct}%`);
  for (const pPath of packed.pagePaths) {
    assert.ok(fs.existsSync(pPath), `Missing rendered page ${pPath}`);
    const ihdr = parsePngIhdr(fs.readFileSync(pPath));
    assert.ok(ihdr.width <= 1568 && ihdr.height <= 728, `Page exceeds 1568x728 cap: ${ihdr.width}x${ihdr.height}`);
  }
  assert.ok(fs.existsSync(packed.factsheetPath));
  assert.ok(fs.existsSync(packed.manifestPath));

  const summary = formatVisualPackSummary(packed, { kind: "code" });
  assert.ok(Buffer.byteLength(summary, "utf8") <= 9200, `Inline summary exceeded 9,200 B (${Buffer.byteLength(summary, "utf8")} B)`);
  assert.ok(summary.includes("REMOTE_CI_BUCKET_TTL_MS = 15 * 60 * 1000"));
  assert.ok(summary.includes("MediaResolution: \"high\""));
  assert.equal(summary.includes("Trust the PNG pages"), false, "Summary must not overstate raw pixel reliability");
  assert.match(summary, /Never guess un-factsheeted inline literals.*`<= 60` lines/i, "Summary must require narrow <=60L slices for un-factsheeted literals/comments/edits");

  // 8. Unicode spillover preserves non-ASCII, combining marks, and zero-width chars verbatim
  const uniSample = "const GREETING = 'hello';\n// 日本語コメント: 保持テスト\nconst cafe\u0301 = 'accent';\nconst zw\u200Bvar = 1;\n" + "const filler = 123456;\n".repeat(1200);
  const uniRender = renderTextToPngPages(uniSample, { model: "gemini-4-neon" });
  assert.ok(uniRender.unicodeSpillover.some((l) => l.includes("日本語コメント")), "Unicode line should spill into factsheet");
  assert.ok(uniRender.unicodeSpillover.some((l) => l.includes("cafe\u0301")), "Combining mark line must spill verbatim");
  assert.ok(uniRender.unicodeSpillover.some((l) => l.includes("zw\u200Bvar")), "Zero-width char line must spill verbatim");

  // 9. Claude models decline by default; explicit --force uses claude-spaced (+2px row height)
  const claudeBlocked = packEntriesToVisual(realEntries, { model: "claude-opus-5-6" });
  assert.equal(claudeBlocked.applied, false);
  assert.equal(claudeBlocked.reason, "unsupported_model");
  const spaced = packEntriesToVisual(realEntries, { model: "claude-opus-5-6", force: true });
  assert.equal(spaced.applied, true);
  assert.equal(spaced.manifest.profile, "claude-spaced");
  assert.equal(spaced.manifest.cellH, 10);
  assert.equal(packed.manifest.cellW, 7);
  assert.equal(packed.manifest.cellH, 11);
  const denseClaude = renderTextToPngPages(realEntries.map((e) => e.content).join("\n"), {
    profile: { profile: "claude-dense", supported: true, cols: 312, maxHeightPx: 728, cellWBonus: 0, cellHBonus: 0, estTokensPerPage: 1456, maxPagesDefault: 20 }
  });
  assert.ok(spaced.pages.length >= denseClaude.pages.length, "Claude spaced (+2px) profile should use >= claude-dense pages");

  // 10. End-to-end CLI: agy-context pack (help <= 105 cols, JSON output, protected path refusal)
  const cliPath = path.join(rootDir, "bin", "agy-context.mjs");
  const hookPath = path.join(rootDir, "scripts", "execution-guard-hook.mjs");
  const isoHome = path.join(tmpRoot, "iso-home");
  const isoState = path.join(tmpRoot, "iso-state");
  const isoBrain = path.join(isoHome, ".gemini", "antigravity", "brain");
  const isoConv = "44444444-4444-4444-8444-444444444444";
  const isoLogDir = path.join(isoBrain, isoConv, ".system_generated", "logs");
  fs.mkdirSync(isoLogDir, { recursive: true });
  const isoEnv = { ...process.env, HOME: isoHome, USERPROFILE: isoHome, XDG_STATE_HOME: isoState, LOCALAPPDATA: isoState, ANTIGRAVITY_CONVERSATION_ID: isoConv };

  const packHelp = execFileSync(process.execPath, [cliPath, "pack", "--help"], { encoding: "utf8", env: isoEnv });
  assert.ok(Math.max(...packHelp.split(/\r?\n/).map((l) => l.length)) <= 105, "pack --help exceeds 105 cols");

  // Active session on Turn 1 (no transcript.jsonl model yet, no --model) must fail closed
  const turn1UnresolvedRaw = execFileSync(
    process.execPath,
    [cliPath, "pack", "lib/access-policy.mjs", "lib/backoff.mjs", "scripts/hook/task-guard.mjs", "--out-dir", path.join(tmpRoot, "turn1-out"), "--json"],
    { cwd: rootDir, encoding: "utf8", env: isoEnv }
  );
  const turn1Unresolved = JSON.parse(turn1UnresolvedRaw);
  assert.equal(turn1Unresolved.applied, false, "Active session with unresolved Turn-1 model must fail closed");
  assert.equal(turn1Unresolved.reason, "unresolved_model");

  // Seed active session transcript with verified model so subsequent isoEnv CLI runs resolve model naturally
  fs.writeFileSync(
    path.join(isoLogDir, "transcript.jsonl"),
    JSON.stringify({ step_index: 0, type: "PLANNER_RESPONSE", status: "DONE", model: "gemini-4-neon-high", content: "init" }) + "\n"
  );

  const packOutDir = path.join(tmpRoot, "cli-pack-out");
  const packJsonRaw = execFileSync(
    process.execPath,
    [cliPath, "pack", "lib/access-policy.mjs", "lib/backoff.mjs", "scripts/hook/task-guard.mjs", "--out-dir", packOutDir, "--json"],
    { cwd: rootDir, encoding: "utf8", env: isoEnv }
  );
  const packJson = JSON.parse(packJsonRaw);
  assert.equal(packJson.applied, true);
  assert.ok(packJson.pagePaths.length >= 3 && packJson.pagePaths.every((p) => fs.existsSync(p)));
  assert.ok(packJson.factsheet.includes("REMOTE_CI_BUCKET_TTL_MS = 15 * 60 * 1000"));
  assert.equal(typeof packJson.factsheetBytes, "number");
  assert.equal(packJson.factsheetTruncated, false, "Small pack --json keeps the whole factsheet inline");

  // Protected path refusal on agy-context pack + own scratch --out-dir allow / foreign brain --out-dir deny
  let blockedInternal = false;
  try {
    execFileSync(process.execPath, [cliPath, "pack", path.join(isoLogDir, "transcript.jsonl"), "--force"], { encoding: "utf8", env: isoEnv, stdio: "pipe" });
  } catch (err) {
    blockedInternal = /protected/i.test(String(err.stderr || err.message));
  }
  assert.equal(blockedInternal, true, "agy-context pack must refuse .system_generated paths");

  const ownScratchOut = path.join(isoBrain, isoConv, "scratch", "custom-px");
  const ownScratchRes = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", "lib/access-policy.mjs", "lib/backoff.mjs", "--out-dir", ownScratchOut, "--json"],
    { cwd: rootDir, encoding: "utf8", env: isoEnv }
  ));
  assert.equal(ownScratchRes.applied, true, "own scratch/ --out-dir must be allowed");

  let blockedForeignOut = false;
  try {
    const foreignOut = path.join(isoBrain, "55555555-5555-4555-8555-555555555555", "scratch", "px");
    execFileSync(process.execPath, [cliPath, "pack", "lib/access-policy.mjs", "lib/backoff.mjs", "--out-dir", foreignOut], { cwd: rootDir, encoding: "utf8", env: isoEnv, stdio: "pipe" });
  } catch (err) {
    blockedForeignOut = /outside own scratch/i.test(String(err.stderr || err.message));
  }
  assert.equal(blockedForeignOut, true, "foreign brain --out-dir must be refused");

  // 11. End-to-end CLI: agy-context transcript export --visual --pre-compaction
  const synthRecs = [
    { step_index: 0, type: "USER_INPUT", status: "DONE", content: "Investigate architecture and compact at step 140" },
    ...Array.from({ length: 140 }, (_, idx) => ({
      step_index: idx + 1,
      type: idx % 2 === 0 ? "PLANNER_RESPONSE" : "GENERIC",
      ...(idx % 2 === 0 ? { model: "gemini-4-neon-high" } : {}),
      status: "DONE",
      content: `Pre-compaction step ${idx + 1}: verifying REMOTE_CI_BUCKET_TTL_MS=900000 and pipe|backslash\\escape check payload ${"abcdef0123456789".repeat(12)}`
    })),
    { step_index: 141, type: "CHECKPOINT", status: "DONE", content: "Compaction checkpoint summary" },
    { step_index: 142, type: "PLANNER_RESPONSE", model: "gemini-4-neon-high", status: "DONE", content: "Post-compaction step 142 should be excluded by --pre-compaction" }
  ];
  const synthJsonl = synthRecs.map((r) => JSON.stringify(r)).join("\n") + "\n";
  fs.writeFileSync(path.join(isoLogDir, "transcript.jsonl"), synthJsonl);
  fs.writeFileSync(path.join(isoLogDir, "transcript_full.jsonl"), synthJsonl);

  const visExpRaw = execFileSync(
    process.execPath,
    [cliPath, "transcript", "export", isoConv, "--visual", "--pre-compaction", "--json"],
    { encoding: "utf8", env: isoEnv }
  );
  const visExp = JSON.parse(visExpRaw);
  assert.equal(visExp.applied, true, `transcript export --visual --pre-compaction must apply: ${visExpRaw}`);
  assert.equal(visExp.preCompactionCutoff, 141);
  assert.ok(visExp.pagePaths.length >= 1 && visExp.pagePaths.every((p) => fs.existsSync(p)));
  assert.ok(visExp.outDir.includes(path.join(isoConv, "scratch", "px")));

  // 12. PreToolUse Hook: read_many_files auto-pack on >=64 KiB + AGY_PX_MODE=off fallback + shell-guard --visual governance
  const runHook = (payload, extraEnv = {}) => JSON.parse(
    execFileSync(process.execPath, [hookPath], {
      input: JSON.stringify(payload),
      encoding: "utf8",
      env: { ...isoEnv, ...extraEnv }
    })
  );
  const autoPackHook = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    modelName: "gemini-4-neon-xhigh",
    artifactDirectoryPath: path.join(isoBrain, isoConv),
    toolCall: {
      name: "read_many_files",
      args: { paths: ["lib/access-policy.mjs", "lib/backoff.mjs", "scripts/hook/task-guard.mjs"] }
    }
  });
  assert.equal(autoPackHook.decision, "deny");
  assert.match(autoPackHook.reason, /auto-packed into dense visual pages/i);
  assert.match(autoPackHook.reason, /REMOTE_CI_BUCKET_TTL_MS = 15 \* 60 \* 1000/);

  const optOutHook = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    modelName: "gemini-4-neon-xhigh",
    toolCall: {
      name: "read_many_files",
      args: { paths: ["lib/access-policy.mjs", "lib/backoff.mjs"] }
    }
  }, { AGY_PX_MODE: "off" });
  assert.equal(optOutHook.decision, "deny");
  assert.doesNotMatch(optOutHook.reason, /auto-packed/i);
  assert.match(optOutHook.reason, /read_file/);

  const weakModelHook = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    modelName: "claude-sonnet-5-5",
    toolCall: {
      name: "read_many_files",
      args: { paths: ["lib/access-policy.mjs", "lib/backoff.mjs"] }
    }
  });
  assert.equal(weakModelHook.decision, "deny");
  assert.doesNotMatch(weakModelHook.reason, /auto-packed/i);

  const allowVisualExportHook = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    toolCall: { name: "run_command", args: { CommandLine: "agy-context transcript export current --visual --pre-compaction" } }
  });
  assert.equal(allowVisualExportHook.decision, "allow", `shell-guard should allow --visual export: ${JSON.stringify(allowVisualExportHook)}`);

  const conflictVisualHook = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    toolCall: { name: "run_command", args: { CommandLine: "agy-context transcript export current --visual --user-export" } }
  });
  assert.equal(conflictVisualHook.decision, "deny", "shell-guard must deny conflicting --visual --user-export");

  // 13. Scratch-dir hygiene & checkpoint slicing: preserve unrelated pack-backup dir, reject symlinked outBaseDir, >500 post-checkpoint steps
  const userOut = path.join(tmpRoot, "user-out-preserve");
  const unrelatedDir = path.join(userOut, "pack-backup");
  fs.mkdirSync(unrelatedDir, { recursive: true });
  fs.writeFileSync(path.join(unrelatedDir, "keep.txt"), "important");
  const oldTime = new Date(Date.now() - 48 * 60 * 60 * 1000);
  fs.utimesSync(unrelatedDir, oldTime, oldTime);
  execFileSync(process.execPath, [cliPath, "pack", "lib/access-policy.mjs", "lib/backoff.mjs", "--out-dir", userOut, "--include", "**/*.mjs"], { cwd: rootDir, encoding: "utf8", env: isoEnv });
  assert.equal(fs.existsSync(path.join(unrelatedDir, "keep.txt")), true, "Unrelated pack-backup dir in --out-dir must never be deleted");

  if (process.platform !== "win32") {
    const symTarget = path.join(tmpRoot, "sym-real");
    const symOut = path.join(tmpRoot, "sym-out");
    fs.mkdirSync(symTarget, { recursive: true });
    fs.symlinkSync(symTarget, symOut);
    assert.throws(
      () => packEntriesToVisual(realEntries, { model: "gemini-4-neon", outBaseDir: symOut }),
      /symlink/i,
      "Symlinked outBaseDir must be refused"
    );
  }

  // >500 post-checkpoint steps: --pre-compaction must still locate checkpoint before limit slicing
  const bigConv = "66666666-6666-4666-8666-666666666666";
  const bigLogDir = path.join(isoBrain, bigConv, ".system_generated", "logs");
  fs.mkdirSync(bigLogDir, { recursive: true });
  const bigRecs = [
    { step_index: 0, type: "USER_INPUT", status: "DONE", content: "Start long pre-compaction session" },
    ...Array.from({ length: 130 }, (_, idx) => ({
      step_index: idx + 1, type: "GENERIC", status: "DONE",
      content: `Early pre-compaction record ${idx + 1} with marker PRE_COMPACT_OK_${idx}`
    })),
    { step_index: 131, type: "CHECKPOINT", status: "DONE", content: "Compaction boundary at 131" },
    ...Array.from({ length: 520 }, (_, idx) => ({
      step_index: 132 + idx, type: "GENERIC", status: "DONE",
      content: `Post-compaction step ${132 + idx} must NOT hide checkpoint 131`
    }))
  ];
  const bigJsonl = bigRecs.map((r) => JSON.stringify(r)).join("\n") + "\n";
  fs.writeFileSync(path.join(bigLogDir, "transcript.jsonl"), bigJsonl);
  fs.writeFileSync(path.join(bigLogDir, "transcript_full.jsonl"), bigJsonl);
  const bigVis = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "transcript", "export", bigConv, "--visual", "--pre-compaction", "--force", "--json"],
    { encoding: "utf8", env: { ...isoEnv, ANTIGRAVITY_CONVERSATION_ID: bigConv } }
  ));
  assert.equal(bigVis.applied, true);
  assert.equal(bigVis.preCompactionCutoff, 131, "--pre-compaction must find checkpoint 131 even with 520 post-checkpoint steps");

  // --git must filter out tracked protected paths and honor --exclude globs
  const gitTmp = path.join(tmpRoot, "git-filter-repo");
  fs.mkdirSync(path.join(gitTmp, ".system_generated", "logs"), { recursive: true });
  fs.mkdirSync(path.join(gitTmp, "src"), { recursive: true });
  const gitCfg = ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "-c", "core.safecrlf=false"];
  execFileSync("git", ["init", "-q"], { cwd: gitTmp });
  fs.writeFileSync(path.join(gitTmp, "src", "keep.js"), "export const KEEP_TOKEN = 1;\n");
  fs.writeFileSync(path.join(gitTmp, "src", "skip.test.js"), "export const SKIP_TOKEN = 1;\n");
  fs.writeFileSync(path.join(gitTmp, ".system_generated", "logs", "transcript.jsonl"), "{\"secret\":\"v1\"}\n");
  execFileSync("git", [...gitCfg, "add", "-A"], { cwd: gitTmp });
  execFileSync("git", [...gitCfg, "commit", "-q", "-m", "init"], { cwd: gitTmp });
  fs.writeFileSync(path.join(gitTmp, "src", "keep.js"), "export const KEEP_TOKEN = 2;\n" + "// line\n".repeat(400));
  fs.writeFileSync(path.join(gitTmp, "src", "extra.js"), "export const EXTRA_LIMIT = 9000;\n");
  fs.writeFileSync(path.join(gitTmp, "src", "skip.test.js"), "export const SKIP_TOKEN = 9999;\n");
  fs.writeFileSync(path.join(gitTmp, ".system_generated", "logs", "transcript.jsonl"), "{\"secret\":\"LEAK_DO_NOT_PACK\"}\n");
  const gitPackRes = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", "--git", "--exclude", "**/*.test.js", "--force", "--out-dir", path.join(tmpRoot, "git-pack-out"), "--json"],
    { cwd: gitTmp, encoding: "utf8", env: isoEnv }
  ));
  assert.equal(gitPackRes.applied, true);
  assert.ok(gitPackRes.manifest.entries.some((f) => f.label === "git-diff:HEAD"), "--git must include git-diff:HEAD");
  assert.ok(gitPackRes.factsheet.includes("EXTRA_LIMIT = 9000"), "--git must include eligible untracked code");
  assert.ok(!gitPackRes.factsheet.includes("LEAK_DO_NOT_PACK"), "--git must exclude protected .system_generated paths");
  assert.ok(!gitPackRes.factsheet.includes("SKIP_TOKEN"), "--git must honor --exclude globs");
  assert.ok(gitPackRes.manifest.skipped.some((s) => s.reason === "protected"), "--git must record skipped protected path");

  // 14. Output permission & CLI scan bounds: existing --out-dir perms preserved, --git from subfolder + trailing-space filenames, directory scan cap notice, and whole-summary maxInlineBytes bound
  if (process.platform !== "win32") {
    const sharedOut = path.join(tmpRoot, "shared-out-0755");
    fs.mkdirSync(sharedOut, { recursive: true, mode: 0o755 });
    fs.chmodSync(sharedOut, 0o755);
    const sharedPack = packEntriesToVisual(realEntries, { model: "gemini-4-neon", outBaseDir: sharedOut, prune: false });
    assert.equal(fs.statSync(sharedOut).mode & 0o777, 0o755, "Existing user --out-dir permissions must be preserved");
    assert.equal(fs.statSync(sharedPack.outDir).mode & 0o777, 0o700, "Pack-owned child dir must remain 0700");

    // Trailing-space tracked file + --git invoked from repo subfolder (src/)
    const spacedName = "spaced .js";
    fs.writeFileSync(path.join(gitTmp, "src", spacedName), "export const SPACED_VAL = 1000;\n");
    execFileSync("git", [...gitCfg, "add", path.join("src", spacedName)], { cwd: gitTmp });
    execFileSync("git", [...gitCfg, "commit", "-q", "-m", "add spaced"], { cwd: gitTmp });
    fs.writeFileSync(path.join(gitTmp, "src", spacedName), "export const SPACED_VAL = 2000;\n" + "// pad\n".repeat(100));
  }
  const subGitRes = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", "--git", "--force", "--out-dir", path.join(tmpRoot, "sub-git-out"), "--json"],
    { cwd: path.join(gitTmp, "src"), encoding: "utf8", env: isoEnv }
  ));
  assert.equal(subGitRes.applied, true, "--git must succeed when invoked from a repo subfolder");
  assert.ok(subGitRes.manifest.entries.some((e) => e.label === "git-diff:HEAD"), "--git from subfolder must include repo diff");

  // Directory scan cap notice + lockfiles/binaries skipped before consuming 256-file budget
  const bigDir = path.join(tmpRoot, "dir-cap-fixture");
  fs.mkdirSync(bigDir, { recursive: true });
  for (let i = 0; i < 10; i++) fs.writeFileSync(path.join(bigDir, `asset-${i}.png`), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  for (let i = 0; i < 262; i++) fs.writeFileSync(path.join(bigDir, `mod-${String(i).padStart(3, "0")}.js`), `export const V_${i} = ${1000 + i};\n`);
  const capRes = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", bigDir, "--force", "--out-dir", path.join(tmpRoot, "cap-pack-out"), "--json"],
    { cwd: tmpRoot, encoding: "utf8", env: isoEnv }
  ));
  assert.equal(capRes.applied, true);
  assert.equal(capRes.manifest.entryCount, 256, "Binaries must not starve the 256-file source cap");
  assert.ok(capRes.manifest.skipped.some((s) => s.reason === "max_file_cap"), "Directory scan cap must be recorded in skipped");
  assert.ok(Array.isArray(capRes.notices) && capRes.notices.some((n) => /truncated/i.test(n)), "Directory scan cap must emit an actionable notice");

  // Whole-summary maxInlineBytes bound even with 32 pages and 300-char paths
  const longDir = "/a/very/long/workspace/path/" + "segment-".repeat(36);
  const fakeHugePack = {
    ...packed,
    pagePaths: Array.from({ length: 32 }, (_, i) => `${longDir}page-${String(i + 1).padStart(3, "0")}.png`),
    factsheetPath: `${longDir}factsheet.txt`,
    manifestPath: `${longDir}manifest.json`
  };
  const boundedSummary = formatVisualPackSummary(fakeHugePack, { maxInlineBytes: 4000, kind: "code" });
  assert.ok(Buffer.byteLength(boundedSummary, "utf8") <= 4000, `Whole summary must stay <= 4000 B (got ${Buffer.byteLength(boundedSummary, "utf8")} B)`);
  assert.ok(boundedSummary.includes("full page list in"), "Overflowing page list must direct reader to manifest.json");

  // 15. Bounded skipped metadata: cap skipped examples (no spread crash) + preserve manifest link despite huge skipped labels
  const manyAssetsDir = path.join(tmpRoot, "many-assets-fixture");
  fs.mkdirSync(manyAssetsDir, { recursive: true });
  for (let i = 0; i < 80; i++) fs.writeFileSync(path.join(manyAssetsDir, `img-${String(i).padStart(3, "0")}.png`), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  fs.writeFileSync(path.join(manyAssetsDir, "app.js"), "export const REAL_CODE = 12345;\n".repeat(40));
  const manyRes = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", manyAssetsDir, "--force", "--out-dir", path.join(tmpRoot, "many-assets-out"), "--json"],
    { cwd: tmpRoot, encoding: "utf8", env: isoEnv }
  ));
  assert.equal(manyRes.applied, true);
  assert.ok(manyRes.manifest.skipped.length <= 66, `Skipped examples must stay bounded (got ${manyRes.manifest.skipped.length})`);
  assert.ok(manyRes.manifest.skipped.some((s) => s.reason === "skipped_overflow"), "Overflowed skipped assets must record summary count");

  const hugeSkippedPack = {
    ...packed,
    pagePaths: [`${longDir}page-001.png`],
    factsheetPath: `${longDir}factsheet.txt`,
    manifestPath: `${longDir}manifest.json`,
    manifest: {
      ...packed.manifest,
      skipped: Array.from({ length: 8 }, (_, i) => ({ label: `${"x".repeat(980)}-${i}.png`, reason: "binary" }))
    }
  };
  const hugeSkipSummary = formatVisualPackSummary(hugeSkippedPack, { maxInlineBytes: 9100, kind: "code" });
  assert.ok(Buffer.byteLength(hugeSkipSummary, "utf8") <= 9100);
  assert.ok(
    hugeSkipSummary.includes(hugeSkippedPack.pagePaths[0]) || hugeSkipSummary.includes(hugeSkippedPack.manifestPath),
    "Summary with huge skipped paths must still include page or manifest output link"
  );

  // 16. Security hardening: secret exclusions, .gitignore respect, symlink containment, <symlink>/sub, self-only pack --out-dir, uninstall cache cleanup
  assert.equal(classifyPackFile(".env", Buffer.from("API_KEY=secret123\n"), atlas).reason, "secret_file");
  assert.equal(classifyPackFile("config/.env.production", Buffer.from("DB_PASS=secret\n"), atlas).reason, "secret_file");
  assert.equal(classifyPackFile("certs/tls.pem", Buffer.from("PRIVATE KEY\n"), atlas).reason, "secret_file");
  assert.equal(classifyPackFile("certs/server.key", Buffer.from("PRIVATE KEY\n"), atlas).reason, "secret_file");
  assert.equal(classifyPackFile(".npmrc", Buffer.from("//registry/:_authToken=tok\n"), atlas).reason, "secret_file");
  assert.equal(classifyPackFile("gcp-credentials.json", Buffer.from("{\"private_key\":\"x\"}\n"), atlas).reason, "secret_file");
  assert.equal(classifyPackFile("config/secrets.yaml", Buffer.from("token: abc\n"), atlas).reason, "secret_file");
  assert.equal(classifyPackFile(".env.example", Buffer.from("API_KEY=placeholder\n"), atlas).eligible, true);

  // .gitignore respected during directory walk & secret files never enter factsheet
  const secRepo = path.join(tmpRoot, "sec-gitignore-repo");
  fs.mkdirSync(path.join(secRepo, "src"), { recursive: true });
  fs.mkdirSync(path.join(secRepo, "ignored-dir"), { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: secRepo });
  fs.writeFileSync(path.join(secRepo, ".gitignore"), "ignored-dir/\nlocal.secret.txt\n.env.local\n");
  fs.writeFileSync(path.join(secRepo, ".env"), "STRIPE_SECRET_KEY=sk_live_never_pack\n");
  fs.writeFileSync(path.join(secRepo, ".env.local"), "LOCAL_SECRET=local_never_pack\n");
  fs.writeFileSync(path.join(secRepo, "ignored-dir", "notes.js"), "export const IGNORED_CONST = 7777;\n");
  fs.writeFileSync(path.join(secRepo, "src", "app.js"), "export const PUBLIC_LIMIT = 4200;\n" + "// line\n".repeat(40));
  execFileSync("git", [...gitCfg, "add", ".gitignore", "src/app.js"], { cwd: secRepo });
  execFileSync("git", [...gitCfg, "commit", "-q", "-m", "init"], { cwd: secRepo });
  const secPackRes = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", ".", "--force", "--out-dir", path.join(tmpRoot, "sec-pack-out"), "--json"],
    { cwd: secRepo, encoding: "utf8", env: isoEnv }
  ));
  assert.equal(secPackRes.applied, true);
  assert.ok(secPackRes.factsheet.includes("PUBLIC_LIMIT = 4200"));
  assert.ok(!secPackRes.factsheet.includes("STRIPE_SECRET_KEY"), ".env secrets must never appear in factsheet");
  assert.ok(!secPackRes.factsheet.includes("LOCAL_SECRET"), "gitignored .env.local must never appear in factsheet");
  assert.ok(!secPackRes.factsheet.includes("IGNORED_CONST"), "gitignored directory files must not be packed");
  assert.ok(secPackRes.manifest.skipped.some((s) => s.label === ".env" && s.reason === "secret_file"), ".env must be skipped as secret_file");

  if (process.platform !== "win32") {
    // Intermediate symlink escape: <symlink>/nonexistent-sub must be refused by both packEntriesToVisual and CLI --out-dir
    const escTarget = path.join(tmpRoot, "esc-real");
    const escLink = path.join(tmpRoot, "esc-link");
    fs.mkdirSync(escTarget, { recursive: true });
    fs.symlinkSync(escTarget, escLink);
    assert.throws(
      () => packEntriesToVisual(realEntries, { model: "gemini-4-neon", outBaseDir: path.join(escLink, "nonexistent-sub") }),
      /symlink/i,
      "Intermediate symlink <symlink>/nonexistent-sub must be refused"
    );
    assert.equal(fs.existsSync(path.join(escTarget, "nonexistent-sub")), false, "Refused <symlink>/nonexistent-sub must not create subdir in target");

    let cliSymSubBlocked = false;
    try {
      execFileSync(process.execPath, [cliPath, "pack", "lib/access-policy.mjs", "lib/backoff.mjs", "--out-dir", path.join(escLink, "cli-sub")], { cwd: rootDir, encoding: "utf8", env: isoEnv, stdio: "pipe" });
    } catch (err) {
      cliSymSubBlocked = /symlink/i.test(String(err.stderr || err.message));
    }
    assert.equal(cliSymSubBlocked, true, "CLI --out-dir <symlink>/nonexistent-sub must be refused");

    // Workspace-escaping read symlink must be refused on explicit CLI pack and skipped on read_many_files auto-pack
    const outsideFile = path.join(tmpRoot, "outside-secret.txt");
    fs.writeFileSync(outsideFile, "OUTSIDE_TOKEN=do_not_escape\n".repeat(40));
    const wsLink = path.join(secRepo, "escape-link.txt");
    fs.symlinkSync(outsideFile, wsLink);
    let readSymBlocked = false;
    try {
      execFileSync(process.execPath, [cliPath, "pack", "escape-link.txt", "--force"], { cwd: secRepo, encoding: "utf8", env: isoEnv, stdio: "pipe" });
    } catch (err) {
      readSymBlocked = /symlink escaping/i.test(String(err.stderr || err.message));
    }
    assert.equal(readSymBlocked, true, "Workspace-escaping read symlink must be refused");

    const escAutoPackHook = runHook({
      conversationId: isoConv,
      cwd: secRepo,
      workspacePath: secRepo,
      modelName: "gemini-4-neon-xhigh",
      toolCall: {
        name: "read_many_files",
        args: { paths: ["escape-link.txt", "src/app.js"] }
      }
    });
    assert.equal(escAutoPackHook.decision, "deny");
    assert.doesNotMatch(escAutoPackHook.reason, /auto-packed/i, "read_many_files with escaping symlink must not auto-pack");
  }

  // shell-guard enforces self-only --out-dir containment on agy-context pack
  const selfOnlyChild = "77777777-7777-4777-8777-777777777777";
  const selfOnlyLogDir = path.join(isoBrain, selfOnlyChild, ".system_generated", "logs");
  fs.mkdirSync(selfOnlyLogDir, { recursive: true });
  fs.writeFileSync(
    path.join(selfOnlyLogDir, "transcript.jsonl"),
    JSON.stringify({
      step_index: 0,
      type: "SYSTEM_MESSAGE",
      status: "DONE",
      content: `[Message] timestamp=2026-12-31T00:00:00Z sender=${isoConv} priority=MESSAGE_PRIORITY_HIGH content=[agy-transcript-access: self-only]\nInspect src/ safely.`
    }) + "\n"
  );
  const selfOnlyBadPack = runHook({
    conversationId: selfOnlyChild,
    cwd: rootDir,
    toolCall: { name: "run_command", args: { CommandLine: "agy-context pack lib/ --out-dir ./outside-pack" } }
  });
  assert.equal(selfOnlyBadPack.decision, "deny", "self-only child must be denied non-scratch pack --out-dir");
  assert.match(selfOnlyBadPack.reason, /self-only mode/i);

  const selfOnlyGoodPack = runHook({
    conversationId: selfOnlyChild,
    cwd: rootDir,
    toolCall: { name: "run_command", args: { CommandLine: "agy-context pack lib/ --out-dir ./scratch/px-out" } }
  });
  assert.equal(selfOnlyGoodPack.decision, "allow", `self-only child scratch/ --out-dir must be allowed: ${JSON.stringify(selfOnlyGoodPack)}`);

  const selfOnlyBadVisualExport = runHook({
    conversationId: selfOnlyChild,
    cwd: rootDir,
    toolCall: { name: "run_command", args: { CommandLine: "agy-context transcript export current --visual --out-dir ./outside-vis" } }
  });
  assert.equal(selfOnlyBadVisualExport.decision, "deny", "self-only child must be denied non-scratch transcript export --visual --out-dir");
  assert.match(selfOnlyBadVisualExport.reason, /self-only mode/i);

  const protectedVisualExportOut = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    toolCall: { name: "run_command", args: { CommandLine: "agy-context transcript export current --visual --out-dir ~/.gemini/config" } }
  });
  assert.equal(protectedVisualExportOut.decision, "deny", "transcript export --visual --out-dir ~/.gemini/config must be denied");

  // agy-context uninstall removes ~/.gemini/cache/agy-context-px cleanly
  const pxCacheTestDir = path.join(isoHome, ".gemini", "cache", "agy-context-px", "pack-0123456789ab");
  fs.mkdirSync(pxCacheTestDir, { recursive: true });
  fs.writeFileSync(path.join(pxCacheTestDir, "manifest.json"), "{}\n");
  execFileSync(process.execPath, [cliPath, "uninstall"], {
    cwd: rootDir,
    encoding: "utf8",
    env: { ...isoEnv, AGY_TEST_PROFILE_DIR: isoHome }
  });
  assert.equal(fs.existsSync(path.join(isoHome, ".gemini", "cache", "agy-context-px")), false, "uninstall must remove ~/.gemini/cache/agy-context-px");

  // 17. Control plane: AGY_PX_MODE=off/manual/auto, --model propagation, transcript-tail fallback, fail-closed auto-pack
  assert.equal(resolveAgyPxMode("off"), "off");
  assert.equal(resolveAgyPxMode("OFF"), "off");
  assert.equal(resolveAgyPxMode("0"), "off");
  assert.equal(resolveAgyPxMode("false"), "off");
  assert.equal(resolveAgyPxMode("disabled"), "off");
  assert.equal(resolveAgyPxMode("manual"), "manual");
  assert.equal(resolveAgyPxMode("MANUAL"), "manual");
  assert.equal(resolveAgyPxMode(""), "auto");
  assert.equal(resolveAgyPxMode(undefined), "auto");

  // Expanded live Antigravity model slugs & dot-versioned Claude IDs (excludes speculative/unmeasured models)
  assert.equal(resolvePxModelProfile("gemini-hydrogen-high").profile, "gemini");
  assert.equal(resolvePxModelProfile("gemini-4-hydrogen-high").profile, "gemini");
  assert.equal(resolvePxModelProfile("gemini-4-hydrogen-lite").supported, false, "Unverified hydrogen lite variant must fail closed");
  assert.equal(resolvePxModelProfile("gemini-neon-high").profile, "gemini");
  assert.equal(resolvePxModelProfile("gemini-carbon-high").profile, "gemini");
  assert.equal(resolvePxModelProfile("gemini-pro-orchestrator-neon").profile, "gemini");
  assert.equal(resolvePxModelProfile("Orchestrator (Neon)").profile, "gemini");
  assert.equal(resolvePxModelProfile("Orchestrator (Carbon)").profile, "gemini");
  assert.equal(resolvePxModelProfile("Gemini 4 Pro").profile, "gemini");
  assert.equal(resolvePxModelProfile("Gemini 4 Flash").profile, "gemini");
  assert.equal(resolvePxModelProfile("Gemini 4 Hydrogen").profile, "gemini");
  assert.equal(resolvePxModelProfile("Gemini Hydrogen (High)").profile, "gemini");
  assert.equal(resolvePxModelProfile("claude-opus-5.6").supported, false);
  assert.equal(resolvePxModelProfile("claude-fable-5.2").supported, false);
  assert.equal(resolvePxModelProfile("claude-fable-5-3").supported, false);
  assert.equal(resolvePxModelProfile("claude-fable-5.3").supported, false);
  assert.equal(resolvePxModelProfile("claude-fable-5-5").supported, false);
  assert.equal(resolvePxModelProfile("gemini-5-pro").supported, false, "Unreleased gemini-5 must not be pre-allowlisted");
  assert.equal(resolvePxModelProfile("gemini-3.6-flash").supported, false, "Gemini 3.x Flash must fail closed under Gemini-4-only default gate");
  assert.equal(resolvePxModelProfile("gemini-3.7-flash").supported, false);
  assert.equal(resolvePxModelProfile("gemini-3.8-flash").supported, false);
  assert.equal(resolvePxModelProfile("gemini-3.9-flash").supported, false, "Unreleased gemini-3.9 must not be pre-allowlisted");
  assert.equal(resolvePxModelProfile("gemini-3.8-pro").supported, false);
  assert.equal(resolvePxModelProfile("gemini-4-flash-lite").supported, false, "Unverified lite variants must fail closed");
  assert.equal(resolvePxModelProfile("claude-opus-5-5-high").supported, false);
  assert.equal(resolvePxModelProfile("claude-sonnet-5-5-high").supported, false);

  // read_file >= 64 KiB denial suggests agy-context pack ONLY for eligible workspace code on Gemini 4 in auto mode
  const readHintGem = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    modelName: "gemini-4-neon-xhigh",
    toolCall: { name: "read_file", args: { Path: path.join(rootDir, "lib/px-core.mjs") } }
  });
  assert.equal(readHintGem.decision, "deny");
  assert.match(readHintGem.reason, /agy-context pack lib\/px-core\.mjs \[more paths\.\.\.\]/, "Gemini 4 >= 64 KiB read_file denial in auto mode must suggest agy-context pack");

  const readHintSlice = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    modelName: "gemini-4-neon-xhigh",
    toolCall: { name: "read_file", args: { Path: path.join(rootDir, "lib/px-core.mjs"), StartLine: 1, EndLine: 900 } }
  });
  assert.equal(readHintSlice.decision, "deny");
  assert.match(readHintSlice.reason, /agy-context pack lib\/px-core\.mjs/, "Oversized slice denial on >= 64 KiB file must also suggest agy-context pack");

  const readHintInvalidSlice = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    modelName: "gemini-4-neon-xhigh",
    toolCall: { name: "read_file", args: { Path: path.join(rootDir, "lib/px-core.mjs"), StartLine: 50, EndLine: 10 } }
  });
  assert.equal(readHintInvalidSlice.decision, "deny");
  assert.doesNotMatch(readHintInvalidSlice.reason, /agy-context pack/, "Invalid slice range denial must not append pack hint");

  const readHintSub64k = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    modelName: "gemini-4-neon-xhigh",
    toolCall: { name: "read_file", args: { Path: path.join(rootDir, "lib/access-policy.mjs") } }
  });
  assert.equal(readHintSub64k.decision, "deny");
  assert.doesNotMatch(readHintSub64k.reason, /agy-context pack/, "Files between 45 KiB and 64 KiB must not show >= 64 KiB pack hint");

  const noModelHintConv = "66666666-6666-4666-8666-666666666666";
  for (const [nonGemModel, cid] of [["claude-opus-5-6", isoConv], ["claude-sonnet-5-5", isoConv], ["google/gemini-3.8-flash", isoConv], ["", noModelHintConv]]) {
    const readHintNonGem = runHook({
      conversationId: cid,
      cwd: rootDir,
      modelName: nonGemModel,
      toolCall: { name: "read_file", args: { Path: path.join(rootDir, "lib/px-core.mjs") } }
    });
    assert.equal(readHintNonGem.decision, "deny");
    assert.doesNotMatch(readHintNonGem.reason, /agy-context pack/, `Non-Gemini-4 model '${nonGemModel}' must not receive read_file pack hint`);
  }

  for (const modeVal of ["off", "manual"]) {
    const readHintMode = runHook({
      conversationId: isoConv,
      cwd: rootDir,
      modelName: "gemini-4-neon-xhigh",
      toolCall: { name: "read_file", args: { Path: path.join(rootDir, "lib/px-core.mjs") } }
    }, { AGY_PX_MODE: modeVal });
    assert.equal(readHintMode.decision, "deny");
    assert.doesNotMatch(readHintMode.reason, /agy-context pack/, `AGY_PX_MODE=${modeVal} must suppress read_file pack hint`);
  }

  // Skippable path/content (>= 64 KiB lockfile, minified, binary, high-non-ASCII) and > 1 MiB files must not receive pack hint; shell metacharacters must be single-quoted
  const hintWs = path.join(tmpRoot, "read-hint-ws");
  fs.mkdirSync(path.join(hintWs, "routes"), { recursive: true });
  const hintLock = path.join(hintWs, "package-lock.json");
  const hintTooBig = path.join(hintWs, "too_big.js");
  const hintSpaced = path.join(hintWs, "big module.js");
  const hintDollar = path.join(hintWs, "routes", "$slug.tsx");
  const hintMinified = path.join(hintWs, "bundle.js");
  const hintBinary = path.join(hintWs, "blob.js");
  const hintCjk = path.join(hintWs, "cjk.js");
  fs.writeFileSync(hintLock, "{\n" + '  "k": "vvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvv",\n'.repeat(1300) + "}\n");
  fs.writeFileSync(hintTooBig, "export const X = 1;\n".repeat(60000));
  fs.writeFileSync(hintSpaced, "export const SPACED_BIG = 1;\n".repeat(2600));
  fs.writeFileSync(hintDollar, "export const ROUTE_SLUG = 1;\n".repeat(2600));
  fs.writeFileSync(hintMinified, "var a=1;".repeat(9000) + "\n");
  fs.writeFileSync(hintBinary, Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x00, 0x01]), Buffer.from("export const B = 1;\n".repeat(3500))]));
  fs.writeFileSync(hintCjk, "// 你好世界测试文本这是一段中文注释\n".repeat(2000));
  for (const [desc, fp] of [["lockfile", hintLock], ["> 1 MiB file", hintTooBig], ["minified bundle", hintMinified], ["binary file", hintBinary], ["high-non-ASCII file", hintCjk]]) {
    const res = runHook({ conversationId: isoConv, cwd: hintWs, modelName: "gemini-4-neon-xhigh", toolCall: { name: "read_file", args: { Path: fp } } });
    assert.equal(res.decision, "deny");
    assert.doesNotMatch(res.reason, /agy-context pack/, `${desc} must not receive read_file pack hint`);
  }
  const readHintSpacedRes = runHook({ conversationId: isoConv, cwd: hintWs, modelName: "gemini-4-neon-xhigh", toolCall: { name: "read_file", args: { Path: hintSpaced } } });
  assert.equal(readHintSpacedRes.decision, "deny");
  assert.match(readHintSpacedRes.reason, /`agy-context pack 'big module\.js' \[more paths\.\.\.\]`/, "Spaced path in read_file pack hint must be single-quoted");
  const readHintDollarRes = runHook({ conversationId: isoConv, cwd: hintWs, modelName: "gemini-4-neon-xhigh", toolCall: { name: "read_file", args: { Path: hintDollar } } });
  assert.equal(readHintDollarRes.decision, "deny");
  assert.match(readHintDollarRes.reason, /`agy-context pack 'routes\/\$slug\.tsx' \[more paths\.\.\.\]`/, "Path containing '$' must be single-quoted so the shell does not expand variables");

  // read_many_files on non-Gemini-4 model (including Claude Opus 5.6) must neither auto-pack nor suggest agy-context pack
  const readManyClaude = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    modelName: "claude-opus-5-6",
    toolCall: { name: "read_many_files", args: { paths: ["lib/access-policy.mjs", "lib/backoff.mjs", "scripts/hook/task-guard.mjs"] } }
  });
  assert.equal(readManyClaude.decision, "deny");
  assert.doesNotMatch(readManyClaude.reason, /auto-packed|agy-context pack/i, "Claude read_many_files must not auto-pack or suggest agy-context pack");

  // AGY_PX_MODE=OFF / 0 disables read_many_files auto-pack (and omits pack hint), shell-guard pack/visual, and CLI pack unless --force
  const optOutUpperHook = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    modelName: "gemini-4-neon-xhigh",
    toolCall: { name: "read_many_files", args: { paths: ["lib/access-policy.mjs", "lib/backoff.mjs"] } }
  }, { AGY_PX_MODE: "OFF" });
  assert.equal(optOutUpperHook.decision, "deny");
  assert.doesNotMatch(optOutUpperHook.reason, /auto-packed/i);
  assert.doesNotMatch(optOutUpperHook.reason, /agy-context pack/i, "AGY_PX_MODE=OFF must not nudge agy-context pack");

  const manualAutoHook = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    modelName: "gemini-4-neon-xhigh",
    toolCall: { name: "read_many_files", args: { paths: ["lib/access-policy.mjs", "lib/backoff.mjs"] } }
  }, { AGY_PX_MODE: "manual" });
  assert.equal(manualAutoHook.decision, "deny");
  assert.doesNotMatch(manualAutoHook.reason, /auto-packed/i, "AGY_PX_MODE=manual must disable read_many_files auto-pack");
  assert.doesNotMatch(manualAutoHook.reason, /agy-context pack/i, "AGY_PX_MODE=manual must omit spontaneous pack nudge");

  const manualPackShellHook = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    modelName: "gemini-4-neon-high",
    toolCall: { name: "run_command", args: { CommandLine: "agy-context pack lib/access-policy.mjs lib/backoff.mjs" } }
  }, { AGY_PX_MODE: "manual" });
  assert.equal(manualPackShellHook.decision, "force_ask", "AGY_PX_MODE=manual must require confirmation on spontaneous agent agy-context pack");
  assert.match(manualPackShellHook.reason, /manual mode/i);
  assert.match(manualPackShellHook.overwrite?.CommandLine || "", /--model gemini-4-neon-high/);

  const offPackShellHook = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    modelName: "gemini-4-neon-high",
    toolCall: { name: "run_command", args: { CommandLine: "agy-context pack lib/access-policy.mjs lib/backoff.mjs" } }
  }, { AGY_PX_MODE: "0" });
  assert.equal(offPackShellHook.decision, "deny", "AGY_PX_MODE=0 must block spontaneous agy-context pack");
  assert.match(offPackShellHook.reason, /AGY_PX_MODE=off/i);
  assert.doesNotMatch(offPackShellHook.reason, /--force/i, "AGY_PX_MODE=off hook denial must never advertise --force bypass");

  const offPackForceHook = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    modelName: "gemini-4-neon-high",
    toolCall: { name: "run_command", args: { CommandLine: "agy-context pack lib/access-policy.mjs lib/backoff.mjs --force" } }
  }, { AGY_PX_MODE: "off" });
  assert.equal(offPackForceHook.decision, "deny", "AGY_PX_MODE=off must be non-overridable inside PreToolUse even with --force");
  assert.doesNotMatch(offPackForceHook.reason, /--force/i);

  const offVisualExportHook = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    modelName: "gemini-4-neon-high",
    toolCall: { name: "run_command", args: { CommandLine: "agy-context transcript export current --visual --force" } }
  }, { AGY_PX_MODE: "false" });
  assert.equal(offVisualExportHook.decision, "deny", "AGY_PX_MODE=false must block transcript export --visual in hook even with --force");
  assert.doesNotMatch(offVisualExportHook.reason, /--force/i);

  const offCliJson = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", "lib/access-policy.mjs", "lib/backoff.mjs", "--json"],
    { cwd: rootDir, encoding: "utf8", env: { ...isoEnv, AGY_PX_MODE: "OFF" } }
  ));
  assert.equal(offCliJson.applied, false);
  assert.equal(offCliJson.reason, "disabled_by_env");

  // shell-guard injects --model onto agy-context pack and transcript export --visual
  const injectPackClaude = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    modelName: "claude-opus-5-6",
    toolCall: { name: "run_command", args: { CommandLine: "agy-context pack lib/access-policy.mjs lib/backoff.mjs" } }
  });
  assert.equal(injectPackClaude.decision, "allow");
  assert.match(String(injectPackClaude.overwrite?.CommandLine || ""), /--model claude-opus-5-6\b/, "shell-guard must inject --model on agy-context pack");

  const injectVisualClaude = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    modelName: "claude-opus-5-6",
    toolCall: { name: "run_command", args: { CommandLine: "agy-context transcript export current --visual --pre-compaction" } }
  });
  assert.equal(injectVisualClaude.decision, "allow");
  assert.match(String(injectVisualClaude.overwrite?.CommandLine || ""), /--model claude-opus-5-6\b/, "shell-guard must inject --model on transcript export --visual");

  // Fail-closed read_many_files auto-pack when modelName is empty/auto and transcript has no model
  const noModelConv = "77777777-7777-4777-8777-777777777777";
  const failClosedNoModel = runHook({
    conversationId: noModelConv,
    cwd: rootDir,
    modelName: "",
    toolCall: { name: "read_many_files", args: { paths: ["lib/access-policy.mjs", "lib/backoff.mjs", "scripts/hook/task-guard.mjs"] } }
  });
  assert.equal(failClosedNoModel.decision, "deny");
  assert.doesNotMatch(failClosedNoModel.reason, /auto-packed/i, "Missing modelName with no transcript model must fail closed");

  // Transcript-tail model fallback resolves "auto" -> concrete model for hooks AND direct CLI
  const tailConv = "88888888-8888-4888-8888-888888888888";
  const tailLogDir = path.join(isoBrain, tailConv, ".system_generated", "logs");
  fs.mkdirSync(tailLogDir, { recursive: true });
  const tailTranscript = path.join(tailLogDir, "transcript.jsonl");
  fs.writeFileSync(
    tailTranscript,
    [
      JSON.stringify({ step_index: 0, type: "USER_INPUT", status: "DONE", content: "Check files" }),
      JSON.stringify({ step_index: 1, type: "PLANNER_RESPONSE", status: "DONE", model: "gemini-4-neon-high", content: "Reading..." })
    ].join("\n") + "\n"
  );
  const autoResolvedHook = runHook({
    conversationId: tailConv,
    cwd: rootDir,
    modelName: "auto",
    transcriptPath: tailTranscript,
    artifactDirectoryPath: path.join(isoBrain, tailConv),
    toolCall: { name: "read_many_files", args: { paths: ["lib/access-policy.mjs", "lib/backoff.mjs", "scripts/hook/task-guard.mjs"] } }
  });
  assert.equal(autoResolvedHook.decision, "deny");
  assert.match(autoResolvedHook.reason, /auto-packed into dense visual pages/i, "modelName='auto' with gemini-4-neon-high in transcript tail must auto-pack");

  // Transcript tail with weak model (claude-sonnet-5-5-high) causes BOTH auto-pack and bare CLI pack to decline
  const weakConv = "99999999-9999-4999-8999-999999999999";
  const weakLogDir = path.join(isoBrain, weakConv, ".system_generated", "logs");
  fs.mkdirSync(weakLogDir, { recursive: true });
  const weakTranscript = path.join(weakLogDir, "transcript.jsonl");
  fs.writeFileSync(
    weakTranscript,
    JSON.stringify({ step_index: 1, type: "PLANNER_RESPONSE", status: "DONE", model: "claude-sonnet-5-5-high", content: "Hi" }) + "\n"
  );
  const weakAutoHook = runHook({
    conversationId: weakConv,
    cwd: rootDir,
    modelName: "auto",
    transcriptPath: weakTranscript,
    toolCall: { name: "read_many_files", args: { paths: ["lib/access-policy.mjs", "lib/backoff.mjs", "scripts/hook/task-guard.mjs"] } }
  });
  assert.equal(weakAutoHook.decision, "deny");
  assert.doesNotMatch(weakAutoHook.reason, /auto-packed/i, "modelName='auto' with claude-sonnet-5-5 in transcript tail must not auto-pack");

  const weakCliJson = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", "lib/access-policy.mjs", "lib/backoff.mjs", "--json"],
    { cwd: rootDir, encoding: "utf8", env: { ...isoEnv, ANTIGRAVITY_CONVERSATION_ID: weakConv } }
  ));
  assert.equal(weakCliJson.applied, false);
  assert.equal(weakCliJson.reason, "unsupported_model", "Bare CLI pack in weak-model session must decline via transcript-tail model");

  // 18. Deep security & shell-guard regressions: SSH/tfstate denylist, in-workspace secret symlink, symlinked cwd .gitignore, tracked .env in --git,
  //     shell-guard alias/non-canonical/cd-tracker/wrapper/quoted-display-name/redirect hardening, empty wsRoot fail-closed, uninstall symlink safety, status --json
  assert.equal(isSkippablePackPath("keys/id_ed25519_prod"), "secret_file", "Suffixed SSH private key must be skipped");
  assert.equal(isSkippablePackPath("keys/id_rsa-deploy"), "secret_file", "Hyphenated SSH private key must be skipped");
  assert.equal(isSkippablePackPath("keys/id_ed25519_prod.pub"), null, "Public SSH key (.pub) must remain allowed");
  assert.equal(isSkippablePackPath("infra/terraform.tfstate.1700.backup"), "secret_file", "Rotated tfstate backup must be skipped");

  // Tracked .env in --git must still be skipped as secret_file while packing legitimate modified files
  fs.appendFileSync(path.join(secRepo, "src", "app.js"), "export const EXTRA_PUBLIC = 9999;\n");
  execFileSync("git", [...gitCfg, "add", "-f", ".env"], { cwd: secRepo });
  const gitTrackedSecret = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", "--git", "--force", "--out-dir", path.join(tmpRoot, "git-secret-out"), "--json"],
    { cwd: secRepo, encoding: "utf8", env: isoEnv }
  ));
  assert.equal(gitTrackedSecret.applied, true);
  assert.ok(gitTrackedSecret.manifest.entries.some((f) => f.label === "git-diff:HEAD"), "--git must still pack legitimate diff for src/app.js");
  assert.ok(!String(gitTrackedSecret.factsheet || "").includes("STRIPE_SECRET_KEY"), "Tracked .env in --git must never leak into factsheet");
  assert.ok(
    (gitTrackedSecret.manifest?.skipped || []).some((s) => s.label === ".env" && s.reason === "secret_file"),
    "Tracked .env in --git must be excluded as secret_file"
  );
  execFileSync("git", ["reset", "-q", "HEAD", ".env"], { cwd: secRepo });
  execFileSync("git", ["checkout", "--", "src/app.js"], { cwd: secRepo });

  if (process.platform !== "win32") {
    // In-workspace symlink pointing to .env (harmless.txt -> .env) must be skipped by BOTH CLI and read_many_files
    const harmlessLink = path.join(secRepo, "harmless.txt");
    fs.symlinkSync(path.join(secRepo, ".env"), harmlessLink);
    const cliHarmlessRes = JSON.parse(execFileSync(
      process.execPath,
      [cliPath, "pack", "harmless.txt", "src/app.js", "--force", "--out-dir", path.join(tmpRoot, "harmless-link-out"), "--json"],
      { cwd: secRepo, encoding: "utf8", env: isoEnv }
    ));
    assert.ok(!String(cliHarmlessRes.factsheet || "").includes("STRIPE_SECRET_KEY"), "In-workspace symlink to .env must not leak into CLI pack");
    assert.ok(cliHarmlessRes.manifest.skipped.some((s) => s.label === "harmless.txt" && s.reason === "secret_file"), "In-workspace symlink to .env must be recorded as secret_file");

    const rmfHarmlessHook = runHook({
      conversationId: isoConv,
      cwd: secRepo,
      workspacePath: secRepo,
      modelName: "gemini-4-neon-xhigh",
      toolCall: { name: "read_many_files", args: { paths: ["harmless.txt", "src/app.js"] } }
    });
    assert.equal(rmfHarmlessHook.decision, "deny");
    assert.doesNotMatch(rmfHarmlessHook.reason, /STRIPE_SECRET_KEY/, "read_many_files must never pack in-workspace symlink targeting .env");

    // Symlinked workspace root alias must still honor .gitignore and reject workspace escapes
    const secRepoLink = path.join(tmpRoot, "sec-repo-symlink");
    fs.symlinkSync(secRepo, secRepoLink);
    const symCwdRes = JSON.parse(execFileSync(
      process.execPath,
      [cliPath, "pack", ".", "--force", "--out-dir", path.join(tmpRoot, "sym-cwd-out"), "--json"],
      { cwd: secRepoLink, encoding: "utf8", env: isoEnv }
    ));
    assert.equal(symCwdRes.applied, true);
    assert.ok(!symCwdRes.factsheet.includes("IGNORED_CONST"), "Symlinked workspace root must still respect .gitignore");
    assert.ok(!symCwdRes.factsheet.includes("STRIPE_SECRET_KEY"), "Symlinked workspace root must still exclude .env");

    // Symlinked ~/.gemini/cache/agy-context-px must NOT be followed or wiped on uninstall
    const victimDir = path.join(tmpRoot, "uninstall-victim");
    fs.mkdirSync(victimDir, { recursive: true });
    fs.writeFileSync(path.join(victimDir, "keep.txt"), "do-not-delete\n");
    const pxCacheLink = path.join(isoHome, ".gemini", "cache", "agy-context-px");
    fs.mkdirSync(path.dirname(pxCacheLink), { recursive: true });
    fs.symlinkSync(victimDir, pxCacheLink);
    execFileSync(process.execPath, [cliPath, "uninstall"], {
      cwd: rootDir,
      encoding: "utf8",
      env: { ...isoEnv, AGY_TEST_PROFILE_DIR: isoHome }
    });
    assert.equal(fs.existsSync(path.join(victimDir, "keep.txt")), true, "uninstall must never follow symlinked ~/.gemini/cache/agy-context-px");
  }

  // Empty wsRoot in read_many_files must fail closed (never auto-pack)
  const emptyWsHook = runHook({
    conversationId: isoConv,
    cwd: "",
    workspacePath: "",
    workspacePaths: [],
    modelName: "gemini-4-neon-xhigh",
    toolCall: { name: "read_many_files", args: { paths: [path.join(rootDir, "lib", "access-policy.mjs"), path.join(rootDir, "lib", "backoff.mjs")] } }
  });
  assert.equal(emptyWsHook.decision, "deny");
  assert.doesNotMatch(emptyWsHook.reason, /auto-packed/i, "Empty wsRoot must fail closed and never auto-pack");

  // shell-guard hardening: static alias expansion, non-canonical binary path, cd CWD tracking, wrapper non-corruption, quoted display name, redirect placement
  const aliasSelfOnlyDeny = runHook({
    conversationId: selfOnlyChild,
    cwd: rootDir,
    toolCall: { name: "run_command", args: { CommandLine: "C=agy-context; $C pack lib/ --out-dir ./outside-alias" } }
  });
  assert.equal(aliasSelfOnlyDeny.decision, "deny", "Static variable alias to agy-context pack must still enforce self-only --out-dir");

  const nonCanonSelfOnlyDeny = runHook({
    conversationId: selfOnlyChild,
    cwd: rootDir,
    toolCall: { name: "run_command", args: { CommandLine: "node ./bin/../bin/agy-context.mjs pack lib/ --out-dir ./outside-noncanon" } }
  });
  assert.equal(nonCanonSelfOnlyDeny.decision, "deny", "Non-canonical agy-context path must still enforce self-only --out-dir");

  const nonCanonOffDeny = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    modelName: "gemini-4-neon-high",
    toolCall: { name: "run_command", args: { CommandLine: "node ./bin/../bin/agy-context.mjs pack lib/" } }
  }, { AGY_PX_MODE: "off" });
  assert.equal(nonCanonOffDeny.decision, "deny", "Non-canonical agy-context path must still enforce AGY_PX_MODE=off");

  const cdEscapeSelfOnlyDeny = runHook({
    conversationId: selfOnlyChild,
    cwd: rootDir,
    toolCall: { name: "run_command", args: { CommandLine: `cd ${JSON.stringify(os.tmpdir())} && agy-context pack ${JSON.stringify(path.join(rootDir, "lib"))} --out-dir ./scratch/px-out` } }
  });
  assert.equal(cdEscapeSelfOnlyDeny.decision, "deny", "cd /tmp && agy-context pack --out-dir ./scratch/... must be denied in self-only mode");

  const bashWrapperNoCorrupt = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    modelName: "claude-opus-5-6",
    toolCall: { name: "run_command", args: { CommandLine: "bash -c 'agy-context pack lib/access-policy.mjs lib/backoff.mjs'" } }
  });
  assert.equal(bashWrapperNoCorrupt.decision, "allow");
  assert.equal(bashWrapperNoCorrupt.overwrite?.CommandLine, undefined, "bash -c wrapped agy-context pack must not be corrupted by --model rewrite");

  const substNoCorrupt = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    modelName: "claude-opus-5-6",
    toolCall: { name: "run_command", args: { CommandLine: "echo $(agy-context pack lib/access-policy.mjs lib/backoff.mjs)" } }
  });
  assert.equal(substNoCorrupt.decision, "allow");
  assert.equal(substNoCorrupt.overwrite?.CommandLine, undefined, "Command substitution $(agy-context pack ...) must not be corrupted by --model rewrite");

  const quotedDisplayNameHook = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    modelName: "Claude Opus 5.6",
    toolCall: { name: "run_command", args: { CommandLine: "agy-context pack lib/access-policy.mjs lib/backoff.mjs" } }
  });
  assert.equal(quotedDisplayNameHook.decision, "allow");
  assert.match(String(quotedDisplayNameHook.overwrite?.CommandLine || ""), /--model "Claude Opus 5\.6"/, "Display-name model with spaces must be injected double-quoted");

  const quotedWeakDisplayHook = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    modelName: "Claude Sonnet 5.5",
    toolCall: { name: "run_command", args: { CommandLine: "agy-context pack lib/access-policy.mjs lib/backoff.mjs" } }
  });
  assert.equal(quotedWeakDisplayHook.decision, "allow");
  assert.match(String(quotedWeakDisplayHook.overwrite?.CommandLine || ""), /--model "Claude Sonnet 5\.5"/, "Unsupported display-name model must also be propagated so CLI declines");
  assert.equal(resolvePxModelProfile("Claude Sonnet 5.5").supported, false);

  const packRedirInject = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    modelName: "claude-opus-5-6",
    toolCall: { name: "run_command", args: { CommandLine: "agy-context pack lib/access-policy.mjs 2>/dev/null" } }
  });
  assert.equal(packRedirInject.decision, "allow");
  assert.match(String(packRedirInject.overwrite?.CommandLine || ""), /--model claude-opus-5-6\s+2>\/dev\/null$/, "Pack --model must be inserted before trailing redirection");

  const visualRedirInject = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    modelName: "claude-opus-5-6",
    toolCall: { name: "run_command", args: { CommandLine: "agy-context transcript export current --visual 2>/dev/null" } }
  });
  assert.equal(visualRedirInject.decision, "allow");
  assert.match(String(visualRedirInject.overwrite?.CommandLine || ""), /--model claude-opus-5-6\s+2>\/dev\/null$/, "Visual export --model must be inserted before trailing redirection");

  // status --json exposes visualPack mode via shared resolveAgyPxMode
  const statusRun = spawnSync(
    process.execPath,
    [cliPath, "status", "--json"],
    { cwd: rootDir, encoding: "utf8", env: { ...isoEnv, AGY_PX_MODE: "MANUAL", AGY_TEST_PROFILE_DIR: isoHome } }
  );
  const statusJson = JSON.parse(statusRun.stdout);
  assert.equal(statusJson.details?.visualPack?.mode, "manual", "status --json must report AGY_PX_MODE=MANUAL as 'manual'");
  assert.equal(statusJson.details?.visualPack?.atlasPresent, false, "status --json in empty profile must check installed pluginDest (not repoRoot)");
  assert.equal(statusJson.details?.visualPack?.atlasIntegrityOk, false);

  // 19. Engine & CLI fidelity: factsheet cap invariant + counts.dropped, multi-language extractors,
  //     Python/YAML indentation preservation, 2-bit/4-bit PLTE pixel decode, --diff/positional/lockfile/unborn HEAD,
  //     --no-line-numbers, --max-pages truncation, not_profitable, and backslash glob matching.

  // 19a. Factsheet strict maxBytes saturation invariant + counts.dropped surfaced in summary
  const denseLines = [];
  for (let i = 0; i < 80; i++) {
    denseLines.push(`const CONST_ITEM_${i} = ${1000 + i};`);
    denseLines.push(`const rxItem${i} = /^token_${i}_[a-z0-9]+$/i;`);
    denseLines.push(`for (let i = 0; i < ${20 + i}; i++) { run(${i}); }`);
  }
  const satFactsheet = buildCodeFactsheet(
    [{ label: "dense.js", content: denseLines.join("\n") }],
    { maxBytes: 1024 }
  );
  assert.ok(satFactsheet.bytes <= 1024, `Factsheet must strictly honor maxBytes<=1024 (got ${satFactsheet.bytes})`);
  assert.ok(satFactsheet.counts.dropped > 0, "Saturated factsheet must report dropped > 0");
  const satSummary = formatVisualPackSummary(
    {
      ...packed,
      factsheet: satFactsheet,
      manifest: { ...packed.manifest, factsheetBytes: satFactsheet.bytes, factsheetCounts: satFactsheet.counts }
    },
    { maxInlineBytes: 9000, kind: "code" }
  );
  assert.match(satSummary, /Factsheet cap notice:/, "Summary must explicitly surface factsheet dropped count");

  // 19b. Multi-language factsheet extraction (hex/octal/shift, 2-line JS regex, Python class const + re.compile + range, Go const block + := loop, Rust ..= range)
  const pxCoreSelfText = fs.readFileSync(path.join(rootDir, "lib", "px-core.mjs"), "utf8");
  const selfFs = buildCodeFactsheet([{ label: "lib/px-core.mjs", content: pxCoreSelfText }], { maxBytes: 8192 });
  assert.ok(selfFs.text.includes("LOCKFILE_OR_MINIFIED_RE ="), "2-line lookahead must capture LOCKFILE_OR_MINIFIED_RE from lib/px-core.mjs");

  const polyFs = buildCodeFactsheet([
    {
      label: "worker.py",
      content: [
        "class Config:",
        "    HEX_SENTINEL = 0x21b5",
        "    DIR_MODE = 0o700",
        "    SHIFT_LIMIT = 1 << 10",
        "    TOKEN_RE = re.compile(r'^[a-z0-9_]+$', re.IGNORECASE)",
        "def run(n):",
        "    for idx in range(0, n + 1):",
        "        pass"
      ].join("\n")
    },
    {
      label: "server.go",
      content: [
        "const (",
        "    MaxBatchSize = 64",
        "    DEFAULT_TIMEOUT = 30",
        ")",
        "func loop(n int) {",
        "    for i := 0; i <= n; i++ {",
        "    }",
        "}"
      ].join("\n")
    },
    {
      label: "lib.rs",
      content: [
        "pub const MAX_BUCKETS: usize = 0x40;",
        "fn scan(n: usize) {",
        "    for idx in 0..=n {",
        "    }",
        "}"
      ].join("\n")
    }
  ], { maxBytes: 6144 });
  assert.ok(polyFs.text.includes("HEX_SENTINEL = 0x21b5"), "Hex literal constant must be extracted");
  assert.ok(polyFs.text.includes("DIR_MODE = 0o700"), "Octal literal constant must be extracted");
  assert.ok(polyFs.text.includes("SHIFT_LIMIT = 1 << 10"), "Bitwise shift constant must be extracted");
  assert.ok(polyFs.text.includes("TOKEN_RE = re.compile("), "Python re.compile must be extracted");
  assert.ok(polyFs.text.includes("for idx in range(0, n + 1)"), "Python range loop bound must be extracted");
  assert.ok(polyFs.text.includes("MaxBatchSize = 64"), "Go const block PascalCase constant must be extracted");
  assert.ok(polyFs.text.includes("for i := 0; i <= n; i++"), "Go short-decl loop bound must be extracted");
  assert.ok(polyFs.text.includes("MAX_BUCKETS = 0x40"), "Rust pub const hex literal must be extracted");
  assert.ok(polyFs.text.includes("for idx in 0..=n"), "Rust inclusive range bound must be extracted");

  // 19c. Python/YAML indentation-preserving line mode (no horizontal ↵ collapse)
  assert.equal(isIndentationSensitivePath("src/app.py"), true);
  assert.equal(isIndentationSensitivePath("config/deploy.yaml"), true);
  assert.equal(isIndentationSensitivePath("Makefile"), true);
  assert.equal(isIndentationSensitivePath("lib/px-core.mjs"), false);
  const pyCode = Array.from({ length: 30 }, (_, i) =>
    i % 3 === 0 ? `def fn_${i}(x):` : i % 3 === 1 ? `    if x > ${i}:` : `        return x + ${i}`
  ).join("\n");
  const pyReflowed = renderTextToPngPages(pyCode, { model: "gemini-4-neon", preserveLineBreaks: false });
  const pyPreserved = renderTextToPngPages(pyCode, { model: "gemini-4-neon", preserveLineBreaks: true });
  assert.equal(pyPreserved.totalRows, 30, "Line-preserved Python render must emit 1 row per short line");
  assert.ok(pyReflowed.totalRows < 10, "Reflowed mode must still compact brace-delimited/default text");
  const pyPack = packEntriesToVisual([{ label: "src/app.py", content: pyCode }], { model: "gemini-4-neon", force: true });
  assert.equal(pyPack.applied, true);
  assert.equal(pyPack.pages[0].rows, 31, "packEntriesToVisual on .py must preserve exact line count (header + 30 lines)");

  // 19d. 2-bit and 4-bit PLTE PNG chunk structure and exact pixel round-trip decode
  function decodePltePngPixels(pngBuf) {
    let off = 8;
    let ihdr = null;
    let plte = null;
    const idatChunks = [];
    while (off < pngBuf.length) {
      const len = pngBuf.readUInt32BE(off);
      const type = pngBuf.subarray(off + 4, off + 8).toString("ascii");
      const data = pngBuf.subarray(off + 8, off + 8 + len);
      if (type === "IHDR") {
        ihdr = { width: data.readUInt32BE(0), height: data.readUInt32BE(4), bitDepth: data[8], colorType: data[9] };
      } else if (type === "PLTE") {
        plte = [];
        for (let i = 0; i < data.length; i += 3) plte.push(data[i]);
      } else if (type === "IDAT") {
        idatChunks.push(data);
      }
      off += 12 + len;
    }
    const raw = zlib.inflateSync(Buffer.concat(idatChunks));
    const ppb = 8 / ihdr.bitDepth;
    const rowBytes = Math.ceil(ihdr.width / ppb);
    const mask = (1 << ihdr.bitDepth) - 1;
    const pixels = new Uint8Array(ihdr.width * ihdr.height);
    for (let y = 0; y < ihdr.height; y++) {
      const rowStart = y * (1 + rowBytes);
      assert.equal(raw[rowStart], 0, "Expected PNG filter type 0");
      for (let x = 0; x < ihdr.width; x++) {
        const byteVal = raw[rowStart + 1 + Math.floor(x / ppb)];
        const shift = 8 - ihdr.bitDepth * ((x % ppb) + 1);
        const idx = (byteVal >> shift) & mask;
        pixels[y * ihdr.width + x] = plte[idx];
      }
    }
    return { ihdr, pixels };
  }
  const gray3 = new Uint8Array([0, 128, 255, 128, 0, 255, 255, 128, 0, 0, 128, 255]);
  const png2bit = encodeGrayPngSync(gray3, 6, 2);
  const dec2 = decodePltePngPixels(png2bit);
  assert.equal(dec2.ihdr.colorType, 3);
  assert.equal(dec2.ihdr.bitDepth, 2);
  assert.deepEqual([...dec2.pixels], [...gray3], "2-bit PLTE PNG must round-trip exact grayscale pixels");

  const gray10 = new Uint8Array([0, 25, 50, 75, 100, 125, 150, 175, 200, 255, 25, 200]);
  const png4bit = encodeGrayPngSync(gray10, 6, 2);
  const dec4 = decodePltePngPixels(png4bit);
  assert.equal(dec4.ihdr.colorType, 3);
  assert.equal(dec4.ihdr.bitDepth, 4);
  assert.deepEqual([...dec4.pixels], [...gray10], "4-bit PLTE PNG must round-trip exact grayscale pixels");

  // 19e. --diff <ref>, positional scoping, lockfile skip in --diff, unborn HEAD handling, --git --diff conflict
  const diffRepo = path.join(tmpRoot, "diff-hardening-repo");
  fs.mkdirSync(path.join(diffRepo, "src"), { recursive: true });
  fs.mkdirSync(path.join(diffRepo, "docs"), { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: diffRepo });
  // Unborn HEAD: --diff HEAD must fail cleanly; --git with untracked file must succeed
  fs.writeFileSync(path.join(diffRepo, "src", "first.js"), "export const FIRST_VAL = 101;\n".repeat(12));
  const unbornDiff = spawnSync(process.execPath, [cliPath, "pack", "--diff", "HEAD", "--force", "--json"], { cwd: diffRepo, encoding: "utf8", env: isoEnv });
  assert.notEqual(unbornDiff.status, 0, "--diff HEAD on unborn repo must fail cleanly");
  assert.match(String(unbornDiff.stderr || ""), /unborn HEAD|does not exist/i);
  const unbornGit = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", "--git", "--force", "--out-dir", path.join(tmpRoot, "unborn-git-out"), "--json"],
    { cwd: diffRepo, encoding: "utf8", env: isoEnv }
  ));
  assert.equal(unbornGit.applied, true, "--git on unborn repo must pack untracked files cleanly");
  assert.ok(unbornGit.factsheet.includes("FIRST_VAL = 101"));

  // Commit base, then modify src/, docs/, and package-lock.json
  fs.writeFileSync(path.join(diffRepo, "docs", "guide.md"), "# Guide\nBase text.\n");
  fs.writeFileSync(path.join(diffRepo, "package-lock.json"), "{\"lockfileVersion\":3}\n");
  execFileSync("git", [...gitCfg, "add", "."], { cwd: diffRepo });
  execFileSync("git", [...gitCfg, "commit", "-q", "-m", "base"], { cwd: diffRepo });
  fs.appendFileSync(path.join(diffRepo, "src", "first.js"), "export const SECOND_VAL = 202;\n");
  fs.appendFileSync(path.join(diffRepo, "docs", "guide.md"), "Changed docs line.\n");
  fs.writeFileSync(path.join(diffRepo, "package-lock.json"), "{\"lockfileVersion\":3,\"changed\":true}\n");

  const scopedDiff = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", "--diff", "HEAD", "src", "--force", "--out-dir", path.join(tmpRoot, "scoped-diff-out"), "--json"],
    { cwd: diffRepo, encoding: "utf8", env: isoEnv }
  ));
  assert.equal(scopedDiff.applied, true);
  assert.ok(scopedDiff.manifest.entries.some((e) => e.label === "git-diff:HEAD"));
  // Verify lockfile skipped when packing repo-wide --diff HEAD
  const fullDiff = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", "--diff", "HEAD", "--force", "--out-dir", path.join(tmpRoot, "full-diff-out"), "--json"],
    { cwd: diffRepo, encoding: "utf8", env: isoEnv }
  ));
  assert.ok(fullDiff.manifest.skipped.some((s) => s.label === "package-lock.json" && s.reason === "lockfile_or_minified"), "--diff must skip lockfiles before running git diff");
  assert.ok(fullDiff.manifest.sourceBytes > scopedDiff.manifest.sourceBytes, "Positional path 'src' must scope --diff to src/ only");

  const conflictFlags = spawnSync(process.execPath, [cliPath, "pack", "--git", "--diff", "HEAD"], { cwd: diffRepo, encoding: "utf8", env: isoEnv });
  assert.notEqual(conflictFlags.status, 0, "--git and --diff together must fail");
  assert.match(String(conflictFlags.stderr || ""), /Conflicting flags/i);

  // 19f. --no-line-numbers, --max-pages truncation, not_profitable, and backslash glob matching
  const noLnRes = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", "src/first.js", "--no-line-numbers", "--force", "--out-dir", path.join(tmpRoot, "noln-out"), "--json"],
    { cwd: diffRepo, encoding: "utf8", env: isoEnv }
  ));
  const withLnRes = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", "src/first.js", "--force", "--out-dir", path.join(tmpRoot, "withln-out"), "--json"],
    { cwd: diffRepo, encoding: "utf8", env: isoEnv }
  ));
  assert.notEqual(noLnRes.manifest.hash, withLnRes.manifest.hash, "--no-line-numbers must change rendered pack hash");

  const truncPagesRes = packEntriesToVisual(realEntries, { model: "gemini-4-neon", maxPages: 1, force: true });
  assert.equal(truncPagesRes.applied, true);
  assert.equal(truncPagesRes.pages.length, 1);
  assert.ok(truncPagesRes.manifest.truncatedPages >= 1, "--max-pages 1 on multi-page pack must record truncatedPages >= 1");

  // Sparse tiny-line Python file where PNG pages cost more than text tokens triggers not_profitable
  const sparsePy = Array.from({ length: 1200 }, (_, i) => `a${i}=1`).join("\n");
  const notProfRes = packEntriesToVisual([{ label: "sparse.py", content: sparsePy }], { model: "gemini-4-neon", minBytes: 1000 });
  assert.equal(notProfRes.applied, false);
  assert.equal(notProfRes.reason, "not_profitable", "Sparse line-preserved file with too many pages must decline as not_profitable");

  // Backslash glob pattern normalized cleanly across platforms
  const globRes = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", ".", "--include", "src\\*.js", "--force", "--out-dir", path.join(tmpRoot, "bs-glob-out"), "--json"],
    { cwd: diffRepo, encoding: "utf8", env: isoEnv }
  ));
  assert.equal(globRes.applied, true);
  assert.deepEqual(globRes.manifest.entries.map((e) => e.label), ["src/first.js"], "Backslash --include glob must match normalized paths");

  // 20. Packaging parity & floor calibration: pinned atlas SHA-256, 64 KiB auto-pack floor vs 24 KiB explicit CLI floor
  const actualAtlasSha = crypto.createHash("sha256")
    .update(fs.readFileSync(path.join(rootDir, "assets", "spleen-5x8-gray.bin.gz")))
    .digest("hex");
  assert.equal(actualAtlasSha, PX_ATLAS_SHA256, "Bundled Spleen atlas SHA-256 must match pinned PX_ATLAS_SHA256");
  assert.equal(PX_AUTO_PACK_MIN_BYTES, 64 * 1024);

  // 27 KB batch (lib/backoff.mjs + scripts/hook/task-guard.mjs) is >= 24 KiB CLI floor but < 64 KiB auto-pack floor
  const midAutoHook = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    modelName: "gemini-4-neon-xhigh",
    toolCall: { name: "read_many_files", args: { paths: ["lib/backoff.mjs", "scripts/hook/task-guard.mjs"] } }
  });
  assert.equal(midAutoHook.decision, "deny");
  assert.doesNotMatch(midAutoHook.reason, /auto-packed/i, "27 KB batch below 64 KiB auto-pack floor must not auto-pack");

  const midCliRes = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", "lib/backoff.mjs", "scripts/hook/task-guard.mjs", "--out-dir", path.join(tmpRoot, "mid-cli-out"), "--json"],
    { cwd: rootDir, encoding: "utf8", env: isoEnv }
  ));
  assert.equal(midCliRes.applied, true, "Explicit CLI pack must still accept >= 24 KiB batches");

  // 21. Git pathspec & multi-segment regressions: --literal-pathspecs (glob denylist bypass + bracketed routes),
  //     branch/path ref collision + range diff, unborn HEAD staged diff, out-of-repo positional rejection,
  //     mixed .py+.js segments with right-aligned Python line numbers
  const literalRepo = path.join(tmpRoot, "literal-pathspec-repo");
  fs.mkdirSync(path.join(literalRepo, "app", "[id]"), { recursive: true });
  fs.mkdirSync(path.join(literalRepo, "src"), { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: literalRepo });
  // Unborn HEAD staged diff branch -> git-diff:staged
  fs.writeFileSync(path.join(literalRepo, "src", "init.js"), "export const STAGED_INIT = 77;\n".repeat(4));
  execFileSync("git", [...gitCfg, "add", "src/init.js"], { cwd: literalRepo });
  const unbornStaged = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", "--git", "--force", "--out-dir", path.join(tmpRoot, "unborn-staged-out"), "--json"],
    { cwd: literalRepo, encoding: "utf8", env: isoEnv }
  ));
  assert.equal(unbornStaged.applied, true);
  assert.ok(unbornStaged.manifest.entries.some((e) => e.label === "git-diff:staged"), "Unborn HEAD with staged files must emit git-diff:staged");

  // Commit base including .env, literal "[.]env", and Next.js-style app/[id]/page.tsx
  fs.writeFileSync(path.join(literalRepo, ".env"), "LITERAL_SECRET_TOKEN=must_never_leak\n");
  fs.writeFileSync(path.join(literalRepo, "[.]env"), "export const SAFE_GLOB_FILE = 1;\n");
  fs.writeFileSync(path.join(literalRepo, "app", "[id]", "page.tsx"), "export const ROUTE_V1 = 10;\n");
  execFileSync("git", [...gitCfg, "add", "-f", ".env", "[.]env", "app/[id]/page.tsx"], { cwd: literalRepo });
  execFileSync("git", [...gitCfg, "commit", "-q", "-m", "base"], { cwd: literalRepo });

  // Create branch literally named "src" (colliding with tracked directory "src/") to verify trailing "--" in diffNameArgs
  execFileSync("git", ["branch", "src"], { cwd: literalRepo });
  fs.appendFileSync(path.join(literalRepo, ".env"), "LITERAL_SECRET_TOKEN_2=still_secret\n");
  fs.appendFileSync(path.join(literalRepo, "[.]env"), "export const SAFE_GLOB_FILE_2 = 2;\n");
  fs.appendFileSync(path.join(literalRepo, "app", "[id]", "page.tsx"), "export const ROUTE_V2 = 20;\n");

  const literalDiff = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", "--diff", "src", "--force", "--out-dir", path.join(tmpRoot, "literal-diff-out"), "--json"],
    { cwd: literalRepo, encoding: "utf8", env: isoEnv }
  ));
  assert.equal(literalDiff.applied, true, "--diff <branch-colliding-with-dir> must succeed with trailing '--'");
  assert.ok(literalDiff.manifest.skipped.some((s) => s.label === ".env" && s.reason === "secret_file"), ".env must be skipped as secret_file");
  assert.ok(!String(literalDiff.factsheet || "").includes("LITERAL_SECRET_TOKEN"), "Literal '[.]env' must NOT expand as glob to leak .env into git diff");
  assert.ok(literalDiff.manifest.sourceBytes > 200, "Literal bracketed route app/[id]/page.tsx must be included in git diff");

  // Commit and verify two-dot range diff (HEAD~1..HEAD) and out-of-repo positional rejection
  execFileSync("git", [...gitCfg, "add", "app/[id]/page.tsx"], { cwd: literalRepo });
  execFileSync("git", [...gitCfg, "commit", "-q", "-m", "route-v2"], { cwd: literalRepo });
  const rangeDiff = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", "--diff", "HEAD~1..HEAD", "--force", "--out-dir", path.join(tmpRoot, "range-diff-out"), "--json"],
    { cwd: literalRepo, encoding: "utf8", env: isoEnv }
  ));
  assert.equal(rangeDiff.applied, true, "--diff HEAD~1..HEAD range must succeed");
  assert.ok(rangeDiff.manifest.entries.some((e) => e.label === "git-diff:HEAD~1..HEAD"));

  const outOfRepoDiff = spawnSync(
    process.execPath,
    [cliPath, "pack", "--diff", "HEAD", "..", "--force"],
    { cwd: literalRepo, encoding: "utf8", env: isoEnv }
  );
  assert.notEqual(outOfRepoDiff.status, 0, "Out-of-repo positional path on --diff must fail");
  assert.match(String(outOfRepoDiff.stderr || ""), /outside Git repository root/i);

  // Mixed .py + .js pack: right-aligned Python line numbers ( 9| vs 10|) + per-segment indentation preservation
  const pyFormatted = formatSourceEntries([{ label: "worker.py", content: pyCode }]);
  assert.match(pyFormatted, /\n 9\|/, "Python line numbers must be right-aligned to preserve column alignment");
  assert.match(pyFormatted, /\n10\|/, "Python 2-digit line numbers must align flush with padded single-digit lines");
  const mixedPack = packEntriesToVisual([
    { label: "helper.js", content: "export const A = 1;\nexport const B = 2;\n".repeat(15) },
    { label: "worker.py", content: pyCode }
  ], { model: "gemini-4-neon", force: true });
  assert.equal(mixedPack.applied, true);
  assert.ok(mixedPack.pages[0].rows >= 33 && mixedPack.pages[0].rows < 45, `Mixed .js+.py pack must compact JS while preserving 30 Python rows (got ${mixedPack.pages[0].rows})`);

  // 22. Cross-seam security regressions: intermediate symlink dir escape, chained literal+alias pack bypass,
  //     restricted child edit_file guard on lib/px-core.mjs, env -C self-only check, and CLI --visual AGY_PX_MODE=off
  if (process.platform !== "win32") {
    const siblingRepo = path.join(tmpRoot, "outside-sibling-repo");
    fs.mkdirSync(path.join(siblingRepo, "sub"), { recursive: true });
    execFileSync("git", ["init", "-q"], { cwd: siblingRepo });
    fs.writeFileSync(path.join(siblingRepo, "sub", "leaked.js"), "export const SIBLING_SECRET = 98765;\n".repeat(40));
    execFileSync("git", [...gitCfg, "add", "."], { cwd: siblingRepo });
    execFileSync("git", [...gitCfg, "commit", "-q", "-m", "sibling"], { cwd: siblingRepo });
    const escapeDirLink = path.join(secRepo, "escape-dir");
    fs.symlinkSync(siblingRepo, escapeDirLink);
    const interEscapeRun = spawnSync(
      process.execPath,
      [cliPath, "pack", "escape-dir/sub", "--force", "--json"],
      { cwd: secRepo, encoding: "utf8", env: isoEnv }
    );
    assert.notEqual(interEscapeRun.status, 0, "Intermediate symlink directory escape (<ws>/escape-dir/sub) must be refused");
    assert.match(String(interEscapeRun.stderr || ""), /symlink escaping workspace root/i);
  }

  const chainedAliasSelfOnly = runHook({
    conversationId: selfOnlyChild,
    cwd: rootDir,
    toolCall: { name: "run_command", args: { CommandLine: "agy-context pack --help; C=agy-context; $C pack lib/ --out-dir ./outside-alias" } }
  });
  assert.equal(chainedAliasSelfOnly.decision, "deny", "Chained literal + aliased agy-context pack must still enforce self-only --out-dir");

  const chainedAliasOff = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    modelName: "gemini-4-neon-high",
    toolCall: { name: "run_command", args: { CommandLine: "agy-context pack --help && C=agy-context && $C pack lib/" } }
  }, { AGY_PX_MODE: "off" });
  assert.equal(chainedAliasOff.decision, "deny", "Chained literal + aliased agy-context pack must still enforce AGY_PX_MODE=off");

  const envCSelfOnlyDeny = runHook({
    conversationId: selfOnlyChild,
    cwd: rootDir,
    toolCall: { name: "run_command", args: { CommandLine: `env -C ${JSON.stringify(os.tmpdir())} agy-context pack ${JSON.stringify(path.join(rootDir, "lib"))} --out-dir ./scratch/px-out` } }
  });
  assert.equal(envCSelfOnlyDeny.decision, "deny", "env -C <outside> agy-context pack --out-dir ./scratch/... must be denied in self-only mode");

  const childEditPxCore = runHook({
    conversationId: selfOnlyChild,
    cwd: rootDir,
    toolCall: { name: "edit_file", args: { Path: path.join(rootDir, "lib", "px-core.mjs"), Target: "x", Replacement: "y" } }
  });
  assert.equal(childEditPxCore.decision, "deny", "Restricted child session must be denied editing lib/px-core.mjs");

  const topLevelEditPxCore = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    toolCall: { name: "edit_file", args: { Path: path.join(rootDir, "lib", "px-core.mjs"), Target: "x", Replacement: "y" } }
  });
  assert.equal(topLevelEditPxCore.decision, "allow", "Unrestricted top-level session must remain allowed to edit lib/px-core.mjs");

  const offVisualCli = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "transcript", "export", isoConv, "--visual", "--pre-compaction", "--json"],
    { cwd: rootDir, encoding: "utf8", env: { ...isoEnv, AGY_PX_MODE: "off" } }
  ));
  assert.equal(offVisualCli.applied, false, "Direct CLI transcript export --visual under AGY_PX_MODE=off must decline cleanly");
  assert.equal(offVisualCli.reason, "disabled_by_env");

  // 23. Atlas runtime SHA-256 + Unifont license, truncation-safe profitability, multi-column Python/YAML/git-diff layout,
  //     --no-renames + diff content guards, Turn-1 fail-closed, 200k skipped scaling, summary manifest-link guarantee, and factsheet fixes.
  assert.equal(fs.existsSync(path.join(rootDir, "assets", "UNIFONT_LICENSE.txt")), true, "UNIFONT_LICENSE.txt must be bundled");
  const atlasCheckOk = verifySpleenAtlas();
  assert.equal(atlasCheckOk.ok, true, `verifySpleenAtlas must pass: ${atlasCheckOk.error}`);
  assert.equal(atlasCheckOk.actualSha, PX_ATLAS_SHA256);
  assert.equal(atlasCheckOk.rawSha, PX_ATLAS_RAW_SHA256);
  const tamperedAtlas = path.join(tmpRoot, "tampered-atlas.bin.gz");
  const origGz = fs.readFileSync(path.join(rootDir, "assets", "spleen-5x8-gray.bin.gz"));
  const badGz = Buffer.from(origGz);
  badGz[badGz.length - 1] ^= 0xff;
  fs.writeFileSync(tamperedAtlas, badGz);
  assert.equal(verifySpleenAtlas(tamperedAtlas).ok, false, "Tampered atlas must fail verifySpleenAtlas");
  assert.throws(() => loadSpleenAtlas(tamperedAtlas, { verifyIntegrity: true }), /SHA-256 mismatch/i, "loadSpleenAtlas must reject tampered atlas");

  // Truncation-blind profitability regression: >16-page sparse Python where capped 16 pages (~17,920 tok)
  // would look < 0.65 * estTextTokens (~55,400 -> 36,000), while full required pages (~99,680) are negative ROI.
  const hugeSparsePy = Array.from({ length: 24000 }, (_, i) => `v${i}=1`).join("\n");
  const hugeSparseRes = packEntriesToVisual([{ label: "huge_sparse.py", content: hugeSparsePy }], { model: "gemini-4-neon", minBytes: 24 * 1024 });
  assert.equal(hugeSparseRes.applied, false, "Oversized sparse Python exceeding 16 pages must not pass profitability gate via truncation");
  assert.equal(hugeSparseRes.reason, "not_profitable");

  // Rendered-slice profitability mismatch: full 8-page Python pack passes ROI, while 1-page truncated slice fails ROI against 6 KiB factsheet
  const sliceFailPy = Array.from({ length: 2000 }, (_, i) => `    CONST_${i} = ${10000 + i}  # pad_segment_${String(i).padStart(4, "0")}`).join("\n");
  const sliceFullRes = packEntriesToVisual([{ label: "slice.py", content: sliceFailPy }], { model: "gemini-4-neon", factsheetMaxBytes: 6144 });
  assert.equal(sliceFullRes.applied, true, `Full 2000-line Python fixture must pass profitability: ${sliceFullRes.detail || ""}`);
  const sliceFailRes = packEntriesToVisual([{ label: "slice.py", content: sliceFailPy }], { model: "gemini-4-neon", maxPages: 1, allowTruncated: true, factsheetMaxBytes: 6144 });
  assert.equal(sliceFailRes.applied, false, "1-page truncated slice must fail rendered-slice profitability gate");
  assert.equal(sliceFailRes.reason, "not_profitable");
  assert.ok(Number.isFinite(sliceFailRes.estRenderedTextTokens) && Number.isFinite(sliceFailRes.estTotalVisualTokens));

  // Narrow-cols fallback in renderTextToPngPages wraps long indentation-sensitive lines instead of clipping
  const narrowWrapped = renderTextToPngPages("    " + "a".repeat(160), { model: "gemini-4-neon", cols: 80, preserveLineBreaks: true, layoutCols: 3 });
  assert.ok(narrowWrapped.totalRows >= 3, `Narrow-cols fallback must wrap 164-char line into >=3 rows (got ${narrowWrapped.totalRows})`);
  assert.equal(narrowWrapped.droppedChars, 0);

  // Profitable payload exceeding page cap must decline with truncated_pages when allowTruncated is unset/false
  const hugeReflowJs = Array.from({ length: 9000 }, (_, i) => `export const ITEM_${i} = "payload_segment_${i}_abcdefghijklmno";`).join("\n");
  const truncBlockedRes = packEntriesToVisual([{ label: "huge.js", content: hugeReflowJs }], { model: "gemini-4-neon", maxPages: 2 });
  assert.equal(truncBlockedRes.applied, false, "Truncated pack without allowTruncated must decline cleanly");
  assert.equal(truncBlockedRes.reason, "truncated_pages");
  const truncAllowedRes = packEntriesToVisual([{ label: "huge.js", content: hugeReflowJs }], { model: "gemini-4-neon", maxPages: 2, allowTruncated: true });
  assert.equal(truncAllowedRes.applied, true);
  assert.equal(truncAllowedRes.manifest.truncated, true);
  assert.ok(truncAllowedRes.manifest.estRenderedTextTokens < truncAllowedRes.manifest.estTextTokens, "Truncated pack must scale baseline text tokens to rendered slice");
  const truncSummary = formatVisualPackSummary(truncAllowedRes, { maxInlineBytes: 9000, kind: "code" });
  assert.match(truncSummary, /TRUNCATED 2\/\d+ PNG pages/i);
  assert.match(truncSummary, /partial source only/i);

  // Multi-column PEP-8 Python & YAML achieve positive profitability while preserving indentation
  const pep8Py = Array.from({ length: 1200 }, (_, i) => `    result_${i} = compute_value(base_offset=${i}, scale=3.75)`).join("\n");
  const pep8Res = packEntriesToVisual([{ label: "service/worker.py", content: pep8Py }], { model: "gemini-4-neon" });
  assert.equal(pep8Res.applied, true, `Multi-column PEP-8 Python must pack profitably: ${pep8Res.detail || ""}`);
  assert.ok(pep8Res.pages.length <= 8, `Expected <=8 multi-column pages for 1200-line Python at 7x11, got ${pep8Res.pages.length}`);
  assert.ok(pep8Res.manifest.estSavedPct >= 35);

  const yamlBody = Array.from({ length: 1200 }, (_, i) => `  service_${i}: { host: "svc-${i}.internal", timeout_ms: ${1000 + i} }`).join("\n");
  const yamlRes = packEntriesToVisual([{ label: "deploy/stack.yaml", content: yamlBody }], { model: "gemini-4-neon" });
  assert.equal(yamlRes.applied, true, `Multi-column YAML must pack profitably: ${yamlRes.detail || ""}`);
  assert.ok(yamlRes.pages.length <= 8, `Expected <=8 multi-column pages for 1200-line YAML at 7x11, got ${yamlRes.pages.length}`);

  // Git diff: preserveLineBreaks + no synthetic line numbers + --no-renames + minified diff guard
  assert.equal(isDiffEntryLabel("git-diff:HEAD"), true);
  assert.equal(isIndentationSensitivePath("git-diff:main"), true);
  const diffRenameRepo = path.join(tmpRoot, "diff-rename-repo");
  fs.mkdirSync(path.join(diffRenameRepo, "src"), { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: diffRenameRepo });
  fs.writeFileSync(path.join(diffRenameRepo, ".env"), "API_SECRET=super_secret_token_12345\n");
  fs.writeFileSync(path.join(diffRenameRepo, "safe.txt"), "SAFE_MARKER_BEFORE_RENAME=998877\n");
  fs.writeFileSync(path.join(diffRenameRepo, "src", "app.py"), "def run():\n    return 1\n");
  execFileSync("git", [...gitCfg, "add", "-f", ".env", "safe.txt", "src/app.py"], { cwd: diffRenameRepo });
  execFileSync("git", [...gitCfg, "commit", "-q", "-m", "base"], { cwd: diffRenameRepo });
  // Stage actual renames in both directions (.env -> renamed.txt and safe.txt -> .env.production)
  execFileSync("git", [...gitCfg, "mv", ".env", "renamed.txt"], { cwd: diffRenameRepo });
  execFileSync("git", [...gitCfg, "mv", "safe.txt", ".env.production"], { cwd: diffRenameRepo });
  fs.writeFileSync(path.join(diffRenameRepo, "src", "app.py"), "def run():\n    if True:\n        return 42\n");
  const diffPyRes = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", "--diff", "HEAD", "--force", "--out-dir", path.join(tmpRoot, "diff-py-out"), "--json"],
    { cwd: diffRenameRepo, encoding: "utf8", env: isoEnv }
  ));
  assert.equal(diffPyRes.applied, true);
  assert.ok(diffPyRes.manifest.skipped.some((s) => s.label === ".env" && s.reason === "secret_file"), "git rename detection must skip .env");
  assert.ok(diffPyRes.manifest.skipped.some((s) => s.label === "renamed.txt" && s.reason === "secret_file"), "git rename detection must also skip renamed.txt target of .env");
  assert.ok(diffPyRes.manifest.skipped.some((s) => s.label === ".env.production" && s.reason === "secret_file"), "git rename detection must skip reverse-renamed .env.production");
  assert.ok(diffPyRes.manifest.skipped.some((s) => s.label === "safe.txt" && s.reason === "secret_file"), "git rename detection must skip source of reverse rename into .env.production");
  assert.equal(String(diffPyRes.factsheet || "").includes("super_secret_token_12345"), false, "Renamed .env secret must NEVER leak into factsheet");
  assert.equal(String(diffPyRes.factsheet || "").includes("SAFE_MARKER_BEFORE_RENAME"), false, "Reverse-renamed file into .env.production must not leak into factsheet");
  // Scoped pack targeting renamed.txt directly via positional path still blocks secret rename
  const diffScopedRes = spawnSync(
    process.execPath,
    [cliPath, "pack", "--diff", "HEAD", "renamed.txt", "--force", "--out-dir", path.join(tmpRoot, "diff-py-scoped-out"), "--json"],
    { cwd: diffRenameRepo, encoding: "utf8", env: isoEnv }
  );
  assert.notEqual(diffScopedRes.status, 0, "Scoped --diff targeting renamed.txt alone must fail with no eligible entries");
  assert.match(String(diffScopedRes.stderr || ""), /No eligible source files to pack.*renamed\.txt=secret_file/i);
  const diffRenderCheck = packEntriesToVisual([{
    label: "git-diff:HEAD",
    content: Array.from({ length: 120 }, (_, i) => (i % 3 === 0 ? `@@ -${i + 1},2 +${i + 1},3 @@` : `+    val_${i} = ${i}`)).join("\n")
  }], { model: "gemini-4-neon", force: true });
  assert.equal(diffRenderCheck.applied, true);
  assert.equal(diffRenderCheck.pages.length, 1, "120-line git-diff must pack cleanly into 1 two-column page");
  assert.ok(diffRenderCheck.pages[0].height >= 56, `git-diff must preserve line breaks (height=${diffRenderCheck.pages[0].height}px)`);
  // --no-line-numbers must match git-diff default (lineNumbers: false already applied to git-diff:*)
  const diffRenderNoLn = packEntriesToVisual([{
    label: "git-diff:HEAD",
    content: Array.from({ length: 120 }, (_, i) => (i % 3 === 0 ? `@@ -${i + 1},2 +${i + 1},3 @@` : `+    val_${i} = ${i}`)).join("\n")
  }], { model: "gemini-4-neon", force: true, lineNumbers: false });
  assert.equal(diffRenderCheck.pages[0].bytes, diffRenderNoLn.pages[0].bytes, "git-diff entries must disable synthetic line numbers by default");

  // --git with >=260 untracked binaries sorting before eligible src/new.js must NOT starve src/new.js and must not double-count cap/overflow
  const starvRepo = path.join(tmpRoot, "git-starve-repo");
  fs.mkdirSync(path.join(starvRepo, "assets"), { recursive: true });
  fs.mkdirSync(path.join(starvRepo, "src"), { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: starvRepo });
  for (let i = 0; i < 260; i++) {
    fs.writeFileSync(path.join(starvRepo, "assets", `img-${String(i).padStart(3, "0")}.png`), "PNG");
  }
  fs.writeFileSync(path.join(starvRepo, "src", "new.js"), "export const SURVIVED_UNTRACKED = 777;\n".repeat(20));
  const starvRes = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", "--git", "--force", "--out-dir", path.join(tmpRoot, "starv-out"), "--json"],
    { cwd: starvRepo, encoding: "utf8", env: isoEnv }
  ));
  assert.equal(starvRes.applied, true);
  assert.ok(starvRes.manifest.entries.some((e) => e.label === "src/new.js"), "Untracked binaries must not starve eligible untracked source files");
  assert.equal(starvRes.manifest.skippedTotal, 260, "skippedTotal must equal exact count of 260 skipped binaries");
  const ovEntry = starvRes.manifest.skipped.find((s) => s.reason === "skipped_overflow");
  assert.ok(ovEntry && ovEntry.label.includes("+196 more skipped"), `Expected exact +196 overflow without double-counting, got ${ovEntry?.label}`);

  // Minified single-line diff rejected by diffOut classifyPackFile guard
  const minDiffRepo = path.join(tmpRoot, "min-diff-repo");
  fs.mkdirSync(minDiffRepo, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: minDiffRepo });
  fs.writeFileSync(path.join(minDiffRepo, "bundle.js"), "var a=1;\n");
  execFileSync("git", [...gitCfg, "add", "bundle.js"], { cwd: minDiffRepo });
  execFileSync("git", [...gitCfg, "commit", "-q", "-m", "init"], { cwd: minDiffRepo });
  fs.writeFileSync(path.join(minDiffRepo, "bundle.js"), "var a=" + "1+".repeat(3000) + "0;\n");
  const minDiffRun = spawnSync(process.execPath, [cliPath, "pack", "--diff", "HEAD", "--force", "--json"], { cwd: minDiffRepo, encoding: "utf8", env: isoEnv });
  assert.notEqual(minDiffRun.status, 0, "Minified single-line git diff must be skipped by classifyPackFile");
  assert.match(String(minDiffRun.stdout || minDiffRun.stderr || ""), /minified_long_lines/i);

  // 200,000 skipped entries scaling + tight formatVisualPackSummary manifestPath guarantee
  const hugeSkipped = Array.from({ length: 64 }, (_, i) => ({ label: `assets/img-${i}-${"x".repeat(900)}.png`, reason: "binary" }));
  const longBase = path.join(tmpRoot, "p".repeat(120), "q".repeat(120), "r".repeat(120), "s".repeat(120), "t".repeat(120));
  const syntheticPacked = {
    outDir: longBase,
    manifestPath: path.join(longBase, "manifest.json"),
    factsheetPath: path.join(longBase, "factsheet.txt"),
    pagePaths: Array.from({ length: 32 }, (_, i) => path.join(longBase, `page-${String(i + 1).padStart(3, "0")}.png`)),
    factsheet: { text: "[CONSTANTS]\nA = 1\n" },
    manifest: {
      entryCount: 5, pageCount: 32, totalPagesNeeded: 32, truncatedPages: 0,
      profile: "gemini", cols: 312, cellW: 5, cellH: 8,
      sourceBytes: 200 * 1024, estTextTokens: 55000, estTotalVisualTokens: 36000, estSavedPct: 34.5,
      skipped: hugeSkipped, skippedTotal: 200000, factsheetCounts: { dropped: 0 }
    }
  };
  for (const limit of [9000, 1800]) {
    const sum = formatVisualPackSummary(syntheticPacked, { maxInlineBytes: limit, kind: "code" });
    assert.ok(Buffer.byteLength(sum, "utf8") <= limit, `Summary must stay <= ${limit} B (got ${Buffer.byteLength(sum, "utf8")})`);
    assert.ok(sum.includes(syntheticPacked.manifestPath), `Summary at ${limit} B must always retain manifestPath`);
    if (limit === 9000) assert.match(sum, /Skipped \(200000\)/, "Summary must display true 200,000 skippedTotal");
  }

  // Standalone CLI (no ANTIGRAVITY_CONVERSATION_ID) defaults to gemini-4 cleanly, while snake_case hook model_name works
  const standaloneEnv = { ...isoEnv };
  delete standaloneEnv.ANTIGRAVITY_CONVERSATION_ID;
  delete standaloneEnv.GEMINI_CONVERSATION_ID;
  const standaloneRes = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", "lib/access-policy.mjs", "lib/backoff.mjs", "--out-dir", path.join(tmpRoot, "standalone-out"), "--json"],
    { cwd: rootDir, encoding: "utf8", env: standaloneEnv }
  ));
  assert.equal(standaloneRes.applied, true, "Standalone CLI without session ID must default to gemini-4");
  const snakeCaseHook = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    model_name: "gemini-4-neon-xhigh",
    toolCall: { name: "run_command", args: { CommandLine: "agy-context pack lib/backoff.mjs" } }
  });
  assert.equal(snakeCaseHook.decision, "allow");
  assert.match(snakeCaseHook.overwrite?.CommandLine || "", /--model gemini-4-neon-xhigh/);

  // Multi-language factsheet refinements (# in Python strings, TS as const, Go regexp/iota/duration, Rust Regex/pub(crate), budget rollover)
  const extraFs = buildCodeFactsheet([
    {
      label: "theme.py",
      content: [
        "COLOR_HEX = '#ff00aa'  # brand magenta",
        "MAX_ITEMS: int = 250  # inline comment",
        "for idx, val in enumerate(range(0, 64)):"
      ].join("\n")
    },
    {
      label: "config.ts",
      content: [
        "export const MAX_RETRIES = 3 as const;",
        'export const SEP_TOKEN = " // ";'
      ].join("\n")
    },
    {
      label: "server.go",
      content: [
        "const ( // service timeouts",
        "    DefaultTTL = 15 * time.Minute",
        "    FlagAlpha = 1 << iota",
        ")",
        'var tokenRe = regexp.MustCompile(`^[a-z0-9_-]{8,64}$`)',
        're2, err := regexp.Compile(`^v[0-9]+$`)'
      ].join("\n")
    },
    {
      label: "lib.rs",
      content: [
        "pub(crate) const MAX_BUF: usize = 4096;",
        'let pat = Regex::new(r"^\\d+$").unwrap();'
      ].join("\n")
    }
  ]);
  assert.ok(extraFs.text.includes("COLOR_HEX = '#ff00aa'"), "Python '#' inside quoted string must not truncate constant");
  assert.ok(extraFs.text.includes("MAX_ITEMS = 250"), "Python inline # comment outside quotes must strip cleanly");
  assert.ok(extraFs.text.includes("enumerate(range(0, 64))"), "Python enumerate(range(...)) loop bound must extract");
  assert.ok(extraFs.text.includes("MAX_RETRIES = 3 as const"), "TypeScript 'as const' must extract verbatim");
  assert.ok(extraFs.text.includes('SEP_TOKEN = " // "'), "Quoted ' // ' inside string constant must not truncate");
  assert.ok(extraFs.text.includes("DefaultTTL = 15 * time.Minute"), "Go time.Duration constant must extract");
  assert.ok(extraFs.text.includes("FlagAlpha = 1 << iota"), "Go iota constant must extract");
  assert.ok(extraFs.text.includes("tokenRe = regexp.MustCompile"), "Go regexp.MustCompile must extract");
  assert.ok(extraFs.text.includes("re2 = regexp.Compile"), "Go two-value regexp.Compile must extract");
  assert.ok(extraFs.text.includes("MAX_BUF = 4096"), "Rust pub(crate) const must extract");
  assert.ok(extraFs.text.includes("pat = Regex::new"), "Rust Regex::new must extract");

  // Factsheet budget rollover: 0 regexes + 80 constants uses >35% of maxBytes while obeying <= maxBytes
  const constOnlyFile = Array.from({ length: 80 }, (_, i) => `export const CONST_THRESHOLD_${String(i).padStart(2, "0")} = ${1000 + i * 7};`).join("\n");
  const rolloverFs = buildCodeFactsheet([{ label: "consts.ts", content: constOnlyFile }], { maxBytes: 2048 });
  assert.ok(rolloverFs.bytes <= 2048, "Rollover factsheet must strictly obey maxBytes");
  assert.ok(rolloverFs.text.includes("CONST_THRESHOLD_35 ="), "Unused [REGEXES] budget must roll forward into [CONSTANTS]");

  // Stale page-NNN.png cleanup when re-packing with smaller maxPages or same outDir
  const staleBase = path.join(tmpRoot, "stale-page-base");
  const packBig = packEntriesToVisual(realEntries, { model: "gemini-4-neon", maxPages: 4, outBaseDir: staleBase, allowTruncated: true });
  assert.equal(packBig.applied, true);
  assert.ok(packBig.pagePaths.length >= 3);
  const packSmall = packEntriesToVisual(realEntries, { model: "gemini-4-neon", maxPages: 2, outBaseDir: staleBase, allowTruncated: true });
  assert.equal(packSmall.applied, true);
  assert.notEqual(packBig.hash, packSmall.hash, "Different maxPages must produce distinct pack hashes");
  const stalePageFile = path.join(packSmall.outDir, "page-099.png");
  fs.writeFileSync(stalePageFile, "stale");
  const packSmallAgain = packEntriesToVisual(realEntries, { model: "gemini-4-neon", maxPages: 2, outBaseDir: staleBase, allowTruncated: true });
  assert.equal(packSmallAgain.applied, true);
  assert.equal(fs.existsSync(stalePageFile), false, "Stale page-NNN.png beyond rendered pageCount must be pruned on re-pack");

  // 24. Milestone 2 regressions: T5 persistent config + manual force_ask + non-overridable off + installed atlas status,
  //     T6 secret patterns, fail-closed git ls-files, npx hook interception, CLI/hook containment parity,
  //     readTail O_NOFOLLOW, cross-OS junction tests, lockfile EFBIG pre-skip, --sanitized --visual exclusion, owned scratch cleanup.

  // T5: Persistent --set-mode in terminal, blocked inside PreToolUse, env overrides config
  const cfgHome = path.join(tmpRoot, "cfg-home");
  const cfgState = path.join(tmpRoot, "cfg-state");
  const cfgEnv = { ...standaloneEnv, HOME: cfgHome, USERPROFILE: cfgHome, XDG_STATE_HOME: cfgState, LOCALAPPDATA: cfgState, AGY_TEST_PROFILE_DIR: cfgHome };
  delete cfgEnv.AGY_PX_MODE;
  const setManualRes = JSON.parse(execFileSync(process.execPath, [cliPath, "pack", "--set-mode", "manual", "--json"], { cwd: rootDir, encoding: "utf8", env: cfgEnv }));
  assert.equal(setManualRes.ok, true);
  assert.equal(setManualRes.mode, "manual");
  assert.equal(fs.existsSync(setManualRes.configPath), true);
  // Hook respects persisted manual mode -> force_ask on pack and visual export; denies --set-mode inside agent session
  const persistedManualHook = runHook({
    conversationId: isoConv, cwd: rootDir, modelName: "gemini-4-neon-high",
    toolCall: { name: "run_command", args: { CommandLine: "agy-context pack lib/backoff.mjs" } }
  }, { HOME: cfgHome, USERPROFILE: cfgHome, XDG_STATE_HOME: cfgState, LOCALAPPDATA: cfgState, AGY_TEST_PROFILE_DIR: cfgHome, AGY_PX_MODE: "" });
  assert.equal(persistedManualHook.decision, "force_ask", "Persisted manual config must require force_ask in hook");
  const setModeInHook = runHook({
    conversationId: isoConv, cwd: rootDir, modelName: "gemini-4-neon-high",
    toolCall: { name: "run_command", args: { CommandLine: "agy-context pack --set-mode auto" } }
  }, { HOME: cfgHome, USERPROFILE: cfgHome, XDG_STATE_HOME: cfgState, LOCALAPPDATA: cfgState, AGY_TEST_PROFILE_DIR: cfgHome });
  assert.equal(setModeInHook.decision, "deny", "Autonomous agent must be denied from changing --set-mode");
  // Standalone terminal --force still overrides AGY_PX_MODE=off
  const termOffForce = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", "lib/access-policy.mjs", "lib/backoff.mjs", "--force", "--out-dir", path.join(tmpRoot, "term-off-force"), "--json"],
    { cwd: rootDir, encoding: "utf8", env: { ...cfgEnv, AGY_PX_MODE: "off" } }
  ));
  assert.equal(termOffForce.applied, true, "Standalone terminal --force must still override AGY_PX_MODE=off");
  // Active session CLI --force MUST NOT override AGY_PX_MODE=off
  const sessOffForce = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", "lib/access-policy.mjs", "lib/backoff.mjs", "--force", "--json"],
    { cwd: rootDir, encoding: "utf8", env: { ...isoEnv, AGY_PX_MODE: "off" } }
  ));
  assert.equal(sessOffForce.applied, false);
  assert.equal(sessOffForce.reason, "disabled_by_env");

  // T5: agy-context status checks installed pluginDest atlas SHA-256 (not repoRoot) and gates isComplete
  const statusPluginDir = path.join(cfgHome, ".gemini", "config", "plugins", "agy-context-saver");
  fs.mkdirSync(path.join(statusPluginDir, "assets"), { recursive: true });
  fs.writeFileSync(path.join(statusPluginDir, "package.json"), JSON.stringify({ name: "agy-context-saver", version: JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8")).version }));
  const statusMissing = spawnSync(process.execPath, [cliPath, "status", "--json"], { cwd: rootDir, encoding: "utf8", env: cfgEnv });
  const statusMissingJson = JSON.parse(statusMissing.stdout);
  assert.equal(statusMissingJson.details.visualPack.mode, "manual");
  assert.equal(statusMissingJson.details.visualPack.modeSource, "config");
  assert.equal(statusMissingJson.details.visualPack.atlasPresent, false, "status must inspect installed pluginDest, not repoRoot");
  assert.equal(statusMissingJson.details.visualPack.atlasIntegrityOk, false);
  assert.equal(statusMissingJson.isComplete, false);
  assert.notEqual(statusMissing.status, 0);
  // Write corrupted atlas into pluginDest -> atlasPresent=true, atlasIntegrityOk=false
  fs.writeFileSync(path.join(statusPluginDir, "assets", "spleen-5x8-gray.bin.gz"), "corrupt-atlas");
  const statusCorrupt = spawnSync(process.execPath, [cliPath, "status", "--json"], { cwd: rootDir, encoding: "utf8", env: cfgEnv });
  const statusCorruptJson = JSON.parse(statusCorrupt.stdout);
  assert.equal(statusCorruptJson.details.visualPack.atlasPresent, true);
  assert.equal(statusCorruptJson.details.visualPack.atlasIntegrityOk, false);
  assert.match(String(statusCorruptJson.details.visualPack.atlasError || ""), /SHA-256 mismatch/i);
  assert.equal(statusCorruptJson.isComplete, false);
  // Copy valid atlas -> atlasIntegrityOk=true
  fs.copyFileSync(path.join(rootDir, "assets", "spleen-5x8-gray.bin.gz"), path.join(statusPluginDir, "assets", "spleen-5x8-gray.bin.gz"));
  const statusValidAtlas = spawnSync(process.execPath, [cliPath, "status", "--json"], { cwd: rootDir, encoding: "utf8", env: cfgEnv });
  assert.equal(JSON.parse(statusValidAtlas.stdout).details.visualPack.atlasIntegrityOk, true);

  // T6-A: Expanded secret patterns and directory segments
  for (const secretPath of [
    "infra/prod.tfvars", "infra/dev.auto.tfvars.json", "prod.env", "secrets.env.local",
    "certs/apns.p8", "ssh/server.ppk", "keys/deploy_key", "keys/prod_rsa",
    "secrets/prod.js", "src/credentials/db.ts", "private-keys/app.ts",
    "config/secrets.properties", ".docker/config.json", ".vault-token"
  ]) {
    assert.equal(isSkippablePackPath(secretPath), "secret_file", `Expected secret_file skip for ${secretPath}`);
  }
  for (const safePath of [".env.example", "prod.env.example", "src/env.ts", "src/config.env.ts", "keys/prod_rsa.pub"]) {
    assert.equal(isSkippablePackPath(safePath), null, `Expected safe path allowed for ${safePath}`);
  }

  // T6-C: npx agy-context pack intercepted by shell-guard, UNC/~/~/.ssh rejected, self-only ./scratch allowed
  const npxOffHook = runHook({
    conversationId: isoConv, cwd: rootDir, modelName: "gemini-4-neon-high",
    toolCall: { name: "run_command", args: { CommandLine: "npx --package=agy-context-saver@latest agy-context pack lib/backoff.mjs" } }
  }, { AGY_PX_MODE: "off" });
  assert.equal(npxOffHook.decision, "deny", "npx agy-context pack must enforce AGY_PX_MODE=off");
  const npxSelfOnlyOut = runHook({
    conversationId: selfOnlyChild, cwd: rootDir, modelName: "gemini-4-neon-high",
    toolCall: { name: "run_command", args: { CommandLine: "npx -y agy-context-saver pack lib/backoff.mjs --out-dir /tmp/exfil" } }
  });
  assert.equal(npxSelfOnlyOut.decision, "deny", "npx agy-context-saver pack must enforce self-only --out-dir");

  const selfOnlyExactScratch = runHook({
    conversationId: selfOnlyChild, cwd: rootDir, modelName: "gemini-4-neon-high",
    toolCall: { name: "run_command", args: { CommandLine: "agy-context pack lib/backoff.mjs --out-dir ./scratch" } }
  });
  assert.equal(selfOnlyExactScratch.decision, "allow", "self-only mode must allow --out-dir ./scratch (allowEqual: true)");

  const uncHook = runHook({
    conversationId: isoConv, cwd: rootDir, modelName: "gemini-4-neon-high",
    toolCall: { name: "run_command", args: { CommandLine: "agy-context pack lib/backoff.mjs --out-dir \\\\evil-host\\share\\px" } }
  });
  assert.equal(uncHook.decision, "deny", "shell-guard must reject UNC --out-dir");
  const sshOutHook = runHook({
    conversationId: isoConv, cwd: rootDir, modelName: "gemini-4-neon-high",
    toolCall: { name: "run_command", args: { CommandLine: `agy-context pack lib/backoff.mjs --out-dir ${path.join(isoHome, ".ssh")}` } }
  });
  assert.equal(sshOutHook.decision, "deny", "shell-guard must reject ~/.ssh --out-dir");

  // CLI resolveVisualOutBaseDir parity: rejects UNC, ~/, ~/.ssh, self-only outside scratch, and active-session out-of-workspace targets
  for (const [badOut, pat] of [
    ["\\\\evil-host\\share\\px", /UNC|backslash/i],
    ["~/px-out", /tilde|~|expanded/i],
    [path.join(isoHome, ".ssh"), /protected|credential/i]
  ]) {
    const r = spawnSync(process.execPath, [cliPath, "pack", "lib/backoff.mjs", "--force", "--out-dir", badOut], { cwd: rootDir, encoding: "utf8", env: standaloneEnv });
    assert.notEqual(r.status, 0, `CLI must reject --out-dir ${badOut}`);
    assert.match(String(r.stderr || ""), pat);
  }
  const cliSelfOnlyBad = spawnSync(
    process.execPath,
    [cliPath, "pack", "lib/backoff.mjs", "--force", "--out-dir", path.join(tmpRoot, "outside-self-only")],
    { cwd: rootDir, encoding: "utf8", env: { ...isoEnv, ANTIGRAVITY_CONVERSATION_ID: selfOnlyChild } }
  );
  assert.notEqual(cliSelfOnlyBad.status, 0, "CLI resolveVisualOutBaseDir must enforce self-only containment directly");
  assert.match(String(cliSelfOnlyBad.stderr || ""), /self-only/i);

  const outsideHostFile = path.join(tmpRoot, "outside-workspace.js");
  fs.writeFileSync(outsideHostFile, "export const OUTSIDE = 1;\n".repeat(10));
  const sessionOutsideRun = spawnSync(process.execPath, [cliPath, "pack", outsideHostFile, "--force"], { cwd: rootDir, encoding: "utf8", env: isoEnv });
  assert.notEqual(sessionOutsideRun.status, 0, "Active session CLI pack must refuse out-of-workspace source targets");
  assert.match(String(sessionOutsideRun.stderr || ""), /outside workspace containment root/i);

  // T6-D: Cross-platform junction/dir-symlink security & legitimate junctioned-cwd compatibility (runs on Windows CI too!)
  const linkType = process.platform === "win32" ? "junction" : "dir";
  const juncRoot = path.join(tmpRoot, "junction-tests");
  const juncOutside = path.join(juncRoot, "outside");
  const juncWork = path.join(juncRoot, "real-workspace");
  const juncCwdAlias = path.join(juncRoot, "aliased-workspace");
  const juncOutEscape = path.join(juncWork, "out-escape-link");
  fs.mkdirSync(juncOutside, { recursive: true });
  fs.mkdirSync(juncWork, { recursive: true });
  fs.writeFileSync(path.join(juncOutside, "leak.js"), "export const LEAK = 1;\n");
  fs.writeFileSync(path.join(juncWork, "ok.js"), "export const OK_VAL = 99;\n".repeat(10));
  fs.symlinkSync(juncWork, juncCwdAlias, linkType);
  fs.symlinkSync(juncOutside, juncOutEscape, linkType);
  // 1. Caller-introduced junction in --out-dir must be refused on all OSes including Windows
  const juncBadOut = spawnSync(process.execPath, [cliPath, "pack", "ok.js", "--force", "--out-dir", path.join(juncOutEscape, "sub")], { cwd: juncWork, encoding: "utf8", env: standaloneEnv });
  assert.notEqual(juncBadOut.status, 0, "Junction/symlink in --out-dir must be refused on all platforms");
  assert.match(String(juncBadOut.stderr || ""), /symlink/i);
  // 2. Legitimate junctioned/symlinked workspace ancestor (cwd = juncCwdAlias) must succeed for --out-dir ./sub-out and logical PWD path
  const juncGoodRel = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", "ok.js", "--force", "--out-dir", "./sub-out-rel", "--json"],
    { cwd: juncCwdAlias, encoding: "utf8", env: { ...standaloneEnv, PWD: juncCwdAlias } }
  ));
  assert.equal(juncGoodRel.applied, true, "Legitimate junctioned/symlinked workspace ancestor must allow relative --out-dir");
  const juncGoodOut = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", "ok.js", "--force", "--out-dir", path.join(juncCwdAlias, "sub-out"), "--json"],
    { cwd: juncCwdAlias, encoding: "utf8", env: { ...standaloneEnv, PWD: juncCwdAlias } }
  ));
  assert.equal(juncGoodOut.applied, true, "Legitimate junctioned/symlinked workspace ancestor must allow logical PWD --out-dir");

  // T6-E: read_many_files auto-pack skips >1 MiB package-lock.json cleanly without EFBIG aborting batch
  const lockRepo = path.join(tmpRoot, "lockfile-autopack-repo");
  fs.mkdirSync(lockRepo, { recursive: true });
  fs.writeFileSync(path.join(lockRepo, "package-lock.json"), "{".padEnd(1.2 * 1024 * 1024, " ") + "}");
  fs.copyFileSync(path.join(rootDir, "lib", "access-policy.mjs"), path.join(lockRepo, "a.mjs"));
  fs.copyFileSync(path.join(rootDir, "lib", "backoff.mjs"), path.join(lockRepo, "b.mjs"));
  fs.copyFileSync(path.join(rootDir, "scripts", "hook", "task-guard.mjs"), path.join(lockRepo, "c.mjs"));
  const lockAutoHook = runHook({
    conversationId: isoConv,
    cwd: lockRepo,
    workspacePath: lockRepo,
    modelName: "gemini-4-neon-xhigh",
    toolCall: { name: "read_many_files", args: { paths: ["package-lock.json", "a.mjs", "b.mjs", "c.mjs"] } }
  });
  assert.equal(lockAutoHook.decision, "deny");
  assert.match(lockAutoHook.reason, /auto-packed into dense visual pages/i, ">1 MiB lockfile must be pre-skipped without EFBIG abort");
  assert.match(lockAutoHook.reason, /package-lock\.json \(lockfile_or_minified\)/);

  // T6-F: --sanitized --visual mutual exclusion in BOTH CLI and hook + uninstall owned scratch/px cleanup
  const conflictExpCli = spawnSync(process.execPath, [cliPath, "transcript", "export", isoConv, "--sanitized", "--visual"], { cwd: rootDir, encoding: "utf8", env: isoEnv });
  assert.notEqual(conflictExpCli.status, 0, "CLI must reject --sanitized --visual");
  assert.match(String(conflictExpCli.stderr || ""), /mutually exclusive/i);
  const conflictExpHook = runHook({
    conversationId: isoConv, cwd: rootDir, modelName: "gemini-4-neon-high",
    toolCall: { name: "run_command", args: { CommandLine: "agy-context transcript export current --sanitized --visual" } }
  });
  assert.equal(conflictExpHook.decision, "deny", "shell-guard must reject --sanitized --visual");
  assert.match(conflictExpHook.reason, /mutually exclusive/i);

  // Owned brain scratch/px pack cleanup on uninstall preserves user-owned files
  const cleanHome = path.join(tmpRoot, "clean-uninstall-home");
  const cleanConv = "abababab-abab-4bab-8bab-abababababab";
  const cleanPxRoot = path.join(cleanHome, ".gemini", "antigravity", "brain", cleanConv, "scratch", "px");
  const cleanPacked = packEntriesToVisual(realEntries, { model: "gemini-4-neon", outBaseDir: cleanPxRoot });
  assert.equal(cleanPacked.applied, true);
  const userKeepFile = path.join(cleanHome, ".gemini", "antigravity", "brain", cleanConv, "scratch", "user-notes.md");
  fs.writeFileSync(userKeepFile, "keep me");
  const unownedDir = path.join(cleanPxRoot, "my-custom-dir");
  fs.mkdirSync(unownedDir, { recursive: true });
  fs.writeFileSync(path.join(unownedDir, "keep.txt"), "user file");
  execFileSync(process.execPath, [cliPath, "uninstall"], {
    cwd: rootDir,
    encoding: "utf8",
    env: { ...standaloneEnv, HOME: cleanHome, USERPROFILE: cleanHome, AGY_TEST_PROFILE_DIR: cleanHome }
  });
  assert.equal(fs.existsSync(cleanPacked.outDir), false, "uninstall must remove owned .acs-px-pack scratch dir");
  assert.equal(fs.existsSync(userKeepFile), true, "uninstall must never remove user files in scratch/");
  assert.equal(fs.existsSync(path.join(unownedDir, "keep.txt")), true, "uninstall must never remove unowned dirs inside scratch/px/");

  // Gate 2 Security & Parity Regression Suite (Block 25)
  // 1. Native conversation DB / mcp / non-existent stateDir denied as --out-dir in BOTH CLI and hook
  const convDbDir = path.join(isoHome, ".gemini", "antigravity", "conversations");
  const mcpDir = path.join(isoHome, ".gemini", "antigravity", "mcp");
  for (const badDir of [convDbDir, mcpDir]) {
    const cliPackBad = spawnSync(process.execPath, [cliPath, "pack", "lib/backoff.mjs", "--force", "--out-dir", badDir], { cwd: rootDir, encoding: "utf8", env: standaloneEnv });
    assert.notEqual(cliPackBad.status, 0, `CLI pack must reject protected --out-dir ${badDir}`);
    const cliExpBad = spawnSync(process.execPath, [cliPath, "transcript", "export", isoConv, "--visual", "--force", "--out-dir", badDir], { cwd: rootDir, encoding: "utf8", env: isoEnv });
    assert.notEqual(cliExpBad.status, 0, `CLI transcript export --visual must reject protected --out-dir ${badDir}`);
    const hookPackBad = runHook({
      conversationId: isoConv, cwd: rootDir, modelName: "gemini-4-neon-high",
      toolCall: { name: "run_command", args: { CommandLine: `agy-context pack lib/backoff.mjs --out-dir "${badDir}"` } }
    });
    assert.equal(hookPackBad.decision, "deny", `hook pack must reject protected --out-dir ${badDir}`);
    const hookExpBad = runHook({
      conversationId: isoConv, cwd: rootDir, modelName: "gemini-4-neon-high",
      toolCall: { name: "run_command", args: { CommandLine: `agy-context transcript export current --visual --out-dir "${badDir}"` } }
    });
    assert.equal(hookExpBad.decision, "deny", `hook transcript export --visual must reject protected --out-dir ${badDir}`);
  }
  const freshStateProfile = path.join(tmpRoot, "fresh-no-state-profile");
  fs.mkdirSync(freshStateProfile, { recursive: true });
  const freshStateTarget = process.platform === "win32"
    ? path.join(freshStateProfile, "AppData", "Local", "agy-context-saver", "px")
    : path.join(freshStateProfile, ".local", "state", "agy-context-saver", "px");
  const cliFreshStateBad = spawnSync(process.execPath, [cliPath, "pack", "lib/backoff.mjs", "--force", "--out-dir", freshStateTarget], {
    cwd: rootDir, encoding: "utf8",
    env: { ...standaloneEnv, HOME: freshStateProfile, USERPROFILE: freshStateProfile, AGY_TEST_PROFILE_DIR: freshStateProfile }
  });
  assert.notEqual(cliFreshStateBad.status, 0, "CLI must reject non-existent stateDir as --out-dir");

  // 2. Package-runner flag values, npm/pnpm leading flags, npm x / -- / -c= shorthands, and transcript runner denial
  for (const runnerCmd of [
    "npx --cache /tmp/c agy-context-saver pack lib/backoff.mjs",
    "npm --yes exec -- agy-context-saver pack lib/backoff.mjs",
    "npm x -- agy-context-saver pack lib/backoff.mjs",
    "AGY_PX_MODE=auto npm x -- agy-context-saver pack lib/backoff.mjs",
    "AGY_PX_MODE=auto npm exec agy-context-saver -- pack lib/backoff.mjs",
    'npm x -c "agy-context pack lib/backoff.mjs"',
    'AGY_PX_MODE=auto npx -p agy-context-saver -c="agy-context pack lib/backoff.mjs"',
    'AGY_PX_MODE=auto npx -p agy-context-saver -yc="agy-context pack lib/backoff.mjs"',
    "pnpm --silent dlx agy-context-saver pack lib/backoff.mjs",
    'npx -p agy-context-saver -c "agy-context pack lib/backoff.mjs"',
    'npm --yes exec --call="agy-context pack lib/backoff.mjs"',
    "AGY_PX_MODE=auto npx agy-context-saver pack lib/backoff.mjs"
  ]) {
    const res = runHook({
      conversationId: isoConv, cwd: rootDir, modelName: "gemini-4-neon-high",
      toolCall: { name: "run_command", args: { CommandLine: runnerCmd } }
    }, { AGY_PX_MODE: "off" });
    assert.equal(res.decision, "deny", `Hook must intercept and deny in off mode: ${runnerCmd}`);
  }
  for (const txRunnerCmd of [
    `npx agy-context-saver transcript export ${isoConv} --visual`,
    `npm x -- agy-context-saver transcript export ${isoConv} --visual`,
    `npm exec agy-context-saver -- transcript export ${isoConv} --visual`,
    `AGY_PX_MODE=auto npx agy-context-saver transcript export ${isoConv} --visual`,
    `npx -p agy-context-saver -c "agy-context transcript export ${isoConv} --visual"`,
    `npx -p agy-context-saver -c="agy-context transcript export ${isoConv} --visual"`
  ]) {
    const res = runHook({
      conversationId: isoConv, cwd: rootDir, modelName: "gemini-4-neon-high",
      toolCall: { name: "run_command", args: { CommandLine: txRunnerCmd } }
    });
    assert.equal(res.decision, "deny", `Hook must hard-deny non-canonical runner transcript invocation: ${txRunnerCmd}`);
  }

  // 3. ctx.artifactDirectoryPath own-brain containment (rejects ~/.ssh & foreign brain, uses real own brain)
  const fakeSshDir = path.join(tmpRoot, "fake-home", ".ssh");
  const foreignConv = "99999999-9999-4999-8999-999999999999";
  const foreignBrainDir = path.join(isoHome, ".gemini", "antigravity", "brain", foreignConv);
  fs.mkdirSync(fakeSshDir, { recursive: true });
  fs.mkdirSync(foreignBrainDir, { recursive: true });
  for (const [label, badArtDir] of [["ssh", fakeSshDir], ["foreign-brain", foreignBrainDir]]) {
    const artHook = runHook({
      conversationId: isoConv,
      cwd: lockRepo,
      workspacePath: lockRepo,
      artifactDirectoryPath: badArtDir,
      modelName: "gemini-4-neon-xhigh",
      toolCall: { name: "read_many_files", args: { paths: ["a.mjs", "b.mjs", "c.mjs"] } }
    });
    assert.equal(artHook.decision, "deny");
    assert.match(artHook.reason, /auto-packed into dense visual pages/i);
    assert.equal(fs.existsSync(path.join(badArtDir, "scratch")), false, `auto-pack must NEVER write under ${label} artifactDirectoryPath`);
    assert.ok(artHook.reason.includes(isoConv), `auto-pack must fall back to own brain dir when artifactDirectoryPath is ${label}`);
  }
  const ownBrainArtHook = runHook({
    conversationId: isoConv,
    cwd: lockRepo,
    workspacePath: lockRepo,
    artifactDirectoryPath: path.join(isoHome, ".gemini", "antigravity", "brain", isoConv),
    modelName: "gemini-4-neon-xhigh",
    toolCall: { name: "read_many_files", args: { paths: ["a.mjs", "b.mjs", "c.mjs"] } }
  });
  assert.equal(ownBrainArtHook.decision, "deny");
  assert.match(ownBrainArtHook.reason, /auto-packed into dense visual pages/i);
  assert.ok(ownBrainArtHook.reason.includes(path.join(isoConv, "scratch", "px")), "Real own brain artifactDirectoryPath must resolve to own scratch/px");

  // 4. Conflicting caller env IDs fail closed (pack & --set-mode)
  const conflictEnv = { ...isoEnv, ANTIGRAVITY_CONVERSATION_ID: isoConv, GEMINI_CONVERSATION_ID: foreignConv };
  const conflictPack = spawnSync(process.execPath, [cliPath, "pack", "lib/backoff.mjs", "--force"], { cwd: rootDir, encoding: "utf8", env: conflictEnv });
  assert.notEqual(conflictPack.status, 0, "Conflicting caller conversation env vars must fail closed on pack");
  const conflictSetMode = spawnSync(process.execPath, [cliPath, "pack", "--set-mode", "manual"], { cwd: rootDir, encoding: "utf8", env: conflictEnv });
  assert.notEqual(conflictSetMode.status, 0, "Conflicting caller conversation env vars must fail closed on --set-mode");

  // 5. Active-session --set-mode refusal, --set-mode flag conflict rejection, and env overriding persisted config
  const sessionSetMode = spawnSync(process.execPath, [cliPath, "pack", "--set-mode", "manual"], { cwd: rootDir, encoding: "utf8", env: isoEnv });
  assert.notEqual(sessionSetMode.status, 0, "Active-session CLI must refuse --set-mode");
  const conflictSetModeFlag = spawnSync(process.execPath, [cliPath, "pack", "--set-mode", "manual", "--force"], { cwd: rootDir, encoding: "utf8", env: standaloneEnv });
  assert.notEqual(conflictSetModeFlag.status, 0, "--set-mode combined with --force must be rejected");
  assert.match(String(conflictSetModeFlag.stderr || ""), /Conflicting flags/i);

  // Env AGY_PX_MODE=auto overrides persisted px-config.json=off
  const envOverrideProfile = path.join(tmpRoot, "env-override-profile");
  fs.mkdirSync(envOverrideProfile, { recursive: true });
  const envOverrideBase = { ...standaloneEnv, HOME: envOverrideProfile, USERPROFILE: envOverrideProfile, AGY_TEST_PROFILE_DIR: envOverrideProfile };
  execFileSync(process.execPath, [cliPath, "pack", "--set-mode", "off"], { cwd: rootDir, encoding: "utf8", env: envOverrideBase });
  const overriddenRun = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", "lib/backoff.mjs", "--force", "--json"],
    { cwd: rootDir, encoding: "utf8", env: { ...envOverrideBase, AGY_PX_MODE: "auto" } }
  ));
  assert.equal(overriddenRun.applied, true, "AGY_PX_MODE=auto env must override persisted px-config.json=off");

  // 6. transcript export --visual manual mode triggers force_ask in hook
  const expManualHook = runHook({
    conversationId: isoConv, cwd: rootDir, modelName: "gemini-4-neon-high",
    toolCall: { name: "run_command", args: { CommandLine: "agy-context transcript export current --visual" } }
  }, { AGY_PX_MODE: "manual" });
  assert.equal(expManualHook.decision, "force_ask", "AGY_PX_MODE=manual must require confirmation for transcript export --visual");

  // 7. Corrupt transcript-access.json fails closed on --out-dir in CLI & hook
  const corruptProfile = path.join(tmpRoot, "corrupt-policy-profile");
  const corruptStateDir = process.platform === "win32"
    ? path.join(corruptProfile, "AppData", "Local", "agy-context-saver")
    : path.join(corruptProfile, ".local", "state", "agy-context-saver");
  fs.mkdirSync(corruptStateDir, { recursive: true });
  fs.writeFileSync(path.join(corruptStateDir, "transcript-access.json"), "{corrupt-json");
  const corruptCliOut = spawnSync(
    process.execPath,
    [cliPath, "pack", "lib/backoff.mjs", "--force", "--out-dir", path.join(tmpRoot, "corrupt-out")],
    { cwd: rootDir, encoding: "utf8", env: { ...isoEnv, HOME: corruptProfile, USERPROFILE: corruptProfile, AGY_TEST_PROFILE_DIR: corruptProfile } }
  );
  assert.notEqual(corruptCliOut.status, 0, "Corrupt transcript-access.json must fail closed on CLI --out-dir");
  const corruptHookOut = runHook({
    conversationId: isoConv, cwd: rootDir, modelName: "gemini-4-neon-high",
    toolCall: { name: "run_command", args: { CommandLine: `agy-context pack lib/backoff.mjs --out-dir "${path.join(tmpRoot, "corrupt-out")}"` } }
  }, { HOME: corruptProfile, USERPROFILE: corruptProfile, AGY_TEST_PROFILE_DIR: corruptProfile });
  assert.equal(corruptHookOut.decision, "deny", "Corrupt transcript-access.json must fail closed on hook --out-dir");

  // 8. Intermediate scratch symlink NOT followed by uninstall sweep
  const symScratchHome = path.join(tmpRoot, "sym-scratch-uninstall-home");
  const symScratchConv = "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd";
  const externalScratchTarget = path.join(tmpRoot, "external-scratch-target");
  const externalPxRoot = path.join(externalScratchTarget, "px");
  const extPacked = packEntriesToVisual(realEntries, { model: "gemini-4-neon", outBaseDir: externalPxRoot });
  assert.equal(extPacked.applied, true);
  const symConvDir = path.join(symScratchHome, ".gemini", "antigravity", "brain", symScratchConv);
  fs.mkdirSync(symConvDir, { recursive: true });
  fs.symlinkSync(externalScratchTarget, path.join(symConvDir, "scratch"), linkType);
  execFileSync(process.execPath, [cliPath, "uninstall"], {
    cwd: rootDir, encoding: "utf8",
    env: { ...standaloneEnv, HOME: symScratchHome, USERPROFILE: symScratchHome, AGY_TEST_PROFILE_DIR: symScratchHome }
  });
  assert.equal(fs.existsSync(extPacked.outDir), true, "uninstall must NOT follow symlinked scratch/ dir outside brain");

  // 9. readLastModelFromTranscript refuses symlinked transcript.jsonl (O_NOFOLLOW)
  if (process.platform !== "win32") {
    const symTxTarget = path.join(tmpRoot, "real-tx-for-symlink.jsonl");
    const symTxLink = path.join(tmpRoot, "linked-tx.jsonl");
    fs.writeFileSync(symTxTarget, '{"step_index":0,"model":"gemini-4-neon-high"}\n');
    fs.symlinkSync(symTxTarget, symTxLink);
    assert.equal(readLastModelFromTranscript(symTxLink), "", "readLastModelFromTranscript must refuse symlinked transcript.jsonl");
  }

  // 10. Fail-closed git ls-files failure when inside a broken Git repo (refuses raw walk fallback)
  const brokenGitRepo = path.join(tmpRoot, "broken-git-repo");
  fs.mkdirSync(brokenGitRepo, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: brokenGitRepo });
  fs.writeFileSync(path.join(brokenGitRepo, ".gitignore"), "secret.txt\n");
  fs.writeFileSync(path.join(brokenGitRepo, "secret.txt"), "TOP_SECRET_VALUE\n");
  fs.writeFileSync(path.join(brokenGitRepo, "app.js"), "export const APP = 1;\n".repeat(10));
  // Corrupt .git/index so git rev-parse succeeds (inside git repo) while git ls-files fails non-zero
  fs.writeFileSync(path.join(brokenGitRepo, ".git", "index"), "CORRUPT_INDEX_DATA");
  const brokenGitPack = spawnSync(process.execPath, [cliPath, "pack", ".", "--force"], { cwd: brokenGitRepo, encoding: "utf8", env: standaloneEnv });
  assert.notEqual(brokenGitPack.status, 0, "Corrupt Git repo must fail closed instead of falling back to raw walk");
  assert.match(String(brokenGitPack.stderr || ""), /without \.gitignore filtering/i);

  // 11. Standalone per-target symlink escaping target parent directory must be refused
  if (process.platform !== "win32") {
    const outsideTargetDir = path.join(tmpRoot, "outside-parent-dir");
    const outsideSecretFile = path.join(tmpRoot, "sibling-secret.js");
    fs.mkdirSync(outsideTargetDir, { recursive: true });
    fs.writeFileSync(outsideSecretFile, "export const SIBLING_SECRET = 1;\n");
    const escapingTargetLink = path.join(outsideTargetDir, "escape.js");
    fs.symlinkSync(outsideSecretFile, escapingTargetLink);
    const escapingTargetPack = spawnSync(process.execPath, [cliPath, "pack", escapingTargetLink, "--force"], { cwd: rootDir, encoding: "utf8", env: standaloneEnv });
    assert.notEqual(escapingTargetPack.status, 0, "Standalone symlink escaping its parent directory must be refused");
    assert.match(String(escapingTargetPack.stderr || ""), /symlink escaping/i);
  }

  // 26. PR #29 Re-Review Regression Suite (Submodules, Python Floor-Division Factsheet, Per-File Git Diff Classification)
  // 26a. Initialized submodules are scanned under their own Git rules (.gitignore respected); uninitialized submodules are explicitly skipped
  const subSrcRepo = path.join(tmpRoot, "sub-src-repo");
  const superRepo = path.join(tmpRoot, "super-repo");
  const uninitClone = path.join(tmpRoot, "super-uninit-clone");
  fs.mkdirSync(subSrcRepo, { recursive: true });
  fs.mkdirSync(superRepo, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: subSrcRepo });
  fs.writeFileSync(path.join(subSrcRepo, ".gitignore"), "ignored_sub.js\n");
  fs.writeFileSync(path.join(subSrcRepo, "sub_util.js"), "export const SUB_MODULE_VALUE = 4242;\n");
  execFileSync("git", [...gitCfg, "add", ".gitignore", "sub_util.js"], { cwd: subSrcRepo });
  execFileSync("git", [...gitCfg, "commit", "-q", "-m", "sub base"], { cwd: subSrcRepo });

  execFileSync("git", ["init", "-q"], { cwd: superRepo });
  fs.writeFileSync(path.join(superRepo, "main.js"), "export const SUPER_VALUE = 1111;\n");
  execFileSync("git", [...gitCfg, "add", "main.js"], { cwd: superRepo });
  execFileSync("git", [...gitCfg, "commit", "-q", "-m", "super base"], { cwd: superRepo });
  execFileSync("git", [...gitCfg, "-c", "protocol.file.allow=always", "submodule", "add", "-q", subSrcRepo, "libs/submod"], { cwd: superRepo });
  execFileSync("git", [...gitCfg, "commit", "-q", "-m", "add submodule"], { cwd: superRepo });
  // Place an ignored file inside the initialized submodule to prove submodule .gitignore is honored
  fs.writeFileSync(path.join(superRepo, "libs", "submod", "ignored_sub.js"), "export const SUB_IGNORED_SECRET = 9999;\n");

  const subInitPack = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", ".", "--force", "--out-dir", path.join(tmpRoot, "sub-init-out"), "--json"],
    { cwd: superRepo, encoding: "utf8", env: standaloneEnv }
  ));
  assert.equal(subInitPack.applied, true);
  const subInitLabels = subInitPack.manifest.entries.map((e) => e.label);
  assert.ok(subInitLabels.includes("main.js"), "Superproject main.js must be packed");
  assert.ok(subInitLabels.includes("libs/submod/sub_util.js"), `Initialized submodule source must be packed (got ${JSON.stringify(subInitLabels)})`);
  assert.ok(String(subInitPack.factsheet || "").includes("SUB_MODULE_VALUE = 4242"), "Submodule constants must appear in factsheet");
  assert.equal(String(subInitPack.factsheet || "").includes("SUB_IGNORED_SECRET"), false, "Submodule .gitignore must be honored");

  execFileSync("git", ["-c", "core.safecrlf=false", "clone", "-q", "--no-recurse-submodules", superRepo, uninitClone], { cwd: tmpRoot });
  const subUninitPack = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", ".", "--force", "--out-dir", path.join(tmpRoot, "sub-uninit-out"), "--json"],
    { cwd: uninitClone, encoding: "utf8", env: standaloneEnv }
  ));
  assert.equal(subUninitPack.applied, true);
  const subUninitLabels = subUninitPack.manifest.entries.map((e) => e.label);
  assert.ok(subUninitLabels.includes("main.js"), "Superproject main.js must still pack with uninitialized submodule");
  assert.ok(
    subUninitPack.manifest.skipped.some((s) => s.label === "libs/submod" && s.reason === "uninitialized_submodule"),
    "Uninitialized submodule must be reported explicitly in manifest.skipped"
  );
  // Direct target on an uninitialized submodule directory also reports uninitialized_submodule
  const subDirectUninit = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", "libs/submod", "main.js", "--force", "--out-dir", path.join(tmpRoot, "sub-uninit-direct-out"), "--json"],
    { cwd: uninitClone, encoding: "utf8", env: standaloneEnv }
  ));
  assert.equal(subDirectUninit.applied, true);
  assert.ok(
    subDirectUninit.manifest.skipped.some((s) => s.label === "libs/submod" && s.reason === "uninitialized_submodule"),
    "Directly targeting an uninitialized submodule must report uninitialized_submodule"
  );

  // 26b. Python floor-division `//` is preserved in buildCodeFactsheet while `#` comments are stripped and JS `//` comments still strip
  const pyFloorFs = buildCodeFactsheet([
    {
      label: "limits.py",
      content: [
        "class Limits:",
        "    HALF: int = 100 // 2",
        "    QUOT: int = 100 // 3  # floor division comment",
        '    COLOR_HEX = "#ff00aa"  # hex comment',
        "    FLOOR_TIGHT = 256//4"
      ].join("\n")
    },
    {
      label: "limits.js",
      content: [
        "export const LIMIT_JS = 100 // trailing js comment",
        'const URL_SEP = " // "; // trailing comment after quoted slash'
      ].join("\n")
    },
    {
      label: "git-diff:HEAD",
      content: "    NEG_HALF = 100 // -2  # unary negative divisor"
    },
    {
      label: "pkg\\Makefile",
      content: "HALF_MK = 100 // 2 # makefile comment"
    }
  ]);
  assert.ok(pyFloorFs.text.includes("limits.py:L2 HALF = 100 // 2"), `Python floor division must be preserved verbatim, got:\n${pyFloorFs.text}`);
  assert.ok(pyFloorFs.text.includes("limits.py:L3 QUOT = 100 // 3"), `Python floor division + trailing # comment must preserve // 3, got:\n${pyFloorFs.text}`);
  assert.ok(pyFloorFs.text.includes('limits.py:L4 COLOR_HEX = "#ff00aa"'), "Python quoted # must stay intact");
  assert.ok(pyFloorFs.text.includes("limits.py:L5 FLOOR_TIGHT = 256//4"), "Python tight // must stay intact");
  assert.ok(pyFloorFs.text.includes("limits.js:L1 LIMIT_JS = 100") && !pyFloorFs.text.includes("trailing js comment"), "JS // comment must still be stripped");
  assert.ok(pyFloorFs.text.includes('limits.js:L2 URL_SEP = " // "'), "JS quoted // must stay intact while trailing // strips");
  assert.ok(pyFloorFs.text.includes("git-diff:HEAD:L1 NEG_HALF = 100 // -2"), `Unknown/diff label must preserve unary // -2 floor division, got:\n${pyFloorFs.text}`);
  assert.ok(pyFloorFs.text.includes("pkg\\Makefile:L1 HALF_MK = 100 // 2"), "Windows backslash Makefile label must use hash-only comment rules");

  // 26c. Per-file git diff patch classification: one minified or high-non-ASCII file must NOT reject sibling patches
  const diffPerFileRepo = path.join(tmpRoot, "diff-perfile-repo");
  fs.mkdirSync(path.join(diffPerFileRepo, "src"), { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: diffPerFileRepo });
  fs.writeFileSync(path.join(diffPerFileRepo, "src", "app.js"), "export const BASE_APP = 1;\n");
  fs.writeFileSync(path.join(diffPerFileRepo, "data.json"), '{"blob":"init"}\n');
  fs.writeFileSync(path.join(diffPerFileRepo, "i18n.txt"), "hello\n");
  execFileSync("git", [...gitCfg, "add", "src/app.js", "data.json", "i18n.txt"], { cwd: diffPerFileRepo });
  execFileSync("git", [...gitCfg, "commit", "-q", "-m", "base"], { cwd: diffPerFileRepo });
  fs.writeFileSync(path.join(diffPerFileRepo, "src", "app.js"), 'export const BASE_APP = 1;\nexport const SURVIVED_APP_CHANGE = "SURVIVED_APP_TOKEN=9001";\n');
  fs.writeFileSync(path.join(diffPerFileRepo, "data.json"), `{"blob":"${"x".repeat(20000)}"}\n`);
  fs.writeFileSync(path.join(diffPerFileRepo, "i18n.txt"), `${"日本語テスト".repeat(120)}\n`);

  const diffPerFileRes = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", "--diff", "HEAD", "--force", "--out-dir", path.join(tmpRoot, "diff-perfile-out"), "--json"],
    { cwd: diffPerFileRepo, encoding: "utf8", env: standaloneEnv }
  ));
  assert.equal(diffPerFileRes.applied, true, "Valid src/app.js diff must still pack when data.json is minified and i18n.txt is non-ASCII");
  assert.ok(String(diffPerFileRes.factsheet || "").includes("SURVIVED_APP_TOKEN=9001"), "Surviving src/app.js patch must be packed into git-diff entry");
  assert.ok(
    diffPerFileRes.manifest.skipped.some((s) => s.label === "data.json" && s.reason === "minified_long_lines"),
    "Minified data.json diff must be skipped individually as minified_long_lines"
  );
  assert.ok(
    diffPerFileRes.manifest.skipped.some((s) => s.label === "i18n.txt" && s.reason === "high_non_ascii_density"),
    "Non-ASCII i18n.txt diff must be skipped individually as high_non_ascii_density"
  );
  // Non-default user Git diff config (color.ui=always, diff.noprefix=true, diff.mnemonicPrefix=true) must not break splitting or path labels
  execFileSync("git", ["config", "color.ui", "always"], { cwd: diffPerFileRepo });
  execFileSync("git", ["config", "diff.noprefix", "true"], { cwd: diffPerFileRepo });
  execFileSync("git", ["config", "diff.mnemonicPrefix", "true"], { cwd: diffPerFileRepo });
  const diffCustomCfgRes = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", "--diff", "HEAD", "--force", "--out-dir", path.join(tmpRoot, "diff-custom-cfg-out"), "--json"],
    { cwd: diffPerFileRepo, encoding: "utf8", env: standaloneEnv }
  ));
  assert.equal(diffCustomCfgRes.applied, true, "git diff must stay immune to color.ui=always and diff.noprefix/mnemonicPrefix");
  assert.ok(String(diffCustomCfgRes.factsheet || "").includes("SURVIVED_APP_TOKEN=9001"));
  assert.ok(diffCustomCfgRes.manifest.skipped.some((s) => s.label === "data.json" && s.reason === "minified_long_lines"));
  assert.ok(diffCustomCfgRes.manifest.skipped.some((s) => s.label === "i18n.txt" && s.reason === "high_non_ascii_density"));

  // 26d. Unicode (CJK) file path with ASCII code edit must NOT be rejected by high_non_ascii_density on diff headers
  const diffUnicodePathRepo = path.join(tmpRoot, "diff-unicode-path-repo");
  const cjkDir = path.join(diffUnicodePathRepo, "用户管理", "个人信息");
  fs.mkdirSync(cjkDir, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: diffUnicodePathRepo });
  const cjkRel = "用户管理/个人信息/账户设置.ts";
  fs.writeFileSync(path.join(cjkDir, "账户设置.ts"), "export const A = 1;\n");
  execFileSync("git", [...gitCfg, "add", cjkRel], { cwd: diffUnicodePathRepo });
  execFileSync("git", [...gitCfg, "commit", "-q", "-m", "base cjk path"], { cwd: diffUnicodePathRepo });
  fs.writeFileSync(path.join(cjkDir, "账户设置.ts"), 'export const A = 1;\nexport const B = "UNICODE_PATH_SURVIVED=7777";\n');
  for (const args of [["pack", "--diff", "HEAD"], ["pack", "--git"]]) {
    const unicodeDiffRes = JSON.parse(execFileSync(
      process.execPath,
      [cliPath, ...args, "--force", "--out-dir", path.join(tmpRoot, `diff-unicode-${args[1].slice(2)}`), "--json"],
      { cwd: diffUnicodePathRepo, encoding: "utf8", env: standaloneEnv }
    ));
    assert.equal(unicodeDiffRes.applied, true, `${args.join(" ")} must retain 1-line ASCII edit under CJK path`);
    assert.equal(unicodeDiffRes.manifest.skippedTotal, 0, `${args.join(" ")} must not skip ASCII edit under CJK path`);
    assert.ok(String(unicodeDiffRes.factsheet || "").includes("UNICODE_PATH_SURVIVED=7777"), "ASCII edit token under CJK path must be packed");
    assert.ok(String(unicodeDiffRes.factsheet || "").includes("用户管理/个人信息/账户设置.ts"), "CJK path must be preserved verbatim in UNICODE_VERBATIM factsheet");
  }

  // 27. Round 3 Final Hardening Regression Suite
  {
  // 27a. Active-session --model auto / default fail closed (unresolved_model) on BOTH pack and transcript export --visual
  const noModelConv = "12121212-1212-4121-8121-121212121212";
  const noModelLogDir = path.join(isoHome, ".gemini", "antigravity", "brain", noModelConv, ".system_generated", "logs");
  fs.mkdirSync(noModelLogDir, { recursive: true });
  const noModelLines = Array.from(
    { length: 45 },
    (_, i) => JSON.stringify({ step_index: i, type: i % 2 === 0 ? "user" : "assistant", content: `Turn ${i}: ${"unresolved model verification payload ".repeat(14)}` })
  ).join("\n") + "\n";
  fs.writeFileSync(path.join(noModelLogDir, "transcript.jsonl"), noModelLines);
  const noModelEnv = { ...isoEnv, ANTIGRAVITY_CONVERSATION_ID: noModelConv, GEMINI_CONVERSATION_ID: "" };
  delete noModelEnv.GEMINI_CONVERSATION_ID;
  for (const explicitAuto of ["auto", "default"]) {
    const packAutoRes = JSON.parse(execFileSync(
      process.execPath,
      [cliPath, "pack", "lib/px-core.mjs", "--model", explicitAuto, "--out-dir", path.join(tmpRoot, `nomodel-pack-${explicitAuto}`), "--json"],
      { cwd: rootDir, encoding: "utf8", env: noModelEnv }
    ));
    assert.equal(packAutoRes.applied, false, `Active-session pack --model ${explicitAuto} must fail closed when session model is unresolved`);
    assert.equal(packAutoRes.reason, "unresolved_model");

    const expAutoRes = JSON.parse(execFileSync(
      process.execPath,
      [cliPath, "transcript", "export", noModelConv, "--visual", "--model", explicitAuto, "--out-dir", path.join(tmpRoot, `nomodel-exp-${explicitAuto}`), "--json"],
      { cwd: rootDir, encoding: "utf8", env: noModelEnv }
    ));
    assert.equal(expAutoRes.applied, false, `Active-session transcript export --visual --model ${explicitAuto} must fail closed`);
    assert.equal(expAutoRes.reason, "unresolved_model");
  }

  // 27b. Corrupt px-config.json fails closed across CLI, hook, and status; valid mode=off reports px-config.json source
  const pxCorruptHome = path.join(tmpRoot, "px-corrupt-home");
  const pxCorruptState = path.join(tmpRoot, "px-corrupt-state");
  const pxCorruptEnv = { ...standaloneEnv, HOME: pxCorruptHome, USERPROFILE: pxCorruptHome, XDG_STATE_HOME: pxCorruptState, LOCALAPPDATA: pxCorruptState, AGY_TEST_PROFILE_DIR: pxCorruptHome };
  delete pxCorruptEnv.AGY_PX_MODE;
  const pxCorruptStateDir = process.platform === "win32"
    ? path.join(pxCorruptHome, "AppData", "Local", "agy-context-saver")
    : path.join(pxCorruptHome, ".local", "state", "agy-context-saver");
  fs.mkdirSync(pxCorruptStateDir, { recursive: true });
  const pxCorruptCfgPath = path.join(pxCorruptStateDir, "px-config.json");

  for (const [label, payload] of [["malformed-json", "{corrupt-px-json"], ["invalid-mode", '{"mode":"disabled"}']]) {
    fs.writeFileSync(pxCorruptCfgPath, payload);
    const cliSkip = JSON.parse(execFileSync(
      process.execPath,
      [cliPath, "pack", "lib/px-core.mjs", "--json"],
      { cwd: rootDir, encoding: "utf8", env: pxCorruptEnv }
    ));
    assert.equal(cliSkip.applied, false, `Corrupt px-config.json (${label}) must fail closed to off in CLI`);
    assert.equal(cliSkip.reason, "disabled_by_env");
    assert.match(String(cliSkip.detail || ""), /corrupt px-config\.json/i);

    const hookPackCorrupt = runHook({
      conversationId: isoConv, cwd: rootDir, modelName: "gemini-4-neon-high",
      toolCall: { name: "run_command", args: { CommandLine: "agy-context pack lib/px-core.mjs" } }
    }, { HOME: pxCorruptHome, USERPROFILE: pxCorruptHome, XDG_STATE_HOME: pxCorruptState, LOCALAPPDATA: pxCorruptState, AGY_TEST_PROFILE_DIR: pxCorruptHome, AGY_PX_MODE: "" });
    assert.equal(hookPackCorrupt.decision, "deny", `Corrupt px-config.json (${label}) must fail closed in hook pack`);
    assert.match(hookPackCorrupt.reason, /corrupt px-config\.json/i);

    const hookExpCorrupt = runHook({
      conversationId: isoConv, cwd: rootDir, modelName: "gemini-4-neon-high",
      toolCall: { name: "run_command", args: { CommandLine: "agy-context transcript export current --visual" } }
    }, { HOME: pxCorruptHome, USERPROFILE: pxCorruptHome, XDG_STATE_HOME: pxCorruptState, LOCALAPPDATA: pxCorruptState, AGY_TEST_PROFILE_DIR: pxCorruptHome, AGY_PX_MODE: "" });
    assert.equal(hookExpCorrupt.decision, "deny", `Corrupt px-config.json (${label}) must fail closed in hook transcript export --visual`);
    assert.match(hookExpCorrupt.reason, /corrupt px-config\.json/i);

    const statusJsonRun = spawnSync(process.execPath, [cliPath, "status", "--json"], { cwd: rootDir, encoding: "utf8", env: pxCorruptEnv });
    assert.notEqual(statusJsonRun.status, 0, `agy-context status must exit non-zero on corrupt px-config.json (${label})`);
    const statusParsed = JSON.parse(statusJsonRun.stdout);
    assert.equal(statusParsed.isComplete, false);
    assert.equal(statusParsed.details.visualPack.mode, "off");
    assert.equal(statusParsed.details.visualPack.modeSource, "corrupt-config");
    assert.equal(statusParsed.details.visualPack.configCorrupt, true);

    const statusTextRun = spawnSync(process.execPath, [cliPath, "status"], { cwd: rootDir, encoding: "utf8", env: pxCorruptEnv });
    assert.match(String(statusTextRun.stdout || ""), /px-config\.json CORRUPT/i);
    assert.match(String(statusTextRun.stdout || ""), /CORRUPT CONFIGURATION/i);

    // Even when AGY_PX_MODE=auto overrides runtime mode, status still flags corrupt px-config.json
    const statusEnvOverride = spawnSync(process.execPath, [cliPath, "status", "--json"], { cwd: rootDir, encoding: "utf8", env: { ...pxCorruptEnv, AGY_PX_MODE: "auto" } });
    const statusEnvParsed = JSON.parse(statusEnvOverride.stdout);
    assert.equal(statusEnvParsed.details.visualPack.mode, "auto");
    assert.equal(statusEnvParsed.details.visualPack.configCorrupt, true);
    assert.equal(statusEnvParsed.isComplete, false);
  }

  // Symlinked px-config.json fails closed & writePersistedPxMode refuses overwrite without leaving orphan .tmp files
  if (process.platform !== "win32") {
    const symTarget = path.join(tmpRoot, "real-px-cfg-target.json");
    fs.writeFileSync(symTarget, '{"mode":"auto"}\n');
    fs.rmSync(pxCorruptCfgPath, { force: true });
    fs.symlinkSync(symTarget, pxCorruptCfgPath);
    const symStatus = JSON.parse(spawnSync(process.execPath, [cliPath, "status", "--json"], { cwd: rootDir, encoding: "utf8", env: pxCorruptEnv }).stdout);
    assert.equal(symStatus.details.visualPack.mode, "off");
    assert.equal(symStatus.details.visualPack.configCorrupt, true);
    const setModeSym = spawnSync(process.execPath, [cliPath, "pack", "--set-mode", "auto"], { cwd: rootDir, encoding: "utf8", env: pxCorruptEnv });
    assert.notEqual(setModeSym.status, 0, "--set-mode must refuse overwriting symlinked px-config.json");
    assert.equal(fs.readdirSync(pxCorruptStateDir).some((f) => f.endsWith(".tmp")), false, "Failed px-config write must not leave orphan .tmp files");
    fs.rmSync(pxCorruptCfgPath, { force: true });
  }

  // Valid persisted px-config.json mode=off reports px-config.json (mode=off), not AGY_PX_MODE=off
  execFileSync(process.execPath, [cliPath, "pack", "--set-mode", "off"], { cwd: rootDir, encoding: "utf8", env: pxCorruptEnv });
  const offByCfgCli = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", "lib/px-core.mjs", "--json"],
    { cwd: rootDir, encoding: "utf8", env: pxCorruptEnv }
  ));
  assert.equal(offByCfgCli.applied, false);
  assert.match(String(offByCfgCli.detail || ""), /px-config\.json \(mode=off\)/);
  const offByCfgHook = runHook({
    conversationId: isoConv, cwd: rootDir, modelName: "gemini-4-neon-high",
    toolCall: { name: "run_command", args: { CommandLine: "agy-context pack lib/px-core.mjs" } }
  }, { HOME: pxCorruptHome, USERPROFILE: pxCorruptHome, XDG_STATE_HOME: pxCorruptState, LOCALAPPDATA: pxCorruptState, AGY_TEST_PROFILE_DIR: pxCorruptHome, AGY_PX_MODE: "" });
  assert.equal(offByCfgHook.decision, "deny");
  assert.match(offByCfgHook.reason, /px-config\.json \(mode=off\)/);

  // Direct state-dir unit sanity check (no env leaks)
  const prevTestProf = process.env.AGY_TEST_PROFILE_DIR;
  try {
    process.env.AGY_TEST_PROFILE_DIR = pxCorruptHome;
    assert.equal(readPersistedPxModeDetailed().mode, "off");
    assert.equal(resolveAgyPxModeWithSource("").source, "config");
    writePersistedPxMode("manual");
    assert.equal(readPersistedPxModeDetailed().mode, "manual");
  } finally {
    if (prevTestProf === undefined) delete process.env.AGY_TEST_PROFILE_DIR;
    else process.env.AGY_TEST_PROFILE_DIR = prevTestProf;
  }

  // 27c. Hook effectiveCwds workspace containment (cd / env -C escape denied, workspace subdir & own scratch allowed) + ~/.azure, ~/.config/gh, ~/.config/gcloud
  const outsideCwdDir = path.join(tmpRoot, "outside-cwd-target");
  fs.mkdirSync(outsideCwdDir, { recursive: true });
  const ownBrainScratchDir = path.join(isoHome, ".gemini", "antigravity", "brain", isoConv, "scratch");
  fs.mkdirSync(ownBrainScratchDir, { recursive: true });
  for (const escapeCmd of [
    `cd "${outsideCwdDir}" && agy-context pack .`,
    `env -C "${outsideCwdDir}" agy-context pack .`
  ]) {
    const escHook = runHook({
      conversationId: isoConv, cwd: rootDir, workspacePath: rootDir, modelName: "gemini-4-neon-high",
      toolCall: { name: "run_command", args: { CommandLine: escapeCmd } }
    });
    assert.equal(escHook.decision, "deny", `Hook must deny workspace-escaping cwd in '${escapeCmd}'`);
    assert.match(escHook.reason, /escapes the active workspace root/i);
  }
  for (const dynCmd of [
    'D=/etc && cd "$D" && agy-context pack .',
    'env -C "$TMPDIR" agy-context pack .',
    "cd $(echo /tmp) && agy-context pack .",
    "cd ~root && agy-context pack .",
    "cd - && agy-context pack ."
  ]) {
    const dynHook = runHook({
      conversationId: isoConv, cwd: rootDir, workspacePath: rootDir, modelName: "gemini-4-neon-high",
      toolCall: { name: "run_command", args: { CommandLine: dynCmd } }
    });
    assert.equal(dynHook.decision, "deny", `Hook must deny dynamic/unresolved cwd in '${dynCmd}'`);
    assert.match(dynHook.reason, /dynamic or unresolved working directory/i);
  }
  const inWsSubdirHook = runHook({
    conversationId: isoConv, cwd: rootDir, workspacePath: rootDir, modelName: "gemini-4-neon-high",
    toolCall: { name: "run_command", args: { CommandLine: 'cd "lib" && agy-context pack backoff.mjs' } }
  });
  assert.equal(inWsSubdirHook.decision, "allow", "cd into subdirectory inside active workspace must remain allowed");
  const inOwnScratchHook = runHook({
    conversationId: isoConv, cwd: rootDir, workspacePath: rootDir, modelName: "gemini-4-neon-high",
    toolCall: { name: "run_command", args: { CommandLine: `cd "${ownBrainScratchDir}" && agy-context pack .` } }
  });
  assert.equal(inOwnScratchHook.decision, "allow", "cd into own conversation scratch directory must remain allowed");

  for (const credTarget of [
    path.join(isoHome, ".azure", "accessTokens.json"),
    path.join(isoHome, ".config", "gh", "hosts.yml"),
    path.join(isoHome, ".config", "gcloud", "credentials.db")
  ]) {
    assert.equal(isProtectedVisualTargetPath(credTarget), true, `Expected protected visual target for ${credTarget}`);
    const cliCredOut = spawnSync(process.execPath, [cliPath, "pack", "lib/backoff.mjs", "--force", "--out-dir", path.dirname(credTarget)], { cwd: rootDir, encoding: "utf8", env: standaloneEnv });
    assert.notEqual(cliCredOut.status, 0, `CLI must reject credential --out-dir ${path.dirname(credTarget)}`);
  }

  // 27d. Model matcher (Gemini 4 family only by default; Claude & Gemini 3.x fail closed unless --force)
  for (const gemModel of ["gemini-4-argon", "gemini-4-argon-high", "gemini-4-hydrogen-high", "gemini-hydrogen-high", "Gemini 4 Argon", "Gemini 4 Neon", "Gemini 4 Carbon (High)", "Gemini 4 Hydrogen", "Gemini Hydrogen (High)", "Gemini Helium (High)", "Gemini 4 Pro", "Gemini 4 Flash"]) {
    const p = resolvePxModelProfile(gemModel);
    assert.equal(p.supported, true, `Expected supported Gemini 4 profile for '${gemModel}'`);
    assert.equal(p.profile, "gemini");
  }
  for (const blockedModel of [
    "Gemini 3.8 Flash", "google/gemini-3.6-flash", "google/gemini-3.7-flash", "google/gemini-3.8-flash",
    "claude-opus-5-6", "claude-opus-5-6-thinking", "Claude Opus 5.6",
    "claude-fable-5", "claude-fable-5-thinking", "Claude Fable 5 thinking",
    "claude-fable-5-1-thinking", "claude-fable-5-2-thinking", "claude-fable-5-3", "claude-fable-5-3-thinking",
    "gemini-4-flash-lite", "gemini-4-hydrogen-lite", "gemini-5"
  ]) {
    assert.equal(resolvePxModelProfile(blockedModel).supported, false, `Expected unsupported model '${blockedModel}'`);
  }
  const forcedClaudePack = packEntriesToVisual(
    [{ label: "sample.js", content: "export const FORCED_CLAUDE = 1;\n".repeat(40) }],
    { model: "claude-sonnet-5-6", force: true }
  );
  assert.equal(forcedClaudePack.applied, true);
  assert.equal(forcedClaudePack.manifest.profile, "claude-spaced", "--force on unsupported Claude model must use claude-spaced profile");
  assert.equal(forcedClaudePack.manifest.cellH, 10, "--force on unsupported Claude model must apply cellHBonus=2 (cellH=10)");
  assert.equal(forcedClaudePack.manifest.estImageTokens, 1456 * forcedClaudePack.pages.length, "--force Claude image token estimate must reflect 1456 tok/page");

  // 27e. Dotted secret dirs, camelCase secret filenames, AND ancestor-path safe workspace packing
  for (const extraSecret of [
    ".secrets/key.json", ".credentials/db.yaml", ".private-keys/id.txt",
    "config/awsCredentials.json", "config/stripeSecrets.yaml", "config/clientSecret.json", "config/gcpServiceAccountKey.json",
    "infra/terraform.tfstate", "infra/terraform.tfstate.backup", "infra/terraform.tfstate.1700000.backup"
  ]) {
    assert.equal(isSkippablePackPath(extraSecret), "secret_file", `Expected secret_file skip for ${extraSecret}`);
  }
  // Linear-time ReDoS regression guard on pathological repeated .tfstate. / .env. inputs
  const redosStart = performance.now();
  assert.equal(isSkippablePackPath(`${".tfstate.".repeat(4000)}txt`), "secret_file");
  assert.equal(isSkippablePackPath(`${".env.".repeat(4000)}local`), "secret_file");
  assert.ok(performance.now() - redosStart < 250, "isSkippablePackPath must run in linear time on repeated .tfstate./.env. strings");
  for (const safeCamel of ["src/credentialSchema.ts", "src/secretRoutes.ts", "config/credentialSchema.json", "config/publicConfig.json"]) {
    assert.equal(isSkippablePackPath(safeCamel), null, `Expected safe non-secret path allowed for ${safeCamel}`);
  }
  // Repository checked out under an ancestor directory named 'credentials/my-app' must pack normal repo files while skipping in-repo 'secrets/'
  const ancestorWs = path.join(tmpRoot, "credentials", "my-app");
  fs.mkdirSync(path.join(ancestorWs, "src"), { recursive: true });
  fs.mkdirSync(path.join(ancestorWs, "secrets"), { recursive: true });
  fs.mkdirSync(path.join(ancestorWs, "..vault", "secrets"), { recursive: true });
  fs.writeFileSync(path.join(ancestorWs, "src", "app.js"), "export const ANCESTOR_SAFE_VAL = 555;\n".repeat(650));
  fs.writeFileSync(path.join(ancestorWs, "src", "util.js"), "export const ANCESTOR_UTIL_VAL = 666;\n".repeat(650));
  fs.writeFileSync(path.join(ancestorWs, "src", "index.js"), "export const ANCESTOR_INDEX_VAL = 777;\n".repeat(650));
  fs.writeFileSync(path.join(ancestorWs, "secrets", "prod.js"), "export const IN_REPO_SECRET = 'do-not-pack';\n");
  fs.writeFileSync(path.join(ancestorWs, "..vault", "secrets", "prod.js"), "export const DOTDOT_PREFIX_SECRET = 'do-not-pack';\n");
  const ancestorCliRes = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", ".", "--force", "--out-dir", path.join(tmpRoot, "ancestor-cli-out"), "--json"],
    { cwd: ancestorWs, encoding: "utf8", env: standaloneEnv }
  ));
  assert.equal(ancestorCliRes.applied, true, "Repo inside ancestor 'credentials/' directory must still pack");
  const ancestorLabels = ancestorCliRes.manifest.entries.map((e) => e.label);
  assert.ok(ancestorLabels.includes("src/app.js"), `Normal src/app.js under ancestor credentials/ must not be false-skipped (got ${JSON.stringify(ancestorLabels)})`);
  assert.ok(
    ancestorCliRes.manifest.skipped.some((s) => s.label === "secrets/prod.js" && s.reason === "secret_file"),
    "In-repo secrets/prod.js must still be skipped as secret_file"
  );
  assert.ok(
    ancestorCliRes.manifest.skipped.some((s) => s.label === "..vault/secrets/prod.js" && s.reason === "secret_file"),
    "In-repo ..vault/secrets/prod.js must be skipped as secret_file (not bypassed by startsWith('..'))"
  );
  const ancestorAutoHook = runHook({
    conversationId: isoConv,
    cwd: ancestorWs,
    workspacePath: ancestorWs,
    modelName: "gemini-4-neon-xhigh",
    toolCall: { name: "read_many_files", args: { paths: ["src/app.js", "src/util.js", "src/index.js", "secrets/prod.js", "..vault/secrets/prod.js"] } }
  });
  assert.equal(ancestorAutoHook.decision, "deny");
  assert.match(ancestorAutoHook.reason, /auto-packed into dense visual pages/i, "read_many_files auto-pack must succeed under ancestor 'credentials/' directory");
  assert.match(ancestorAutoHook.reason, /secrets\/prod\.js \(secret_file\)/, "read_many_files auto-pack must still skip in-repo secrets/prod.js");
  assert.match(ancestorAutoHook.reason, /\.\.vault\/secrets\/prod\.js \(secret_file\)/, "read_many_files auto-pack must skip ..vault/secrets/prod.js");

  // Secret directories outside effectiveRoot (own conversation scratch, external non-git dir, bare external file) must still be skipped
  const scratchSecretDir = path.join(ownBrainScratchDir, "secrets");
  fs.mkdirSync(scratchSecretDir, { recursive: true });
  fs.writeFileSync(path.join(scratchSecretDir, "api.js"), "export const SCRATCH_SECRET = 'never';\n");
  fs.writeFileSync(path.join(ownBrainScratchDir, "notes.js"), "export const SCRATCH_OK = 1;\n".repeat(40));
  const scratchSecretPack = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", path.join(ownBrainScratchDir, "notes.js"), path.join(scratchSecretDir, "api.js"), "--force", "--model", "gemini-4-neon", "--out-dir", path.join(ownBrainScratchDir, "out-sec"), "--json"],
    { cwd: rootDir, encoding: "utf8", env: isoEnv }
  ));
  assert.equal(scratchSecretPack.applied, true);
  assert.ok(scratchSecretPack.manifest.skipped.some((s) => s.reason === "secret_file"), "Active-session own scratch/secrets/api.js must be skipped as secret_file");
  assert.equal(String(scratchSecretPack.factsheet || "").includes("SCRATCH_SECRET"), false);

  const extNonGitDir = path.join(tmpRoot, "ext-nongit-target");
  fs.mkdirSync(path.join(extNonGitDir, "secrets"), { recursive: true });
  fs.writeFileSync(path.join(extNonGitDir, "ok.js"), "export const EXT_OK = 1;\n".repeat(40));
  fs.writeFileSync(path.join(extNonGitDir, "secrets", "prod.js"), "export const EXT_DIR_SECRET = 'never';\n");
  const extDirPack = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", extNonGitDir, "--force", "--out-dir", path.join(tmpRoot, "ext-dir-out"), "--json"],
    { cwd: rootDir, encoding: "utf8", env: standaloneEnv }
  ));
  assert.equal(extDirPack.applied, true);
  assert.ok(extDirPack.manifest.skipped.some((s) => s.reason === "secret_file"), "External non-git dir secrets/prod.js must be skipped as secret_file");
  assert.equal(String(extDirPack.factsheet || "").includes("EXT_DIR_SECRET"), false);

  const extDirectPack = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", path.join(extNonGitDir, "ok.js"), path.join(extNonGitDir, "secrets", "prod.js"), "--force", "--out-dir", path.join(tmpRoot, "ext-direct-out"), "--json"],
    { cwd: rootDir, encoding: "utf8", env: standaloneEnv }
  ));
  assert.equal(extDirectPack.applied, true);
  assert.ok(extDirectPack.manifest.skipped.some((s) => s.reason === "secret_file"), "Direct external file under secrets/ outside any root must fail closed as secret_file");
  assert.equal(String(extDirectPack.factsheet || "").includes("EXT_DIR_SECRET"), false);

  // Direct external target on secrets/ dir itself and in-workspace symlinked dir pointing to secrets/ must both skip as secret_file
  const extSecretsDirPack = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", path.join(extNonGitDir, "ok.js"), path.join(extNonGitDir, "secrets"), "--force", "--out-dir", path.join(tmpRoot, "ext-secdir-out"), "--json"],
    { cwd: rootDir, encoding: "utf8", env: standaloneEnv }
  ));
  assert.equal(extSecretsDirPack.applied, true);
  assert.ok(extSecretsDirPack.manifest.skipped.some((s) => s.reason === "secret_file"), "Direct external target on secrets/ directory must skip contents as secret_file");
  assert.equal(String(extSecretsDirPack.factsheet || "").includes("EXT_DIR_SECRET"), false);

  const wsSecretLink = path.join(ancestorWs, "src", "linked-sec");
  fs.symlinkSync(path.join(ancestorWs, "secrets"), wsSecretLink, linkType);
  const wsLinkedSecPack = JSON.parse(execFileSync(
    process.execPath,
    [cliPath, "pack", "src/app.js", "src/linked-sec", "--force", "--out-dir", path.join(tmpRoot, "ws-linksec-out"), "--json"],
    { cwd: ancestorWs, encoding: "utf8", env: standaloneEnv }
  ));
  assert.equal(wsLinkedSecPack.applied, true);
  assert.ok(wsLinkedSecPack.manifest.skipped.some((s) => s.reason === "secret_file"), "In-workspace symlinked directory targeting secrets/ must skip contents as secret_file");
  assert.equal(String(wsLinkedSecPack.factsheet || "").includes("IN_REPO_SECRET"), false);

  // 27f. Multi-file 3-col Python coalescing + mixed-page orphan guard + git-diff factsheet [+-] extraction & Rust typed-int shifts
  const pyBatchEntries = Array.from({ length: 16 }, (_, idx) => ({
    label: `pkg/mod_${String(idx).padStart(2, "0")}.py`,
    content: Array.from(
      { length: 28 },
      (_, ln) => `def compute_metric_${idx}_${ln}(value: int, weight: float = 1.5) -> float:\n    return round((value + ${idx}) * ((weight + ${(ln % 7) + 1}) / 2.0), 4)`
    ).join("\n") + "\n"
  }));
  const pyBatchPack = packEntriesToVisual(pyBatchEntries, { model: "gemini-4-neon", minBytes: 16 * 1024 });
  assert.equal(pyBatchPack.applied, true, "16-file Python pack must achieve positive ROI after 3-col coalescing");
  assert.ok(pyBatchPack.pages.length <= 8, `16-file 3-col Python pack must coalesce into <=8 pages (got ${pyBatchPack.pages.length})`);
  assert.ok(pyBatchPack.manifest.estSavedPct >= 40, `Expected >=40% est. savings on coalesced 16-file Python pack (got ${pyBatchPack.manifest.estSavedPct}%)`);

  // Mixed-page orphan guard: dynamic maxRowsPerPage for active gemini cellH; (maxRowsPerPage - 8) prose rows + 1 separator leaves 7 rows (<12)
  const orphanCellH = 8 + resolvePxModelProfile("").cellHBonus;
  const orphanMaxRows = Math.floor((728 - 8) / orphanCellH);
  const orphanProbe = renderTextToPngPages("", {
    cols: 312,
    segments: [
      { text: Array.from({ length: orphanMaxRows - 8 }, (_, i) => `prose_line_${String(i).padStart(3, "0")} ${"a".repeat(200)}`).join("\n"), preserveLineBreaks: true, layoutCols: 1 },
      { text: Array.from({ length: 30 }, (_, i) => `def py_fn_${i}():\n    return ${i}`).join("\n"), preserveLineBreaks: true, layoutCols: 3 }
    ]
  });
  assert.equal(orphanProbe.pages.length, 2, "Mixed 1-col tail (<12 rows left) + 3-col segment should break cleanly onto page 2");
  assert.equal(orphanProbe.pages[1].height, 60 * orphanCellH + 8, `All 60 lines of the 3-col segment must start cleanly on page 2 (${60 * orphanCellH + 8}px), proving the <12-row orphan break fired`);

  // git-diff:* factsheet strips leading +/-/space, tracks +++ b/<file> language, skips diff headers, and supports Rust typed-int shifts
  const diffFs = buildCodeFactsheet([
    {
      label: "git-diff:HEAD",
      content: [
        "diff --git a/src/limits.js b/src/limits.js",
        "index 1111111..2222222 100644",
        "--- a/src/limits.js",
        "+++ b/src/limits.js",
        "@@ -1,3 +1,4 @@",
        "-export const DIFF_LIMIT = 10;",
        "+export const DIFF_LIMIT = 42;",
        "+const DIFF_RE = /^ok-\\d+$/i;",
        "diff --git a/py/old.py b/py/old.py",
        "deleted file mode 100644",
        "--- a/py/old.py",
        "+++ /dev/null",
        "@@ -1,2 +0,0 @@",
        "-    DIFF_LIMIT: int = 100 // 2  # deleted py floor",
        "diff --git a/src/two-line.js b/src/two-line.js",
        "--- a/src/two-line.js",
        "+++ b/src/two-line.js",
        "@@ -1,3 +1,3 @@",
        " const TOKEN_RE =",
        "-  /^old$/;",
        "+  /^new$/;",
        'diff --git "a/py/quoted\\tcalc.py" "b/py/quoted\\tcalc.py"',
        '--- "a/py/quoted\\tcalc.py"',
        '+++ "b/py/quoted\\tcalc.py"',
        "@@ -1,1 +1,2 @@",
        "+    QUOTED_HALF: int = 100 // 2  # quoted py path",
        "diff --git a/py/calc.py b/py/calc.py",
        "--- a/py/calc.py",
        "+++ b/py/calc.py",
        "@@ -1,2 +1,3 @@",
        "+    HALF: int = 100 // 2  # floor comment",
        "diff --git a/src/mask.rs b/src/mask.rs",
        "--- a/src/mask.rs",
        "+++ b/src/mask.rs",
        "@@ -1,1 +1,2 @@",
        "+pub const SHIFT_MASK: u64 = 1u64 << 32;"
      ].join("\n")
    }
  ]);
  assert.ok(diffFs.text.includes("-DIFF_LIMIT = 10"), `Expected deleted diff constant, got:\n${diffFs.text}`);
  assert.ok(diffFs.text.includes("+DIFF_LIMIT = 42"), `Expected added diff constant, got:\n${diffFs.text}`);
  assert.ok(diffFs.text.includes("+DIFF_RE = /^ok-\\d+$/i"), `Expected added diff regex, got:\n${diffFs.text}`);
  assert.ok(diffFs.text.includes("-DIFF_LIMIT = 100 // 2"), `Deleted Python file after JS file must keep // floor division and distinct file dedup key, got:\n${diffFs.text}`);
  assert.ok(diffFs.text.includes("-TOKEN_RE = /^old$/"), `Two-line diff regex replacement must mark old regex with '-', got:\n${diffFs.text}`);
  assert.ok(diffFs.text.includes("+TOKEN_RE = /^new$/"), `Two-line diff regex replacement must emit new regex with '+', got:\n${diffFs.text}`);
  assert.equal(diffFs.text.includes(" TOKEN_RE = /^old$/"), false, "Two-line diff regex replacement must not emit deleted regex as unmarked current value");
  assert.ok(diffFs.text.includes("+QUOTED_HALF = 100 // 2"), `Quoted Python diff header must reset file rules and preserve // floor division, got:\n${diffFs.text}`);
  assert.ok(diffFs.text.includes("+HALF = 100 // 2"), `Expected Python floor-division diff constant with +++ b/py/calc.py tracking, got:\n${diffFs.text}`);
  assert.ok(diffFs.text.includes("+SHIFT_MASK = 1u64 << 32"), `Expected Rust typed-int shift constant, got:\n${diffFs.text}`);
  assert.equal(diffFs.text.includes("diff --git"), false, "Diff metadata headers must not leak into factsheet");

  // 27g. pnpm exec -- pack interception, --set-mode --help precedence, and bare build-px-atlas.mjs --input validation
  const pnpmOffHook = runHook({
    conversationId: isoConv, cwd: rootDir, modelName: "gemini-4-neon-high",
    toolCall: { name: "run_command", args: { CommandLine: "pnpm exec agy-context -- pack lib/backoff.mjs" } }
  }, { AGY_PX_MODE: "off" });
  assert.equal(pnpmOffHook.decision, "deny", "pnpm exec agy-context -- pack must be intercepted and denied in off mode");

  const setModeHelpHook = runHook({
    conversationId: isoConv, cwd: rootDir, modelName: "gemini-4-neon-high",
    toolCall: { name: "run_command", args: { CommandLine: "agy-context pack --set-mode auto --help" } }
  });
  assert.equal(setModeHelpHook.decision, "deny", "agy-context pack --set-mode auto --help must be denied before --help bypass");

  const atlasScript = path.join(rootDir, "scripts", "build-px-atlas.mjs");
  for (const badAtlasArgs of [["--input"], ["--input", "--verify"]]) {
    const atlasRes = spawnSync(process.execPath, [atlasScript, ...badAtlasArgs], { cwd: rootDir, encoding: "utf8" });
    assert.notEqual(atlasRes.status, 0, `build-px-atlas.mjs ${badAtlasArgs.join(" ")} must fail cleanly`);
    assert.match(String(atlasRes.stderr || ""), /--input['"]?\s+requires a path/i);
  }
  }

  // 28. Rust factsheet scanner, diff state machine, cfg(test) 3-valued logic, impl parser, 2-pass refill & hash sensitivity
  const rsStrict = buildCodeFactsheet([{
    label: "src/strict.rs",
    content: [
      "let slice = Slice::new(e);",
      'static MEDIA_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\\.(png|jpg)$").unwrap());',
      "let rest = input.trim();",
      "pub fn strip_fenced_code_blocks(s: &str) -> &str { s }",
      'static OPEN_FENCE_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^```").unwrap());',
      'let pat = "^foo$";',
      "if let Ok(re) = Regex::new(&pat) { let _ = re; }",
      'static R: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^x$").unwrap());',
      'let r = Regex::new(r"^y$").unwrap();',
      'let semi = Regex::new(r"foo"); let x = bar();',
      'let chain = Regex::new(r"baz").unwrap_or_else(|_| Regex::new("").unwrap());'
    ].join("\n")
  }]);
  assert.ok(rsStrict.text.includes('MEDIA_RE = Regex::new(r"\\.(png|jpg)$").unwrap()'));
  assert.ok(rsStrict.text.includes("fn strip_fenced_code_blocks"));
  assert.equal(rsStrict.text.includes("slice ="), false);
  assert.equal(rsStrict.text.includes("re ="), false);
  assert.ok(rsStrict.text.includes('R = Regex::new(r"^x$").unwrap()'));
  assert.ok(rsStrict.text.includes('r = Regex::new(r"^y$").unwrap()'));
  assert.ok(rsStrict.text.includes('semi = Regex::new(r"foo")') && !rsStrict.text.includes("bar()"));
  assert.ok(rsStrict.text.includes('chain = Regex::new(r"baz")') && !rsStrict.text.includes("unwrap_or_else"));

  const rsMulti = buildCodeFactsheet([{
    label: "src/multi.rs",
    content: [
      "static NEXT_LINE_RE: LazyLock<Regex> = LazyLock::new(||",
      '    Regex::new(r"alpha").unwrap()',
      ");",
      "static ONCE_RE: OnceLock<Regex> = OnceLock::new();",
      "static BRAIN_RE: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(||",
      '    regex::Regex::new(r#"brain"id""#)',
      "        .unwrap()",
      ");",
      'static RAW_ML: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"',
      "    foo ) bar",
      "",
      "    baz",
      '"#).unwrap());',
      'static STR_ML: LazyLock<Regex> = LazyLock::new(|| Regex::new("',
      "    foo ) // not comment",
      '").unwrap());',
      "static CMT_FAKE: LazyLock<Regex> = LazyLock::new(|| /*",
      '    Regex::new(r"fake")',
      '*/ Regex::new(r"real").unwrap());',
      'static EXP_ML: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"abc").expect("',
      "    a)b",
      '"));',
      'static EXP_FMT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"def")',
      ".expect(",
      "    // rustfmt comment",
      '    "msg",',
      "));",
      'static SP3: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"   ", ).unwrap());',
      'static LONG_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"' + "a".repeat(430) + '").unwrap());',
      "pub const TOO_LONG_CONST: usize = " + "1".repeat(420) + ";",
      'static UTF8_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"' + "—".repeat(200) + '").unwrap());',
      "fn local_a() {",
      '    static RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"one").unwrap());',
      "    let _ = &*RE;",
      "}",
      "fn local_b() {",
      '    static RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"two").unwrap());',
      "    let _ = &*RE;",
      "}"
    ].join("\n")
  }], { maxBytes: 6144 });
  assert.ok(rsMulti.text.includes('NEXT_LINE_RE = Regex::new(r"alpha").unwrap()'));
  assert.ok(rsMulti.text.includes('BRAIN_RE = regex::Regex::new(r#"brain"id""#).unwrap()'));
  assert.ok(rsMulti.text.includes("foo ) bar") && rsMulti.text.includes("baz"), "B1 multi-line raw string must preserve blank/paren interior");
  assert.ok(rsMulti.text.includes("foo ) // not comment"), "B1 multi-line normal string must preserve // interior");
  assert.ok(rsMulti.text.includes('CMT_FAKE = Regex::new(r"real").unwrap()') && !rsMulti.text.includes('r"fake"'), "B1 Loop 1 block comment must skip fake call");
  assert.ok(rsMulti.text.includes('.expect("\\n    a)b\\n")'), "B1 multi-line .expect string must preserve interior and newlines");
  // G1: literal line breaks inside multi-line Rust strings stay regex-significant and stay on one physical line
  assert.ok(rsMulti.text.includes('RAW_ML = Regex::new(r#"\\n    foo ) bar\\n\\n    baz\\n"#).unwrap()'), "G1 raw-string newlines must be emitted as \\n escapes");
  assert.ok(rsMulti.text.includes('STR_ML = Regex::new("\\n    foo ) // not comment\\n").unwrap()'), "G1 normal-string newlines must be emitted as \\n escapes");
  {
    const rxSection = rsMulti.text.split("\n[")[0].split("\n").slice(1);
    assert.ok(rxSection.length >= 10 && rxSection.every((l) => /^\S+:L\d+ /.test(l)), "G1 every [REGEXES] entry must stay on one physical line");
  }
  const rsCont = buildCodeFactsheet([{ label: "cont.rs", content: [
    'static CONT_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new("ab\\',
    '    cd").unwrap());',
    'static CONT_BLANK_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new("ab\\',
    '   ',
    '    ef").unwrap());',
    'static CONT_END_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new("gh\\',
    '").unwrap());',
    'static EVEN_BS_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new("ij\\\\',
    '    kl").unwrap());'
  ].join("\n") }]);
  assert.ok(rsCont.text.includes('CONT_RE = Regex::new("abcd").unwrap()'), `G1 backslash line continuation must match Rust string value (got ${rsCont.text})`);
  assert.ok(rsCont.text.includes('CONT_BLANK_RE = Regex::new("abef").unwrap()'), "G1 backslash continuation across whitespace-only line must elide newline and indent");
  assert.ok(rsCont.text.includes('CONT_END_RE = Regex::new("gh").unwrap()'), "G1 backslash continuation before closing quote must not escape quote");
  assert.ok(rsCont.text.includes('EVEN_BS_RE = Regex::new("ij\\\\\\n    kl").unwrap()'), "G1 even trailing backslashes must still emit a newline escape");
  assert.ok(rsMulti.text.includes('EXP_FMT = Regex::new(r"def").expect("msg")'), "M1 3-line rustfmt .expect must parse");
  assert.ok(rsMulti.text.includes('SP3 = Regex::new(r"   ").unwrap()'), "H1 must keep 3 spaces in raw string and strip ,)");
  assert.ok(rsMulti.text.includes("LONG_RE = Regex::new("), "401..1024-char Rust regex must extract");
  assert.equal(rsMulti.text.includes("TOO_LONG_CONST"), false, ">400-char Rust const must remain ignored");
  const utf8Line = rsMulti.text.split("\n").find((l) => l.includes("UTF8_RE = ")) || "";
  assert.ok(utf8Line.includes("... <truncated>") && Buffer.byteLength(utf8Line.split(" = ")[1], "utf8") <= 512, "M4 UTF-8 truncation must stay <=512 B");
  assert.ok(rsMulti.text.includes('r"one"') && rsMulti.text.includes('r"two"'), "Distinct local static RE patterns must both emit");

  const rsDiff = buildCodeFactsheet([{
    label: "git-diff:HEAD",
    content: [
      "diff --git a/src/d.rs b/src/d.rs",
      "--- a/src/d.rs",
      "+++ b/src/d.rs",
      "@@ -1,10 +1,10 @@",
      ' let a = r#"',
      '-    close_old"#;',
      ' let b = r#"',
      "+    added_in_b();",
      "-    removed_in_b(); pub fn leak_raw() {}",
      "",
      "-    still_in_raw(); pub fn leak_after_empty() {}",
      ' "#;',
      "@@ -20,6 +20,6 @@",
      " #[cfg(test)]",
      " mod t {",
      "+    fn added_in_cfg() {}",
      "-    fn removed_in_cfg() {}",
      " }",
      "@@ -30,4 +30,4 @@",
      "--- old comment",
      "+++ foo.js",
      "+pub fn survive_hunk_hdr() {}",
      " static SAMERX: LazyLock<Regex> = LazyLock::new(||",
      "-    Regex::new(r\"x\") // c1",
      "+    Regex::new(r\"x\") // c2",
      " );",
      " static ASYM: LazyLock<Regex> = LazyLock::new(||",
      "+    Regex::new(r\"only_plus\").unwrap()",
      " );",
      "\\ No newline at end of file"
    ].join("\n")
  }]);
  assert.equal(rsDiff.text.includes("leak_raw"), false, "B2 ' '->'+'->'-' must not leak raw-string interior");
  assert.equal(rsDiff.text.includes("leak_after_empty"), false, "0-length blank line must not reset minusState");
  assert.equal(rsDiff.text.includes("removed_in_cfg"), false, "B2 ' '->'+'->'-' must preserve #[cfg(test)] suppression");
  assert.ok(rsDiff.text.includes("survive_hunk_hdr"), "inDiffHunk must ignore hunk body --- / +++ lines");
  assert.ok(rsDiff.text.includes('SAMERX = Regex::new(r"x")') && !rsDiff.text.includes("-SAMERX") && !rsDiff.text.includes("+SAMERX"), "Identical diff regex sides must emit once unmarked");
  assert.ok(rsDiff.text.includes('+ASYM = Regex::new(r"only_plus").unwrap()'), "Asymmetric diff regex must emit surviving side with +");

  // G2: unchanged context lines advance each side's own scan state
  const g2Diff = (...hunk) => buildCodeFactsheet([{ label: "git-diff:HEAD", content: ["diff --git a/src/g.rs b/src/g.rs", "--- a/src/g.rs", "+++ b/src/g.rs", "@@ -1,6 +1,6 @@", ...hunk].join("\n") }]);
  const g2Plus = g2Diff('+let s = r#"', " let ctx = 1;", "-pub fn deleted_real() {}", "+fn inside_new_raw() {}", '+"#;');
  assert.ok(g2Plus.text.includes("-fn deleted_real"), "G2 context line that is code on '-' but raw string on '+' must not hide following '-' symbols");
  assert.equal(g2Plus.text.includes("inside_new_raw"), false, "G2 '+' raw-string interior stays suppressed");
  const g2Minus = g2Diff('-let s = r#"', " let ctx = 1;", "-fn inside_old_raw() {}", "+pub fn added_real() {}", '-"#;');
  assert.ok(g2Minus.text.includes("+fn added_real"), "G2 '+' symbol must survive");
  assert.equal(g2Minus.text.includes("inside_old_raw"), false, "G2 context line that is raw string on '-' must keep following '-' lines suppressed");
  const g2CtxCfg = g2Diff("-#[cfg(test)]", " mod m {", "-    fn removed_in_old_cfg() {}", "+    fn added_in_new_code() {}", " }");
  assert.equal(g2CtxCfg.text.includes("removed_in_old_cfg"), false, "G2 cfg(test) state must advance independently on '-' context lines");
  assert.ok(g2CtxCfg.text.includes("+") && g2CtxCfg.text.includes("added_in_new_code"), "G2 '+' side without cfg(test) must keep its symbol");
  const g2DeclPlusRaw = g2Diff('+let s = r#"', ' static CTX_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"ctxrx").unwrap());', '+"#;');
  assert.ok(g2DeclPlusRaw.text.includes('-CTX_RE = Regex::new(r"ctxrx").unwrap()') && !g2DeclPlusRaw.text.includes("+CTX_RE"), "G2 context regex decl that is code only on '-' must emit with '-' only");
  const g2DeclMinusRaw = g2Diff('-let s = r#"', ' static CTX_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"ctxrx").unwrap());', '-"#;');
  assert.ok(g2DeclMinusRaw.text.includes('+CTX_RE = Regex::new(r"ctxrx").unwrap()') && !g2DeclMinusRaw.text.includes("-CTX_RE"), "G2 context regex decl that is code only on '+' must emit with '+' only");

  // G2: a context regex decl that is blank on '+' (block comment) but code on '-' must still emit '-'
  const g2DeclPlusComment = g2Diff("+/* start", ' static CTX_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"ctxrx").unwrap());', "+end */");
  assert.ok(g2DeclPlusComment.text.includes('-CTX_RE = Regex::new(r"ctxrx").unwrap()') && !g2DeclPlusComment.text.includes("+CTX_RE"), "G2 context regex decl hidden on '+' by a comment must still emit with '-'");
  // G2: dual distinct regex decls on one context line and single-line `let` regex decls resolve per side
  const g2DualName = g2Diff("+/*", ' static A_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"aaa").unwrap()); */ static B_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"bbb").unwrap());');
  assert.ok(g2DualName.text.includes('-A_RE = Regex::new(r"aaa").unwrap()') && g2DualName.text.includes('+B_RE = Regex::new(r"bbb").unwrap()'), `G2 per-side decl names must stay distinct (got ${g2DualName.text})`);
  const g2LetPlusRaw = g2Diff('+let s = r#"', ' let ctx_let = Regex::new(r"letrx").unwrap();', '+"#;');
  assert.ok(g2LetPlusRaw.text.includes('-ctx_let = Regex::new(r"letrx").unwrap()') && !g2LetPlusRaw.text.includes("+ctx_let"), "G2 context let-regex hidden on '+' must emit '-' only");
  const g2LetMinusRaw = g2Diff('-let s = r#"', ' let ctx_let = Regex::new(r"letrx").unwrap();', '-"#;');
  assert.ok(g2LetMinusRaw.text.includes('+ctx_let = Regex::new(r"letrx").unwrap()') && !g2LetMinusRaw.text.includes("-ctx_let"), "G2 context let-regex hidden on '-' must emit '+' only");

  // G4: inside an active hunk, body lines starting with '-- ' / '++ ' are content, not '--- ' / '+++ ' file headers
  const g4 = g2Diff('-static HUNK_DASH_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"', "--- foo", '-"#).unwrap());', '+static HUNK_DASH_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"', "+++ bar", '+"#).unwrap());');
  assert.ok(g4.text.includes('-HUNK_DASH_RE = Regex::new(r#"\\n-- foo\\n"#).unwrap()'), g4.text);
  assert.ok(g4.text.includes('+HUNK_DASH_RE = Regex::new(r#"\\n++ bar\\n"#).unwrap()'), g4.text);
  const g4Next = buildCodeFactsheet([{ label: "git-diff:HEAD", content: ["diff --git a/src/a.rs b/src/a.rs", "--- a/src/a.rs", "+++ b/src/a.rs", "@@ -1 +1 @@", '-static T_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"', "diff --git a/src/b.rs b/src/b.rs", "--- a/src/b.rs", "+++ b/src/b.rs", "@@ -1 +1 @@", '+"#).unwrap());'].join("\n") }]);
  assert.equal(g4Next.text.includes("T_RE"), false, "G4 a real 'diff --git' / '@@' header must still end the regex scan (guard: the first-char check already stops it)");

  const rsRangesAndCfg = buildCodeFactsheet([{
    label: "src/rc.rs",
    content: [
      'const GH_VAL_FLAGS: &str = "-R --repo -i --interval";',
      "/* nested /* comment */ still comment",
      "FAKE_IN_CMT = 10",
      "*/",
      'let star = "/*";',
      "fn after_star() {",
      "    for i in 1..=specs.len() { let _ = i; }",
      "    for j in 0..s.split(':').count() { let _ = j; }",
      "    for k in buf.drain(0..2) { let _ = k; }",
      "    for b in &buf[1..3] { let _ = b; }",
      "}",
      "const CH: char = '\u{1F600}';",
      "static LIFETIME: &'static str = \"ok\";",
      "#[test] fn one_liner() { assert!(true); }",
      "pub fn after_one_liner() {}",
      "#[test]",
      "fn multi_test() { let x = 1; fn inner_test_helper() {} }",
      "#[cfg(test)]",
      "fn cfg_arr(x: [u8; 2]) { fn inner_cfg_helper() {} }",
      "#[cfg(not(all(test, unix)))]",
      "pub fn kept_not_all() {}",
      "#[cfg(any(test, unix))]",
      "pub fn kept_any_unix() {}",
      "#[cfg(not(not(test)))]",
      "pub fn drop_double_not() {}",
      "#[cfg(all(unix, test))]",
      "pub fn drop_all_test() {}",
      "impl<'a> Iterator for &'a Foo {}",
      "impl<F: Fn() -> usize> Outer<F> {}",
      "impl<T: Copy + 'static> ::std::fmt::Display for ::my_mod::Widget<T> {}",
      "impl dyn Trait {}",
      "impl<T> Trait for fn(&'a T) -> bool {}",
      "impl<T> Trait for &&'a RefTarget {}",
      "unsafe impl Send for SafeSend {}",
      "impl A {}"
    ].join("\n")
  }]);
  assert.ok(rsRangesAndCfg.text.includes('GH_VAL_FLAGS = "-R --repo -i --interval"'), "CONSTANTS must match codeKeep");
  assert.equal(rsRangesAndCfg.text.includes("FAKE_IN_CMT"), false);
  assert.ok(rsRangesAndCfg.text.includes("for i in 1..=specs.len()"));
  assert.ok(rsRangesAndCfg.text.includes("for j in 0..s.split(':').count()"), "codeKeep slicing must preserve ':' inside range");
  assert.equal(rsRangesAndCfg.text.includes("drain("), false);
  assert.equal(rsRangesAndCfg.text.includes("&buf[1..3]"), false);
  assert.ok(rsRangesAndCfg.text.includes("after_star") && rsRangesAndCfg.text.includes("after_one_liner"));
  assert.equal(rsRangesAndCfg.text.includes("inner_test_helper"), false);
  assert.equal(rsRangesAndCfg.text.includes("inner_cfg_helper"), false);
  assert.ok(rsRangesAndCfg.text.includes("kept_not_all") && rsRangesAndCfg.text.includes("kept_any_unix"));
  assert.equal(rsRangesAndCfg.text.includes("drop_double_not"), false);
  assert.equal(rsRangesAndCfg.text.includes("drop_all_test"), false);
  for (const imp of ["Foo", "Outer", "Widget", "RefTarget", "SafeSend", "A"]) {
    assert.ok(rsRangesAndCfg.text.includes(imp), `Expected impl target ${imp} in:\n${rsRangesAndCfg.text}`);
  }
  assert.equal(rsRangesAndCfg.text.includes("impl usize"), false);
  assert.equal(rsRangesAndCfg.text.includes("impl dyn"), false);
  assert.equal(rsRangesAndCfg.text.includes("impl fn"), false);

  // G3: attributes split across lines
  const cfgSplit = (...lines) => buildCodeFactsheet([{ label: "src/split.rs", content: lines.join("\n") }]).text;
  const g3Test = cfgSplit("#[cfg(", "    test,", ")]", "mod split_tests {", "    pub fn split_test_helper() {}", "}", "pub fn after_split_test() {}");
  assert.equal(g3Test.includes("split_test_helper"), false, "G3 split #[cfg(test)] must suppress the module body");
  assert.ok(g3Test.includes("after_split_test"), "G3 symbols after the split test module must survive");
  assert.ok(cfgSplit("#[cfg(", "    not(test),", ")]", "pub fn kept_split_not_test() {}").includes("kept_split_not_test"), "G3 split not(test) must keep symbol");
  const g3Compact = cfgSplit("#[cfg(", "    all(unix, test),", ")] mod compact_tests {", "    pub fn compact_helper() {}", "}", "pub fn after_compact() {}");
  assert.equal(g3Compact.includes("compact_helper"), false, "G3 closing line that also opens the module must suppress the body");
  assert.ok(g3Compact.includes("after_compact"));
  const g3Blank = cfgSplit("#[cfg(", "", "    // note", "    test,", ")]", "mod blank_tests {", "    pub fn blank_helper() {}", "}");
  assert.equal(g3Blank.includes("blank_helper"), false, "G3 blank/comment lines inside a split attribute must not break buffering");
  assert.ok(cfgSplit("#[cfg(", '    feature = "x",', ")]", "pub fn feat_gated() {}").includes("feat_gated"), "G3 split non-test cfg keeps symbol");
  const g3Open = cfgSplit("#[cfg(", "pub fn open_a() {}", "pub fn open_b() {}");
  assert.ok(g3Open.includes("open_a") && g3Open.includes("open_b"), "G3 unterminated #[cfg( must not swallow the rest of the file");
  const g3Long = cfgSplit("#[cfg(", ...Array.from({ length: 40 }, (_, i) => `    feature = "feat_number_${i}",`), ")]", "pub fn after_long_cfg() {}");
  assert.ok(g3Long.includes("after_long_cfg"), "G3 split attribute over the byte/line cap must release buffering and keep later symbols");
  // G3: an unterminated #[cfg( stops buffering at the next item so later symbols survive
  const g3Item = cfgSplit("#[cfg(", "struct Foo {", "}", "impl Foo {", "    pub fn m(&self) {}", "}", "enum E { A }", "pub fn tail() {}");
  assert.ok(g3Item.includes("struct Foo") && g3Item.includes("impl Foo") && g3Item.includes("enum E") && g3Item.includes("fn m") && g3Item.includes("tail"), `G3 unterminated #[cfg( must not swallow struct/impl/enum items (got ${JSON.stringify(g3Item)})`);
  // G3: a second #[cfg( on the same line after a single-line #[cfg(...)] still suppresses test items
  const g3SecondCfg = cfgSplit("#[cfg(unix)] #[cfg(", "    test,", ")]", "mod second_cfg_tests {", "    pub fn leaked_in_second_cfg() {}", "}", "pub fn kept_after_second_cfg() {}");
  assert.equal(g3SecondCfg.includes("leaked_in_second_cfg"), false, "G3 second split #[cfg( on the same line must suppress test module");
  assert.ok(g3SecondCfg.includes("kept_after_second_cfg"));
  const g3Diff = buildCodeFactsheet([{ label: "git-diff:HEAD", content: ["diff --git a/src/s.rs b/src/s.rs", "--- a/src/s.rs", "+++ b/src/s.rs", "@@ -1,6 +1,6 @@", " #[cfg(", "     test,", " )]", " mod t {", "-    fn removed_split_cfg() {}", "+    fn added_split_cfg() {}", " }", "@@ -20,3 +20,3 @@", "+pub fn after_hunk() {}"].join("\n") }]).text;
  assert.equal(g3Diff.includes("removed_split_cfg") || g3Diff.includes("added_split_cfg"), false, "G3 split cfg(test) must suppress both diff sides");
  assert.ok(g3Diff.includes("after_hunk"), "G3 cfg buffer and cfg(test) state must reset at the next hunk");

  // Multi-chunk [SYMBOLS] reserve stays <= 240 B and repeats kind keyword across splits
  const manySymSrc = Array.from({ length: 24 }, (_, i) => `pub fn symbol_${String(i).padStart(2, "0")}_${"x".repeat(48)}() {}\n`).join("");
  const manySymFs = buildCodeFactsheet([{ label: "src/many.rs", content: manySymSrc }], { maxBytes: 4096 });
  const symLines = manySymFs.text.split("\n").filter((l) => l.startsWith("src/many.rs"));
  assert.ok(symLines.length >= 2 && symLines.every((l) => Buffer.byteLength(l, "utf8") <= 240 && l.includes(": fn symbol_")), "Every [SYMBOLS] chunk must stay <= 240 B and repeat kind");

  // G5: a single over-long path label still keeps every [SYMBOLS] line <= 240 B, code-point safe, and unique per file
  const longRsA = `src/${"a".repeat(230)}/mod.rs`;
  const longRsB = `src/${"b".repeat(230)}/mod.rs`;
  const longSym = buildCodeFactsheet([{ label: longRsA, content: "pub fn abc() {}\n" }, { label: longRsB, content: "pub fn xyz() {}\n" }]);
  const longSymLines = longSym.text.split("\n").slice(1);
  assert.equal(longSymLines.length, 2);
  assert.ok(longSymLines.every((l) => Buffer.byteLength(l, "utf8") <= 240 && l.startsWith("...")), "G5 long path label must clamp to <= 240 B");
  assert.ok(longSymLines[0].includes("fn abc") && longSymLines[1].includes("fn xyz"));
  assert.notEqual(longSymLines[0].split(" (")[0], longSymLines[1].split(" (")[0], "G5 distinct long paths sharing a basename must keep distinct labels");
  const uniSym = buildCodeFactsheet([{ label: `src/${"é".repeat(140)}/u.rs`, content: "pub fn abc() {}\n" }]).text.split("\n")[1];
  assert.ok(Buffer.byteLength(uniSym, "utf8") <= 240 && !uniSym.includes("\uFFFD") && uniSym.includes("fn abc"), "G5 truncation must not split a UTF-8 code point");
  const shortLbl = buildCodeFactsheet([{ label: "src/short.rs", content: "pub fn abc() {}\n" }]).text.split("\n")[1];
  assert.equal(shortLbl, "src/short.rs: fn abc", "G5 normal paths stay byte-identical");
  // G5: 3+ and 4+ digit chunk counts (`(100/1010): `) must still keep every [SYMBOLS] line <= 240 B
  const longManyChunks = buildCodeFactsheet([{ label: `src/${"a".repeat(220)}/mod.rs`, content: Array.from({ length: 1010 }, (_, i) => `pub fn sym_${String(i).padStart(4, "0")}_${"z".repeat(47)}() {}\n`).join("") }], { maxBytes: 45000 });
  const longManyLines = longManyChunks.text.split("\n").slice(1);
  assert.ok(longManyLines.length >= 10 && longManyLines.every((l) => Buffer.byteLength(l, "utf8") <= 240), `G5 >=1000 chunks must stay <= 240 B (max ${Math.max(...longManyLines.map((l) => Buffer.byteLength(l, "utf8")))} B)`);
  // pack --json keeps the inline factsheet at the historical 6,144 B and points to factsheet.txt for the rest
  const jsonClampSmall = clampFactsheetForJson("[CONSTANTS]\nA = 1", "/tmp/f.txt");
  assert.deepEqual(jsonClampSmall, { factsheet: "[CONSTANTS]\nA = 1", factsheetBytes: 17, factsheetTruncated: false });
  const jsonClampBig = clampFactsheetForJson(`[CONSTANTS]\n${"\u00e9".repeat(20000)}`, "/tmp/f.txt");
  assert.equal(jsonClampBig.factsheetTruncated, true);
  assert.ok(Buffer.byteLength(jsonClampBig.factsheet, "utf8") <= 6144 && !jsonClampBig.factsheet.includes("\uFFFD") && jsonClampBig.factsheet.endsWith("full factsheet at /tmp/f.txt)"), "Clamped JSON factsheet must stay <= 6144 B, code-point safe, and name factsheet.txt");
  assert.ok(jsonClampBig.factsheetBytes > 40000);
  const jsonClampLines = clampFactsheetForJson("[CONSTANTS]\n" + Array.from({ length: 900 }, (_, i) => `f.rs:L${i + 1} C${i} = ${i}`).join("\n"), "/tmp/f.txt");
  assert.equal(jsonClampLines.factsheetTruncated, true);
  assert.ok(Buffer.byteLength(jsonClampLines.factsheet, "utf8") <= 6144 && jsonClampLines.factsheet.includes("901 lines, read in <=800-line slices"), "Clamped JSON factsheet over 800 lines must include the <=800-line slice hint");
  // A generated file with >125k symbols must not overflow the call stack (spread-argument limit).
  const bigSymSrc = Array.from({ length: 140000 }, (_, i) => `pub fn s${i}() {}`).join("\n") + "\n";
  assert.doesNotThrow(() => buildCodeFactsheet([{ label: "src/gen.rs", content: bigSymSrc }]), "140k symbols in one file must not overflow the stack");
  assert.doesNotThrow(() => buildCodeFactsheet([{ label: `src/${"x".repeat(300)}/gen.rs`, content: bigSymSrc }]), "140k one-symbol chunks must not overflow the stack");

  // A factsheet over 800 lines (still < 45 KiB) is clamped inline with a slice hint for read_file
  const manyLineFs = buildCodeFactsheet([{ label: "many_lines.rs", content: Array.from({ length: 30000 }, (_, i) => `pub const C${i}: u8 = ${i % 200};`).join("\n") + "\n" }]);
  const manyLineCount = manyLineFs.text.split("\n").length;
  assert.ok(manyLineCount > 800 && manyLineFs.bytes <= 45 * 1024 - 1, `fixture must exceed 800 lines under 45 KiB (got ${manyLineCount} lines, ${manyLineFs.bytes} B)`);
  const manyLineSummary = formatVisualPackSummary({ applied: true, pagePaths: ["/tmp/p-001.png"], manifestPath: "/tmp/manifest.json", factsheetPath: "/tmp/factsheet.txt", factsheet: manyLineFs, manifest: { pageCount: 1, totalPagesNeeded: 1, truncatedPages: 0, sourceBytes: 812390, estTextTokens: 203098, estTotalVisualTokens: 60000, estSavedPct: 70, factsheetCounts: manyLineFs.counts } }, { maxInlineBytes: 9100, kind: "code" });
  assert.match(manyLineSummary, new RegExp(`clamped; full factsheet at /tmp/factsheet\\.txt; ${manyLineCount} lines, read in <=800-line slices`), "Over-800-line factsheet note must tell the reader to slice");
  assert.ok(Buffer.byteLength(manyLineSummary, "utf8") <= 9100, "Inline summary must stay within maxInlineBytes");

  // Pure Pass-2 TOKENS +1 B trailing newline exact boundary check:
  // `[TOKENS]\n--abcd\n` is 16 B -> accepted at spare === 16, rejected at spare === 15.
  // Every section except TOKENS must be fully kept in Pass 1 so only Pass 2 can place TOKENS.
  const pass2Lines = [
    `static R1: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"${"a".repeat(396)}").unwrap());`,
    `pub const CONST_ONE: &str = "${"c".repeat(80)}";`,
    `pub const CONST_TWO: &str = "${"d".repeat(80)}";`,
    `pub const CONST_THR: &str = "${"e".repeat(80)}";`,
    `pub fn ${"s".repeat(55)}_a() {}`,
    `pub fn ${"t".repeat(55)}_b() {}`,
    `pub fn ${"u".repeat(55)}_c() {}`,
    `pub fn ${"v".repeat(46)}_d() {}`,
    'let _ = "--abcd";'
  ];
  const pass2NoTok = buildCodeFactsheet([{ label: "p.rs", content: pass2Lines.slice(0, -1).join("\n") + "\n" }], { maxBytes: 2048 });
  assert.equal(pass2NoTok.counts.dropped, 0);
  const pass2BasePre = pass2NoTok.bytes + 1;
  const pass2Src = pass2Lines.join("\n") + "\n";
  const p2Reject = buildCodeFactsheet([{ label: "p.rs", content: pass2Src }], { maxBytes: pass2BasePre + 15 });
  const p2Accept = buildCodeFactsheet([{ label: "p.rs", content: pass2Src }], { maxBytes: pass2BasePre + 16 });
  assert.equal(p2Reject.text.includes("[TOKENS]"), false, "Pass 2 must reject 16 B [TOKENS] when spare === 15");
  assert.equal(p2Reject.counts.dropped, 1);
  assert.ok(p2Accept.text.includes("[TOKENS]\n--abcd"), "Pass 2 must accept 16 B [TOKENS] when spare === 16");
  assert.equal(p2Accept.counts.dropped, 0);
  assert.equal(p2Accept.bytes, p2Reject.bytes + 16);

  // Default factsheet budget drops the old 6,144 B ceiling and scales at 5.5% of sourceBytes up to 45 KiB
  const bigDefaultSrc = Array.from({ length: 120 }, (_, i) => `pub const BIG_DEFAULT_CONST_${String(i).padStart(3, "0")}: &str = "${"x".repeat(60)}_${i}";\n`).join("")
    + `// ${"p".repeat(240000)}\n`;
  const bigDefaultFs = buildCodeFactsheet([{ label: "big_default.rs", content: bigDefaultSrc }]);
  assert.ok(bigDefaultFs.bytes > 6144 && bigDefaultFs.bytes <= 45 * 1024 - 1, `Default factsheet should exceed 6144 B and stay <= 45 KiB - 1 (got ${bigDefaultFs.bytes} B)`);
  assert.equal(bigDefaultFs.counts.dropped, 0, "Default 5.5% / 45 KiB budget must keep all constants in ~250 KB source");
  const cappedExplicit = buildCodeFactsheet([{ label: "big_default.rs", content: bigDefaultSrc }], { maxBytes: 4096 });
  assert.ok(cappedExplicit.bytes <= 4096 && cappedExplicit.counts.dropped > 0, "Explicit options.maxBytes must still enforce a strict cap");
  const hugeDefaultSrc = Array.from({ length: 900 }, (_, i) => `pub const HUGE_CONST_${String(i).padStart(4, "0")}: &str = "${"y".repeat(60)}_${i}";\n`).join("")
    + `// ${"q".repeat(1_000_000)}\n`;
  const hugeDefaultFs = buildCodeFactsheet([{ label: "huge_default.rs", content: hugeDefaultSrc }]);
  assert.ok(hugeDefaultFs.bytes <= 45 * 1024 - 1, `Default factsheet must stay <= 45 KiB - 1 so factsheet.txt (+ trailing LF) fits one read_file (got ${hugeDefaultFs.bytes} B)`);
  // Truncated pack on large multi-byte source must still cap its default factsheet at <= 45 KiB - 1
  const latinTruncSrc = Array.from({ length: 1200 }, (_, i) => `pub const LAT_CONST_${String(i).padStart(4, "0")}: &str = "${"v".repeat(55)}_${i}";\n`).join("")
    + Array.from({ length: 6500 }, (_, i) => `// ${"\u00e9".repeat(95)} ${i}\n`).join("");
  const latinTruncPack = packEntriesToVisual([{ label: "latin_big.rs", content: latinTruncSrc }], { model: "gemini-4-neon", maxPages: 32, allowTruncated: true });
  assert.equal(latinTruncPack.applied, true);
  assert.ok(latinTruncPack.manifest.truncatedPages > 0 && latinTruncPack.factsheet.bytes <= 45 * 1024 - 1, `Truncated pack factsheet must stay <= 45 KiB - 1 (got ${latinTruncPack.factsheet.bytes} B)`);

  // options.cols forwarding, PX_MAX_WIDTH_PX clamping, and hash sensitivity
  const wideLine = "export const WIDE_VAL = \"" + "w".repeat(220) + "\";\n";
  const wideEntries = [{ label: "wide.js", content: wideLine.repeat(120) }];
  const p160 = packEntriesToVisual(wideEntries, { model: "gemini-4-neon", cols: 160, force: true });
  const p400 = packEntriesToVisual(wideEntries, { model: "gemini-4-neon", cols: 400, force: true });
  const p222 = packEntriesToVisual(wideEntries, { model: "gemini-4-neon", cols: 222, force: true });
  assert.equal(p160.manifest.cols, 160);
  assert.equal(p400.manifest.cols, 222);
  assert.ok(p400.pages[0].width <= 1568);
  assert.notEqual(p160.hash, p222.hash, "Different render.cols must produce distinct pack hashes");
  assert.notEqual(p222.hash, packEntriesToVisual(wideEntries, { model: "claude-opus-5-6", cols: 222, force: true }).hash, "Different cellW/cellH must produce distinct hashes");
  const eqA = packEntriesToVisual([{ label: "eq.js", content: "const ALPHA = 1;\n".repeat(1600) }], { model: "gemini-4-neon", force: true });
  const eqB = packEntriesToVisual([{ label: "eq.js", content: "const BRAVO = 1;\n".repeat(1600) }], { model: "gemini-4-neon", force: true });
  assert.equal(eqA.factsheet.bytes, eqB.factsheet.bytes);
  assert.notEqual(eqA.hash, eqB.hash);
  assert.match(truncSummary, /factsheet covers the full eligible selection/i);
  assert.match(truncSummary, /constants, regexes, bounds, symbols, tokens/i);

  // Boundary-aware wrapping regression checks (P1): quoted strings, comment prefixes, ↵ sentinels, lossless fallback, wide glyphs
  // (a) Short quoted string straddling col 222 stays intact on one visual row (breaks before `"shadow_admin"`)
  const straddleQuote = `239|${"x".repeat(198)} if ctx.role == "shadow_admin" {`;
  const rQuote = renderTextToPngPages(straddleQuote, { model: "gemini-4-neon", cols: 222, preserveLineBreaks: false });
  assert.equal(rQuote.totalRows, 2, "Quoted string straddling col 222 must wrap into 2 clean rows");
  assert.equal(rQuote.cols, 217, `Breaking before "shadow_admin" must end row 1 at "if ctx.role ==" (217 cols, got ${rQuote.cols})`);
  assert.equal(rQuote.droppedChars, 0);
  // (b) Reflowed " ↵ 342|// Default..." near col 222 breaks right after " ↵" so "342|//" is never stranded at EOL
  const straddleComment = `341|${"y".repeat(208)}\n342|// Default retry backoff ceiling is 30000ms for all edge gateways.`;
  const rComment = renderTextToPngPages(straddleComment, { model: "gemini-4-neon", cols: 222, preserveLineBreaks: false });
  assert.equal(rComment.totalRows, 2, "Line sentinel within trailing 64 cols must push 342|// onto row 2");
  assert.equal(rComment.cols, 214, `Row 1 should end cleanly at "341|... ↵" (214 cols, got ${rComment.cols})`);
  // (c) Apostrophes (don't) and Rust lifetimes (&'static) inside the 32-col lookback do not trigger false open-quote breaks
  const apostropheLine = `10|${"z".repeat(195)} // don't &'static tail_token`;
  const rApos = renderTextToPngPages(apostropheLine, { model: "gemini-4-neon", cols: 222, preserveLineBreaks: false });
  assert.equal(rApos.totalRows, 2, "Apostrophe/lifetime line > 222 cols must wrap into 2 rows");
  assert.equal(rApos.cols, 216, `Should wrap cleanly before tail_token at 216 cols, not at apostrophe/lifetime (got ${rApos.cols})`);
  // (d) Lossless hard-wrap fallback on unbreakable runs & preserveLineBreaks indentation protection
  const unbreakable = "a".repeat(260);
  const rUnbreak = renderTextToPngPages(unbreakable, { model: "gemini-4-neon", cols: 222, preserveLineBreaks: false });
  assert.equal(rUnbreak.totalRows, 2);
  assert.equal(rUnbreak.pages[0].charsRendered, 260, "Hard-wrap fallback must render all 260 chars losslessly");
  const indentedRun = `12|    ${"b".repeat(100)} ${"c".repeat(40)}`;
  const rIndent = renderTextToPngPages(indentedRun, { model: "gemini-4-neon", cols: 120, preserveLineBreaks: true });
  assert.equal(rIndent.totalRows, 2);
  assert.equal(rIndent.pages[0].charsRendered, indentedRun.length, "preserveLineBreaks smart-wrap must preserve every space and char losslessly");
  // (e) Wide glyph right at wrap boundary never overflows configured cols width
  const wideEntry = [...atlas.glyphs.entries()].find(([, g]) => g.wide);
  const wideChar = wideEntry ? String.fromCodePoint(wideEntry[0]) : "\u2500";
  const wideBoundary = `${"w".repeat(219)} ${wideChar.repeat(4)} end`;
  const rWide = renderTextToPngPages(wideBoundary, { model: "gemini-4-neon", cols: 222, preserveLineBreaks: false });
  assert.ok(rWide.totalRows === 2 && rWide.cols <= 222 && rWide.pages[0].width <= 1568, `Wide glyph boundary must stay <= 222 cols / 1568px (got rows=${rWide.totalRows}, cols=${rWide.cols}, w=${rWide.pages[0].width})`);

  console.log(`test-px-core passed (${packed.pages.length} pages, ${packed.manifest.totalPngBytes} B PNGs, ${packed.manifest.estSavedPct}% est. saved, factsheet ${packed.factsheet.bytes} B)`);
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
