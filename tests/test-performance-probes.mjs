import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CircularRingBuffer, queryTranscript, readTranscript } from "../lib/transcript-core.mjs";
import { setupHermeticTestEnv } from "./helpers/hermetic-fixture.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const hookScript = path.resolve(__dirname, "../scripts/execution-guard-hook.mjs");

console.log("==========================================================");
console.log("Agy-Context-Saver v2.0.0 Performance & Memory Probes");
console.log("==========================================================\n");
const hermetic = await setupHermeticTestEnv({ forceShim: true, shimVersion: "1.1.0" });
const { safeWriteFileIfChanged, safeCopyFileIfChanged } = await import("../scripts/install-register.mjs");

// --- Probe 1: Idempotent File Operations ---
console.log("--- Probe 1: Idempotent Config Writes ---");
{
  const tmpProbe = path.join(hermetic.profileDir, `agy-perf-probe-${process.pid}.txt`);
  try {
    fs.writeFileSync(tmpProbe, "original content", "utf-8");
    if (process.platform !== "win32") fs.chmodSync(tmpProbe, 0o600);
    const foreign = `${tmpProbe}.${process.pid}.test-collision.tmp`;
    fs.writeFileSync(foreign, "foreign", { flag: "wx" });
    const { randomUUID } = crypto;
    const { renameSync } = fs;
    try {
      crypto.randomUUID = () => "test-collision";
      await assert.rejects(safeWriteFileIfChanged(tmpProbe, "updated"), { code: "EEXIST" });
      assert.equal(fs.readFileSync(foreign, "utf8"), "foreign");
      crypto.randomUUID = randomUUID;
      fs.renameSync = () => { throw Object.assign(new Error("rename fault"), { code: "EIO" }); };
      await assert.rejects(safeWriteFileIfChanged(tmpProbe, "updated"), /rename fault/);
      assert.equal(fs.readFileSync(tmpProbe, "utf8"), "original content");
    } finally { crypto.randomUUID = randomUUID; fs.renameSync = renameSync; fs.unlinkSync(foreign); }
    await assert.rejects(safeWriteFileIfChanged(hermetic.profileDir, "updated"), /regular file/);
    assert.equal(await safeWriteFileIfChanged(tmpProbe, "original content"), false);
    assert.equal(await safeWriteFileIfChanged(tmpProbe, "updated content"), true);
    if (process.platform !== "win32") assert.equal(fs.statSync(tmpProbe).mode & 0o777, 0o600);
    const tmpProbeCopy = path.join(hermetic.profileDir, `agy-perf-probe-copy-${process.pid}.txt`);
    fs.writeFileSync(tmpProbeCopy, "updated content", "utf-8");
    assert.equal(await safeCopyFileIfChanged(tmpProbe, tmpProbeCopy), false);
    try { fs.unlinkSync(tmpProbeCopy); } catch {}
  } finally {
    try { fs.unlinkSync(tmpProbe); } catch {}
  }
  console.log("✓ Idempotent file helpers skip identical writes");
}

