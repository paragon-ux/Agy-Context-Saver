#!/usr/bin/env node

/**
 * Agy-Context-Saver CLI (v3.1.0)
 *
 * Local-first CLI for Visual Context Packing, streaming transcript inspection,
 * forensic querying, context health diagnostics, and lifecycle management.
 */

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  extractConvId,
  getBrainDirs,
  getProfileHomeDir,
  hasUncOrDevicePrefix,
  isContainedInAnyBrainDir,
  isContainedInDir,
  isProtectedVisualTargetPath,
  isSafeSelfOnlyOutPath,
  openRegularFile,
  readBoundedFile,
  realOrNull,
  resolveRealOrAncestorPath,
  validateSafeExportOutPath
} from "../lib/path-guards.mjs";
import { formatPxOffSource, resolveAgyPxModeWithSource, writePersistedPxMode } from "../scripts/state-dir.mjs";
import {
  PX_MAX_FILE_BYTES,
  PX_MAX_PAGES_HARD,
  PX_MAX_TOTAL_SOURCE_BYTES,
  classifyPackFile,
  clampFactsheetForJson,
  formatVisualPackSummary,
  isSkippablePackPath,
  loadSpleenAtlas,
  packEntriesToVisual,
  readLastModelFromTranscript
} from "../lib/px-core.mjs";
import {
  consumeTranscriptAccessGrant,
  evaluateCallerTranscriptAccessFromLineage,
  manageTranscriptAccessPolicy,
  resolveCallerEnvId,
  parseAnalyzeArgs
} from "../lib/access-policy.mjs";
import {
  readTranscript,
  queryTranscript,
  getStepDetail,
  analyzeTranscript,
  checkContextHealth,
  listTranscriptConversations,
  exportSanitizedTranscript,
  exportReadableTranscriptToDir,
  INLINE_SAFE_CHARS,
  ANALYZE_RECORD_KEYS,
  MAX_BOUNDED_READ_STEPS,
  MAX_DEEP_OUTPUT_CHARS,
  utf8SliceToBytes
} from "../lib/transcript-core.mjs";
import {
  assertSupportedNodeVersion,
  runInstall,
  runUninstall,
  runStatus,
  runRestoreBackups
} from "../scripts/install-register.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const pkgPath = path.resolve(__dirname, "../package.json");
const STRICT_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

process.stdout.on("error", (err) => {
  if (err?.code === "EPIPE" || (err?.code === "ENOTCONN" && err.syscall === "write")) process.exit(0);
  throw err;
});

function getVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8"));
    return pkg.version || "3.1.0";
  } catch {
    return "3.1.0";
  }
}

function printHelp() {
  const version = getVersion();
  console.log(`Agy-Context-Saver CLI (v${version})

Usage:
  agy-context <command> [options]

Transcript Commands:
  transcript read [id]         Stream recent turns in Markdown/JSON (--last-turns, --offset)
  transcript query [pat] [id]  Search turns and tool calls (grep, search, find, tools)
  transcript step <N|N..M>     Retrieve full-log fields/slices (--field, --head <N>, --tail <N>)
  transcript analyze <id>      Filter, project, count, or join one authorized transcript
  transcript health [id]       Audit turns, tokens, timing, compactions, errors, RTK, polling (stats)
  transcript list [pat]        Discover/search sessions (--top-level, --query, --lineage; alias: ls)
  transcript export [id]       Export index (--sanitized), PNGs (--visual), or .md (--user-export)
  transcript access            Manage child transcript access policy (alias: policy)

Visual Pack Command:
  pack [paths...]              Render code/diffs (>=64 KiB auto / >=24 KiB CLI) to PNGs + factsheet

Lifecycle Commands:
  status [--json]              Audit plugin, hook, shims, RTK, Visual Pack, and access policy
  setup [--check]              Install or sync plugin, hooks, shims, and RTK
  uninstall                    Remove plugin, hooks, shims, and px cache (--restore-backups)
  restore-backups              Restore pre-install .bak configuration files
  --help | -h | --version | -v Show help or CLI version

Examples:
  agy-context status
  agy-context pack lib/ --include '*.mjs'
  agy-context transcript health
  agy-context transcript read --last-turns 3
  agy-context transcript query "error" --summary

Run 'agy-context <command> --help' or 'agy-context transcript <subcommand> --help' for flags.
`);
}

const COMMON_DEEP_OPTS = [
  "  --max-chars <N>        UTF-8 budget (<=9,200 B inline; <=524,288 B with --out or piped --full)",
  "  --out, --output <path> Write output to a safe .md/.json/.txt file",
  "  --full                 Raise ceiling to 512 KB (piped or --out; TTY stdout caps at 9,200 B)",
  "  --file <path>          Explicit transcript .jsonl path inside Antigravity brain roots",
  "  --json                 Emit structured JSON output (omit for compact Markdown)",
  "",
  "Start with inline 'query --summary' (no --full) for overviews, 'analyze --jq' for counts/joins,",
  "and 'step --field' (--head/--tail/--line-start) for payloads; avoid bare --full (spills >10 KiB).",
  "Pipes see only emitted stdout, and '| rg' can hide clamp footers; verify counts and nextCursor",
  "bounds, and expand only missing ranges."
];

const HELP_ALIASES = {
  outline: "query", summary: "query",
  grep: "query", search: "query", find: "query", tools: "query",
  stats: "health", info: "health",
  ls: "list", dump: "export", policy: "access", install: "setup"
};

const SUBCOMMAND_HELP = {
  transcript: {
    title: "transcript",
    usage: "agy-context transcript <subcommand> [options]",
    section: "Subcommands:",
    body: [
      "  read [id]            Recent turns (--last-turns, --offset, --limit; 9.2 KB inline default)",
      "  query [pat] [id]     Search/timeline (--summary gives (NL) + [L#] matches, --roles, --start/--end)",
      "  step <N|N#C|N..M>    9.2 KB inline step (full log; --field content|tool_calls|tool_args:<Key>|all,",
      "                       --call <C>, --head/--tail/--line-start/--line-end; omit bare --full)",
      "  analyze <id>         Local jq counts/joins (--jq/--jq64; array >9.2 KB clamps to .[K:], no pipes)",
      "                       keys: fileOrdinal,step_index,type,status,created_at,model,exit_code,",
      "                       input_tokens,output_tokens,cache_read_tokens,content,tool_calls,",
      "                       truncated_fields,upstreamTruncated,hookRewritten,detectedError,maskedError,",
      "                       compactionKind",
      "  health [id]          Turns, tokens, timing, compactions (auto/manual), errors/masked/tasks, RTK,",
      "                       polling, and uniform cohort brainDir hoisting (aliases: stats, info)",
      "  list [pat]           Search/list sessions (--id-prefix, --top-level, --query, --lineage)",
      "  export [id]          Export index (--sanitized), PNGs (--visual), or .md (--user-export)",
      "  access               View or update child transcript access policy (alias: policy)"
    ],
    examples: [
      "agy-context transcript query --id <uuid> --summary --start 0 --end 100",
      "agy-context transcript query \"ERR:|denied\" --id <uuid> --summary",
      "agy-context transcript analyze current --jq 'length'"
    ],
    footer: "Default 9.2 KB inline; omit bare --full. Run 'agy-context transcript <subcommand> --help' for all."
  },
  read: {
    title: "transcript read",
    usage: "agy-context transcript read [<id>] [options]",
    body: [
      "  --id <uuid>            Conversation UUID (or pass as first positional argument)",
      "  --mode <compact|full>  Read transcript.jsonl (default) or transcript_full.jsonl",
      "  --last-turns <N>       Trailing turns to show (default: 3; aliases: --last, --tail)",
      "  --offset <N>           0-indexed forward step offset for pagination",
      "  --limit <N>            Page size (50 default, 200 max); outline: 500 or 2000 with piped --full/--out",
      "  --outline, --summary   Delegate to 1-line-per-step outline (accepts --start, --end)",
      "  --full-args            Show untruncated tool arguments in outline mode",
      "  --include-thinking     Include model thinking blocks in targeted ranges",
      ...COMMON_DEEP_OPTS
    ],
    examples: ["agy-context transcript read --last-turns 3", "agy-context transcript read --outline --start 0 --end 50"],
    footer: "Prefer inline 'query --summary' (no --full) over 'read --outline --full' to avoid >10 KiB spills."
  },
  query: {
    title: "transcript query (grep, search, find, tools, outline, summary)",
    usage: "agy-context transcript query [<pattern>] [<id>] [options]",
    body: [
      "  --query <regex>        Case-insensitive regex or substring pattern (or positional #1)",
      "  --id <uuid>            Conversation UUID (or positional #2)",
      "  --roles <csv>          Filter: user,assistant,subagent,tool,system,generic,checkpoint,error,all",
      "  --mode <mode>          auto (default), compact, or full",
      "  --start <N> / --end <N> Inclusive step_index bounds",
      "  --last-turns <N>       Restrict search to last N turns (aliases: --last, --tail)",
      "  --limit <N>            Maximum matching steps to return",
      "  --summary, --outline   1-line bullets; with <pattern>, shows (NL) + [L#] (+K more: L#...)",
      "  --include-tools        Search and display tool call names and arguments",
      "  --full-args            Print full tool call arguments",
      "  --field <spec>         content|thinking|tool_calls|tool_args|tool_args:<Key>|all (verbose)",
      "  --include-thinking     Search and include model thinking blocks",
      ...COMMON_DEEP_OPTS
    ],
    examples: [
      "agy-context transcript query --id <uuid> --roles error --summary",
      'agy-context transcript tools "run_command" --id <uuid> --field tool_args:CommandLine'
    ],
    footer: "Note: --roles error matches ERROR status, nonzero exits, failed background tasks (detectedError:\n  true), and masked exit-0 shell failures ([MASKED-ERROR], maskedError: true); CHECKPOINT steps\n  annotate [auto-compact]/[manual /compact] (compactionKind). Omit --include-thinking; use --id\n  <uuid> for a session or --query <uuid> to search UUID text."
  },
  step: {
    title: "transcript step",
    usage: "agy-context transcript step [<N|N#C|N,M|N-M|N..M>] [<id>] [options]",
    body: [
      "  --step <spec>          Step index, step#call (494#7), comma list (2,8,14), or range (2-10 / 2..10)",
      "  --call <N>             0-indexed tool call inside step (default --field tool_args; same as N#C)",
      "  --start <N> / --end <N> Inclusive step range when --step is omitted",
      "  --id <uuid>            Conversation UUID (or positional #2)",
      "  --field <spec>         content|thinking|tool_calls|tool_args|tool_args:<Key>|all (verbose)",
      "  --head <N>             Return first N lines (alias: --head-lines)",
      "  --tail <N>             Return last N lines (alias: --tail-lines)",
      "  --line-start <N>       1-indexed start line for slice extraction",
      "  --line-end <N>         1-indexed inclusive end line for slice extraction",
      "  --include-thinking     Include model thinking blocks in --field all (omitted by default)",
      ...COMMON_DEEP_OPTS
    ],
    examples: [
      "agy-context transcript step 42 --id <uuid> --field tool_args:Content --line-start 174 --line-end 230",
      "agy-context transcript step 42 --id <uuid> --field content --head 40"
    ],
    footer: "Reads full transcript_full.jsonl (9.2 KB inline + line-aware next cursors); omit bare --full.\nInline --max-chars and TTY --full cap at 9,200 B; use --out <path> or pipe --full for >9.2 KB."
  },
  analyze: {
    title: "transcript analyze",
    usage: "agy-context transcript analyze <id|current> --jq '<expr>'",
    body: [
      "  --jq <expr>    jq filter over one authorized record array (in-session only)",
      "  --jq64 <expr>  Unpadded base64url UTF-8 alternative (use for single quotes/complex escapes)",
      "  Optional trusted jq 1.7/1.8; 16 MiB source/normalized input, 5 s timeout.",
      "  Array >9,200 B auto-clamps (clamped:true, next:.[K:]); filter step_index before slicing .content.",
      "  Scalars/single huge items/>64 KiB reject; no pipes, redirects, --out, or \\(...) (use +/tostring).",
      "  Perf: jq recompiles regexes per call; filter records before split(\"\\n\")[] | test(...), or use query.",
      "  Records: fileOrdinal (0-based), step_index (nullable/dup), status, type (USER_INPUT|PLANNER_RESPONSE|",
      "    GENERIC|SYSTEM_MESSAGE|CHECKPOINT); optional (source, created_at, model, input_tokens,",
      "    output_tokens, cache_read_tokens, exit_code, content, tool_calls, truncated_fields,",
      "    upstreamTruncated, hookRewritten, detectedError, maskedError, compactionKind) may be absent/null",
      "    (guard // [] or // \"\" or ?).",
      "  JSON: {source, records, incompleteTrailingRecordOmitted, results[, clamped, shownItems, totalItems,",
      "    next]}; append '| .[K:]' to continue clamped array results."
    ],
    examples: [
      "agy-context transcript analyze current --jq 'length'",
      "agy-context transcript analyze <id> --jq '[.[] | select(.status==\"ERROR\" or .detectedError)] | length'"
    ],
    footer: "Filter step_index before split(\"\\n\")|to_entries|map(select(.value|test(\"^(===|---)\"))) for sections.\nAppend '| .[K:]' to resume clamped arrays; use query --summary for text and step --field for payloads."
  },
  health: {
    title: "transcript health (aliases: stats, info)",
    usage: "agy-context transcript health [<id[,id...]>] [options]",
    body: [
      "  --id <uuid[,uuid...]>  One or more conversation UUIDs (positional, comma-separated, or repeatable)",
      "  --parent <uuid>        Audit health across all child sessions belonging to a parent UUID",
      "  --file <path>          Explicit transcript .jsonl path inside Antigravity brain roots",
      "  --json                 Emit structured JSON (tokens, model, timing, auto/manual compactions)"
    ],
    examples: [
      "agy-context transcript health",
      "agy-context transcript stats --parent current --json",
      "agy-context transcript info --id <uuid1>,<uuid2> --json"
    ],
    footer: "Single-session JSON adds token, model, timing, and compactions[] fields; uniform canonical cohorts\nhoist top-level brainDir and project lastContextTokens, idleSec, and lastModel per child. For large\ncohorts, poll active workers via --id <u1>,<u2> --json or pipe --parent --json to jq."
  },
  list: {
    title: "transcript list (alias: ls)",
    usage: "agy-context transcript list [<pattern>] [options]",
    body: [
      "  --query <regex>        Search conversations by phrase/regex (or pass as positional #1)",
      "  --id-prefix <hex>      Filter conversations whose ID starts with <hex> (directory lookup)",
      "  --opening              With --query, match only each session's opening prompt/task brief",
      "  --kind <kind>          Filter session kind: top-level | subagent | swarm | all",
      "  --top-level            Shorthand for --kind top-level (top-level user sessions only)",
      "  --has-children         Filter to sessions that spawned at least one child session",
      "  --parent <uuid>        Filter strictly to child sessions of a parent conversation",
      "  --lineage              Include sessionKind, stepCount, firstStepIndex, parent, @roster, prompt",
      "  --preview              Include openingPrompt snippet in --json output",
      "  --limit <N>            Maximum conversations to show (default: 10, or 50 w/ --parent)",
      "  --json                 Emit structured JSON output"
    ],
    examples: [
      'agy-context transcript list "suggested fixes" --top-level --opening',
      "agy-context transcript list --top-level --has-children --limit 10",
      "agy-context transcript ls --parent current --lineage --json"
    ],
    footer: "Searches newest-first across all brain roots (opening prompt checked regardless of step_index)."
  },
  export: {
    title: "transcript export (alias: dump)",
    usage: "agy-context transcript export [<id>] (--sanitized | --visual | --user-export [dir])",
    body: [
      "  --sanitized            Required for index export: redact tool payload bodies and secrets",
      "  --visual               Render sanitized step index into dense 1568x728 PNGs + factsheet",
      "  --pre-compaction       With --visual, slice up to latest CHECKPOINT before applying --limit",
      "  --model <id>           Vision profile for --visual (default: gemini-4; Gemini 4 only unless --force)",
      "  --max-pages <N>        Page ceiling for --visual (default: 20, max: 32)",
      "  --out-dir <dir>        Output base dir (default: own scratch/px/ or ~/.gemini/cache/agy-context-px)",
      "  --force                Bypass 12 KiB floor, 35% profit gate, model, or terminal AGY_PX_MODE=off",
      "  --user-export [dir]    User-only readable Markdown export (indexed filenames, default --level 2;",
      "                         in chat, ~/.gemini/transcripts (auto-created on approval); no --out/--full)",
      "  --level <1|2|3>        Detail level for --user-export: 1=Conversation, 2=Context (default), 3=Full",
      "  --include-thinking     Include model thinking blocks (only with --user-export)",
      "  --redact               Redact detected secrets and credentials (only with --user-export)",
      "  --redact-paths         Replace workspace/home paths with <workspace>/<home> (--user-export)",
      "  --id <uuid[,uuid...]>  One or more conversation UUIDs (repeatable or comma-separated)",
      "  --parent <uuid>        Export all child sessions belonging to a parent UUID",
      "  --start <N> / --end <N> Inclusive step_index bounds",
      "  --limit <N>            Max steps/session (sanitized: 150 default, 500 max; user-export: unlimited)",
      ...COMMON_DEEP_OPTS
    ],
    examples: [
      "agy-context transcript export --sanitized --out ./transcript-export.md",
      "agy-context transcript export current --visual --pre-compaction",
      "agy-context transcript export current --user-export --level 2"
    ]
  },
  pack: {
    title: "pack (visual bulk code read)",
    usage: "agy-context pack [paths...] [options]",
    body: [
      "  --include <glob>       Include only files matching glob (repeatable, e.g. '*.mjs')",
      "  --exclude <glob>       Exclude files matching glob (repeatable, e.g. '*.test.mjs')",
      "  --git                  Pack uncommitted 'git diff HEAD' plus untracked text files",
      "  --diff <ref>           Pack 'git diff <ref>'",
      "  --model <id>           Vision profile (default: gemini-4; Gemini 4 only unless --force)",
      "  --max-pages <N>        Maximum PNG pages to emit (default: 20, max: 32)",
      "  --out-dir <dir>        Output base dir (default: own scratch/px/ or ~/.gemini/cache/agy-context-px)",
      "  --no-line-numbers      Omit '<N>|' line-number prefixes in rendered source pages",
      "  --set-mode <mode>      Persist default mode (auto|manual|off) for Desktop, IDE, and CLI",
      "  --force                Bypass 24 KiB CLI floor, 35% profit gate, model, or terminal AGY_PX_MODE=off",
      "  --json                 Emit structured JSON manifest + page paths + factsheet"
    ],
    examples: [
      "agy-context pack lib/access-policy.mjs lib/backoff.mjs scripts/hook/task-guard.mjs",
      "agy-context pack lib/ --include '*.mjs' --exclude '*.test.mjs'",
      "agy-context pack --git"
    ],
    footer: "Renders <=1568x728 PNGs (read_file high; text read_file before edit_file). AGY_PX_MODE=auto|manual|off."
  },
  access: {
    title: "transcript access (alias: policy)",
    usage: "agy-context transcript access [status|off|on|reset|self-only] [options]",
    body: [
      "  --status               Show active parent policy and recent launchRestrictions",
      "  --off, --deny-children Deny transcript access to all child sessions",
      "  --on, --reset          Clear parent CLI policy overrides (keeps Tier 4 launch locks)",
      "  --self-only            Restrict child sessions to their own conversation transcript",
      "  --mode <mode>          Explicit cohort default: open | allowlist | self-only | deny",
      "  --allow <list>         Comma-separated allowed session IDs or @roster* globs",
      "  --deny <list>          Comma-separated denied session IDs or @roster* globs",
      "  --ttl <sec>            Policy expiration time in seconds (default: 3600)",
      "  --json                 Emit structured JSON output"
    ],
    examples: [
      "agy-context transcript access --status",
      "agy-context transcript policy --mode allowlist --allow @reviewer-*"
    ]
  },
  status: {
    title: "status",
    usage: "agy-context status [options]",
    body: ["  --json                 Emit structured JSON installation and policy status"],
    examples: ["agy-context status", "agy-context status --json"]
  },
  setup: {
    title: "setup (alias: install)",
    usage: "agy-context setup [options]",
    body: [
      "  --check, -c            Read-only preflight validation (writes zero files)",
      "  --allow-degraded       Install hook-only governance even if RTK provisioning fails"
    ],
    examples: ["agy-context setup", "agy-context setup --check"]
  },
  uninstall: {
    title: "uninstall",
    usage: "agy-context uninstall [options]",
    body: ["  --restore-backups      Merge managed hook and MCP entries from validated backups"],
    examples: ["agy-context uninstall", "agy-context uninstall --restore-backups"]
  },
  "restore-backups": {
    title: "restore-backups",
    usage: "agy-context restore-backups",
    section: "Description:",
    body: [
      "  Restores namespaced hooks.json.agy-context-saver.bak (or legacy hooks.json.bak) and",
      "  mcp_config.json backup entries via validated key-scoped merge."
    ],
    examples: ["agy-context restore-backups", "agy-context uninstall --restore-backups"]
  }
};

