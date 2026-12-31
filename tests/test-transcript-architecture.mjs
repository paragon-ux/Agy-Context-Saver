#!/usr/bin/env node
/** Standalone Transcript CLI Architecture Invariant Suite (< 1 s). */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cliPath = path.join(rootDir, "bin", "agy-context.mjs");
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-arch-lock-"));
const stateDir = path.join(tmpRoot, "state");
const brainDir = path.join(tmpRoot, ".gemini", "antigravity", "brain");
const env = { ...process.env, HOME: tmpRoot, USERPROFILE: tmpRoot, XDG_STATE_HOME: stateDir, LOCALAPPDATA: stateDir };
Object.assign(process.env, { HOME: tmpRoot, USERPROFILE: tmpRoot, XDG_STATE_HOME: stateDir, LOCALAPPDATA: stateDir });

const core = await import("../lib/transcript-core.mjs");
const policy = await import("../lib/access-policy.mjs");
const runCli = (args, extraEnv = {}) => new Promise((resolve) =>
  execFile(process.execPath, [cliPath, ...args], { env: { ...env, ...extraEnv }, encoding: "utf8" }, (err, stdout, stderr) =>
    resolve({ status: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout: stdout ?? "", stderr: stderr ?? "" })
  )
);
const utf8Len = (s) => Buffer.byteLength(s, "utf8");
const assertNoBareFull = (label, s) => {
  assert.doesNotMatch(s, /--field all --full\b/, `Invariant 2 (${label}): advertised --field all --full`);
  const scrubbed = s.replace(/pipe\s+`?--full`?/gi, "").replace(/--full\s*(?:\||--out)/gi, "");
  assert.doesNotMatch(scrubbed, /(?:pass|use|or|\/)\s+`?--full`?\b/i, `Invariant 2 (${label}): advertised bare --full`);
};

const callerId = "11111111-1111-4111-8111-111111111111";
const convId = "22222222-2222-4222-8222-222222222222";
const mkLines = (p, n, w = 85) => Array.from({ length: n }, (_, i) => `${p}_${String(i + 1).padStart(3, "0")}_${"x".repeat(w)}`).join("\n");
const writeLogs = (id, compact, full = compact) => {
  const dir = path.join(brainDir, id, ".system_generated", "logs");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "transcript.jsonl"), compact.map((r) => JSON.stringify(r)).join("\n") + "\n");
  fs.writeFileSync(path.join(dir, "transcript_full.jsonl"), full.map((r) => JSON.stringify(r)).join("\n") + "\n");
};