// --- Probe 2: Fast-Path Bypass & `rtk hook antigravity` Latency ---
console.log("\n--- Probe 2: Hook Fast-Path Bypass & RTK Delegation Latency ---");
{
  function runHook(payload) {
    const res = spawnSync(process.execPath, [hookScript], {
      input: JSON.stringify(payload),
      encoding: "utf-8"
    });
    assert.equal(res.status, 0);
    return JSON.parse(res.stdout.trim());
  }

  const t0 = performance.now();
  for (let i = 0; i < 15; i++) {
    const out = runHook({ toolCall: { name: "ask_question", args: { questions: [] } } });
    assert.equal(out.decision, "allow");
  }
  const fastElapsed = performance.now() - t0;
  assert.ok(
    fastElapsed < 15000,
    `15x fast-path non-governed bypasses exceeded conservative 15000ms ceiling (${fastElapsed.toFixed(1)}ms)`
  );
  console.log(`✓ 15x fast-path non-governed bypasses executed in ${fastElapsed.toFixed(1)}ms (< 15000ms ceiling)`);

  // Verify session state stays compact (zero recentHookCalls / writtenFiles bloat after large write_file calls)
  const { getStateDir } = await import("../scripts/state-dir.mjs");
  const bloatConvId = `conv-perf-compact-${Date.now()}`;
  const largeBody = "console.log('payload');\n".repeat(1000);
  for (let i = 0; i < 5; i++) {
    const wfOut = runHook({
      conversationId: bloatConvId,
      cwd: hermetic.profileDir,
      toolCall: { name: "write_file", args: { Path: `scratch/sample-${i}.mjs`, Content: largeBody } }
    });
    assert.equal(wfOut.decision, "allow");
  }
  const mtOut = runHook({
    conversationId: bloatConvId,
    toolCall: { name: "manage_task", args: { Action: "status", TaskId: `${bloatConvId}/task-1` } }
  });
  assert.equal(mtOut.decision, "allow");
  const sessionStatePath = path.join(getStateDir(), `agy-session-${bloatConvId}.json`);
  assert.ok(fs.existsSync(sessionStatePath), "Expected per-conversation session state file");
  const sessionStateRaw = fs.readFileSync(sessionStatePath, "utf-8");
  const sessionState = JSON.parse(sessionStateRaw);
  assert.equal(sessionState.recentHookCalls, undefined, "Session state must not persist recentHookCalls bloat");
  assert.equal(sessionState.writtenFiles, undefined, "Session state must not persist writtenFiles bloat");
  assert.ok(
    Buffer.byteLength(sessionStateRaw, "utf-8") < 4096,
    `Session state file should stay compact (< 4096 bytes), got ${Buffer.byteLength(sessionStateRaw, "utf-8")} bytes`
  );
  console.log(`✓ Session state stayed compact (${Buffer.byteLength(sessionStateRaw, "utf-8")} bytes, zero recentHookCalls/writtenFiles bloat)`);

  const t1 = performance.now();
  for (let i = 0; i < 10; i++) {
    const out = runHook({ toolCall: { name: "run_command", args: { CommandLine: "git status", WaitMsBeforeAsync: 5000 } } });
    assert.equal(out.decision, "allow");
    assert.equal(out.overwrite?.CommandLine, "rtk git status");
  }
  const rtkElapsed = performance.now() - t1;
  console.log(`✓ 10x live hook-to-rtk delegations completed in ${rtkElapsed.toFixed(1)}ms`);
}

// --- Probe 3: Batch Full-Transcript Dereferencing & Bounded Streaming Memory (ACS-ARCH-01) ---
console.log("\n--- Probe 3: Batch Dereferencing & Streaming Ring Bounds ---");
{
  const syntheticConvId = `conv-perf-batch-${Date.now()}`;
  const logsDir = path.join(hermetic.profileDir, ".gemini", "antigravity", "brain", syntheticConvId, ".system_generated", "logs");
  fs.mkdirSync(logsDir, { recursive: true });
  const compactFile = path.join(logsDir, "transcript.jsonl");
  const fullFile = path.join(logsDir, "transcript_full.jsonl");

  const wsCompact = fs.createWriteStream(compactFile, "utf-8");
  const wsFull = fs.createWriteStream(fullFile, "utf-8");

  const TOTAL = 1200;
  for (let i = 1; i <= TOTAL; i++) {
    const fullItem = {
      step_index: i,
      type: i % 2 === 1 ? "USER_INPUT" : "PLANNER_RESPONSE",
      status: "DONE",
      created_at: new Date(1700000000000 + i * 1000).toISOString(),
      content: i >= 1190 ? `Tail payload step ${i} NEEDLE_PERF` : `Bulk filler step ${i} ${"x".repeat(200)}`
    };
    wsFull.write(JSON.stringify(fullItem) + "\n");
    if (i >= 1190 && i % 2 === 0) {
      wsCompact.write(JSON.stringify({ ...fullItem, content: `Truncated ${i}...`, truncated_fields: ["content"] }) + "\n");
    } else {
      wsCompact.write(JSON.stringify(fullItem) + "\n");
    }
  }
  await Promise.all([
    new Promise((r) => wsCompact.end(r)),
    new Promise((r) => wsFull.end(r))
  ]);

  const tRead = performance.now();
  const readRes = await readTranscript({ conversationId: syntheticConvId, lastTurns: 0, mode: "compact" });
  const readElapsed = performance.now() - tRead;
  assert.equal(readRes.totalSteps, TOTAL);
  assert.ok(readRes.selectedSteps <= 200, "lastTurns=0 must cap buffered steps at <= 200 via CircularRingBuffer");

  const tQuery = performance.now();
  const qRes = await queryTranscript({
    conversationId: syntheticConvId,
    query: "NEEDLE_PERF",
    mode: "auto",
    maxResults: 10
  });
  const qElapsed = performance.now() - tQuery;
  assert.ok(qRes.text.includes("Tail payload step 1200 NEEDLE_PERF"));

  // Summary mode skips full hydration unless needed
  const sumRes = await queryTranscript({
    conversationId: syntheticConvId,
    query: "Truncated",
    mode: "auto",
    summaryOnly: true,
    maxResults: 5
  });
  assert.ok(sumRes.displayedCount > 0);
  console.log(`✓ Streamed ${TOTAL} steps in ${readElapsed.toFixed(1)}ms; auto-dereferenced batch query in ${qElapsed.toFixed(1)}ms`);
}

