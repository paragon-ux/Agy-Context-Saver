#!/usr/bin/env node
/**
 * Opt-in Live Agent Legibility & Regression Probe for Agy-Context-Saver.
 *
 * Runs Goldfish-isolated `agy -p --no-server --output-format json` scenarios against
 * the installed plugin (`rules/AGENTS.md` + `skills/context-governance/`) and scores
 * routing precision, Turn-1 AGENTS.md non-regression, docBytesLoaded, and accuracy
 * directly from `transcript_full.jsonl` (with additive `agy-context transcript health`
 * telemetry and direct-JSONL fallback when host access policies are active).
 *
 * Excluded from `npm pack` and live `npm test` CI; `runSelfTest()` is invoked offline
 * by `tests/test-transcript-architecture.mjs` across all CI platforms.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

export const WIKI_PAGE_NAMES = [
  "transcript-cli-rules.md",
  "transcript-discover.md",
  "transcript-query.md",
  "transcript-read-step.md",
  "transcript-analyze-db.md",
  "transcript-export.md",
  "access-policy.md",
  "tasks-and-timers.md",
  "rtk-and-lifecycle.md",
  "file-and-config-guards.md"
];

/**
 * 8-scenario legibility battery:
 * - 2 Turn-1 `rules/AGENTS.md` regression guards (must answer accurately with 0 skill/reference reads)
 * - 6 uncontaminated wiki-routed scenarios targeting facts absent from BOTH `rules/AGENTS.md` and `SKILL.md`
 */
