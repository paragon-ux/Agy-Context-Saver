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
import {
  PX_ATLAS_SHA256,
  PX_MIN_PACK_BYTES,
  PX_AUTO_PACK_MIN_BYTES,
  getAtlasInfo,
  loadSpleenAtlas,
  resolvePxModelProfile,
  encodeGrayPngSync,
  renderTextToPngPages,
  buildCodeFactsheet,
  classifyPackFile,
  isSkippablePackPath,
  isIndentationSensitivePath,
  formatSourceEntries,
  packEntriesToVisual,
  formatVisualPackSummary,
  resolveAgyPxMode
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
  assert.equal(resolvePxModelProfile("gemini-helium-high").profile, "gemini");
  assert.equal(resolvePxModelProfile("google/gemini-3.8-flash").profile, "gemini");
  assert.equal(resolvePxModelProfile("claude-opus-5-6").profile, "claude-spaced");
  assert.equal(resolvePxModelProfile("claude-opus-5-6").cellHBonus, 2);
  assert.equal(resolvePxModelProfile("claude-fable-5").profile, "claude-dense");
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
  assert.ok(packed.pages.length >= 3 && packed.pages.length <= 5, `Expected 3-5 pages, got ${packed.pages.length}`);
  assert.ok(packed.manifest.estSavedPct >= 65, `Expected >=65% est savings, got ${packed.manifest.estSavedPct}%`);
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

  // 8. Unicode spillover preserves non-ASCII, combining marks, and zero-width chars verbatim
  const uniSample = "const GREETING = 'hello';\n// 日本語コメント: 保持テスト\nconst cafe\u0301 = 'accent';\nconst zw\u200Bvar = 1;\n" + "const filler = 123456;\n".repeat(1200);
  const uniRender = renderTextToPngPages(uniSample, { model: "gemini-4-neon" });
  assert.ok(uniRender.unicodeSpillover.some((l) => l.includes("日本語コメント")), "Unicode line should spill into factsheet");
  assert.ok(uniRender.unicodeSpillover.some((l) => l.includes("cafe\u0301")), "Combining mark line must spill verbatim");
  assert.ok(uniRender.unicodeSpillover.some((l) => l.includes("zw\u200Bvar")), "Zero-width char line must spill verbatim");

  // 9. Claude spaced profile increases row height (+2px -> fewer rows per page)
  const spaced = packEntriesToVisual(realEntries, { model: "claude-opus-5-6" });
  assert.equal(spaced.applied, true);
  assert.equal(spaced.manifest.profile, "claude-spaced");
  assert.equal(spaced.manifest.cellH, 10);
  assert.ok(spaced.pages.length >= packed.pages.length, "Spaced profile should use >= bare 5x8 pages");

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
      status: "DONE",
      content: `Pre-compaction step ${idx + 1}: verifying REMOTE_CI_BUCKET_TTL_MS=900000 and module boundary invariant check payload ${"abcdef0123456789".repeat(12)}`
    })),
    { step_index: 141, type: "CHECKPOINT", status: "DONE", content: "Compaction checkpoint summary" },
    { step_index: 142, type: "PLANNER_RESPONSE", status: "DONE", content: "Post-compaction step 142 should be excluded by --pre-compaction" }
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

  // 12. PreToolUse Hook: read_many_files auto-pack on >=24 KiB + AGY_PX_MODE=off fallback + shell-guard --visual governance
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

  // Expanded live Antigravity model slugs & dot-versioned Claude IDs
  assert.equal(resolvePxModelProfile("gemini-hydrogen-high").profile, "gemini");
  assert.equal(resolvePxModelProfile("gemini-neon-high").profile, "gemini");
  assert.equal(resolvePxModelProfile("gemini-carbon-high").profile, "gemini");
  assert.equal(resolvePxModelProfile("gemini-pro-orchestrator-neon").profile, "gemini");
  assert.equal(resolvePxModelProfile("Orchestrator (Neon)").profile, "gemini");
  assert.equal(resolvePxModelProfile("claude-opus-5.6").profile, "claude-spaced");
  assert.equal(resolvePxModelProfile("claude-fable-5.2").profile, "claude-spaced");
  assert.equal(resolvePxModelProfile("claude-opus-5-5-high").supported, false);
  assert.equal(resolvePxModelProfile("claude-sonnet-5-5-high").supported, false);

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
  assert.equal(manualPackShellHook.decision, "allow", "AGY_PX_MODE=manual must allow explicit agy-context pack");

  const offPackShellHook = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    modelName: "gemini-4-neon-high",
    toolCall: { name: "run_command", args: { CommandLine: "agy-context pack lib/access-policy.mjs lib/backoff.mjs" } }
  }, { AGY_PX_MODE: "0" });
  assert.equal(offPackShellHook.decision, "deny", "AGY_PX_MODE=0 must block spontaneous agy-context pack");
  assert.match(offPackShellHook.reason, /AGY_PX_MODE=off/i);

  const offPackForceHook = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    modelName: "gemini-4-neon-high",
    toolCall: { name: "run_command", args: { CommandLine: "agy-context pack lib/access-policy.mjs lib/backoff.mjs --force" } }
  }, { AGY_PX_MODE: "off" });
  assert.equal(offPackForceHook.decision, "allow", "AGY_PX_MODE=off must still allow explicit --force");

  const offVisualExportHook = runHook({
    conversationId: isoConv,
    cwd: rootDir,
    modelName: "gemini-4-neon-high",
    toolCall: { name: "run_command", args: { CommandLine: "agy-context transcript export current --visual" } }
  }, { AGY_PX_MODE: "false" });
  assert.equal(offVisualExportHook.decision, "deny", "AGY_PX_MODE=false must block transcript export --visual without --force");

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
  const failClosedNoModel = runHook({
    conversationId: isoConv,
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
  assert.equal(statusJson.details?.visualPack?.atlasPresent, true, "status --json must report atlasPresent=true");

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

  console.log(`test-px-core passed (${packed.pages.length} pages, ${packed.manifest.totalPngBytes} B PNGs, ${packed.manifest.estSavedPct}% est. saved, factsheet ${packed.factsheet.bytes} B)`);
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