// Ring buffer O(1) micro-check
{
  const ring = new CircularRingBuffer(64);
  for (let i = 0; i < 10000; i++) ring.push(i);
  const arr = ring.toArray();
  assert.equal(arr.length, 64);
  assert.equal(arr[0], 10000 - 64);
  assert.equal(arr[63], 9999);
}

// ReDoS regression guard (SEC-2): bounded linear time on pathological unclosed open( / .replace( payloads
{
  const { hasCodeInterpreterUserExportMutation, classifyNativeDbShellWriteRisk } = await import("../scripts/hook/common.mjs");
  const payloads = [
    "~/.gemini/transcripts " + ".replace(".repeat(8000),
    "~/.gemini/transcripts " + "open(".repeat(8000),
    "import {".repeat(4000) + " rm ",
    "from os import (".repeat(4000),
    'sqlite3 "' + '\\"'.repeat(10000) + "\\",
    'sqlite3 "' + '\\"'.repeat(10000) + "\\\nfoo\"",
    "\n".repeat(10000) + "sqlite3",
    "sqlite3 file:" + "?".repeat(10000) + "\na"
  ];
  hasCodeInterpreterUserExportMutation("warmup");
  classifyNativeDbShellWriteRisk("warmup");
  for (const p of payloads) {
    const t0 = performance.now();
    hasCodeInterpreterUserExportMutation(p);
    classifyNativeDbShellWriteRisk(p);
    const dt = performance.now() - t0;
    assert.ok(dt < 200, `Mutation classifier exceeded 200ms ReDoS ceiling (${dt.toFixed(2)}ms)`);
  }
  const { isProtectedUserExportDirPath } = await import("../scripts/hook/common.mjs");
  const tBrace = performance.now();
  isProtectedUserExportDirPath("{" + ",".repeat(10000));
  assert.ok(performance.now() - tBrace < 100, "Brace expansion ReDoS regression");
  const { formatTranscriptItem } = await import("../lib/transcript-core.mjs");
  const tWarn = performance.now();
  formatTranscriptItem({ type: "GENERIC", content: "warning: in the working copy of ".repeat(4000) + "will be replaced by" });
  assert.ok(performance.now() - tWarn < 200, "CRLF warning strip ReDoS regression");
  const { resolveRealOrAncestorPath, stripTrailingSlashes } = await import("../lib/path-guards.mjs");
  assert.equal(stripTrailingSlashes("a/b///\\\\"), "a/b");
  assert.equal(stripTrailingSlashes("///"), "");
  assert.equal(stripTrailingSlashes(""), "");
  const tSlash = performance.now();
  assert.equal(stripTrailingSlashes("/".repeat(100000) + "x" + "/".repeat(100000)), "/".repeat(100000) + "x");
  assert.ok(performance.now() - tSlash < 50, "stripTrailingSlashes must run in linear time");
  const tDeepPath = performance.now();
  const deepRes = resolveRealOrAncestorPath(path.join(hermetic.profileDir, ...Array(10000).fill("a")));
  const dtDeepPath = performance.now() - tDeepPath;
  assert.ok(deepRes.endsWith(path.join("a", "a")), "Deep ancestor resolution must preserve full non-existent tail");
  assert.ok(dtDeepPath < 150, `Deep ancestor resolution exceeded 150ms ceiling (${dtDeepPath.toFixed(2)}ms)`);
  const tShellQuote = performance.now();
  const qHook = spawnSync(process.execPath, [hookScript], {
    input: JSON.stringify({ conversationId: "conv-perf-quote", cwd: hermetic.profileDir, toolCall: { name: "run_command", args: { CommandLine: `python3 -c 'x = "${'\\"'.repeat(10000)}'` } } }),
    encoding: "utf-8"
  });
  assert.equal(qHook.status, 0);
  assert.equal(JSON.parse(qHook.stdout.trim()).decision, "allow");
  const dtShellQuote = performance.now() - tShellQuote;
  assert.ok(dtShellQuote < 1500, `Ordinary python3 unclosed escaped-quote hook exceeded 1500ms (${dtShellQuote.toFixed(1)}ms)`);
  console.log(`✓ Mutation, quoted-literal & deep-path scanners stayed bounded (deep path: ${dtDeepPath.toFixed(2)}ms, hook quote: ${dtShellQuote.toFixed(1)}ms)`);
}

hermetic.cleanup();
console.log("\n==========================================================");
console.log("ALL PERFORMANCE & MEMORY PROBES PASSED!");
console.log("==========================================================");
