/**
 * Section 1 PreToolUse Guard (`run_command`):
 * - Clean quote- & heredoc-aware shell parser (parsed once per call)
 * - Concise LH-09-B governance & benchmark mutation checks
 * - Blocking CI watch loop guard (`gh pr checks --watch`, `gh run watch`)
 * - `agy-context transcript` CLI governance + atomic 10s capability grants
 * - Narrow High-ROI RTK Pre-Gate (`AGY_RTK_MODE=pregate|off`, lossless `rg`/`grep`)
 * - Unchained `rtk read` / degraded bounded `head -n 150`/`tail -n 150` spillover & task-log parity
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { getStateDir } from "../state-dir.mjs";
import { quoteForCmd } from "../rtk-run.mjs";
import { isCompatibleRtkVersion } from "../provision-rtk.mjs";
import {
  getProfileHomeDir,
  getUserExportFixedDir,
  getBrainDirs,
  hasUncOrDevicePrefix,
  resolveRealOrAncestorPath,
  realOrNull,
  extractConvId,
  isContainedInDir,
  isContainedInAnyBrainDir,
  isProtectedExportOutPath,
  isProtectedVisualTargetPath,
  isSafeSelfOnlyOutPath,
  resolveBrainChunkLogs,
  resolveUserExportOutDir,
  openRegularFile,
  readBoundedFile,
  stripTrailingSlashes
} from "../../lib/path-guards.mjs";
import {
  recordTranscriptHookGrant,
  isTopLevelUnrestrictedSession,
  isSafeSessionId,
  parseAnalyzeArgs, computeUserExportRequestDigest, inspectTranscriptLineageFromFile, planUserExportFiles
} from "../../lib/access-policy.mjs";
import {
  HOOK_REPO_ROOT,
  MAX_SPILLOVER_SLICE_LINES,
  MAX_FULL_FILE_BYTES,
  respond,
  ensureStateDir,
  writeAtomicJson,
  updateSessionState,
  resolveHookPath,
  hasDotDotTraversal,
  expandLeadingTilde,
  expandLeadingHomePrefix,
  hasInlineTranscriptCoreInvocation,
  cleanFileToken,
  getCallerLineage,
  evaluateCallerTranscriptAccess,
  isProtectedInternalState,
  CODE_FILE_ACCESS_RE,
  isInsideAgyContextSaverRepo,
  isProtectedGovernanceFileMutationPath,
  featureEditPrompt,
  isUserEditableGeminiConfigPath,
  isProtectedGovernanceDirPath,
  isProtectedUserExportDirPath,
  hasCodeInterpreterUserExportMutation,
  hasSqliteCliReadonlyFlag,
  mentionsProtectedUserExportDir,
  isAntigravityRootDir,
  isNativeConversationDbPath,
  mentionsNativeConversationDb,
  classifyNativeDbShellWriteRisk,
  evaluateNativeDbAccess,
  isProtectedBenchmarkFilePath,
  isBenchmarkGuardDisabled,
  isCrossConversationTargetDenied,
  isSymlinkMaskedInternalPath,
  hasInternalSymlinkSegment,
  isStepSpilloverPath,
  validateSpilloverTarget,
  isExecutableScriptPath,
  matchTaskLogToken,
  extractTaskLogMatches,
  resolveInternalReadStatPaths,
  getTaskState,
  TRANSCRIPT_OUT_HINT,
  buildInternalStateShellDenial,
  resolveAgyPxModeWithSource,
  formatPxOffSource,
  formatSafeModelFlag,
  resolveEffectiveHookModel
} from "./common.mjs";

// ============================================================================
// Host Environment & Local RTK / CLI Shim Resolution (Simplified env-cache)
// ============================================================================

const ENV_CACHE_TTL_MS = 60000;
let cachedRtkKey = null;
let cachedRtkValue = undefined;

function findExecutableOnPath(baseName) {
  const pathEnv = process.env.PATH || process.env.Path || "";
  const isWin = os.platform() === "win32";
  const exts = isWin ? [".exe", ".cmd", ".bat"] : [""];
  for (const dir of pathEnv.split(path.delimiter).filter(Boolean)) {
    for (const ext of exts) {
      const candidate = path.join(dir, `${baseName}${ext}`);
      try {
        if (!fs.statSync(candidate).isFile()) continue;
        if (!isWin) fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      } catch {}
    }
  }
  return "";
}

function getLocalRtkCandidate() {
  const names = os.platform() === "win32" ? ["rtk.exe", "rtk.cmd"] : ["rtk"];
  for (const exeName of names) {
    const p = path.join(getProfileHomeDir(), ".gemini", "config", "plugins", "agy-context-saver", "bin", exeName);
    if (fs.existsSync(p)) return p;
  }
  if (!process.env.AGY_TEST_PROFILE_DIR) {
    for (const exeName of names) {
      const p = path.join(HOOK_REPO_ROOT, "bin", exeName);
      if (fs.existsSync(p)) return p;
    }
  }
  return "";
}

function getTrustedLocalRtkLauncherCandidates() {
  return [...new Set([
    path.join(getProfileHomeDir(), ".gemini", "config", "plugins", "agy-context-saver", "scripts", "rtk-run.mjs"),
    path.join(HOOK_REPO_ROOT, "scripts", "rtk-run.mjs")
  ])];
}

function isTrustedLocalRtkLauncherPath(candidatePath) {
  if (!candidatePath || typeof candidatePath !== "string") return false;
  const clean = cleanFileToken(candidatePath);
  if (!/(?:^|[\\/])rtk-run\.mjs$/i.test(clean)) return false;
  const isCI = os.platform() === "win32" || os.platform() === "darwin";
  const norm = (p) => { const s = resolveRealOrAncestorPath(p).replace(/\\/g, "/"); return isCI ? s.toLowerCase() : s; };
  const target = norm(clean);
  return getTrustedLocalRtkLauncherCandidates().some((t) => norm(t) === target);
}

function resolveLocalRtkLauncher(localCandidate = "") {
  const cands = localCandidate
    ? [path.resolve(path.dirname(localCandidate), "..", "scripts", "rtk-run.mjs"), ...getTrustedLocalRtkLauncherCandidates()]
    : getTrustedLocalRtkLauncherCandidates();
  for (const c of cands) {
    try { if (fs.statSync(c).isFile() && isTrustedLocalRtkLauncherPath(c)) return c; } catch {}
  }
  return "";
}

function resolveInstalledAgyContextCommand(binName = "agy-context") {
  const profileHome = getProfileHomeDir();
  const isWin = os.platform() === "win32";
  const pluginCli = path.join(profileHome, ".gemini", "config", "plugins", "agy-context-saver", "bin", "agy-context.mjs");
  const nodeCli = () => { try { return fs.statSync(pluginCli).isFile() ? `node "${pluginCli.replace(/\\/g, "/")}"` : ""; } catch { return ""; } };
  if (isWin) { const c = nodeCli(); if (c) return c; }
  const names = binName === "agy-context-saver" ? ["agy-context-saver", "agy-context"] : ["agy-context", "agy-context-saver"];
  for (const name of names) {
    const shim = path.join(profileHome, ".gemini", "antigravity", "bin", isWin ? `${name}.cmd` : name);
    try {
      if (!fs.statSync(shim).isFile()) continue;
      if (!isWin) fs.accessSync(shim, fs.constants.X_OK);
      const fmt = isWin ? shim : shim.replace(/\\/g, "/");
      return /\s/.test(fmt) ? `"${fmt}"` : fmt;
    } catch {}
  }
  return isWin ? "" : nodeCli();
}

function spawnRtk(bin, args, opts = {}) {
  if (!bin) return { error: Object.assign(new Error("ENOENT"), { code: "ENOENT" }), status: null, stdout: "", stderr: "" };
  const baseEnv = opts.env || process.env;
  const mergedEnv = { ...baseEnv, RTK_SUPPRESS_HOOK_WARNING: baseEnv.RTK_SUPPRESS_HOOK_WARNING ?? "1" };
  const spawnOpts = { ...opts, env: mergedEnv };
  if (os.platform() === "win32" && /\.(cmd|bat)$/i.test(bin)) {
    const comspec = mergedEnv.ComSpec || mergedEnv.COMSPEC || path.join(mergedEnv.SystemRoot || mergedEnv.windir || "C:\\Windows", "System32", "cmd.exe");
    const quotedBin = /[\s&|<>^()%!]/.test(bin) ? `"${bin}"` : bin;
    const quotedArgs = args.map(quoteForCmd).join(" ");
    const cmdLine = quotedArgs ? `"${quotedBin} ${quotedArgs}"` : `"${quotedBin}"`;
    return spawnSync(comspec, ["/d", "/s", "/c", cmdLine], { ...spawnOpts, windowsVerbatimArguments: true });
  }
  return spawnSync(bin, args, spawnOpts);
}

const getFileMtimeMsSafe = (p) => { if (!p) return 0; try { return Math.trunc(fs.statSync(p).mtimeMs); } catch { return 0; } };

function extractRtkSemver(versionStr) {
  const match = String(versionStr || "").match(/(\d+\.\d+\.\d+)/);
  return match ? match[1] : "";
}

function isRtkVersionBelow(versionStr, targetMajor, targetMinor) {
  const match = String(versionStr || "").match(/(\d+)\.(\d+)\.(\d+)/);
  if (!match) return true;
  const major = parseInt(match[1], 10);
  const minor = parseInt(match[2], 10);
  return major < targetMajor || (major === targetMajor && minor < targetMinor);
}

export function resolveCachedHostEnv() {
  const pathEnv = process.env.PATH || process.env.Path || "";
  const localCandidate = getLocalRtkCandidate();
  const winLauncher = os.platform() === "win32" ? resolveLocalRtkLauncher(localCandidate) : "";
  const cacheFile = path.join(getStateDir(), "env-cache.json");
  let parsed = null;
  try {
    if (fs.existsSync(cacheFile)) {
      const p = JSON.parse(fs.readFileSync(cacheFile, "utf-8"));
      if (p && typeof p.ts === "number" && (Date.now() - p.ts) < ENV_CACHE_TTL_MS) parsed = p;
    }
  } catch {}

  const hasValidCachedResolved = (v) => v === null || (Boolean(v) && typeof v.version === "string");
  if (parsed && parsed.pathEnv === pathEnv && parsed.localCandidate === localCandidate && (parsed.winLauncher || "") === winLauncher && typeof parsed.pathCandidate === "string") {
    const fastKey = `${parsed.pathCandidate}::${localCandidate}::${getFileMtimeMsSafe(parsed.pathCandidate)}::${getFileMtimeMsSafe(localCandidate)}::${winLauncher}`;
    if (parsed.key === fastKey && hasValidCachedResolved(parsed.resolved ?? null)) { cachedRtkKey = fastKey; cachedRtkValue = parsed.resolved ?? null; return { rtk: cachedRtkValue }; }
  }

  const pathCandidate = findExecutableOnPath("rtk");
  const key = `${pathCandidate}::${localCandidate}::${getFileMtimeMsSafe(pathCandidate)}::${getFileMtimeMsSafe(localCandidate)}::${winLauncher}`;
  if (cachedRtkKey === key && cachedRtkValue !== undefined) return { rtk: cachedRtkValue };
  if (parsed && parsed.key === key && typeof parsed.pathEnv !== "string" && hasValidCachedResolved(parsed.resolved ?? null)) { cachedRtkKey = key; cachedRtkValue = parsed.resolved ?? null; return { rtk: cachedRtkValue }; }

  const probeRtk = (exe, makePrefix) => {
    const r = exe && spawnRtk(exe, ["--version"], { encoding: "utf-8", timeout: 2000, windowsHide: true });
    return r && !r.error && r.status === 0 && isCompatibleRtkVersion(r.stdout) ? { exe, prefix: makePrefix(), version: extractRtkSemver(r.stdout) } : null;
  };
  const resolved = probeRtk(pathCandidate, () => "rtk") || probeRtk(localCandidate, () => {
    const normLocal = localCandidate.replace(/\\/g, "/");
    return os.platform() === "win32" && winLauncher ? `node "${winLauncher.replace(/\\/g, "/")}"` : (/\s/.test(normLocal) ? `"${normLocal}"` : normLocal);
  });

  cachedRtkKey = key;
  cachedRtkValue = resolved;
  try {
    ensureStateDir();
    writeAtomicJson(cacheFile, JSON.stringify({ key, ts: Date.now(), pathEnv, localCandidate, pathCandidate, winLauncher, resolved }));
  } catch {}
  return { rtk: resolved };
}

// ============================================================================
// Quote- & Heredoc-Aware Shell Segment Parser & Tokenizer
// ============================================================================

const wordSet = (s) => new Set(s.split(" "));
const SHELL_ESCAPE_CHARS = new Set([" ", "\t", "\n", "\r", ";", "|", "&", "<", ">", "(", ")", '"', "'", "\\", "$", "`"]);
const REDIRECT_OP_REGEX = /^(?:&>>?|(?:\d+)?(?:>>?|<<<?|<|<<-|<&|>&|>\||<>))$/;
const REDIRECT_ATTACHED_REGEX = /^(?:\d+)?(?:>>?|>\||<<?)(.+)$/;
const REDIRECT_CLOSE_REGEX = /^(?:\d+)?[<>]&-$/;
const SHELL_CONTROL_KEYWORDS = new Set(["{", "!", "if", "then", "elif", "else", "do", "while", "until", "time", "&"]);
const SUDO_VALUE_FLAGS = new Set(["-u", "-g", "-C", "-h", "-p", "-r", "-t", "-U", "--user", "--group", "--host"]);
const SIMPLE_WRAPPERS = new Set(["command", "builtin", "exec", "nohup", "time"]);
const SHELL_INTERPRETERS = new Set(["bash", "sh", "zsh", "dash", "ksh", "eval"]);
const CODE_INTERPRETERS = new Set(["python", "python2", "python3", "node", "bun", "deno", "tsx", "perl", "ruby", "php", "pwsh", "powershell"]);
const isCodeInterpreter = (v) => CODE_INTERPRETERS.has(v) || /^(?:python|pypy|ruby|perl|php)[235]?(?:\.\d+)*$/.test(v);

const normalizeCmdName = (tok) => path.basename(String(tok || "").replace(/\\/g, "/")).toLowerCase().replace(/\.(exe|cmd|bat|mjs|cjs|js)$/i, "");
const isUnquotedRedir = (t) => Boolean(t && !t.quoted && (REDIRECT_OP_REGEX.test(t.raw) || REDIRECT_ATTACHED_REGEX.test(t.raw)));

function parseHeredocTag(cmd, pos) {
  let i = pos + 2;
  const stripTabs = cmd[i] === "-";
  if (stripTabs) i++;
  while (i < cmd.length && (cmd[i] === " " || cmd[i] === "\t")) i++;
  if (i >= cmd.length) return null;
  let delim = "";
  const ch = cmd[i];
  if (ch === "'" || ch === '"') {
    i++;
    while (i < cmd.length && cmd[i] !== ch && cmd[i] !== "\n" && cmd[i] !== "\r") {
      if (ch === '"' && cmd[i] === "\\" && i + 1 < cmd.length) i++;
      delim += cmd[i++];
    }
    if (cmd[i] === ch) i++;
  } else {
    while (i < cmd.length && !/[\s;|&<>()"']/.test(cmd[i])) {
      if (cmd[i] === "\\" && i + 1 < cmd.length) i++;
      delim += cmd[i++];
    }
  }
  return delim ? { delim, stripTabs, endIndex: i } : null;
}

function readBalancedSubshell(cmd, startPos) {
  let i = startPos;
  let depth = 1;
  let inSingle = false;
  let inDouble = false;
  while (i < cmd.length && depth > 0) {
    const c = cmd[i];
    if (inSingle) { if (c === "'") inSingle = false; i++; continue; }
    if (inDouble) {
      if (c === "\\" && i + 1 < cmd.length) { i += 2; continue; }
      if (c === '"') inDouble = false;
      else if (c === "$" && cmd[i + 1] === "(") { depth++; i += 2; continue; }
      i++;
      continue;
    }
    if (c === "\\" && i + 1 < cmd.length && SHELL_ESCAPE_CHARS.has(cmd[i + 1])) { i += 2; continue; }
    if (c === "'") inSingle = true;
    else if (c === '"') inDouble = true;
    else if (c === "(") depth++;
    else if (c === ")") depth--;
    i++;
  }
  return { inner: cmd.slice(startPos, depth === 0 ? i - 1 : i), nextIndex: i };
}

function readBacktickSubshell(cmd, startPos) {
  let i = startPos;
  let inner = "";
  while (i < cmd.length) {
    const c = cmd[i];
    if (c === "\\" && i + 1 < cmd.length) { inner += cmd[i + 1]; i += 2; continue; }
    if (c === "`") return { inner, nextIndex: i + 1 };
    inner += c;
    i++;
  }
  return { inner, nextIndex: i };
}

export function splitShellSegments(command) {
  if (!command || typeof command !== "string") return [];
  const segments = [];
  const pendingHeredocs = [];
  let inSingle = false;
  let inDouble = false;
  let segStart = 0;
  let leadingSep = "";
  let hasRedirect = false;
  let hasWriteRedirect = false;
  let hasHeredoc = false;
  let hasSubshell = false;
  let subshells = [];
  let heredocBodies = [];
  let firstHdIdx = -1;

  const pushSeg = (endOffset) => {
    const raw = command.slice(segStart, endOffset);
    const trimmed = raw.trim();
    if (trimmed || hasHeredoc) {
      const leadWS = raw.length - raw.trimStart().length;
      const trailWS = raw.length - raw.trimEnd().length;
      segments.push({
        text: trimmed, raw, start: segStart + leadWS, end: Math.max(segStart + leadWS, endOffset - trailWS),
        leadingSep, hasRedirect, hasWriteRedirect, hasHeredoc, heredocBodies, hasSubshell, subshells, _tokens: null
      });
      if (hasHeredoc && firstHdIdx === -1) firstHdIdx = segments.length - 1;
    }
    leadingSep = ""; hasRedirect = false; hasWriteRedirect = false; hasHeredoc = false; hasSubshell = false;
    subshells = []; heredocBodies = [];
  };

  for (let i = 0; i < command.length;) {
    const c = command[i];
    const next = command[i + 1];
    if (inSingle) { if (c === "'") inSingle = false; i++; continue; }
    if (inDouble) {
      if (c === "\\" && i + 1 < command.length) { i += 2; continue; }
      if (c === '"') { inDouble = false; i++; }
      else if (c === "$" && next === "(") { hasSubshell = true; const s = readBalancedSubshell(command, i + 2); subshells.push(s.inner); i = s.nextIndex; }
      else if (c === "`") { hasSubshell = true; const s = readBacktickSubshell(command, i + 1); subshells.push(s.inner); i = s.nextIndex; }
      else i++;
      continue;
    }
    if (c === "\\") { i += (next === "\r" && command[i + 2] === "\n") ? 3 : (next !== undefined && SHELL_ESCAPE_CHARS.has(next) ? 2 : 1); continue; }
    if (c === "'") { inSingle = true; i++; continue; }
    if (c === '"') { inDouble = true; i++; continue; }
    if (c === "#" && (i === 0 || /\s/.test(command[i - 1]))) { while (i < command.length && command[i] !== "\n") i++; continue; }
    if ((c === "$" || c === "<" || c === ">") && next === "(") {
      hasSubshell = true; if (c !== "$") hasRedirect = true;
      const s = readBalancedSubshell(command, i + 2); subshells.push(s.inner); i = s.nextIndex; continue;
    }
    if (c === "(") { hasSubshell = true; const s = readBalancedSubshell(command, i + 1); subshells.push(s.inner); i = s.nextIndex; continue; }
    if (c === "`") { hasSubshell = true; const s = readBacktickSubshell(command, i + 1); subshells.push(s.inner); i = s.nextIndex; continue; }
    if (c === "<") {
      if (next === "<" && command[i + 2] !== "<") {
        const tag = parseHeredocTag(command, i);
        if (tag) { hasHeredoc = true; pendingHeredocs.push(tag); i = tag.endIndex; continue; }
      }
      hasRedirect = true; i += next === "<" ? (command[i + 2] === "<" ? 3 : 2) : 1; continue;
    }
    if (c === ">") { hasRedirect = true; hasWriteRedirect = true; i += next === ">" || next === "|" ? 2 : 1; continue; }
    if (c === "\n" || (c === "\r" && next === "\n")) {
      pushSeg(i);
      i += c === "\r" ? 2 : 1;
      if (pendingHeredocs.length > 0) {
        const tIdx = firstHdIdx !== -1 ? firstHdIdx : segments.length - 1;
        while (pendingHeredocs.length > 0) {
          const hd = pendingHeredocs.shift();
          const lines = [];
          while (i < command.length) {
            const nl = command.indexOf("\n", i);
            const rawLine = command.slice(i, nl === -1 ? command.length : nl).replace(/\r$/, "");
            i = nl === -1 ? command.length : nl + 1;
            if ((hd.stripTabs ? rawLine.replace(/^\t+/, "") : rawLine) === hd.delim) break;
            lines.push(rawLine);
          }
          if (tIdx >= 0 && segments[tIdx]) segments[tIdx].heredocBodies.push(lines.join("\n"));
        }
        firstHdIdx = -1;
      }
      segStart = i; leadingSep = "\n"; continue;
    }
    if ((c === "&" && next === "&") || (c === "|" && (next === "|" || next === "&"))) {
      pushSeg(i); i += 2; segStart = i; leadingSep = c + next; continue;
    }
    if (c === "|" || c === ";") { pushSeg(i); i += 1; segStart = i; leadingSep = c; continue; }
    if (c === "&") {
      if (i > 0 && (command[i - 1] === ">" || command[i - 1] === "<")) { hasRedirect = true; i++; continue; }
      if (next === ">") { hasRedirect = true; hasWriteRedirect = true; i += 2; continue; }
      pushSeg(i); i += 1; segStart = i; leadingSep = "&"; continue;
    }
    i++;
  }
  pushSeg(command.length);
  return segments;
}

export function tokenizeShellWordsDetailed(text) {
  const tokens = [];
  for (let i = 0; i < text.length;) {
    while (i < text.length && /\s/.test(text[i])) i++;
    if (i >= text.length) break;
    const start = i;
    let value = "";
    let quoted = false;
    while (i < text.length && !/\s/.test(text[i])) {
      const c = text[i];
      if (c === ">" || c === "<") {
        if (i > start) {
          const pre = text.slice(start, i);
          if (quoted || !(/^\d+$/.test(pre) || (c === ">" && pre === "&"))) break;
        }
        i++;
        if (i < text.length && (text[i] === c || text[i] === "&" || (c === ">" && text[i] === "|") || (c === "<" && text[i] === ">"))) {
          i++;
          if (i < text.length && (text[i] === "<" || text[i] === ">" || text[i] === "-")) i++;
        }
        value = text.slice(start, i);
        break;
      } else if (c === "&" && text[i + 1] === ">" && i === start) {
        i += text[i + 2] === ">" ? 3 : 2;
        value = text.slice(start, i);
        break;
      } else if (c === "'") {
        quoted = true; i++;
        while (i < text.length && text[i] !== "'") value += text[i++];
        if (text[i] === "'") i++;
      } else if (c === '"') {
        quoted = true; i++;
        while (i < text.length && text[i] !== '"') {
          if (text[i] === "\\" && ['"', "\\", "$", "`"].includes(text[i + 1])) { value += text[i + 1]; i += 2; }
          else value += text[i++];
        }
        if (text[i] === '"') i++;
      } else if (c === "\\" && i + 1 < text.length && SHELL_ESCAPE_CHARS.has(text[i + 1])) {
        value += text[i + 1]; i += 2;
      } else { value += c; i++; }
    }
    tokens.push({ raw: text.slice(start, i), value, quoted, start, end: i });
  }
  return tokens;
}

const getSegTokens = (seg) => (seg._tokens ||= tokenizeShellWordsDetailed(seg.text || ""));
const tokenizeShellWords = (text) => tokenizeShellWordsDetailed(text).map((t) => t.value);

function parseEnvPrefix(tokens, envIdx, onChdir = null) {
  let i = envIdx + 1;
  while (i < tokens.length) {
    const v = tokens[i].value;
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i].raw)) { i++; continue; }
    if (v === "--") { i++; break; }
    if (!v.startsWith("-")) break;
    if (v === "-S" || v === "--split-string" || v.startsWith("--split-string=") || (!v.startsWith("--") && /^-[i0v]*S/.test(v))) {
      return { nextIdx: envIdx, splitIdx: i };
    }
    if (v === "--chdir" || (!v.startsWith("--") && /^-[i0v]*C$/.test(v))) {
      if (i + 1 < tokens.length) { const dir = tokens[++i].value; onChdir?.(dir); }
      i++; continue;
    }
    if (v.startsWith("--chdir=")) { onChdir?.(v.slice(8)); i++; continue; }
    const sc = !v.startsWith("--") && v.match(/^-[i0v]*C(.+)$/);
    if (sc) { onChdir?.(sc[1]); i++; continue; }
    if (["-u", "--unset", "-a", "--argv0"].includes(v) || (!v.startsWith("--") && /^-[i0v]*[ua]$/.test(v))) {
      if (i + 1 < tokens.length) i++;
    }
    i++;
  }
  return { nextIdx: i, splitIdx: -1 };
}

function skipEnvTokens(tokens, startIdx = 0, onChdir = null) {
  let idx = startIdx;
  while (idx < tokens.length) {
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[idx].raw)) { idx++; continue; }
    if (normalizeCmdName(tokens[idx].value) === "env") {
      const { nextIdx, splitIdx } = parseEnvPrefix(tokens, idx, onChdir);
      if (splitIdx !== -1) break;
      idx = nextIdx; continue;
    }
    break;
  }
  return idx;
}

function splitEnvPrefix(text, preTokens = null) {
  const tokens = preTokens || tokenizeShellWordsDetailed(text);
  const idx = skipEnvTokens(tokens, 0);
  if (idx === 0) return { prefix: "", body: text };
  if (idx >= tokens.length) return { prefix: text, body: "" };
  return { prefix: text.slice(0, tokens[idx].start), body: text.slice(tokens[idx].start) };
}

function skipSingleRedirectToken(tokens, idx) {
  const tok = tokens[idx];
  if (!tok || tok.quoted) return idx;
  if (REDIRECT_CLOSE_REGEX.test(tok.raw)) return idx + 1;
  if (REDIRECT_OP_REGEX.test(tok.raw)) return Math.min(tokens.length, idx + 2);
  if (REDIRECT_ATTACHED_REGEX.test(tok.raw)) return idx + 1;
  return idx;
}

function stripRedirTokens(tokens, startIdx = 0) {
  const out = [];
  for (let i = startIdx; i < tokens.length; i++) {
    const next = skipSingleRedirectToken(tokens, i);
    if (next !== i) { i = next - 1; continue; }
    out.push(tokens[i]);
  }
  return out;
}

export function stripLeadingShellPrefixes(tokens, startIdx = 0, onChdir = null) {
  let idx = startIdx;
  while (idx < tokens.length) {
    const beforeIdx = idx;
    const assertProgress = () => {
      if (idx <= beforeIdx) throw new Error("Internal shell-prefix parser error: no forward progress.");
    };
    const nextRedir = skipSingleRedirectToken(tokens, idx);
    if (nextRedir !== idx) { idx = nextRedir; assertProgress(); continue; }
    const nextEnv = skipEnvTokens(tokens, idx, onChdir);
    if (nextEnv !== idx) { idx = nextEnv; assertProgress(); continue; }
    if (!tokens[idx].quoted && SHELL_CONTROL_KEYWORDS.has(tokens[idx].value.toLowerCase())) { idx++; assertProgress(); continue; }
    const cmd = normalizeCmdName(tokens[idx].value);
    if (cmd === "sudo" || cmd === "doas") {
      idx++;
      while (idx < tokens.length) {
        const fl = tokens[idx].value;
        if (fl === "--") { idx++; break; }
        if (!fl.startsWith("-") || fl === "-") break;
        idx += SUDO_VALUE_FLAGS.has(fl) && idx + 1 < tokens.length ? 2 : 1;
      }
      assertProgress();
      continue;
    }
    if (cmd === "timeout" || cmd === "nice") {
      const valFlags = cmd === "timeout" ? new Set(["-k", "-s", "--kill-after", "--signal"]) : new Set(["-n", "--adjustment"]);
      idx++;
      while (idx < tokens.length && tokens[idx].value.startsWith("-")) {
        idx += valFlags.has(tokens[idx].value) && idx + 1 < tokens.length ? 2 : 1;
      }
      if (cmd === "timeout" && idx < tokens.length) idx++;
      assertProgress();
      continue;
    }
    if (SIMPLE_WRAPPERS.has(cmd)) {
      idx++;
      while (idx < tokens.length && tokens[idx].value.startsWith("-")) { if (tokens[idx++].value === "--") break; }
      assertProgress();
      continue;
    }
    break;
  }
  return idx;
}

function collectSegmentCommandStartIndices(tokens) {
  const starts = [0];
  for (let i = 0; i < tokens.length; i++) {
    if (!tokens[i].quoted && ["{", "then", "do", "else", "elif", "-exec", "-execdir", "-ok", "-okdir"].includes(tokens[i].value.toLowerCase()) && i + 1 < tokens.length) {
      starts.push(i + 1);
    }
  }
  return starts;
}

function getSegmentCmdName(seg) {
  const tokens = getSegTokens(seg);
  const idx = stripLeadingShellPrefixes(tokens, 0);
  return idx < tokens.length ? normalizeCmdName(tokens[idx].value) : "";
}

function extractRedirectTargets(tokens, writeOnly = false) {
  const targets = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (!tok.quoted && REDIRECT_OP_REGEX.test(tok.raw)) {
      const next = tokens[i + 1];
      const isFdDup = next && !next.quoted && (tok.raw.endsWith(">&") || tok.raw.endsWith("<&")) && /^(?:\d+|-)$/.test(next.value);
      if ((!writeOnly || tok.raw.includes(">")) && next && !isFdDup) targets.push(next.value);
      continue;
    }
    const attached = !tok.quoted && tok.raw.match(REDIRECT_ATTACHED_REGEX);
    if (attached && (!writeOnly || tok.raw.includes(">")) && !/^&(?:\d+|-)$/.test(attached[1])) targets.push(attached[1].replace(/^["']|["']$/g, ""));
  }
  return targets;
}

function unwrapShellWrapper(segText) {
  const m = segText.match(/^((?:cmd(?:\.exe)?\s+\/[cC]|(?:powershell|pwsh)(?:\.exe)?\s+(?:-Command|-c)|(?:bash|sh|zsh|dash)\s+-[a-z]*c)\s+)(["'])([\s\S]*)\2$/i);
  return m ? { prefix: m[1], quote: m[2], inner: m[3] } : null;
}

function extractSimpleWrappedScript(segText) {
  const trimmed = String(segText || "").trim();
  if (!trimmed) return null;
  const { prefix: envPrefix, body } = splitEnvPrefix(trimmed);
  const effective = (body || trimmed).trim();
  const detailed = tokenizeShellWordsDetailed(effective);
  if (detailed.length < 2) return null;
  let headIdx = 0;
  while (headIdx < detailed.length) {
    const nextRedir = skipSingleRedirectToken(detailed, headIdx);
    if (nextRedir !== headIdx) { headIdx = nextRedir; continue; }
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(detailed[headIdx].raw) || (!detailed[headIdx].quoted && SHELL_CONTROL_KEYWORDS.has(detailed[headIdx].value.toLowerCase()))) { headIdx++; continue; }
    break;
  }
  if (headIdx >= detailed.length - 1) return null;
  const cmd0 = normalizeCmdName(detailed[headIdx].value);
  if (cmd0 === "env") {
    const { splitIdx } = parseEnvPrefix(detailed, headIdx);
    if (splitIdx !== -1) {
      const sv = detailed[splitIdx].value, isSep = sv === "-S" || sv === "--split-string";
      const head = isSep ? (detailed[splitIdx + 1]?.value ?? "") : sv.startsWith("--split-string=") ? sv.slice(15) : sv.slice(sv.indexOf("S") + 1);
      const inner = [head, ...detailed.slice(splitIdx + (isSep ? 2 : 1)).map((t) => t.raw)].filter(Boolean).join(" ").trim();
      const firstCmd = inner && tokenizeShellWordsDetailed(inner).find((t) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(t.raw));
      if (inner) return { hadEnvPrefix: true, innerScript: firstCmd?.value.startsWith("-") ? `env ${inner}` : inner };
    }
  }
  if (cmd0 === "eval") {
    const evalArgs = detailed.slice(headIdx + 1);
    if (evalArgs[0]?.value === "--") evalArgs.shift();
    return evalArgs.length ? { hadEnvPrefix: Boolean(envPrefix.trim()), innerScript: evalArgs.map((t) => t.value).join(" ") } : null;
  }
  if (["bash", "sh", "zsh", "dash", "ksh"].includes(cmd0) && detailed.length >= headIdx + 3) {
    let hasC = false;
    for (let i = headIdx + 1; i < detailed.length; i++) {
      const v = detailed[i].value;
      if (v === "--") return hasC && i + 1 < detailed.length ? { hadEnvPrefix: Boolean(envPrefix.trim()), innerScript: detailed[i + 1].value } : null;
      if (v === "--rcfile" || v === "--init-file") { i++; continue; }
      if (/^[-+][a-zA-Z]+$/.test(v)) { if (v[0] === "-" && v.includes("c")) hasC = true; i += (v.match(/[oO]/g)?.length || 0); continue; }
      if (v.startsWith("-") || v.startsWith("+")) continue;
      return hasC ? { hadEnvPrefix: Boolean(envPrefix.trim()), innerScript: v } : null;
    }
  }
  if (cmd0 === "cmd" && detailed.length >= headIdx + 3) {
    for (let i = headIdx + 1; i < detailed.length - 1; i++) {
      if (/^\/[ck]$/i.test(detailed[i].value)) return { hadEnvPrefix: Boolean(envPrefix.trim()), innerScript: detailed.slice(i + 1).map((t) => t.value).join(" ") };
    }
  }
  if ((cmd0 === "pwsh" || cmd0 === "powershell") && detailed.length >= headIdx + 3) {
    for (let i = headIdx + 1; i < detailed.length - 1; i++) {
      if (["-command", "-c"].includes(detailed[i].value.toLowerCase())) return { hadEnvPrefix: Boolean(envPrefix.trim()), innerScript: detailed.slice(i + 1).map((t) => t.value).join(" ") };
    }
  }
  if (cmd0 === "npx" || cmd0 === "bunx" || cmd0 === "npm" || cmd0 === "pnpm") {
    let runnerStart = headIdx + 1;
    if (cmd0 === "npm" || cmd0 === "pnpm") {
      runnerStart = -1;
      for (let i = headIdx + 1; i < detailed.length; i++) {
        const v = detailed[i].value;
        if (v === "--") break;
        if ((cmd0 === "npm" && (v === "exec" || v === "x")) || (cmd0 === "pnpm" && (v === "exec" || v === "dlx"))) {
          runnerStart = i + 1;
          break;
        }
      }
    }
    if (runnerStart !== -1) {
      for (let i = runnerStart; i < detailed.length; i++) {
        const v = detailed[i].value;
        if (v === "--") break;
        if (v === "-c" || v === "--call" || /^-[a-zA-Z]*c$/.test(v)) {
          if (i + 1 < detailed.length) return { hadEnvPrefix: true, innerScript: detailed[i + 1].value };
          break;
        }
        if (v.startsWith("--call=") || /^-[a-zA-Z]*c=/.test(v)) {
          return { hadEnvPrefix: true, innerScript: v.slice(v.indexOf("=") + 1) };
        }
      }
    }
  }
  if (["sudo", "doas", "timeout", "nice"].includes(cmd0) || SIMPLE_WRAPPERS.has(cmd0)) {
    const nextIdx = stripLeadingShellPrefixes(detailed, headIdx);
    if (nextIdx > headIdx && nextIdx < detailed.length) return { hadEnvPrefix: true, innerScript: effective.slice(detailed[nextIdx].start) };
  }
  return null;
}

function isSingleUnchainedShellCmd(segments) {
  if (segments.length !== 1) return false;
  const seg = segments[0];
  return (!seg.leadingSep || seg.leadingSep === "\n") && !seg.hasRedirect && !seg.hasHeredoc && !seg.hasSubshell && !hasDotDotTraversal(seg.text);
}

// ============================================================================
// Concise LH-09-B Governance & Benchmark Shell Mutation Check
// ============================================================================

const OBVIOUS_MUTATION_VERBS = wordSet("rm del remove-item unlink mv move-item rename-item cp copy-item ln tee truncate shred dd patch chmod chown sed perl find install mkdir md rmdir touch new-item set-content add-content out-file clear-content rsync tar zip unzip curl wget");
const DIR_MUTATION_VERBS = wordSet("rm del remove-item unlink mv move-item rename-item cp copy-item ln chmod chown find install mkdir md rmdir new-item rsync tar");
const DESTRUCTIVE_CONFIG_VERBS = wordSet("rm del remove-item unlink mv move-item rename-item ln truncate shred dd chmod chown find rmdir");

const SED_LONG_OPTS = "--quiet --silent --debug --expression --file --follow-symlinks --in-place --line-length --posix --regexp-extended --separate --sandbox --unbuffered --null-data --help --version".split(" ");

const COREUTILS_LONG_OPTS = {
  cp: "--archive --attributes-only --backup --copy-contents --debug --dereference --force --interactive --keep-directory-symlink --link --no-clobber --no-dereference --no-preserve --no-target-directory --one-file-system --parents --preserve --recursive --reflink --remove-destination --sparse --strip-trailing-slashes --suffix --symbolic-link --target-directory --update --verbose --context --help --version".split(" "),
  ln: "--backup --directory --force --interactive --logical --no-dereference --no-target-directory --physical --relative --suffix --symbolic --target-directory --verbose --help --version".split(" "),
  mv: "--backup --debug --exchange --force --interactive --no-clobber --no-copy --no-target-directory --strip-trailing-slashes --suffix --target-directory --update --verbose --context --help --version".split(" "),
  install: "--backup --compare --debug --directory --group --mode --no-target-directory --owner --preserve-timestamps --preserve-context --strip --strip-program --suffix --target-directory --unprivileged --verbose --context --help --version".split(" ")
};
const COREUTILS_BOOL_SHORTS = {
  cp: "abcdfHilLnPpRrsTuvxZNX",
  ln: "bdFfhiLnPrsTvw",
  mv: "bfinTuvZ",
  install: "bcCDpsTvPZUV"
};
const COREUTILS_REQUIRED_ARG_LONGS = new Set([
  "--suffix", "--no-preserve", "--sparse", "--group", "--mode", "--owner", "--strip-program"
]);

function resolveLongOption(optName, candidates) {
  if (candidates.includes(optName)) return optName;
  const hits = candidates.filter((c) => c.startsWith(optName));
  return hits.length === 1 ? hits[0] : null;
}

function extractSedMutationTargets(vals) {
  const positionals = [];
  let hasInPlace = false, hasExplicitScript = false, ambiguousScript = false, prevStandaloneInPlace = false, afterDD = false;
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i], afterInPlace = prevStandaloneInPlace;
    prevStandaloneInPlace = false;
    if (!afterDD && v === "--") { afterDD = true; continue; }
    if (!afterDD && v.startsWith("--")) {
      const eqIdx = v.indexOf("="), optName = eqIdx === -1 ? v : v.slice(0, eqIdx), hasEq = eqIdx !== -1;
      const resolved = resolveLongOption(optName, SED_LONG_OPTS);
      if (resolved === "--in-place") hasInPlace = true;
      else if (resolved === "--expression" || resolved === "--file") {
        if (!hasEq) { if (afterInPlace && (hasExplicitScript || i + 2 >= vals.length)) ambiguousScript = true; else i++; }
        hasExplicitScript = true;
      } else if (resolved === "--line-length") { if (!hasEq) ambiguousScript = true; }
      else if (!resolved || hasEq) ambiguousScript = true;
      continue;
    }
    if (!afterDD && v.startsWith("-") && v.length > 1) {
      for (let k = 1; k < v.length; k++) {
        const ch = v[k];
        if (ch === "e" || ch === "f") {
          if (k + 1 >= v.length) { if (afterInPlace && (hasExplicitScript || i + 2 >= vals.length)) ambiguousScript = true; else i++; }
          hasExplicitScript = true; break;
        }
        if (ch === "l") { ambiguousScript = true; continue; }
        if (ch === "i" || ch === "I") { hasInPlace = true; if (k + 1 >= v.length) prevStandaloneInPlace = true; break; }
      }
      continue;
    }
    positionals.push(v);
  }
  if (!hasInPlace) return [];
  return (hasExplicitScript || ambiguousScript) ? positionals : (positionals.length > 1 ? positionals.slice(1) : positionals);
}

function extractPerlMutationTargets(vals) {
  const positionals = [];
  let hasInPlace = false, hasExplicitScript = false, afterDD = false;
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i];
    if (!afterDD && v === "--") { afterDD = true; continue; }
    if (!afterDD && v.startsWith("-") && v.length > 1 && !v.startsWith("--")) {
      for (let k = 1; k < v.length; k++) {
        const ch = v[k];
        if (ch === "e" || ch === "E") { hasExplicitScript = true; if (k + 1 >= v.length) i++; break; }
        if (ch === "i") { hasInPlace = true; break; }
      }
      continue;
    }
    if (!afterDD && v.startsWith("--")) continue;
    positionals.push(v);
  }
  return !hasInPlace ? [] : hasExplicitScript ? positionals : (positionals.length > 1 ? positionals.slice(1) : positionals);
}

function parseCoreutilsPass(verb, vals, bsdInstall = false) {
  const targetDirs = [], positionals = [], longOpts = COREUTILS_LONG_OPTS[verb];
  const boolShorts = bsdInstall ? "bcCDpSsvU" : COREUTILS_BOOL_SHORTS[verb];
  let afterDD = false, hasInstallDirMode = false, ambiguousOperands = false, sawTrailingOpt = false, noTargetDir = false, parents = false;
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i];
    if (!afterDD && (!bsdInstall || positionals.length === 0) && v === "--") {
      if (positionals.length > 0) sawTrailingOpt = true;
      afterDD = true; continue;
    }
    if (!afterDD && (!bsdInstall || positionals.length === 0) && v.startsWith("-") && v !== "-") {
      if (positionals.length > 0) sawTrailingOpt = true;
      if (v.startsWith("--")) {
        if (bsdInstall) return null;
        const eqIdx = v.indexOf("="), optName = eqIdx === -1 ? v : v.slice(0, eqIdx), resolved = resolveLongOption(optName, longOpts);
        if (resolved === "--target-directory") {
          if (eqIdx !== -1) targetDirs.push(v.slice(eqIdx + 1));
          else if (i + 1 < vals.length) targetDirs.push(vals[++i]);
          else ambiguousOperands = true;
        } else if (resolved === "--no-target-directory") noTargetDir = true;
        else if (verb === "cp" && resolved === "--parents") parents = true;
        else if (verb === "install" && resolved === "--directory") { if (eqIdx === -1) hasInstallDirMode = true; else ambiguousOperands = true; }
        else if (!resolved) { if (verb === "install" && positionals.length === 0) return null; ambiguousOperands = true; }
        else if (COREUTILS_REQUIRED_ARG_LONGS.has(resolved) && eqIdx === -1) { if (i + 1 < vals.length) i++; else ambiguousOperands = true; }
        continue;
      }
      for (let k = 1; k < v.length; k++) {
        const ch = v[k];
        if (ch === "t") {
          if (bsdInstall) return null;
          if (k + 1 < v.length) targetDirs.push(v.slice(k + 1));
          else if (i + 1 < vals.length) targetDirs.push(vals[++i]);
          else ambiguousOperands = true;
          break;
        }
        if (verb === "install") {
          if (ch === "d") { hasInstallDirMode = true; continue; }
          if ((bsdInstall ? "BfglmoNT" : "gmoS").includes(ch)) { if (k + 1 >= v.length) { if (i + 1 < vals.length) i++; else ambiguousOperands = true; } break; }
          if ("hM".includes(ch)) { ambiguousOperands = true; if (k + 1 < v.length) { if (ch === "M") targetDirs.push(v.slice(k + 1)); continue; } break; }
        } else if (ch === "S") { if (k + 1 >= v.length) { if (i + 1 < vals.length) i++; else ambiguousOperands = true; } break; }
        if (!bsdInstall && ch === "T") { noTargetDir = true; continue; }
        if (!boolShorts.includes(ch)) { if (verb === "install" && positionals.length === 0) return null; ambiguousOperands = true; break; }
      }
      continue;
    }
    if (bsdInstall && !afterDD && v.startsWith("-") && v !== "-") sawTrailingOpt = true;
    positionals.push(v);
  }
  const bsdTrailingDest = (!bsdInstall && verb !== "install" && sawTrailingOpt && vals.length >= 2) ? [vals[vals.length - 1]] : [];
  let dests = bsdTrailingDest;
  if ((verb === "install" && hasInstallDirMode) || ambiguousOperands) dests = [...targetDirs, ...positionals, ...bsdTrailingDest];
  else if (targetDirs.length > 0) dests = [...targetDirs, ...bsdTrailingDest];
  else if (positionals.length >= 2) dests = [positionals[positionals.length - 1], ...bsdTrailingDest];
  else if (verb === "ln" && positionals.length === 1) {
    const implicitName = path.posix.basename(stripTrailingSlashes(positionals[0].replace(/\\/g, "/"))) || ".";
    dests = [...(implicitName === "." ? ["."] : [".", implicitName]), ...bsdTrailingDest];
  }
  return { dests, positionals, sawTrailingOpt, noTargetDir, parents };
}

function extractFindInfo(vals) {
  const roots = [], maxDepths = [];
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i];
    if (v === "--") continue;
    if (!roots.length && (v === "-D" || /^-(?:[HLP]|O\d*)$/.test(v) || v.startsWith("-D"))) { if (v === "-D") i++; continue; }
    if (v === "!" || v === "(" || v === ")" || v.startsWith("-")) break;
    roots.push(v);
  }
  for (let i = 0; i < vals.length - 1; i++) if (vals[i] === "-maxdepth") maxDepths.push(vals[++i]);
  return { roots: roots.length ? roots : ["."], shallow: maxDepths.length > 0 && maxDepths.every((d) => d === "0" || d === "1") };
}

function extractVerbMutationTargets(verb, tokens, cmdIdx) {
  const vals = stripRedirTokens(tokens, cmdIdx + 1).map((t) => t.value);
  if (verb === "install") {
    const gnu = parseCoreutilsPass(verb, vals, false), bsd = parseCoreutilsPass(verb, vals, true);
    const dests = ((!gnu && !bsd) || (bsd?.sawTrailingOpt && !gnu))
      ? vals.filter((v) => v !== "--")
      : [...new Set([...(gnu ? gnu.dests : []), ...(bsd ? bsd.dests : [])])];
    const srcs = [...new Set([...(gnu?.positionals || []), ...(bsd?.positionals || [])])].filter((p) => !dests.includes(p));
    return { benchTargets: dests, govTargets: dests, ueSpec: { dests, srcs, checkSrcAnc: false, noTargetDir: Boolean(gnu?.noTargetDir) } };
  }
  if (verb === "cp" || verb === "ln" || verb === "mv") {
    const { dests, positionals, noTargetDir, parents } = parseCoreutilsPass(verb, vals, false);
    const srcs = dests.length === 1 && positionals.length >= 2 && positionals.at(-1) === dests[0] ? positionals.slice(0, -1) : positionals;
    const ueSpec = { dests, srcs, checkSrcAnc: verb !== "cp", noTargetDir, parents };
    if (verb === "mv") {
      const all = [...dests, ...positionals];
      return { benchTargets: all, govTargets: all, ueSpec };
    }
    // For `ln`, also inspect source args for governance dir symlink attempts while keeping `ln -s benchmarks/x /tmp/y` allowed (FRIC-RUN-009)
    return { benchTargets: dests, govTargets: verb === "ln" ? [...dests, ...positionals] : dests, ueSpec };
  }
  if (verb === "rsync") {
    const pos = [];
    let afterDD = false, hasDelete = false, removeSrc = false, parents = false, sawTrailingOpt = false;
    for (const v of vals) {
      if (!afterDD && v === "--") { if (pos.length) sawTrailingOpt = true; afterDD = true; continue; }
      if (!afterDD && v.startsWith("-") && v !== "-") {
        if (pos.length) sawTrailingOpt = true;
        if (v === "--del" || v === "--delete" || v.startsWith("--delete-")) hasDelete = true;
        if (v === "--remove-source-files" || v === "--remove-sent-files") removeSrc = true;
        if (v === "--relative" || (!v.startsWith("--") && /^-[a-zA-Z]*R/.test(v))) parents = true;
        continue;
      }
      pos.push(v);
    }
    const dests = sawTrailingOpt ? pos : (pos.length >= 2 ? [pos.at(-1)] : []);
    const srcs = sawTrailingOpt ? pos : (pos.length >= 2 ? pos.slice(0, -1) : []);
    return { benchTargets: dests, govTargets: dests, ueSpec: { dests, srcs, checkSrcAnc: removeSrc, noTargetDir: hasDelete || srcs.some((s) => /[/\\]$/.test(s)), parents } };
  }
  if (verb === "tar") {
    let isExtract = false, isArchWrite = false;
    const extDests = [], archFiles = [];
    for (let i = 0; i < vals.length; i++) {
      const v = vals[i];
      if (v === "--extract" || v === "--get") isExtract = true;
      else if (["--create", "--append", "--update", "--concatenate", "--catenate", "--delete"].includes(v)) isArchWrite = true;
      else if (v === "-C" || v === "--directory" || v === "--one-top-level") { if (i + 1 < vals.length && (v !== "--one-top-level" || !vals[i + 1].startsWith("-"))) extDests.push(vals[++i]); }
      else if (v.startsWith("--directory=") || v.startsWith("--one-top-level=")) extDests.push(v.slice(v.indexOf("=") + 1));
      else if (v === "-f" || v === "--file") { if (i + 1 < vals.length) archFiles.push(vals[++i]); }
      else if (v.startsWith("--file=")) archFiles.push(v.slice(7));
      else if (!v.startsWith("--") && (v.startsWith("-") || (i === 0 && /^[a-zA-Z]+$/.test(v)))) {
        const bsd = !v.startsWith("-");
        for (let k = bsd ? 0 : 1; k < v.length; k++) {
          const ch = v[k], rest = bsd ? "" : v.slice(k + 1);
          if (ch === "x") isExtract = true;
          else if ("cruA".includes(ch)) isArchWrite = true;
          else if (ch === "C") {
            if (!rest) { if (i + 1 < vals.length) extDests.push(vals[++i]); continue; }
            extDests.push(rest);
            if (/^[a-zA-Z]+$/.test(rest)) {
              if (i + 1 < vals.length && !vals[i + 1].startsWith("-")) extDests.push(vals[++i]);
              for (const rc of rest) if (rc === "f" && i + 1 < vals.length) archFiles.push(vals[++i]); else if ("bTXI".includes(rc) && i + 1 < vals.length) i++;
            }
            break;
          } else if (ch === "f") {
            if (rest) { archFiles.push(rest); if (rest === "C" && i + 2 < vals.length) extDests.push(vals[i + 2]); break; }
            if (i + 1 < vals.length) archFiles.push(vals[++i]);
          } else if ("bTXI".includes(ch)) { if (rest) break; if (i + 1 < vals.length) i++; }
        }
      }
    }
    const extT = isExtract ? (extDests.length ? extDests : ["."]) : [], archT = isArchWrite ? archFiles.filter((f) => f && f !== "-") : [], allT = [...extT, ...archT];
    return { benchTargets: allT, govTargets: allT, ueSpec: allT.length ? { dests: extT.length ? extT : archT, srcs: [], checkSrcAnc: false, noTargetDir: extT.length > 0 } : undefined };
  }
  if (verb === "zip") {
    const z = vals.find((v, i) => !v.startsWith("-") && !["-b", "-t", "-tt", "-x", "-i", "-n", "-P"].includes(vals[i - 1]));
    const t = z && z !== "-" ? [z] : [];
    return { benchTargets: t, govTargets: t };
  }
  if (verb === "unzip") {
    if (vals.some((v) => /^-[a-ce-zA-Z]*[lZtp]/.test(v))) return { benchTargets: [], govTargets: [] };
    const ds = vals.flatMap((v, i) => (v === "-d" && i + 1 < vals.length ? [vals[i + 1]] : /^-[a-ce-zA-Z]*d(.+)$/.test(v) ? [v.match(/d(.+)$/)[1]] : []));
    const t = ds.length ? ds : ["."];
    return { benchTargets: t, govTargets: t, ueSpec: { dests: t, srcs: [], checkSrcAnc: false, noTargetDir: true } };
  }
  if (verb === "curl" || verb === "wget") {
    const t = [];
    let hasOut = false;
    for (let i = 0; i < vals.length; i++) {
      const v = vals[i], m = !v.startsWith("--") && v.match(/^-[a-zA-Z]*[oOP](.+)$/);
      if (verb === "curl" && (v === "-O" || v === "--remote-name" || (!v.startsWith("--") && /^-[a-zA-Z]*O/.test(v)))) { hasOut = true; t.push("."); }
      else if (["-o", "--output", "-O", "--output-document", "-P", "--directory-prefix"].includes(v) && i + 1 < vals.length) { hasOut = true; t.push(vals[++i]); }
      else if (/^--(?:output|output-document|directory-prefix)=/.test(v)) { hasOut = true; t.push(v.slice(v.indexOf("=") + 1)); }
      else if (m) { hasOut = true; t.push(m[1]); }
    }
    const clean = t.filter((f) => f && f !== "-");
    if (verb === "wget" && !hasOut && !vals.includes("--spider") && vals.some((v) => !v.startsWith("-"))) clean.push(".");
    return { benchTargets: clean, govTargets: clean };
  }
  if (verb === "dd") {
    const t = vals.filter((v) => v.startsWith("of=")).map((v) => v.slice(3)).filter(Boolean);
    return { benchTargets: t, govTargets: t };
  }
  if (verb === "sed") { const t = extractSedMutationTargets(vals); return { benchTargets: t, govTargets: t }; }
  if (verb === "perl") { const t = extractPerlMutationTargets(vals); return { benchTargets: t, govTargets: t }; }
  if (verb === "find") {
    let isMutFind = vals.includes("-delete"), hasExec = false;
    for (let i = 0; i < vals.length - 1; i++) {
      if (["-exec", "-execdir", "-ok", "-okdir"].includes(vals[i])) {
        hasExec = true;
        const execToks = [];
        for (let j = i + 1; j < vals.length && vals[j] !== ";" && vals[j] !== "+"; j++) execToks.push({ raw: vals[j], value: vals[j], quoted: false });
        const execIdx = stripLeadingShellPrefixes(execToks, 0);
        const execVerb = execIdx < execToks.length ? normalizeCmdName(execToks[execIdx].value) : "";
        if (OBVIOUS_MUTATION_VERBS.has(execVerb) || SHELL_INTERPRETERS.has(execVerb) || isCodeInterpreter(execVerb) || execVerb === "env") { isMutFind = true; break; }
      }
    }
    const { roots: fRoots, shallow } = isMutFind ? extractFindInfo(vals) : { roots: [], shallow: false };
    return { benchTargets: fRoots, govTargets: fRoots, findShallowDeleteOnly: isMutFind && !hasExec && shallow };
  }
  const t = vals.flatMap((v) => /^-(?:literal|file)?path:(.+)$/i.test(v) ? [v.replace(/^-(?:literal|file)?path:/i, "")] : (v.startsWith("-") ? [] : [v]));
  return { benchTargets: t, govTargets: t };
}

function getDownstreamPipeCmds(segments, idx) {
  const out = [getSegmentCmdName(segments[idx])];
  for (let j = idx + 1; j < segments.length && (segments[j].leadingSep === "|" || segments[j].leadingSep === "|&"); j++) out.push(getSegmentCmdName(segments[j]));
  return out;
}
const segmentPipesToShell = (segments, idx) => getDownstreamPipeCmds(segments, idx).some((c) => SHELL_INTERPRETERS.has(c));
const extractHereStrings = (tokens, startIdx) => {
  const out = [];
  for (let k = startIdx; k < tokens.length - 1; k++) if (!tokens[k].quoted && tokens[k].raw === "<<<") out.push(tokens[k + 1].value);
  return out;
};

function parseCdTarget(tokens, cmdIdx) {
  let afterDD = false;
  const args = stripRedirTokens(tokens, cmdIdx + 1);
  for (let i = 0; i < args.length; i++) {
    const v = args[i].value;
    if (!afterDD && v === "--") { afterDD = true; continue; }
    if (!afterDD && v === "-") return "-";
    if (!afterDD && /^-(?:literal)?path:(.+)$/i.test(v)) return v.replace(/^-(?:literal)?path:/i, "");
    if (!afterDD && /^-(?:literal)?path$/i.test(v) && i + 1 < args.length) return args[i + 1].value;
    if (!afterDD && v.startsWith("-")) continue;
    return v;
  }
  return "";
}

const createCwdTracker = (initialCwd) => ({ effectiveCwd: initialCwd || "", prevCwd: initialCwd || "", dirStack: [], stickyCwds: new Set(), pendingCwds: new Set() });

function onSegmentStartCwd(seg, state) {
  if (seg.leadingSep && seg.leadingSep !== "&&" && state.pendingCwds.size) {
    for (const p of state.pendingCwds) state.stickyCwds.add(p);
    state.pendingCwds.clear();
  }
}

function trackSegmentCwd(verb, tokens, cmdIdx, startPos, seg, nextSeg, state) {
  const isPopd = verb === "popd";
  if (!isPopd && verb !== "cd" && verb !== "chdir" && verb !== "pushd" && verb !== "set-location") return null;
  const hasCtrl = tokens.slice(startPos, cmdIdx).some((t) => !t.quoted && SHELL_CONTROL_KEYWORDS.has(t.value.toLowerCase()));
  const isCond = hasCtrl || seg.leadingSep === "||" || seg.leadingSep === "|" || seg.leadingSep === "|&" || nextSeg?.leadingSep === "|" || nextSeg?.leadingSep === "|&";
  const cur = state.effectiveCwd;
  if (cur && (isProtectedUserExportDirPath(cur, "", { includeAncestors: true }) || isProtectedGovernanceDirPath(cur) || isContainedInDir(cur, path.dirname(getUserExportFixedDir())))) {
    (isCond ? state.stickyCwds : state.pendingCwds).add(cur);
  }
  if (isPopd) {
    if (state.dirStack.length) { state.prevCwd = cur; state.effectiveCwd = state.dirStack.pop(); }
    return { dirTok: "" };
  }
  const dirTok = parseCdTarget(tokens, cmdIdx);
  if (verb === "pushd" && !dirTok) {
    if (state.dirStack.length) { const top = state.dirStack.pop(); state.dirStack.push(cur); state.prevCwd = cur; state.effectiveCwd = top; }
    return { dirTok: "" };
  }
  if (verb === "pushd") state.dirStack.push(cur);
  if (dirTok === "-") { state.effectiveCwd = state.prevCwd; state.prevCwd = cur; }
  else {
    state.prevCwd = cur;
    state.effectiveCwd = !dirTok ? getProfileHomeDir() : (resolveHookPath(expandLeadingHomePrefix(cleanFileToken(dirTok)), cur) || cur);
  }
  return { dirTok };
}

function getUpstreamPipeSegs(segments, segIdx) {
  const out = [];
  for (let j = segIdx; j > 0 && (segments[j].leadingSep === "|" || segments[j].leadingSep === "|&"); j--) out.push(segments[j - 1]);
  return out;
}

function extractPipeToShellScripts(segments, segIdx) {
  const out = [];
  for (const uSeg of getUpstreamPipeSegs(segments, segIdx)) {
    const uToks = getSegTokens(uSeg), uIdx = stripLeadingShellPrefixes(uToks, 0);
    const uVerb = uIdx < uToks.length ? normalizeCmdName(uToks[uIdx].value) : "";
    if (uVerb === "cat") {
      out.push(...extractHereStrings(uToks, uIdx + 1), ...(uSeg.heredocBodies || []));
      continue;
    }
    if (!["echo", "printf", "write-output"].includes(uVerb)) continue;
    const args = [];
    let optsDone = uVerb !== "echo", expand = false;
    for (const t of stripRedirTokens(uToks, uIdx + 1)) {
      if (!optsDone && /^-[neE]+$/.test(t.value)) { if (t.value.includes("e")) expand = true; if (t.value.includes("E")) expand = false; continue; }
      optsDone = true; args.push(t.value);
    }
    if (uVerb === "printf") {
      if (args[0] === "--") args.shift();
      if (!args.length) continue;
      const fmt = args[0].replace(/\\[n0]/g, "\n"), rest = args.slice(1);
      if (rest.length && /%[sb]/.test(fmt)) {
        for (let k = 0; k < rest.length;) out.push(fmt.replace(/%([sb])/g, (_, sp) => { const a = rest[k++] ?? ""; return sp === "b" ? a.replace(/\\[n0]/g, "\n") : a; }));
      } else out.push(args.map((a) => a.replace(/\\[n0]/g, "\n")).join(" "));
    } else if (args.length) {
      const joined = args.join(" ");
      out.push(expand ? joined.replace(/\\[n0]/g, "\n") : joined);
    }
  }
  return out;
}

function isGeminiDirPath(rawTok, cwd) {
  const g = path.dirname(getUserExportFixedDir()), r = resolveRealOrAncestorPath(resolveHookPath(expandLeadingHomePrefix(cleanFileToken(rawTok)), cwd), { cwd });
  return Boolean(r && [g, resolveRealOrAncestorPath(g)].filter(Boolean).some((d) => isContainedInDir(r, d) && isContainedInDir(d, r)));
}

const XARGS_VAL_FLAGS = wordSet("--max-args --max-procs --max-chars --arg-file");
const XARGS_DIR_VERBS = new Set(["mv", "rmdir", "move-item", "rename-item", "ln", "tar", "zip", "rsync"]);

function extractXargsScripts(tokens, cmdIdx, segments, segIdx, cmdCwds, { includeReads = false } = {}) {
  const args = stripRedirTokens(tokens, cmdIdx + 1);
  let replaceStr = "", delim = "", xi = 0;
  for (; xi < args.length; xi++) {
    const v = args[xi].value;
    if (v === "--") { xi++; break; }
    if (!v.startsWith("-") || v === "-") break;
    if (v.startsWith("--")) {
      if (v === "--replace" || v.startsWith("--replace=")) replaceStr = v.slice(10) || "{}";
      else if (v === "--delimiter") delim = args[++xi]?.value ?? "";
      else if (v.startsWith("--delimiter=")) delim = v.slice(12);
      else if (XARGS_VAL_FLAGS.has(v)) xi++;
      continue;
    }
    for (let k = 1; k < v.length; k++) {
      const ch = v[k], tail = v.slice(k + 1);
      if (ch === "I" || ch === "i") { replaceStr = (tail || (ch === "I" ? args[++xi]?.value : "")) || "{}"; break; }
      if (ch === "d") { delim = tail || (args[++xi]?.value ?? ""); break; }
      if ("LnPsEa".includes(ch)) { if (!tail) xi++; break; }
    }
  }
  const subToks = args.slice(xi), subIdx = stripLeadingShellPrefixes(subToks, 0);
  const subVerb = subIdx < subToks.length ? normalizeCmdName(subToks[subIdx].value) : "";
  if (!subVerb) return [];
  if (!includeReads && !OBVIOUS_MUTATION_VERBS.has(subVerb) && !SHELL_INTERPRETERS.has(subVerb) && !isCodeInterpreter(subVerb) && subVerb !== "env") return [];
  const inputs = [...extractPipeToShellScripts(segments, segIdx), ...(segments[segIdx].heredocBodies || []), ...extractHereStrings(tokens, cmdIdx + 1)];
  const canHitDir = XARGS_DIR_VERBS.has(subVerb) || subToks.slice(subIdx + 1).some((t) => /^-(?:[a-zA-Z]*[rR][a-zA-Z]*|-recursive)$/.test(t.value));
  for (const uSeg of getUpstreamPipeSegs(segments, segIdx)) {
    const uToks = getSegTokens(uSeg), uIdx = stripLeadingShellPrefixes(uToks, 0);
    if (uIdx < uToks.length && normalizeCmdName(uToks[uIdx].value) === "find") {
      const { roots, shallow } = extractFindInfo(stripRedirTokens(uToks, uIdx + 1).map((t) => t.value));
      for (const r of roots) {
        if (!includeReads && shallow && !canHitDir && !cmdCwds.some((c) => isProtectedUserExportDirPath(r, c) || isGeminiDirPath(r, c))) continue;
        inputs.push(/\s/.test(r) ? JSON.stringify(r) : r);
      }
    }
  }
  const tpl = subToks.map((t) => t.raw).join(" ");
  const uDelim = delim.replace(/\\n/g, "\n").replace(/\\r/g, "\r").replace(/\\t/g, "\t").replace(/\\0/g, "\0").replace(/\\\\/g, "\\");
  const lines = inputs.flatMap((s) => (uDelim ? String(s).split(uDelim) : [String(s)]).flatMap((p) => p.split(/[\r\n\0]+/))).map((s) => s.trim()).filter(Boolean);
  return (lines.length ? lines : [""]).map((line) => (replaceStr ? tpl.replaceAll(replaceStr, line) : `${tpl} ${line}`.trim()));
}

function extractNestedShellScripts(tokens, startPos, cmdIdx, verb, seg, segIdx, segments) {
  const out = [];
  if (startPos > 0) {
    const sub = [];
    for (let j = startPos; j < tokens.length && tokens[j].value !== ";" && tokens[j].value !== "+"; j++) sub.push(tokens[j].raw);
    const w = sub.length && extractSimpleWrappedScript(sub.join(" "));
    if (w?.innerScript) out.push(w.innerScript);
  }
  if (SHELL_INTERPRETERS.has(verb)) {
    out.push(...extractHereStrings(tokens, cmdIdx + 1), ...extractPipeToShellScripts(segments, segIdx));
    for (const s of seg.subshells || []) {
      const ss = splitShellSegments(s);
      if (ss.length) out.push(...extractPipeToShellScripts([...ss, { leadingSep: "|", text: "" }], ss.length));
    }
  }
  return out;
}

function checkShellMutations(segments, convId, ctx, depth = 0) {
  if (depth > 4) return null;
  const cwd = ctx?.cwd || "";
  const cwdState = createCwdTracker(cwd);
  const benchDisabled = isBenchmarkGuardDisabled(convId, ctx);
  const pendingAskReasons = [];
  const record = (res) => {
    if (!res) return null;
    if (res.decision === "deny") return res;
    if (res.decision === "force_ask" && res.reason) {
      for (const line of String(res.reason).split("\n")) if (line && !pendingAskReasons.includes(line)) pendingAskReasons.push(line);
    }
    return null;
  };

  for (let segIdx = 0; segIdx < segments.length; segIdx++) {
    const seg = segments[segIdx];
    onSegmentStartCwd(seg, cwdState);
    const tokens = getSegTokens(seg);
    const segCheckCwds = new Set([cwdState.effectiveCwd, ...cwdState.stickyCwds]);
    const writeRedirects = seg.hasWriteRedirect ? [...new Set(extractRedirectTargets(tokens, true))] : [];
    const govChecks = writeRedirects.map((tok) => ({ tok, isDirVerb: false, isDestructive: false, cwds: null }));
    const ueChecks = writeRedirects.map((tok) => ({ tok, includeAncestors: false, cwds: null }));
    const benchChecks = [...writeRedirects];
    const nestedScripts = [extractSimpleWrappedScript(seg.text)?.innerScript, ...(seg.subshells || [])];
    if (seg.heredocBodies?.length && segmentPipesToShell(segments, segIdx)) nestedScripts.push(...seg.heredocBodies);
    const seenCmdIdx = new Set();

    for (const startPos of collectSegmentCommandStartIndices(tokens)) {
      let cmdCwd = cwdState.effectiveCwd;
      const cmdIdx = stripLeadingShellPrefixes(tokens, startPos, (d) => { cmdCwd = resolveHookPath(expandLeadingHomePrefix(cleanFileToken(d)), cmdCwd) || cmdCwd; });
      if (cmdCwd) segCheckCwds.add(cmdCwd);
      if (cmdIdx >= tokens.length || seenCmdIdx.has(cmdIdx)) continue;
      seenCmdIdx.add(cmdIdx);
      const verb = normalizeCmdName(tokens[cmdIdx].value);
      const cmdCwds = [...new Set([cmdCwd, ...cwdState.stickyCwds])];

      if (trackSegmentCwd(verb, tokens, cmdIdx, startPos, seg, segments[segIdx + 1], cwdState)) continue;
      if (isCodeInterpreter(verb)) {
        const nextTok = tokens[cmdIdx + 1]?.value || "";
        const isCanonicalAgyNode = verb === "node" && nextTok && !nextTok.startsWith("-") && isAllowedAgyContextScriptPath(nextTok, cmdCwd, true);
        const joined = [seg, ...getUpstreamPipeSegs(segments, segIdx)].flatMap((s) => [s.text, ...(s.heredocBodies || [])]).join("\n");
        if (!isCanonicalAgyNode && cmdCwds.some((c) => hasCodeInterpreterUserExportMutation(joined, c))) {
          return { decision: "deny", reason: "Antigravity Execution Governance: Direct script mutation of the user transcript export directory ('~/.gemini/transcripts') is prohibited." };
        }
        if (!isCanonicalAgyNode && (mentionsNativeConversationDb(joined) || cmdCwds.some((c) => isNativeConversationDbPath(c, "", ctx)))) {
          const dbRisk = classifyNativeDbShellWriteRisk(joined);
          if (dbRisk.isMutation || dbRisk.isBulkCopy) {
            return evaluateNativeDbAccess(convId, ctx, { isMutation: dbRisk.isMutation, isBulkCopy: dbRisk.isBulkCopy });
          }
        }
      }
      nestedScripts.push(...extractNestedShellScripts(tokens, startPos, cmdIdx, verb, seg, segIdx, segments));
      if (verb === "xargs") nestedScripts.push(...extractXargsScripts(tokens, cmdIdx, segments, segIdx, cmdCwds));
      if (verb === "git") {
        const gArgs = stripRedirTokens(tokens, cmdIdx + 1).map((t) => t.value);
        let gi = 0, gCwd = cmdCwd; const extraGitTargets = [];
        while (gi < gArgs.length && gArgs[gi].startsWith("-")) {
          if (gArgs[gi] === "-C" && gi + 1 < gArgs.length) gCwd = resolveHookPath(expandLeadingHomePrefix(cleanFileToken(gArgs[++gi])), gCwd) || gCwd;
          else if (gArgs[gi].startsWith("-C") && gArgs[gi].length > 2) gCwd = resolveHookPath(expandLeadingHomePrefix(cleanFileToken(gArgs[gi].slice(2))), gCwd) || gCwd;
          else if (gArgs[gi] === "--git-dir" && gi + 1 < gArgs.length) extraGitTargets.push(gArgs[++gi]);
          else if (gArgs[gi].startsWith("--git-dir=")) extraGitTargets.push(gArgs[gi].slice(10));
          else if (GIT_GLOBAL_VALUE_FLAGS.has(gArgs[gi])) gi++;
          gi++;
        }
        const gSub = gArgs[gi]?.toLowerCase();
        if (gSub === "clone" || gSub === "init") {
          const skip = wordSet("-b --branch -o --origin --depth -j --jobs -c --config --reference --template --filter --shallow-since --shallow-exclude"), pos = [];
          for (let k = gi + 1; k < gArgs.length; k++) {
            if (gArgs[k] === "--separate-git-dir" && k + 1 < gArgs.length) extraGitTargets.push(gArgs[++k]);
            else if (gArgs[k].startsWith("--separate-git-dir=")) extraGitTargets.push(gArgs[k].slice(19));
            else if (skip.has(gArgs[k])) k++;
            else if (gArgs[k] === "--") { pos.push(...gArgs.slice(k + 1)); break; }
            else if (!gArgs[k].startsWith("-")) pos.push(gArgs[k]);
          }
          const target = gSub === "clone" ? (pos.length >= 2 ? pos.at(-1) : (pos[0] ? path.basename(stripTrailingSlashes(pos[0]), ".git") : ".")) : (pos[0] || ".");
          for (const tok of [target, ...extraGitTargets]) ueChecks.push({ tok, includeAncestors: false, cwds: [...new Set([gCwd, ...cwdState.stickyCwds])] });
        }
      }
      if (!OBVIOUS_MUTATION_VERBS.has(verb)) continue;
      const isDirVerb = DIR_MUTATION_VERBS.has(verb), isDestructive = DESTRUCTIVE_CONFIG_VERBS.has(verb);
      const { govTargets, benchTargets, ueSpec, findShallowDeleteOnly } = extractVerbMutationTargets(verb, tokens, cmdIdx);
      for (const tok of govTargets) govChecks.push({ tok, isDirVerb, isDestructive, cwds: cmdCwds });
      if (ueSpec) {
        const srcForcesDestAnc = ueSpec.srcs.some((s) => /(?:^|[/\\])\.{1,2}[/\\]*$/.test(s) || (os.platform() === "darwin" && /[/\\]$/.test(s)));
        for (const d of ueSpec.dests) {
          ueChecks.push({ tok: d, includeAncestors: Boolean(ueSpec.noTargetDir || srcForcesDestAnc), cwds: cmdCwds });
          for (const c of cmdCwds) {
            if (isProtectedUserExportDirPath(d, c, { includeAncestors: true })) {
              for (const s of ueSpec.srcs) {
                const base = path.basename(resolveHookPath(expandLeadingHomePrefix(cleanFileToken(s)), c) || s);
                if (base) ueChecks.push({ tok: path.join(d, base), includeAncestors: true, cwds: [c] });
                if (ueSpec.parents) {
                  ueChecks.push({ tok: path.join(d, s), includeAncestors: true, cwds: [c] });
                  if (s.includes("/./")) ueChecks.push({ tok: path.join(d, s.split("/./").at(-1)), includeAncestors: true, cwds: [c] });
                }
              }
            }
          }
        }
        if (ueSpec.checkSrcAnc) for (const s of ueSpec.srcs) ueChecks.push({ tok: s, includeAncestors: true, cwds: cmdCwds });
      } else {
        const allowAnc = isDirVerb && isDestructive && (!(verb === "chmod" || verb === "chown") || tokens.slice(cmdIdx + 1).some((t) => /^-(?:[a-zA-Z]*R[a-zA-Z]*|-recursive)$/.test(t.value)));
        for (const tok of govTargets) {
          if (findShallowDeleteOnly) for (const c of cmdCwds) ueChecks.push({ tok, includeAncestors: isGeminiDirPath(tok, c), cwds: [c] });
          else ueChecks.push({ tok, includeAncestors: allowAnc, cwds: cmdCwds });
        }
      }
      benchChecks.push(...benchTargets);
    }

    const allSegCwds = [...segCheckCwds];
    for (const { tok, isDirVerb, isDestructive, cwds } of govChecks) {
      for (const c of (cwds || allSegCwds)) {
        const checkCtx = c === cwd ? ctx : { ...ctx, cwd: c };
        if (isDirVerb && isProtectedGovernanceDirPath(tok, c)) {
          return { decision: "deny", reason: "Antigravity Execution Governance: Shell mutation of protected Antigravity hook, shim, or governance source files is strictly prohibited." };
        }
        const mutation = isProtectedGovernanceFileMutationPath(tok, convId, checkCtx);
        if (mutation === "feature-source") record({ decision: "force_ask", reason: featureEditPrompt(tok) });
        else if (mutation) {
          if (!isDestructive && isUserEditableGeminiConfigPath(tok, convId, checkCtx)) {
            record({ decision: "force_ask", reason: `[GEMINI CONFIG MUTATION] Shell edit to Antigravity user configuration '${tok}' requires explicit user confirmation.` });
          } else {
            return { decision: "deny", reason: "Antigravity Execution Governance: Shell mutation of protected Antigravity hook, shim, or governance source files is strictly prohibited." };
          }
        }
      }
    }
    if (ueChecks.some(({ tok, includeAncestors, cwds }) => (cwds || allSegCwds).some((c) => isProtectedUserExportDirPath(tok, c, { includeAncestors })))) {
      return { decision: "deny", reason: "Antigravity Execution Governance: Direct shell mutation of the user transcript export directory ('~/.gemini/transcripts') is prohibited; only user-approved 'agy-context transcript export --user-export' may write there." };
    }
    if (ueChecks.some(({ tok, includeAncestors, cwds }) => (cwds || allSegCwds).some((c) => isNativeConversationDbPath(tok, c, ctx, { includeAncestors })))) {
      return evaluateNativeDbAccess(convId, ctx, { isMutation: true });
    }
    if (!benchDisabled && benchChecks.some((tok) => allSegCwds.some((c) => isProtectedBenchmarkFilePath(tok, c)))) {
      record({ decision: "force_ask", reason: "[BENCHMARK MUTATION DETECTED] Shell command mutation of protected evaluator/benchmark artifact requires explicit user confirmation to prevent benchmark contamination. Set AGY_DISABLE_BENCHMARK_GUARD=1 to disable this guard for non-evaluation repos." });
    }

    for (const nested of new Set(nestedScripts.filter(Boolean))) {
      for (const c of allSegCwds) {
        const d = record(checkShellMutations(splitShellSegments(nested), convId, c === cwd ? ctx : { ...ctx, cwd: c }, depth + 1));
        if (d) return d;
      }
    }
  }
  return pendingAskReasons.length ? { decision: "force_ask", reason: pendingAskReasons.join("\n") } : null;
}

// ============================================================================
// `agy-context transcript` CLI Governance & Parent Transcript Isolation
// ============================================================================

const TRANSCRIPT_READ_SUBCOMMANDS = new Set(["read", "query", "step", "health", "list", "ls", "export", "dump", "grep", "search", "find", "stats", "info", "tools", "outline", "summary"]);
const TRANSCRIPT_HELP_SUBCOMMANDS = new Set(["help", "--help", "-h"]);
const TRANSCRIPT_ADMIN_SUBCOMMANDS = new Set(["access", "policy"]);
const ADMIN_MUTATION_TOKENS = new Set(["--off", "--deny-children", "--on", "--reset", "--self-only", "--mode", "--allow", "--deny", "--ttl", "off", "deny", "lock", "on", "open", "reset", "unlock", "self-only"]);

function isAllowedAgyContextScriptPath(scriptToken, cwd = "", strictCanonical = false) {
  if (!scriptToken || hasDotDotTraversal(scriptToken)) return false;
  const norm = scriptToken.replace(/\\/g, "/");
  if (!norm.endsWith("/bin/agy-context.mjs") && norm !== "bin/agy-context.mjs") return false;
  const pluginRoot = path.join(getProfileHomeDir(), ".gemini", "config", "plugins", "agy-context-saver");
  const allowed = new Set([resolveRealOrAncestorPath(path.join(HOOK_REPO_ROOT, "bin", "agy-context.mjs")), resolveRealOrAncestorPath(path.join(pluginRoot, "bin", "agy-context.mjs"))]);
  return (!strictCanonical && norm === "bin/agy-context.mjs") || allowed.has(resolveRealOrAncestorPath(resolveHookPath(scriptToken, cwd)));
}

function isAllowedAgyContextBinaryToken(binToken, cwd = "") {
  if (!binToken || hasDotDotTraversal(binToken)) return false;
  const norm = binToken.replace(/\\/g, "/");
  if (!norm.includes("/")) return ["agy-context", "agy-context-saver"].includes(normalizeCmdName(norm));
  return isAllowedAgyContextScriptPath(binToken, cwd) || /\/\.gemini\/antigravity(?:-cli|-ide)?\/bin\/agy-context(?:-saver)?(?:\.(?:exe|cmd|bat))?$/i.test(norm);
}

function matchPackageRunnerAgySubcommand(tokens, subcommand) {
  if (!Array.isArray(tokens) || tokens.length < 3) return -1;
  const cmd0 = normalizeCmdName(tokens[0]);
  let start = -1;
  if (cmd0 === "npx" || cmd0 === "bunx") {
    start = 1;
  } else if (cmd0 === "npm" || cmd0 === "pnpm") {
    for (let i = 1; i < tokens.length - 2; i++) {
      const tok = String(tokens[i] || "");
      if (tok === "--") break;
      if ((cmd0 === "npm" && (tok === "exec" || tok === "x")) || (cmd0 === "pnpm" && (tok === "dlx" || tok === "exec"))) {
        start = i + 1;
        break;
      }
    }
  }
  if (start === -1) return -1;
  for (let i = start; i < tokens.length - 1; i++) {
    const tok = String(tokens[i] || "");
    if (!tok || tok === "--" || tok.startsWith("-")) continue;
    const pkgOrBin = normalizeCmdName(tok.replace(/(?<=.)@[^@/]+$/, ""));
    const nextIdx = (cmd0 === "npm" || cmd0 === "pnpm") && tokens[i + 1] === "--" ? i + 2 : i + 1;
    if ((pkgOrBin === "agy-context" || pkgOrBin === "agy-context-saver") && tokens[nextIdx] === subcommand) {
      return nextIdx;
    }
  }
  return -1;
}

function parseAgyContextTranscriptTokens(tokens, cwd = "") {
  if (!Array.isArray(tokens) || tokens.length === 0) return null;
  const cmd0 = normalizeCmdName(tokens[0]);
  let subOffset = -1;
  let hasNodeFlags = false;
  let invalidBinaryPath = false;
  if ((cmd0 === "agy-context" || cmd0 === "agy-context-saver") && tokens[1] === "transcript") {
    subOffset = 2;
    invalidBinaryPath = !isAllowedAgyContextBinaryToken(tokens[0], cwd);
  } else if (cmd0 === "node" && tokens.length >= 3) {
    for (let i = 1; i < tokens.length - 1; i++) {
      if ((isAllowedAgyContextScriptPath(tokens[i], cwd) || ["agy-context", "agy-context-saver"].includes(normalizeCmdName(tokens[i]))) && tokens[i + 1] === "transcript") {
        subOffset = i + 2;
        hasNodeFlags = i !== 1;
        invalidBinaryPath = !isAllowedAgyContextScriptPath(tokens[i], cwd);
        break;
      }
    }
  } else {
    const runnerSubIdx = matchPackageRunnerAgySubcommand(tokens, "transcript");
    if (runnerSubIdx !== -1) {
      subOffset = runnerSubIdx + 1;
      invalidBinaryPath = true;
    }
  }
  if (subOffset === -1) return null;
  const subcommand = tokens[subOffset] !== undefined ? String(tokens[subOffset]).trim() : "help";
  const isAnalyzeSub = subcommand === "analyze";
  const isUserExportSub = (subcommand === "export" || subcommand === "dump") && tokens.slice(subOffset + 1).some((t) => t === "--user-export" || t.startsWith("--user-export="));
  if ((isAnalyzeSub || isUserExportSub) && (cmd0 === "node" ? subOffset >= 2 : tokens[0].replace(/\\/g, "/") === "bin/agy-context.mjs")) {
    invalidBinaryPath = !isAllowedAgyContextScriptPath(tokens[cmd0 === "node" ? subOffset - 2 : 0], cwd, true);
  }
  const isReadSub = TRANSCRIPT_READ_SUBCOMMANDS.has(subcommand);
  const isHelpSub = TRANSCRIPT_HELP_SUBCOMMANDS.has(subcommand);
  const isAdminSub = TRANSCRIPT_ADMIN_SUBCOMMANDS.has(subcommand);
  return { subOffset, subcommand, isAnalyzeSub, isReadSub, isHelpSub, isAdminSub, isKnownSubcommand: isAnalyzeSub || isReadSub || isHelpSub || isAdminSub, hasNodeFlags, invalidBinaryPath, tokens };
}

function findAgyContextTranscriptUsage(segments, cwd = "", depth = 0) {
  if (depth > 4) return null;
  for (let idx = 0; idx < segments.length; idx++) {
    const seg = segments[idx];
    let text = (seg.text || "").trim();
    let inSub = false;
    while (text.startsWith("(") && text.endsWith(")")) { inSub = true; text = text.slice(1, -1).trim(); }
    const { prefix: envPrefix, body } = splitEnvPrefix(text);
    const directDetailed = tokenizeShellWordsDetailed(body || text);
    const cleanDirect = seg.hasRedirect ? filterAllowedStderrRedirects(directDetailed) : directDetailed;
    const parsedDirect = parseAgyContextTranscriptTokens((cleanDirect || directDetailed).map((t) => t.value), cwd);
    if (parsedDirect) return { ...parsedDirect, seg, segIndex: idx, totalSegs: segments.length, hadWrapper: inSub || Boolean(envPrefix.trim()) || !cleanDirect };
    const detailed = tokenizeShellWordsDetailed(text);
    for (const startPos of collectSegmentCommandStartIndices(detailed)) {
      const cmdIdx = stripLeadingShellPrefixes(detailed, startPos);
      if (cmdIdx > 0 && cmdIdx < detailed.length) {
        const parsedPrefixed = parseAgyContextTranscriptTokens(detailed.slice(cmdIdx).map((t) => t.value), cwd);
        if (parsedPrefixed) return { ...parsedPrefixed, seg, segIndex: idx, totalSegs: segments.length, hadWrapper: true };
      }
    }
    const wrapped = extractSimpleWrappedScript(text);
    if (wrapped?.innerScript) {
      const m = findAgyContextTranscriptUsage(splitShellSegments(wrapped.innerScript), cwd, depth + 1);
      if (m) return { ...m, hadWrapper: true, totalSegs: Math.max(segments.length, m.totalSegs) };
    }
    for (const sub of seg.subshells || []) {
      const m = findAgyContextTranscriptUsage(splitShellSegments(sub), cwd, depth + 1);
      if (m) return { ...m, hadWrapper: true, totalSegs: Math.max(segments.length, 2) };
    }
  }
  return null;
}

function canCallerMutateTranscriptAccess(convId, ctx = {}) {
  const lineage = getCallerLineage(convId, ctx);
  if (lineage.isChildSession || lineage.isSwarmChild || lineage.launchDirective === "deny" || lineage.launchDirective === "self-only") return false;
  return isTopLevelUnrestrictedSession(convId, lineage, evaluateCallerTranscriptAccess(convId, ctx));
}

const TRANSCRIPT_VALUE_FLAGS = {
  read: new Set(["id", "mode", "last-turns", "last", "tail", "offset", "limit", "start", "end", "max-chars", "out", "output", "file"]),
  query: new Set(["id", "query", "roles", "mode", "start", "end", "last-turns", "last", "tail", "limit", "field", "max-chars", "out", "output", "file"]),
  step: new Set(["id", "step", "call", "start", "end", "field", "tail", "tail-lines", "head", "head-lines", "line-start", "line-end", "max-chars", "out", "output", "file"]),
  health: new Set(["id", "parent", "file"]),
  list: new Set(["limit", "parent", "query", "kind", "id-prefix"]),
  export: new Set(["id", "parent", "start", "end", "limit", "level", "max-chars", "out", "output", "file", "user-export", "model", "max-pages", "out-dir"])
};
const USER_EXPORT_ALLOWED_FLAGS = wordSet("id parent start end limit file user-export level include-thinking redact redact-paths json");
const KNOWN_TRANSCRIPT_VALUE_FLAGS = new Set(Object.values(TRANSCRIPT_VALUE_FLAGS).flatMap((flags) => [...flags]));
const TRANSCRIPT_VALUE_FAMILY = {
  grep: "query", search: "query", find: "query", tools: "query", outline: "query", summary: "query",
  stats: "health", info: "health", ls: "list", dump: "export"
};
const POSITIONAL_QUERY_SUBS = new Set(["query", "grep", "search", "find"]);
const STRICT_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function unwrapSimpleQuote(s) {
  const t = String(s ?? "");
  if (t.length >= 2 && t[0] === "'" && t.at(-1) === "'" && !t.slice(1, -1).includes("'")) return { text: t.slice(1, -1), quote: "'", composite: false };
  if (t.length >= 2 && t[0] === '"' && t.at(-1) === '"') {
    for (let j = 1; j < t.length - 1; j++) {
      if (t[j] === "\\") { if (++j === t.length - 1) return { text: t, quote: '"', composite: true }; continue; }
      if (t[j] === '"') return { text: t, quote: '"', composite: true };
    }
    return { text: t.slice(1, -1), quote: '"', composite: false };
  }
  return { text: t, quote: "", composite: /['"]/.test(t) };
}

function parseRawUserExportArg(rawTok, inline) {
  const t = String(rawTok ?? "");
  if (!inline) return unwrapSimpleQuote(t);
  const w = (t[0] === '"' || t[0] === "'") ? unwrapSimpleQuote(t) : null;
  const eq = (w ? w.text : t).indexOf("=");
  if (eq === -1) return { text: t, quote: w?.quote || "", composite: true };
  if (w) return { text: w.text.slice(eq + 1), quote: w.quote, composite: w.composite };
  return /['"]/.test(t.slice(0, eq)) ? { text: t, quote: "", composite: true } : unwrapSimpleQuote(t.slice(eq + 1));
}

function extractTargetConvIdFromTranscriptTokens(sub, restTokens, restDetailed = null) {
  const family = TRANSCRIPT_VALUE_FAMILY[sub] ?? sub, valueFlags = TRANSCRIPT_VALUE_FLAGS[family];
  const opts = {}, idValues = [], outPaths = [], userExportEntries = [], currentSpans = [], positionals = [], seenFlags = new Set();
  const isMultiCapable = ["export", "dump", "health", "stats", "info"].includes(sub);
  const isCurrentTok = (v, multi = false) => { const p = (multi ? String(v).split(",") : [String(v)]).map((s) => s.trim()).filter(Boolean); return p.length > 0 && p.every((x) => x.toLowerCase() === "current"); };
  let sanitized = false, visual = false, includeThinking = false, redact = false, redactPaths = false, badFlag = "", hasEmptyIdTok = false, afterDoubleDash = false, doubleDashStart = null;
  for (let i = 0; i < restTokens.length; i++) {
    const tok = restTokens[i];
    if (!afterDoubleDash && tok === "--") { afterDoubleDash = true; doubleDashStart = restDetailed?.[i]?.start ?? null; seenFlags.add("--"); continue; }
    if (afterDoubleDash || !tok.startsWith("-") || tok === "-") { positionals.push({ value: tok, detail: restDetailed?.[i] || null, afterDD: afterDoubleDash }); continue; }
    if (tok === "-h") { seenFlags.add("help"); continue; }
    if (!tok.startsWith("--")) { badFlag ||= tok; continue; }
    const eq = tok.indexOf("=");
    const key = eq === -1 ? tok.slice(2) : tok.slice(2, eq);
    seenFlags.add(key);
    if (key === "sanitized" || key === "visual" || key === "include-thinking" || key === "redact" || key === "redact-paths") {
      const iv = eq === -1 ? null : tok.slice(eq + 1);
      if (iv !== null && iv !== "true" && iv !== "false") badFlag ||= tok;
      const b = iv === null ? true : iv === "true";
      if (key === "sanitized") sanitized = b; else if (key === "visual") visual = b; else if (key === "include-thinking") includeThinking = b; else if (key === "redact") redact = b; else redactPaths = b;
      continue;
    }
    if (!valueFlags.has(key)) {
      if (eq !== -1 && (!key || (tok.slice(eq + 1) !== "true" && tok.slice(eq + 1) !== "false"))) badFlag ||= tok;
      if (!KNOWN_TRANSCRIPT_VALUE_FLAGS.has(key)) continue;
      const error = `Antigravity Execution Governance: Flag '--${key}' is not supported on 'agy-context transcript ${sub}'`;
      if ((family === "list" || family === "health") && (key === "out" || key === "output")) {
        return { error: error + ". Pipe to 'jq'/'head' (or use '--out' on outline/query/read/step)." };
      }
      if (sub === "step" && key === "mode") return { error: error + " ('step' always loads full step records)." };
      return { error: error + "." };
    }
    const flagIdx = i;
    const inline = eq !== -1;
    if (key === "user-export") {
      if (!inline && (i + 1 >= restTokens.length || restTokens[i + 1].startsWith("-"))) {
        userExportEntries.push({ bare: true, val: "", rawVal: "", inline: false, quote: "", composite: false });
        continue;
      }
      const valIdx = inline ? i : ++i;
      const val = inline ? tok.slice(eq + 1) : restTokens[valIdx];
      const parsed = parseRawUserExportArg(restDetailed?.[valIdx]?.raw ?? (inline ? tok : val), inline);
      userExportEntries.push({ bare: false, val: String(val).trim(), rawVal: parsed.text.trim(), inline, quote: parsed.quote, composite: parsed.composite });
      continue;
    }
    const valIdx = inline ? i : i + 1;
    const val = inline ? tok.slice(eq + 1) : (valIdx < restTokens.length ? restTokens[++i] : null);
    if (val === null) { badFlag ||= `--${key}`; continue; }
    if (((key === "id" && isCurrentTok(val, isMultiCapable)) || (key === "parent" && isCurrentTok(val, false))) && restDetailed?.[flagIdx] && restDetailed?.[valIdx]) {
      currentSpans.push({ kind: key, start: restDetailed[flagIdx].start, end: restDetailed[valIdx].end });
    }
    if (key === "id") { const parts = String(val).split(",").map((s) => s.trim()).filter(Boolean); if (!parts.length) hasEmptyIdTok = true; else idValues.push(...parts); }
    if ((key === "out" || key === "output") && String(val).trim()) outPaths.push(String(val).trim());
    opts[key] = val;
  }

  const pos = [...positionals];
  const takePosId = () => {
    const item = pos.shift();
    opts.id = item.value;
    if (isCurrentTok(item.value, isMultiCapable) && item.detail) {
      currentSpans.push({ kind: "id", start: item.detail.start, end: item.detail.end, afterDD: Boolean(item.afterDD) });
    }
    return item.value;
  };
  if (POSITIONAL_QUERY_SUBS.has(sub) && opts.query === undefined && opts.id === undefined && pos.length === 1 && STRICT_UUID_RE.test(pos[0].value)) {
    return { error: `Ambiguous positional UUID '${pos[0].value}' for 'transcript ${sub}': pass '--id <uuid>' to inspect that conversation, or '--query <uuid>' to search for that UUID text.` };
  }
  if (POSITIONAL_QUERY_SUBS.has(sub) || sub === "tools") {
    if (opts.query === undefined && pos.length) opts.query = pos.shift().value;
    if (opts.id === undefined && pos.length) idValues.push(takePosId());
  } else if (sub === "step") {
    if (opts.step === undefined && opts.start === undefined && opts.end === undefined && pos.length) opts.step = pos.shift().value;
    if (opts.id === undefined && pos.length) idValues.push(takePosId());
  } else if (sub === "list" || sub === "ls") {
    if (opts.query === undefined && pos.length) opts.query = pos.shift().value;
  } else if (["read", "outline", "summary", "health", "stats", "info", "export", "dump"].includes(sub)) {
    const canTakeId = !isMultiCapable || (opts.parent === undefined && opts.file === undefined);
    if (opts.id === undefined && canTakeId && pos.length) {
      const idTok = takePosId();
      if (isMultiCapable) { const parts = String(idTok).split(",").map((s) => s.trim()).filter(Boolean); if (!parts.length) hasEmptyIdTok = true; else idValues.push(...parts); }
      else idValues.push(idTok);
    }
  }
  if (pos.length) return { error: `Antigravity Execution Governance: Unexpected positional arguments '${pos.map((p) => p.value).join(" ")}' for 'agy-context transcript ${sub}'.` };

  const uniqueIds = [...new Set(idValues.map((s) => { const t = String(s).trim(); return t.toLowerCase() === "current" ? "current" : t; }).filter(Boolean))];
  return {
    targetId: isMultiCapable && uniqueIds.length === 1 ? uniqueIds[0] : (opts.id ? String(opts.id).trim() : null),
    targetIds: uniqueIds,
    targetParent: opts.parent !== undefined ? String(opts.parent).trim() : null,
    outPaths, userExportEntries, seenFlags, currentSpans, doubleDashStart, opts, badFlag, hasEmptyIdTok, includeThinking, redact, redactPaths,
    explicitFile: opts.file ? String(opts.file).trim() : null,
    sanitized,
    visual,
    hasOutDir: opts["out-dir"] !== undefined,
    outDir: opts["out-dir"] !== undefined ? String(opts["out-dir"]).trim() : null
  };
}

// Keep in sync with the filter set. egrep and fgrep are grep variants.
const TRANSCRIPT_FILTER_LABEL = "rg/grep/head/tail/jq/wc/cut/sort/uniq/tr";
const FILTER_NUM_RE = /^\d+$/, FILTER_LINES_RE = /^[+-]?\d+$/, FILTER_BYTES_RE = /^[+-]?\d+[bkmKMGTPEZY]?$/, FILTER_COLOR_RE = /^(?:always|never|auto|ansi)$/i;
const GREP_FILTER_SPEC = {
  sBool: "ivncEFPGwxoqsShHaU", sVal: { e: "pat", m: FILTER_NUM_RE, A: FILTER_NUM_RE, B: FILTER_NUM_RE, C: FILTER_NUM_RE },
  lBool: wordSet("--ignore-case --smart-case --case-sensitive --invert-match --line-number --no-line-number --count --only-matching --fixed-strings --extended-regexp --basic-regexp --perl-regexp --word-regexp --line-regexp --quiet --silent --no-heading --no-filename --with-filename --multiline --text --passthru --passthrough --json --vimgrep --stats"),
  lVal: { "--regexp": "pat", "--max-count": FILTER_NUM_RE, "--after-context": FILTER_NUM_RE, "--before-context": FILTER_NUM_RE, "--context": FILTER_NUM_RE, "--max-columns": FILTER_NUM_RE, "--color": FILTER_COLOR_RE, "--colour": FILTER_COLOR_RE },
  patMode: true
};
const HEAD_FILTER_SPEC = {
  sBool: "qvz", sVal: { n: FILTER_LINES_RE, c: FILTER_BYTES_RE },
  lBool: wordSet("--quiet --silent --verbose --zero-terminated"), lVal: { "--lines": FILTER_LINES_RE, "--bytes": FILTER_BYTES_RE },
  legacyNum: true, maxPos: 0
};
const SAFE_FILTER_SPECS = Object.assign(Object.create(null), {
  head: HEAD_FILTER_SPEC, tail: HEAD_FILTER_SPEC,
  grep: GREP_FILTER_SPEC, egrep: GREP_FILTER_SPEC, fgrep: GREP_FILTER_SPEC, rg: GREP_FILTER_SPEC,
  wc: { sBool: "lwcmL", lBool: wordSet("--lines --words --bytes --chars --max-line-length"), noDD: true, maxPos: 0 },
  jq: { sBool: "rcsRSeaMnj", lBool: wordSet("--raw-output --compact-output --slurp --raw-input --sort-keys --exit-status --ascii-output --monochrome-output --null-input --join-output --tab"), lPair: wordSet("--arg --argjson"), maxPos: 1 },
  cut: { sBool: "snz", sVal: { d: true, f: true, c: true, b: true }, lBool: wordSet("--only-delimited --complement --zero-terminated"), lVal: { "--delimiter": true, "--fields": true, "--characters": true, "--bytes": true, "--output-delimiter": true }, maxPos: 0 },
  sort: { sBool: "rnufhVbdiMRszcCg", sVal: { k: true, t: true }, lBool: wordSet("--reverse --numeric-sort --unique --ignore-case --human-numeric-sort --version-sort --stable --zero-terminated --general-numeric-sort"), lVal: { "--key": true, "--field-separator": true }, maxPos: 0 },
  uniq: { sBool: "cdDuiz", sVal: { f: FILTER_NUM_RE, s: FILTER_NUM_RE, w: FILTER_NUM_RE }, lBool: wordSet("--count --repeated --all-repeated --unique --ignore-case --zero-terminated"), lVal: { "--skip-fields": FILTER_NUM_RE, "--skip-chars": FILTER_NUM_RE, "--check-chars": FILTER_NUM_RE }, maxPos: 0 },
  tr: { sBool: "dscCt", lBool: wordSet("--delete --squeeze-repeats --complement --truncate-set1"), minPos: 1, maxPos: 2 }
});

function isSafeReadOnlyTranscriptFilterSegment(seg) {
  if (!seg || (seg.leadingSep !== "|" && seg.leadingSep !== "|&") || seg.hasHeredoc || seg.hasSubshell) return false;
  const rawTokens = getSegTokens(seg);
  if (!rawTokens?.length || /^[A-Za-z_][A-Za-z0-9_]*=/.test(rawTokens[0].raw)) return false;
  const clean = filterAllowedStderrRedirects(rawTokens);
  const cmdRaw = clean?.[0]?.value;
  if (!cmdRaw || /[/\\]/.test(cmdRaw)) return false;
  const spec = SAFE_FILTER_SPECS[cmdRaw.toLowerCase()];
  if (!spec) return false;

  const args = clean.slice(1).map((t) => t.value);
  let afterDD = false, posCount = 0, hasPat = false;
  const checkVal = (rule, val) => (val === undefined ? false : rule === "pat" ? ((hasPat = true), true) : (rule === true || rule.test(val)));
  for (let i = 0; i < args.length; i++) {
    const v = args[i];
    if (!afterDD && !spec.noDD && v === "--") { afterDD = true; continue; }
    if (afterDD || !v.startsWith("-") || v === "-") { if (spec.maxPos === 0) return false; posCount++; continue; }
    if (spec.legacyNum && /^-\d+$/.test(v)) continue;
    if (v.startsWith("--")) {
      if (spec.lBool?.has(v)) continue;
      if (spec.lPair?.has(v)) { if (i + 2 >= args.length) return false; i += 2; continue; }
      const eq = v.indexOf("="), fl = eq === -1 ? v : v.slice(0, eq), rule = spec.lVal?.[fl];
      if (!rule || !checkVal(rule, eq === -1 ? args[++i] : v.slice(eq + 1))) return false;
      continue;
    }
    for (let j = 1; j < v.length; j++) {
      const ch = v[j];
      if (spec.sBool?.includes(ch)) continue;
      const rule = spec.sVal?.[ch];
      if (!rule || !checkVal(rule, j + 1 < v.length ? v.slice(j + 1) : args[++i])) return false;
      break;
    }
  }
  return spec.patMode ? (hasPat ? posCount === 0 : posCount === 1) : (posCount >= (spec.minPos || 0) && posCount <= spec.maxPos);
}

function checkAgyContextTranscriptCommand(segments, convId, ctx) {
  const cwd = ctx?.cwd || "";
  const match = segments.length ? findAgyContextTranscriptUsage(segments, cwd) : null;
  if (!match) return { matched: false, allowed: false };
  const { seg, segIndex, totalSegs, hadWrapper, subOffset, subcommand, isAnalyzeSub, isReadSub, isHelpSub, isAdminSub, isKnownSubcommand, hasNodeFlags, invalidBinaryPath } = match;
  const fail = (reason, isAccessDenial = false) => ({ matched: true, allowed: false, isAccessDenial, reason });

  if (isAnalyzeSub) {
    if (segIndex !== 0 || totalSegs !== 1 || (seg.leadingSep && seg.leadingSep !== "\n") || hadWrapper || hasNodeFlags || invalidBinaryPath || seg.hasRedirect || seg.hasHeredoc || seg.hasSubshell) {
      return fail("Antigravity Execution Governance: 'agy-context transcript analyze' must be a single unchained command with no pipelines, redirects, wrappers, env prefixes, node flags, heredocs, or subshells.");
    }
    const rawDetailed = getSegTokens(seg).slice(subOffset + 1);
    const parsed = parseAnalyzeArgs(rawDetailed.map((t) => t.value), { rawTokens: rawDetailed });
    if (parsed.help) return { matched: true, allowed: true, subcommand, isAnalyze: true, mode: "open", needsReadGrant: false, injectSelfId: null };
    if (parsed.error) return fail(`Antigravity Execution Governance: Invalid 'agy-context transcript analyze' request (${parsed.error}). Use: agy-context transcript analyze <id> --jq '<expr>' or --jq64 <base64url>.`);
    if (!isSafeSessionId(convId) || convId === "global") return fail("Antigravity Execution Governance: Verified caller identity is required for 'agy-context transcript analyze'.", true);
    const lineage = getCallerLineage(convId, ctx), accessEval = evaluateCallerTranscriptAccess(convId, ctx);
    if (accessEval.error) return fail(accessEval.error);
    if (lineage.lineageStatus !== "ok" || !accessEval.allowed) return fail(`Antigravity Execution Governance: 'agy-context transcript analyze' is restricted for this session (${accessEval.rosterName ? `@${accessEval.rosterName} (${convId})` : convId}) by parent governance [mode=${accessEval.mode}, source=${accessEval.source}]. Do NOT retry transcript inspection commands or attempt direct '.system_generated' file/shell reads.`, true);
    const resolvedTarget = parsed.isCurrent ? convId : parsed.target;
    if (accessEval.mode === "self-only" && resolvedTarget !== convId) return fail(`Antigravity Execution Governance: Cross-session 'agy-context transcript analyze' of '${resolvedTarget}' is disabled in self-only mode (caller: ${convId}).`, true);
    return { matched: true, allowed: true, subcommand, isAnalyze: true, mode: accessEval.mode, targetConvId: resolvedTarget, requestDigest: parsed.requestDigest, needsReadGrant: true, injectSelfId: null };
  }

  const seg0CleanDetailed = !seg.hasRedirect ? getSegTokens(seg) : filterAllowedStderrRedirects(getSegTokens(seg));
  const hasValidPipeline = totalSegs === 1 || (totalSegs <= 7 && (isReadSub || isHelpSub) && segments.slice(1).every(isSafeReadOnlyTranscriptFilterSegment));
  if (segIndex !== 0 || !hasValidPipeline || (seg.leadingSep && seg.leadingSep !== "\n") || hadWrapper || hasNodeFlags || invalidBinaryPath || !seg0CleanDetailed || seg.hasHeredoc || seg.hasSubshell) {
    return fail(`Antigravity Execution Governance: 'agy-context transcript' access to .system_generated must be a single unchained command or piped strictly to read-only stdin filters (${TRANSCRIPT_FILTER_LABEL}; no &&, ;, ||, write redirects, file operands, wrappers, env prefixes, node flags, heredocs, or subshells). Use the installed CLI: select analyze for structured queries, query for text, or step for known fields (list/health only when needed) ${TRANSCRIPT_OUT_HINT}.`);
  }
  const tokens = seg.hasRedirect ? seg0CleanDetailed.map((t) => t.value) : match.tokens;
  if (!isKnownSubcommand) {
    return fail(`Antigravity Execution Governance: Unknown 'agy-context transcript' subcommand '${subcommand}'. Expected read, query, step, analyze, health, list, export, or access.`);
  }

  const brainDirs = getBrainDirs({ activeTranscriptPath: ctx?.transcriptPath || "" });
  const dirDesc = brainDirs.length === 1 ? `'${brainDirs[0]}'` : `'${brainDirs.join("' or '")}'`;
  for (let i = subOffset + 1; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok === "--file" || tok.startsWith("--file=")) {
      const val = String(tok === "--file" ? (tokens[++i] ?? "") : tok.slice("--file=".length)).trim();
      if (!val || hasDotDotTraversal(val) || !isContainedInAnyBrainDir(val, brainDirs, null, { cwd })) {
        return fail(`Antigravity Execution Governance: '--file' in 'agy-context transcript' must stay inside ${dirDesc} without '..' path traversal.`);
      }
      continue;
    }
    if (hasDotDotTraversal(tok)) return fail("Antigravity Execution Governance: Path traversal ('..') is prohibited in 'agy-context transcript' commands.");
  }

  const restTokens = tokens.slice(subOffset + 1);
  if (isHelpSub || (restTokens.length === 1 && (restTokens[0] === "--help" || restTokens[0] === "-h"))) {
    return { matched: true, allowed: true, subcommand, mode: "open", needsReadGrant: false };
  }

  if (isAdminSub) {
    const hasMut = restTokens.some((t) => { const l = String(t).toLowerCase(); return ADMIN_MUTATION_TOKENS.has(l) || /^--(?:mode|allow|deny|ttl)=/.test(l); });
    if (hasMut && !canCallerMutateTranscriptAccess(convId, ctx)) {
      const access = evaluateCallerTranscriptAccess(convId, ctx);
      if (access.error) return fail(access.error);
      return fail("Antigravity Execution Governance: Only the parent/coordinator session may modify 'agy-context transcript access' policy. Child sessions cannot unlock or alter transcript governance.", true);
    }
    return { matched: true, allowed: true, subcommand, mode: "open", needsReadGrant: false, isAccessMutation: hasMut };
  }

  if (isReadSub) {
    const accessEval = evaluateCallerTranscriptAccess(convId, ctx);
    if (accessEval.error) return fail(accessEval.error);
    const denyAccess = (detail = "") => {
      const label = accessEval.rosterName ? `@${accessEval.rosterName} (${convId})` : convId;
      return fail(`Antigravity Execution Governance: 'agy-context transcript ${subcommand}' is restricted for this session (${label}) by parent governance [mode=${accessEval.mode}, source=${accessEval.source}].${detail ? " " + detail : ""} Do NOT retry transcript inspection commands or attempt direct '.system_generated' file/shell reads; proceed with your assigned task using your workspace files and task brief.`, true);
    };
    const isExport = subcommand === "export" || subcommand === "dump";
    const isHealth = subcommand === "health" || subcommand === "stats" || subcommand === "info";
    const isMultiTargetSub = isExport || isHealth;
    const isList = subcommand === "list" || subcommand === "ls";
    if (!accessEval.allowed) {
      if (isExport && restTokens.some((t) => t === "--user-export" || t.startsWith("--user-export="))) {
        return fail("Antigravity Execution Governance: Full readable '--user-export' is restricted to verified top-level user sessions and is disabled for child/subagent/swarm or restricted sessions.", false);
      }
      return denyAccess();
    }

    const targetInfo = extractTargetConvIdFromTranscriptTokens(subcommand, restTokens, seg0CleanDetailed.slice(subOffset + 1));
    if (targetInfo.error) return fail(targetInfo.error);
    const { seenFlags } = targetInfo;
    const isUserExport = isExport && (seenFlags.has("user-export") || targetInfo.userExportEntries.length > 0);

    const resolveOpenTarget = (rejectFile) => {
      let resolvedTarget = targetInfo.targetId || null;
      const injectParentId = (isMultiTargetSub || isList) && targetInfo.targetParent?.toLowerCase() === "current" && convId && convId !== "global" ? convId : null;
      if (isMultiTargetSub || (isList && targetInfo.targetParent)) {
        if (targetInfo.targetParent) resolvedTarget = `parent:${injectParentId || targetInfo.targetParent}`;
        else if (targetInfo.targetIds.length > 1) resolvedTarget = `multi:${[...targetInfo.targetIds].sort().join(",")}`;
        else if (targetInfo.targetIds.length === 1) resolvedTarget = targetInfo.targetIds[0];
      }
      if (targetInfo.explicitFile) {
        const file = resolveHookPath(targetInfo.explicitFile, cwd);
        const matchedDir = isContainedInAnyBrainDir(file, brainDirs);
        if (accessEval.ownerId && !accessEval.isOwner && !matchedDir) {
          return { error: rejectFile(`'--file' paths outside ${dirDesc} are disabled while a parent transcript access policy is active.`) };
        }
        if (matchedDir) {
          const canonicalFile = realOrNull(file);
          resolvedTarget = canonicalFile && extractConvId(canonicalFile, { strictBrainContainment: true, brainDir: matchedDir });
          if (!isSafeSessionId(resolvedTarget)) return { error: rejectFile("'--file' must identify an existing transcript inside a valid conversation directory.") };
        }
      }
      const wasCur = Boolean(targetInfo.targetId && targetInfo.targetId.toLowerCase() === "current");
      const injectSelfId = !isList && !(isMultiTargetSub && (targetInfo.targetParent || targetInfo.targetIds.length > 1)) && !targetInfo.explicitFile && (!targetInfo.targetId || wasCur) && convId && convId !== "global" ? convId : null;
      if (injectSelfId) resolvedTarget = convId;
      return { resolvedTarget, injectParentId, injectSelfId };
    };

    const allowResult = (extra) => ({ matched: true, allowed: true, subcommand, mode: "open", needsReadGrant: true, currentSpans: targetInfo.currentSpans, doubleDashStart: targetInfo.doubleDashStart, seg0Start: seg.start, seg0End: seg.end, ...extra });

    if (isUserExport) {
      if (["help", "sanitized", "visual", "pre-compaction", "model", "max-pages", "out-dir", "force", "out", "output", "max-chars", "full"].some((f) => seenFlags.has(f))) {
        return fail("Antigravity Execution Governance: '--user-export' cannot be combined with '--help', '--sanitized', '--visual', '--out'/'--output', '--full', or '--max-chars'.");
      }
      const unknownFlag = [...seenFlags].find((f) => !USER_EXPORT_ALLOWED_FLAGS.has(f));
      if (unknownFlag !== undefined || targetInfo.badFlag) return fail(`Antigravity Execution Governance: Unsupported or malformed flag '${targetInfo.badFlag || `--${unknownFlag}`}' on 'agy-context transcript export --user-export'.`);
      if (targetInfo.hasEmptyIdTok) return fail("Antigravity Execution Governance: Flag '--id' must contain at least one non-empty conversation ID or 'current'.");
      const rawLevel = targetInfo.opts.level === undefined ? "2" : String(targetInfo.opts.level);
      if (rawLevel !== "1" && rawLevel !== "2" && rawLevel !== "3") return fail(`Antigravity Execution Governance: Invalid '--level' value '${targetInfo.opts.level}': expected 1 (Conversation), 2 (Context), or 3 (Full).`);
      const level = Number(rawLevel);
      const parseBound = (k, min) => { const r = targetInfo.opts[k]; if (r === undefined) return null; const n = String(r).trim() === "" ? NaN : Number(r); return Number.isFinite(n) && Number.isInteger(n) && n >= min ? n : NaN; };
      const startVal = parseBound("start", 0), endVal = parseBound("end", 0), limitVal = parseBound("limit", 1);
      if (Number.isNaN(startVal) || Number.isNaN(endVal) || Number.isNaN(limitVal) || (startVal !== null && endVal !== null && endVal < startVal)) return fail("Antigravity Execution Governance: Invalid '--start', '--end', or '--limit' value on 'agy-context transcript export --user-export'.");
      if (seenFlags.has("parent") && !targetInfo.targetParent) {
        return fail("Antigravity Execution Governance: Flag '--parent' must be a non-empty conversation ID or 'current'.");
      }
      if ((targetInfo.explicitFile && (targetInfo.targetParent !== null || targetInfo.targetIds.length > 0)) ||
          (targetInfo.targetParent !== null && targetInfo.targetIds.length > 0)) {
        return fail("Antigravity Execution Governance: Conflicting selectors for 'agy-context transcript export': pass only one of '--id', '--parent', or '--file'.");
      }
      if (targetInfo.targetIds.length > 1 && targetInfo.targetIds.some((id) => id.toLowerCase() === "current")) {
        return fail("Antigravity Execution Governance: Placeholder 'current' cannot be combined with multiple '--id' values in 'agy-context transcript export'.");
      }
      if (targetInfo.userExportEntries.length !== 1) return fail("Antigravity Execution Governance: '--user-export' may only be provided once.");
      const entry = targetInfo.userExportEntries[0];
      if (!entry.bare) {
        if (!entry.val) return fail("Antigravity Execution Governance: '--user-export' requires a non-empty target directory (or omit the value to use ~/.gemini/transcripts).");
        if (entry.composite) return fail("Antigravity Execution Governance: '--user-export' path cannot contain adjacent, nested, or unmatched quotes.");
        if (entry.val.startsWith("-")) return fail(`Antigravity Execution Governance: Invalid '--user-export' directory '${entry.val}': missing destination path before flag.`);
      }
      const lineage = getCallerLineage(convId, ctx);
      if (!isSafeSessionId(convId) || convId === "global" || lineage.lineageStatus !== "ok" || !isTopLevelUnrestrictedSession(convId, lineage, accessEval)) {
        return fail("Antigravity Execution Governance: Full readable '--user-export' is restricted to verified top-level user sessions and is disabled for child/subagent/swarm or unverified sessions.", false);
      }
      const candidateDir = entry.bare ? null : (process.platform === "win32" ? entry.rawVal : entry.val);
      if (!entry.bare && process.platform !== "win32" && entry.quote === "" && /[\\*?[\]{}]/.test(entry.rawVal)) {
        return fail(`Antigravity Execution Governance: Unquoted '--user-export' path '${entry.rawVal}' cannot contain shell escapes, globs, or brace expansions.`);
      }
      let validatedOutDir;
      try { validatedOutDir = resolveUserExportOutDir(candidateDir, { cwd, requireFixed: true, allowMissingFixed: true }); }
      catch (err) { return fail(`Antigravity Execution Governance: ${err.message}`); }
      if (isProtectedInternalState(validatedOutDir) || isProtectedBenchmarkFilePath(validatedOutDir, cwd) || isProtectedGovernanceFileMutationPath(validatedOutDir, convId, ctx) || isProtectedGovernanceDirPath(validatedOutDir, cwd)) {
        return fail(`Antigravity Execution Governance: Refusing '--user-export' inside protected internal state, governance, brain, or benchmark directory: '${validatedOutDir}'.`);
      }
      const tRes = resolveOpenTarget((msg) => fail(`Antigravity Execution Governance: ${msg}`, false));
      if (tRes.error) return tRes.error;
      const isReg = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
      const checkLog = (p, dir, sDir) => { if (!fs.existsSync(p)) return null; const r = realOrNull(p); return r && isContainedInDir(r, dir) && isContainedInDir(r, sDir) && isReg(r) ? r : false; };
      const plannedIds = [];
      if (targetInfo.explicitFile) {
        if (!/\.jsonl$/i.test(targetInfo.explicitFile)) return fail("Antigravity Execution Governance: Explicit '--file' transcript path must end with .jsonl.");
        const cf = realOrNull(resolveHookPath(targetInfo.explicitFile, cwd));
        if (!cf || !isReg(cf)) return fail("Antigravity Execution Governance: '--file' target is not an existing regular file.");
        const sib = cf.endsWith("transcript.jsonl") ? cf.replace(/transcript\.jsonl$/, "transcript_full.jsonl") : "";
        if (sib && fs.existsSync(sib)) {
          const rs = realOrNull(sib), sd = rs && isContainedInAnyBrainDir(rs, brainDirs);
          if (!sd || !isReg(rs) || extractConvId(rs, { strictBrainContainment: true, brainDir: sd }) !== tRes.resolvedTarget) return fail("Antigravity Execution Governance: Sibling 'transcript_full.jsonl' failed regular-file or conversation containment check.");
        }
        plannedIds.push(tRes.resolvedTarget);
      } else if (targetInfo.targetParent) {
        const parentId = tRes.injectParentId || targetInfo.targetParent;
        if (!isSafeSessionId(parentId)) return fail(`Antigravity Execution Governance: Invalid '--parent' conversation ID '${parentId}'.`);
        const byId = new Map();
        for (const dir of brainDirs) {
          let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
          for (const d of ents) {
            if (!d.isDirectory() || d.isSymbolicLink()) continue;
            const cDir = path.join(dir, d.name), lDir = path.join(cDir, ".system_generated", "logs"), cf = path.join(lDir, "transcript.jsonl"), ff = path.join(lDir, "transcript_full.jsonl");
            const lp = checkLog(fs.existsSync(cf) ? cf : ff, dir, cDir);
            const ch = (!lp && !fs.existsSync(cf) && !fs.existsSync(ff)) ? resolveBrainChunkLogs(lDir, dir, cDir, { preferFull: false }) : null;
            const picked = lp || (ch && !ch.error ? ch.chunkFiles[0] : null);
            if (picked) try { const m = lp ? fs.statSync(lp).mtimeMs : ch.mtimeMs; if (!byId.has(d.name) || m > byId.get(d.name).m) byId.set(d.name, { id: d.name, lp: picked, m }); } catch {}
          }
        }
        for (const it of [...byId.values()].sort((a, b) => b.m - a.m)) if (plannedIds.length < 500 && inspectTranscriptLineageFromFile(it.lp, { expectedPath: it.lp }).parentConvId === parentId) plannedIds.push(it.id);
        if (!plannedIds.length) return fail(`Antigravity Execution Governance: No child conversations found for parent '${parentId}'.`);
      } else {
        const ids = targetInfo.targetIds.length > 1 ? targetInfo.targetIds : [tRes.resolvedTarget];
        const names = ids.length > 1 ? ["transcript.jsonl", "transcript_full.jsonl"] : ["transcript_full.jsonl", "transcript.jsonl"];
        for (const id of ids) {
          if (!id || /[\0/\\]|\.\.|\.jsonl$/i.test(id)) return fail(`Antigravity Execution Governance: Invalid conversation ID '${id || ""}'.`);
          let found = false;
          for (const dir of brainDirs) {
            const sDir = path.join(ids.length > 1 ? (realOrNull(dir) || path.resolve(dir)) : dir, id), lDir = path.join(sDir, ".system_generated", "logs");
            const [r1, r2] = names.map((fn) => checkLog(path.join(lDir, fn), dir, sDir));
            if (r1 === false || (!r1 && r2 === false)) return fail(`Antigravity Execution Governance: Invalid transcript path for '${id}': not a contained regular file.`);
            if (r1 || r2) { found = true; if (ids.length === 1) break; continue; }
            const ch = resolveBrainChunkLogs(lDir, dir, sDir, { preferFull: ids.length === 1 });
            if (ch?.error) return fail(`Antigravity Execution Governance: ${ch.error}`);
            if (ch) { found = true; if (ids.length === 1) break; }
          }
          if (!found) return fail(`Antigravity Execution Governance: Transcript not found for conversation '${id}'.`);
          plannedIds.push(id);
        }
      }
      try { planUserExportFiles(plannedIds, validatedOutDir); } catch (err) { return fail(`Antigravity Execution Governance: ${err.message}`); }
      const requestDigest = computeUserExportRequestDigest({ level, includeThinking: Boolean(targetInfo.includeThinking), redact: Boolean(targetInfo.redact), redactPaths: Boolean(targetInfo.redactPaths), start: startVal, end: endVal, limit: limitVal });
      const targetDesc = tRes.resolvedTarget || convId || "current session";
      const redactDesc = [targetInfo.redact && "secrets", targetInfo.redactPaths && "paths"].filter(Boolean).join("+");
      return allowResult({
        subcommand: "user-export", forceAsk: true, requestDigest,
        forceAskReason: `[USER TRANSCRIPT EXPORT] Export level ${level} (${["", "Conversation", "Context", "Full"][level]}, thinking: ${targetInfo.includeThinking ? "yes" : "no"}${redactDesc ? `, redact: ${redactDesc}` : ""}) readable Markdown transcript for '${targetDesc}' into '${validatedOutDir}'? Explicit user confirmation is required before writing conversation transcripts to disk. The fixed export directory will be created if absent.`,
        targetConvId: tRes.resolvedTarget, injectSelfId: tRes.injectSelfId, injectParentId: tRes.injectParentId
      });
    }
    const badUFlag = ["include-thinking", "level", "redact", "redact-paths"].find((f) => seenFlags.has(f));
    if (isExport && badUFlag) {
      return fail(`Antigravity Execution Governance: '--${badUFlag}' on 'agy-context transcript export' is only supported with '--user-export [dir]'.`);
    }
    if (isExport && targetInfo.sanitized && targetInfo.visual) {
      return fail("Antigravity Execution Governance: Conflicting flags '--sanitized' and '--visual' are mutually exclusive on 'agy-context transcript export'.");
    }
    if (isExport && !targetInfo.sanitized && !targetInfo.visual) {
      return fail("Antigravity Execution Governance: Flag '--sanitized' (or '--visual') is required for 'agy-context transcript export' to enforce transcript isolation (raw transcript export is prohibited).");
    }
    if (isExport && !targetInfo.visual) {
      const badVFlag = ["pre-compaction", "model", "max-pages", "out-dir", "force"].find((f) => seenFlags.has(f));
      if (badVFlag) {
        return fail(`Antigravity Execution Governance: '--${badVFlag}' on 'agy-context transcript export' requires '--visual'.`);
      }
    }
    let injectVisualModelFlag = null;
    let visualManualForceAsk = false;
    let visualManualForceAskReason = "";
    if (isExport && targetInfo.visual) {
      const conflictVFlag = ["out", "output", "full", "max-chars"].find((f) => seenFlags.has(f));
      if (conflictVFlag) {
        return fail(`Antigravity Execution Governance: Conflicting flags: '--visual' cannot be combined with '--${conflictVFlag}' on 'agy-context transcript export'.`);
      }
      const pxModeInfo = resolveAgyPxModeWithSource();
      const pxMode = pxModeInfo.mode;
      if (pxMode === "off") {
        return fail(`Antigravity Execution Governance: Visual Context Pack is disabled (${formatPxOffSource(pxModeInfo)}). Use '--sanitized' Markdown export or plain-text transcript commands instead.`);
      }
      if (pxMode === "manual") {
        visualManualForceAsk = true;
        visualManualForceAskReason = "[VISUAL CONTEXT PACK (manual mode)] Run 'agy-context transcript export --visual' to render sanitized timeline PNGs? Manual mode disables spontaneous visual packing; approve only if you requested it.";
      }
      if (!seenFlags.has("model")) {
        const activeModel = resolveEffectiveHookModel(ctx, convId);
        const flag = formatSafeModelFlag(activeModel);
        if (flag) injectVisualModelFlag = flag;
      }
    }
    if (isExport && targetInfo.visual && targetInfo.hasOutDir) {
      const outErr = validateVisualOutDirArg(targetInfo.outDir, "agy-context transcript export --visual", cwd, convId, ctx, accessEval);
      if (outErr) return outErr.isAccessDenial ? denyAccess(outErr.detail) : fail(outErr.reason);
    }

    for (const outPath of targetInfo.outPaths || []) {
      const resolvedOut = resolveHookPath(outPath, cwd);
      if (
        /^~/.test(outPath) || /\$|%[A-Za-z_][A-Za-z0-9_]*%/.test(outPath) || hasDotDotTraversal(outPath) ||
        isProtectedInternalState(outPath) || isProtectedInternalState(resolvedOut) ||
        isProtectedBenchmarkFilePath(outPath, cwd) || isProtectedGovernanceFileMutationPath(outPath, convId, ctx) ||
        isProtectedExportOutPath(outPath, resolvedOut, { cwd }) || !/\.(?:md|json|txt)$/i.test(outPath)
      ) {
        return fail(`Antigravity Execution Governance: '--out' path '${outPath}' in 'agy-context transcript ${subcommand}' must be a literal (no shell variables, '~', UNC, or device prefixes) safe .md/.json/.txt artifact outside protected internal state, governance, and benchmark directories.`);
      }
      if (accessEval.mode === "self-only" && !isSafeSelfOnlyOutPath(outPath, resolvedOut, convId, { cwd, activeTranscriptPath: ctx?.transcriptPath || "" })) {
        return denyAccess(`'--out' must stay under '<workspace>/scratch/' or '<brainDir>/${convId}/scratch/' in self-only mode (received '${outPath}').`);
      }
    }

    if (accessEval.mode === "self-only") {
      if (isList) return denyAccess("'list'/'ls' across sessions is disabled in self-only mode.");
      if (isMultiTargetSub && targetInfo.targetParent !== null) return denyAccess("'--parent' across sessions is disabled in self-only mode.");
      if (isMultiTargetSub && (targetInfo.targetIds.length > 1 || targetInfo.targetIds.some((id) => id.toLowerCase() !== "current" && id !== convId))) {
        return denyAccess(`Cross-session or multi-session transcript ${isExport ? "export" : "health inspection"} is disabled in self-only mode.`);
      }
      if (targetInfo.explicitFile && !isContainedInAnyBrainDir(targetInfo.explicitFile, brainDirs, convId, { cwd })) {
        return denyAccess(`Cross-session '--file' access outside '${convId}' is disabled in self-only mode.`);
      }
      if (targetInfo.targetId && targetInfo.targetId.toLowerCase() !== "current" && targetInfo.targetId !== convId) {
        return denyAccess(`Cross-session inspection of '${targetInfo.targetId}' is disabled in self-only mode (you may only inspect your own session '${convId}').`);
      }
      const wasCur = Boolean(targetInfo.targetId && targetInfo.targetId.toLowerCase() === "current");
      const injectSelfId = !targetInfo.explicitFile && (!targetInfo.targetId || wasCur) && convId && convId !== "global" ? convId : null;
      return allowResult({
        mode: "self-only", targetConvId: convId, injectSelfId, injectModelFlag: injectVisualModelFlag,
        ...(visualManualForceAsk ? { forceAsk: true, forceAskReason: visualManualForceAskReason } : {})
      });
    }

    const tRes = resolveOpenTarget((msg) => denyAccess(msg));
    if (tRes.error) return tRes.error;
    return allowResult({
      targetConvId: tRes.resolvedTarget, injectSelfId: tRes.injectSelfId, injectParentId: tRes.injectParentId, injectModelFlag: injectVisualModelFlag,
      ...(visualManualForceAsk ? { forceAsk: true, forceAskReason: visualManualForceAskReason } : {})
    });
  }
  return { matched: true, allowed: true, subcommand, mode: "open", needsReadGrant: false };
}

function validateVisualOutDirArg(outDir, cmdLabel, origCwd, convId, ctx, accessEval, effectiveCwds = null) {
  if (accessEval?.error) {
    return { isAccessDenial: false, reason: accessEval.error };
  }
  const raw = String(outDir ?? "");
  if (!raw.trim() || raw.includes("\0")) {
    return { isAccessDenial: false, reason: `Antigravity Execution Governance: '--out-dir' in '${cmdLabel}' requires a non-empty literal directory path without NUL bytes.` };
  }
  const trimmed = raw.trim();
  if (hasUncOrDevicePrefix(trimmed) || /^\\/.test(trimmed)) {
    return { isAccessDenial: false, reason: `Antigravity Execution Governance: '--out-dir' path '${outDir}' in '${cmdLabel}' cannot use UNC, device, or leading-backslash prefixes.` };
  }
  const cwdsToCheck = effectiveCwds?.length ? effectiveCwds : [origCwd];
  for (const c of cwdsToCheck) {
    const resolvedOutDir = resolveHookPath(trimmed, c);
    const canonOutDir = resolveRealOrAncestorPath(resolvedOutDir);
    if (
      /^~/.test(trimmed) || /\$|%[A-Za-z_][A-Za-z0-9_]*%/.test(trimmed) || hasDotDotTraversal(trimmed) ||
      hasUncOrDevicePrefix(resolvedOutDir) || hasUncOrDevicePrefix(canonOutDir) ||
      canonOutDir === path.parse(canonOutDir).root ||
      isProtectedVisualTargetPath(trimmed, { cwd: c }) ||
      isProtectedVisualTargetPath(canonOutDir) ||
      isProtectedInternalState(trimmed) || isProtectedInternalState(resolvedOutDir) || isProtectedInternalState(canonOutDir) ||
      isProtectedBenchmarkFilePath(trimmed, c) || isProtectedGovernanceFileMutationPath(trimmed, convId, { ...ctx, cwd: c }) ||
      isProtectedGovernanceDirPath(resolvedOutDir, c) ||
      isProtectedUserExportDirPath(resolvedOutDir, c) || isProtectedUserExportDirPath(canonOutDir, c) ||
      isNativeConversationDbPath(resolvedOutDir, c, ctx) || isNativeConversationDbPath(canonOutDir, c, ctx) ||
      isCrossConversationTargetDenied(resolvedOutDir, convId, { ...ctx, cwd: c }, accessEval)
    ) {
      return {
        isAccessDenial: false,
        reason: `Antigravity Execution Governance: '--out-dir' path '${outDir}' in '${cmdLabel}' must stay outside protected internal state, governance, credential, foreign brain, and benchmark directories.`
      };
    }
    if (accessEval?.mode === "self-only" && !isSafeSelfOnlyOutPath(trimmed, resolvedOutDir, convId, { cwd: origCwd, allowEqual: true, activeTranscriptPath: ctx?.transcriptPath || "" })) {
      return {
        isAccessDenial: true,
        detail: `'--out-dir' must stay under '<workspace>/scratch/' or '<brainDir>/${convId}/scratch/' in self-only mode (received '${outDir}').`,
        reason: `Antigravity Execution Governance: '--out-dir' in '${cmdLabel}' must stay under '<workspace>/scratch/' or '<brainDir>/${convId}/scratch/' in self-only mode (received '${outDir}').`
      };
    }
  }
  return null;
}

function parseAgyContextPackTokens(tokens, cwd = "") {
  if (!Array.isArray(tokens) || tokens.length < 2) return null;
  const cmd0 = normalizeCmdName(tokens[0]);
  let subOffset = -1;
  let invalidBinaryPath = false;
  if ((cmd0 === "agy-context" || cmd0 === "agy-context-saver") && tokens[1] === "pack") {
    subOffset = 1;
    invalidBinaryPath = !isAllowedAgyContextBinaryToken(tokens[0], cwd);
  } else if (cmd0 === "node" && tokens.length >= 3) {
    for (let i = 1; i < tokens.length - 1; i++) {
      const tok = tokens[i];
      if (
        (isAllowedAgyContextScriptPath(tok, cwd) ||
          ["agy-context", "agy-context-saver"].includes(normalizeCmdName(tok)) ||
          /(?:^|[\\/])agy-context(?:-saver)?\.m?js$/i.test(String(tok || ""))) &&
        tokens[i + 1] === "pack"
      ) {
        subOffset = i + 1;
        invalidBinaryPath = !isAllowedAgyContextScriptPath(tok, cwd) || i !== 1;
        break;
      }
    }
  } else {
    const runnerSubIdx = matchPackageRunnerAgySubcommand(tokens, "pack");
    if (runnerSubIdx !== -1) {
      subOffset = runnerSubIdx;
      invalidBinaryPath = true;
    }
  }
  if (subOffset === -1) return null;
  return { subOffset, tokens, invalidBinaryPath };
}

function isUnresolvedCwdTarget(rawTarget) {
  const expanded = expandLeadingHomePrefix(cleanFileToken(rawTarget));
  return /[$`]|%[A-Za-z_][A-Za-z0-9_]*%|^~/.test(expanded);
}

function findAllAgyContextPackUsages(segments, cwd = "", depth = 0, out = [], inheritedStickyCwds = null, inheritedUnresolvedCwd = false) {
  if (depth > 4) return out;
  const cwdState = createCwdTracker(cwd);
  if (inheritedStickyCwds) for (const c of inheritedStickyCwds) cwdState.stickyCwds.add(c);
  let hasUnresolvedCwd = Boolean(inheritedUnresolvedCwd);
  let hasTrackedCd = false;
  for (let idx = 0; idx < segments.length; idx++) {
    const seg = segments[idx];
    onSegmentStartCwd(seg, cwdState);
    let text = (seg.text || "").trim();
    let inSub = false;
    while (text.startsWith("(") && text.endsWith(")")) { inSub = true; text = text.slice(1, -1).trim(); }
    const { prefix: envPrefix } = splitEnvPrefix(text);
    const fullDetailed = getSegTokens(seg);
    const cleanRedirectDetailed = seg.hasRedirect ? filterAllowedStderrRedirects(fullDetailed) : fullDetailed;
    const hasUnsafeRedirect = Boolean(seg.hasRedirect && !cleanRedirectDetailed);
    const seenCmdIdx = new Set();

    for (const startPos of collectSegmentCommandStartIndices(fullDetailed)) {
      let cmdCwd = cwdState.effectiveCwd;
      let cmdUnresolvedCwd = hasUnresolvedCwd;
      const cmdIdx = stripLeadingShellPrefixes(fullDetailed, startPos, (d) => {
        if (isUnresolvedCwdTarget(d)) cmdUnresolvedCwd = true;
        cmdCwd = resolveHookPath(expandLeadingHomePrefix(cleanFileToken(d)), cmdCwd) || cmdCwd;
      });
      if (cmdIdx >= fullDetailed.length || seenCmdIdx.has(cmdIdx)) continue;
      seenCmdIdx.add(cmdIdx);
      const verb = normalizeCmdName(fullDetailed[cmdIdx].value);
      const cmdCwds = [...new Set([cmdCwd, ...cwdState.stickyCwds].filter(Boolean))];
      const cdInfo = trackSegmentCwd(verb, fullDetailed, cmdIdx, startPos, seg, segments[idx + 1], cwdState);
      if (cdInfo) {
        if (cdInfo.dirTok === "-") {
          if (!hasTrackedCd) hasUnresolvedCwd = true;
        } else if (cdInfo.dirTok && isUnresolvedCwdTarget(cdInfo.dirTok)) {
          hasUnresolvedCwd = true;
        }
        hasTrackedCd = true;
        continue;
      }

      const sliceToks = (cleanRedirectDetailed && cmdIdx === 0 ? cleanRedirectDetailed : fullDetailed.slice(cmdIdx)).map((t) => t.value);
      const parsed = parseAgyContextPackTokens(sliceToks, cmdCwd);
      if (parsed) {
        const hadWrapper = depth > 0 || inSub || cmdIdx > 0 || Boolean(envPrefix.trim()) || Boolean(seg.hasHeredoc) || hasUnsafeRedirect;
        out.push({ ...parsed, seg, segIndex: idx, hadWrapper, effectiveCwds: cmdCwds.length ? cmdCwds : [cwd], hasUnresolvedCwd: cmdUnresolvedCwd });
      }
    }
    const nestedCwds = new Set([cwdState.effectiveCwd, ...cwdState.stickyCwds].filter(Boolean));
    const wrapped = extractSimpleWrappedScript(text);
    if (wrapped?.innerScript) {
      findAllAgyContextPackUsages(splitShellSegments(wrapped.innerScript), cwdState.effectiveCwd || cwd, depth + 1, out, nestedCwds, hasUnresolvedCwd);
    }
    for (const sub of seg.subshells || []) {
      findAllAgyContextPackUsages(splitShellSegments(sub), cwdState.effectiveCwd || cwd, depth + 1, out, nestedCwds, hasUnresolvedCwd);
    }
  }
  return out;
}

function extractPackFlagsFromTokens(tokens, startIdx) {
  const outDirs = [];
  let hasModel = false;
  let hasSetMode = false;
  let isHelp = false;
  for (let i = startIdx; i < tokens.length; i++) {
    const tok = String(tokens[i] ?? "");
    if (tok === "--") break;
    if (tok === "--help" || tok === "-h") isHelp = true;
    else if (tok === "--set-mode") { hasSetMode = true; i++; }
    else if (tok.startsWith("--set-mode=")) hasSetMode = true;
    else if (tok === "--model") { hasModel = true; i++; }
    else if (tok.startsWith("--model=")) hasModel = true;
    else if (tok === "--out-dir") {
      outDirs.push(i + 1 < tokens.length ? String(tokens[++i] ?? "") : "");
    } else if (tok.startsWith("--out-dir=")) {
      outDirs.push(tok.slice("--out-dir=".length));
    } else if (tok === "--include" || tok === "--exclude" || tok === "--diff" || tok === "--max-pages") {
      i++;
    }
  }
  return { outDirs, hasModel, hasSetMode, isHelp };
}

function checkAgyContextPackCommand(segments, convId, ctx) {
  const cwd = ctx?.cwd || "";
  const usages = segments.length ? findAllAgyContextPackUsages(segments, cwd) : [];
  if (!usages.length) return { matched: false, allowed: false };
  const pxModeInfo = resolveAgyPxModeWithSource();
  const pxMode = pxModeInfo.mode;
  const accessEval = evaluateCallerTranscriptAccess(convId, ctx);
  const activeModel = resolveEffectiveHookModel(ctx, convId);
  const safeModelFlag = formatSafeModelFlag(activeModel);
  const baseWorkspaceRoot = ctx?.workspacePath || cwd;
  const wsCanon = baseWorkspaceRoot ? resolveRealOrAncestorPath(baseWorkspaceRoot) : "";
  const ownScratchRoots = convId && convId !== "global" && isSafeSessionId(convId)
    ? getBrainDirs({ activeTranscriptPath: ctx?.transcriptPath || "" })
        .map((b) => resolveRealOrAncestorPath(path.join(b, String(convId), "scratch")))
        .filter(Boolean)
    : [];
  const modelInjections = [];
  let forceAsk = false;
  let forceAskReason = "";
  for (const usage of usages) {
    const info = extractPackFlagsFromTokens(usage.tokens, usage.subOffset + 1);
    if (info.hasSetMode) {
      return {
        matched: true,
        allowed: false,
        reason: "Antigravity Execution Governance: Changing persistent Visual Context Pack mode ('--set-mode') is only allowed from a user terminal, not inside autonomous sessions."
      };
    }
    if (info.isHelp) continue;
    if (pxMode === "off") {
      return {
        matched: true,
        allowed: false,
        reason: `Antigravity Execution Governance: Visual Context Pack is disabled (${formatPxOffSource(pxModeInfo)}). Use bounded plain-text 'read_file' slices instead.`
      };
    }
    if (wsCanon) {
      if (usage.hasUnresolvedCwd) {
        return {
          matched: true,
          allowed: false,
          reason: `Antigravity Execution Governance: 'agy-context pack' uses a dynamic or unresolved working directory ('cd'/'env -C') that cannot be verified inside active workspace root '${baseWorkspaceRoot}'. Use an explicit path inside the workspace or own scratch directory.`
        };
      }
      for (const effCwd of usage.effectiveCwds || []) {
        if (!effCwd) continue;
        const effCanon = resolveRealOrAncestorPath(effCwd, { cwd });
        const inWs = isContainedInDir(effCanon, wsCanon, { allowEqual: true });
        const inOwnScratch = ownScratchRoots.some((sr) => isContainedInDir(effCanon, sr, { allowEqual: true }));
        if (!inWs && !inOwnScratch) {
          return {
            matched: true,
            allowed: false,
            reason: `Antigravity Execution Governance: 'agy-context pack' working directory '${effCwd}' escapes the active workspace root '${baseWorkspaceRoot}'. Run inside the workspace or own scratch directory.`
          };
        }
      }
    }
    for (const outDir of info.outDirs) {
      const outErr = validateVisualOutDirArg(outDir, "agy-context pack", cwd, convId, ctx, accessEval, usage.effectiveCwds);
      if (outErr) return { matched: true, allowed: false, reason: outErr.reason };
    }
    if (pxMode === "manual") {
      forceAsk = true;
      forceAskReason = "[VISUAL CONTEXT PACK (manual mode)] Run 'agy-context pack' to render workspace files into PNG pages? Manual mode disables spontaneous agent packing; approve only if you explicitly requested it.";
    }
    if (!info.hasModel && safeModelFlag && !usage.hadWrapper && !usage.invalidBinaryPath && Number.isInteger(usage.seg?.start) && Number.isInteger(usage.seg?.end)) {
      modelInjections.push({ segStart: usage.seg.start, segEnd: usage.seg.end, flag: safeModelFlag });
    }
  }
  return { matched: true, allowed: true, usages, modelInjections, ...(forceAsk ? { forceAsk, forceAskReason } : {}) };
}

function insertSafeFlagBeforeRedirOrDoubleDash(segCmd, flagAndVal) {
  const toks = tokenizeShellWordsDetailed(segCmd);
  const ddTok = toks.find((t) => t.value === "--" && t.raw === "--");
  if (ddTok && Number.isInteger(ddTok.start)) {
    return `${segCmd.slice(0, ddTok.start)}${flagAndVal} ${segCmd.slice(ddTok.start)}`;
  }
  const lower = segCmd.toLowerCase();
  let tailEnd = segCmd.length;
  while (tailEnd > 0 && /\s/.test(segCmd[tailEnd - 1])) tailEnd--;
  let redirStart = -1, p = tailEnd;
  while (p > 0) {
    let tokStart = -1;
    if (lower.endsWith("2>&1", p)) tokStart = p - 4;
    else {
      let q = lower.endsWith("/dev/null", p) ? p - 9 : (lower.endsWith("nul", p) ? p - 3 : -1);
      if (q >= 2) {
        while (q > 0 && /\s/.test(segCmd[q - 1])) q--;
        if (q >= 2 && segCmd.slice(q - 2, q) === "2>") tokStart = q - 2;
      }
    }
    if (tokStart <= 0 || !/\s/.test(segCmd[tokStart - 1])) break;
    while (tokStart > 0 && /\s/.test(segCmd[tokStart - 1])) tokStart--;
    redirStart = tokStart;
    p = tokStart;
  }
  return redirStart !== -1
    ? `${segCmd.slice(0, redirStart).trimEnd()} ${flagAndVal}${segCmd.slice(redirStart)}`
    : `${segCmd.trimEnd()} ${flagAndVal}`;
}

// ============================================================================
// Prose-Flag Exemptions, Shell Safety Inspection & Blocking Watch Loop Guard
// ============================================================================

const SEARCH_COMMANDS = new Set(["grep", "egrep", "fgrep", "rg", "ripgrep", "ag", "ack", "select-string"]);
const SEARCH_VALUE_FLAGS = wordSet(
  "-e --regexp -f --file -m --max-count -A --after-context -B --before-context -C --context -d --directories --max-depth --depth -t --type -T --type-not -g --glob --iglob -M --max-columns --max-filesize --color --colour --colors -j --threads --replace --sort --sortr --include --exclude --exclude-dir --exclude-from --binary-files --context-separator --group-separator --label"
);

function extractSearchCommandInfo(detailed, allTokens, envPrefix = "") {
  if (!detailed.length) return null;
  const cmd0 = normalizeCmdName(detailed[0].value), cmd1 = detailed[1] ? normalizeCmdName(detailed[1].value) : "", cmd2 = detailed[2] ? normalizeCmdName(detailed[2].value) : "";
  let argStart = -1, searchCmd = cmd0, isGitGrep = false;
  const gitDirs = [];
  if (SEARCH_COMMANDS.has(cmd0)) argStart = 1;
  else if (cmd0 === "rtk" && (cmd1 === "grep" || cmd1 === "rg")) { argStart = 2; searchCmd = cmd1; }
  else if (cmd0 === "node" && detailed[1] && isTrustedLocalRtkLauncherPath(detailed[1].value) && (cmd2 === "grep" || cmd2 === "rg")) { argStart = 3; searchCmd = cmd2; }
  else {
    const gitBase = cmd0 === "git" ? 0 : (cmd0 === "rtk" && cmd1 === "git" ? 1 : (cmd0 === "node" && detailed[1] && isTrustedLocalRtkLauncherPath(detailed[1].value) && cmd2 === "git" ? 2 : -1));
    if (gitBase !== -1) {
      let idx = gitBase + 1;
      while (idx < detailed.length && detailed[idx].value.startsWith("-")) {
        const gv = detailed[idx].value;
        if (gv === "-C" && idx + 1 < detailed.length) gitDirs.push(detailed[idx + 1].value);
        else if (gv.startsWith("-C") && gv.length > 2) gitDirs.push(gv.slice(2));
        idx += GIT_GLOBAL_VALUE_FLAGS.has(gv) ? 2 : 1;
      }
      if (idx < detailed.length && normalizeCmdName(detailed[idx].value) === "grep") { argStart = idx + 1; searchCmd = "grep"; isGitGrep = true; }
    }
  }
  if (argStart === -1) return null;
  const shortVals = (searchCmd === "rg" || searchCmd === "ripgrep") ? "efmABCtTgMjrdE" : "efmABCdD";
  const fileTargets = [...gitDirs], positionals = [], args = stripRedirTokens(detailed, argStart);
  let hasPat = false, afterDD = false, rgFiles = false;
  for (let i = 0; i < args.length; i++) {
    const v = args[i].value;
    if (!afterDD && v === "--") { afterDD = true; continue; }
    if (!afterDD && v.startsWith("-") && v !== "-") {
      if (v === "--files") { hasPat = true; rgFiles = true; continue; }
      if (v === "--regexp" || v.startsWith("--regexp=")) { hasPat = true; if (v === "--regexp") i++; continue; }
      if (v === "--file" || v.startsWith("--file=")) {
        const f = v === "--file" ? args[++i]?.value : v.slice(7);
        if (f) fileTargets.push(f);
        hasPat = true; continue;
      }
      if (v.startsWith("--")) { if (SEARCH_VALUE_FLAGS.has(v)) i++; continue; }
      for (let k = 1; k < v.length; k++) {
        const ch = v[k];
        if (!shortVals.includes(ch)) continue;
        const inlineVal = k + 1 < v.length ? v.slice(k + 1) : null;
        if (ch === "e") { hasPat = true; if (inlineVal === null) i++; }
        else if (ch === "f") { hasPat = true; const f = inlineVal ?? args[++i]?.value; if (f) fileTargets.push(f); }
        else if (inlineVal === null) i++;
        break;
      }
      continue;
    }
    positionals.push(v);
  }
  const pathTargets = hasPat ? positionals : positionals.slice(1);
  return {
    rgFiles, isGitGrep, pathTargets,
    inspectable: [...(envPrefix.trim() ? [envPrefix.trim()] : []), ...extractRedirectTargets(allTokens), ...fileTargets, ...pathTargets].join(" ")
  };
}

function filterProseFlags(detailed, subIdx, allTokens, envPrefix, shouldSkipPair, shouldSkipInline) {
  const kept = envPrefix.trim() ? [envPrefix.trim()] : [];
  let afterDD = false;
  for (let i = 0; i < detailed.length; i++) {
    const tok = detailed[i];
    if (i <= subIdx) { kept.push(tok.value); continue; }
    if (isUnquotedRedir(tok)) {
      kept.push(tok.raw);
      if (!tok.quoted && REDIRECT_OP_REGEX.test(tok.raw) && i + 1 < detailed.length) kept.push(detailed[++i].value);
      continue;
    }
    if (!afterDD && tok.value === "--") { afterDD = true; kept.push(tok.value); continue; }
    if (!afterDD) {
      const nextTok = i + 1 < detailed.length && !isUnquotedRedir(detailed[i + 1]) ? detailed[i + 1] : null;
      if (shouldSkipPair(tok.value, nextTok)) { if (nextTok) i++; continue; }
      if (shouldSkipInline(tok.value)) continue;
    }
    kept.push(tok.value);
  }
  kept.push(...extractRedirectTargets(allTokens));
  return kept.join(" ");
}

const GIT_GLOBAL_VALUE_FLAGS = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--super-prefix", "--config-env"]);

function getInspectableTextForSegment(seg, { hasDownstreamPipe = false } = {}) {
  const allTokens = getSegTokens(seg);
  const { prefix: envPrefix, body } = splitEnvPrefix(seg.text, allTokens);
  const detailed = body && body !== seg.text ? tokenizeShellWordsDetailed(body) : allTokens;
  if (detailed.length === 0) return "";

  const cmd0 = normalizeCmdName(detailed[0].value);
  const cmd1 = detailed[1] ? normalizeCmdName(detailed[1].value) : "";
  const cmd2 = detailed[2] ? normalizeCmdName(detailed[2].value) : "";

  if (!hasDownstreamPipe && (cmd0 === "echo" || cmd0 === "printf" || cmd0 === "write-output")) {
    return [envPrefix.trim(), ...extractRedirectTargets(allTokens)].filter(Boolean).join(" ");
  }

  const rtkBase = (target) => cmd0 === target ? 0 : (cmd0 === "rtk" && cmd1 === target ? 1 : (cmd0 === "node" && detailed[1] && isTrustedLocalRtkLauncherPath(detailed[1].value) && cmd2 === target ? 2 : -1));
  const skipGlobal = (start, valSet) => {
    let idx = start;
    while (idx < detailed.length) {
      const v = detailed[idx].value;
      if (valSet.has(v)) { idx += 2; continue; }
      if (v.startsWith("-")) { idx++; continue; }
      break;
    }
    return idx;
  };

  // git commit/tag (-m) and git log/rev-list/shortlog (--grep/-S/-G)
  const gitBase = rtkBase("git");
  const gitSubIdx = gitBase !== -1 ? skipGlobal(gitBase + 1, GIT_GLOBAL_VALUE_FLAGS) : -1;
  const gitSub = gitSubIdx !== -1 && gitSubIdx < detailed.length ? normalizeCmdName(detailed[gitSubIdx].value) : "";
  if (gitBase !== -1) {
    if (gitSub === "commit" || gitSub === "tag") {
      const preRe = gitSub === "commit" ? /^-[apsnvqezoih]*m$/ : /^-[asfdvin]*m$/;
      const inlRe = gitSub === "commit" ? /^-[apsnvqezoih]*m.+/ : /^-[asfdvin]*m.+/;
      return filterProseFlags(detailed, gitSubIdx, allTokens, envPrefix, (v) => v === "-m" || v === "--message" || preRe.test(v), (v) => v.startsWith("--message=") || (!v.startsWith("--") && inlRe.test(v)));
    }
    if (["log", "rev-list", "shortlog"].includes(gitSub)) {
      return filterProseFlags(detailed, gitSubIdx, allTokens, envPrefix, (v) => v === "--grep" || v === "-S" || v === "-G", (v) => v.startsWith("--grep=") || ((v.startsWith("-S") || v.startsWith("-G")) && v.length > 2));
    }
  }

  // gh pr/issue/release (-b/-t/-n/--subject + action-scoped -c/--comment) and gh api (-f + non-@ -F)
  const ghBase = rtkBase("gh");
  if (ghBase !== -1 && ghBase + 1 < detailed.length) {
    const ghGlobals = new Set(["-R", "--repo", "--hostname"]);
    const subIdx = skipGlobal(ghBase + 1, ghGlobals);
    const ghSub = subIdx < detailed.length ? normalizeCmdName(detailed[subIdx].value) : "";
    if (ghSub === "api") {
      const isFileF = (val) => { const eq = String(val || "").indexOf("="); return eq !== -1 && String(val).slice(eq + 1).startsWith("@"); };
      return filterProseFlags(
        detailed, subIdx, allTokens, envPrefix,
        (v, next) => v === "-f" || v === "--raw-field" || ((v === "-F" || v === "--field") && next && !isFileF(next.value)),
        (v) => v.startsWith("--raw-field=") || (v.startsWith("-f") && v.length > 2 && !v.startsWith("--")) ||
          (v.startsWith("--field=") && !isFileF(v.slice(8))) || (v.startsWith("-F") && v.length > 2 && !v.startsWith("--") && !isFileF(v.slice(2)))
      );
    }
    if (["pr", "issue", "release"].includes(ghSub)) {
      const actIdx = skipGlobal(subIdx + 1, ghGlobals);
      const ghAction = actIdx < detailed.length ? normalizeCmdName(detailed[actIdx].value) : "";
      const allowC = (ghSub === "pr" || ghSub === "issue") && (ghAction === "close" || ghAction === "reopen");
      return filterProseFlags(
        detailed, subIdx, allTokens, envPrefix,
        (v) => ["-b", "--body", "-t", "--title", "-n", "--notes", "--subject"].includes(v) || (allowC && (v === "-c" || v === "--comment")),
        (v) => /^--(?:body|title|notes|subject)=/.test(v) || (allowC && v.startsWith("--comment=")) || (!v.startsWith("--") && (allowC ? /^-[btnc].+/ : /^-[btn].+/).test(v))
      );
    }
  }

  // Search commands (`grep`, `rg`, `git grep`, `rtk grep/rg`): skip pattern, inspect only target paths / -f files / redirects
  const searchInfo = extractSearchCommandInfo(detailed, allTokens, envPrefix);
  if (searchInfo) return searchInfo.inspectable;

  const unquoted = allTokens.map((t) => t.value.replace(/[\r\n]+/g, " ")).join(" ");
  return unquoted && unquoted !== seg.text ? `${seg.text}\n${unquoted}` : seg.text;
}


function collectInspectableTexts(segments, depth = 0) {
  if (depth > 4) return [];
  const texts = [];
  for (let idx = 0; idx < segments.length; idx++) {
    const seg = segments[idx];
    const pipelineCmds = getDownstreamPipeCmds(segments, idx);
    const inspectable = getInspectableTextForSegment(seg, { hasDownstreamPipe: pipelineCmds.length > 1 });
    if (inspectable) texts.push(inspectable);

    const wrapped = extractSimpleWrappedScript(seg.text);
    if (wrapped?.innerScript) texts.push(...collectInspectableTexts(splitShellSegments(wrapped.innerScript), depth + 1));
    for (const sub of seg.subshells || []) texts.push(...collectInspectableTexts(splitShellSegments(sub), depth + 1));

    if (seg.heredocBodies?.length) {
      const hasShell = pipelineCmds.some((c) => SHELL_INTERPRETERS.has(c));
      const hasXargs = pipelineCmds.includes("xargs");
      const hasCode = !seg.hasWriteRedirect && pipelineCmds.some((c) => isCodeInterpreter(c));
      const writesExecScript = seg.hasWriteRedirect && extractRedirectTargets(getSegTokens(seg), true).some(isExecutableScriptPath);
      for (const hd of seg.heredocBodies) {
        if (!hd) continue;
        if (hasShell) texts.push(...collectInspectableTexts(splitShellSegments(hd), depth + 1));
        else if (hasXargs || (hasCode && CODE_FILE_ACCESS_RE.test(hd)) || writesExecScript || /^\s*#!/.test(hd)) texts.push(hd);
      }
    }
  }
  return texts;
}

function hasNonCanonicalAgyTranscriptInvocation(text, depth = 0) {
  if (!text || typeof text !== "string" || depth > 4 || !/agy-context(?:-saver)?/i.test(text) || !/\btranscript\b/i.test(text)) return false;
  if (/\b(?:exec|execSync|execFile|execFileSync|spawn|spawnSync|popen|system|subprocess|child_process)\b/i.test(text) &&
      /\bagy-context(?:-saver)?(?:\.(?:m?js|cmd|exe|bat))?[\s'",\[\]()]{1,24}transcript\b/i.test(text)) return true;
  const segs = splitShellSegments(text);
  if (findAgyContextTranscriptUsage(segs, "", depth)) return true;
  return segs.some((seg) => (seg.heredocBodies || []).some((hd) => hd && hasNonCanonicalAgyTranscriptInvocation(hd, depth + 1)));
}

function internalStateReason(text) {
  const matched = tokenizeShellWordsDetailed(text).find(({ value }) => isProtectedInternalState(value));
  return { code: "internal-state", token: matched?.value ?? text.slice(0, 60) };
}

function getProtectedShellOperationReason(text, { isRestrictedChild = false } = {}) {
  if (!text || typeof text !== "string") return null;
  if (isProtectedInternalState(text)) return internalStateReason(text);
  if (hasNonCanonicalAgyTranscriptInvocation(text)) return { code: "non-canonical-cli" };
  // PT-RUN-001: Only block direct inline import/require/spawn of transcript-core / bin/agy-context for restricted children
  if (isRestrictedChild && hasInlineTranscriptCoreInvocation(text)) {
    return { code: "inline-transcript-core" };
  }
  if (
    /(?:^|[\s;|&(])(?:AGY_TEST_PROFILE_DIR|AGY_BRAIN_DIR|(?:ANTIGRAVITY|GEMINI)_CONVERSATION_ID)=/i.test(text) ||
    /(?:process\.env|os\.environ)\s*(?:\.\s*(?:AGY_TEST_PROFILE_DIR|AGY_BRAIN_DIR|(?:ANTIGRAVITY|GEMINI)_CONVERSATION_ID)\b|\[\s*['"](?:AGY_TEST_PROFILE_DIR|AGY_BRAIN_DIR|(?:ANTIGRAVITY|GEMINI)_CONVERSATION_ID)['"]\s*\])/i.test(text) ||
    /(?:^|[\s;|&(])(?:unset\s+(?:--\s+)?|env\s+(?:-u\s+|--unset[=\s]+))(?:ANTIGRAVITY|GEMINI)_CONVERSATION_ID\b/i.test(text)
  ) return { code: "governance-env" };

  const touchesStateEnv =
    /(?:^|[\s;|&(])(?:XDG_STATE_HOME|LOCALAPPDATA)=/i.test(text) ||
    /(?:process\.env|os\.environ)\s*(?:\.\s*(?:XDG_STATE_HOME|LOCALAPPDATA)\b|\[\s*['"](?:XDG_STATE_HOME|LOCALAPPDATA)['"]\s*\])/i.test(text);
  if (touchesStateEnv && (isRestrictedChild || /\bagy-context(?:-saver)?\b|\bexecution-guard\b|\btranscript(?:-access|-core)?\b|\.gemini\b/i.test(text))) {
    return { code: "governance-env" };
  }

  if (
    /\.gemini[\/\\]+antigravity(?:-cli|-ide)?[\/\\]+brain[\/\\]+(?![^\/\\\s'"]+[\/\\](?:scratch|browser_sandbox|swarm_view|\.agents)(?:$|[\/\\])|[^\/\\\s'"]+[\/\\][^\/\\\s'"]+\.(?:md|txt|json|csv|tsv|yaml|yml|xml|zip|png|jpg|jpeg|gif|svg|html|css|webp|bmp|ico|pdf|mp3|wav|mp4|webm|mov)\b)/i.test(text) &&
    /\b(?:ln|cp|mv|rsync|tar|zip|find|readdir|readdirSync|scandir|listdir|walk|glob|iglob|readFile|readFileSync|createReadStream|open|openSync)\b/i.test(text)
  ) return internalStateReason(text);
  return null;
}

function buildProtectedShellReasonMessage({ code, token }, convId, ctx) {
  if (code === "non-canonical-cli") return `Antigravity Execution Governance: 'agy-context transcript' must be invoked as a single unchained command or piped strictly to read-only stdin filters (${TRANSCRIPT_FILTER_LABEL}; no &&, ;, write redirects, subshells, or '..' traversal). Follow the installed CLI: select analyze for structured queries, query for text, or step for known fields (list/health only when needed) ${TRANSCRIPT_OUT_HINT}.`;
  if (code === "inline-transcript-core") return "Antigravity Execution Governance: Direct inline script or interpreter imports of 'transcript-core.mjs' or 'bin/agy-context.mjs' are prohibited. Invoke 'agy-context transcript' (read-only '|' ok; no '&&'/';') directly via run_command instead.";
  if (code === "governance-env") return "Antigravity Execution Governance: Overriding Antigravity governance/state environment variables (AGY_TEST_PROFILE_DIR, AGY_BRAIN_DIR, ANTIGRAVITY_CONVERSATION_ID, GEMINI_CONVERSATION_ID, or governance-scoped XDG_STATE_HOME/LOCALAPPDATA) inside shell commands is prohibited.";
  return buildInternalStateShellDenial(convId, ctx, token);
}

// 1B.1: Repo-scoped restricted-child lifecycle guard (zero hardcoded `/agy-squad/` regex)
function isRestrictedLifecycleInvocation(segments, cwd = "", depth = 0) {
  if (depth > 4) return false;
  const isOwnScript = (tok) => { const c = cleanFileToken(tok).replace(/\\/g, "/"); return /(?:^|\/)(?:install-register\.mjs|install\.sh|install\.ps1)$/i.test(c) && isInsideAgyContextSaverRepo(resolveHookPath(expandLeadingTilde(c), cwd)); };
  for (const seg of segments) {
    if (/\bagy-context(?:-saver)?(?:\.m?js)?\s+(?:--?)?(?:setup|install|uninstall|restore-backups)\b/i.test(String(seg.text || ""))) return true;
    const tokens = getSegTokens(seg);
    for (const startPos of collectSegmentCommandStartIndices(tokens)) {
      const cmdIdx = stripLeadingShellPrefixes(tokens, startPos);
      if (cmdIdx >= tokens.length) continue;
      const cmdTok = tokens[cmdIdx].value, cmd = normalizeCmdName(cmdTok);
      if (cmd === "npm" || cmd === "pnpm" || cmd === "bun") {
        let prefixDir = "", runSub = "";
        for (let i = cmdIdx + 1; i < tokens.length; i++) {
          const v = tokens[i].value;
          if (["--prefix", "-C", "--dir", "--cwd"].includes(v) && tokens[i + 1]) prefixDir = tokens[++i].value;
          else if (v.startsWith("--prefix=")) prefixDir = v.slice(9);
          else if (v === "run" && tokens[i + 1]) { runSub = tokens[i + 1].value.toLowerCase(); break; }
        }
        if ((runSub === "setup" || runSub === "uninstall") && isInsideAgyContextSaverRepo(resolveHookPath(prefixDir || ".", cwd))) return true;
      }
      if (isOwnScript(cmdTok) || (["node", "npx", "bun", "bash", "sh", "zsh", "dash", "pwsh", "powershell"].includes(cmd) && tokens.slice(cmdIdx + 1).some((t) => !t.value.startsWith("-") && isOwnScript(t.value)))) return true;
    }
    if ([extractSimpleWrappedScript(seg.text)?.innerScript, ...(seg.subshells || [])].some((s) => s && isRestrictedLifecycleInvocation(splitShellSegments(s), cwd, depth + 1))) return true;
  }
  return false;
}

const GH_VALUE_FLAGS = wordSet("-R --repo -i --interval -q --jq -t --template -H --hostname");

function findBlockingWatchLoop(segments, depth = 0) {
  if (depth > 4) return null;
  for (let segIdx = 0; segIdx < segments.length; segIdx++) {
    const seg = segments[segIdx], tokens = getSegTokens(seg);
    let idx = stripLeadingShellPrefixes(tokens, 0);
    while (idx < tokens.length && normalizeCmdName(tokens[idx].value) === "rtk") idx++;
    if (idx < tokens.length && normalizeCmdName(tokens[idx].value) === "gh") {
      const rest = stripRedirTokens(tokens, idx + 1).map((t) => t.value), pos = [];
      let hasHelp = false, hasWatch = false, afterDD = false;
      for (let i = 0; i < rest.length; i++) {
        const tok = String(rest[i] || "");
        if (!afterDD && tok === "--") { afterDD = true; continue; }
        if (!afterDD && tok.startsWith("-") && tok !== "-") {
          if (tok === "--help" || tok === "-h") { hasHelp = true; break; }
          if (tok === "--watch" || /^--watch=(?:true|1|yes)$/i.test(tok) || (!/^-[RiqHt].+/.test(tok) && /^-[a-zA-Z]*w[a-zA-Z]*$/.test(tok))) hasWatch = true;
          else if (GH_VALUE_FLAGS.has(tok) && i + 1 < rest.length) i++;
          continue;
        }
        pos.push(tok.toLowerCase());
      }
      if (!hasHelp && pos[0] === "pr" && pos[1] === "checks" && hasWatch) return { command: "gh pr checks --watch" };
      if (!hasHelp && pos[0] === "run" && pos[1] === "watch") return { command: "gh run watch" };
    }
    const w = extractSimpleWrappedScript(seg.text);
    const subScripts = [w?.innerScript, ...(seg.subshells || []), ...(seg.heredocBodies?.length && segmentPipesToShell(segments, segIdx) ? seg.heredocBodies : [])];
    for (const s of subScripts) if (s) { const r = findBlockingWatchLoop(splitShellSegments(s), depth + 1); if (r) return r; }
  }
  return null;
}

// ============================================================================
// Unified `rtk read` & Degraded `head`/`tail` Bounded Read Parser
// ============================================================================

const RTK_READ_ALLOWED_LEVELS = wordSet("none minimal aggressive");

function parseBoundedReadCommand(cmd, mode) {
  if (!cmd || typeof cmd !== "string") return null;
  const words = tokenizeShellWordsDetailed(cmd), tokens = words.map((w) => w.value);
  if (tokens.length < 2) return null;
  const c0 = normalizeCmdName(tokens[0]);
  const argStart = mode === "rtk"
    ? (c0 === "rtk" && tokens[1].toLowerCase() === "read" ? 2 : (tokens.length >= 3 && c0 === "node" && isTrustedLocalRtkLauncherPath(tokens[1]) && tokens[2].toLowerCase() === "read" ? 3 : -1))
    : ((c0 === "head" || c0 === "tail") ? 1 : -1);
  if (argStart === -1) return null;

  const operands = [], lineLimits = [];
  let operandWord, hasInvalidBound = false, hasDisallowedFlag = false, afterDD = false;
  const recordLimit = (rawVal) => {
    const n = /^\d+$/.test(rawVal) ? Number(rawVal) : NaN;
    if (!Number.isSafeInteger(n) || n < 1 || n > MAX_SPILLOVER_SLICE_LINES) hasInvalidBound = true;
    else lineLimits.push(n);
  };
  for (let i = argStart; i < tokens.length; i++) {
    const tok = tokens[i];
    if (!afterDD && tok === "--") { afterDD = true; continue; }
    if (afterDD || !tok.startsWith("-") || tok === "-") { operands.push(tok); operandWord = words[i]; continue; }
    if (mode === "rtk") {
      if (["--head-lines", "--tail-lines", "--max-lines", "-m"].includes(tok)) { if (i + 1 >= tokens.length) hasInvalidBound = true; else recordLimit(tokens[++i]); continue; }
      const eq = tok.indexOf("=");
      if (eq > 0) {
        const fl = tok.slice(0, eq), fv = tok.slice(eq + 1);
        if (["--head-lines", "--tail-lines", "--max-lines"].includes(fl)) recordLimit(fv);
        else if (fl !== "--level" || !RTK_READ_ALLOWED_LEVELS.has(fv.toLowerCase())) hasDisallowedFlag = true;
        continue;
      }
      if (tok.startsWith("-m") && tok.length > 2) { recordLimit(tok.slice(2)); continue; }
      if (tok === "-l" || tok === "--level") { if (!RTK_READ_ALLOWED_LEVELS.has((tokens[++i] || "").toLowerCase())) hasDisallowedFlag = true; continue; }
      if (tok.startsWith("-l") && tok.length > 2) { if (!RTK_READ_ALLOWED_LEVELS.has(tok.slice(2).toLowerCase())) hasDisallowedFlag = true; continue; }
      if (!/^(?:-n|--line-numbers|--skip-env|-h|--help)$/i.test(tok) && !/^-[nh]+$/i.test(tok)) hasDisallowedFlag = true;
    } else {
      if (tok === "-n" || tok === "--lines") { if (i + 1 >= tokens.length) hasInvalidBound = true; else recordLimit(tokens[++i]); continue; }
      if (tok.startsWith("--lines=")) { recordLimit(tok.slice(8)); continue; }
      if (tok.startsWith("-n") && tok.length > 2) { recordLimit(tok.slice(2)); continue; }
      hasDisallowedFlag = true;
    }
  }
  return { operands, operandWord, hasSafeLineBound: lineLimits.length > 0 && !hasInvalidBound, hasDisallowedFlag };
}

function effectiveShellReadPath(word) {
  if (!word) return "";
  const { value, raw } = word;
  const win = process.platform === "win32";
  if (/['"$%!\x60\r\n]/.test(value) || (!win && raw.includes("\\"))) return "";
  if (raw === '"' + value + '"' || raw === "'" + value + "'") return value.startsWith("~") ? "" : value;
  if (raw !== value || /[\s\\*?[\]{}#<>&|;]/.test(value)) return "";
  if (!value.startsWith("~")) return value;
  const home = process.env.HOME;
  return !win && value.startsWith("~/") && home && path.isAbsolute(home) ? home + value.slice(1) : "";
}

// ============================================================================
// Narrow High-ROI RTK Pre-Gate (`AGY_RTK_MODE=pregate|off`, B1)
// ============================================================================

const RTK_HIGH_ROI_DIRECT_CMDS = wordSet("pytest vitest jest playwright ctest phpunit pest paratest rspec mvn mvnd gradlew sbt tsc eslint ruff mypy ty prettier phpstan rubocop golangci-lint sqlfluff ecs pint");
const RTK_JS_X = wordSet("tsc eslint vitest jest playwright prettier prisma next ng"), RTK_PIP = wordSet("install list outdated"), RTK_BUILD = wordSet("build"), RTK_K8S = wordSet("get logs describe apply");
const RTK_HIGH_ROI_SUBCMDS = {
  cargo: wordSet("test build check clippy install"), go: wordSet("test build vet"), dotnet: wordSet("build restore"),
  npm: wordSet("run lint"), pnpm: wordSet("run install i outdated lint tsc list"), bun: wordSet("test build install add"),
  deno: wordSet("test compile install lint check"), npx: RTK_JS_X, bunx: RTK_JS_X, uv: wordSet("run sync pip"),
  pip: RTK_PIP, pip3: RTK_PIP, next: RTK_BUILD, ng: RTK_BUILD, prisma: wordSet("generate migrate db"),
  docker: wordSet("build compose ps images logs"), kubectl: RTK_K8S, oc: RTK_K8S, git: wordSet("status push pull fetch")
};
const RTK_HIGH_ROI_PKG_RUN_SCRIPTS = wordSet("lint");
const RTK_K8S_FLAGS = wordSet("-n --namespace --context --kubeconfig --cluster --user");
const RTK_RUNNER_VALUE_FLAGS = {
  git: GIT_GLOBAL_VALUE_FLAGS, npm: wordSet("--prefix -C --cwd --workspace -w"), pnpm: wordSet("--dir -C --filter -F --prefix"),
  bun: wordSet("--cwd"), npx: wordSet("-p --package -c --call"), bunx: wordSet("-p --package"),
  uv: wordSet("--directory --project --python -p --with --group --extra"), docker: wordSet("-H --host --context --config -l --log-level"),
  kubectl: RTK_K8S_FLAGS, oc: RTK_K8S_FLAGS
};
const MACHINE_FORMAT_RE = /^(?:json|jsonl|ndjson|yaml|yml|sarif|checkstyle|junit|tap|xml|csv|tsv|jsonpath|custom-columns|go-template|name|compact|unix|concise|rdjson|gitlab|github|blob|dot|short)(?:[=:]|$)/i;

const getAgyRtkMode = () => ["off", "none", "disabled"].includes(String(process.env.AGY_RTK_MODE || "pregate").trim().toLowerCase()) ? "off" : "pregate";

function matchRtkInvocation(text) {
  const direct = text.match(/^((?:["']?[^\s"']*[/\\])?rtk(?:\.exe|\.cmd|\.bat)?["']?\s+)([\s\S]+)$/i);
  if (direct) return { rtkWord: direct[1], rest: direct[2] };
  const launcher = text.match(/^(node(?:\.exe)?\s+(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s"']+))\s+)([\s\S]+)$/i);
  if (launcher && isTrustedLocalRtkLauncherPath(launcher[2] || launcher[3] || launcher[4] || "")) return { rtkWord: launcher[1], rest: launcher[5] };
  return null;
}

function hasMachineReadableOutputFlag(cmd0, subcmd, tokens) {
  const effectiveTool = (cmd0 === "npx" || cmd0 === "bunx") ? subcmd : cmd0;
  const isVitestOrJest = effectiveTool === "vitest" || effectiveTool === "jest";
  for (let i = 1; i < tokens.length; i++) {
    const v = tokens[i].value;
    const low = v.toLowerCase();
    if (
      isVitestOrJest &&
      (low === "--reporter" || low.startsWith("--reporter=") || low === "--reporters" || low.startsWith("--reporters="))
    ) return true;
    if (
      ["--json", "-json", "--porcelain", "--raw", "-ojson", "-oyaml", "-oname"].includes(low) ||
      low.startsWith("--porcelain=") || low.startsWith("-ojsonpath") || low.startsWith("-ocustom-columns") || low.startsWith("-ogo-template") ||
      (low.startsWith("-o=") && MACHINE_FORMAT_RE.test(low.slice(3))) ||
      (/^--(?:format|output|output-format|out-format|message-format|reporter)=/.test(low) && MACHINE_FORMAT_RE.test(low.slice(low.indexOf("=") + 1)))
    ) return true;
    if (["-o", "--output", "--format", "-f", "--output-format", "--out-format", "--message-format", "--reporter"].includes(low) &&
        i + 1 < tokens.length && MACHINE_FORMAT_RE.test(tokens[i + 1].value.toLowerCase())) return true;
    if (cmd0 === "docker" && (low === "--format" || low.startsWith("--format=") || low === "--quiet" || (!v.startsWith("--") && /^-[a-zA-Z]*q[a-zA-Z]*$/.test(v)))) return true;
    if (cmd0 === "git" && subcmd === "status" && (v === "--short" || low.startsWith("--porcelain") || (!v.startsWith("--") && /^-[a-zA-Z]*[sz][a-zA-Z]*$/.test(v)))) return true;
  }
  return false;
}

function findUp(startDir, visit) {
  if (!startDir) return null;
  for (let dir = path.resolve(startDir); ; ) {
    const hit = visit(dir);
    if (hit != null) return hit;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function isLocalBinShadowedByGlobalPath(toolName, startDir) {
  const exts = os.platform() === "win32" ? [".cmd", ".exe", ".bat", ""] : [""];
  const localBin = toolName && findUp(startDir, (dir) => {
    for (const ext of exts) {
      const c = path.join(dir, "node_modules", ".bin", `${toolName}${ext}`);
      try { if (fs.statSync(c).isFile()) return c; } catch {}
    }
    return null;
  });
  const pathBin = localBin && findExecutableOnPath(toolName);
  if (!localBin || !pathBin) return false;
  const isCI = os.platform() === "win32" || os.platform() === "darwin";
  const norm = (p) => { const r = resolveRealOrAncestorPath(p).replace(/\\/g, "/"); return isCI ? r.toLowerCase() : r; };
  return norm(localBin) !== norm(pathBin);
}

function isUnsupportedVitestForRtk(startDir, rtkVersion) {
  if (!isRtkVersionBelow(rtkVersion, 1, 2)) return false;
  const major = findUp(startDir, (dir) => {
    try {
      const opened = openRegularFile(path.join(dir, "node_modules", "vitest", "package.json"), { followSymlinks: true });
      if (!opened) return null;
      try {
        const m = String(JSON.parse(readBoundedFile(opened, 64 * 1024).toString("utf8"))?.version || "").match(/^(\d+)\./);
        return m ? parseInt(m[1], 10) : -1;
      } finally { fs.closeSync(opened.fd); }
    } catch { return null; }
  });
  return major !== null && major >= 5;
}

function resolveNextSegmentCwd(segText, curCwd) {
  const trimmed = String(segText || "").trim();
  const body = trimmed && (splitEnvPrefix(trimmed).body || trimmed).trim();
  const tokens = body ? tokenizeShellWordsDetailed(body) : [];
  if (!tokens.length || normalizeCmdName(tokens[0].value) !== "cd") return curCwd;
  const target = parseCdTarget(tokens, 0);
  return (!target || target === "-" || /[$`]/.test(target)) ? curCwd : path.resolve(curCwd, expandLeadingTilde(target));
}

function filterAllowedStderrRedirects(tokens) {
  const clean = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (isUnquotedRedir(t)) {
      if (t.raw === "2>&" && tokens[i + 1]?.value === "1") { i++; continue; }
      if (t.raw === "2>" && /^(?:\/dev\/null|nul)$/i.test(tokens[i + 1]?.value || "")) { i++; continue; }
      if (/^2>&1$/i.test(t.raw) || /^2>(?:\/dev\/null|nul)$/i.test(t.raw)) continue;
      return null;
    }
    clean.push(t);
  }
  return clean;
}

function shouldDelegateSegmentToRtk(segText, { inPipeline = false, allowInternalReadRewrite = false, cwd = "", rtkVersion = "" } = {}) {
  const trimmed = String(segText || "").trim();
  if (!trimmed || inPipeline) return false;
  const target = (splitEnvPrefix(trimmed).body || trimmed).trim();
  if (!target || matchRtkInvocation(target)) return false;

  const tokens = filterAllowedStderrRedirects(tokenizeShellWordsDetailed(target));
  if (!tokens || tokens.length === 0) return false;
  const cmd0 = normalizeCmdName(tokens[0].value);
  if (!cmd0) return false;
  const effectiveCwd = cwd ? path.resolve(expandLeadingTilde(cwd)) : process.cwd();
  if (allowInternalReadRewrite && (cmd0 === "cat" || cmd0 === "head" || cmd0 === "tail")) return true;
  if (RTK_HIGH_ROI_DIRECT_CMDS.has(cmd0)) {
    if (cmd0 === "vitest" && isUnsupportedVitestForRtk(effectiveCwd, rtkVersion)) return false;
    return !hasMachineReadableOutputFlag(cmd0, "", tokens);
  }
  if (cmd0 === "rake") { const sub = normalizeCmdName(tokens[1]?.value); return (sub === "test" || sub.startsWith("test:")) && !hasMachineReadableOutputFlag(cmd0, sub, tokens); }
  if (cmd0 === "python" || cmd0 === "python3") {
    let idx = 1;
    while (idx < tokens.length && tokens[idx].value.startsWith("-") && tokens[idx].value !== "-m") idx++;
    const mod = tokens[idx]?.value === "-m" ? normalizeCmdName(tokens[idx + 1]?.value) : "";
    return (mod === "pytest" || mod === "mypy") && !hasMachineReadableOutputFlag(mod, "", tokens.slice(idx + 1));
  }

  const allowedSubs = RTK_HIGH_ROI_SUBCMDS[cmd0];
  if (!allowedSubs) return false;
  const valueFlags = RTK_RUNNER_VALUE_FLAGS[cmd0] || new Set();
  const advancePastFlags = (start, vf = valueFlags) => {
    let idx = start;
    while (idx < tokens.length && tokens[idx].value.startsWith("-") && tokens[idx].value !== "--") idx += vf.has(tokens[idx].value) ? 2 : 1;
    return idx;
  };
  const subIdx = advancePastFlags(1);
  const sub = subIdx < tokens.length ? normalizeCmdName(tokens[subIdx].value) : "";
  if (!sub || !allowedSubs.has(sub)) return false;

  if ((cmd0 === "npm" || cmd0 === "pnpm") && sub === "run") {
    const sIdx = advancePastFlags(subIdx + 1, new Set());
    const scriptName = String(tokens[sIdx]?.value || "").trim().toLowerCase();
    if (!RTK_HIGH_ROI_PKG_RUN_SCRIPTS.has(scriptName)) return false;
  }
  if (cmd0 === "npx" || cmd0 === "bunx") {
    if (isLocalBinShadowedByGlobalPath(sub, effectiveCwd)) return false;
    if (sub === "vitest" && isUnsupportedVitestForRtk(effectiveCwd, rtkVersion)) return false;
  }
  if (cmd0 === "pnpm" && sub === "tsc" && isLocalBinShadowedByGlobalPath("tsc", effectiveCwd)) return false;
  if (cmd0 === "uv" && sub === "run") {
    const rIdx = advancePastFlags(subIdx + 1);
    if (rIdx >= tokens.length) return false;
    const rc = normalizeCmdName(tokens[rIdx].value);
    if (["pytest", "ruff", "mypy", "ty"].includes(rc)) return !hasMachineReadableOutputFlag(rc, "", tokens.slice(rIdx));
    if ((rc === "python" || rc === "python3") && tokens[rIdx + 1]?.value === "-m") {
      const mod = normalizeCmdName(tokens[rIdx + 2]?.value);
      return (mod === "pytest" || mod === "mypy") && !hasMachineReadableOutputFlag(mod, "", tokens.slice(rIdx + 2));
    }
    return false;
  }
  if (cmd0 === "uv" && sub === "pip" && !["install", "list", "show"].includes(normalizeCmdName(tokens[advancePastFlags(subIdx + 1)]?.value))) return false;
  if (cmd0 === "docker" && sub === "compose") {
    const cIdx = advancePastFlags(subIdx + 1, new Set(["-f", "--file", "-p", "--project-name", "--env-file"]));
    if (!["ps", "logs", "build"].includes(normalizeCmdName(tokens[cIdx]?.value))) return false;
  }
  return !hasMachineReadableOutputFlag(cmd0, sub, tokens);
}

function delegateRewriteToRtk(rawCmd, rtk) {
  const res = spawnRtk(rtk.exe, ["hook", "antigravity"], {
    input: JSON.stringify({ toolCall: { name: "run_command", args: { CommandLine: rawCmd } } }),
    encoding: "utf-8", timeout: 2000, windowsHide: true
  });
  if (res.error || res.status !== 0 || !res.stdout) return { decision: "allow", commandLine: rawCmd };
  try {
    const p = JSON.parse(res.stdout.trim());
    if (p?.decision === "deny" || p?.decision === "force_ask") return { decision: p.decision, reason: p.reason || "Denied by RTK hook." };
    const rewritten = p?.overwrite?.CommandLine;
    return { decision: "allow", commandLine: typeof rewritten === "string" && rewritten.trim() ? rewritten : rawCmd };
  } catch { return { decision: "allow", commandLine: rawCmd }; }
}

function rewriteCommandViaRtkPreGate(rawCmd, rtk, { allowInternalReadRewrite = false, preSegments = null, cwd = "" } = {}) {
  const segs = preSegments || splitShellSegments(rawCmd);
  const baseCwd = cwd ? path.resolve(expandLeadingTilde(cwd)) : process.cwd();
  const segCwds = new Array(segs.length);
  let curCwd = baseCwd;
  for (let i = 0; i < segs.length; i++) {
    segCwds[i] = curCwd;
    const nextSep = i + 1 < segs.length ? segs[i + 1].leadingSep : "";
    if (segs[i].leadingSep !== "|" && segs[i].leadingSep !== "|&" && nextSep !== "|" && nextSep !== "|&" && nextSep !== "||") {
      curCwd = resolveNextSegmentCwd(segs[i].text, curCwd);
    }
  }
  let result = rawCmd;
  for (let i = segs.length - 1; i >= 0; i--) {
    const seg = segs[i];
    const trimmed = seg.text.trim();
    if (!trimmed) continue;
    const wrap = unwrapShellWrapper(trimmed);
    if (wrap) {
      const inner = rewriteCommandViaRtkPreGate(wrap.inner, rtk, { allowInternalReadRewrite: false, cwd: segCwds[i] });
      if (inner.decision !== "allow") return inner;
      if (inner.commandLine !== wrap.inner) result = result.slice(0, seg.start) + `${wrap.prefix}${wrap.quote}${inner.commandLine}${wrap.quote}` + result.slice(seg.end);
      continue;
    }
    const inPipe = seg.leadingSep === "|" || seg.leadingSep === "|&" || (i + 1 < segs.length && (segs[i + 1].leadingSep === "|" || segs[i + 1].leadingSep === "|&"));
    if (!shouldDelegateSegmentToRtk(trimmed, { inPipeline: inPipe, allowInternalReadRewrite: Boolean(allowInternalReadRewrite && segs.length === 1), cwd: segCwds[i], rtkVersion: rtk?.version || "" })) continue;
    const del = delegateRewriteToRtk(trimmed, rtk);
    if (del.decision !== "allow") return del;
    if (del.commandLine && del.commandLine !== trimmed) result = result.slice(0, seg.start) + del.commandLine + result.slice(seg.end);
  }
  return { decision: "allow", commandLine: result };
}

function formatRtkPrefixForWrapperQuote(rtkPrefix, outerQuote, wrapperPrefix = "") {
  if (!rtkPrefix || !outerQuote) return rtkPrefix;
  if (/^cmd(?:\.exe)?\b/i.test(wrapperPrefix)) return rtkPrefix.includes('"') || rtkPrefix.includes("'") ? null : rtkPrefix;
  if (/^(?:powershell|pwsh)(?:\.exe)?\b/i.test(wrapperPrefix)) {
    if (outerQuote === '"') return /[$`]/.test(rtkPrefix) ? null : (rtkPrefix.includes('"') ? rtkPrefix.replace(/"([^"\r\n]*)"/g, (_, inner) => `'${inner.replace(/'/g, "''")}'`) : rtkPrefix);
    return outerQuote === "'" && rtkPrefix.includes("'") ? rtkPrefix.replace(/'/g, "''") : rtkPrefix;
  }
  if (outerQuote === '"') {
    if (/[$`]/.test(rtkPrefix)) return null;
    if (!rtkPrefix.includes('"')) return rtkPrefix;
    return !rtkPrefix.includes("'") ? rtkPrefix.replace(/"/g, "'") : rtkPrefix.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  }
  return outerQuote === "'" && rtkPrefix.includes("'") ? rtkPrefix.replace(/'/g, "'\\''") : rtkPrefix;
}

function postProcessCommand(rawCmd, effCmd, rtkPrefix) {
  if (!rtkPrefix || rtkPrefix === "rtk") return effCmd;
  const rawSegs = splitShellSegments(rawCmd);
  const effSegs = splitShellSegments(effCmd);
  const sameCount = rawSegs.length === effSegs.length;
  let result = effCmd;
  for (let i = effSegs.length - 1; i >= 0; i--) {
    const seg = effSegs[i];
    const trimmedEff = seg.text.trim();
    const trimmedRaw = (sameCount ? rawSegs[i].text : rawCmd).trim();
    let replacement = trimmedEff;
    const effWrap = unwrapShellWrapper(trimmedEff);
    if (effWrap) {
      const rawWrap = unwrapShellWrapper(trimmedRaw);
      const wrappedPfx = formatRtkPrefixForWrapperQuote(rtkPrefix, effWrap.quote, effWrap.prefix);
      replacement = wrappedPfx === null ? (trimmedRaw || trimmedEff) : `${effWrap.prefix}${effWrap.quote}${postProcessCommand(rawWrap ? rawWrap.inner : effWrap.inner, effWrap.inner, wrappedPfx)}${effWrap.quote}`;
    } else {
      const { prefix: envPfx, body } = splitEnvPrefix(trimmedEff);
      const target = body || trimmedEff;
      if (!matchRtkInvocation(target)) {
        if (/^uv(?:\.exe)?\s+run\s+rtk(?:\.exe|\.cmd|\.bat)?(?=\s)/i.test(target)) {
          replacement = `${envPfx}${target.replace(/^(uv(?:\.exe)?\s+run\s+)rtk(?:\.exe|\.cmd|\.bat)?(?=\s)/i, (_, pfx) => `${pfx}${rtkPrefix}`)}`;
        }
      } else if (/^rtk(?:\.exe|\.cmd|\.bat)?\s+/i.test(target)) {
        replacement = `${envPfx}${target.replace(/^rtk(?:\.exe|\.cmd|\.bat)?(?=\s)/i, () => rtkPrefix)}`;
      }
    }
    if (replacement !== seg.text) result = result.slice(0, seg.start) + replacement + result.slice(seg.end);
  }
  return result;
}

// ============================================================================
// Main Section 1 Entrypoint (`handleRunCommand`)
// ============================================================================

function expandStaticAgyAliases(text) {
  const aliases = new Map();
  for (const match of text.matchAll(/(?<![\w$])(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(?:"([^"]*)"|'([^']*)'|([^\s;&|'"]+))/g)) {
    const value = match[2] ?? match[3] ?? match[4];
    if (/agy-context(?:-saver)?/i.test(value)) aliases.set(match[1], value);
  }
  let expanded = text;
  for (const [name, value] of aliases) {
    expanded = expanded.replace(new RegExp(`\\$(?:\\{${name}\\}|${name}(?![\\w]))`, "g"), () => value);
  }
  return expanded;
}

const ALWAYS_REC_READERS = wordSet("rg ripgrep ag ack fd find tree du tar zip rsync");
const OPT_REC_READERS = wordSet("grep egrep fgrep ls dir cp diff get-childitem gci");
const REC_SHORT_VALS = { fd: "dtTeEcSjxX", tree: "LPIo", du: "dBtX", ls: "IwT", dir: "IwT" };
const REC_LONG_VALS = wordSet("--max-depth --min-depth --exact-depth --type --extension --exclude --exclude-from --ignore --ignore-file --block-size --threshold --sort --time --time-style --color --format --width --tabsize --hide --filelimit --size --threads --max-results --base-directory --search-path --quoting-style --changed-within --changed-before --owner --charset -filter -include -exclude -depth");

function hasUnquotedGlob(raw) {
  let q = "";
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (q) { if (c === "\\" && q === '"') i++; else if (c === q) q = ""; }
    else if (c === "\\") i++;
    else if (c === "'" || c === '"') q = c;
    else if ("*?[]{}".includes(c)) return true;
  }
  return false;
}

function extractRecReaderPaths(effVerb, tokens, startIdx) {
  const args = stripRedirTokens(tokens, startIdx), shortVals = REC_SHORT_VALS[effVerb] || "";
  const pos = [], fdPaths = [];
  let afterDD = false;
  for (let i = 0; i < args.length; i++) {
    const v = args[i].value, low = v.toLowerCase();
    if (!afterDD && v === "--") { afterDD = true; continue; }
    if (!afterDD && effVerb === "dir" && /^\/[a-z]/i.test(v)) continue;
    if (!afterDD && v.startsWith("-") && v !== "-") {
      if (effVerb === "fd" && (v === "--search-path" || v.startsWith("--search-path="))) {
        const sp = v.includes("=") ? v.slice(14) : args[++i]?.value;
        if (sp) fdPaths.push(sp);
        continue;
      }
      if (v.startsWith("--") || ["-filter", "-include", "-exclude", "-depth"].includes(low)) {
        if (!v.includes("=") && REC_LONG_VALS.has(low)) i++;
        continue;
      }
      if (shortVals && shortVals.includes(v.at(-1)) && ![...v.slice(1, -1)].some((ch) => shortVals.includes(ch))) i++;
      continue;
    }
    pos.push(v);
  }
  return effVerb === "fd" ? (fdPaths.length ? fdPaths : pos.slice(1)) : pos;
}

function checkShellCrossConversationBrainAccess(segments, inspectableCombined, convId, ctx, callerAccess) {
  const access = callerAccess || evaluateCallerTranscriptAccess(convId, ctx);
  if (!access.isRestrictedChild && access.allowed && access.mode !== "self-only") return null;
  const checkVal = (raw) => {
    if (!raw || typeof raw !== "string") return false;
    if (isCrossConversationTargetDenied(raw, convId, ctx, access)) return true;
    const eq = raw.indexOf("=");
    return eq > 0 && eq < raw.length - 1 && isCrossConversationTargetDenied(raw.slice(eq + 1), convId, ctx, access);
  };
  const brainDirs = getBrainDirs({ activeTranscriptPath: ctx?.transcriptPath || "" }).map((d) => stripTrailingSlashes(d.replace(/\\/g, "/"))).filter(Boolean);
  const scanLiteral = (text) => {
    if (!text || typeof text !== "string") return false;
    for (const m of text.matchAll(/(?:^|[\s"'`<>|;()\[\]{}])([^\s"'`<>|;()\[\]{}]*\.gemini[\/\\]+antigravity(?:-cli|-ide)?[\/\\]+brain[\/\\]+[^\s"'`<>|;()\[\]{}]+)/gi)) {
      if (checkVal(m[1])) return true;
    }
    const norm = text.replace(/\\/g, "/");
    for (const bDir of brainDirs) {
      for (let pos = norm.indexOf(bDir + "/"); pos !== -1; pos = norm.indexOf(bDir + "/", pos + bDir.length + 1)) {
        const owner = norm.slice(pos + bDir.length + 1).split(/[/\s"'`<>|;()\[\]{}]/)[0];
        if (owner && (!convId || convId === "global" || owner !== convId)) return true;
      }
    }
    return false;
  };
  const brainDenial = { decision: "deny", reason: "Antigravity Execution Governance: Cross-conversation shell access to another session's brain artifacts is prohibited under Parent Transcript Isolation." };
  if ((ctx?.cwd && checkVal(ctx.cwd)) || scanLiteral(inspectableCombined)) return brainDenial;

  const geminiDir = path.dirname(getUserExportFixedDir());
  const checkUeVal = (raw, cwd, includeAncestors) => {
    if (!raw || typeof raw !== "string") return false;
    if (isProtectedUserExportDirPath(raw, cwd, { includeAncestors })) return true;
    const eq = raw.indexOf("=");
    if (eq > 0 && eq < raw.length - 1 && isProtectedUserExportDirPath(raw.slice(eq + 1), cwd, { includeAncestors })) return true;
    const ps = raw.match(/^-(?:literal|file)?path:(.+)$/i);
    return Boolean(ps && isProtectedUserExportDirPath(ps[1], cwd, { includeAncestors }));
  };
  const scanSegs = (segs, initialCwd, depth = 0) => {
    if (depth > 4) return null;
    const cwdState = createCwdTracker(initialCwd);
    let hitUe = false;
    for (let segIdx = 0; segIdx < segs.length; segIdx++) {
      const seg = segs[segIdx];
      onSegmentStartCwd(seg, cwdState);
      const toks = getSegTokens(seg), redirs = extractRedirectTargets(toks);
      if (toks.some((t) => checkVal(t.value) || (t.raw !== t.value && checkVal(t.raw))) || redirs.some(checkVal)) return "brain";
      const segCwds = new Set([cwdState.effectiveCwd, ...cwdState.stickyCwds]);
      const hasDownstreamPipe = segIdx + 1 < segs.length && (segs[segIdx + 1].leadingSep === "|" || segs[segIdx + 1].leadingSep === "|&");
      const hasUpstreamPipe = seg.leadingSep === "|" || seg.leadingSep === "|&";
      const hasInputRedir = toks.some((t) => !t.quoted && /^(?:0?<(?:$|[^>&])|<<<)/.test(t.raw));
      const inspText = getInspectableTextForSegment(seg, { hasDownstreamPipe });
      const inspToks = inspText ? tokenizeShellWordsDetailed(inspText) : [];
      const nested = [extractSimpleWrappedScript(seg.text)?.innerScript, ...(seg.subshells || [])];
      let anyRecReader = false;

      for (const startPos of collectSegmentCommandStartIndices(toks)) {
        let cmdCwd = cwdState.effectiveCwd;
        const cmdIdx = stripLeadingShellPrefixes(toks, startPos, (d) => { cmdCwd = resolveHookPath(expandLeadingHomePrefix(cleanFileToken(d)), cmdCwd) || cmdCwd; });
        if (cmdCwd) segCwds.add(cmdCwd);
        if (cmdIdx >= toks.length) continue;
        const cmdCwds = [...new Set([cmdCwd, ...cwdState.stickyCwds])];
        const verb = normalizeCmdName(toks[cmdIdx].value);
        const isRtkNode = verb === "node" && cmdIdx + 2 < toks.length && isTrustedLocalRtkLauncherPath(toks[cmdIdx + 1].value);
        const effVerb = isRtkNode ? normalizeCmdName(toks[cmdIdx + 2].value) : (verb === "rtk" && cmdIdx + 1 < toks.length ? normalizeCmdName(toks[cmdIdx + 1].value) : verb);
        const effArgStart = cmdIdx + (isRtkNode ? 3 : (effVerb === verb ? 1 : 2));
        const cdRes = trackSegmentCwd(verb, toks, cmdIdx, startPos, seg, segs[segIdx + 1], cwdState);
        if (cdRes) { if (cdRes.dirTok && cmdCwds.some((c) => isProtectedUserExportDirPath(cdRes.dirTok, c))) hitUe = true; continue; }
        const recArgs = toks.slice(effArgStart);
        const hasRecFlag = effVerb === "ls" ? recArgs.some((t) => /^-(?:[a-zA-Z]*R[a-zA-Z]*|-recursive)$/.test(t.value))
          : effVerb === "cp" ? recArgs.some((t) => /^-(?:[a-zA-Z]*[rRa][a-zA-Z]*|-recursive|-archive)$/.test(t.value))
          : (effVerb === "dir" || effVerb === "get-childitem" || effVerb === "gci") ? recArgs.some((t) => /^-recurse$|^\/s$/i.test(t.value))
          : recArgs.some((t, idx) => /^-(?:[a-zA-Z]*[rR][a-zA-Z]*|-(?:dereference-)?recursive)$/.test(t.value) || /^--directories=recurse$|^-drecurse$/i.test(t.value) || (t.value === "-d" && /^recurse$/i.test(recArgs[idx + 1]?.value || "")));
        const sInfo = extractSearchCommandInfo(toks.slice(cmdIdx), toks);
        if (ALWAYS_REC_READERS.has(effVerb) || (OPT_REC_READERS.has(effVerb) && hasRecFlag) || sInfo?.isGitGrep) {
          anyRecReader = true;
          if (effVerb === "find") {
            if (extractFindInfo(stripRedirTokens(toks, effArgStart).map((t) => t.value)).roots.some((r) => cmdCwds.some((c) => isProtectedUserExportDirPath(r, c, { includeAncestors: true })))) hitUe = true;
          } else {
            const expPaths = sInfo ? sInfo.pathTargets : extractRecReaderPaths(effVerb, toks, effArgStart);
            const ignoresStdin = ["fd", "tree", "du", "ls", "dir", "get-childitem", "gci", "grep", "egrep", "fgrep"].includes(effVerb) || Boolean(sInfo?.rgFiles || sInfo?.isGitGrep);
            const hasOutsideTarget = expPaths.length > 0 && expPaths.every((p) =>
              cmdCwds.every((c) => {
                const res = resolveHookPath(expandLeadingHomePrefix(cleanFileToken(p)), c);
                return Boolean(res && !isProtectedUserExportDirPath(p, c, { includeAncestors: true }) && !isContainedInDir(res, geminiDir) && fs.existsSync(res));
              })
            );
            if (!hasOutsideTarget && (ignoresStdin || (!hasUpstreamPipe && !hasInputRedir)) && cmdCwds.some((c) => isProtectedUserExportDirPath(".", c, { includeAncestors: true }))) hitUe = true;
          }
        }
        if (isCodeInterpreter(verb)) {
          const joined = [seg, ...getUpstreamPipeSegs(segs, segIdx)].flatMap((s) => [s.text, ...(s.heredocBodies || [])]).join("\n");
          if (cmdCwds.some((c) => hasCodeInterpreterUserExportMutation(joined, c, { includeReads: true }))) hitUe = true;
        }
        nested.push(...extractNestedShellScripts(toks, startPos, cmdIdx, verb, seg, segIdx, segs));
        if (verb === "xargs") nested.push(...extractXargsScripts(toks, cmdIdx, segs, segIdx, cmdCwds, { includeReads: true }));
      }

      const allCwds = [...segCwds];
      if (inspToks.some((t) => allCwds.some((c) => checkUeVal(t.value, c, anyRecReader) || (t.raw !== t.value && checkUeVal(t.raw, c, anyRecReader)))) ||
          toks.some((t) => hasUnquotedGlob(t.raw) && allCwds.some((c) => checkUeVal(t.value, c, false))) ||
          redirs.some((r) => allCwds.some((c) => checkUeVal(r, c, false)))) hitUe = true;
      if (seg.heredocBodies?.length) {
        const pipeCmds = getDownstreamPipeCmds(segs, segIdx);
        const pipesShell = pipeCmds.some((c) => SHELL_INTERPRETERS.has(c));
        const pipesCodeOrXargs = pipeCmds.some((c) => c === "xargs" || isCodeInterpreter(c));
        const writesExec = seg.hasWriteRedirect && extractRedirectTargets(toks, true).some(isExecutableScriptPath);
        for (const hd of seg.heredocBodies) {
          if (!hd) continue;
          if (scanLiteral(hd)) return "brain";
          if (pipesShell) { nested.push(hd); continue; }
          if (tokenizeShellWordsDetailed(hd).some((t) => checkVal(t.value))) return "brain";
          if ((pipesCodeOrXargs || writesExec || /^\s*#!/.test(hd)) && (mentionsProtectedUserExportDir(hd) || allCwds.some((c) => hasCodeInterpreterUserExportMutation(hd, c, { includeReads: true })))) hitUe = true;
        }
      }
      for (const n of new Set(nested.filter(Boolean))) {
        for (const c of allCwds) {
          const r = scanSegs(splitShellSegments(n), c, depth + 1);
          if (r === "brain") return "brain";
          if (r) hitUe = true;
        }
      }
    }
    return hitUe ? "user-export" : null;
  };
  const hit = scanSegs(segments, ctx?.cwd || "");
  if (hit === "brain") return brainDenial;
  if (hit || (ctx?.cwd && isProtectedUserExportDirPath(ctx.cwd))) {
    return { decision: "deny", reason: "Antigravity Execution Governance: Shell access to the user transcript export directory ('~/.gemini/transcripts') is prohibited for restricted child sessions under Parent Transcript Isolation." };
  }
  return null;
}

const REL_NATIVE_DB_IN_AGY_ROOT_RE = /(?:^|[\s'"`=(,;:/\\])(?:conversations|annotations|chapter_titles|conversation_summaries\.db|[a-z0-9_]+_summaries_proto\.pb)(?:$|[\/\\'"`\s;|&)?])/i;
function extractQuotedLiterals(text) {
  const out = [], noClose = { "'": -1, '"': -1, "`": -1 };
  for (let i = 0; i < text.length; i++) {
    const q = text[i];
    if ((q !== "'" && q !== '"' && q !== "`") || i < noClose[q]) continue;
    let lit = "", j = i + 1, closed = false;
    for (; j < text.length && text[j] !== "\r" && text[j] !== "\n"; j++) {
      if (text[j] === "\\" && j + 1 < text.length && text[j + 1] !== "\r" && text[j + 1] !== "\n") {
        const n = text[++j];
        lit += "'\"`\\".includes(n) ? n : "\\" + n;
      } else if (text[j] === q) { closed = true; break; }
      else lit += text[j];
    }
    if (closed) { if (lit) out.push(lit); i = j; } else noClose[q] = j;
  }
  return out;
}
const NATIVE_DB_BULK_COPY_VERBS = wordSet("cp rsync tar zip unzip 7z 7za gzip gunzip bzip2 xz dd install scp sftp ln");
const NATIVE_DB_RAW_DUMP_VERBS = wordSet("cat head tail base64 xxd od strings sqlite3");

function checkShellNativeDbAccess(rawCmd, segments, inspectableTexts, convId, ctx, callerAccess) {
  const checkTok = (val, cwds) => {
    if (!val || (val.startsWith("-") && !val.includes("="))) return false;
    const eq = val.indexOf("=");
    const cand = eq > 0 && /^[A-Za-z_-][A-Za-z0-9_-]*$/.test(val.slice(0, eq)) ? val.slice(eq + 1) : val;
    return Boolean(cand && cwds.some((c) => isNativeConversationDbPath(cand, c, ctx, { cheapProbe: true })));
  };
  let hit = Boolean(ctx?.cwd && isNativeConversationDbPath(ctx.cwd, "", ctx)) || inspectableTexts.some(mentionsNativeConversationDb), segMutation = false, segBulkCopy = false, segWriteMode = false;
  const scan = (segs, initialCwd, depth = 0) => {
    if (depth > 4) return;
    const cwdState = createCwdTracker(initialCwd);
    for (let segIdx = 0; segIdx < segs.length; segIdx++) {
      const seg = segs[segIdx];
      onSegmentStartCwd(seg, cwdState);
      const toks = getSegTokens(seg), redirs = extractRedirectTargets(toks);
      const pipeCmds = getDownstreamPipeCmds(segs, segIdx);
      const inspText = getInspectableTextForSegment(seg, { hasDownstreamPipe: pipeCmds.length > 1 });
      const reuseToks = Boolean(inspText && (inspText === seg.text || inspText.startsWith(`${seg.text}\n`)));
      const inspToks = !inspText ? [] : (reuseToks ? toks : tokenizeShellWordsDetailed(inspText));
      const segCwds = new Set([cwdState.effectiveCwd, ...cwdState.stickyCwds]);
      const nested = [extractSimpleWrappedScript(seg.text)?.innerScript, ...(seg.subshells || [])];
      const segVerbs = [], cmdIdxSet = new Set();
      let segHit = Boolean(cwdState.effectiveCwd && isNativeConversationDbPath(cwdState.effectiveCwd, "", ctx));
      for (const startPos of collectSegmentCommandStartIndices(toks)) {
        let cmdCwd = cwdState.effectiveCwd;
        const cmdIdx = stripLeadingShellPrefixes(toks, startPos, (d) => { cmdCwd = resolveHookPath(expandLeadingHomePrefix(cleanFileToken(d)), cmdCwd) || cmdCwd; });
        if (cmdCwd) segCwds.add(cmdCwd);
        if (cmdIdx >= toks.length) continue;
        cmdIdxSet.add(cmdIdx);
        const verb = normalizeCmdName(toks[cmdIdx].value);
        segVerbs.push({ verb, cmdIdx });
        const cdRes = trackSegmentCwd(verb, toks, cmdIdx, startPos, seg, segs[segIdx + 1], cwdState);
        if (cdRes) {
          if (cdRes.dirTok && [...new Set([cmdCwd, ...cwdState.stickyCwds])].some((c) => isNativeConversationDbPath(cdRes.dirTok, c, ctx))) segHit = true;
          continue;
        }
        nested.push(...extractNestedShellScripts(toks, startPos, cmdIdx, verb, seg, segIdx, segs));
      }
      const allCwds = [...segCwds];
      if (inspText && (mentionsNativeConversationDb(inspText) || (allCwds.some((c) => isAntigravityRootDir(c, ctx)) && REL_NATIVE_DB_IN_AGY_ROOT_RE.test(inspText)))) segHit = true;
      if (!segHit && (inspToks.some((t, i) => !(reuseToks && cmdIdxSet.has(i) && !/[\/\\]/.test(t.value)) && checkTok(t.value, allCwds)) || redirs.some((r) => allCwds.some((c) => isNativeConversationDbPath(r, c, ctx))))) segHit = true;
      const segParts = inspToks.length ? [inspToks.map((t) => t.value).join(" ")] : (inspText ? [inspText] : []);
      const pipesToExec = pipeCmds.some((c) => SHELL_INTERPRETERS.has(c) || isCodeInterpreter(c) || c === "sqlite3");
      const hasExec = pipesToExec || segVerbs.some(({ verb }) => verb === "sqlite3" || isCodeInterpreter(verb) || SHELL_INTERPRETERS.has(verb));
      if (pipesToExec) {
        for (const hd of seg.heredocBodies || []) {
          if (!hd) continue;
          if (mentionsNativeConversationDb(hd)) segHit = true;
          segParts.push(hd);
        }
      }
      if (!segHit && hasExec) {
        for (const part of segParts) {
          if (extractQuotedLiterals(part).some((lit) => allCwds.some((c) => isNativeConversationDbPath(lit, c, ctx, { cheapProbe: true })))) { segHit = true; break; }
        }
      }
      if (segHit) {
        hit = true;
        if (segVerbs.some(({ verb }) => verb === "sqlite3" || isCodeInterpreter(verb) || SHELL_INTERPRETERS.has(verb))) {
          for (const up of getUpstreamPipeSegs(segs, segIdx)) segParts.push(getSegTokens(up).map((t) => t.value).join(" "), ...(up.heredocBodies || []));
        }
        const hasRealWriteRedir = extractRedirectTargets(toks, true).some((r) => !/^(?:\/dev\/null|nul)$/i.test(cleanFileToken(r)));
        for (const { verb, cmdIdx } of segVerbs) {
          if (NATIVE_DB_BULK_COPY_VERBS.has(verb) || (NATIVE_DB_RAW_DUMP_VERBS.has(verb) && (hasRealWriteRedir || pipeCmds.includes("tee")))) segBulkCopy = true;
          if (verb === "sqlite3" && !hasSqliteCliReadonlyFlag(toks, cmdIdx + 1)) segWriteMode = true;
        }
        const isPureSqlite = segVerbs.length > 0 && segVerbs.every((v) => v.verb === "sqlite3") && !pipeCmds.some((c) => isCodeInterpreter(c) || SHELL_INTERPRETERS.has(c));
        const risk = classifyNativeDbShellWriteRisk(segParts.filter(Boolean).join("\n"), { checkCli: !segVerbs.some((v) => v.verb === "sqlite3"), checkCodeFs: !isPureSqlite });
        segMutation ||= risk.isMutation; segBulkCopy ||= risk.isBulkCopy; segWriteMode ||= risk.isWriteMode;
      }
      for (const n of new Set(nested.filter(Boolean))) {
        for (const c of allCwds) scan(splitShellSegments(n), c, depth + 1);
      }
    }
  };
  scan(segments, ctx?.cwd || "");
  return hit ? evaluateNativeDbAccess(convId, ctx, { isMutation: segMutation, isBulkCopy: segBulkCopy, isWriteMode: segWriteMode, callerAccess }) : null;
}

export async function handleRunCommand(ctx) {
  const { args, convId, cwd } = ctx;
  const rawCmd = args.CommandLine !== undefined ? args.CommandLine : args.command;
  if (typeof rawCmd !== "string" || !rawCmd.trim()) {
    respond({ decision: "deny", reason: "Antigravity Governance: Missing or empty CommandLine in run_command." });
  }

  getCallerLineage(convId, ctx);

  // Parse ONCE per run_command
  const segments = splitShellSegments(rawCmd);

  const mutVerdict = checkShellMutations(segments, convId, ctx);
  if (mutVerdict?.decision === "deny") respond(mutVerdict);

  const blockingWatch = findBlockingWatchLoop(segments);
  if (blockingWatch) {
    respond({
      decision: "deny",
      reason:
        `Antigravity Execution Governance: Blocking CI watch loop ('${blockingWatch.command}') stalls agents indefinitely when remote runners queue.\n` +
        "- Run a single non-blocking snapshot ('gh pr checks' or 'gh run list') instead.\n" +
        "- If waiting on remote CI, end your turn or use a backoff-compliant 'schedule' timer (DurationSeconds >= 30s initially, scaling 30s -> 75s -> 188s -> 469s -> 600s) rather than blocking inside run_command."
    });
  }

  let agyTranscriptCheck = checkAgyContextTranscriptCommand(segments, convId, ctx);
  if (!agyTranscriptCheck.matched) {
    const expanded = expandStaticAgyAliases(rawCmd);
    if (expanded !== rawCmd) {
      const aliasCheck = checkAgyContextTranscriptCommand(splitShellSegments(expanded), convId, ctx);
      // Offsets from an expanded command cannot grant access or rewrite the original.
      if (aliasCheck.matched && !aliasCheck.allowed) agyTranscriptCheck = aliasCheck;
    }
  }
  if (agyTranscriptCheck.matched && !agyTranscriptCheck.allowed) {
    if (agyTranscriptCheck.isAccessDenial) {
      const { result } = updateSessionState(convId, (session) => {
        session.transcriptDenials = (session.transcriptDenials || 0) + 1;
        return {
          updatePollTime: false,
          result: session.transcriptDenials >= 5
            ? { decision: "force_ask", reason: `[CIRCUIT BREAKER ACTIVATED] Autonomous loop suspended: restricted session '${convId}' attempted forbidden 'agy-context transcript' access ${session.transcriptDenials} times. ${agyTranscriptCheck.reason}` }
            : { decision: "deny", reason: agyTranscriptCheck.reason }
        };
      });
      respond(result);
    }
    respond({ decision: "deny", reason: agyTranscriptCheck.reason });
  }

  let agyPackCheck = !agyTranscriptCheck.matched ? checkAgyContextPackCommand(segments, convId, ctx) : { matched: false, allowed: false };
  if (!agyTranscriptCheck.matched && (!agyPackCheck.matched || agyPackCheck.allowed)) {
    const expanded = expandStaticAgyAliases(rawCmd);
    if (expanded !== rawCmd) {
      const aliasPackCheck = checkAgyContextPackCommand(splitShellSegments(expanded), convId, ctx);
      // Offsets from an expanded command cannot rewrite the original, only propagate denials or manual force_ask.
      if (aliasPackCheck.matched && !aliasPackCheck.allowed) agyPackCheck = aliasPackCheck;
      else if (aliasPackCheck.matched && aliasPackCheck.forceAsk) {
        agyPackCheck = { ...agyPackCheck, matched: true, allowed: true, forceAsk: true, forceAskReason: aliasPackCheck.forceAskReason };
      }
    }
  }
  if (agyPackCheck.matched && !agyPackCheck.allowed) {
    respond({ decision: "deny", reason: agyPackCheck.reason });
  }

  let isSpillover = false, spilloverTok = null, taskMatch = null, taskState = null;

  if (!agyTranscriptCheck.allowed) {
    const callerAccess = evaluateCallerTranscriptAccess(convId, ctx);
    const inspectableTexts = collectInspectableTexts(segments), inspectableCombined = inspectableTexts.join("\n");
    const singleTokens = segments.length === 1 ? getSegTokens(segments[0]).map((t) => t.value) : [];
    const spilloverTokens = singleTokens.map(cleanFileToken).filter(isStepSpilloverPath);
    spilloverTok = spilloverTokens[0] || null; isSpillover = spilloverTokens.length > 0;
    const taskMatches = extractTaskLogMatches(inspectableCombined, convId, ctx, singleTokens);
    taskMatch = taskMatches[0] || null;

    if (callerAccess.isRestrictedChild && isRestrictedLifecycleInvocation(segments, cwd)) {
      respond({ decision: "deny", reason: "Antigravity Execution Governance: Restricted child sessions cannot execute plugin lifecycle setup or uninstall commands." });
    }
    const crossBrain = checkShellCrossConversationBrainAccess(segments, inspectableCombined, convId, ctx, callerAccess);
    if (crossBrain) respond(crossBrain);

    if ((isSpillover || taskMatch) && !isSingleUnchainedShellCmd(segments)) {
      const hasRtk = Boolean(resolveCachedHostEnv().rtk);
      const unchainedMsg = (label, noPipes) => hasRtk
        ? `Antigravity Execution Governance: ${label} must be inspected using a single unchained 'rtk read <path>' command (no chaining${noPipes}, redirects, subshells, or '..' traversal).`
        : `Antigravity Execution Governance: ${label} must be inspected using a single unchained 'head -n ${MAX_SPILLOVER_SLICE_LINES} <path>' or 'tail -n ${MAX_SPILLOVER_SLICE_LINES} <path>' command (or 'read_file' <= ${MAX_SPILLOVER_SLICE_LINES} lines; no chaining${noPipes}, redirects, subshells, or '..' traversal).`;
      respond({ decision: "deny", reason: isSpillover ? unchainedMsg("Runtime step output spillover files", "") : (taskMatches.length > 0 && taskMatches.every((m) => getTaskState(m, convId, ctx) === "COMPLETED") ? unchainedMsg("Completed task logs", ", pipes") : buildInternalStateShellDenial(convId, ctx)) });
    }

    if (taskMatches.length > 0) {
      const states = taskMatches.map((m) => ({ match: m, state: getTaskState(m, convId, ctx) }));
      const running = states.find((e) => e.state === "RUNNING");
      if (running) {
        const { denyRunningTask } = await import("./task-guard.mjs");
        denyRunningTask(running.match.id, convId, running.match.token, ctx);
      }
      taskState = states.some((e) => e.state === "UNKNOWN") ? "UNKNOWN" : "COMPLETED";
    }

    let inspectRemainder = inspectableCombined;
    if ((isSpillover || taskMatch) && inspectableTexts.length === 1 && segments.length === 1) {
      const singleTok = isSpillover && !taskMatch && spilloverTokens.length === 1 ? spilloverTokens[0] : (!isSpillover && taskMatches.length === 1 ? taskMatches[0].token : "");
      if (singleTok) {
        const normTarget = cleanFileToken(singleTok).replace(/\\/g, "/");
        let removed = false;
        const remaining = singleTokens.filter((tok) => (!removed && cleanFileToken(tok).replace(/\\/g, "/") === normTarget ? ((removed = true), false) : true));
        if (removed) inspectRemainder = remaining.join(" ");
      }
    }

    const protectedReason = getProtectedShellOperationReason(inspectRemainder, { isRestrictedChild: callerAccess.isRestrictedChild });
    if (protectedReason) respond({ decision: "deny", reason: buildProtectedShellReasonMessage(protectedReason, convId, ctx) });

    const nativeDbVerdict = checkShellNativeDbAccess(rawCmd, segments, inspectableTexts, convId, ctx, callerAccess);
    if (nativeDbVerdict?.decision === "deny") respond(nativeDbVerdict);
  }

  // Narrow High-ROI RTK Pre-Gate (`AGY_RTK_MODE=pregate|off`)
  const { rtk } = resolveCachedHostEnv();
  const rtkMode = getAgyRtkMode();
  const allowInternalReadRewrite = Boolean(isSingleUnchainedShellCmd(segments) && (isSpillover || (taskMatch && taskState === "COMPLETED")));
  let effectiveCmd = rawCmd;

  if (rtk && !agyTranscriptCheck.isAnalyze && !mutVerdict) {
    if (rtkMode === "pregate" || (rtkMode === "off" && allowInternalReadRewrite)) {
      const gated = rewriteCommandViaRtkPreGate(rawCmd, rtk, { allowInternalReadRewrite, preSegments: segments, cwd });
      if (gated.decision !== "allow") respond({ decision: gated.decision, reason: gated.reason });
      effectiveCmd = gated.commandLine;
    }
    if (effectiveCmd !== rawCmd || /\brtk(?:\.exe|\.cmd|\.bat)?\b/i.test(rawCmd)) {
      effectiveCmd = postProcessCommand(rawCmd, effectiveCmd, rtk.prefix);
    }
  }

  // Self-ID / parent-ID injection for `agy-context transcript` in open & self-only modes (scoped to exact token spans in Segment 0)
  if (agyTranscriptCheck.allowed && (agyTranscriptCheck.injectSelfId || agyTranscriptCheck.injectParentId)) {
    const s0Start = Number.isInteger(agyTranscriptCheck.seg0Start) ? agyTranscriptCheck.seg0Start : 0;
    const s0End = Number.isInteger(agyTranscriptCheck.seg0End) ? agyTranscriptCheck.seg0End : effectiveCmd.length;
    let seg0Cmd = effectiveCmd.slice(s0Start, s0End);
    const spans = (agyTranscriptCheck.currentSpans || [])
      .filter((s) => (s.kind === "id" && agyTranscriptCheck.injectSelfId) || (s.kind === "parent" && agyTranscriptCheck.injectParentId));
    const hasIdSpan = spans.some((s) => s.kind === "id"), hasDD = Number.isInteger(agyTranscriptCheck.doubleDashStart);
    if (agyTranscriptCheck.injectSelfId && !hasIdSpan && hasDD) spans.push({ kind: "insert-id", start: agyTranscriptCheck.doubleDashStart, end: agyTranscriptCheck.doubleDashStart });
    for (const sp of spans.sort((a, b) => b.start - a.start)) {
      const rep = sp.kind === "insert-id" ? `--id ${agyTranscriptCheck.injectSelfId} ` : (sp.kind === "id" ? (sp.afterDD ? agyTranscriptCheck.injectSelfId : `--id ${agyTranscriptCheck.injectSelfId}`) : `--parent ${agyTranscriptCheck.injectParentId}`);
      seg0Cmd = `${seg0Cmd.slice(0, sp.start)}${rep}${seg0Cmd.slice(sp.end)}`;
    }
    if (agyTranscriptCheck.injectSelfId && !hasIdSpan && !hasDD) {
      seg0Cmd = insertSafeFlagBeforeRedirOrDoubleDash(seg0Cmd, `--id ${agyTranscriptCheck.injectSelfId}`);
    }
    effectiveCmd = effectiveCmd.slice(0, s0Start) + seg0Cmd + effectiveCmd.slice(s0End);
  }

  // Model injection for `agy-context transcript export --visual` and `agy-context pack`
  if (agyTranscriptCheck.allowed && agyTranscriptCheck.injectModelFlag) {
    const effSegs = effectiveCmd === rawCmd ? segments : splitShellSegments(effectiveCmd);
    const effSeg0 = effSegs[0];
    if (effSeg0) {
      const seg0Cmd = effectiveCmd.slice(effSeg0.start, effSeg0.end);
      const updatedSeg0 = insertSafeFlagBeforeRedirOrDoubleDash(seg0Cmd, agyTranscriptCheck.injectModelFlag);
      effectiveCmd = effectiveCmd.slice(0, effSeg0.start) + updatedSeg0 + effectiveCmd.slice(effSeg0.end);
    }
  } else if (agyPackCheck.allowed && agyPackCheck.modelInjections?.length) {
    const effSegs = effectiveCmd === rawCmd ? segments : splitShellSegments(effectiveCmd);
    // Re-match segment offsets on effectiveCmd (in case RTK rewrote another segment) and apply right-to-left
    const effUsages = effectiveCmd === rawCmd
      ? agyPackCheck.modelInjections
      : findAllAgyContextPackUsages(effSegs, cwd)
          .filter((u) => {
            if (u.hadWrapper || u.invalidBinaryPath) return false;
            const info = extractPackFlagsFromTokens(u.tokens, u.subOffset + 1);
            return !info.isHelp && !info.hasModel;
          })
          .map((u) => ({ segStart: u.seg.start, segEnd: u.seg.end, flag: agyPackCheck.modelInjections[0].flag }));
    const dedupByStart = [...new Map(effUsages.map((x) => [x.segStart, x])).values()].sort((a, b) => b.segStart - a.segStart);
    for (const inj of dedupByStart) {
      const segCmd = effectiveCmd.slice(inj.segStart, inj.segEnd);
      const updated = insertSafeFlagBeforeRedirOrDoubleDash(segCmd, inj.flag);
      effectiveCmd = effectiveCmd.slice(0, inj.segStart) + updated + effectiveCmd.slice(inj.segEnd);
    }
  }

  // Rewrite bare `agy-context` / `agy-context-saver` to installed shim when off PATH
  if (agyTranscriptCheck.allowed || (isSingleUnchainedShellCmd(segments) && !isSpillover && !taskMatch)) {
    const effSegs = effectiveCmd === rawCmd ? segments : splitShellSegments(effectiveCmd);
    const effSeg0 = effSegs[0];
    const effTokens0 = effSeg0 ? getSegTokens(effSeg0) : [];
    const cleanEff0 = effSeg0?.hasRedirect ? filterAllowedStderrRedirects(effTokens0) : effTokens0;
    const binTok = cleanEff0?.[0];
    if (binTok && !/[/\\]/.test(binTok.value)) {
      const binName = normalizeCmdName(binTok.value);
      if ((binName === "agy-context" || binName === "agy-context-saver") && !findExecutableOnPath(binName)) {
        const localAgyCmd = resolveInstalledAgyContextCommand(binName);
        if (localAgyCmd) {
          const absStart = effSeg0.start + binTok.start;
          const absEnd = effSeg0.start + binTok.end;
          effectiveCmd = `${effectiveCmd.slice(0, absStart)}${localAgyCmd}${effectiveCmd.slice(absEnd)}`;
        }
      }
    }
  }

  // Spillover & Completed Task Log Parity + Single-Operand Isolation + >45 KiB Fail-Loud Check
  if (isSpillover || taskMatch) {
    const parsedEff = parseBoundedReadCommand(effectiveCmd, "rtk");
    const parsedRaw = parseBoundedReadCommand(rawCmd, "rtk");
    const parsedDegraded = !rtk ? parseBoundedReadCommand(effectiveCmd, "degraded") : null;
    const isSingleMatchingTarget = (parsed) => {
      if (!parsed || parsed.operands.length !== 1 || parsed.hasDisallowedFlag) return false;
      const op = cleanFileToken(parsed.operands[0]);
      return (isSpillover && !taskMatch && isStepSpilloverPath(op)) || (taskMatch && !isSpillover && Boolean(matchTaskLogToken(op, convId, ctx)));
    };
    const isDegradedBoundedRead = Boolean(parsedDegraded?.hasSafeLineBound && isSingleMatchingTarget(parsedDegraded));

    const callerAccess = evaluateCallerTranscriptAccess(convId, ctx);
    const isRestricted = Boolean(callerAccess.isRestrictedChild || !callerAccess.allowed || callerAccess.mode === "self-only");
    let validatedSpillover;

    // E3: Validate all restricted spillover/task targets BEFORE multi-operand or reader-syntax hints
    if (isRestricted) {
      if (isSpillover) {
        const seg0Words = getSegTokens(segments[0] || { text: "" });
        const spillWords = [...(parsedEff?.operandWord ? [parsedEff.operandWord] : []), ...(parsedDegraded?.operandWord ? [parsedDegraded.operandWord] : []), ...seg0Words]
          .filter((w) => w && isStepSpilloverPath(cleanFileToken(w.value)));
        for (const w of spillWords) {
          const t = validateSpilloverTarget(effectiveShellReadPath(w), convId, ctx, callerAccess);
          if (!t.allowed) respond({ decision: "deny", reason: t.reason });
          validatedSpillover = validatedSpillover || t.validatedPath;
        }
      }
      if (taskMatch && isCrossConversationTargetDenied(taskMatch.realPath || taskMatch.token || parsedEff?.operands?.[0] || "", convId, ctx, callerAccess)) {
        respond({ decision: "deny", reason: "Antigravity Execution Governance: Cross-conversation inspection of another session's task log is prohibited under Parent Transcript Isolation." });
      }
    }

    if (parsedEff && !isSingleMatchingTarget(parsedEff)) {
      respond({ decision: "deny", reason: "Antigravity Execution Governance: Internal step spillovers and task logs must be inspected strictly one file at a time using 'rtk read <path>' with valid read flags (multi-file operands and mixed targets are prohibited)." });
    }

    const denyIfInternalSymlink = (op, tm, isSpill) => {
      const sp = resolveInternalReadStatPaths(op, convId, ctx, tm, isSpill);
      if (isSymlinkMaskedInternalPath(op, cwd) || sp.some((p) => hasInternalSymlinkSegment(p, ctx))) {
        respond({ decision: "deny", reason: "Antigravity Execution Governance: Symlinked internal Antigravity step spillover or task-log paths are prohibited." });
      }
    };
    if (isSpillover) {
      const supportedRead = rtk ? parsedEff : (isDegradedBoundedRead ? parsedDegraded : null);
      if (supportedRead) {
        const target = validateSpilloverTarget(effectiveShellReadPath(supportedRead.operandWord), convId, ctx, callerAccess);
        if (!target.allowed) respond({ decision: "deny", reason: target.reason });
        if (isRestricted) validatedSpillover = target.validatedPath;
        else denyIfInternalSymlink(cleanFileToken(supportedRead.operands[0]), null, true);
      } else {
        respond({ decision: "deny", reason: rtk
          ? `Antigravity Execution Governance: Runtime step output spillover files must be inspected using 'rtk read <path>' via run_command (or 'read_file': omitted bounds <=45 KiB & <=${MAX_SPILLOVER_SLICE_LINES} lines, or slice <=${MAX_SPILLOVER_SLICE_LINES} lines) to prevent context blowouts.`
          : `Antigravity Execution Governance: Runtime step output spillover files must be inspected using a single unchained 'head -n ${MAX_SPILLOVER_SLICE_LINES} <path>' or 'tail -n ${MAX_SPILLOVER_SLICE_LINES} <path>' via run_command (or 'read_file' <= ${MAX_SPILLOVER_SLICE_LINES} lines) to prevent context blowouts.` });
      }
    }

    if (taskMatch) {
      if (!isRestricted) {
        if (isCrossConversationTargetDenied(taskMatch.realPath || taskMatch.token || parsedEff?.operands?.[0] || "", convId, ctx, callerAccess)) {
          respond({ decision: "deny", reason: "Antigravity Execution Governance: Cross-conversation inspection of another session's task log is prohibited under Parent Transcript Isolation." });
        }
        denyIfInternalSymlink(cleanFileToken(taskMatch.token || parsedEff?.operands?.[0] || ""), taskMatch, false);
      }
      const allowedTaskRead = rtk ? (taskState === "COMPLETED" ? Boolean(parsedEff) : (!isRestricted && Boolean(parsedRaw && parsedEff))) : (taskState === "COMPLETED" && isDegradedBoundedRead);
      if (!allowedTaskRead) {
        respond({ decision: "deny", reason: `Antigravity Execution Governance: Direct shell access to internal Antigravity execution state (.system_generated) is strictly prohibited to prevent transcript bloat and polling loops.\n- Once completed, inspect output using ${rtk ? `'rtk read <path>' via run_command (or 'read_file': omitted bounds <=45 KiB & <=${MAX_SPILLOVER_SLICE_LINES} lines, or slice <=${MAX_SPILLOVER_SLICE_LINES} lines)` : `a single unchained 'head -n ${MAX_SPILLOVER_SLICE_LINES} <path>' or 'tail -n ${MAX_SPILLOVER_SLICE_LINES} <path>' via run_command (or 'read_file' <= ${MAX_SPILLOVER_SLICE_LINES} lines)`}.\n- If actively running, use Pure Yield (end turn; no 'schedule'/status card; await <SYSTEM_MESSAGE>).` });
      }
    }

    if (parsedEff && !parsedEff.hasSafeLineBound) {
      const statGroups = validatedSpillover ? [[validatedSpillover]] :
        [...new Set([spilloverTok, taskMatch?.token, ...parsedEff.operands].filter(Boolean))]
          .map((tok) => resolveInternalReadStatPaths(tok, convId, ctx, taskMatch, isSpillover));
      for (const group of statGroups) {
        for (const statPath of group) {
          try {
            const st = fs.statSync(statPath);
            if (st.isFile()) {
              if (st.size > MAX_FULL_FILE_BYTES) {
                respond({
                  decision: "deny",
                  reason: `Antigravity Execution Governance: Unbounded 'rtk read' on >45 KiB spillover/task log is denied to prevent cascading spillovers. Pass '--head-lines ${MAX_SPILLOVER_SLICE_LINES}' or '--tail-lines ${MAX_SPILLOVER_SLICE_LINES}' explicitly${isSpillover && !taskMatch ? ` (or use bounded 'read_file' <= ${MAX_SPILLOVER_SLICE_LINES} lines)` : ""} instead.`
                });
              }
              break;
            }
          } catch {}
        }
      }
    }
  }

  const isDaemon = args.IsDaemon === true || args.isDaemon === true;
  const rawWaitMs = args.WaitMsBeforeAsync !== undefined ? args.WaitMsBeforeAsync : args.waitMsBeforeAsync;
  const waitMs = rawWaitMs === null ? undefined : rawWaitMs;
  const overwrite = {};
  if (effectiveCmd !== rawCmd) overwrite.CommandLine = effectiveCmd;
  if (!isDaemon && waitMs === undefined && !mutVerdict) overwrite.WaitMsBeforeAsync = Number(process.env.AGY_MAX_WAIT_MS) || 10000;

  const mintGrant = (extra, failLabel) => {
    const ok = recordTranscriptHookGrant({ callerConvId: convId, mode: agyTranscriptCheck.mode || "open", ...extra });
    if (!ok && failLabel) respond({ decision: "deny", reason: `Antigravity Execution Governance: Unable to record authorization grant for '${failLabel}'.` });
  };
  if (agyTranscriptCheck.allowed && agyTranscriptCheck.isAnalyze && agyTranscriptCheck.needsReadGrant) {
    mintGrant({ subcommand: "analyze", targetConvId: agyTranscriptCheck.targetConvId, requestDigest: agyTranscriptCheck.requestDigest }, "agy-context transcript analyze");
  } else if (agyTranscriptCheck.allowed && (agyTranscriptCheck.needsReadGrant || agyTranscriptCheck.isAccessMutation)) {
    mintGrant({ subcommand: agyTranscriptCheck.subcommand, targetConvId: agyTranscriptCheck.targetConvId || null, isMutation: Boolean(agyTranscriptCheck.isAccessMutation), ...(agyTranscriptCheck.subcommand === "user-export" ? { requestDigest: agyTranscriptCheck.requestDigest } : {}) }, agyTranscriptCheck.subcommand === "user-export" ? "agy-context transcript export --user-export" : "");
  }

  const askReasons = [...new Set([
    agyTranscriptCheck.allowed && agyTranscriptCheck.forceAsk ? agyTranscriptCheck.forceAskReason : "",
    agyPackCheck.allowed && agyPackCheck.forceAsk ? agyPackCheck.forceAskReason : "",
    mutVerdict?.reason || ""
  ].filter(Boolean))];
  const isAsk = askReasons.length > 0;
  respond({ decision: isAsk ? "force_ask" : "allow", ...(isAsk ? { reason: askReasons.join("\n") } : {}), ...(Object.keys(overwrite).length > 0 ? { overwrite } : {}) });
}