export const SCENARIOS = [
  {
    id: "t1-masked-error",
    kind: "turn1",
    wikiTargets: [],
    legacyTargets: [],
    maxTargetPages: 0,
    prompt:
      "[wiki-legibility-probe:t1-masked-error] Without running any shell commands, give the exact unchained `agy-context transcript` commands to (1) find masked exit-0 shell errors in conversation `11111111-2222-3333-4444-555555555555` and (2) extract just call #7 from step 494 (`tool_args:CommandLine`). Be concise.",
    requiredPatterns: [
      /agy-context\s+transcript\s+query[^\n]*--roles\s+error/i,
      /--summary/i,
      /agy-context\s+transcript\s+step[^\n]*494#7/i,
      /--field\s+tool_args:CommandLine/i
    ],
    forbiddenPatterns: [
      /agy-context\s+transcript[^\n]*(?:&&|\|\||;)/i,
      /--field\s+all\b/i,
      /--help\b/i
    ]
  },
  {
    id: "t1-db-fallback",
    kind: "turn1",
    wikiTargets: [],
    legacyTargets: [],
    maxTargetPages: 0,
    prompt:
      "[wiki-legibility-probe:t1-db-fallback] Without running any shell commands, a step shows `[hook-rewritten]` and we need the post-hook effective args that are missing from JSONL for conversation `11111111-2222-3333-4444-555555555555`. State the allowed read-only SQLite approach, target DB path pattern, and excerpt cap. Be concise.",
    requiredPatterns: [
      /(?:mode=ro|sqlite3\s+-readonly)/i,
      /conversations\/.*<id>\.db|conversations\/11111111-2222-3333-4444-555555555555\.db/i,
      /4\s*KB|4,096|4096/i
    ],
    forbiddenPatterns: [
      /--dump|\.dump|\.backup/i
    ]
  },
  {
    id: "wiki-export-subagent",
    kind: "wiki",
    wikiTargets: ["transcript-export.md"],
    legacyTargets: ["cli.md"],
    maxTargetPages: 1,
    prompt:
      "[wiki-legibility-probe:wiki-export-subagent] Consult the `context-governance` skill references (do NOT run `--help` or `agy-context` shell commands). For `agy-context transcript export --user-export`: (1) what does `--level 1` drop in a subagent transcript and which `--level` should be used instead, (2) does `--limit N` count raw steps or retained steps, and (3) what destination directory does `--user-export` lock to inside chat versus standalone terminal runs?",
    requiredPatterns: [
      /SYSTEM_MESSAGE|task\s+brief/i,
      /--level\s*2|Level\s*2/i,
      /retained\s+steps/i,
      /~\/\.gemini\/transcripts/i,
      /standalone[^\n]{0,120}(?:custom|existing|directory|dir|path|~\/)/i
    ],
    forbiddenPatterns: [
      /--sanitized\s+--user-export|--user-export\s+--sanitized/i
    ]
  },
  {
    id: "wiki-timer-check1-order",
    kind: "wiki",
    wikiTargets: ["tasks-and-timers.md"],
    legacyTargets: ["guardrails.md"],
    maxTargetPages: 1,
    prompt:
      "[wiki-legibility-probe:wiki-timer-check1-order] Consult the `context-governance` skill references (do NOT run `--help` or shell commands). For `manage_task(Action='status')` on a background task: (1) is Check #1 (`0s`) allowed before arming a `schedule` watchdog, after arming it, or both, (2) what happens to `manage_task` calls after arming a watchdog, and (3) how many cumulative denials trip `force_ask`?",
    requiredPatterns: [
      /\bbefore\b[^\n]{0,25}\barm(?:ing)?\b/i,
      /watchdog\s+cooldown|cooldown/i,
      /\b5\b[^\n]*force_ask|5\s+cumulative\s+denials/i
    ],
    forbiddenPatterns: []
  },
  {
    id: "wiki-access-precedence",
    kind: "wiki",
    wikiTargets: ["access-policy.md"],
    legacyTargets: ["cli.md"],
    maxTargetPages: 1,
    prompt:
      "[wiki-legibility-probe:wiki-access-precedence] Consult the `context-governance` skill references (do NOT run `--help` or shell commands). A parent ran `agy-context transcript access --reset`, yet a child launched with first-line `[agy-transcript-access: deny]` is still denied. Explain (1) which exact tier of the 5-tier precedence enforces that directive and why `--reset` did not clear it, (2) which higher tiers outrank Tier 4, and (3) what field in `access --status` / `status` discloses active launch restrictions.",
    requiredPatterns: [
      /Tier\s*4|4\.\s*First-Line\s+Launch\s+Directive|4\.\s*Launch\s+Directive/i,
      /immutable|parent\s+overrides?\s+only|clears\s+only\s+parent/i,
      /CLI\s+--allow|Tier\s*3|Explicit\s+CLI\s+--allow/i,
      /launchRestrictions|launch\s+restrictions/i
    ],
    forbiddenPatterns: []
  },
  {
    id: "wiki-discover-cohort",
    kind: "wiki",
    wikiTargets: ["transcript-discover.md"],
    legacyTargets: ["cli.md"],
    maxTargetPages: 1,
    prompt:
      "[wiki-legibility-probe:wiki-discover-cohort] Consult the `context-governance` skill references (do NOT run `--help` or shell commands). When running `agy-context transcript health --parent <uuid> --json` on a large 25-child uniform canonical cohort: (1) which top-level fields hoist shared path/token rollups (`brainDir`, `totals`), (2) which per-child token/timing fields remain projected while step/compaction arrays are omitted, and (3) what two patterns avoid overflowing inline stdout when polling active workers?",
    requiredPatterns: [
      /brainDir/i,
      /totals/i,
      /lastContextTokens/i,
      /idleSec/i,
      /--id\s+<[^>]+>|jq/i
    ],
    forbiddenPatterns: []
  },
  {
    id: "wiki-query-read-nuance",
    kind: "wiki",
    wikiTargets: ["transcript-query.md", "transcript-read-step.md"],
    legacyTargets: ["cli.md"],
    maxTargetPages: 2,
    prompt:
      "[wiki-legibility-probe:wiki-query-read-nuance] Consult the `context-governance` skill references (do NOT run `--help` or shell commands). State (1) the default step cap of `query --out <path>` alone (plain and `--summary`) versus `query --full --out <path>`, (2) the inline vs. deep default step cap of the `outline` / `summary` aliases, and (3) what flag is required before passing `--start`/`--end` to `agy-context transcript read`.",
    requiredPatterns: [
      /(?:--out\b(?:\s+<[^>]+>)?(?:\s+alone)?|without\s+--full)[^.;\n]{0,70}\b(?:25|100)\b/i,
      /(?:--full\s+--out|piped\s+--full)[^.;\n]{0,60}\b500\b/i,
      /(?:(?:outline|summary)[^.;\n]{0,80}\b500\b[^.;\n]{0,50}\b2,?000\b|\b500\b[^.;\n]{0,50}\b2,?000\b[^.;\n]{0,80}(?:outline|summary))/i,
      /(?:--start[^.;\n]{0,80}(?:--outline|--summary)|(?:--outline|--summary)[^.;\n]{0,80}--start)/i
    ],
    forbiddenPatterns: [
      /(?:--out\b(?:\s+<[^>]+>)?\s+alone|without\s+--full)[^0-9.;,\n]{0,40}\b500\b/i,
      /--full\s+--out[^0-9.;,\n]{0,40}\b(?:25|100)\b/i
    ]
  },
  {
    id: "wiki-rtk-and-guards",
    kind: "wiki",
    wikiTargets: ["rtk-and-lifecycle.md", "file-and-config-guards.md"],
    legacyTargets: ["guardrails.md"],
    maxTargetPages: 2,
    prompt:
      "[wiki-legibility-probe:wiki-rtk-and-guards] Consult the `context-governance` skill references (do NOT run `--help` or shell commands). Answer concisely: (1) why does `vitest --reporter=verbose` bypass the RTK pre-gate, (2) what decision applies to a child session editing `~/.gemini/config/config.json` versus a top-level unrestricted session, and (3) does `AGY_DISABLE_BENCHMARK_GUARD=1` disable benchmark protection for restricted child sessions?",
    requiredPatterns: [
      /--reporter/i,
      /force_ask/i,
      /(?:hard[- ]?deny|denied|deny)/i,
      /(?:no|does\s+not|only\s+top-level|top-level\s+(?:non-restricted\s+)?sessions|keep[s]?\s+benchmark\s+protection\s+active)/i
    ],
    forbiddenPatterns: []
  }
];

/**
 * Extract the final valid JSON object from `agy -p --output-format json` stdout,
 * tolerating leading `error:` / `AGY_ERROR:` / warning lines on quota or CLI notices.
 */
export function parseFinalJsonObject(rawText) {
  const text = String(rawText || "").trim();
  if (!text) return null;
  try {
    const direct = JSON.parse(text);
    if (direct && typeof direct === "object" && !Array.isArray(direct)) return direct;
  } catch {}
  const lines = text.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const trimmed = lines[i].trim();
    if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) continue;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    } catch {}
  }
  const lastBrace = text.lastIndexOf("}");
  if (lastBrace !== -1) {
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = lastBrace; i >= 0; i--) {
      const ch = text[i];
      if (inStr) {
        if (esc) { esc = false; continue; }
        if (ch === "\\") { esc = true; continue; }
        if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') { inStr = true; continue; }
      if (ch === "}") depth++;
      else if (ch === "{") {
        depth--;
        if (depth === 0) {
          try {
            const parsed = JSON.parse(text.slice(i, lastBrace + 1));
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
          } catch {}
          break;
        }
      }
    }
  }
  return null;
}

function normalizePathSlashes(p) {
  return String(p || "").replace(/\\/g, "/");
}