function printSubcommandHelp(topic) {
  const key = String(topic || "").toLowerCase();
  const doc = SUBCOMMAND_HELP[HELP_ALIASES[key] || key];
  if (!doc) {
    printHelp();
    return;
  }
  const lines = [
    `Agy-Context-Saver CLI (v${getVersion()}) - ${doc.title}`,
    "",
    "Usage:",
    `  ${doc.usage}`,
    "",
    doc.section || "Options:",
    ...doc.body,
    "",
    "Examples:",
    ...doc.examples.map((ex) => `  ${ex}`)
  ];
  if (doc.footer) lines.push("", doc.footer);
  console.log(`${lines.join("\n")}\n`);
}

function parseFlags(argv, spec) {
  const booleans = spec.booleans instanceof Set ? spec.booleans : new Set(spec.booleans || []);
  const values = spec.values instanceof Set ? spec.values : new Set(spec.values || []);
  const multiValues = spec.multiValues instanceof Set ? spec.multiValues : new Set(spec.multiValues || []);
  const optionalMultiValues = spec.optionalMultiValues instanceof Set ? spec.optionalMultiValues : new Set(spec.optionalMultiValues || []);
  const opts = {};
  const positional = [];

  let afterDoubleDash = false;
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (afterDoubleDash) { positional.push(token); continue; }
    if (token === "--") { afterDoubleDash = true; continue; }
    if (!token.startsWith("-") || token === "-") { positional.push(token); continue; }
    if (token === "-h") { opts.help = true; continue; }
    if (token === "-v") throw new Error("Conflicting flags: '--version' cannot be combined with operational flags or arguments.");
    if (token === "-c") {
      if (!booleans.has("check")) throw new Error("Unknown flag '-c' for this command.");
      opts.check = true;
      continue;
    }
    if (!token.startsWith("--")) throw new Error(`Unknown option '${token}'.`);

    const eqIdx = token.indexOf("=");
    const key = eqIdx === -1 ? token.slice(2) : token.slice(2, eqIdx);
    const inlineVal = eqIdx === -1 ? null : token.slice(eqIdx + 1);

    if (key === "version") throw new Error("Conflicting flags: '--version' cannot be combined with operational flags or arguments.");
    if (key === "help") {
      if (inlineVal !== null) throw new Error(`Boolean flag '--${key}' does not accept value '${inlineVal}'.`);
      opts[key] = true;
      continue;
    }
    if (booleans.has(key)) {
      if (inlineVal !== null) {
        if (inlineVal !== "true" && inlineVal !== "false") {
          throw new Error(`Boolean flag '--${key}' does not accept value '${inlineVal}'.`);
        }
        opts[key] = inlineVal === "true";
      } else {
        opts[key] = true;
      }
      continue;
    }
    if (multiValues.has(key) || values.has(key) || optionalMultiValues.has(key)) {
      const isOpt = optionalMultiValues.has(key);
      let val = inlineVal;
      if (val === null) {
        if (isOpt) val = (i + 1 < argv.length && !argv[i + 1].startsWith("-")) ? argv[++i] : null;
        else if (i + 1 >= argv.length) {
          const hint = ["tail", "head", "tail-lines", "head-lines"].includes(key) ? ` (pass a count, e.g. '--${key} 40')` : "";
          throw new Error(`Missing value for flag '--${key}'${hint}.`);
        }
        else val = argv[++i];
      }
      if (multiValues.has(key) || isOpt) (opts[key] ||= []).push(val);
      else opts[key] = val;
      continue;
    }
    throw new Error(`Unknown flag '--${key}'.`);
  }

  return { opts, positional };
}

function assertCleanHelp(opts, positional) {
  if (Object.keys(opts).some((k) => k !== "help") || positional.length > 0) {
    throw new Error("Conflicting flags: '--help' cannot be combined with operational flags or arguments.");
  }
}

function parseOptionalInt(val, flagName) {
  if (val === undefined) return undefined;
  const num = typeof val === "boolean" || (typeof val === "string" && val.trim() === "") ? NaN : Number(val);
  if (!Number.isFinite(num) || !Number.isInteger(num)) {
    throw new Error(`Flag '--${flagName}' must be an integer (received: '${val}').`);
  }
  return num;
}

function parseNonNegInt(val, flagName) {
  const num = parseOptionalInt(val, flagName);
  if (num !== undefined && num < 0) throw new Error(`Flag '--${flagName}' must be a non-negative integer (received: '${val}').`);
  return num;
}

function parsePositiveInt(val, flagName) {
  const num = parseOptionalInt(val, flagName);
  if (num !== undefined && num <= 0) throw new Error(`Flag '--${flagName}' must be a positive integer (received: '${val}').`);
  return num;
}

let pendingErrorGrantContext = null;

function emitError(message, asJson = false, extra = {}, { compact = false } = {}) {
  if (pendingErrorGrantContext) {
    const ctx = pendingErrorGrantContext;
    pendingErrorGrantContext = null;
    consumeTranscriptAccessGrant(ctx);
  }
  console.error(asJson ? JSON.stringify({ isError: true, error: message, ...extra }, null, compact ? undefined : 2) : `Error: ${message}`);
  process.exit(1);
}

function resolveOutFlag(opts) {
  if (opts.out !== undefined && opts.output !== undefined && opts.out !== opts.output) {
    throw new Error("Conflicting '--out' and '--output' values provided.");
  }
  const rawOut = opts.out !== undefined ? opts.out : opts.output;
  return { rawOut, safeOutPath: validateSafeExportOutPath(rawOut) };
}

function parseMaxCharsFlag(opts) {
  const raw = opts["max-chars"];
  if (raw === undefined) return undefined;
  const parsed = parsePositiveInt(raw, "max-chars");
  if (parsed > MAX_DEEP_OUTPUT_CHARS) {
    throw new Error(`Flag '--max-chars' exceeds 512 KB ceiling (${MAX_DEEP_OUTPUT_CHARS} bytes; received: '${raw}').`);
  }
  return parsed;
}

function serializeBoundedJsonPayload(payload, maxBytes, { readPageSize, summaryStart, summaryEnd, summaryDirection, allowDeep, forOutFile } = {}) {
  const encode = (obj, indent) => JSON.stringify(obj, null, indent) + "\n";
  const fits = (text) => Buffer.byteLength(text, "utf8") <= maxBytes;
  const tryFit = (obj, includeMeta = true) => {
    for (const indent of [2, undefined]) {
      const content = encode(obj, indent);
      if (fits(content)) return includeMeta ? { content, metadata: obj } : { content };
    }
    return null;
  };
  const direct = tryFit(payload, false);
  if (direct) return direct;

  const key = Array.isArray(payload.items) ? "items" : "steps";
  const entries = payload[key];
  const total = entries?.length || (payload.stepIndex !== undefined ? 1 : 0);
  const canRaiseMaxChars = Boolean(allowDeep || forOutFile) || maxBytes < INLINE_SAFE_CHARS;
  const expandHint = canRaiseMaxChars ? "increase --max-chars" : "use --out <path> or pipe --full";
  const meta = (included) => ({
    jsonTruncated: true,
    jsonItemsIncluded: included,
    jsonItemsTotal: total,
    jsonTruncatedReason: canRaiseMaxChars
      ? "Output exceeds the byte budget. Use a larger budget or a narrower selection."
      : "Output exceeds the inline byte budget. Use --out <path>, pipe --full, or a narrower selection."
  });

  if (entries?.length) {
    const isBatch = Array.isArray(payload.stepIndices);
    const isRead = payload.displayedSteps !== undefined;
    const hasBackwardSummaryCursor =
      summaryDirection === "backward" ||
      Boolean(payload.nextCursor && payload.nextCursor.end !== undefined && payload.nextCursor.start === undefined);
    const forward = isBatch || readPageSize !== undefined ||
      (!hasBackwardSummaryCursor && (summaryEnd !== undefined || payload.nextCursor?.start !== undefined));
    const stepNumber = (entry) => Number(entry.step_index ?? entry._ordinal ?? 0);

    const computeCursor = (retained, count) => {
      if (isBatch) {
        const pending = entries.slice(count || 1).map((entry) => (Array.isArray(entry.callIndices) && entry.callIndices.length ? entry.callIndices.map((c) => `${entry.stepIndex}#${c}`).join(",") : entry.stepIndex));
        if (payload.nextCursor) pending.push(payload.nextCursor.step);
        return pending.length ? { step: pending.join(",") } : undefined;
      }
      if (isRead && forward) {
        if (count > 0) return { offset: retained.at(-1)._fileOrd + 1, limit: readPageSize };
        return entries.length > 1 || payload.nextCursor ? { offset: entries[0]._fileOrd + 1, limit: readPageSize } : undefined;
      }
      if (isRead) {
        const ord = count ? retained[0]._fileOrd : entries.at(-1)._fileOrd;
        return ord > 0 ? { offset: 0, limit: Math.min(MAX_BOUNDED_READ_STEPS, ord) } : undefined;
      }
      if (forward) {
        if (count > 0 || entries.length > 1) {
          return {
            start: stepNumber(entries[count || 1]),
            end: payload.nextCursor?.start !== undefined ? payload.nextCursor.end : summaryEnd
          };
        }
        return payload.nextCursor?.start !== undefined ? { ...payload.nextCursor } : undefined;
      }
      const nextEnd = stepNumber(count ? retained[0] : entries.at(-1)) - 1;
      const minStart = payload.nextCursor?.start ?? summaryStart ?? 0;
      return nextEnd >= minStart ? (minStart > 0 ? { start: minStart, end: nextEnd } : { end: nextEnd }) : undefined;
    };

    const build = (count) => {
      const retained = forward ? entries.slice(0, count) : entries.slice(entries.length - count);
      const page = { ...payload, [key]: retained, clamped: true, ...meta(count) };
      if (count < total) {
        const cursor = computeCursor(retained, count);
        if (cursor) page.nextCursor = cursor;
        else delete page.nextCursor;
      }
      if (isBatch) {
        if (Array.isArray(payload.data)) page.data = payload.data.slice(0, count);
        page.stepIndices = retained.map((entry) => entry.stepIndex);
        page.stepIndex = retained[0]?.stepIndex ?? null;
      } else if (isRead) {
        page.displayedSteps = count;
      } else {
        page.displayedCount = count;
      }
      return page;
    };

    const fitCount = (indent) => {
      let lo = 0;
      let hi = total;
      while (lo < hi) {
        const mid = Math.floor((lo + hi + 1) / 2);
        if (fits(encode(build(mid), indent))) lo = mid;
        else hi = mid - 1;
      }
      return lo;
    };
    const prettyCount = fitCount(2);
    if (prettyCount > 0) {
      const page = build(prettyCount);
      return { content: encode(page, 2), metadata: page };
    }
    const compactCount = fitCount();
    if (isBatch && compactCount === 0) {
      throw new Error(`Step ${entries[0].stepIndex} cannot fit the ${maxBytes}-byte JSON budget. Narrow the slice or ${expandHint}.`);
    }
    const page = build(compactCount);
    const fitted = compactCount === 0
      ? tryFit(page)
      : (fits(encode(page)) ? { content: encode(page), metadata: page } : null);
    if (fitted) return fitted;
  } else if (payload.stepIndex !== undefined) {
    const { step, data, lineSlice, ...header } = payload;
    const trimmed = { ...header, clamped: true, ...meta(0) };
    const fitted = tryFit(trimmed) || tryFit({ ...trimmed, jsonTruncatedReason: "Output exceeds the byte budget." });
    if (fitted) return fitted;
  }

  throw new Error(`The ${maxBytes}-byte budget is too small for transcript JSON metadata. Narrow the selection or ${expandHint}.`);
}