try {
  const t0 = Date.now();
  const bigJson = JSON.stringify({ a: "a".repeat(520), b: "b".repeat(520), hit: "ARCH_JSON_HIT" });
  const spillLine = "The tool's output was truncated due to being too long. You can find the full output in a file at file:///tmp/steps/6/output.txt";
  const fullRecs = [
    { step_index: 0, type: "USER_INPUT", status: "DONE", content: "Audit arch invariants" },
    { step_index: 1, type: "GENERIC", status: "DONE", content: mkLines("big1", 260, 82) },
    { step_index: 2, type: "GENERIC", status: "DONE", content: mkLines("med2", 110, 48) },
    { step_index: 3, type: "GENERIC", status: "DONE", content: mkLines("med3", 110, 48) },
    { step_index: 4, type: "PLANNER_RESPONSE", status: "DONE", content: "Created At: dialogue line\nsecond\nARCH_MATCH_TOK dialogue", thinking: "SECRET_ARCH_THINK_TOK" },
    { step_index: 5, type: "GENERIC", status: "DONE", content: `Created At: 2026-12-08T00:00:00Z\nhead\n${bigJson}\nARCH_MATCH_TOK one\nARCH_MATCH_TOK two` },
    { step_index: 6, type: "GENERIC", status: "DONE", content: `${spillLine}\nHere is a preview:\n${mkLines("sp6", 30, 30)}` },
    { step_index: 7, type: "GENERIC", status: "DONE", content: `ONE_HUGE_LINE_${"z".repeat(10500)}\nline2` },
    { step_index: 8, type: "GENERIC", status: "DONE", content: "Created At: 2026-12-08T00:00:01Z\nARCH_HYDRATE first\nmid\nARCH_HYDRATE second\nARCH_HYDRATE third" },
    ...Array.from({ length: 70 }, (_, i) => ({ step_index: 9 + i, type: "GENERIC", status: "DONE", content: `timeline step ${9 + i} brief status` }))
  ];
  const compactRecs = fullRecs.map((r) => (r.step_index === 8 ? { ...r, content: "Created At: 2026-12-08T00:00:01Z\nARCH_HYDRATE first", truncated_fields: ["content"] } : r));
  writeLogs(callerId, [{ step_index: 0, type: "USER_INPUT", status: "DONE", content: "Top-level caller" }]);
  writeLogs(convId, compactRecs, fullRecs);
  for (let i = 0; i < 65; i++) {
    writeLogs(`33333333-3333-4333-8333-${String(i).padStart(12, "0")}`, [{ step_index: 0, type: "USER_INPUT", status: "DONE", content: `List ceiling probe session #${i} `.repeat(3) }]);
  }

  const outPath = path.join(tmpRoot, "deep-step.md");
  const mintAnalyze = (expr) => assert.equal(policy.recordTranscriptHookGrant({ callerConvId: callerId, subcommand: "analyze", targetConvId: convId, mode: "open", requestDigest: policy.computeAnalyzeRequestDigest(expr) }), true);
  mintAnalyze('[.[] | select(.step_index == 4)]');
  mintAnalyze(".");
  mintAnalyze('"x" * 9500');
  const helpSpecs = [["transcript", "--help"], ["transcript", "read", "--help"], ["transcript", "query", "--help"], ["transcript", "step", "--help"], ["transcript", "analyze", "--help"], ["transcript", "health", "--help"], ["transcript", "list", "--help"], ["transcript", "export", "--help"]];
  const [readDef, qDef, qSumDef, stepSingle, stepBatch, expDef, stepDeep, stepJsonCli, stepOutCli, stepStartId, badReadStart, anSmall, anOver, anScalarOver, listFloodCli, ...helpRes] = await Promise.all([
    core.readTranscript({ conversationId: convId, lastTurns: 5 }),
    core.queryTranscript({ conversationId: convId, query: "big1_" }),
    core.queryTranscript({ conversationId: convId, summaryOnly: true }),
    core.getStepDetail({ conversationId: convId, stepIndex: 1, field: "content" }),
    core.getStepDetail({ conversationId: convId, stepIndex: "1,2,3", field: "content" }),
    core.exportSanitizedTranscript({ conversationIds: [convId], sanitized: true }),
    core.getStepDetail({ conversationId: convId, stepIndex: 1, field: "content", full: true }),
    runCli(["transcript", "step", "1", convId, "--field", "content", "--json"]),
    runCli(["transcript", "step", "1", convId, "--field", "content", "--out", outPath]),
    runCli(["transcript", "step", "--start", "2", "--end", "3", convId, "--field", "content"]),
    runCli(["transcript", "read", convId, "--start", "1", "--end", "3"]),
    runCli(["transcript", "analyze", convId, "--jq", '[.[] | select(.step_index == 4)]'], { ANTIGRAVITY_CONVERSATION_ID: callerId }),
    runCli(["transcript", "analyze", convId, "--jq", "."], { ANTIGRAVITY_CONVERSATION_ID: callerId }),
    runCli(["transcript", "analyze", convId, "--jq", '"x" * 9500'], { ANTIGRAVITY_CONVERSATION_ID: callerId }),
    runCli(["transcript", "list", "--top-level", "--limit", "70"]),
    ...helpSpecs.map((a) => runCli(a))
  ]);

  // 1 & 2. Universal 9,200 B inline ceiling, 512 KB deep opt-in, zero bare --full advertising
  for (const [k, txt] of [["read", readDef.text], ["query", qDef.text], ["query --summary", qSumDef.text], ["step single", stepSingle.text], ["step batch", stepBatch.text], ["export", expDef.text]]) {
    assert.ok(utf8Len(txt + "\n") <= 9200, `Invariant 1: ${k} exceeded 9200 B`);
    assertNoBareFull(k, txt);
  }
  assert.ok(listFloodCli.status === 0 && utf8Len(listFloodCli.stdout) <= 9200 && listFloodCli.stdout.includes("Clamped at ~9 KB"), `Invariant 1: list exceeded 9200 B (${utf8Len(listFloodCli.stdout)} B)`);
  assertNoBareFull("list", listFloodCli.stdout);
  assert.ok(stepJsonCli.status === 0 && utf8Len(stepJsonCli.stdout) <= 9200);
  assert.ok(utf8Len(stepDeep.text) > 20000 && utf8Len(stepDeep.text) <= core.MAX_DEEP_OUTPUT_CHARS && core.MAX_DEEP_OUTPUT_CHARS === 512 * 1024);
  assert.ok(stepOutCli.status === 0 && fs.statSync(outPath).size > 20000);

  // 2 & 7. Help width <= 105 cols, self-sufficient help, parser fixes
  const helpMap = new Map();
  helpRes.forEach((res, i) => {
    assert.equal(res.status, 0, res.stderr);
    assert.ok(Math.max(...res.stdout.split(/\r?\n/).map((l) => l.length)) <= 105, `Invariant 7: ${helpSpecs[i].join(" ")} > 105 cols`);
    assert.doesNotMatch(res.stdout, /--field all --full/);
    helpMap.set(helpSpecs[i][1] === "--help" ? "transcript" : helpSpecs[i][1], res.stdout);
  });
  assert.match(helpMap.get("step"), /omit bare --full/);
  assert.match(helpMap.get("transcript"), /\[L#\] matches[\s\S]*9\.2 KB inline step[\s\S]*--field content\|tool_calls\|tool_args:<Key>[\s\S]*analyze <id>[\s\S]*clamps to \.\[K:\]/);
  assert.match(helpMap.get("query"), /\(NL\) \+ \[L#\] \(\+K more: L#\.\.\.\)/);
  assert.match(helpMap.get("query"), /\[MASKED-ERROR\], maskedError: true/);
  assert.ok(stepStartId.status === 0 && stepStartId.stdout.includes("Step 2 Content"));
  assert.ok(badReadStart.status !== 0 && /requires '--outline' or '--summary'/.test(badReadStart.stderr));

  // 3. Uniform thinking exclusion (false by default)
  assert.equal((await core.getStepDetail({ conversationId: convId, stepIndex: 4, field: "all" })).text.includes("SECRET_ARCH_THINK_TOK"), false);
  assert.match((await core.getStepDetail({ conversationId: convId, stepIndex: 4, field: "all", includeThinking: true })).text, /SECRET_ARCH_THINK_TOK/);
  assert.match((await core.getStepDetail({ conversationId: convId, stepIndex: 4, field: "thinking" })).text, /SECRET_ARCH_THINK_TOK/);
  assert.equal((await core.queryTranscript({ conversationId: convId, query: "SECRET_ARCH_THINK_TOK" })).matchedCount, 0);
  assert.equal((await core.queryTranscript({ conversationId: convId, query: "SECRET_ARCH_THINK_TOK", includeThinking: true })).matchedCount, 1);
  assert.equal(readDef.text.includes("SECRET_ARCH_THINK_TOK") || expDef.text.includes("SECRET_ARCH_THINK_TOK"), false);

  // 4. Match-centered query "<pattern>" --summary 1-to-1 [L#] + (NL) + multi-[L#] + mode=auto hydration + >=60 plain timeline steps
  const qMatch = await core.queryTranscript({ conversationId: convId, query: "ARCH_MATCH_TOK", summaryOnly: true });
  assert.match(qMatch.text, /Step 4 \| ASSISTANT\]\*\* \(3L\): \[L3\] ARCH_MATCH_TOK dialogue/);
  assert.match(qMatch.text, /Step 5 \| GENERIC\]\*\* \(\d+L\): \[L\d+\] ARCH_MATCH_TOK one \(\+1 more: L\d+\)/);
  const jsonHitLine = (await core.queryTranscript({ conversationId: convId, query: "ARCH_JSON_HIT", summaryOnly: true })).text.split("\n").find((l) => l.includes("Step 5 | GENERIC]**") && l.includes("ARCH_JSON_HIT")) || "";
  const jsonLine = Number(jsonHitLine.match(/\((\d+)L\): \[L(\d+)\]/)?.[2]);
  assert.ok(jsonLine > 1);
  assert.match((await core.getStepDetail({ conversationId: convId, stepIndex: 5, field: "content", lineStart: jsonLine, lineEnd: jsonLine })).text, /ARCH_JSON_HIT/);
  assert.match((await core.queryTranscript({ conversationId: convId, query: "ARCH_HYDRATE", summaryOnly: true })).text, /Step 8 \| GENERIC\]\*\* \(4L\): \[L1\] ARCH_HYDRATE first \(\+2 more: L3,L4\)/);
  assert.ok(qSumDef.displayedCount >= 60, `Invariant 4: expected >= 60 plain timeline steps (got ${qSumDef.displayedCount})`);

  // 5. Line-aware step continuation, baseStart anchoring, greedy batch packing + skipped size, JSON-only upstreamTruncated
  assert.match(stepSingle.text, /Lines 1-\d+ of 260; Step 1 \(content\) clamped at 9 KB limit; next: --step 1 --field content --line-start \d+/);
  const nextLine = Number(stepSingle.text.match(/--line-start (\d+)/)[1]);
  assert.match((await core.getStepDetail({ conversationId: convId, stepIndex: 1, field: "content", lineStart: nextLine })).text, new RegExp(`Lines ${nextLine}-\\d+ of 260; Step 1 \\(content\\) clamped at 9 KB limit; next: --step 1 --field content --line-start \\d+`));
  assert.equal((await core.getStepDetail({ conversationId: convId, stepIndex: 7, field: "content" })).text.includes("--line-start 2"), false);
  const greedyBatch = await core.getStepDetail({ conversationId: convId, stepIndex: "2,3", field: "content" });
  assert.ok(greedyBatch.text.includes("med2_110_") && !greedyBatch.text.includes("Step 2 (content) clamped"));
  assert.match(greedyBatch.text, /\(step 3 is ~\d+\.\d KB\)/);
  assert.deepEqual(greedyBatch.nextCursor, { step: "3" });
  assert.deepEqual(stepBatch.nextCursor, { step: "2-3" });
  const upStep6 = await core.getStepDetail({ conversationId: convId, stepIndex: 6, field: "content" });
  assert.equal(upStep6.upstreamTruncated, true);
  assert.equal(upStep6.text.includes("Upstream note:"), false);

  // 6. analyze safety, array auto-clamp & fast-error ergonomics
  assert.match(helpMap.get("analyze"), /Perf:.*split\("\\n"\)\[\] \| test\(\.\.\.\)[\s\S]*USER_INPUT\|PLANNER_RESPONSE\|[\s\S]*GENERIC\|SYSTEM_MESSAGE/);
  assert.match(policy.validateAnalyzeJqExpression('["\\(.x)"]').error, /String interpolation/);
  assert.match(policy.validateAnalyzeJqExpression('["unterminated').error, /Unterminated string/);
  assert.match(policy.validateAnalyzeJqExpression('. # "comment').error, /Disallowed jq expression construct/);
  assert.match(fs.readFileSync(cliPath, "utf8"), /\["TIMEOUT",\s*"[^"]*select\(test\(\.\.\.\)\)[^"]*split\(\\"\\\\n\\"\)\[\] \| test\(\.\.\.\)[^"]*query/);
  if (anSmall.status === 0) {
    assert.ok(utf8Len(anSmall.stdout) <= 9200 && !anSmall.stdout.includes("SECRET_ARCH_THINK_TOK"));
    assert.equal(anOver.status, 0, anOver.stderr);
    assert.ok(utf8Len(anOver.stdout) <= 9200);
    const anOverJson = JSON.parse(anOver.stdout);
    assert.equal(anOverJson.clamped, true);
    assert.ok(anOverJson.shownItems >= 1 && anOverJson.shownItems < anOverJson.totalItems);
    assert.match(anOverJson.next, /^\.\[\d+:\]$/);
    assert.ok(anScalarOver.status === 1 && anScalarOver.stderr.includes("query --summary / step --field") && /Analytical output is [\d,]+ bytes \(hard limit 9,200 bytes\)/.test(anScalarOver.stderr));
  }

  // 8. Separation-readiness module boundary & rules/AGENTS.md lock
  const allowedImports = new Set(["./path-guards.mjs", "./access-policy.mjs", "./backoff.mjs", "../scripts/state-dir.mjs", "../scripts/provision-rtk.mjs"]);
  const srcLines = fs.readFileSync(path.join(rootDir, "lib", "transcript-core.mjs"), "utf8").split("\n");
  for (let i = 0; i < srcLines.length; i++) {
    if (!/^[ \t]*import\b/.test(srcLines[i])) continue;
    let stmt = srcLines[i];
    while (!stmt.includes(";") && i + 1 < srcLines.length) stmt += "\n" + srcLines[++i];
    const m = stmt.match(/\bfrom\s+["']([^"']+)["'];/);
    if (m) assert.ok(m[1].startsWith("node:") || allowedImports.has(m[1]), `Invariant 8: forbidden import ${m[1]}`);
  }
  const agents = fs.readFileSync(path.join(rootDir, "rules", "AGENTS.md"), "utf8").replace(/\r\n/g, "\n");
  assert.ok(utf8Len(agents) <= 3400 && !/[^\x09\x0a\x0d\x20-\x7e]/.test(agents) && !agents.includes("$"));
  assert.ok(agents.includes("query --id <id> --summary") && agents.includes("analyze <id> --jq"));
  assert.ok(agents.includes("--last-turns 1") && agents.includes("\\(...)") && agents.includes("// []"));
  assert.ok(agents.includes("maskedError") && agents.includes("skip `--help`") && agents.includes("Batch related steps") && agents.includes("unless piped"));
  assert.ok(agents.includes("if ID unknown") && agents.includes("range/errors/masked/tasks") && agents.includes("scans content+`tool_calls`") && /never re-fetch steps\/ranges/i.test(agents));
  const idxBoth = agents.indexOf("**Both sources:**"), idxDisc = agents.indexOf("**Discover (parallel):**"), idxDb = agents.indexOf("**DB-only fallback:**");
  assert.ok(idxBoth > 0 && idxBoth < idxDisc && idxDisc < idxDb && agents.includes("ACS first;") && agents.includes("stop once answered") && agents.includes("literal URI") && agents.includes("<=4 KB") && agents.includes("no skill load"));

  // 9. Skill reference wiki legibility, graph integrity, frontmatter lock, & live probe self-test
  const skillRoot = path.join(rootDir, "skills", "context-governance");
  const skillMdPath = path.join(skillRoot, "SKILL.md");
  const refsRoot = path.join(skillRoot, "references");
  assert.ok(fs.lstatSync(skillMdPath).isFile(), "Invariant 9: SKILL.md must be a regular non-symlink file");
  const skillMdRaw = fs.readFileSync(skillMdPath, "utf8").replace(/\r\n/g, "\n");
  assert.ok(utf8Len(skillMdRaw) <= 3200, `Invariant 9: SKILL.md exceeds 3,200 B (${utf8Len(skillMdRaw)} B)`);
  const fmMatch = skillMdRaw.match(/^---\n([\s\S]*?)\n---/);
  assert.ok(fmMatch, "Invariant 9: SKILL.md missing YAML frontmatter");
  const descMatch = fmMatch[1].match(/^description:\s*>-?\n((?:[ \t]+.*\n?)+)/m);
  assert.ok(descMatch, "Invariant 9: SKILL.md missing folded description");
  const foldedDesc = descMatch[1].split("\n").map((l) => l.trim()).filter(Boolean).join(" ");
  assert.ok(utf8Len(foldedDesc) <= 500, `Invariant 9: SKILL.md folded description exceeds 500 B (${utf8Len(foldedDesc)} B)`);
  assert.ok(!/[^\x09\x0a\x0d\x20-\x7e]/.test(foldedDesc), "Invariant 9: SKILL.md frontmatter description must stay plain ASCII");
  assert.match(foldedDesc, /Do NOT load for routine/i, "Invariant 9: SKILL.md description must exclude routine AGENTS.md tasks");

  const refFiles = [];
  const walkRefs = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      const lst = fs.lstatSync(full);
      assert.ok(!lst.isSymbolicLink(), `Invariant 9: symlink forbidden in references/: ${full}`);
      if (lst.isDirectory()) walkRefs(full);
      else {
        assert.ok(lst.isFile() && ent.name.endsWith(".md"), `Invariant 9: non-Markdown file in references/: ${full}`);
        refFiles.push(full);
      }
    }
  };
  walkRefs(refsRoot);
  assert.ok(refFiles.length >= 1, "Invariant 9: expected wiki reference pages under skills/context-governance/references/");

  const stripCodeFencesAndInlineSpans = (src) => {
    const outLines = [];
    let openFence = null;
    for (const line of src.split("\n")) {
      if (openFence) {
        const closeM = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
        if (closeM && closeM[1][0] === openFence.ch && closeM[1].length >= openFence.len) openFence = null;
        continue;
      }
      const openM = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (openM && (openM[1][0] !== "`" || !openM[2].includes("`"))) {
        openFence = { ch: openM[1][0], len: openM[1].length };
        continue;
      }
      // Strip multi-backtick inline spans cleanly without regex backtracking
      let cleaned = "";
      for (let i = 0; i < line.length; ) {
        if (line[i] === "`") {
          let endRun = i;
          while (endRun < line.length && line[endRun] === "`") endRun++;
          const runLen = endRun - i;
          let closeIdx = -1;
          for (let j = endRun; j < line.length; ) {
            if (line[j] === "`") {
              let k = j;
              while (k < line.length && line[k] === "`") k++;
              if (k - j === runLen) { closeIdx = k; break; }
              j = k;
            } else j++;
          }
          if (closeIdx !== -1) { i = closeIdx; continue; }
        }
        cleaned += line[i++];
      }
      outLines.push(cleaned);
    }
    return outLines.join("\n");
  };

  const extractRelLinks = (fileAbs, src) => {
    const stripped = stripCodeFencesAndInlineSpans(src);
    const resolved = [];
    const linkRe = /!?\[[^\]]*\]\(([^)]+)\)/g;
    let m;
    while ((m = linkRe.exec(stripped)) !== null) {
      const rawTarget = m[1].trim().split(/\s+/)[0];
      if (!rawTarget || /^(?:https?:|mailto:|#)/i.test(rawTarget)) continue;
      assert.ok(!rawTarget.includes("#"), `Invariant 9 (${path.basename(fileAbs)}): fragment anchor forbidden in relative wiki link: ${rawTarget}`);
      const targetAbs = path.resolve(path.dirname(fileAbs), rawTarget);
      assert.ok(targetAbs.startsWith(skillRoot + path.sep), `Invariant 9 (${path.basename(fileAbs)}): link escapes skill dir: ${rawTarget}`);
      assert.ok(fs.existsSync(targetAbs) && fs.lstatSync(targetAbs).isFile(), `Invariant 9 (${path.basename(fileAbs)}): broken or symlink wiki link: ${rawTarget}`);
      resolved.push(targetAbs);
    }
    return resolved;
  };

  const assertWikiPageHygiene = (fileAbs, rawText, { maxBytes, maxLines }) => {
    const label = path.relative(skillRoot, fileAbs);
    assert.ok(utf8Len(rawText) <= maxBytes, `Invariant 9 (${label}): ${utf8Len(rawText)} B exceeds ${maxBytes} B cap`);
    const lines = rawText.split("\n");
    assert.ok(lines.length <= maxLines, `Invariant 9 (${label}): ${lines.length} lines exceeds ${maxLines}-line cap`);
    assert.ok(!/[\u2013\u2014]/.test(rawText), `Invariant 9 (${label}): contains prose em/en dash`);
    const proseOnly = stripCodeFencesAndInlineSpans(rawText);
    assert.ok(!proseOnly.includes("$"), `Invariant 9 (${label}): contains raw '$' outside code spans/fences`);
    let openFence = null, para = [], bullet = [];
    const flushPara = () => {
      if (!para.length) return;
      const b = utf8Len(para.join("\n"));
      assert.ok(b <= 600, `Invariant 9 (${label}): prose paragraph is ${b} B (> 600 B cap)`);
      para = [];
    };
    const flushBullet = () => {
      if (!bullet.length) return;
      const b = utf8Len(bullet.join("\n"));
      assert.ok(b <= 600, `Invariant 9 (${label}): list item is ${b} B (> 600 B cap)`);
      bullet = [];
    };
    for (const line of lines) {
      if (openFence) {
        const closeM = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
        if (closeM && closeM[1][0] === openFence.ch && closeM[1].length >= openFence.len) openFence = null;
        continue;
      }
      const openM = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (openM && (openM[1][0] !== "`" || !openM[2].includes("`"))) {
        flushPara();
        flushBullet();
        openFence = { ch: openM[1][0], len: openM[1].length };
        continue;
      }
      if (!line.trim() || /^#/.test(line) || /^\|/.test(line) || /^---/.test(line)) {
        flushPara();
        flushBullet();
        continue;
      }
      if (/^ {0,3}(?:[-*+]|\d+\.)\s+/.test(line)) {
        flushPara();
        flushBullet();
        bullet.push(line);
        continue;
      }
      if (bullet.length) {
        bullet.push(line);
        continue;
      }
      para.push(line);
    }
    flushPara();
    flushBullet();
  };

  // Self-test wrapped list-item detection (> 600 B across continuation lines must throw)
  assert.throws(
    () => assertWikiPageHygiene(
      path.join(refsRoot, "_synthetic-wrapped.md"),
      `- ${"a".repeat(380)}\n  ${"b".repeat(380)}\n`,
      { maxBytes: 5120, maxLines: 150 }
    ),
    /list item is \d+ B \(> 600 B cap\)/,
    "Invariant 9: wrapped list item exceeding 600 B must be rejected"
  );

  assertWikiPageHygiene(skillMdPath, skillMdRaw, { maxBytes: 3200, maxLines: 100 });
  const skillDirectTargets = new Set(extractRelLinks(skillMdPath, skillMdRaw));
  const combinedWikiTextParts = [skillMdRaw];
  for (const refAbs of refFiles) {
    const text = fs.readFileSync(refAbs, "utf8").replace(/\r\n/g, "\n");
    assertWikiPageHygiene(refAbs, text, { maxBytes: 5120, maxLines: 150 });
    assert.ok(skillDirectTargets.has(refAbs), `Invariant 9: orphan or >1-hop wiki page not linked from SKILL.md: ${path.relative(skillRoot, refAbs)}`);
    const backLinks = new Set(extractRelLinks(refAbs, text));
    assert.ok(backLinks.has(skillMdPath), `Invariant 9: wiki page missing back-link to ../SKILL.md: ${path.relative(skillRoot, refAbs)}`);
    combinedWikiTextParts.push(text);
  }

  const fullWikiCorpus = combinedWikiTextParts.join("\n");
  for (const token of [
    "transcript list", "transcript health", "transcript read", "transcript query",
    "transcript step", "transcript analyze", "transcript export", "transcript access",
    "agy-context status", "agy-context setup", "agy-context uninstall", "agy-context restore-backups",
    "--user-export", "--sanitized", "[agy-transcript-access:", "AGY_RTK_MODE",
    "AGY_DISABLE_BENCHMARK_GUARD", "TimerCondition", "Pure Yield", "--jq64", "mode=ro", "compaction"
  ]) {
    assert.ok(fullWikiCorpus.includes(token), `Invariant 9: wiki missing required coverage token '${token}'`);
  }

  const probeMod = await import("./live-wiki-legibility-probe.mjs");
  assert.equal(probeMod.runSelfTest().ok, true, "Invariant 9: live-wiki-legibility-probe self-test failed");

  console.log(`✓ All 9 Transcript CLI & skill-wiki architecture invariants verified in ${Date.now() - t0}ms`);
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