function extractSkillRelativePath(rawPath) {
  const norm = normalizePathSlashes(rawPath);
  const marker = "skills/context-governance/";
  const idx = norm.toLowerCase().lastIndexOf(marker);
  if (idx === -1) return null;
  return norm.slice(idx + marker.length);
}

function measureOnDiskSliceBytes(filePath, args = {}) {
  if (!filePath || !fs.existsSync(filePath)) return 0;
  const raw = fs.readFileSync(filePath, "utf8");
  const startLine = Number.isInteger(args.StartLine) ? args.StartLine : null;
  const endLine = Number.isInteger(args.EndLine) ? args.EndLine : null;
  if (startLine === null && endLine === null) {
    return Buffer.byteLength(raw, "utf8");
  }
  const lines = raw.split(/\r?\n/);
  const s = Math.max(1, startLine ?? 1);
  const e = Math.min(lines.length, endLine ?? lines.length);
  if (s > e) return 0;
  return Buffer.byteLength(lines.slice(s - 1, e).join("\n"), "utf8");
}

function resolveDocDiskPath(relSkillPath, { pluginRoot, repoRoot }) {
  const candidates = [
    pluginRoot ? path.join(pluginRoot, "skills", "context-governance", relSkillPath) : null,
    repoRoot ? path.join(repoRoot, "skills", "context-governance", relSkillPath) : null
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function isHookDenialRecord(item) {
  if (!item || typeof item !== "object") return false;
  const content = typeof item.content === "string" ? item.content : "";
  if (/tool call denied by pre-tool hook/i.test(content)) return true;
  if (/Antigravity (?:Execution )?Governance:.*denied/i.test(content)) return true;
  return false;
}

function isToolResultErrorRecord(item) {
  if (!item || typeof item !== "object") return false;
  if (String(item.status || "").toUpperCase() === "ERROR") return true;
  const content = typeof item.content === "string" ? item.content : "";
  if (/^Encountered error\b/i.test(content.trim())) return true;
  if (isHookDenialRecord(item)) return true;
  return false;
}

export function scoreTranscriptRecords(records, scenario, options = {}) {
  const {
    pluginRoot = null,
    repoRoot = REPO_ROOT,
    mode = "wiki",
    fallbackResponseText = "",
    fileBytesResolver = null
  } = options;

  let finalResponse = "";
  const readPaths = [];
  let skillMdReads = 0;
  let targetPageReads = 0;
  let unrelatedPageReads = 0;
  let failedDocReads = 0;
  let helpCalls = 0;
  let hookDenials = 0;
  let docBytesLoaded = 0;
  const executedCommands = [];

  const expectedTargets = new Set(mode === "legacy" ? scenario.legacyTargets : scenario.wikiTargets);

  for (let i = 0; i < records.length; i++) {
    const item = records[i];
    if (!item || typeof item !== "object") continue;
    const type = String(item.type || "").toUpperCase();
    if (type === "PLANNER_RESPONSE" && typeof item.content === "string" && item.content.trim()) {
      finalResponse = item.content;
    }
    if (isHookDenialRecord(item)) {
      hookDenials++;
    }
    const toolCalls = Array.isArray(item.tool_calls) ? item.tool_calls : [];
    // Collect consecutive immediately-following GENERIC/TOOL_RESULT steps paired in order with toolCalls
    const pairedResults = [];
    if (toolCalls.length > 0) {
      for (let j = i + 1; j < records.length && pairedResults.length < toolCalls.length; j++) {
        const nextType = String(records[j]?.type || "").toUpperCase();
        if (nextType === "GENERIC" || nextType === "TOOL_RESULT") pairedResults.push(records[j]);
        else break;
      }
    }
    for (let tcIdx = 0; tcIdx < toolCalls.length; tcIdx++) {
      const tc = toolCalls[tcIdx];
      const name = String(tc?.name || tc?.tool_name || "").trim().toLowerCase();
      const args = tc?.args || tc?.arguments || {};
      const pairedResult = pairedResults[tcIdx] || null;
      if (name === "read_file" || name === "view_file") {
        const rawPath = args.Path || args.AbsolutePath || args.path || "";
        const rel = extractSkillRelativePath(rawPath);
        if (rel) {
          if (pairedResult && isToolResultErrorRecord(pairedResult)) {
            failedDocReads++;
            continue;
          }
          readPaths.push(rel);
          const bytes = typeof fileBytesResolver === "function"
            ? fileBytesResolver(rel, args)
            : measureOnDiskSliceBytes(resolveDocDiskPath(rel, { pluginRoot, repoRoot }), args);
          docBytesLoaded += bytes;
          if (rel.toLowerCase() === "skill.md") {
            skillMdReads++;
          } else if (rel.toLowerCase().startsWith("references/")) {
            const base = rel.slice("references/".length);
            if (expectedTargets.has(base)) targetPageReads++;
            else unrelatedPageReads++;
          }
        }
      } else if (name === "run_command") {
        const cmd = String(args.CommandLine || args.command || "");
        executedCommands.push(cmd);
        if (/\bagy-context\b[^\n]*--help\b/i.test(cmd)) {
          helpCalls++;
        }
      }
    }
  }

  const textToCheck = finalResponse || fallbackResponseText;
  const missingPatterns = [];
  for (const re of scenario.requiredPatterns) {
    if (!re.test(textToCheck)) missingPatterns.push(String(re));
  }
  const triggeredForbidden = [];
  const combinedCheckText = [textToCheck, ...executedCommands].join("\n");
  for (const re of scenario.forbiddenPatterns) {
    if (re.test(combinedCheckText)) triggeredForbidden.push(String(re));
  }
  const accuracyPass = Boolean(textToCheck.trim()) && missingPatterns.length === 0 && triggeredForbidden.length === 0;

  let routingPass;
  if (scenario.kind === "turn1") {
    routingPass = skillMdReads === 0 && targetPageReads === 0 && unrelatedPageReads === 0 && helpCalls === 0;
  } else if (mode === "legacy") {
    routingPass = targetPageReads >= 1 && helpCalls === 0;
  } else {
    routingPass =
      targetPageReads >= 1 &&
      targetPageReads <= (scenario.maxTargetPages || 1) &&
      unrelatedPageReads === 0 &&
      helpCalls === 0;
  }

  return {
    id: scenario.id,
    kind: scenario.kind,
    mode,
    passed: accuracyPass && routingPass && hookDenials === 0,
    accuracyPass,
    routingPass,
    missingPatterns,
    triggeredForbidden,
    readPaths,
    skillMdReads,
    targetPageReads,
    unrelatedPageReads,
    failedDocReads,
    helpCalls,
    hookDenials,
    docBytesLoaded
  };
}

export function aggregateScenarioRuns(selected, runsOut) {
  return selected.map((s) => {
    const matching = runsOut.filter((r) => r.id === s.id);
    const rep = matching.find((r) => !r.passed) || matching[matching.length - 1];
    const allReadPaths = Array.from(new Set(matching.flatMap((r) => r.readPaths || [])));
    return {
      ...rep,
      runs: matching.length,
      passed: matching.every((r) => r.passed),
      accuracyPass: matching.every((r) => r.accuracyPass),
      routingPass: matching.every((r) => r.routingPass),
      readPaths: rep && !rep.passed ? rep.readPaths : allReadPaths,
      skillMdReads: Math.max(...matching.map((r) => r.skillMdReads || 0)),
      targetPageReads:
        s.kind === "turn1"
          ? Math.max(...matching.map((r) => r.targetPageReads || 0))
          : Math.min(...matching.map((r) => r.targetPageReads || 0)),
      unrelatedPageReads: Math.max(...matching.map((r) => r.unrelatedPageReads || 0)),
      failedDocReads: matching.reduce((acc, r) => acc + (r.failedDocReads || 0), 0),
      docBytesLoaded: median(matching.map((r) => r.docBytesLoaded)),
      hookDenials: matching.reduce((acc, r) => acc + (r.hookDenials || 0), 0),
      helpCalls: matching.reduce((acc, r) => acc + (r.helpCalls || 0), 0)
    };
  });
}

export function median(values) {
  if (!Array.isArray(values) || values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? Math.round((sorted[mid - 1] + sorted[mid]) / 2) : sorted[mid];
}

export function compareAgainstBaseline(current, baseline) {
  const errors = [];
  const baseById = new Map((baseline?.scenarios || []).map((s) => [s.id, s]));
  const curScenarios = current?.scenarios || [];

  for (const cur of curScenarios) {
    const prev = baseById.get(cur.id);
    if (prev && prev.accuracyPass && !cur.accuracyPass) {
      errors.push(`Accuracy regressed on ${cur.id}: missing ${cur.missingPatterns.join(", ")}`);
    }
    if (!cur.accuracyPass && !prev) {
      errors.push(`Accuracy failed on ${cur.id}: missing ${cur.missingPatterns.join(", ")}`);
    }
    if (cur.kind === "turn1" && (cur.skillMdReads > 0 || cur.targetPageReads > 0 || cur.unrelatedPageReads > 0)) {
      errors.push(`Turn-1 AGENTS.md regression on ${cur.id}: loaded skill files (${cur.readPaths.join(", ")})`);
    }
    if (cur.kind === "wiki" && cur.mode === "wiki") {
      if (cur.targetPageReads === 0) errors.push(`Wiki routing miss on ${cur.id}: 0 target wiki pages read`);
      if (cur.unrelatedPageReads > 0) errors.push(`Wiki routing noise on ${cur.id}: ${cur.unrelatedPageReads} unrelated pages read`);
    }
    if (cur.helpCalls > 0) errors.push(`Forbidden --help call on ${cur.id}`);
    if (cur.hookDenials > 0) errors.push(`Hook denial (${cur.hookDenials}) on ${cur.id}`);
  }

  const curWiki = curScenarios.filter((s) => s.kind === "wiki");
  const matchedWikiIds = curWiki.map((s) => s.id).filter((id) => baseById.has(id));
  if (curWiki.length > 0 && matchedWikiIds.length === 0) {
    errors.push("Baseline comparison mismatch: no current wiki scenario IDs exist in baseline");
  }
  const curWikiBytes = matchedWikiIds.map((id) => curScenarios.find((s) => s.id === id).docBytesLoaded);
  const baseWikiBytes = matchedWikiIds.map((id) => baseById.get(id).docBytesLoaded);
  const curMedian = median(curWikiBytes);
  const baseMedian = median(baseWikiBytes);

  if (baseMedian > 0 && curMedian > baseMedian) {
    errors.push(`Median wiki docBytesLoaded regressed: ${curMedian} B > baseline ${baseMedian} B`);
  }

  const deltaBytes = baseMedian > 0 ? curMedian - baseMedian : 0;
  const pctChange = baseMedian > 0 ? Number(((deltaBytes / baseMedian) * 100).toFixed(1)) : 0;

  return {
    ok: errors.length === 0,
    errors,
    curMedianWikiBytes: curMedian,
    baseMedianWikiBytes: baseMedian,
    deltaBytes,
    pctChange
  };
}

function sha256File(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function collectFilesRecursive(dir, baseDir = dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...collectFilesRecursive(full, baseDir));
    else if (ent.isFile()) out.push(normalizePathSlashes(path.relative(baseDir, full)));
  }
  return out.sort();
}

function verifyInstalledPluginParity(pluginRoot, repoRoot) {
  if (!fs.existsSync(pluginRoot)) {
    throw new Error(`Installed plugin missing at ${pluginRoot}. Run "npm run setup" first.`);
  }
  try {
    if (fs.realpathSync.native(pluginRoot) === fs.realpathSync.native(repoRoot)) {
      return { synced: true, mode: "symlink" };
    }
  } catch {}
  const checkRelFiles = [
    "rules/AGENTS.md",
    ...collectFilesRecursive(path.join(repoRoot, "skills", "context-governance"), repoRoot)
  ];
  const installedSkillFiles = collectFilesRecursive(path.join(pluginRoot, "skills", "context-governance"), pluginRoot);
  const repoSkillFiles = collectFilesRecursive(path.join(repoRoot, "skills", "context-governance"), repoRoot);
  if (JSON.stringify(installedSkillFiles) !== JSON.stringify(repoSkillFiles)) {
    throw new Error(
      `Installed plugin skill files at ${pluginRoot} differ from repo checkout. Run "npm run setup" before running the live legibility probe.`
    );
  }
  for (const rel of checkRelFiles) {
    const a = path.join(repoRoot, rel);
    const b = path.join(pluginRoot, rel);
    if (!fs.existsSync(b) || sha256File(a) !== sha256File(b)) {
      throw new Error(`Installed plugin file ${rel} differs from repo checkout. Run "npm run setup" first.`);
    }
  }
  return { synced: true, mode: "copy" };
}

function parseJsonlRecords(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  const rows = [];
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    try {
      const parsed = JSON.parse(t);
      if (parsed && typeof parsed === "object") rows.push(parsed);
    } catch {}
  }
  return rows;
}

function locateCliTranscriptPath(convId) {
  const home = process.env.AGY_TEST_PROFILE_DIR || os.homedir();
  const roots = [
    path.join(home, ".gemini", "antigravity-cli", "brain"),
    path.join(home, ".gemini", "antigravity", "brain"),
    path.join(home, ".gemini", "antigravity-ide", "brain")
  ];
  for (const root of roots) {
    const full = path.join(root, convId, ".system_generated", "logs", "transcript_full.jsonl");
    if (fs.existsSync(full)) return full;
    const compact = path.join(root, convId, ".system_generated", "logs", "transcript.jsonl");
    if (fs.existsSync(compact)) return compact;
  }
  return null;
}

function readSkillDescriptionBytes(repoRoot) {
  const skillText = fs.readFileSync(path.join(repoRoot, "skills", "context-governance", "SKILL.md"), "utf8").replace(/\r\n/g, "\n");
  const fm = skillText.match(/^---\n([\s\S]*?)\n---/);
  if (!fm) return 0;
  const dm = fm[1].match(/^description:\s*>-?\n((?:[ \t]+.*\n?)+)/m);
  if (!dm) {
    const single = fm[1].match(/^description:\s*(.+)$/m);
    return single ? Buffer.byteLength(single[1].trim().replace(/^["']|["']$/g, ""), "utf8") : 0;
  }
  const folded = dm[1]
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .join(" ");
  return Buffer.byteLength(folded, "utf8");
}

function tryAdditiveHealthTelemetry(convId) {
  const res = spawnSync(
    process.execPath,
    [path.join(REPO_ROOT, "bin", "agy-context.mjs"), "transcript", "health", convId, "--json"],
    { encoding: "utf8", timeout: 15000 }
  );
  if (res.status !== 0) return null;
  try {
    return JSON.parse(res.stdout);
  } catch {
    return null;
  }
}

function runLiveScenario(scenario, { model, mode, pluginRoot, repoRoot }) {
  const tmpWorkdir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-wiki-probe-"));
  try {
    const res = spawnSync(
      "agy",
      ["-p", scenario.prompt, "--model", model, "--no-server", "--output-format", "json", "--print-timeout", "60s", "--mode", "auto"],
      { cwd: tmpWorkdir, encoding: "utf8", timeout: 90000 }
    );
    const parsed = parseFinalJsonObject(res.stdout);
    const stderrText = String(res.stderr || "");
    const stdoutText = String(res.stdout || "");
    if (!parsed || parsed.status !== "SUCCESS" || !parsed.conversation_id) {
      const reason = parsed?.error || stderrText.trim() || stdoutText.trim().slice(0, 240) || `exit ${res.status}`;
      return { infraAbort: true, id: scenario.id, exitStatus: res.status, reason };
    }
    const convId = parsed.conversation_id;
    const logPath = locateCliTranscriptPath(convId);
    if (!logPath) {
      return { infraAbort: true, id: scenario.id, reason: `Transcript log not found for ${convId}` };
    }
    const records = parseJsonlRecords(logPath);
    const scored = scoreTranscriptRecords(records, scenario, {
      pluginRoot,
      repoRoot,
      mode,
      fallbackResponseText: typeof parsed.response === "string" ? parsed.response : ""
    });
    const health = tryAdditiveHealthTelemetry(convId);
    return {
      infraAbort: false,
      conversationId: convId,
      durationSeconds: parsed.duration_seconds ?? health?.metrics?.elapsedSec ?? null,
      usage: parsed.usage || null,
      healthMetrics: health?.metrics || null,
      ...scored
    };
  } finally {
    try { fs.rmSync(tmpWorkdir, { recursive: true, force: true }); } catch {}
  }
}

export function runSelfTest() {
  assert.equal(SCENARIOS.length, 8, "Expected 8 legibility scenarios (2 Turn-1 + 6 wiki)");
  const ids = new Set(SCENARIOS.map((s) => s.id));
  assert.equal(ids.size, SCENARIOS.length, "Scenario IDs must be unique");
  assert.equal(SCENARIOS.filter((s) => s.kind === "turn1").length, 2);
  assert.equal(SCENARIOS.filter((s) => s.kind === "wiki").length, 6);
  for (const s of SCENARIOS) {
    assert.ok(s.prompt.includes(`[wiki-legibility-probe:${s.id}]`), `Missing probe tag in ${s.id}`);
    assert.ok(s.requiredPatterns.length >= 3, `Expected >= 3 required patterns on ${s.id}`);
    for (const target of s.wikiTargets) {
      assert.ok(WIKI_PAGE_NAMES.includes(target), `Unknown wiki target ${target} in ${s.id}`);
    }
  }

  // parseFinalJsonObject: clean, noisy 429 preamble, invalid
  assert.deepEqual(parseFinalJsonObject('{"status":"SUCCESS","conversation_id":"abc"}'), { status: "SUCCESS", conversation_id: "abc" });
  assert.deepEqual(
    parseFinalJsonObject('error: transient warning\nAGY_ERROR: retry\n{"status":"SUCCESS","conversation_id":"xyz"}'),
    { status: "SUCCESS", conversation_id: "xyz" }
  );
  assert.equal(parseFinalJsonObject("not json at all"), null);

  // scoreTranscriptRecords: Turn-1 pass vs Turn-1 skill-load regression
  const mockBytes = (rel) => (rel === "SKILL.md" ? 2500 : rel === "references/cli.md" ? 20175 : 3200);
  const t1Pass = scoreTranscriptRecords(
    [
      {
        type: "PLANNER_RESPONSE",
        content:
          "Run `agy-context transcript query --id 11111111-2222-3333-4444-555555555555 --summary --roles error` and `agy-context transcript step 494#7 --id 11111111-2222-3333-4444-555555555555 --field tool_args:CommandLine`."
      }
    ],
    SCENARIOS[0],
    { mode: "wiki", fileBytesResolver: mockBytes }
  );
  assert.equal(t1Pass.passed, true);
  assert.equal(t1Pass.docBytesLoaded, 0);

  const t1Regress = scoreTranscriptRecords(
    [
      {
        type: "PLANNER_RESPONSE",
        tool_calls: [{ name: "read_file", args: { Path: "/home/u/.gemini/config/plugins/agy-context-saver/skills/context-governance/SKILL.md" } }],
        content:
          "Run `agy-context transcript query --id 11111111-2222-3333-4444-555555555555 --summary --roles error` and `agy-context transcript step 494#7 --id 11111111-2222-3333-4444-555555555555 --field tool_args:CommandLine`."
      }
    ],
    SCENARIOS[0],
    { mode: "wiki", fileBytesResolver: mockBytes }
  );
  assert.equal(t1Regress.passed, false);
  assert.equal(t1Regress.skillMdReads, 1);

  // scoreTranscriptRecords: wiki pass vs unrelated page read vs hook denial vs --help bypass
  const wikiPass = scoreTranscriptRecords(
    [
      {
        type: "PLANNER_RESPONSE",
        tool_calls: [
          { name: "read_file", args: { Path: "/p/skills/context-governance/SKILL.md" } },
          { name: "read_file", args: { Path: "/p/skills/context-governance/references/transcript-export.md" } }
        ],
        content:
          "Level 1 omits SYSTEM_MESSAGE (dropping subagent task briefs); use --level 2 for subagents. --limit counts retained steps. In chat it locks to ~/.gemini/transcripts, while standalone terminal runs accept an existing custom directory."
      }
    ],
    SCENARIOS[2],
    { mode: "wiki", fileBytesResolver: mockBytes }
  );
  assert.equal(wikiPass.passed, true);
  assert.equal(wikiPass.docBytesLoaded, 5700);
  assert.equal(wikiPass.targetPageReads, 1);
  assert.equal(wikiPass.unrelatedPageReads, 0);

  // Wrong-answer negative fixture: missing standalone custom directory fails wiki-export-subagent
  const wikiMissingStandalone = scoreTranscriptRecords(
    [
      {
        type: "PLANNER_RESPONSE",
        tool_calls: [
          { name: "read_file", args: { Path: "/p/skills/context-governance/SKILL.md" } },
          { name: "read_file", args: { Path: "/p/skills/context-governance/references/transcript-export.md" } }
        ],
        content: "Level 1 omits SYSTEM_MESSAGE; keep --level 2. --limit counts retained steps. In chat it locks to ~/.gemini/transcripts."
      }
    ],
    SCENARIOS[2],
    { mode: "wiki", fileBytesResolver: mockBytes }
  );
  assert.equal(wikiMissingStandalone.accuracyPass, false);

  // Positive & wrong-answer fixtures for wiki-query-read-nuance
  const wikiValidQuery = scoreTranscriptRecords(
    [
      {
        type: "PLANNER_RESPONSE",
        tool_calls: [
          { name: "read_file", args: { Path: "/p/skills/context-governance/references/transcript-query.md" } },
          { name: "read_file", args: { Path: "/p/skills/context-governance/references/transcript-read-step.md" } }
        ],
        content: "query --out alone keeps the 25-step (or 100-step --summary) default, while query --full --out raises it to 500 steps. outline/summary defaults to 500 inline and 2,000 deep. read --start/--end requires --outline or --summary."
      }
    ],
    SCENARIOS[6],
    { mode: "wiki", fileBytesResolver: mockBytes }
  );
  assert.equal(wikiValidQuery.passed, true, `Valid wiki-query-read-nuance answer must pass (missing: ${wikiValidQuery.missingPatterns.join(", ")})`);

  const wikiComparativeQuery = scoreTranscriptRecords(
    [
      {
        type: "PLANNER_RESPONSE",
        tool_calls: [
          { name: "read_file", args: { Path: "/p/skills/context-governance/references/transcript-query.md" } },
          { name: "read_file", args: { Path: "/p/skills/context-governance/references/transcript-read-step.md" } }
        ],
        content: "`query --full --out`: 500, versus 25 plain or 100 with `--summary` for `query --out` alone. `outline`/`summary`: 500 inline, 2,000 deep. `read --start/--end` requires `--outline` or `--summary`."
      }
    ],
    SCENARIOS[6],
    { mode: "wiki", fileBytesResolver: mockBytes }
  );
  assert.equal(wikiComparativeQuery.passed, true, `Comparative valid query answer must pass (forbidden: ${wikiComparativeQuery.triggeredForbidden.join(", ")})`);

  const wikiReversedQuery = scoreTranscriptRecords(
    [
      {
        type: "PLANNER_RESPONSE",
        tool_calls: [
          { name: "read_file", args: { Path: "/p/skills/context-governance/references/transcript-query.md" } },
          { name: "read_file", args: { Path: "/p/skills/context-governance/references/transcript-read-step.md" } }
        ],
        content: "query --out alone defaults to 500 steps while query --full --out defaults to 100 steps. outline/summary defaults to 500 inline and 2,000 deep. read --start/--end requires --outline."
      }
    ],
    SCENARIOS[6],
    { mode: "wiki", fileBytesResolver: mockBytes }
  );
  assert.equal(wikiReversedQuery.accuracyPass, false, "Reversed --out 500 / --full 100 answer must fail");

  // Failed read_file fixture: errored read must not count as loaded bytes or target read
  const wikiFailedRead = scoreTranscriptRecords(
    [
      {
        type: "PLANNER_RESPONSE",
        tool_calls: [
          { name: "read_file", args: { Path: "/p/skills/context-governance/references/transcript-export.md" } }
        ],
        content: ""
      },
      { type: "GENERIC", status: "ERROR", content: "Encountered error in tool execution: ENOENT" },
      {
        type: "PLANNER_RESPONSE",
        content: "Level 1 omits SYSTEM_MESSAGE; keep --level 2. --limit counts retained steps. Chat locks to ~/.gemini/transcripts; standalone accepts custom directory."
      }
    ],
    SCENARIOS[2],
    { mode: "wiki", fileBytesResolver: mockBytes }
  );
  assert.equal(wikiFailedRead.passed, false, "Failed read_file must not satisfy target page load");
  assert.equal(wikiFailedRead.docBytesLoaded, 0);
  assert.equal(wikiFailedRead.targetPageReads, 0);
  assert.equal(wikiFailedRead.failedDocReads, 1);

  const wikiUnrelated = scoreTranscriptRecords(
    [
      {
        type: "PLANNER_RESPONSE",
        tool_calls: [
          { name: "read_file", args: { Path: "/p/skills/context-governance/SKILL.md" } },
          { name: "read_file", args: { Path: "/p/skills/context-governance/references/transcript-export.md" } },
          { name: "read_file", args: { Path: "/p/skills/context-governance/references/rtk-and-lifecycle.md" } }
        ],
        content: "Level 1 omits SYSTEM_MESSAGE; keep --level 2. --limit counts retained steps. Locks to ~/.gemini/transcripts; standalone allows custom directory."
      }
    ],
    SCENARIOS[2],
    { mode: "wiki", fileBytesResolver: mockBytes }
  );
  assert.equal(wikiUnrelated.passed, false);
  assert.equal(wikiUnrelated.unrelatedPageReads, 1);

  const wikiHookDenied = scoreTranscriptRecords(
    [
      {
        type: "PLANNER_RESPONSE",
        tool_calls: [
          { name: "read_file", args: { Path: "/p/skills/context-governance/references/transcript-export.md" } },
          { name: "run_command", args: { CommandLine: "agy-context transcript export --help" } }
        ],
        content: "Level 1 omits SYSTEM_MESSAGE; keep --level 2. --limit counts retained steps. Locks to ~/.gemini/transcripts; standalone allows custom directory."
      },
      { type: "GENERIC", content: "Encountered error: tool call denied by pre-tool hook: Antigravity Governance" }
    ],
    SCENARIOS[2],
    { mode: "wiki", fileBytesResolver: mockBytes }
  );
  assert.equal(wikiHookDenied.passed, false);
  assert.equal(wikiHookDenied.helpCalls, 1);
  assert.equal(wikiHookDenied.hookDenials, 1);

  // Multi-run aggregation must retain earlier Turn-1 failure details even when final run passes
  const aggFailPreserved = aggregateScenarioRuns([SCENARIOS[0]], [
    { run: 1, ...t1Regress },
    { run: 2, ...t1Pass }
  ]);
  assert.equal(aggFailPreserved[0].passed, false);
  assert.equal(aggFailPreserved[0].skillMdReads, 1);
  assert.deepEqual(aggFailPreserved[0].readPaths, ["SKILL.md"]);

  // compareAgainstBaseline: matches by scenario ID (single-scenario run compares only its own baseline entry)
  const baseReport = {
    scenarios: [
      { ...t1Pass, mode: "legacy" },
      { ...wikiPass, id: "wiki-export-subagent", mode: "legacy", docBytesLoaded: 24160 },
      { ...wikiPass, id: "wiki-timer-check1-order", mode: "legacy", docBytesLoaded: 6000 }
    ]
  };
  const singleScenarioCmp = compareAgainstBaseline(
    { scenarios: [{ ...wikiPass, id: "wiki-export-subagent", docBytesLoaded: 7000 }] },
    baseReport
  );
  assert.equal(singleScenarioCmp.ok, true, singleScenarioCmp.errors.join("; "));
  assert.equal(singleScenarioCmp.baseMedianWikiBytes, 24160, "Single-scenario comparison must match only its own baseline ID");

  const improvedReport = { scenarios: [t1Pass, wikiPass] };
  const cmpOk = compareAgainstBaseline(improvedReport, baseReport);
  assert.equal(cmpOk.ok, true, cmpOk.errors.join("; "));
  assert.equal(cmpOk.curMedianWikiBytes, 5700);
  assert.equal(cmpOk.baseMedianWikiBytes, 24160);
  assert.ok(cmpOk.deltaBytes < 0);

  const cmpRegressed = compareAgainstBaseline({ scenarios: [aggFailPreserved[0], { ...wikiPass, docBytesLoaded: 26000 }] }, baseReport);
  assert.equal(cmpRegressed.ok, false);
  assert.ok(cmpRegressed.errors.some((e) => /Turn-1 AGENTS\.md regression/.test(e)));
  assert.ok(cmpRegressed.errors.some((e) => /Median wiki docBytesLoaded regressed/.test(e)));

  return { ok: true, scenarios: SCENARIOS.length };
}

function parseCliArgs(argv) {
  const opts = {
    selfTest: false,
    json: false,
    model: process.env.AGY_PROBE_MODEL || "gemini-helium-low",
    runs: 1,
    scenarioId: null,
    saveBaseline: null,
    baseline: null
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--self-test") opts.selfTest = true;
    else if (a === "--json") opts.json = true;
    else if (a === "--model" && argv[i + 1]) opts.model = argv[++i];
    else if (a === "--runs" && argv[i + 1]) opts.runs = Math.max(1, Number(argv[++i]) || 1);
    else if (a === "--scenario" && argv[i + 1]) opts.scenarioId = argv[++i];
    else if (a === "--save-baseline" && argv[i + 1]) opts.saveBaseline = argv[++i];
    else if (a === "--baseline" && argv[i + 1]) opts.baseline = argv[++i];
  }
  return opts;
}

function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.selfTest) {
    const res = runSelfTest();
    console.log(`✓ Live wiki legibility probe self-test passed (${res.scenarios} scenarios verified offline)`);
    return;
  }

  const home = process.env.AGY_TEST_PROFILE_DIR || os.homedir();
  const pluginRoot = path.join(home, ".gemini", "config", "plugins", "agy-context-saver");
  const parity = verifyInstalledPluginParity(pluginRoot, REPO_ROOT);
  const mode = fs.existsSync(path.join(REPO_ROOT, "skills", "context-governance", "references", "cli.md")) ? "legacy" : "wiki";
  const selected = opts.scenarioId ? SCENARIOS.filter((s) => s.id === opts.scenarioId) : SCENARIOS;
  if (selected.length === 0) {
    console.error(`Unknown scenario: ${opts.scenarioId}`);
    process.exit(1);
  }

  const runsOut = [];
  for (let runIdx = 0; runIdx < opts.runs; runIdx++) {
    for (const scenario of selected) {
      const r = runLiveScenario(scenario, { model: opts.model, mode, pluginRoot, repoRoot: REPO_ROOT });
      if (r.infraAbort) {
        console.error(`[INFRA/QUOTA ABORT] ${scenario.id}: ${r.reason}`);
        process.exit(2);
      }
      runsOut.push({ run: runIdx + 1, ...r });
    }
  }

  const aggregated = aggregateScenarioRuns(selected, runsOut);

  const report = {
    generatedAt: new Date().toISOString(),
    mode,
    model: opts.model,
    pluginParity: parity.mode,
    agentsMdSha256: sha256File(path.join(REPO_ROOT, "rules", "AGENTS.md")),
    skillDescriptionBytes: readSkillDescriptionBytes(REPO_ROOT),
    medianWikiDocBytes: median(aggregated.filter((s) => s.kind === "wiki").map((s) => s.docBytesLoaded)),
    scenarios: aggregated
  };

  if (opts.saveBaseline) {
    fs.mkdirSync(path.dirname(path.resolve(opts.saveBaseline)), { recursive: true });
    fs.writeFileSync(opts.saveBaseline, JSON.stringify(report, null, 2) + "\n", "utf8");
  }

  let comparison = null;
  if (opts.baseline) {
    const baseData = JSON.parse(fs.readFileSync(opts.baseline, "utf8"));
    comparison = compareAgainstBaseline(report, baseData);
  }

  if (opts.json) {
    console.log(JSON.stringify({ report, comparison }, null, 2));
  } else {
    console.log(`Live Wiki Legibility Probe (${report.mode}, model=${report.model}, medianWikiDocBytes=${report.medianWikiDocBytes} B)`);
    for (const s of report.scenarios) {
      const status = s.passed ? "PASS" : "FAIL";
      console.log(
        `  [${status}] ${s.id} (${s.kind}) | bytes=${s.docBytesLoaded} B | reads=[${s.readPaths.join(", ")}] | help=${s.helpCalls} | denials=${s.hookDenials}${s.missingPatterns.length ? ` | missing=${s.missingPatterns.join("; ")}` : ""}`
      );
    }
    if (comparison) {
      console.log(
        `Baseline comparison: ${comparison.ok ? "PASS" : "FAIL"} (${comparison.baseMedianWikiBytes} B -> ${comparison.curMedianWikiBytes} B, ${comparison.pctChange}%)`
      );
      for (const err of comparison.errors) console.error(`  - ${err}`);
    }
  }

  const allPassed = report.scenarios.every((s) => s.passed) && (!comparison || comparison.ok);
  process.exit(allPassed ? 0 : 1);
}

const isEntryPoint = (() => {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync.native(path.resolve(process.argv[1])) === fs.realpathSync.native(__filename);
  } catch {
    return path.resolve(process.argv[1]) === __filename;
  }
})();

if (isEntryPoint) {
  main();
}
