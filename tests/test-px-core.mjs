#!/usr/bin/env node
/** Unit & Invariant Tests for lib/px-core.mjs (Visual Context Pack Engine). */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  PX_MIN_PACK_BYTES,
  getAtlasInfo,
  loadSpleenAtlas,
  resolvePxModelProfile,
  encodeGrayPngSync,
  renderTextToPngPages,
  buildCodeFactsheet,
  classifyPackFile,
  packEntriesToVisual,
  formatVisualPackSummary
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

  // 7. End-to-end visual pack on real 85 KB ACS code -> 1568px WYSIWYG PNGs + inline <= 9.2 KB summary
  const packed = packEntriesToVisual(realEntries, { model: "gemini-4-neon-xhigh", outBaseDir: tmpRoot });
  assert.equal(packed.applied, true);
  assert.ok(packed.pages.length >= 3 && packed.pages.length <= 5, `Expected 3-5 pages, got ${packed.pages.length}`);
  assert.ok(packed.manifest.estSavedPct >= 65, `Expected >=65% est savings, got ${packed.manifest.estSavedPct}%`);
  for (const pPath of packed.pagePaths) {
    assert.ok(fs.existsSync(pPath), `Missing rendered page ${pPath}`);
    const ihdr = parsePngIhdr(fs.readFileSync(pPath));
    assert.ok(ihdr.width <= 1568 && ihdr.height <= 728, `Page exceeds WYSIWYG cap: ${ihdr.width}x${ihdr.height}`);
  }
  assert.ok(fs.existsSync(packed.factsheetPath));
  assert.ok(fs.existsSync(packed.manifestPath));

  const summary = formatVisualPackSummary(packed, { kind: "code" });
  assert.ok(Buffer.byteLength(summary, "utf8") <= 9200, `Inline summary exceeded 9,200 B (${Buffer.byteLength(summary, "utf8")} B)`);
  assert.ok(summary.includes("REMOTE_CI_BUCKET_TTL_MS = 15 * 60 * 1000"));
  assert.ok(summary.includes("MediaResolution: \"high\""));

  // 8. Unicode spillover preserves non-ASCII lines verbatim into factsheet
  const uniSample = "const GREETING = 'hello';\n// 日本語コメント: 保持テスト\n" + "const filler = 123456;\n".repeat(1200);
  const uniRender = renderTextToPngPages(uniSample, { model: "gemini-4-neon" });
  assert.ok(uniRender.unicodeSpillover.some((l) => l.includes("日本語コメント")), "Unicode line should spill into factsheet");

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

  console.log(`test-px-core passed (${packed.pages.length} pages, ${packed.manifest.totalPngBytes} B PNGs, ${packed.manifest.estSavedPct}% est. saved, factsheet ${packed.factsheet.bytes} B)`);
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