function serializeTranscriptResult(res, asJson, maxBytes, pageOptions) {
  if (asJson) {
    const { text, _serializedJson, _serializedMarkdown, _summaryDirection, _hasNonTextTarget, ...payload } = res;
    if (typeof _serializedJson === "string") {
      return { content: _serializedJson, metadata: payload };
    }
    return serializeBoundedJsonPayload(payload, maxBytes, { ...pageOptions, summaryDirection: _summaryDirection });
  }

  if (typeof res._serializedMarkdown === "string") {
    return { content: res._serializedMarkdown };
  }
  const content = res.text + "\n";
  if (Buffer.byteLength(content, "utf8") <= maxBytes) return { content };
  const next = Object.entries(res.nextCursor ?? {}).map(([flag, value]) => `--${flag} ${value}`).join(" ");
  const nextHint = next ? `; next: ${next}` : "";
  const canRaiseMaxChars = Boolean(pageOptions?.forOutFile || pageOptions?.allowDeep) || maxBytes < INLINE_SAFE_CHARS;
  const expandHint = canRaiseMaxChars
    ? "narrow the selection or use a larger --max-chars"
    : "narrow the selection, use --out <path>, or pipe --full";
  const notice = `\n\n[Output clamped at ${maxBytes} bytes${nextHint}; ${expandHint}.]\n`;
  const available = maxBytes - Buffer.byteLength(notice, "utf8");
  const heading = res.text.split("\n", 1)[0];
  if (available <= Buffer.byteLength(heading, "utf8")) {
    throw new Error(`The ${maxBytes}-byte budget is too small for transcript Markdown metadata. Narrow the selection or ${canRaiseMaxChars ? "increase --max-chars" : "use --out <path> or pipe --full"}.`);
  }
  return { content: utf8SliceToBytes(res.text, available).trimEnd() + notice };
}

function writeSafeTranscriptOutFile(rawOut, safeOutPath, res, asJson = false, {
  label = "transcript output",
  customMessage = null,
  maxBytes = MAX_DEEP_OUTPUT_CHARS,
  ...pageOptions
} = {}) {
  const { content, metadata } = serializeTranscriptResult(res, asJson, maxBytes, { ...pageOptions, forOutFile: true });
  validateSafeExportOutPath(rawOut);
  fs.mkdirSync(path.dirname(safeOutPath), { recursive: true });
  validateSafeExportOutPath(rawOut);
  const tmpOut = `${safeOutPath}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmpOut, content, { encoding: "utf8", flag: "wx" });
    fs.renameSync(tmpOut, safeOutPath);
  } catch (err) {
    try { fs.unlinkSync(tmpOut); } catch {}
    throw err;
  }

  const bytesWritten = Buffer.byteLength(content, "utf8");
  const lineCount = content.length === 0 ? 0 : (content.split("\n").length - (content.endsWith("\n") ? 1 : 0));
  if (asJson) {
    const { text, steps, items, sessions, step, data, _serializedJson, _serializedMarkdown, _summaryDirection, _hasNonTextTarget, ...compactMeta } = metadata ?? res;
    console.log(JSON.stringify({ ...compactMeta, outputPath: safeOutPath, lineCount, bytesWritten, charsWritten: content.length }, null, 2));
  } else {
    const msg = typeof customMessage === "function" ? customMessage({ lineCount, bytesWritten, safeOutPath }) : customMessage;
    console.log(msg || `[OK] Wrote ${label} (${lineCount} lines, ${bytesWritten} bytes) to: ${safeOutPath}`);
  }
}

function emitTranscriptResult(res, asJson, rawOut, safeOutPath, options) {
  if (res.isError) emitError(res.text, asJson, res.candidates ? { candidates: res.candidates } : {});
  if (safeOutPath) writeSafeTranscriptOutFile(rawOut, safeOutPath, res, asJson, options);
  else process.stdout.write(serializeTranscriptResult(res, asJson, options.maxBytes, options).content);
}

const PRE_PARSE_EXPORT_SKIP_VALS = new Set(["start", "end", "limit", "level", "max-chars", "out", "output", "model", "max-pages", "out-dir"]);

function inferPreParseTarget(sub, rest, hasUserExport = false) {
  const isExport = sub === "export" || sub === "dump";
  const isMulti = ["health", "stats", "info", "export", "dump"].includes(sub);
  const ids = [];
  const positionals = [];
  let parent = null, fileArg = null, hasFile = false, bad = false;
  for (let i = 0; i < rest.length && rest[i] !== "--"; i++) {
    const tok = rest[i];
    if (!tok.startsWith("-") || tok === "-") { positionals.push(tok); continue; }
    if (tok === "--file" || tok.startsWith("--file=")) {
      hasFile = true;
      fileArg = String((tok.includes("=") ? tok.slice(7) : rest[++i]) ?? "").trim();
      if (!fileArg) { bad = true; break; }
      continue;
    }
    const key = tok === "--id" || tok.startsWith("--id=") ? "id" : (tok === "--parent" || tok.startsWith("--parent=") ? "parent" : "");
    if (!key) {
      if (isExport && tok === "--user-export") { if (i + 1 < rest.length && !rest[i + 1].startsWith("-")) i++; continue; }
      if (isExport && tok.startsWith("--") && !tok.includes("=") && PRE_PARSE_EXPORT_SKIP_VALS.has(tok.slice(2))) i++;
      continue;
    }
    const trimmed = String((tok.includes("=") ? tok.slice(key.length + 3) : rest[++i]) ?? "").trim();
    if (!trimmed) { bad = true; break; }
    if (key === "parent") { if (parent !== null) bad = true; parent = trimmed; }
    else trimmed.split(",").map((s) => s.trim()).filter(Boolean).forEach((v) => ids.push(v));
  }
  if (isExport && !hasFile && parent === null && ids.length === 0 && positionals.length >= 1) {
    positionals[0].split(",").map((s) => s.trim()).filter(Boolean).forEach((v) => ids.push(v));
  }
  if (bad || (hasFile && (parent || ids.length)) || (parent && ids.length)) return "";
  const cur = (v) => { if (v.toLowerCase() !== "current") return v; try { return resolveCallerEnvId() || "current"; } catch { return ""; } };
  if (parent !== null) { const p = cur(parent); return p ? `parent:${p}` : ""; }
  if (hasFile) return extractConvId(fileArg, { strictBrainContainment: true }) || null;
  if (sub === "list" || sub === "ls") return null;
  const uniq = [...new Set(ids.map((v) => (v.toLowerCase() === "current" ? "current" : v)))];
  if (uniq.length === 1) return cur(uniq[0]);
  if (uniq.length > 1 && isMulti && !uniq.some((v) => v.toLowerCase() === "current")) return `multi:${uniq.sort().join(",")}`;
  return hasUserExport ? cur("current") : "";
}

function parseTranscriptSubcommand(sub, rest, spec) {
  const isList = sub === "list" || sub === "ls";
  const hasUserExport = (sub === "export" || sub === "dump") && rest.some((t) => t === "--user-export" || t.startsWith("--user-export="));
  const grantSub = hasUserExport ? "user-export" : sub;
  pendingErrorGrantContext = { subcommand: grantSub, targetConvId: inferPreParseTarget(sub, rest, hasUserExport) };
  const { opts, positional } = parseFlags(rest, spec);
  if (isList) {
    const parent = String(opts.parent ?? "").trim();
    let resolved = parent;
    if (parent.toLowerCase() === "current") {
      try { resolved = resolveCallerEnvId() || "current"; } catch { resolved = "current"; }
    }
    pendingErrorGrantContext.targetConvId = resolved ? `parent:${resolved}` : opts.parent === undefined ? null : "";
  }
  if (opts.help) {
    assertCleanHelp(opts, positional);
    pendingErrorGrantContext = null;
    consumeTranscriptAccessGrant({ subcommand: grantSub, allowHelpCleanup: true });
    printSubcommandHelp(sub);
    process.exit(0);
  }
  return { opts, positional };
}

function assertNoExtraPositionals(sub, positional) {
  if (positional.length > 0) {
    throw new Error(`Unexpected positional arguments for 'transcript ${sub}': ${positional.join(" ")}`);
  }
}

function parseStepRange(opts) {
  const startStep = parseNonNegInt(opts.start, "start");
  const endStep = parseNonNegInt(opts.end, "end");
  if (startStep !== undefined && endStep !== undefined && endStep < startStep) {
    throw new Error(`Invalid step range '--start ${startStep} --end ${endStep}': '--end' must be >= '--start'.`);
  }
  return { startStep, endStep };
}

function parseOutputOptions(opts) {
  const explicitFile = opts.file;
  const { rawOut, safeOutPath } = resolveOutFlag(opts);
  const parsedMaxChars = parseMaxCharsFlag(opts);
  const rawFull = Boolean(opts.full);
  const allowDeep = Boolean(safeOutPath) || (rawFull && !process.stdout.isTTY);
  const isFull = rawFull && allowDeep;
  const effectiveMaxChars = allowDeep
    ? (parsedMaxChars ?? MAX_DEEP_OUTPUT_CHARS)
    : Math.min(parsedMaxChars ?? INLINE_SAFE_CHARS, INLINE_SAFE_CHARS);
  return { explicitFile, rawOut, safeOutPath, allowDeep, isFull, effectiveMaxChars };
}

const parseLastTurns = (opts) => parseNonNegInt(opts["last-turns"] ?? opts.last ?? opts.tail, "last-turns");

const ANALYZE_ERROR_HINTS = new Map([
  ["BUDGET_EXCEEDED", "Project fewer fields or return counts (or use inline query --summary / step --field); do not pipe analyze output."],
  ["TIMEOUT", "Simplify the filter; pre-filter records with select(test(...)) before split(\"\\n\")[] | test(...), or use query."],
  ["JQ_FAILED", `Check jq syntax and record schema; simplify the filter. Record keys: ${ANALYZE_RECORD_KEYS.join(", ")}.`],
  ["JQ_MISSING", "If authorized, use a bounded query or projected step fields; report jq unavailable."],
  ["JQ_UNSUPPORTED", "If authorized, use a bounded query or projected step fields; report jq unavailable."],
  ["SOURCE_CAP", "If authorized, use bounded query ranges or projected step fields."]
]);

const LIST_CAVEAT_SPECS = [
  ["unreadableDirCount", (n) => `${n} unreadable brain dir${n === 1 ? "" : "s"}`],
  ["unreadableCount", (n) => `${n} unreadable`],
  ["unclassifiedCount", (n) => `${n} unknown-kind skipped`],
  ["malformedSessionCount", (n) => `${n} malformed`],
  ["compactTruncatedSkippedCount", (n) => `${n} compact truncated tails not hydrated`]
];
const collectListScanCaveats = (listed) => LIST_CAVEAT_SPECS.filter(([k]) => listed[k]).map(([k, fmt]) => fmt(listed[k]));

function formatListMarkdownRow(item, listed, showAllLineage) {
  if (!listed.includeLineage) {
    return `- ${item.conversationId} | updated: ${item.updatedAt} | ${(item.bytes / 1024).toFixed(1)} KB`;
  }
  const metaParts = [
    `kind: ${item.sessionKind}`,
    `steps: ${item.stepCount}${item.firstStepIndex > 0 ? ` (from #${item.firstStepIndex})` : ""}`,
    ...(item.childCount ? [`children: ${item.childCount}`] : []),
    ...(item.parentConvId || listed.parentFilter || showAllLineage ? [`parent: ${item.parentConvId || "none"}`] : []),
    ...(item.rosterName || showAllLineage ? [`roster: ${item.rosterName ? `@${item.rosterName}` : "none"}`] : []),
    `updated: ${item.updatedAt}`,
    `${(item.bytes / 1024).toFixed(1)} KB`
  ];
  let line = `- ${item.conversationId} | ${metaParts.join(" | ")}`;
  if (item.matchPreview) {
    const scopeTag = item.matchedIn === "opening" ? "opening" : `Step ${item.matchStep}`;
    line += `\n  match [${scopeTag} | ${item.matchRole}]: ${item.matchPreview}`;
  } else if (item.openingPrompt) {
    line += `\n  prompt: ${item.openingPrompt}`;
  }
  return line;
}

const ACCESS_POSITIONAL_FLAGS = {
  status: "status", off: "off", deny: "off", lock: "off",
  on: "on", open: "on", reset: "on", unlock: "on", "self-only": "self-only"
};

const TRANSCRIPT_HANDLERS = {
  async read(sub, rest) {
    const { opts, positional } = parseTranscriptSubcommand(sub, rest, {
      booleans: ["include-thinking", "outline", "summary", "include-tools", "full-args", "full", "json"],
      values: ["id", "mode", "last-turns", "last", "tail", "offset", "limit", "start", "end", "max-chars", "out", "output", "file"]
    });
    if (opts.id === undefined && positional.length === 1) opts.id = positional.shift();
    pendingErrorGrantContext = { subcommand: sub, targetConvId: opts.id || null };
    assertNoExtraPositionals(sub, positional);
    const { explicitFile, rawOut, safeOutPath, allowDeep, isFull, effectiveMaxChars } = parseOutputOptions(opts);
    const limit = parsePositiveInt(opts.limit, "limit");
    const lastTurns = parseLastTurns(opts);

    if (opts.outline || opts.summary) {
      const { startStep, endStep } = parseStepRange(opts);
      const useFullRange = startStep === undefined && endStep === undefined && lastTurns === undefined;
      const effectiveStart = useFullRange ? 0 : startStep;
      const effectiveEnd = useFullRange ? 999999 : endStep;
      pendingErrorGrantContext = null;
      const res = await queryTranscript({
        conversationId: opts.id, filePath: explicitFile, startStep: effectiveStart, endStep: effectiveEnd, lastTurns,
        maxResults: limit ?? (allowDeep ? 2000 : 500), summaryOnly: true, includeToolCalls: true,
        fullArgs: Boolean(opts["full-args"]), full: isFull, maxOutputChars: effectiveMaxChars,
        includeThinking: Boolean(opts["include-thinking"]), allowExternalPaths: false, subcommand: sub
      });
      return emitTranscriptResult(res, Boolean(opts.json), rawOut, safeOutPath, {
        label: `transcript ${sub}`, maxBytes: effectiveMaxChars, allowDeep,
        summaryStart: effectiveStart, summaryEnd: effectiveStart !== undefined ? effectiveEnd : undefined
      });
    }

    if (opts.start !== undefined || opts.end !== undefined) {
      throw new Error("Flag '--start'/'--end' on 'transcript read' requires '--outline' or '--summary' (or use '--offset'/'--limit').");
    }
    const mode = opts.mode || "compact";
    if (mode !== "compact" && mode !== "full") {
      throw new Error(`Invalid --mode '${mode}' for 'transcript read' (expected 'compact' or 'full').`);
    }
    const offset = parseNonNegInt(opts.offset, "offset");
    pendingErrorGrantContext = null;
    const res = await readTranscript({
      conversationId: opts.id, filePath: explicitFile, mode, lastTurns: lastTurns ?? 3, offset, limit,
      includeThinking: Boolean(opts["include-thinking"]), full: isFull, maxOutputChars: effectiveMaxChars, allowExternalPaths: false
    });
    emitTranscriptResult(res, Boolean(opts.json), rawOut, safeOutPath, {
      label: `transcript read (${res.mode})`, maxBytes: effectiveMaxChars, allowDeep,
      readPageSize: offset !== undefined || limit !== undefined ? Math.min(MAX_BOUNDED_READ_STEPS, limit ?? 50) : undefined
    });
  },

  async query(sub, rest) {
    const { opts, positional } = parseTranscriptSubcommand(sub, rest, {
      booleans: ["summary", "outline", "include-tools", "full-args", "include-thinking", "full", "json"],
      values: ["id", "query", "roles", "mode", "start", "end", "last-turns", "last", "tail", "limit", "field", "max-chars", "out", "output", "file"]
    });
    const isOutlineSub = sub === "outline" || sub === "summary";
    if (["query", "grep", "search", "find"].includes(sub) && opts.query === undefined && opts.id === undefined && positional.length === 1 && STRICT_UUID_RE.test(positional[0])) {
      throw new Error(`Ambiguous positional UUID '${positional[0]}' for 'transcript ${sub}': pass '--id <uuid>' to inspect that conversation, or '--query <uuid>' to search for that UUID text.`);
    }
    if (sub === "grep" || sub === "search" || sub === "find") opts["include-tools"] = true;
    if (sub === "tools" || isOutlineSub) {
      if (sub === "tools") {
        if (!opts.roles) opts.roles = "assistant";
        if (!opts.field) opts.field = "tool_args";
      } else {
        opts.summary = true;
        if (opts.id === undefined && positional.length >= 1) opts.id = positional.shift();
      }
      opts["include-tools"] = true;
      if (opts.start === undefined && opts.end === undefined && opts.last === undefined && opts["last-turns"] === undefined && opts.tail === undefined) {
        opts.start = "0";
        opts.end = "999999";
      }
    }
    if (!isOutlineSub && opts.query === undefined && positional.length >= 1) opts.query = positional.shift();
    if (opts.id === undefined && positional.length >= 1) opts.id = positional.shift();
    pendingErrorGrantContext = { subcommand: sub, targetConvId: opts.id || null };
    const { rawOut, safeOutPath, allowDeep, isFull, effectiveMaxChars } = parseOutputOptions(opts);
    if ((sub === "tools" || isOutlineSub) && opts.limit === undefined) opts.limit = allowDeep ? "2000" : "500";
    assertNoExtraPositionals(sub, positional);
    const mode = opts.mode || "auto";
    if (mode !== "auto" && mode !== "compact" && mode !== "full") {
      throw new Error(`Invalid --mode '${mode}' for 'transcript query' (expected 'auto', 'compact', or 'full').`);
    }
    const { startStep, endStep } = parseStepRange(opts);
    const roles = opts.roles ? opts.roles.split(",").map((r) => r.trim()).filter(Boolean) : ["all"];
    pendingErrorGrantContext = null;
    const res = await queryTranscript({
      conversationId: opts.id, filePath: opts.file, query: opts.query, roles, mode,
      startStep, endStep, lastTurns: parseLastTurns(opts), maxResults: parsePositiveInt(opts.limit, "limit"),
      summaryOnly: Boolean(opts.summary || opts.outline), includeToolCalls: Boolean(opts["include-tools"]),
      fullArgs: Boolean(opts["full-args"]), full: isFull, maxOutputChars: effectiveMaxChars,
      field: opts.field, includeThinking: Boolean(opts["include-thinking"]), allowExternalPaths: false, subcommand: sub
    });
    emitTranscriptResult(res, Boolean(opts.json), rawOut, safeOutPath, {
      label: `transcript ${sub}`, maxBytes: effectiveMaxChars, allowDeep,
      summaryStart: (opts.summary || opts.outline) ? startStep : undefined,
      summaryEnd: (opts.summary || opts.outline) && startStep !== undefined ? endStep : undefined
    });
  },

  async step(sub, rest) {
    const { opts, positional } = parseTranscriptSubcommand(sub, rest, {
      booleans: ["json", "full", "include-thinking"],
      values: ["id", "step", "call", "start", "end", "field", "tail", "tail-lines", "head", "head-lines", "line-start", "line-end", "max-chars", "out", "output", "file"]
    });
    if (opts.step === undefined && opts.start === undefined && opts.end === undefined && positional.length >= 1) opts.step = positional.shift();
    if (opts.id === undefined && positional.length >= 1) opts.id = positional.shift();
    pendingErrorGrantContext = { subcommand: sub, targetConvId: opts.id || null };
    assertNoExtraPositionals(sub, positional);
    const { startStep, endStep } = parseStepRange(opts);
    const callIndex = parseNonNegInt(opts.call, "call");
    const tailLines = parsePositiveInt(opts["tail-lines"] ?? opts.tail, "tail");
    const headLines = parsePositiveInt(opts["head-lines"] ?? opts.head, "head");
    const lineStart = parsePositiveInt(opts["line-start"], "line-start");
    const lineEnd = parsePositiveInt(opts["line-end"], "line-end");
    if (lineStart !== undefined && lineEnd !== undefined && lineEnd < lineStart) {
      throw new Error(`Invalid line slice '--line-start ${lineStart} --line-end ${lineEnd}': '--line-end' must be >= '--line-start'.`);
    }
    if (opts.step === undefined && startStep === undefined && endStep === undefined) {
      throw new Error("Missing required flag '--step <N|N#C|N,M|N-M>' (or '--start N --end M') for 'transcript step'.");
    }
    const { explicitFile, rawOut, safeOutPath, allowDeep, isFull, effectiveMaxChars } = parseOutputOptions(opts);
    const hasCallSelector = callIndex !== undefined || String(opts.step || "").includes("#");
    const effectiveField = String(opts.field || (hasCallSelector ? "tool_args" : "all")).trim() || (hasCallSelector ? "tool_args" : "all");
    const hasLineSlice = [headLines, tailLines, lineStart, lineEnd].some((n) => n !== undefined);
    const isTextualField = ["content", "thinking"].includes(effectiveField) ||
      (effectiveField.startsWith("tool_args:") && effectiveField.slice("tool_args:".length).trim() !== "");
    if (opts.json && hasLineSlice && !isTextualField) {
      emitError(
        `Line-slicing flags (--head/--tail/--line-start/--line-end) with '--json' cannot slice structured field '${effectiveField}'; use '--field content', '--field thinking', or string-valued '--field tool_args:<Key>', or omit '--json'.`,
        true
      );
    }
    pendingErrorGrantContext = null;
    const res = await getStepDetail({
      conversationId: opts.id, filePath: explicitFile, stepIndex: opts.step, callIndex, startStep, endStep,
      field: effectiveField, headLines, tailLines, lineStart, lineEnd, slicedJson: Boolean(opts.json && hasLineSlice),
      full: isFull, includeThinking: Boolean(opts["include-thinking"]), maxOutputChars: effectiveMaxChars, allowExternalPaths: false
    });
    if (opts.json && hasLineSlice && res._hasNonTextTarget) {
      emitError(
        `Line-slicing flags (--head/--tail/--line-start/--line-end) with '--json' require string values in '${effectiveField}', but encountered a non-string value.`,
        true
      );
    }
    emitTranscriptResult(res, Boolean(opts.json), rawOut, safeOutPath, {
      label: "transcript step", maxBytes: effectiveMaxChars, allowDeep
    });
  },

  analyze(sub, rest) {
    pendingErrorGrantContext = null;
    const failAnalyze = (reason, hint = "Stop and report the failure; do not bypass access or integrity checks.") => {
      process.stderr.write(`[ACS_ANALYZE_ERROR] ${reason}; ${hint}\n`); process.exit(1);
    };
    const parsed = parseAnalyzeArgs(rest);
    if (parsed.help) { printSubcommandHelp("analyze"); process.exit(0); }
    if (parsed.error) failAnalyze(parsed.error, "Check analyze --help and correct the request; do not bypass expression restrictions.");
    const res = analyzeTranscript({ conversationId: parsed.target, expression: parsed.expression });
    if (res.isError) failAnalyze(res.error, ANALYZE_ERROR_HINTS.get(res.errorCode));
    process.stdout.write(res.json);
  },

  async health(sub, rest) {
    const { opts, positional } = parseTranscriptSubcommand(sub, rest, {
      booleans: ["json"],
      values: ["parent", "file"],
      multiValues: ["id"]
    });
    if ((!opts.id || opts.id.length === 0) && !opts.parent && !opts.file && positional.length === 1) {
      opts.id = [positional.shift()];
    }
    const healthIds = [...new Set((opts.id || []).flatMap((id) => String(id || "").split(",")).map((id) => { const t = id.trim(); return t.toLowerCase() === "current" ? "current" : t; }).filter(Boolean))];
    pendingErrorGrantContext = {
      subcommand: sub,
      targetConvId: opts.parent
        ? `parent:${String(opts.parent).trim()}`
        : healthIds.length === 1 ? healthIds[0] : healthIds.length > 1 ? `multi:${[...healthIds].sort().join(",")}` : null
    };
    assertNoExtraPositionals(sub, positional);
    if (opts.parent !== undefined && !String(opts.parent).trim()) {
      throw new Error("Flag '--parent' must be a non-empty conversation ID or 'current'.");
    }
    pendingErrorGrantContext = null;
    const res = await checkContextHealth({
      conversationIds: opts.id || [],
      parentId: opts.parent,
      filePath: opts.file,
      allowExternalPaths: false
    });
    if (res.isError) emitError(res.text, Boolean(opts.json), res.candidates ? { candidates: res.candidates } : {});
    if (opts.json) {
      const { text, reportText, ...payload } = res;
      console.log(JSON.stringify(payload));
    } else {
      console.log(res.reportText);
    }
  },

  async list(sub, rest) {
    const { opts, positional } = parseTranscriptSubcommand(sub, rest, {
      booleans: ["json", "lineage", "top-level", "has-children", "opening", "preview"],
      values: ["limit", "parent", "query", "kind", "id-prefix"]
    });
    if (opts.lineage && opts.parent === undefined && opts.query === undefined && positional.length === 1 && STRICT_UUID_RE.test(positional[0])) {
      emitError("Ambiguous UUID with '--lineage'. Use '--parent <uuid> --lineage' for child sessions or '--query <uuid> --lineage' to search for UUID text.", Boolean(opts.json));
    }
    if (opts.query === undefined && positional.length >= 1) opts.query = positional.shift();
    assertNoExtraPositionals(sub, positional);
    if (opts.parent !== undefined && !String(opts.parent).trim()) {
      throw new Error("Flag '--parent' must be a non-empty conversation ID or 'current'.");
    }
    if (opts["id-prefix"] !== undefined && !String(opts["id-prefix"]).trim()) {
      throw new Error("Flag '--id-prefix' must be a non-empty conversation ID prefix.");
    }
    if (opts["top-level"] && opts.kind && String(opts.kind).trim().toLowerCase() !== "top-level") {
      throw new Error(`Conflicting flags: '--top-level' cannot be combined with '--kind ${opts.kind}'.`);
    }
    if (opts.opening && (opts.query === undefined || !String(opts.query).trim())) {
      throw new Error("Flag '--opening' requires '--query <pattern>' (or a positional search pattern).");
    }
    const kind = opts["top-level"] ? "top-level" : opts.kind;
    const effectiveKind = kind && String(kind).trim().toLowerCase() !== "all" ? kind : undefined;
    const limit = parsePositiveInt(opts.limit, "limit") ?? (opts.parent !== undefined ? 50 : 10);
    pendingErrorGrantContext = null;
    const wantJsonPreview = Boolean(opts.preview);
    const wantMarkdownPreview = Boolean(opts.preview || opts.lineage || opts.parent || opts.query || effectiveKind || opts["has-children"] || opts["id-prefix"]);
    const listed = listTranscriptConversations({
      limit,
      parentId: opts.parent,
      includeLineage: Boolean(opts.lineage),
      query: opts.query,
      kind,
      idPrefix: opts["id-prefix"],
      hasChildren: Boolean(opts["has-children"]),
      openingOnly: Boolean(opts.opening),
      includePreview: opts.json ? wantJsonPreview : wantMarkdownPreview
    });
    if (listed.isError) emitError(listed.text || listed.error, Boolean(opts.json));
    if (opts.json) {
      const { brainDirs, ...payload } = listed;
      console.log(JSON.stringify(payload));
      return;
    }
    const hasExtendedFilter = Boolean(listed.query || listed.kindFilter || listed.hasChildrenFilter || listed.idPrefixFilter);
    const scanCaveats = collectListScanCaveats(listed);
    const dirLabel = listed.brainDirs.length === 1 ? listed.brainDirs[0] : listed.brainDirs.join(", ");
    const queryLabel = listed.query && Buffer.byteLength(listed.query, "utf8") > 80
      ? `${utf8SliceToBytes(listed.query, 77)}...`
      : listed.query;
    const filters = [
      listed.parentFilter && `parent: ${listed.parentFilter}`,
      listed.kindFilter && `kind: ${listed.kindFilter}`,
      listed.idPrefixFilter && `id-prefix: ${listed.idPrefixFilter}`,
      listed.hasChildrenFilter && "has-children",
      queryLabel && `query: "${queryLabel}"${listed.openingOnly ? " (opening)" : ""}`
    ].filter(Boolean);
    const filterLabel = filters.length ? ` [${filters.join(", ")}]` : "";
    const caveatSuffix = scanCaveats.length ? `; caveats: ${scanCaveats.join(", ")}` : "";
    const scanNote = hasExtendedFilter
      ? (listed.stoppedEarly
        ? ` (scanned ${listed.scannedCount} of ${listed.candidateCount} matching candidates, newest first; pass --limit N for more${caveatSuffix})`
        : ` (scanned ${scanCaveats.length ? "" : "all "}${listed.scannedCount} of ${listed.candidateCount} candidates across ${listed.totalDiscovered} sessions${caveatSuffix})`)
      : (scanCaveats.length ? ` (caveats: ${scanCaveats.join(", ")})` : "");
    const rawHeader = `Recent Conversations (${listed.conversations.length} of ${listed.total} in ${dirLabel})${filterLabel}${scanNote}:`;
    const header = Buffer.byteLength(rawHeader, "utf8") > 1024 ? `${utf8SliceToBytes(rawHeader, 1021)}...` : rawHeader;
    const lines = [header];
    const makeClampFooter = (count) =>
      `... [Clamped at ~9 KB inline ceiling (showed ${count} of ${listed.conversations.length}); narrow with --top-level / --query / --limit, or pipe --json to jq] ...`;
    const maxTotalBytes = INLINE_SAFE_CHARS - 1;
    let usedBytes = Buffer.byteLength(header, "utf8");
    let shown = 0;
    for (const item of listed.conversations) {
      const row = formatListMarkdownRow(item, listed, Boolean(opts.lineage));
      const rowBytes = Buffer.byteLength(row, "utf8") + 1;
      const isLast = shown + 1 === listed.conversations.length;
      const footerBytes = isLast ? 0 : Buffer.byteLength(makeClampFooter(shown + 1), "utf8") + 1;
      if (usedBytes + rowBytes + footerBytes > maxTotalBytes) {
        if (shown === 0) {
          const avail = maxTotalBytes - usedBytes - 1 - (listed.conversations.length > 1 ? Buffer.byteLength(makeClampFooter(1), "utf8") + 1 : 0);
          if (avail > 20) { lines.push(utf8SliceToBytes(row, avail).trimEnd()); shown = 1; }
        }
        if (shown < listed.conversations.length) lines.push(makeClampFooter(shown));
        break;
      }
      lines.push(row);
      usedBytes += rowBytes;
      shown++;
    }
    if (listed.conversations.length === 0 && hasExtendedFilter) {
      lines.push("No matching conversations found.");
    }
    console.log(lines.join("\n"));
  },

  async export(sub, rest) {
    const { opts, positional } = parseTranscriptSubcommand(sub, rest, {
      booleans: ["sanitized", "visual", "pre-compaction", "force", "full", "json", "include-thinking", "redact", "redact-paths"],
      values: ["parent", "start", "end", "limit", "level", "max-chars", "out", "output", "file", "model", "max-pages", "out-dir"],
      multiValues: ["id"],
      optionalMultiValues: ["user-export"]
    });
    if ((!opts.id || opts.id.length === 0) && !opts.parent && !opts.file && positional.length >= 1) opts.id = [positional.shift()];
    const userExportVals = opts["user-export"] || [];
    const isUserExport = userExportVals.length > 0;
    const isVisual = Boolean(opts.visual);
    assertNoExtraPositionals(sub, positional);
    if (opts.parent !== undefined && !String(opts.parent).trim()) {
      throw new Error("Flag '--parent' must be a non-empty conversation ID or 'current'.");
    }

    const asJson = Boolean(opts.json);
    const { startStep, endStep } = parseStepRange(opts);
    const parsedLimit = parsePositiveInt(opts.limit, "limit");

    if (isUserExport) {
      if (userExportVals.length > 1) throw new Error("Flag '--user-export' may only be provided once.");
      const rawUserExportDir = userExportVals[0];
      if (rawUserExportDir !== null) {
        const trimmedDir = String(rawUserExportDir).trim();
        if (!trimmedDir) throw new Error("Flag '--user-export' requires a non-empty destination directory (or omit the value to use ~/.gemini/transcripts).");
        if (trimmedDir.startsWith("-")) throw new Error(`Invalid '--user-export' directory '${rawUserExportDir}': missing destination path before flag.`);
      }
      if (opts.sanitized !== undefined || isVisual || opts["pre-compaction"] !== undefined || opts.model !== undefined || opts["max-pages"] !== undefined || opts["out-dir"] !== undefined || opts.force !== undefined || opts.out !== undefined || opts.output !== undefined || opts.full !== undefined || opts["max-chars"] !== undefined) {
        throw new Error("Conflicting flags: '--user-export' writes unclamped indexed <convId>[-N].md files into a directory and cannot be combined with '--sanitized', '--visual', '--out'/'--output', '--full', or '--max-chars'.");
      }
      const rawLevel = opts.level === undefined ? "2" : String(opts.level);
      if (rawLevel !== "1" && rawLevel !== "2" && rawLevel !== "3") throw new Error(`Invalid '--level' value '${opts.level}': expected 1 (Conversation), 2 (Context), or 3 (Full).`);
      pendingErrorGrantContext = null;
      const res = await exportReadableTranscriptToDir({
        conversationIds: opts.id || [], parentId: opts.parent, filePath: opts.file, outDir: rawUserExportDir,
        startStep, endStep, limit: parsedLimit, level: Number(rawLevel), includeThinking: Boolean(opts["include-thinking"]), redact: Boolean(opts.redact), redactPaths: Boolean(opts["redact-paths"]), allowExternalPaths: false
      });
      if (res.isError) {
        const completed = res.files || [];
        const message = !asJson && completed.length
          ? `${res.text}\nAlready exported (do not repeat):\n${completed.map((f) => `- ${f.conversationId}: ${f.outputPath}`).join("\n")}`
          : res.text;
        emitError(message, asJson, {
          ...(res.candidates ? { candidates: res.candidates } : {}),
          ...(res.files ? { partial: res.partial, exportedCount: res.exportedCount, files: res.files, failedConversationId: res.failedConversationId, notAttemptedConversationIds: res.notAttemptedConversationIds } : {})
        }, { compact: Boolean(res.files) });
      }
      if (asJson) console.log(JSON.stringify(res));
      else if (res.files.length === 1) {
        const f = res.files[0];
        console.log(`[OK] Exported readable transcript (level ${f.level}: ${f.levelName}, ${f.exportedSteps} step(s), ${f.omittedSteps} omitted, ${f.lineCount} lines, ${f.bytesWritten} bytes) to: ${f.outputPath}`);
      } else {
        console.log([`[OK] Exported ${res.exportedCount} readable transcript(s) (level ${res.level}: ${res.levelName}) to: ${res.outputDir}`,
          ...res.files.map((f) => `- ${f.conversationId}: ${f.outputPath} (${f.exportedSteps} step(s), ${f.omittedSteps} omitted, ${f.lineCount} lines, ${f.bytesWritten} bytes)`)].join("\n"));
      }
      if (!asJson) {
        for (const f of res.files) if (f.cleanupWarning) console.error(`[WARN] ${f.cleanupWarning}`);
        if (!opts.redact && res.files.some((f) => f.potentialSecretsDetected)) console.error("[WARN] Potential credentials or secrets detected in exported transcript; re-run with '--redact' before sharing.");
      }
      return;
    }

    if (opts["include-thinking"] !== undefined) {
      throw new Error("Flag '--include-thinking' on 'transcript export' is only supported with '--user-export [dir]' (sanitized exports omit thinking blocks).");
    }
    if (opts.level !== undefined) throw new Error("Flag '--level' on 'transcript export' is only supported with '--user-export [dir]'.");
    if (opts.redact !== undefined || opts["redact-paths"] !== undefined) throw new Error("Flag '--redact'/'--redact-paths' on 'transcript export' is only supported with '--user-export [dir]'.");

    if (isVisual) {
      if (opts.sanitized !== undefined) {
        throw new Error("Conflicting flags: '--sanitized' and '--visual' are mutually exclusive on 'transcript export'.");
      }
      if (opts.out !== undefined || opts.output !== undefined || opts.full !== undefined || opts["max-chars"] !== undefined) {
        throw new Error("Conflicting flags: '--visual' writes PNG pages + factsheet.txt to a directory ('--out-dir') and cannot be combined with '--out'/'--output', '--full', or '--max-chars'.");
      }
      const callerIdForModel = resolveCallerEnvId();
      const pxModeInfo = resolveAgyPxModeWithSource();
      const canForceOff = !callerIdForModel && Boolean(opts.force);
      if (pxModeInfo.mode === "off" && !canForceOff) {
        pendingErrorGrantContext = null;
        const detail = `Visual Context Pack is disabled (${formatPxOffSource(pxModeInfo)}). Use '--sanitized' Markdown export or plain-text transcript commands instead.`;
        if (asJson) console.log(JSON.stringify({ applied: false, reason: "disabled_by_env", detail, notices: [] }));
        else console.log(`[Visual Pack Skipped: disabled_by_env] ${detail}`);
        return;
      }
      const maxPages = parsePositiveInt(opts["max-pages"], "max-pages");
      if (maxPages !== undefined && maxPages > PX_MAX_PAGES_HARD) {
        throw new Error(`Flag '--max-pages' cannot exceed ${PX_MAX_PAGES_HARD} (received '${opts["max-pages"]}').`);
      }
      const explicitFile = opts.file !== undefined ? String(opts.file).trim() : undefined;
      pendingErrorGrantContext = null;
      const res = await exportSanitizedTranscript({
        conversationIds: opts.id || [], parentId: opts.parent, filePath: explicitFile, sanitized: true,
        startStep, endStep, preCompaction: Boolean(opts["pre-compaction"]), limit: parsedLimit ?? 500,
        maxOutputChars: MAX_DEEP_OUTPUT_CHARS, allowDeep: true, outputFormat: "both", allowExternalPaths: false
      });
      if (res.isError) emitError(res.text || res.error, asJson, res.candidates ? { candidates: res.candidates } : {});
      const sessions = Array.isArray(res.sessions) ? res.sessions : [];
      const entries = [];
      const notices = [];
      let compactionCutoff = null;
      for (const s of sessions) {
        const rows = Array.isArray(s.rows) ? s.rows : [];
        if (s.preCompactionCutoff !== undefined) compactionCutoff = s.preCompactionCutoff;
        if (s.truncatedSteps && s.matchingSteps > rows.length) {
          const firstShown = rows[0]?.step;
          const lastShown = rows[rows.length - 1]?.step;
          notices.push(`Session ${s.convId}: showed ${rows.length} of ${s.matchingSteps} matching steps (${firstShown}..${lastShown}); pass --start/--end to inspect omitted ranges.`);
        }
        const unescapeTableCell = (s) => String(s || "").replace(/\\([|\\])/g, "$1");
        const bodyLines = rows.map((r) => {
          const role = r.role || r.type || "STEP";
          const statusTag = r.status && r.status !== "OK" && r.status !== "DONE" ? ` [${r.status}]` : "";
          const toolsRaw = unescapeTableCell(Array.isArray(r.tools) ? r.tools.join(", ") : String(r.tools || "")).trim();
          const tools = toolsRaw && toolsRaw !== "—" ? ` | tools: ${toolsRaw}` : "";
          const previewRaw = unescapeTableCell(String(r.summary || r.preview || r.content || "")).replace(/\s+/g, " ").trim();
          const preview = previewRaw && previewRaw !== "—" ? previewRaw : "";
          return `[Step ${r.step} | ${role}${statusTag}]${tools}${preview ? ` :: ${preview}` : ""}`;
        });
        if (bodyLines.length > 0) {
          const firstS = rows[0].step;
          const lastS = rows[rows.length - 1].step;
          entries.push({
            label: `transcript:${s.convId}`,
            header: `=== Sanitized Transcript Index ${s.convId} (Steps ${firstS}..${lastS}, ${rows.length}/${s.matchingSteps} rows${s.preCompactionCutoff !== undefined ? `, pre-compaction <= ${s.preCompactionCutoff}` : ""}) ===`,
            content: bodyLines.join("\n")
          });
        }
      }
      if (opts["pre-compaction"] && compactionCutoff === null && endStep === undefined) {
        notices.push("No CHECKPOINT compaction step found in selected transcript; packed full sanitized step index.");
      }
      if (entries.length === 0) {
        emitError("No transcript steps matched the requested selection for '--visual' export.", asJson);
      }
      const effectiveModel = opts.model || resolveCallerSessionModel(callerIdForModel);
      const { outBaseDir, isManaged } = resolveVisualOutBaseDir(opts["out-dir"]);
      const packed = packEntriesToVisual(entries, {
        model: effectiveModel,
        pxMode: pxModeInfo.mode,
        requireResolvedModel: Boolean(callerIdForModel),
        maxPages,
        allowTruncated: opts["max-pages"] !== undefined,
        outBaseDir,
        prune: isManaged,
        lineNumbers: false,
        minBytes: opts.force ? 0 : 12 * 1024,
        force: Boolean(opts.force)
      });
      if (!packed.applied) {
        if (asJson) {
          console.log(JSON.stringify({ applied: false, reason: packed.reason, detail: packed.detail, preCompactionCutoff: compactionCutoff, notices, fallbackText: res.text.slice(0, INLINE_SAFE_CHARS) }));
        } else {
          console.log(`[Visual Pack Skipped: ${packed.reason}] ${packed.detail}\n\n${res.text.slice(0, INLINE_SAFE_CHARS - 240)}`);
        }
        return;
      }
      if (asJson) {
        console.log(JSON.stringify({
          applied: true,
          preCompactionCutoff: compactionCutoff,
          notices,
          outDir: packed.outDir,
          pagePaths: packed.pagePaths,
          factsheetPath: packed.factsheetPath,
          manifestPath: packed.manifestPath,
          manifest: packed.manifest,
          ...clampFactsheetForJson(packed.factsheet.text, packed.factsheetPath)
        }, null, 2));
      } else {
        console.log(formatVisualPackSummary(packed, { maxInlineBytes: INLINE_SAFE_CHARS - 100, kind: "transcript", notices }));
      }
      return;
    }

    if (opts["pre-compaction"] !== undefined || opts.model !== undefined || opts["max-pages"] !== undefined || opts["out-dir"] !== undefined || opts.force !== undefined) {
      throw new Error("Flags '--pre-compaction', '--model', '--max-pages', '--out-dir', and '--force' on 'transcript export' require '--visual'.");
    }
    const { explicitFile, rawOut, safeOutPath, allowDeep, effectiveMaxChars } = parseOutputOptions(opts);
    pendingErrorGrantContext = null;
    const res = await exportSanitizedTranscript({
      conversationIds: opts.id || [], parentId: opts.parent, filePath: explicitFile, sanitized: Boolean(opts.sanitized),
      startStep, endStep, limit: parsedLimit,
      maxOutputChars: effectiveMaxChars, allowDeep, outputFormat: asJson ? "json" : "markdown", allowExternalPaths: false
    });
    emitTranscriptResult(res, asJson, rawOut, safeOutPath, {
      label: "sanitized transcript export",
      customMessage: safeOutPath
        ? ({ lineCount, bytesWritten }) => `[OK] Exported sanitized transcript index (${res.exportedCount} session(s), ${lineCount} lines, ${bytesWritten} bytes) to: ${safeOutPath}`
        : undefined,
      maxBytes: effectiveMaxChars,
      allowDeep
    });
  },

  async access(sub, rest) {
    const { opts, positional } = parseTranscriptSubcommand(sub, rest, {
      booleans: ["status", "off", "deny-children", "on", "reset", "self-only", "json"],
      values: ["mode", "allow", "deny", "ttl"]
    });
    if (positional.length === 1 && !opts.status && !opts.off && !opts["deny-children"] && !opts.on && !opts.reset && !opts["self-only"] && opts.mode === undefined) {
      const mapped = ACCESS_POSITIONAL_FLAGS[positional[0].toLowerCase()];
      if (!mapped) throw new Error(`Unexpected positional argument '${positional[0]}' for 'transcript ${sub}'.`);
      opts[mapped] = true;
      positional.shift();
    }
    assertNoExtraPositionals(sub, positional);
    const hasMutationFlag =
      Boolean(opts.off || opts["deny-children"] || opts.on || opts.reset || opts["self-only"]) ||
      opts.mode !== undefined || opts.allow !== undefined || opts.deny !== undefined || opts.ttl !== undefined;
    if (opts.status && hasMutationFlag) {
      throw new Error("Conflicting flags: '--status' cannot be combined with policy mutation flags.");
    }
    pendingErrorGrantContext = null;
    const res = manageTranscriptAccessPolicy({
      status: Boolean(opts.status) || !hasMutationFlag,
      off: Boolean(opts.off), denyChildren: Boolean(opts["deny-children"]), on: Boolean(opts.on),
      reset: Boolean(opts.reset), selfOnly: Boolean(opts["self-only"]),
      mode: opts.mode, allow: opts.allow, deny: opts.deny, ttl: opts.ttl
    });
    if (opts.json) {
      const { text, ...payload } = res;
      console.log(JSON.stringify(payload, null, 2));
    } else {
      console.log(res.text);
    }
  }
};

async function handleTranscriptCommand(argv) {
  const sub = argv[0];
  if (!sub || sub === "--help" || sub === "-h" || sub === "help") {
    if (argv.length > 1) {
      throw new Error("Conflicting flags: '--help' cannot be combined with operational flags or arguments.");
    }
    printSubcommandHelp("transcript");
    process.exit(0);
  }
  const canonical = HELP_ALIASES[sub] || sub;
  const handler = TRANSCRIPT_HANDLERS[canonical];
  if (!handler) {
    throw new Error(`Unknown transcript subcommand '${sub}'. Expected read, query, step, analyze, health, list, export, or access.`);
  }
  await handler(sub, argv.slice(1));
}

function parseLifecycleCmd(cmdLabel, rest, booleans = []) {
  const { opts, positional } = parseFlags(rest, { booleans: new Set(booleans), values: new Set() });
  if (opts.help) {
    assertCleanHelp(opts, positional);
    printSubcommandHelp(cmdLabel);
    process.exit(0);
  }
  if (positional.length > 0) {
    throw new Error(`Unexpected arguments for '${cmdLabel}': ${positional.join(" ")}`);
  }
  return opts;
}

const PACK_SKIP_DIRS = new Set([".git", "node_modules", "dist", "build", ".next", "target", "site", ".cache", ".system_generated", "scratch", "wt"]);

/** RegExp-free linear-time glob matcher supporting '*', '**', and '?' (zero regex injection / ReDoS). */
function matchSimpleGlobSegment(pat, str) {
  let p = 0, s = 0, star = -1, match = 0;
  while (s < str.length) {
    if (p < pat.length && (pat[p] === "?" || pat[p] === str[s])) { p++; s++; }
    else if (p < pat.length && pat[p] === "*") { star = p++; match = s; }
    else if (star !== -1) { p = star + 1; s = ++match; }
    else return false;
  }
  while (p < pat.length && pat[p] === "*") p++;
  return p === pat.length;
}

function matchPathSegmentsGlob(patSegs, pathSegs) {
  const memo = new Map();
  const stride = pathSegs.length + 1;
  const dp = (pi, si) => {
    const key = pi * stride + si;
    if (memo.has(key)) return memo.get(key);
    let ok = false;
    if (pi === patSegs.length) ok = si === pathSegs.length;
    else if (patSegs[pi] === "**") {
      ok = dp(pi + 1, si) || (si < pathSegs.length && dp(pi, si + 1));
    } else if (si < pathSegs.length && matchSimpleGlobSegment(patSegs[pi], pathSegs[si])) {
      ok = dp(pi + 1, si + 1);
    }
    memo.set(key, ok);
    return ok;
  };
  return dp(0, 0);
}

function matchPackGlob(pattern, relPath) {
  const fold = (s) => (process.platform === "win32" ? s.toLowerCase() : s);
  const normPath = fold(relPath.replace(/\\/g, "/").replace(/^\.\//, ""));
  const normPat = fold(String(pattern || "").replace(/\\/g, "/").replace(/^\.\//, ""));
  if (!normPat) return false;
  if (!normPat.includes("/")) return matchSimpleGlobSegment(normPat, path.posix.basename(normPath));
  return matchPathSegmentsGlob(normPat.split("/"), normPath.split("/"));
}

function isProtectedPackSourcePath(absPath, callerConvId) {
  const canon = resolveRealOrAncestorPath(absPath);
  if (isProtectedVisualTargetPath(canon)) return true;
  const brainDirs = getBrainDirs();
  const matchedBrain = isContainedInAnyBrainDir(canon, brainDirs);
  if (matchedBrain) {
    const targetConv = extractConvId(canon, { strictBrainContainment: true, brainDir: matchedBrain });
    if (!callerConvId || targetConv !== callerConvId) return true;
  }
  return false;
}

function isLexicallyInsideDir(absTarget, baseDir) {
  if (!absTarget || !baseDir) return false;
  const fold = (p) => (process.platform === "win32" || process.platform === "darwin" ? p.toLowerCase() : p);
  const rel = path.relative(fold(path.resolve(baseDir)), fold(path.resolve(absTarget)));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function detectGitRepoRoot(dirPath) {
  const res = spawnSync("git", ["-c", "core.safecrlf=false", "rev-parse", "--show-toplevel"], {
    cwd: dirPath,
    encoding: "utf8",
    maxBuffer: 64 * 1024
  });
  if (res.status !== 0 || res.error) return "";
  return String(res.stdout || "").replace(/[\r\n]+$/, "");
}

function resolveCallerSessionModel(callerConvId) {
  if (!callerConvId || !STRICT_UUID_RE.test(callerConvId)) return "";
  for (const bDir of getBrainDirs()) {
    const tp = path.join(bDir, callerConvId, ".system_generated", "logs", "transcript.jsonl");
    const m = readLastModelFromTranscript(tp);
    if (m) return m;
  }
  return "";
}

function listGitNonIgnoredFiles(gitRoot, targetDir) {
  const relDir = path.relative(gitRoot, targetDir).replace(/\\/g, "/");
  const args = ["--literal-pathspecs", "-c", "core.safecrlf=false", "ls-files", "--cached", "--others", "--exclude-standard", "-z"];
  if (relDir && relDir !== ".") args.push("--", relDir);
  const res = spawnSync("git", args, {
    cwd: gitRoot,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024
  });
  if (res.status !== 0 || res.error || typeof res.stdout !== "string") {
    const detail = String(res.error?.code === "ENOBUFS" ? "ENOBUFS (output exceeded 32 MiB)" : (res.stderr || res.error?.message || `exit ${res.status}`)).trim();
    return { ok: false, files: null, error: detail };
  }
  return { ok: true, files: res.stdout.split("\0").filter((s) => s.length > 0).sort((a, b) => a.localeCompare(b)), error: null };
}

function resolveVisualOutBaseDir(explicitOutDir) {
  const callerId = resolveCallerEnvId();
  if (explicitOutDir !== undefined && explicitOutDir !== null) {
    const raw = String(explicitOutDir).trim();
    if (!raw || raw.includes("\0")) {
      throw new Error(`Invalid '--out-dir' '${explicitOutDir}': path must be a non-empty literal directory without NUL bytes.`);
    }
    if (/^~/.test(raw)) {
      throw new Error(`Invalid '--out-dir' '${raw}': leading '~' is not expanded; pass an explicit directory path.`);
    }
    if (hasUncOrDevicePrefix(raw) || /^\\/.test(raw)) {
      throw new Error(`Invalid '--out-dir' '${raw}': UNC, device, and leading-backslash paths are prohibited.`);
    }
    if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(raw)) {
      throw new Error(`Invalid '--out-dir' '${raw}': path traversal ('..') is prohibited.`);
    }
    const resolved = path.resolve(process.cwd(), raw);
    const canon = resolveRealOrAncestorPath(resolved);
    if (hasUncOrDevicePrefix(resolved) || hasUncOrDevicePrefix(canon)) {
      throw new Error(`Invalid '--out-dir' '${raw}': UNC and device paths are prohibited.`);
    }
    if (canon === path.parse(canon).root) {
      throw new Error(`Refusing '--out-dir' at filesystem root: '${canon}'.`);
    }
    if (isProtectedVisualTargetPath(canon)) {
      throw new Error(`Refusing '--out-dir' inside protected internal, governance, credential, or benchmark directory: '${canon}'.`);
    }
    const bDirs = getBrainDirs();
    const matchedBrain = isContainedInAnyBrainDir(canon, bDirs);
    if (matchedBrain) {
      const targetConv = extractConvId(canon, { strictBrainContainment: true, brainDir: matchedBrain });
      const ownScratch = callerId && targetConv === callerId
        ? resolveRealOrAncestorPath(path.join(matchedBrain, callerId, "scratch"))
        : "";
      if (!ownScratch || !isContainedInDir(canon, ownScratch, { allowEqual: true })) {
        throw new Error(`Refusing '--out-dir' inside Antigravity brain directory outside own scratch/: '${canon}'.`);
      }
    }
    if (callerId && callerId !== "global") {
      const accessEval = evaluateCallerTranscriptAccessFromLineage(callerId, null, { brainDirs: bDirs });
      if (accessEval.error) {
        throw new Error(accessEval.error);
      }
      if (accessEval.mode === "self-only" && !isSafeSelfOnlyOutPath(raw, resolved, callerId, { cwd: process.cwd(), allowEqual: true })) {
        throw new Error(`Refusing '--out-dir' '${raw}': in self-only mode, output must stay under '<workspace>/scratch/' or '<brainDir>/${callerId}/scratch/'.`);
      }
    }
    // Preserve lexical path so packEntriesToVisual rejects non-system symlinks instead of dereferencing them.
    return { outBaseDir: resolved, isManaged: false };
  }
  if (callerId && STRICT_UUID_RE.test(callerId)) {
    const bDirs = getBrainDirs();
    const matched = bDirs.find((b) => fs.existsSync(path.join(b, callerId))) || bDirs[0];
    if (matched) return { outBaseDir: path.join(matched, callerId, "scratch", "px"), isManaged: true };
  }
  return { outBaseDir: path.join(getProfileHomeDir(), ".gemini", "cache", "agy-context-px"), isManaged: true };
}

const MAX_PACK_FILES = 256;
const MAX_PACK_DEPTH = 16;
const MAX_PACK_SKIPPED_EXAMPLES = 64;

function createSkippedCollector(maxExamples = MAX_PACK_SKIPPED_EXAMPLES) {
  const examples = [];
  const capSummaries = [];
  let totalCount = 0;
  let capTotal = 0;
  return {
    add(label, reason) {
      totalCount++;
      if (examples.length < maxExamples) examples.push({ label, reason });
    },
    addCapSummary(label, reason, omittedCount = 1) {
      const n = Math.max(1, omittedCount);
      totalCount += n;
      capTotal += n;
      capSummaries.push({ label, reason });
    },
    merge(other) {
      if (!other) return;
      totalCount += other.totalCount;
      capTotal += other.capTotal;
      for (const item of other.examples) {
        if (examples.length < maxExamples) examples.push(item);
      }
      for (const cap of other.capSummaries) capSummaries.push(cap);
    },
    get examples() { return examples; },
    get capSummaries() { return capSummaries; },
    get totalCount() { return totalCount; },
    get capTotal() { return capTotal; },
    toArray() {
      const out = examples.slice();
      const nonCapOverflow = Math.max(0, totalCount - capTotal - examples.length);
      if (nonCapOverflow > 0) {
        out.push({ label: `+${nonCapOverflow} more skipped file(s)`, reason: "skipped_overflow" });
      }
      for (const cap of capSummaries) out.push(cap);
      return out;
    }
  };
}

function isRelativeContained(rel) {
  return Boolean(rel && rel !== ".." && !rel.startsWith("../") && !rel.startsWith("..\\") && !path.isAbsolute(rel));
}

function collectPackFiles(targets, { includes = [], excludes = [], callerConvId = null, baseDir = process.cwd(), containmentRoot = "" } = {}) {
  const files = [];
  const skipCollector = createSkippedCollector(MAX_PACK_SKIPPED_EXAMPLES);
  const seen = new Set();
  let omittedByFileCap = 0;
  let omittedByDepthCap = 0;
  let depthExamples = 0;

  const recordSkip = (label, reason) => skipCollector.add(label, reason);

  const realBaseDir = realOrNull(baseDir) || path.resolve(baseDir);
  const toLabel = (absPath) => {
    let rel = path.relative(baseDir, absPath);
    if (!isRelativeContained(rel)) {
      rel = path.relative(realBaseDir, realOrNull(absPath) || absPath);
    }
    return isRelativeContained(rel) ? rel.replace(/\\/g, "/") : path.basename(absPath);
  };

  const effectiveRoot = containmentRoot || baseDir;
  const realEffectiveRoot = effectiveRoot ? (realOrNull(effectiveRoot) || path.resolve(effectiveRoot)) : "";
  const gitRootByDirCache = new Map();
  const getCachedRealGitRoot = (dirPath) => {
    const key = path.resolve(dirPath);
    if (gitRootByDirCache.has(key)) return gitRootByDirCache.get(key);
    const detected = detectGitRepoRoot(key);
    const real = detected ? (realOrNull(detected) || path.resolve(detected)) : "";
    gitRootByDirCache.set(key, real);
    return real;
  };
  const ownScratchRoots = callerConvId && STRICT_UUID_RE.test(callerConvId)
    ? getBrainDirs().map((b) => resolveRealOrAncestorPath(path.join(b, callerConvId, "scratch"))).filter(Boolean)
    : [];
  const isInAllowedSessionRoot = (realTarget) =>
    isContainedInDir(realTarget, effectiveRoot) ||
    ownScratchRoots.some((sr) => isContainedInDir(realTarget, sr, { allowEqual: true }));
  const isTargetUnderRoot = (absPath) =>
    Boolean(effectiveRoot) && (isLexicallyInsideDir(absPath, effectiveRoot) || isContainedInDir(path.dirname(absPath), effectiveRoot));

  const pushFile = (absPath, { fromWalk = false, isSymlink = false, localRoot = "", localGitRoot = undefined } = {}) => {
    const realTarget = realOrNull(absPath);
    if (!realTarget) {
      recordSkip(toLabel(absPath), "unreadable");
      return;
    }
    if (seen.has(realTarget)) return;
    if (isProtectedPackSourcePath(absPath, callerConvId) || isProtectedPackSourcePath(realTarget, callerConvId)) {
      if (fromWalk) return;
      throw new Error(`Refusing to pack protected Antigravity internal/state/config/credential path: '${absPath}'.`);
    }
    const checkRoot = localRoot || (isTargetUnderRoot(absPath) ? effectiveRoot : (isSymlink ? path.dirname(absPath) : ""));
    if (checkRoot && !isContainedInDir(realTarget, checkRoot)) {
      if (fromWalk) {
        recordSkip(toLabel(absPath), "symlink_escape");
        return;
      }
      throw new Error(`Refusing symlink escaping workspace root: '${absPath}' -> '${realTarget}'.`);
    }
    if (callerConvId && !isInAllowedSessionRoot(realTarget)) {
      if (fromWalk) {
        recordSkip(toLabel(absPath), "outside_workspace");
        return;
      }
      throw new Error(`Refusing path outside workspace containment root '${effectiveRoot}': '${absPath}'.`);
    }
    seen.add(realTarget);
    const label = toLabel(absPath);
    if (includes.length > 0 && !includes.some((g) => matchPackGlob(g, label))) return;
    if (excludes.length > 0 && excludes.some((g) => matchPackGlob(g, label))) return;
    const candidateRoots = [];
    if (realEffectiveRoot) candidateRoots.push(realEffectiveRoot);
    for (const sr of ownScratchRoots) candidateRoots.push(sr);
    let relForSecretCheck = "";
    for (const root of candidateRoots) {
      const relCand = path.relative(root, realTarget).replace(/\\/g, "/");
      if (isRelativeContained(relCand)) {
        relForSecretCheck = relCand;
        break;
      }
    }
    if (!relForSecretCheck) {
      const realTargetGit = localGitRoot !== undefined ? localGitRoot : getCachedRealGitRoot(path.dirname(realTarget));
      if (realTargetGit) {
        const relCand = path.relative(realTargetGit, realTarget).replace(/\\/g, "/");
        if (isRelativeContained(relCand)) relForSecretCheck = relCand;
      }
    }
    if (!relForSecretCheck && localRoot) {
      const realLocalRoot = realOrNull(localRoot) || path.resolve(localRoot);
      const relCand = path.relative(realLocalRoot, realTarget).replace(/\\/g, "/");
      if (isRelativeContained(relCand)) {
        const localBase = path.basename(realLocalRoot);
        relForSecretCheck = localBase ? `${localBase}/${relCand}` : relCand;
      }
    }
    const pathSkip =
      isSkippablePackPath(label) ||
      (relForSecretCheck
        ? (isSkippablePackPath(relForSecretCheck) || isSkippablePackPath(realTarget, { checkDirSegments: false }))
        : isSkippablePackPath(realTarget));
    if (pathSkip) {
      recordSkip(label, pathSkip);
      return;
    }
    if (fromWalk && files.length >= MAX_PACK_FILES) {
      omittedByFileCap++;
      return;
    }
    files.push({ absPath, realPath: realTarget, isSymlink, label });
  };

  const walkDir = (dirPath, depth = 0, localRoot = "", localGitRoot = undefined) => {
    if (depth > MAX_PACK_DEPTH) {
      omittedByDepthCap++;
      if (depthExamples < 5) {
        recordSkip(toLabel(dirPath), "max_depth_cap");
        depthExamples++;
      }
      return;
    }
    let ents = [];
    try { ents = fs.readdirSync(dirPath, { withFileTypes: true }); } catch { return; }
    ents.sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of ents) {
      if (ent.isSymbolicLink()) continue;
      const full = path.join(dirPath, ent.name);
      if (ent.isDirectory()) {
        if (PACK_SKIP_DIRS.has(ent.name)) continue;
        walkDir(full, depth + 1, localRoot, localGitRoot);
      } else if (ent.isFile()) {
        pushFile(full, { fromWalk: true, isSymlink: false, localRoot, localGitRoot });
      }
    }
  };

  const foldCmpPath = (p) => (process.platform === "win32" || process.platform === "darwin" ? p.toLowerCase() : p);
  const visitedGitDirs = new Set();

  const walkDirectoryTarget = (dirPath, baseDepth = 0) => {
    const realDir = realOrNull(dirPath) || path.resolve(dirPath);
    const visitKey = foldCmpPath(realDir);
    if (visitedGitDirs.has(visitKey)) return;
    visitedGitDirs.add(visitKey);
    const gitRoot = detectGitRepoRoot(realDir);
    const realGitRoot = gitRoot ? (realOrNull(gitRoot) || path.resolve(gitRoot)) : "";
    if (realGitRoot && isContainedInDir(realDir, realGitRoot)) {
      const gitRes = listGitNonIgnoredFiles(realGitRoot, realDir);
      if (!gitRes.ok) {
        throw new Error(`Refusing to scan Git repository '${realDir}' without .gitignore filtering (git ls-files failed: ${gitRes.error}). Pass narrower subdirectories or explicit file paths.`);
      }
      const gitFiles = gitRes.files;
      const seenOverDepth = new Set();
      for (const rel of gitFiles) {
        const full = path.resolve(realGitRoot, rel);
        const relFromTarget = path.relative(realDir, full).replace(/\\/g, "/");
        if (relFromTarget === "" && gitFiles.length === 1 && foldCmpPath(full) === foldCmpPath(realDir) && foldCmpPath(realDir) !== foldCmpPath(realGitRoot)) {
          let lstSelf;
          try { lstSelf = fs.lstatSync(full); } catch { continue; }
          if (!lstSelf.isSymbolicLink() && lstSelf.isDirectory() && !isProtectedPackSourcePath(full, callerConvId)) {
            const subLabel = toLabel(full);
            if (!(excludes.length > 0 && excludes.some((g) => matchPackGlob(g, subLabel)))) {
              recordSkip(subLabel, "uninitialized_submodule");
            }
          }
          continue;
        }
        if (!isRelativeContained(relFromTarget)) continue;
        const segs = relFromTarget.split("/").filter(Boolean);
        const parentSegs = segs.slice(0, -1);
        if (parentSegs.some((seg) => PACK_SKIP_DIRS.has(seg))) continue;
        if (baseDepth + parentSegs.length > MAX_PACK_DEPTH) {
          const overflowIdx = Math.max(1, MAX_PACK_DEPTH - baseDepth + 1);
          const overflowDir = parentSegs.slice(0, overflowIdx).join("/");
          if (!seenOverDepth.has(overflowDir)) {
            seenOverDepth.add(overflowDir);
            omittedByDepthCap++;
            if (depthExamples < 5) {
              recordSkip(toLabel(path.join(realDir, overflowDir)), "max_depth_cap");
              depthExamples++;
            }
          }
          continue;
        }
        let lst;
        try { lst = fs.lstatSync(full); } catch { continue; }
        if (lst.isSymbolicLink()) continue;
        if (lst.isDirectory()) {
          if (PACK_SKIP_DIRS.has(segs[segs.length - 1])) continue;
          if (isProtectedPackSourcePath(full, callerConvId)) continue;
          const realSub = realOrNull(full);
          if (!realSub || !isContainedInDir(realSub, realDir)) {
            recordSkip(toLabel(full), "symlink_escape");
            continue;
          }
          if (callerConvId && !isInAllowedSessionRoot(realSub)) {
            recordSkip(toLabel(full), "outside_workspace");
            continue;
          }
          const nextDepth = baseDepth + segs.length;
          if (nextDepth > MAX_PACK_DEPTH) {
            omittedByDepthCap++;
            if (depthExamples < 5) {
              recordSkip(toLabel(full), "max_depth_cap");
              depthExamples++;
            }
            continue;
          }
          const subGitRoot = detectGitRepoRoot(realSub);
          const realSubGitRoot = subGitRoot ? (realOrNull(subGitRoot) || path.resolve(subGitRoot)) : "";
          if (realSubGitRoot && foldCmpPath(realSubGitRoot) === foldCmpPath(realSub) && foldCmpPath(realSubGitRoot) !== foldCmpPath(realGitRoot)) {
            walkDirectoryTarget(realSub, nextDepth);
          } else {
            const subLabel = toLabel(full);
            if (!(excludes.length > 0 && excludes.some((g) => matchPackGlob(g, subLabel)))) {
              recordSkip(subLabel, "uninitialized_submodule");
            }
          }
          continue;
        }
        if (!lst.isFile()) continue;
        pushFile(full, { fromWalk: true, isSymlink: false, localRoot: realDir, localGitRoot: realGitRoot });
      }
      return;
    }
    walkDir(dirPath, baseDepth, realDir, "");
  };

  for (const rawTarget of targets) {
    const resolved = path.resolve(baseDir, rawTarget);
    if (isProtectedPackSourcePath(resolved, callerConvId)) {
      throw new Error(`Refusing to pack protected Antigravity internal/state/config/credential path: '${rawTarget}'.`);
    }
    let lst;
    try { lst = fs.lstatSync(resolved); } catch {
      recordSkip(rawTarget, "not_found");
      continue;
    }
    const isSymlink = lst.isSymbolicLink();
    const realTarget = realOrNull(resolved);
    if (!realTarget) {
      recordSkip(rawTarget, "not_found");
      continue;
    }
    if (isProtectedPackSourcePath(realTarget, callerConvId)) {
      throw new Error(`Refusing to pack protected Antigravity internal/state/config/credential path: '${rawTarget}'.`);
    }
    const targetCheckRoot = isTargetUnderRoot(resolved) ? effectiveRoot : (isSymlink ? path.dirname(resolved) : "");
    if (targetCheckRoot && !isContainedInDir(realTarget, targetCheckRoot)) {
      throw new Error(`Refusing symlink escaping workspace root: '${rawTarget}' -> '${realTarget}'.`);
    }
    if (callerConvId && !isInAllowedSessionRoot(realTarget)) {
      throw new Error(`Refusing path outside workspace containment root '${effectiveRoot}': '${rawTarget}'.`);
    }
    let st = lst;
    if (isSymlink) {
      try { st = fs.statSync(resolved); } catch {
        recordSkip(rawTarget, "not_found");
        continue;
      }
    }
    if (st.isDirectory()) walkDirectoryTarget(resolved);
    else if (st.isFile()) pushFile(resolved, { fromWalk: false, isSymlink, localRoot: targetCheckRoot });
  }
  if (omittedByFileCap > 0) {
    skipCollector.addCapSummary(`+${omittedByFileCap} eligible file(s)`, "max_file_cap", omittedByFileCap);
  }
  return { files, skipCollector, omittedByFileCap, omittedByDepthCap };
}

function handlePackCommand(rest) {
  const { opts, positional } = parseFlags(rest, {
    booleans: ["git", "force", "json", "no-line-numbers"],
    values: ["diff", "model", "max-pages", "out-dir", "set-mode"],
    multiValues: ["include", "exclude"]
  });
  if (opts.help) {
    assertCleanHelp(opts, positional);
    printSubcommandHelp("pack");
    process.exit(0);
  }
  const asJson = Boolean(opts.json);
  const callerConvId = resolveCallerEnvId();
  if (opts["set-mode"] !== undefined) {
    if (callerConvId) {
      throw new Error("Changing persistent Visual Context Pack mode ('--set-mode') is only allowed from a user terminal, not inside autonomous sessions.");
    }
    if (
      positional.length > 0 ||
      opts.git || opts.diff !== undefined || opts.model !== undefined || opts["max-pages"] !== undefined ||
      opts["out-dir"] !== undefined || opts["no-line-numbers"] || opts.force ||
      (opts.include && opts.include.length > 0) || (opts.exclude && opts.exclude.length > 0)
    ) {
      throw new Error("Conflicting flags: '--set-mode <auto|manual|off>' cannot be combined with packing paths or render flags.");
    }
    const saved = writePersistedPxMode(opts["set-mode"]);
    if (asJson) console.log(JSON.stringify({ ok: true, mode: saved.mode, configPath: saved.configPath }, null, 2));
    else console.log(`[OK] Visual Context Pack default mode set to '${saved.mode}' (${saved.configPath}). Environment variable AGY_PX_MODE still overrides when set.`);
    return;
  }
  const pxModeInfo = resolveAgyPxModeWithSource();
  const pxMode = pxModeInfo.mode;
  const canForceOff = !callerConvId && Boolean(opts.force);
  if (pxMode === "off" && !canForceOff) {
    const offSrc = formatPxOffSource(pxModeInfo);
    const detail = callerConvId
      ? `Visual Context Pack is disabled (${offSrc}). Use bounded plain-text read_file slices instead.`
      : `Visual Context Pack is disabled (${offSrc}). Use plain text read_file or pass --force in a terminal to override.`;
    if (asJson) console.log(JSON.stringify({ applied: false, reason: "disabled_by_env", detail, skipped: [], skippedTotal: 0 }, null, 2));
    else console.log(`[Visual Pack Skipped: disabled_by_env] ${detail}`);
    return;
  }
  const maxPages = parsePositiveInt(opts["max-pages"], "max-pages");
  if (maxPages !== undefined && maxPages > PX_MAX_PAGES_HARD) {
    throw new Error(`Flag '--max-pages' cannot exceed ${PX_MAX_PAGES_HARD} (received '${opts["max-pages"]}').`);
  }
  if (opts.git && opts.diff !== undefined) {
    throw new Error("Conflicting flags: pass either '--git' or '--diff <ref>', not both.");
  }

  const atlas = loadSpleenAtlas();
  const entries = [];
  const skipCollector = createSkippedCollector(MAX_PACK_SKIPPED_EXAMPLES);
  const notices = [];
  let totalBytes = 0;

  const appendCollectedPackEntries = (collectedFiles) => {
    for (const f of collectedFiles) {
      if (totalBytes >= PX_MAX_TOTAL_SOURCE_BYTES) { skipCollector.add(f.label, "total_byte_cap"); continue; }
      let opened;
      try { opened = openRegularFile(f.absPath, { followSymlinks: Boolean(f.isSymlink), expectedPath: f.realPath }); } catch {
        skipCollector.add(f.label, "unreadable");
        continue;
      }
      if (!opened) { skipCollector.add(f.label, "unreadable"); continue; }
      try {
        const buf = readBoundedFile(opened, PX_MAX_FILE_BYTES);
        const cls = classifyPackFile(f.label, buf, atlas);
        if (!cls.eligible) { skipCollector.add(f.label, cls.reason); continue; }
        entries.push({ label: f.label, content: cls.text });
        totalBytes += buf.length;
      } catch (err) {
        skipCollector.add(f.label, err?.code === "EFBIG" ? "oversized" : "unreadable");
      } finally {
        fs.closeSync(opened.fd);
      }
    }
  };

  if (opts.git || opts.diff !== undefined) {
    const ref = opts.diff !== undefined ? String(opts.diff).trim() : "HEAD";
    if (!ref || ref.startsWith("-")) throw new Error(`Invalid git diff ref '${ref}'.`);
    const gitRoot = detectGitRepoRoot(process.cwd());
    if (!gitRoot) {
      const probeGit = spawnSync("git", ["--version"], { encoding: "utf8" });
      if (probeGit.error?.code === "ENOENT") {
        throw new Error("Git executable not found on PATH (required for '--git' and '--diff').");
      }
      throw new Error("Not inside a Git repository (required for '--git' and '--diff').");
    }
    const realGitRoot = realOrNull(gitRoot) || path.resolve(gitRoot);
    const foldPath = (s) => (process.platform === "win32" ? s.toLowerCase() : s);
    const scopePrefixes = [];
    for (const rawTarget of positional) {
      const absTarget = path.resolve(process.cwd(), rawTarget);
      if (isProtectedPackSourcePath(absTarget, callerConvId)) {
        throw new Error(`Refusing to pack protected Antigravity internal/state/config/credential path: '${rawTarget}'.`);
      }
      const canonTarget = resolveRealOrAncestorPath(absTarget);
      const rel = path.relative(realGitRoot, canonTarget).replace(/\\/g, "/").replace(/\/+$/, "");
      if (rel && !isRelativeContained(rel)) {
        throw new Error(`Path '${rawTarget}' is outside Git repository root '${gitRoot}'.`);
      }
      scopePrefixes.push(rel === "." ? "" : foldPath(rel));
    }
    const matchesScope = (label) => {
      if (scopePrefixes.length === 0) return true;
      const folded = foldPath(label);
      return scopePrefixes.some((p) => p === "" || folded === p || folded.startsWith(`${p}/`));
    };

    const isRangeRef = ref.includes("..");
    const refCheck = isRangeRef
      ? { status: 0, error: null }
      : spawnSync("git", ["-c", "core.safecrlf=false", "rev-parse", "--verify", "--quiet", `${ref}^{commit}`], {
          cwd: gitRoot, encoding: "utf8", maxBuffer: 64 * 1024
        });
    if (refCheck.error?.code === "ENOENT") {
      throw new Error("Git executable not found on PATH (required for '--git' and '--diff').");
    }
    const hasCommitRef = refCheck.status === 0;
    if (!hasCommitRef && opts.diff !== undefined) {
      throw new Error(`Git ref '${ref}' does not exist in this repository (unborn HEAD or unknown ref).`);
    }

    const includes = opts.include || [];
    const excludes = opts.exclude || [];
    const diffNameArgs = hasCommitRef
      ? ["-c", "core.safecrlf=false", "diff", "-M", "-C", "--name-status", "-z", ref, "--"]
      : ["-c", "core.safecrlf=false", "diff", "-M", "-C", "--cached", "--name-status", "-z"];
    const changedRes = spawnSync("git", diffNameArgs, {
      cwd: gitRoot, encoding: "utf8", maxBuffer: 2 * 1024 * 1024
    });
    if (changedRes.error || changedRes.status !== 0) {
      const detail = String(changedRes.stderr || changedRes.error?.message || "git diff --name-status failed").trim();
      throw new Error(`Failed to list git changes for '${ref}': ${detail}`);
    }
    const rawFields = String(changedRes.stdout || "").split("\0");
    const safeDiffSet = new Set();
    const checkDiffPathRejection = (rel) => {
      const abs = path.resolve(gitRoot, rel);
      const label = rel.replace(/\\/g, "/");
      const realAbs = realOrNull(abs);
      if (isProtectedPackSourcePath(abs, callerConvId) || (realAbs && isProtectedPackSourcePath(realAbs, callerConvId))) {
        return { label, reason: "protected" };
      }
      const realRelGit = realAbs ? path.relative(realGitRoot, realAbs).replace(/\\/g, "/") : "";
      const pathSkip =
        isSkippablePackPath(label) ||
        (isRelativeContained(realRelGit) ? isSkippablePackPath(realRelGit) : null) ||
        (realAbs && isSkippablePackPath(realAbs, { checkDirSegments: false }));
      if (pathSkip) return { label, reason: pathSkip };
      return null;
    };
    const acceptSafeDiffPath = (rel) => {
      const label = rel.replace(/\\/g, "/");
      if (!matchesScope(label)) return;
      if (includes.length > 0 && !includes.some((g) => matchPackGlob(g, label))) return;
      if (excludes.length > 0 && excludes.some((g) => matchPackGlob(g, label))) return;
      safeDiffSet.add(rel);
    };
    for (let i = 0; i < rawFields.length; ) {
      const status = rawFields[i++];
      if (!status) continue;
      if (status[0] === "R" || status[0] === "C") {
        const oldRel = rawFields[i++];
        const newRel = rawFields[i++];
        if (!oldRel || !newRel) continue;
        const oldLabel = oldRel.replace(/\\/g, "/");
        const newLabel = newRel.replace(/\\/g, "/");
        if (!matchesScope(oldLabel) && !matchesScope(newLabel)) continue;
        const oldRej = checkDiffPathRejection(oldRel);
        const newRej = checkDiffPathRejection(newRel);
        if (oldRej || newRej) {
          const reason = (oldRej || newRej).reason;
          skipCollector.add(oldLabel, oldRej ? oldRej.reason : reason);
          skipCollector.add(newLabel, newRej ? newRej.reason : reason);
          continue;
        }
        if (status[0] === "R") acceptSafeDiffPath(oldRel);
        acceptSafeDiffPath(newRel);
      } else {
        const rel = rawFields[i++];
        if (!rel) continue;
        const label = rel.replace(/\\/g, "/");
        if (!matchesScope(label)) continue;
        const rej = checkDiffPathRejection(rel);
        if (rej) {
          skipCollector.add(rej.label, rej.reason);
          continue;
        }
        acceptSafeDiffPath(rel);
      }
    }
    const safeDiffPaths = [...safeDiffSet];
    if (safeDiffPaths.length > 0) {
      // Chunk pathspecs below ~6 KiB per invocation to avoid Windows 32 KiB CreateProcess argv overflow
      // and cap accumulated diff bytes cleanly before hitting PX_MAX_TOTAL_SOURCE_BYTES.
      const diffChunks = [];
      let curChunk = [];
      let curLen = 0;
      for (const rel of safeDiffPaths) {
        const nextLen = Buffer.byteLength(rel, "utf8") + 4;
        if (curChunk.length > 0 && curLen + nextLen > 6000) {
          diffChunks.push(curChunk);
          curChunk = [];
          curLen = 0;
        }
        curChunk.push(rel);
        curLen += nextLen;
      }
      if (curChunk.length > 0) diffChunks.push(curChunk);

      const parseDiffPatchPath = (patch, fallbackLabel = "git-diff.patch") => {
        const lines = patch.split("\n");
        let oldPath = "";
        let newPath = "";
        for (let i = 0; i < Math.min(lines.length, 16); i++) {
          const line = lines[i];
          if (line.startsWith("@@ ")) break;
          if (line.startsWith("+++ b/")) {
            newPath = line.slice("+++ b/".length).replace(/\t.*$/, "");
            break;
          }
          if (line.startsWith('+++ "b/') && line.endsWith('"')) {
            newPath = line.slice('+++ "b/'.length, -1);
            break;
          }
          if (line.startsWith("--- a/")) {
            oldPath = line.slice("--- a/".length).replace(/\t.*$/, "");
          } else if (line.startsWith('--- "a/') && line.endsWith('"')) {
            oldPath = line.slice('--- "a/'.length, -1);
          }
        }
        if (newPath) return newPath;
        if (oldPath) return oldPath;
        const binMatch = /^Binary files (?:a\/(.+?)|"a\/(.+?)") and (?:b\/(.+?)|"b\/(.+?)") differ$/m.exec(patch);
        if (binMatch) return binMatch[3] || binMatch[4] || binMatch[1] || binMatch[2];
        const header = lines[0] || "";
        if (header.startsWith("diff --git ")) {
          const rest = header.slice("diff --git ".length);
          const m = /^(?:a\/(.+?)|"a\/(.+?)") (?:b\/(.+?)|"b\/(.+?)")$/.exec(rest);
          if (m) return m[3] || m[4] || m[1] || m[2];
        }
        return fallbackLabel;
      };
      const splitUnifiedDiffByFile = (diffText, fallbackLabel = "git-diff.patch") => {
        if (!diffText || !diffText.trim()) return [];
        const sections = [];
        let start = 0;
        let idx = 0;
        while (idx < diffText.length) {
          const nl = diffText.indexOf("\n", idx);
          const lineEnd = nl === -1 ? diffText.length : nl + 1;
          if (idx > start && diffText.startsWith("diff --git ", idx)) {
            const patch = diffText.slice(start, idx);
            if (patch.trim()) sections.push({ label: parseDiffPatchPath(patch, fallbackLabel), patch });
            start = idx;
          }
          idx = lineEnd;
        }
        const tail = diffText.slice(start);
        if (tail.trim()) sections.push({ label: parseDiffPatchPath(tail, fallbackLabel), patch: tail });
        return sections;
      };

      const diffParts = [];
      let diffBytes = 0;
      let diffTruncated = false;
      const classifyDiffPatch = (fileLabel, rawPatch) => {
        if (!rawPatch || !rawPatch.trim()) return { eligible: false, reason: "empty" };
        if (rawPatch.includes("\0")) return { eligible: false, reason: "binary" };
        const hunkMatch = /^@@ /m.exec(rawPatch);
        if (!hunkMatch && /^Binary files .* differ$/m.test(rawPatch)) {
          return { eligible: false, reason: "binary" };
        }
        // Classify hunk content separately from diff headers so non-ASCII paths repeated under
        // core.quotepath=false do not trip high_non_ascii_density on ASCII code changes.
        const bodyForClass = hunkMatch ? rawPatch.slice(hunkMatch.index) : (rawPatch.length > 4096 ? rawPatch : "");
        return classifyPackFile(fileLabel, Buffer.from(bodyForClass, "utf8"), atlas);
      };
      const appendClassifiedPatch = (fileLabel, rawPatch) => {
        if (!rawPatch || !rawPatch.trim()) return false;
        const cls = classifyDiffPatch(fileLabel, rawPatch);
        if (!cls.eligible) {
          skipCollector.add(fileLabel, cls.reason);
          return false;
        }
        const text = rawPatch.endsWith("\n") ? rawPatch : `${rawPatch}\n`;
        const remBytes = PX_MAX_TOTAL_SOURCE_BYTES - totalBytes - diffBytes;
        if (remBytes <= 0) {
          diffTruncated = true;
          return true;
        }
        const patchBytes = Buffer.byteLength(text, "utf8");
        if (patchBytes > remBytes) {
          const clipped = Buffer.from(text, "utf8").subarray(0, remBytes).toString("utf8").replace(/\uFFFD+$/, "");
          if (clipped.trim()) {
            diffParts.push(clipped);
            diffBytes += Buffer.byteLength(clipped, "utf8");
          }
          diffTruncated = true;
          return true;
        }
        diffParts.push(text);
        diffBytes += patchBytes;
        return false;
      };

      const diffBaseArgs = hasCommitRef
        ? ["--literal-pathspecs", "-c", "core.safecrlf=false", "-c", "core.quotepath=false", "diff", "--no-color", "--no-ext-diff", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/", "--no-renames", ref, "--"]
        : ["--literal-pathspecs", "-c", "core.safecrlf=false", "-c", "core.quotepath=false", "diff", "--no-color", "--no-ext-diff", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/", "--no-renames", "--cached", "--"];
      const chunkStack = [...diffChunks].reverse();
      while (chunkStack.length > 0) {
        const chunk = chunkStack.pop();
        const remBytes = PX_MAX_TOTAL_SOURCE_BYTES - totalBytes - diffBytes;
        if (remBytes <= 0) {
          diffTruncated = true;
          break;
        }
        const diffRes = spawnSync("git", [...diffBaseArgs, ...chunk], {
          cwd: gitRoot, encoding: "utf8", maxBuffer: Math.max(64 * 1024, remBytes + 64 * 1024)
        });
        if (diffRes.error?.code === "ENOBUFS") {
          if (chunk.length > 1) {
            const mid = Math.floor(chunk.length / 2);
            chunkStack.push(chunk.slice(mid), chunk.slice(0, mid));
            continue;
          }
          const singleLabel = chunk[0].replace(/\\/g, "/");
          const rawPartial = String(diffRes.stdout || "").replace(/\uFFFD+$/, "");
          if (!rawPartial.trim()) {
            skipCollector.add(singleLabel, "oversized");
            continue;
          }
          const cls = classifyDiffPatch(singleLabel, rawPartial);
          if (!cls.eligible) {
            skipCollector.add(singleLabel, cls.reason);
            continue;
          }
          const clipped = Buffer.from(rawPartial, "utf8").subarray(0, remBytes).toString("utf8").replace(/\uFFFD+$/, "");
          if (clipped.trim()) {
            diffParts.push(clipped);
            diffBytes += Buffer.byteLength(clipped, "utf8");
          }
          diffTruncated = true;
          break;
        }
        if (diffRes.error || diffRes.status !== 0) {
          const detail = String(diffRes.stderr || diffRes.error?.message || "git diff failed").trim();
          throw new Error(`Failed to compute git diff for '${ref}': ${detail}`);
        }
        const out = String(diffRes.stdout || "");
        if (!out) continue;
        const sections = splitUnifiedDiffByFile(out, chunk.length === 1 ? chunk[0].replace(/\\/g, "/") : "git-diff.patch");
        let hitCap = false;
        for (const sec of sections) {
          if (appendClassifiedPatch(sec.label, sec.patch)) {
            hitCap = true;
            break;
          }
        }
        if (hitCap) break;
      }
      if (diffTruncated) {
        notices.push(`Git diff truncated at ${Math.round(PX_MAX_TOTAL_SOURCE_BYTES / 1024)} KB source cap; pass positional paths or --include/--exclude to narrow.`);
      }
      const diffOut = diffParts.join("");
      if (diffOut.trim()) {
        const diffLabel = hasCommitRef ? `git-diff:${ref}` : "git-diff:staged";
        entries.push({
          label: diffLabel,
          content: diffOut,
          preserveLineBreaks: true,
          lineNumbers: false,
          layoutCols: 2
        });
        totalBytes += Buffer.byteLength(diffOut, "utf8");
      }
    }
    if (opts.git) {
      const untrackedRes = spawnSync("git", ["-c", "core.safecrlf=false", "ls-files", "--others", "--exclude-standard", "-z"], {
        cwd: gitRoot, encoding: "utf8", maxBuffer: 8 * 1024 * 1024
      });
      if (untrackedRes.error || untrackedRes.status !== 0) {
        const detail = String(untrackedRes.stderr || untrackedRes.error?.message || "git ls-files failed").trim();
        throw new Error(`Failed to list untracked files: ${detail}`);
      }
      const untracked = String(untrackedRes.stdout || "").split("\0").filter((s) => s.length > 0);
      const safeUntracked = [];
      let untrackedOmitted = 0;
      for (const rel of untracked) {
        const abs = path.resolve(gitRoot, rel);
        const label = rel.replace(/\\/g, "/");
        if (!matchesScope(label)) continue;
        if (includes.length > 0 && !includes.some((g) => matchPackGlob(g, label))) continue;
        if (excludes.length > 0 && excludes.some((g) => matchPackGlob(g, label))) continue;
        if (isProtectedPackSourcePath(abs, callerConvId)) {
          skipCollector.add(label, "protected");
          continue;
        }
        let realTarget = null;
        try {
          const lst = fs.lstatSync(abs);
          realTarget = realOrNull(abs);
          if (lst.isSymbolicLink() && (!realTarget || !isContainedInDir(realTarget, gitRoot))) {
            skipCollector.add(label, "symlink_escape");
            continue;
          }
        } catch {
          skipCollector.add(label, "unreadable");
          continue;
        }
        if (realTarget && isProtectedPackSourcePath(realTarget, callerConvId)) {
          skipCollector.add(label, "protected");
          continue;
        }
        const realRelGitU = realTarget ? path.relative(realGitRoot, realTarget).replace(/\\/g, "/") : "";
        const pathSkip =
          isSkippablePackPath(label) ||
          (isRelativeContained(realRelGitU) ? isSkippablePackPath(realRelGitU) : null) ||
          (realTarget && isSkippablePackPath(realTarget, { checkDirSegments: false }));
        if (pathSkip) {
          skipCollector.add(label, pathSkip);
          continue;
        }
        if (safeUntracked.length >= MAX_PACK_FILES) {
          untrackedOmitted++;
          continue;
        }
        safeUntracked.push(rel);
      }
      if (untrackedOmitted > 0) {
        skipCollector.addCapSummary(`+${untrackedOmitted} untracked file(s)`, "max_file_cap", untrackedOmitted);
        notices.push(`Untracked file scan truncated (${untrackedOmitted} file(s) beyond ${MAX_PACK_FILES}-file cap).`);
      }
      const collected = collectPackFiles(safeUntracked, { includes, excludes, callerConvId, baseDir: gitRoot, containmentRoot: gitRoot });
      skipCollector.merge(collected.skipCollector);
      appendCollectedPackEntries(collected.files);
    }
  } else {
    const targets = positional.length > 0 ? positional : ["."];
    const containmentRoot = detectGitRepoRoot(process.cwd()) || process.cwd();
    const collected = collectPackFiles(targets, { includes: opts.include || [], excludes: opts.exclude || [], callerConvId, containmentRoot });
    skipCollector.merge(collected.skipCollector);
    if (collected.omittedByFileCap > 0 || collected.omittedByDepthCap > 0) {
      const parts = [];
      if (collected.omittedByFileCap > 0) parts.push(`${collected.omittedByFileCap} eligible file(s) beyond ${MAX_PACK_FILES}-file cap`);
      if (collected.omittedByDepthCap > 0) parts.push(`${collected.omittedByDepthCap} subdir(s) beyond depth ${MAX_PACK_DEPTH}`);
      notices.push(`Directory scan truncated (${parts.join("; ")}). Pack narrower subdirectories or pass --include/--exclude to continue.`);
    }
    appendCollectedPackEntries(collected.files);
  }

  const skipped = skipCollector.toArray();
  const skippedTotal = skipCollector.totalCount;

  if (entries.length === 0) {
    emitError(`No eligible source files to pack${skippedTotal ? ` (skipped ${skippedTotal}: ${skipped.slice(0, 5).map((s) => `${s.label}=${s.reason}`).join(", ")})` : ""}.`, asJson);
  }

  const effectiveModel = opts.model || resolveCallerSessionModel(callerConvId);
  const { outBaseDir, isManaged } = resolveVisualOutBaseDir(opts["out-dir"]);
  const packed = packEntriesToVisual(entries, {
    model: effectiveModel,
    pxMode,
    requireResolvedModel: Boolean(callerConvId),
    maxPages,
    allowTruncated: opts["max-pages"] !== undefined,
    outBaseDir,
    prune: isManaged,
    lineNumbers: !opts["no-line-numbers"],
    force: Boolean(opts.force),
    skipped,
    skippedTotal
  });

  if (!packed.applied) {
    if (asJson) console.log(JSON.stringify({ applied: false, reason: packed.reason, detail: packed.detail, skipped, skippedTotal }, null, 2));
    else console.log(`[Visual Pack Skipped: ${packed.reason}] ${packed.detail}`);
    return;
  }

  if (asJson) {
    console.log(JSON.stringify({
      applied: true,
      outDir: packed.outDir,
      pagePaths: packed.pagePaths,
      factsheetPath: packed.factsheetPath,
      manifestPath: packed.manifestPath,
      manifest: packed.manifest,
      ...(notices.length ? { notices } : {}),
      ...clampFactsheetForJson(packed.factsheet.text, packed.factsheetPath)
    }, null, 2));
  } else {
    console.log(formatVisualPackSummary(packed, { maxInlineBytes: INLINE_SAFE_CHARS - 100, kind: "code", notices }));
  }
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv[0] === "--help" || argv[0] === "-h" || argv[0] === "help") {
    if (argv.length > 1) throw new Error("Conflicting flags: '--help' cannot be combined with operational flags or arguments.");
    printHelp();
    process.exit(0);
  }
  if (argv[0] === "--version" || argv[0] === "-v") {
    if (argv.length > 1) throw new Error("Conflicting flags: '--version' cannot be combined with operational flags or arguments.");
    console.log(getVersion());
    process.exit(0);
  }

  assertSupportedNodeVersion();
  const [cmd, ...rest] = argv;

  if (cmd === "transcript") return handleTranscriptCommand(rest);
  if (cmd === "pack") return handlePackCommand(rest);
  if (cmd === "status" || cmd === "--status") {
    const opts = parseLifecycleCmd("status", rest, ["json"]);
    const status = runStatus({ silent: Boolean(opts.json) });
    if (opts.json) console.log(JSON.stringify(status, null, 2));
    if (!status.isComplete) process.exitCode = 1;
    return;
  }
  if (cmd === "setup" || cmd === "install" || cmd === "--install") {
    const opts = parseLifecycleCmd("setup", rest, ["check", "allow-degraded"]);
    await runInstall({ checkOnly: Boolean(opts.check), allowDegraded: Boolean(opts["allow-degraded"]) });
    return;
  }
  if (cmd === "uninstall" || cmd === "--uninstall") {
    const opts = parseLifecycleCmd("uninstall", rest, ["restore-backups"]);
    await runUninstall({ restoreBackups: Boolean(opts["restore-backups"]) });
    return;
  }
  if (cmd === "restore-backups" || cmd === "--restore-backups") {
    parseLifecycleCmd("restore-backups", rest);
    await runRestoreBackups();
    return;
  }

  throw new Error(`Unknown command '${cmd}'. Run 'agy-context --help' for usage.`);
}

main().catch((err) => {
  if (err?.code === "EPIPE") process.exit(0);
  const wantsJson = process.argv.includes("--json");
  emitError(err?.message || String(err), wantsJson);
});
