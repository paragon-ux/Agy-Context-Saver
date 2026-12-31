/**
 * Shared PreToolUse hook primitives: locked session state, memoized lineage/access,
 * canonical path & direct internal-state guards, repo-scoped governance protection, and task state.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { formatPxOffSource, getCanonicalStateDir, getStateDir, resolveAgyPxModeWithSource } from "../state-dir.mjs";
import {
  getProfileHomeDir,
  getBrainDir,
  getBrainDirs,
  openRegularFile,
  realOrNull,
  resolveRealOrAncestorPath,
  isContainedInDir,
  isContainedInAnyBrainDir,
  extractConvId,
  isProtectedBenchmarkPath,
  isProtectedBrainSubpath as isProtectedBrainSubpathShared,
  isProtectedGeminiConfigFile,
  getUserExportFixedDir,
  releaseStateLocks,
  withStateLock,
  writeAtomicFile,
  stripTrailingSlashes
} from "../../lib/path-guards.mjs";
import {
  STATE_TTL_MS,
  inspectConvLineageFromDisk,
  isSafeSessionId,
  pruneExpiredSessionFile,
  readStateJson,
  evaluateCallerTranscriptAccessFromLineage,
  isTopLevelUnrestrictedSession
} from "../../lib/access-policy.mjs";

export { STATE_TTL_MS };

export const MAX_SAFE_SLICE_LINES = 800;
export const MAX_SMALL_AUTO_ALLOW_LINES = 800;
export const MAX_SMALL_AUTO_ALLOW_BYTES = 45 * 1024;
export const MAX_SPILLOVER_SLICE_LINES = 800;
export const MAX_FULL_FILE_LINES = 800;
export const MAX_FULL_FILE_BYTES = 45 * 1024;
export const MAX_LINE_COUNT_SCAN_BYTES = 1024 * 1024;
export const TASK_TAIL_BYTES = 262144;
export const TASK_QUIET_MS = 300000;
export const MAX_STATE_ENTRIES = 50;
export const MAX_TASK_BACKOFF_ENTRIES = 64;
export const HOOK_REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const lineageMemo = new Map();
const accessMemo = new Map();
const repoNameMemo = new Map();

process.on("exit", releaseStateLocks);

export function respond(obj) {
  releaseStateLocks();
  process.stdout.write(JSON.stringify(obj) + "\n");
  process.exit(0);
}

export function ensureStateDir() {
  try { fs.mkdirSync(getStateDir(), { recursive: true }); } catch {}
}

export function getStateFilePath(convId = "global", root = getStateDir()) {
  if (!convId || convId === "global") return path.join(root, "agy-session-governance-state.json");
  if (!isSafeSessionId(convId)) throw new Error("Invalid hook session ID");
  return path.join(root, `agy-session-${convId}.json`);
}

function withSessionLock(convId, fn) {
  ensureStateDir();
  const root = getCanonicalStateDir();
  const file = getStateFilePath(convId, root);
  return withStateLock(path.join(root, `agy-session-${convId || "global"}.lock`), () => fn(file));
}

export function writeAtomicJson(filePath, jsonStr) {
  return writeAtomicFile(filePath, jsonStr, 0o600);
}

function pruneExpiredSessionFiles(dir, now) {
  try {
    const entries = fs.opendirSync(dir);
    try {
      for (let i = 0; i < 512; i++) {
        const entry = entries.readSync();
        if (!entry) break;
        if (entry.name === "agy-session-governance-state.json" || !/^agy-session-[a-zA-Z0-9_-]+\.json$/.test(entry.name)) continue;
        pruneExpiredSessionFile(path.join(dir, entry.name), now);
      }
    } finally { entries.closeSync(); }
  } catch {}
}

function selectSessionEntry(parsed, convId, now) {
  const entry = typeof parsed?.pollCount === "number" ? parsed : parsed && Object.hasOwn(parsed, convId) ? parsed[convId] : undefined;
  if (entry !== undefined || (parsed?.conversationId === convId && parsed?.pollCount !== undefined)) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry) ||
        [entry.pollCount, entry.lastPollTime, entry.lastSeenTime].some((value) => value !== undefined && !Number.isFinite(value))) {
      throw new Error("Invalid hook session record");
    }
    const activityTime = Math.max(entry.lastPollTime || 0, entry.lastSeenTime || 0);
    if (activityTime > 0 && now - activityTime < STATE_TTL_MS) {
      if (!entry.taskBackoff || typeof entry.taskBackoff !== "object" || Array.isArray(entry.taskBackoff)) entry.taskBackoff = {};
      if (!Array.isArray(entry.taskIds)) entry.taskIds = [];
      return entry;
    }
  }
  return { pollCount: 0, denials: 0, taskIds: [], taskBackoff: {}, lastPollTime: 0, lastSeenTime: 0 };
}

export function getSessionState(convId = "global") {
  const root = getCanonicalStateDir();
  const snapshot = root && readStateJson(getStateFilePath(convId, root), 256 * 1024);
  return selectSessionEntry(snapshot?.parsed, convId, Date.now());
}

export function updateSessionState(convId = "global", mutateFn, { updatePollTime = false } = {}) {
  let pruneDir;
  const updated = withSessionLock(convId, (file) => {
    const snapshot = readStateJson(file, 256 * 1024);
    const now = Date.now();
    const entry = selectSessionEntry(snapshot?.parsed, convId, now);
    const out = mutateFn(entry, now);
    const skipWrite = out === false || Boolean(out && typeof out === "object" && out.skipWrite);
    const shouldUpdatePoll = Boolean(updatePollTime || (out && typeof out === "object" && out.updatePollTime));
    if (!skipWrite) {
      entry.lastSeenTime = now;
      if (shouldUpdatePoll) entry.lastPollTime = now;
      delete entry.recentHookCalls;
      delete entry.writtenFiles;
      let toWrite;
      if (!convId || convId === "global") {
        const parsed = snapshot?.parsed;
        const state = parsed && typeof parsed.pollCount !== "number" ? parsed : {};
        state[convId || "global"] = entry;
        const entries = Object.entries(state)
          .filter(([_, v]) => { const ts = Math.max(v?.lastPollTime || 0, v?.lastSeenTime || 0); return v && ts > 0 && (now - ts) < STATE_TTL_MS; })
          .sort((a, b) => Math.max(b[1].lastPollTime || 0, b[1].lastSeenTime || 0) - Math.max(a[1].lastPollTime || 0, a[1].lastSeenTime || 0))
          .slice(0, MAX_STATE_ENTRIES);
        toWrite = JSON.stringify(Object.fromEntries(entries));
      } else {
        entry.conversationId = convId;
        toWrite = JSON.stringify(entry);
        if (!snapshot) pruneDir = path.dirname(file);
      }
      writeAtomicJson(file, toWrite);
    }
    return { state: entry, result: out && typeof out === "object" && "result" in out ? out.result : out };
  });
  if (pruneDir) pruneExpiredSessionFiles(pruneDir, Date.now());
  return updated;
}

// --- Path & Memoized Lineage Helpers ---

export function resolveHookPath(p, cwd = "") {
  return p && typeof p === "string" ? (cwd ? path.resolve(cwd, p) : path.resolve(p)) : "";
}

export const hasDotDotTraversal = (s) => Boolean(typeof s === "string" && /(?:^|[\/\\])\.\.(?:$|[\/\\])/.test(s));

const IS_CI_FS = os.platform() === "win32" || os.platform() === "darwin";
const normCi = (p) => (IS_CI_FS ? String(p || "").toLowerCase() : String(p || ""));
const normSlashPath = (p) => stripTrailingSlashes(normCi(p).replace(/\\/g, "/"));

export function expandLeadingTilde(p) {
  if (!p || typeof p !== "string") return "";
  const t = p.trim(), home = getProfileHomeDir();
  if (t === "~") return home;
  if (/^~[/\\]/.test(t)) return path.join(home, t.slice(2));
  const um = t.match(/^~([A-Za-z0-9._-]+)(?:[/\\](.*))?$/);
  if (!um) return t;
  let u = "";
  try { u = os.userInfo().username || ""; } catch {}
  const eq = (a, b) => Boolean(a && b) && normCi(a) === normCi(b);
  return (eq(um[1], u) || eq(um[1], path.basename(home))) ? (um[2] ? path.join(home, um[2]) : home) : t;
}

export function cleanFileToken(p) {
  let tok = String(p || "").trim().replace(/^file:\/\//i, "");
  return /^\/[A-Za-z]:/.test(tok) ? tok.slice(1) : tok;
}

export function isExecutableScriptPath(p) {
  return Boolean(p && typeof p === "string" && /\.(?:m?js|cjs|ts|mts|cts|py|sh|bash|zsh|pl|rb|php|ps1|cmd|bat)$/i.test(p.trim()));
}

export function expandAndResolvePathVariants(rawPath, cwd = "") {
  if (!rawPath || typeof rawPath !== "string") return [];
  const cleaned = cleanFileToken(rawPath);
  if (!cleaned) return [];
  const out = new Set();
  const push = (p) => { if (p && typeof p === "string") { out.add(p); const s = p.replace(/\\/g, "/"); if (s !== p) out.add(s); } };
  push(cleaned);
  const expanded = expandLeadingTilde(cleaned);
  push(expanded);
  try {
    const resolved = resolveHookPath(expanded, cwd);
    push(resolved);
    push(resolveRealOrAncestorPath(resolved, { cwd }));
  } catch {}
  return [...out];
}

export function getCallerLineage(convId, ctx = {}) {
  const key = String(convId || "global");
  if (lineageMemo.has(key)) return lineageMemo.get(key);
  const session = convId && convId !== "global" ? getSessionState(convId) : null;
  const lineage = inspectConvLineageFromDisk(convId, getBrainDirs({ activeTranscriptPath: ctx.transcriptPath }), session?.lineage);
  const wsPath = [ctx.workspacePath, ctx.cwd].find((p) => typeof p === "string" && p && path.isAbsolute(p)) || "";
  if (session && ctx.toolName === "run_command" && ctx.convId === convId &&
      (!isDeepStrictEqual(session.lineage, lineage) || (wsPath && session.workspacePath !== wsPath) || Date.now() - session.lastSeenTime >= 240000)) {
    updateSessionState(convId, (entry) => { entry.lineage = lineage; if (wsPath) entry.workspacePath = wsPath; });
  }
  lineageMemo.set(key, lineage);
  return lineage;
}

export function evaluateCallerTranscriptAccess(convId, ctx = {}) {
  const key = String(convId || "global");
  if (accessMemo.has(key)) return accessMemo.get(key);
  const res = evaluateCallerTranscriptAccessFromLineage(convId, getCallerLineage(convId, ctx), {
    getLineage: (id) => getCallerLineage(id, ctx),
    brainDirs: getBrainDirs({ activeTranscriptPath: ctx?.transcriptPath || "" })
  });
  accessMemo.set(key, res);
  return res;
}

// --- Direct Internal State, Governance (1B.1), Benchmark & Cross-Conversation Guards ---

const INLINE_EXEC_VERB_RE = /\b(?:import|require|spawn|spawnSync|exec|execSync|execFile|execFileSync|popen|system|subprocess)\b/i;
const INLINE_TRANSCRIPT_TARGET_RE = /(?:\b(?:transcript-core|access-policy)(?:\.m?js)?\b|(?:bin[\/\\]+|\b)agy-context(?:-saver)?\.m?js\b)/i;

// Strict O(N) linear detector: finds first exec/import verb once, then checks trailing slice for transcript internals
export function hasInlineTranscriptCoreInvocation(text) {
  if (!text || typeof text !== "string") return false;
  const verbMatch = INLINE_EXEC_VERB_RE.exec(text);
  if (!verbMatch) return false;
  return INLINE_TRANSCRIPT_TARGET_RE.test(text.slice(verbMatch.index + verbMatch[0].length));
}

export function isProtectedInternalState(targetPath) {
  if (!targetPath || typeof targetPath !== "string") return false;
  if (
    /\.system_generated(?:$|[\/\\])/i.test(targetPath) ||
    /(?:^|[\/\\'"`\s=:])\.system_gen/i.test(targetPath) ||
    /['"]\.system_['"]\s*(?:[+.]\s*)?['"]gen/i.test(targetPath) ||
    /['"]\.['"]\s*(?:[+.]\s*)?['"]system_gen/i.test(targetPath) ||
    /\btranscript(?:_full)?\.jsonl\b/i.test(targetPath) ||
    /\.gemini[\/\\]+antigravity(?:-cli|-ide)?[\/\\]+brain[\/\\]+(?:[^\/\\\s'"]+[\/\\]?)?$/i.test(targetPath) ||
    isProtectedBrainSubpathShared(targetPath) ||
    /\.gemini[\/\\]+antigravity(?:-cli|-ide)?[\/\\]+brain[\/\\]+(?:[^\/\\\s'"]+[\/\\]+)?(?:\.(?!agents(?:$|[\/\\]))|[*?\[])/i.test(targetPath) ||
    /\b(?:transcript-access|agy-session-governance-state|agy-rtk-rewrite-cache|px-config)\.json\b/i.test(targetPath) ||
    /\bagy-session-[a-zA-Z0-9_-]+\.json\b/i.test(targetPath) ||
    /[\/\\](?:\.local[\/\\]+state|AppData[\/\\]+Local)[\/\\]+agy-context-saver(?:$|[\/\\'"`\s])/i.test(targetPath)
  ) return true;
  try {
    const stateDirNorm = getStateDir().replace(/\\/g, "/");
    const targetNorm = targetPath.replace(/\\/g, "/");
    const isCI = os.platform() === "win32" || os.platform() === "darwin";
    if (stateDirNorm && (isCI ? targetNorm.toLowerCase().includes(stateDirNorm.toLowerCase()) : targetNorm.includes(stateDirNorm))) return true;
  } catch {}
  return false;
}

export function isProtectedInternalStatePath(rawPath, cwd = "") {
  return expandAndResolvePathVariants(rawPath, cwd).some(isProtectedInternalState);
}

export const CODE_FILE_ACCESS_RE = /\b(?:open|read|readFile|readFileSync|readTextFile|readTextFileSync|readDir|readDirSync|createReadStream|readdir|listdir|scandir|walk|glob|iglob|readlines|Path|subprocess|popen|system|exec|spawn|eval|require|import|from\s+\w+\s+import|__import__|fs\.|os\.|io\.|path\.|Bun\.file)\b/i;

const AGY_GUARD_SOURCE_RE =
  /(?:^|\/)(?:scripts\/hook\/[^/]+|execution-guard-hook\.mjs|install-register\.mjs|state-dir\.mjs|provision-rtk\.mjs|rtk-run\.mjs|hooks\.json|lib\/(?:access-policy|path-guards|backoff|px-core)\.mjs)$/i;
const AGY_FEATURE_SOURCE_RE = /(?:^|\/)(?:lib\/transcript-core\.mjs|bin\/agy-context\.mjs)$/i;

export const featureEditPrompt = (file) => `Restricted child session is editing '${file}' (Agy-Context-Saver feature code). Confirm to allow.`;

export function isInsideAgyContextSaverRepo(resolvedPath) {
  if (!resolvedPath || typeof resolvedPath !== "string") return false;
  const installedPluginDir = path.join(getProfileHomeDir(), ".gemini", "config", "plugins", "agy-context-saver");
  if (isContainedInDir(resolvedPath, installedPluginDir) || isContainedInDir(resolvedPath, HOOK_REPO_ROOT)) return true;
  const canonical = resolveRealOrAncestorPath(resolvedPath);
  let dir = canonical;
  try { if (!fs.existsSync(canonical) || fs.statSync(canonical).isFile()) dir = path.dirname(canonical); } catch { dir = path.dirname(canonical); }
  const visited = [];
  for (let depth = 0; dir && depth < 10; depth++) {
    if (repoNameMemo.has(dir)) {
      const hit = repoNameMemo.get(dir);
      for (const d of visited) repoNameMemo.set(d, hit);
      return hit === "agy-context-saver";
    }
    visited.push(dir);
    const pkgPath = path.join(dir, "package.json");
    if (fs.existsSync(pkgPath)) {
      let pkgName = "";
      try { pkgName = String(JSON.parse(fs.readFileSync(pkgPath, "utf-8"))?.name || ""); } catch {}
      for (const d of visited) repoNameMemo.set(d, pkgName);
      return pkgName === "agy-context-saver";
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  for (const d of visited) repoNameMemo.set(d, "");
  return false;
}

export function isProtectedGovernanceFileMutationPath(rawPath, convId = "global", ctx = {}) {
  if (!rawPath || typeof rawPath !== "string") return null;
  const cwd = ctx?.cwd || "";
  for (const v of expandAndResolvePathVariants(rawPath, cwd)) {
    const norm = v.replace(/\\/g, "/");
    if (
      isProtectedGeminiConfigFile(norm) ||
      /\/\.gemini\/config\/scripts\/execution-guard-hook\.mjs$/i.test(norm) ||
      /\/\.gemini\/config\/plugins\/agy-context-saver(?:$|\/)/i.test(norm) ||
      /\/\.gemini\/antigravity(?:-cli|-ide)?\/bin\/agy-context(?:-saver)?(?:\.(?:cmd|exe|bat))?$/i.test(norm)
    ) return "runtime";
  }
  let featureSource = false;
  if (evaluateCallerTranscriptAccess(convId, ctx).isRestrictedChild) {
    const resolved = resolveHookPath(expandLeadingTilde(cleanFileToken(rawPath)), cwd);
    for (const cand of [resolved, resolveRealOrAncestorPath(resolved, { cwd })]) {
      const norm = cand.replace(/\\/g, "/");
      const guard = AGY_GUARD_SOURCE_RE.test(norm);
      const feature = AGY_FEATURE_SOURCE_RE.test(norm);
      if ((guard || feature) && isInsideAgyContextSaverRepo(cand)) {
        if (guard) return "guard-source";
        featureSource = true;
      }
    }
  }
  return featureSource ? "feature-source" : null;
}

const USER_EDITABLE_GEMINI_CONFIG_RE =
  /\/\.gemini\/(?:config|antigravity(?:-cli|-ide)?)\/(?:mcp_config\.json|config\.json)$/i;

// Top-level unrestricted sessions may edit non-symlink mcp_config.json / config.json via force_ask; hooks.json and all child sessions stay hard-deny
export function isUserEditableGeminiConfigPath(rawPath, convId = "global", ctx = {}) {
  if (!rawPath || typeof rawPath !== "string") return false;
  const lineage = getCallerLineage(convId, ctx);
  const access = evaluateCallerTranscriptAccess(convId, ctx);
  if (!isTopLevelUnrestrictedSession(convId, lineage, access)) return false;
  const cwd = ctx?.cwd || "";
  const resolved = resolveHookPath(expandLeadingTilde(cleanFileToken(rawPath)), cwd);
  if (!resolved) return false;
  const canonical = resolveRealOrAncestorPath(resolved, { cwd });
  if (
    !USER_EDITABLE_GEMINI_CONFIG_RE.test(resolved.replace(/\\/g, "/")) ||
    !USER_EDITABLE_GEMINI_CONFIG_RE.test(canonical.replace(/\\/g, "/"))
  ) return false;
  const cfgDir = path.dirname(resolved);
  for (const seg of [path.dirname(cfgDir), cfgDir, resolved]) {
    try { if (fs.lstatSync(seg).isSymbolicLink()) return false; } catch {}
  }
  return true;
}

export function isProtectedGovernanceDirPath(rawPath, cwd = "") {
  return Boolean(rawPath && typeof rawPath === "string" && expandAndResolvePathVariants(rawPath, cwd).some((v) =>
    /\/\.gemini\/(?:config(?:\/(?:scripts|plugins))?|antigravity(?:-cli|-ide)?\/bin)\/?$/i.test(v.replace(/\\/g, "/"))
  ));
}

export function expandLeadingHomePrefix(p) {
  if (!p || typeof p !== "string") return "";
  const t = expandLeadingTilde(p), m = t.match(/^(?:\$(?:HOME|\{HOME\})|\$env:(?:USERPROFILE|HOME)|%USERPROFILE%)(?:[/\\](.*))?$/i);
  return m ? (m[1] ? path.join(getProfileHomeDir(), m[1]) : getProfileHomeDir()) : t;
}

function expandSimpleBraces(p) {
  let list = [p];
  for (let pass = 0; pass < 2 && list.length < 32; pass++) {
    const next = [];
    for (const s of list) {
      const m = s.match(/\{([^{},]*,[^{}]*)\}/);
      if (!m) { next.push(s); continue; }
      for (const alt of m[1].split(",")) if (next.length < 32) next.push(s.slice(0, m.index) + alt + s.slice(m.index + m[0].length));
    }
    if (next.length === list.length && next.every((v, i) => v === list[i])) break;
    list = next;
  }
  return list;
}

function globMatchesLiteral(pattern, literal) {
  if (!/[*?[\]]/.test(pattern) || (literal.startsWith(".") && pattern[0] === "*")) return false;
  try { return new RegExp(`^${pattern.replace(/[.+^${}()|\\]/g, "\\$&").replace(/\[!/g, "[^").replace(/\*+/g, ".*").replace(/\?/g, ".")}$`, IS_CI_FS ? "i" : "").test(literal); }
  catch { return false; }
}

export function isProtectedUserExportDirPath(rawPath, cwd = "", { includeAncestors = false } = {}) {
  if (!rawPath || typeof rawPath !== "string") return false;
  const fixed = getUserExportFixedDir(), roots = [...new Set([fixed, resolveRealOrAncestorPath(fixed)].filter(Boolean))];
  return expandSimpleBraces(cleanFileToken(rawPath)).some((cand) =>
    expandAndResolvePathVariants(expandLeadingHomePrefix(cand), cwd).some((v) =>
      roots.some((r) => {
        if (isContainedInDir(v, r) || (includeAncestors && isContainedInDir(r, v))) return true;
        const base = path.dirname(path.dirname(r)), lit0 = path.basename(path.dirname(r)), lit1 = path.basename(r);
        const rel = lit0 && lit1 && path.relative(normCi(base), normCi(v));
        if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return false;
        const segs = rel.split(/[\\/]/).filter(Boolean);
        const m0 = segs[0] && (normCi(segs[0]) === normCi(lit0) || globMatchesLiteral(segs[0], lit0));
        return Boolean(m0 && ((segs.length === 1 && includeAncestors) || (segs.length >= 2 && (normCi(segs[1]) === normCi(lit1) || globMatchesLiteral(segs[1], lit1)))));
      })
    )
  );
}

const CODE_USER_EXPORT_MUTATION_RE =
  /\b(?:write|writeSync|writeFile|writeFileSync|writeTextFile|writeTextFileSync|write_text|write_bytes|writealltext|writeallbytes|writealllines|appendalltext|appendFile|appendFileSync|createWriteStream|openSync|unlink|unlinkSync|rm|rmSync|rm_r|rm_rf|rmdir|rmdirSync|mkdir|mkdirSync|mkdir_p|makedirs|rename|renameSync|renames|chmod|chmodSync|chown|chownSync|copyFile|copyFileSync|cp|cp_r|cpSync|symlink|symlinkSync|symlink_to|link|linkSync|hardlink_to|truncate|truncateSync|rmtree|remove|removeSync|removedirs|remove_tree|delete|shutil|set-content|add-content|out-file|clear-content|file_put_contents|new-item|remove-item|move-item|copy-item|rename-item|move|utime|utimes|utimesSync|touch|exec|execSync|spawn|spawnSync|subprocess|popen|system|eval|O_WRONLY|O_RDWR|O_CREAT|O_TRUNC|O_APPEND|exportReadableTranscriptToDir)\b|\bos\.replace\b|\bf?open\s*\([^,()\r\n]{1,256},(?:\s*mode\s*=\s*)?\s*['"][rbUt]*[wa+x]|\bf?open\s*\([^,()\r\n]{1,256},\s*['"][><+]|\bmode\s*=\s*['"][rbUt]*[wa+x]|\.open\s*\(\s*(?:mode\s*=\s*)?['"][rbUt]*[wa+x]|\.replace\s*\(\s*[^,()\r\n]{1,256}\s*\)/i;
const NATIVE_DB_CODE_MUTATION_RE =
  /\b(?:writeFile|writeFileSync|writeTextFile|writeTextFileSync|write_text|write_bytes|writealltext|writeallbytes|writealllines|appendalltext|appendFile|appendFileSync|createWriteStream|openSync|unlink|unlinkSync|rmSync|rm_r|rm_rf|rmdir|rmdirSync|mkdir|mkdirSync|mkdir_p|makedirs|rename|renameSync|renames|chmod|chmodSync|chown|chownSync|copyFile|copyFileSync|cp_r|cpSync|symlink|symlinkSync|symlink_to|linkSync|hardlink_to|truncate|truncateSync|rmtree|removeSync|removedirs|remove_tree|shutil|FileUtils|set-content|add-content|out-file|clear-content|file_put_contents|new-item|remove-item|move-item|copy-item|rename-item|utime|utimes|utimesSync|execSync|spawn|spawnSync|subprocess|child_process|popen|O_WRONLY|O_RDWR|O_CREAT|O_TRUNC|O_APPEND)\b|\b(?:os|fs|fsp|promises|pathlib|File)\s*\.\s*(?:remove|delete|replace|link|system|rm|cp|write|writeSync|open)\b|\.\s*(?:remove|delete|system|rm|cp)\s*\(|\bfrom\s+os\s+import\s+(?:[^\r\n;]{0,160}|\([^)]{0,160})\b(?:remove|replace|link|system)\b|\bimport\s+os\s+as\s+[A-Za-z_]\w*[^\r\n]{0,160}\.(?:replace|link)\s*\(|\b(?:import|const|let|var)\s*\{[^{}]{0,160}\b(?:rm|cp|link|write|writeSync|open)\b[^{}]{0,160}\}\s*(?:from\s*['"](?:node:)?fs(?:\/promises)?['"]|=\s*(?:await\s+)?(?:require|import)\s*\(\s*['"](?:node:)?fs(?:\/promises)?['"]\s*\))|\bf?open\s*\([^,()\r\n]{1,256},(?:\s*mode\s*=\s*)?\s*['"][rbUt]*[wa+x]|\bf?open\s*\([^,()\r\n]{1,256},\s*['"][><+]|\bmode\s*=\s*['"][rbUt]*[wa+x]|\.open\s*\(\s*(?:mode\s*=\s*)?['"][rbUt]*[wa+x]|\.replace\s*\(\s*[^,()\r\n]{1,256}\s*\)/i;
const CODE_DESTRUCTIVE_ANCESTOR_RE = /\b(?:rm|rmSync|rm_r|rm_rf|rmdir|rmdirSync|rmtree|unlink|unlinkSync|rename|renameSync|renames|move|remove|removeSync|removedirs|remove_tree|delete|remove-item|move-item|rename-item|del)\b|\bos\.replace\b/i;

export function mentionsProtectedUserExportDir(text) {
  if (!text || typeof text !== "string") return false;
  const fixed = getUserExportFixedDir(), hay = normSlashPath(text);
  return [fixed, resolveRealOrAncestorPath(fixed), "~/.gemini/transcripts", "/.gemini/transcripts"].filter(Boolean).some((n) => hay.includes(normSlashPath(n))) ||
    (/\.gemini\b/i.test(text) && /\btranscripts\b/i.test(text));
}

export function hasCodeInterpreterUserExportMutation(text, cwd = "", { includeReads = false } = {}) {
  if (!text || typeof text !== "string") return false;
  const geminiDir = path.dirname(getUserExportFixedDir()), geminiReal = normSlashPath(resolveRealOrAncestorPath(geminiDir));
  const cwdReal = cwd ? normSlashPath(resolveRealOrAncestorPath(cwd)) : "";
  const inGemini = Boolean(cwdReal && (cwdReal === geminiReal || (isContainedInDir(cwd, geminiDir) && hasDotDotTraversal(text))));
  const targetsExport = mentionsProtectedUserExportDir(text) || Boolean(cwd && isProtectedUserExportDirPath(cwd)) ||
    (inGemini && /\btranscripts\b/i.test(text)) || /\bexportReadableTranscriptToDir\b/.test(text);
  if (targetsExport && (CODE_USER_EXPORT_MUTATION_RE.test(text) || (includeReads && CODE_FILE_ACCESS_RE.test(text)))) return true;
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const targetsDotGemini = [...text.matchAll(/['"`]\.gemini\/?['"`]/g)].some((m) => {
    const after = text.slice(m.index + m[0].length), before = text.slice(Math.max(0, m.index - 80), m.index);
    return !/^\s*[+/]\s*['"`]/.test(after) && !(/^\s*,\s*['"`]/.test(after) && /\b(?:join|resolve)\s*\((?:[^()]|\([^()]*\))*$/i.test(before));
  });
  const targetsGeminiAnc = targetsDotGemini || new RegExp(`(?:${[geminiReal, normSlashPath(geminiDir), "~/.gemini", "/.gemini"].filter(Boolean).map(esc).join("|")})/?(?:['"\`\\s,)}\\]$]|$)`, IS_CI_FS ? "i" : "").test(normSlashPath(text));
  const targetsCwdGemini = Boolean(cwdReal && ((cwdReal === geminiReal && /(?:['"`]\.\/?['"`]|\(\s*(?:process\.cwd|os\.getcwd|Deno\.cwd)\s*\(\s*\)\s*[,)])/.test(text)) || (path.posix.dirname(cwdReal) === geminiReal && /['"`]\.\.\/?['"`]/.test(text))));
  if ((targetsGeminiAnc || targetsCwdGemini) && CODE_DESTRUCTIVE_ANCESTOR_RE.test(text)) return true;
  return Boolean(includeReads && (targetsGeminiAnc || targetsCwdGemini || (cwdReal && cwdReal === geminiReal)) && /\b(?:walk|rglob|glob|iglob|readdir|readdirSync|readDir|readDirSync|listdir|scandir|opendir|recursive|Get-ChildItem)\b/i.test(text));
}

const NATIVE_DB_CHILD_DIRS = ["conversations", "annotations", "chapter_titles"];
const NATIVE_DB_FILE_RE = /^(?:conversation_summaries\.db(?:-(?:wal|shm|journal)|\?.*)?|[a-z0-9_]+_summaries_proto\.pb)$/i;
const NATIVE_DB_FAST_RE = /(?:conversations|annotations|chapter_titles|conversation_summaries\.db|_summaries_proto\.pb|\.gemini|antigravity|\.\.|[~${}])/i;
const NATIVE_DB_MENTION_RE = /(?:^|[\s'"`=(,;:/\\])(?:\.gemini[\/\\]+antigravity(?:-cli|-ide)?[\/\\]+(?:conversations(?:$|[\/\\'"`\s;|&)])|annotations(?:$|[\/\\'"`\s;|&)])|chapter_titles(?:$|[\/\\'"`\s;|&)])|conversation_summaries\.db\b|[a-z0-9_]+_summaries_proto\.pb\b)|(?:agyhub|jetbox)_summaries_proto\.pb\b)/i;
const NATIVE_DB_SQL_WRITE_RE = /\b(?:INSERT\s+(?:OR\s+\w+\s+)?INTO|UPDATE\s+(?:OR\s+\w+\s+)?[\w"'`[\].]+\s+SET|DELETE\s+FROM|DROP\s+(?:TABLE|INDEX|VIEW|TRIGGER)|ALTER\s+TABLE|CREATE\s+(?:TEMP(?:ORARY)?\s+)?(?:TABLE|INDEX|VIEW|TRIGGER)|REPLACE\s+INTO|VACUUM\b|ATTACH\s+DATABASE|DETACH\s+DATABASE|REINDEX\b|PRAGMA\s+[a-z_]+\s*=|PRAGMA\s+(?:writable_schema|journal_mode|synchronous|locking_mode|auto_vacuum|foreign_keys|temp_store|user_version|application_id|wal_checkpoint|incremental_vacuum|optimize|shrink_memory)\s*\()|\.commit\s*\(|(?:^|[\s'"`;])\.(?:backup|save|clone|dump|restore|import|output|once|shell|system|open|load|read)\b(?!\s*\(|[/\\])/i;
const NATIVE_DB_CLI_OPEN_RE = /(?:^|[;|&(\n]|["'])[ \t\r]*(?:[\w./-]+\/)?sqlite3(?:\.exe)?(?:\s|$|["',])/i;
const SQLITE_VAL_OPTS = new Set(["-cmd", "-separator", "-newline", "-nullvalue", "-vfs", "-mmap", "-maxsize", "-heap", "-nonce", "-f", "--cmd", "--separator", "--newline", "--nullvalue", "--vfs", "--mmap", "--maxsize", "--heap", "--nonce"]);
const SQLITE_TWO_VAL_OPTS = new Set(["-lookaside", "-pagecache", "--lookaside", "--pagecache"]);
const SHELL_CLI_TOK_RE = /'[^']*(?:'|$)|"[^"\\]*(?:\\[\s\S][^"\\]*)*(?:"|\\?$)|&>>?|(?:\d+)?(?:>>?|<<<?|<|<<-|<&|>&|>\||<>)|&&|\|\||[;&|\n]|[^\s'"|;&]+/g;
const NATIVE_DB_URI_RO_RE = /[?&]mode=ro\b/i;
const NATIVE_DB_URI_UNSAFE_RE = /(?:[?&](?:immutable=(?:1|true|yes|on)|nolock=(?:1|true|yes|on)|mode=(?!ro\b)[^&#'"`\s)]+)\b|\bfile:\/\/(?!\/|localhost(?:\/|$)))/i;
const NATIVE_DB_JS_RO_RE = /\breadOnly\s*:\s*true\b|\breadonly\s*:\s*true\b|\b(?:SQLITE_)?OPEN_READONLY\b/i;

function extractCallArgSlices(text, openerRe) {
  const slices = [], re = new RegExp(openerRe.source, openerRe.flags.includes("g") ? openerRe.flags : openerRe.flags + "g");
  for (let m; (m = re.exec(text)) !== null; ) {
    let depth = 1, quote = "", i = m.index + m[0].length;
    for (; i < text.length && depth > 0; i++) {
      const ch = text[i];
      if (quote) { if (ch === "\\" && quote !== "`") i++; else if (ch === quote) quote = ""; }
      else if (ch === "'" || ch === '"' || ch === "`") quote = ch;
      else if (ch === "(") depth++;
      else if (ch === ")") depth--;
    }
    slices.push(depth === 0 ? text.slice(m.index + m[0].length, i - 1) : null);
  }
  return slices;
}

const agyRootsMemo = new Map();
const inNormDir = (p, dir) => (dir ? (p === dir || p.startsWith(dir + "/")) : (p === "" || p.startsWith("/")));
function getAntigravityRootNorms(ctx = {}) {
  const home = getProfileHomeDir();
  const key = `${home}\0${process.env.AGY_BRAIN_DIR || ""}\0${ctx?.transcriptPath || ""}`;
  if (agyRootsMemo.has(key)) return agyRootsMemo.get(key);
  const rawRoots = [
    ...getBrainDirs({ activeTranscriptPath: ctx?.transcriptPath || "" }).map((b) => path.dirname(b)),
    path.join(home, ".gemini", "antigravity"),
    path.join(home, ".gemini", "antigravity-cli"),
    path.join(home, ".gemini", "antigravity-ide")
  ];
  const norms = [...new Set(rawRoots.flatMap((r) => [r, resolveRealOrAncestorPath(r)]).filter(Boolean).map(normSlashPath))];
  agyRootsMemo.set(key, norms);
  return norms;
}

function extractSqliteUriPath(raw) {
  if (typeof raw !== "string") return null;
  const t = raw.trim();
  if (!/^file:/i.test(t)) return null;
  let body = t.slice(5);
  const qCut = body.search(/[?#]/);
  if (qCut !== -1) body = body.slice(0, qCut);
  if (body.startsWith("//")) {
    const rest = body.slice(2);
    if (rest.startsWith("/")) body = rest;
    else if (/^localhost(?:\/|$)/i.test(rest)) body = rest.slice(9) || "/";
    else return null;
  }
  if (/^\/[A-Za-z]:/.test(body)) body = body.slice(1);
  try { body = decodeURIComponent(body); } catch {}
  return body || null;
}

export function isAntigravityRootDir(dirPath, ctx = {}) {
  if (!dirPath || typeof dirPath !== "string") return false;
  const canon = normSlashPath(resolveRealOrAncestorPath(dirPath));
  return getAntigravityRootNorms(ctx).includes(canon);
}

export function isNativeConversationDbPath(rawPath, cwd = "", ctx = {}, { includeAncestors = false, cheapProbe = false } = {}) {
  if (!rawPath || typeof rawPath !== "string") return false;
  const uriPath = extractSqliteUriPath(rawPath);
  const baseTok = uriPath !== null ? uriPath : cleanFileToken(rawPath);
  if (!baseTok) return false;
  if (cheapProbe && !includeAncestors && !NATIVE_DB_FAST_RE.test(baseTok) && !/[\/\\~${}:]/.test(baseTok)) {
    const resolved = resolveHookPath(baseTok, cwd);
    if (!resolved) return false;
    try {
      const st = fs.lstatSync(resolved, { throwIfNoEntry: false });
      if (!st || !st.isSymbolicLink()) return false;
    } catch {}
  }
  const rootNorms = getAntigravityRootNorms(ctx);
  return expandSimpleBraces(baseTok).some((cand) => {
    const resolved = resolveHookPath(expandLeadingHomePrefix(cand), cwd);
    if (!resolved) return false;
    const real = resolveRealOrAncestorPath(resolved, { cwd });
    const vNorms = real && real !== resolved ? [normSlashPath(resolved), normSlashPath(real)] : [normSlashPath(resolved)];
    return vNorms.some((vNorm) =>
      rootNorms.some((rNorm) => {
        if (includeAncestors && inNormDir(rNorm, vNorm)) return true;
        if (NATIVE_DB_CHILD_DIRS.some((sub) => {
          const td = `${rNorm}/${sub}`;
          return inNormDir(vNorm, td) || (includeAncestors && inNormDir(td, vNorm));
        })) return true;
        if (!vNorm.startsWith(rNorm + "/")) return false;
        const firstSeg = vNorm.slice(rNorm.length + 1).split("/")[0];
        return NATIVE_DB_FILE_RE.test(firstSeg) || (includeAncestors && [...NATIVE_DB_CHILD_DIRS, "conversation_summaries.db"].some((n) => globMatchesLiteral(firstSeg, n)));
      })
    );
  });
}

export function mentionsNativeConversationDb(text) {
  return Boolean(text && typeof text === "string" && NATIVE_DB_MENTION_RE.test(text));
}

const isSqliteVerb = (t) => !t.quoted && /(?:^|[\\/])sqlite3(?:\.exe)?$/i.test(t.value);
const isCliSep = (t) => !t.quoted && /^(?:&&|\|\||[;&|\n])$/.test(t.raw);
const tokCli = (s) => [...s.matchAll(SHELL_CLI_TOK_RE)].map(([raw]) => {
  const q = raw[0] === "'" || raw[0] === '"', body = q ? raw.slice(1, raw.length > 1 && raw.at(-1) === raw[0] ? -1 : undefined) : raw;
  return { raw, value: raw[0] === '"' ? body.replace(/\\(["\\])/g, "$1") : body, quoted: q };
});

export function hasSqliteCliReadonlyFlag(tokensOrText, startIdx = 0) {
  const isStr = typeof tokensOrText === "string", toks = isStr ? tokCli(tokensOrText) : tokensOrText;
  let i = isStr ? toks.findIndex(isSqliteVerb) + 1 : startIdx, found = false;
  if (isStr && i <= 0) return false;
  for (; i < toks.length && !isCliSep(toks[i]); i++) {
    const { raw, value: v, quoted } = toks[i];
    if (!quoted && /^(?:&>>?|(?:\d+)?(?:>>?|<<<?|<|<<-|<&|>&|>\||<>))$/.test(raw)) { i++; continue; }
    if (!quoted && /^(?:\d+)?(?:>>?|>\||<<?).+$/.test(raw)) continue;
    if (v === "--" || !v.startsWith("-") || v === "-") break;
    if (/^--?(?:init|archive|append|zip)$/i.test(v) || /^--?A(?:$|[a-z])/.test(v)) return false;
    if (!quoted && (v === "-readonly" || v === "--readonly")) found = true;
    else if (SQLITE_TWO_VAL_OPTS.has(v)) i += 2;
    else if (SQLITE_VAL_OPTS.has(v)) i += 1;
  }
  return found;
}

function hasUnsafeSqliteCliInText(text, depth = 0) {
  if (depth > 2 || !NATIVE_DB_CLI_OPEN_RE.test(text)) return false;
  const toks = tokCli(text);
  for (let i = 0, segVerb = false; i < toks.length; i++) {
    if (isCliSep(toks[i])) segVerb = false;
    else if (isSqliteVerb(toks[i])) { segVerb = true; if (!hasSqliteCliReadonlyFlag(toks, i + 1)) return true; }
    else if (!segVerb && toks[i].quoted && hasUnsafeSqliteCliInText(toks[i].value, depth + 1)) return true;
  }
  return false;
}

export function classifyNativeDbShellWriteRisk(text, { checkCli = true, checkCodeFs = true } = {}) {
  const none = { isMutation: false, isBulkCopy: false, isWriteMode: false };
  if (!text || typeof text !== "string") return none;
  if (NATIVE_DB_SQL_WRITE_RE.test(text) || (checkCodeFs && NATIVE_DB_CODE_MUTATION_RE.test(text))) return { isMutation: true, isBulkCopy: false, isWriteMode: true };
  const pyRe = /\b(?:import\s+sqlite3|from\s+sqlite3\s+import)\b/.test(text) ? /\b(?:[A-Za-z_]\w*\.)?connect\s*\(/gi : /\bsqlite3\.connect\s*\(/gi;
  const badPy = extractCallArgSlices(text, pyRe).some((s) => s === null || (!/\bSQLITE_OPEN_READONLY\b/.test(s) && !(NATIVE_DB_URI_RO_RE.test(s) && /\buri\s*=\s*True\b/.test(s))));
  const jsSlices = extractCallArgSlices(text, /\b(?:DatabaseSync|new\s+Database)\s*\(/gi);
  const badJs = jsSlices.some((s) => s === null || !NATIVE_DB_JS_RO_RE.test(s)) ||
    (/\bbetter-sqlite3\b/i.test(text) && !jsSlices.length && ((c) => !c.length || c.some((s) => s === null || !NATIVE_DB_JS_RO_RE.test(s)))(extractCallArgSlices(text, /\bnew\s+[A-Za-z_$][\w$]*\s*\(/gi)));
  const badUri = NATIVE_DB_URI_UNSAFE_RE.test(text);
  const badCli = checkCli && hasUnsafeSqliteCliInText(text);
  return { ...none, isWriteMode: badUri || badPy || badJs || badCli };
}

export function evaluateNativeDbAccess(convId, ctx = {}, { isMutation = false, isBulkCopy = false, isWriteMode = false, callerAccess = null } = {}) {
  if (isMutation || isBulkCopy) {
    return { decision: "deny", reason: isBulkCopy ? "Antigravity Execution Governance: Copying, archiving, or dumping Antigravity conversation database files is prohibited (use user-approved 'agy-context transcript export --user-export' for exports)." : "Antigravity Execution Governance: Direct mutation of Antigravity conversation database files is strictly prohibited." };
  }
  if (!convId || convId === "global") return { decision: "deny", reason: "Antigravity Execution Governance: Verified caller identity is required for Antigravity conversation database inspection." };
  const access = callerAccess || evaluateCallerTranscriptAccess(convId, ctx), lineage = getCallerLineage(convId, ctx);
  if (access.error || !access.allowed || access.mode === "self-only" || access.isRestrictedChild || lineage.lineageStatus === "indeterminate") {
    return { decision: "deny", reason: "Antigravity Execution Governance: Direct access to Antigravity conversation databases is prohibited for this session under Parent Transcript Isolation." };
  }
  if (isWriteMode) return { decision: "deny", reason: "Antigravity Execution Governance: Antigravity conversation databases must be opened strictly read-only with inline literal options (for example 'sqlite3 -readonly' or 'sqlite3.connect(\"file:...?mode=ro\", uri=True)' with a literal URI inside connect(), SELECT-only queries, never 'immutable=1') to avoid corrupting live WAL state." };
  return { decision: "allow" };
}

export function isProtectedBenchmarkFilePath(rawPath, cwd = "") {
  return expandAndResolvePathVariants(rawPath, cwd).some(isProtectedBenchmarkPath);
}

export function isBenchmarkGuardDisabled(convId = "global", ctx = {}) {
  const raw = String(process.env.AGY_DISABLE_BENCHMARK_GUARD || "").trim().toLowerCase();
  return (raw === "1" || raw === "true") && !evaluateCallerTranscriptAccess(convId, ctx).isRestrictedChild;
}

export function collectBrainOwnerConvIds(rawPath, ctx = {}) {
  const owners = new Set();
  if (!rawPath || typeof rawPath !== "string") return owners;
  const cwd = ctx?.cwd || "";
  const resolved = resolveHookPath(expandLeadingTilde(cleanFileToken(rawPath)), cwd);
  for (const v of [...expandAndResolvePathVariants(rawPath, cwd), ...(resolved ? [resolved] : [])]) {
    for (const p of [v, resolveRealOrAncestorPath(v, { cwd })]) {
      const m = p && p.replace(/\\/g, "/").match(/(?:^|\/)\.gemini\/antigravity(?:-cli|-ide)?\/brain\/([^/]+)(?:\/|$)/i);
      if (m?.[1]) owners.add(m[1]);
      const cid = p && extractConvId(p, { strictBrainContainment: true });
      if (cid) owners.add(cid);
    }
  }
  return owners;
}

export const extractBrainOwnerConvId = (rawPath, ctx = {}) =>
  collectBrainOwnerConvIds(rawPath, ctx).values().next().value || null;

export function isCrossConversationTargetDenied(rawPath, convId = "global", ctx = {}, callerAccess = null) {
  if (!rawPath || typeof rawPath !== "string") return false;
  const access = callerAccess || evaluateCallerTranscriptAccess(convId, ctx);
  if (!access.isRestrictedChild && access.allowed && access.mode !== "self-only") return false;
  return [...collectBrainOwnerConvIds(rawPath, ctx)].some((o) => !convId || convId === "global" || o !== convId);
}

export function isSymlinkMaskedInternalPath(rawPath, cwd = "") {
  const abs = resolveHookPath(expandLeadingTilde(cleanFileToken(rawPath)), cwd);
  const absNorm = abs ? abs.replace(/\\/g, "/") : "";
  if (!absNorm || /(?:^|\/)\.system_generated\//i.test(absNorm)) return false;
  try { if (fs.lstatSync(abs).isSymbolicLink()) return true; } catch {}
  const canon = resolveRealOrAncestorPath(abs, { cwd }).replace(/\\/g, "/");
  return canon !== absNorm && /(?:^|\/)\.system_generated\//i.test(canon);
}

export function hasInternalSymlinkSegment(statPath, ctx = {}) {
  if (!statPath || typeof statPath !== "string") return false;
  const norm = path.normalize(statPath);
  const roots = getBrainDirs({ activeTranscriptPath: ctx?.transcriptPath || "" });
  const hasSym = (base, parts, checkBase = false) => {
    let cur = base;
    if (checkBase) { try { if (fs.lstatSync(cur).isSymbolicLink()) return true; } catch {} }
    for (const part of parts) {
      cur = path.join(cur, part);
      try { if (fs.lstatSync(cur).isSymbolicLink()) return true; } catch {}
    }
    return false;
  };
  for (const root of [...roots, ...roots.map(realOrNull).filter(Boolean)]) {
    const rNorm = path.normalize(root);
    const rel = path.relative(rNorm, norm);
    if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) return hasSym(rNorm, rel.split(path.sep).filter(Boolean), true);
  }
  const slash = statPath.replace(/\\/g, "/");
  const idx = slash.toLowerCase().lastIndexOf("/.system_generated/");
  return idx !== -1 && hasSym(statPath.slice(0, idx), slash.slice(idx + 1).split("/"));
}

// --- Spillover & Task Log Resolution / State Inspection ---

export function isStepSpilloverPath(targetPath) {
  return Boolean(targetPath && typeof targetPath === "string" &&
    /(?:^|\/)\.system_generated\/steps\/\d+\/output\.txt$/i.test(cleanFileToken(targetPath).replace(/\\/g, "/")));
}

function resolveInternalOperand(rawPath, ctx) {
  if (!rawPath || rawPath !== rawPath.trim() || /^~|[\0\r\n]/.test(rawPath) || hasDotDotTraversal(rawPath)) return "";
  const win = process.platform === "win32";
  const portable = win ? rawPath.replace(/\\/g, "/") : rawPath;
  if ((!win && portable.includes("\\")) || portable.startsWith("//") ||
      (win ? portable.replace(/^[a-z]:\//i, "/") : portable).includes(":")) return "";
  if (path.isAbsolute(rawPath)) return !win || /^[a-z]:\//i.test(portable) ? path.normalize(rawPath) : "";
  const { cwd, hasExplicitCwd } = ctx;
  if (!hasExplicitCwd || hasDotDotTraversal(cwd) || (win && !/^[a-z]:[/\\]/i.test(cwd))) return "";
  return resolveHookPath(rawPath, cwd);
}

function verifyOwnInternalFile(effective, convId, ctx, ownRelativePath) {
  if (!effective || !isSafeSessionId(convId) || convId === "global") return {};
  try {
    const validRawRoots = getBrainDirs({ activeTranscriptPath: ctx.transcriptPath }).filter((r) => {
      try { return fs.lstatSync(r).isDirectory(); } catch { return false; }
    });
    const canonRoots = new Set(validRawRoots.map(realOrNull).filter(Boolean));
    const expected = path.join(convId, ownRelativePath);
    const normEff = path.normalize(effective);
    const suffix = path.sep + expected;
    const opRoot = normEff.endsWith(suffix) ? normEff.slice(0, -suffix.length) : "";
    if (!opRoot || !fs.lstatSync(opRoot).isDirectory() || !canonRoots.has(realOrNull(opRoot))) return {};
    const parts = expected.split(path.sep).filter(Boolean);
    let cur = opRoot;
    let st = null;
    for (let i = 0; i < parts.length; i++) {
      cur = path.join(cur, parts[i]);
      st = fs.lstatSync(cur);
      if (st.isSymbolicLink() || (i === parts.length - 1 ? !st.isFile() : !st.isDirectory())) return {};
    }
    const canonical = realOrNull(normEff);
    const matches = canonical ? [...canonRoots].filter((root) => path.relative(root, canonical) === expected) : [];
    if (matches.length !== 1) return {};
    return st.nlink === 1 ? { validatedPath: canonical } : { multiplyLinked: true };
  } catch { return {}; }
}

export function validateSpilloverTarget(rawPath, convId, ctx, callerAccess) {
  const effective = resolveInternalOperand(rawPath, ctx);
  const step = effective && rawPath.match(/(?:^|[/\\])\.system_generated[/\\]steps[/\\](\d+)[/\\]output\.txt$/)?.[1];
  const { validatedPath, multiplyLinked } = step
    ? verifyOwnInternalFile(effective, convId, ctx, path.join(".system_generated", "steps", step, "output.txt")) : {};
  if (validatedPath) return { allowed: true, validatedPath };
  if (!callerAccess.isRestrictedChild && callerAccess.allowed && callerAccess.mode !== "self-only") return { allowed: true };
  const problem = multiplyLinked
    ? "Multiply linked spillover file (nlink > 1) is prohibited"
    : "Only a verified regular spillover file in the caller's own session may be read";
  return { allowed: false, reason: "Antigravity Execution Governance: " + problem + " under Parent Transcript Isolation." };
}

export async function verifyCompletedTaskLog(rawPath, match, convId, ctx) {
  const effective = resolveInternalOperand(rawPath, ctx);
  const name = path.basename(effective);
  const taskName = "task-" + match.id;
  if (name !== taskName + ".log" && name !== match.id + ".log") return null;
  const { validatedPath } = verifyOwnInternalFile(effective, convId, ctx, path.join(".system_generated", "tasks", name));
  if (!validatedPath) return null;
  const transcriptRel = path.join(".system_generated", "logs", "transcript.jsonl");
  const effectiveTranscript = path.join(path.dirname(path.dirname(effective)), "logs", "transcript.jsonl");
  const transcript = verifyOwnInternalFile(effectiveTranscript, convId, ctx, transcriptRel).validatedPath;
  if (!transcript) return null;

  try {
    const opened = openRegularFile(transcript, { expectedPath: transcript });
    if (!opened) return null;
    if (opened.stat.nlink !== 1n || opened.stat.size === 0n) {
      fs.closeSync(opened.fd);
      return null;
    }
    const input = fs.createReadStream(transcript, { fd: opened.fd, end: Number(opened.stat.size) - 1 });
    const lines = createInterface({ input, crlfDelay: Infinity });
    try {
      for await (const line of lines) {
        if (!line.includes("SYSTEM_MESSAGE")) continue;
        let record;
        try { record = JSON.parse(line); } catch { continue; }
        if (record?.type !== "SYSTEM_MESSAGE" || (record.source !== undefined && record.source !== "SYSTEM")) continue;
        if (typeof record.content !== "string") continue;
        const event = /^Task (?:id )?"([^"\r\n]+)" (?:finished with result:|was cancell?ed\b|cancell?ed\.)/.exec(record.content);
        if (event?.[1] === convId + "/" + taskName) return validatedPath;
      }
    } finally {
      lines.close();
      input.destroy();
    }
  } catch {}
  return null;
}

function isInsideAntigravityBrainPath(targetPath, ctx = {}) {
  if (!targetPath || typeof targetPath !== "string") return false;
  const cwd = ctx?.cwd || "";
  const rawNorm = path.resolve(targetPath).replace(/\\/g, "/");
  const realNorm = resolveRealOrAncestorPath(targetPath, { cwd }).replace(/\\/g, "/");
  if ([rawNorm, realNorm].some((c) => /(?:^|\/)\.system_generated(?:\/|$)|\/\.gemini\/antigravity(?:-cli|-ide)?\/brain(?:\/|$)/i.test(c))) {
    return true;
  }
  return Boolean(isContainedInAnyBrainDir(targetPath, getBrainDirs({ activeTranscriptPath: ctx?.transcriptPath || "" }), null, { cwd }));
}

function pickTaskFilesInSysDir(sysDir, taskName, literalBase) {
  const candidateTranscript = path.join(sysDir, "logs", "transcript.jsonl");
  const literalLog = literalBase ? path.join(sysDir, "tasks", literalBase) : "";
  const prefixedLog = path.join(sysDir, "tasks", `${taskName}.log`);
  const chosenLog = literalLog && literalBase.toLowerCase() !== `${taskName}.log`.toLowerCase() && fs.existsSync(literalLog)
    ? literalLog
    : (fs.existsSync(prefixedLog) ? prefixedLog : (literalLog || prefixedLog));
  return { candidateTranscript, chosenLog };
}

export function matchTaskLogToken(targetPath, convId = "global", ctx = {}) {
  if (!targetPath || typeof targetPath !== "string") return null;
  const cwd = ctx?.cwd || "";
  const clean = cleanFileToken(targetPath);
  const normalized = clean.replace(/\\/g, "/");
  const m = normalized.match(/^(?:.+\/)?tasks\/(?:task-)?([a-zA-Z0-9_-]+)\.log$/i);
  if (!m) return null;
  if (/(?:^|\/)\.system_generated\/tasks\/[^/]+\.log$/i.test(normalized)) return { id: m[1], token: normalized };

  const buildBrainMatch = (cand) => {
    const realNorm = resolveRealOrAncestorPath(cand, { cwd }).replace(/\\/g, "/");
    const rm = realNorm.match(/(?:^|\/)tasks\/(?:task-)?([a-zA-Z0-9_-]+)\.log$/i);
    return { id: rm ? rm[1] : m[1], token: normalized, realPath: realNorm };
  };

  const expanded = expandLeadingTilde(clean);
  if (path.isAbsolute(expanded) || /^(?:[A-Za-z]:)?\//.test(expanded.replace(/\\/g, "/"))) {
    return isInsideAntigravityBrainPath(expanded, ctx) ? buildBrainMatch(expanded) : null;
  }
  const cwdResolved = resolveHookPath(expanded, cwd);
  if (cwdResolved && isInsideAntigravityBrainPath(cwdResolved, ctx)) return buildBrainMatch(cwdResolved);

  const bareRelMatch = normalized.match(/^(?:\.\/)?tasks\/([^/]+\.log)$/i);
  if (!bareRelMatch) return null;
  const literalBase = bareRelMatch[1];
  const taskId = m[1];
  if (convId && convId !== "global") {
    for (const bDir of getBrainDirs({ activeTranscriptPath: ctx?.transcriptPath || "" })) {
      if (fs.existsSync(pickTaskFilesInSysDir(path.join(bDir, convId, ".system_generated"), taskId, literalBase).chosenLog)) {
        return { id: taskId, token: normalized };
      }
    }
  }
  if (cwdResolved && fs.existsSync(cwdResolved)) return null;
  return /^task-[a-zA-Z0-9_-]+\.log$/i.test(literalBase) ? { id: taskId, token: normalized } : null;
}

export function extractTaskLogMatches(text, convId = "global", ctx = {}, extraTokens = null) {
  if (!text || typeof text !== "string" || !text.includes(".log")) return [];
  const normalized = text.replace(/\\/g, "/");
  if (!normalized.includes("tasks/")) return [];
  const matches = [];
  const push = (m) => {
    if (!m || matches.some((e) => e.id === m.id && e.token.endsWith(m.token))) return;
    for (let i = matches.length - 1; i >= 0; i--) {
      if (matches[i].id === m.id && m.token.endsWith(matches[i].token)) matches.splice(i, 1);
    }
    matches.push(m);
  };
  if (Array.isArray(extraTokens)) for (const tok of extraTokens) push(matchTaskLogToken(tok, convId, ctx));
  const spanRe = /"([^"\r\n]*)"|'([^'\r\n]*)'|([^\s"'()=;,\[\]{}]+)/g;
  for (const sm of normalized.matchAll(spanRe)) {
    const cand = sm[1] ?? sm[2] ?? sm[3] ?? "";
    const direct = matchTaskLogToken(cand, convId, ctx);
    if (direct) { push(direct); continue; }
    for (const im of cand.matchAll(/(?:^|[\s"'(=,;\[{])((?:[^\s"'(=,;\[{]*\/)?tasks\/(?:task-)?([a-zA-Z0-9_-]+)\.log)(?=$|[\s"');,\]}])/gi)) {
      push(matchTaskLogToken(im[1], convId, ctx));
    }
  }
  return matches;
}

export { formatPxOffSource, resolveAgyPxModeWithSource };

export function resolveAgyPxMode(raw) {
  return arguments.length > 0 ? resolveAgyPxModeWithSource(raw).mode : resolveAgyPxModeWithSource().mode;
}

const SAFE_UNQUOTED_MODEL_RE = /^[A-Za-z0-9._:/-]{1,96}$/;
const SAFE_QUOTED_MODEL_RE = /^[A-Za-z0-9._:/()[\] -]{1,96}$/;

export function formatSafeModelFlag(modelId) {
  if (typeof modelId !== "string") return "";
  const trimmed = modelId.trim();
  if (!trimmed) return "";
  if (SAFE_UNQUOTED_MODEL_RE.test(trimmed)) return `--model ${trimmed}`;
  if (SAFE_QUOTED_MODEL_RE.test(trimmed)) return `--model "${trimmed}"`;
  return "";
}

export function resolveEffectiveHookModel(ctx = {}, convId = "global") {
  const direct = String(ctx?.modelName || "").trim();
  if (direct && !/^(?:auto|default)$/i.test(direct)) return direct;
  const candidates = [];
  if (ctx?.transcriptPath && typeof ctx.transcriptPath === "string") candidates.push(ctx.transcriptPath);
  if (convId && convId !== "global" && isSafeSessionId(convId)) {
    for (const bDir of getBrainDirs({ activeTranscriptPath: ctx?.transcriptPath || "" })) {
      candidates.push(path.join(bDir, convId, ".system_generated", "logs", "transcript.jsonl"));
    }
  }
  for (const tp of [...new Set(candidates)]) {
    const tail = readTail(tp, 65536);
    if (!tail?.text) continue;
    const lines = tail.text.split("\n");
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i].trim();
      if (!line || !line.includes('"model"')) continue;
      let rec;
      try { rec = JSON.parse(line); } catch { continue; }
      if (typeof rec?.model === "string") {
        const m = rec.model.trim();
        if (m && !/^(?:auto|default)$/i.test(m)) return m;
      }
    }
  }
  return "";
}

export function readTail(file, bytes) {
  let fd;
  try {
    const lst = fs.lstatSync(file);
    if (lst.isSymbolicLink() || !lst.isFile()) return null;
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return null;
    const size = st.size;
    if (size <= 0) return { text: "", whole: true };
    const len = Math.min(size, bytes);
    const buf = Buffer.allocUnsafe(len);
    const n = fs.readSync(fd, buf, 0, len, size - len);
    return { text: buf.subarray(0, n).toString("utf-8"), whole: len === size };
  } catch { return null; } finally {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch {} }
  }
}

function hasTaskTerminalMarker(text, name) {
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`/${esc}(?:\\\\?" (?:finished|was cancell?ed|cancell?ed\\.)| has already finished)`).test(text);
}

export function scanTaskMarkers(text, taskName) {
  if (hasTaskTerminalMarker(text, taskName)) return "COMPLETED";
  const escapedLaunch = `/${taskName}\\nTask Description: Timer:`;
  const plainLaunch = `/${taskName}\nTask Description: Timer:`;
  const launchMarker = text.includes(escapedLaunch) ? escapedLaunch : (text.includes(plainLaunch) ? plainLaunch : "");
  if (launchMarker) {
    if (text.includes(`/${taskName} priority=`)) return "COMPLETED";
    const launchIdx = text.lastIndexOf(launchMarker);
    if (launchIdx !== -1) {
      const prevTimerIdx = text.lastIndexOf("Task Description: Timer:", Math.max(0, launchIdx - 1));
      const prevLineEnd = prevTimerIdx !== -1 ? text.indexOf("\n", prevTimerIdx) : -1;
      const floorIdx = prevTimerIdx === -1 ? 0 : (prevLineEnd !== -1 && prevLineEnd < launchIdx ? prevLineEnd + 1 : prevTimerIdx + 24);
      const windowSlice = text.slice(Math.max(0, launchIdx - 2500, floorIdx), Math.min(text.length, launchIdx + 600));
      const condMatches = [...windowSlice.matchAll(/TimerCondition[^/\n]{0,80}\/(task-[a-z0-9_-]+)/gi)];
      const condTask = condMatches[condMatches.length - 1]?.[1];
      if (condTask && condTask.toLowerCase() !== taskName.toLowerCase() && hasTaskTerminalMarker(text, condTask)) return "COMPLETED";
    }
  }
  return (text.includes(`/${taskName}\\nTask `) || text.includes(`/${taskName}\nTask `)) ? "RUNNING" : null;
}

export function resolveTaskPaths(match, convId, ctx = {}) {
  const cwd = ctx?.cwd || "";
  const brainDirs = getBrainDirs({ activeTranscriptPath: ctx?.transcriptPath || "" });
  const taskName = `task-${match.id}`;
  const expandedTok = expandLeadingTilde(cleanFileToken(match.token));
  const normExpanded = expandedTok.replace(/\\/g, "/");
  const normRel = normExpanded.replace(/^(?:\.[\/\\])+/g, "");
  const literalBase = /\.log$/i.test(normExpanded) ? path.posix.basename(normExpanded) : "";
  let logPath = null;
  let transcript = null;

  const setFromAbs = (absNorm) => {
    const sysDir = path.posix.dirname(path.posix.dirname(absNorm));
    logPath = absNorm;
    if (path.posix.basename(sysDir) === ".system_generated") transcript = `${sysDir}/logs/transcript.jsonl`;
  };
  if (match.realPath && /^(?:[A-Za-z]:)?\//.test(match.realPath) && path.posix.basename(path.posix.dirname(path.posix.dirname(match.realPath))) === ".system_generated") {
    setFromAbs(match.realPath);
  } else if (/^(?:[A-Za-z]:)?\//.test(normExpanded)) {
    setFromAbs(normExpanded);
  } else {
    const cwdResolved = resolveHookPath(expandedTok, cwd);
    const cwdSysDir = cwdResolved ? path.dirname(path.dirname(cwdResolved)) : "";
    if (cwdResolved && path.basename(cwdSysDir) === ".system_generated" && (fs.existsSync(cwdResolved) || fs.existsSync(path.join(cwdSysDir, "logs", "transcript.jsonl")))) {
      logPath = cwdResolved.replace(/\\/g, "/");
      transcript = path.join(cwdSysDir, "logs", "transcript.jsonl").replace(/\\/g, "/");
    } else {
      const relCross = normRel.match(/^([^/]+)\/\.system_generated\/tasks\/([^/]+\.log)$/i);
      const targetConv = relCross ? relCross[1] : (convId && convId !== "global" ? convId : "");
      if (targetConv) {
        for (const bDir of brainDirs) {
          const { candidateTranscript, chosenLog } = pickTaskFilesInSysDir(path.join(bDir, targetConv, ".system_generated"), taskName, literalBase);
          if (fs.existsSync(candidateTranscript) || fs.existsSync(chosenLog)) { logPath = chosenLog; transcript = candidateTranscript; break; }
        }
        if (!logPath || !transcript) {
          const { candidateTranscript, chosenLog } = pickTaskFilesInSysDir(path.join(getBrainDir({ activeTranscriptPath: ctx?.transcriptPath || "" }), targetConv, ".system_generated"), taskName, literalBase);
          logPath = logPath || chosenLog;
          transcript = transcript || candidateTranscript;
        }
      }
    }
  }
  if (!transcript && convId && convId !== "global" && !/^([^/]+)\/\.system_generated\//i.test(normRel)) {
    for (const bDir of brainDirs) {
      const cand = path.join(bDir, convId, ".system_generated", "logs", "transcript.jsonl");
      if (fs.existsSync(cand)) { transcript = cand; break; }
    }
  }
  return { taskName, logPath, transcript };
}

export function resolveInternalReadStatPaths(candidateTok, convId, ctx = {}, taskMatch = null, isSpillover = false) {
  const cwd = ctx?.cwd || "";
  const cleanTok = cleanFileToken(candidateTok);
  const expandedTok = expandLeadingTilde(cleanTok);
  const normalizedTok = expandedTok.replace(/\\/g, "/");
  const normRel = normalizedTok.replace(/^(?:\.[\/\\])+/g, "");
  const results = [resolveHookPath(expandedTok, cwd)].filter(Boolean);
  if (!path.isAbsolute(expandedTok) && !/^(?:[A-Za-z]:)?\//.test(normalizedTok)) {
    const brainDirs = getBrainDirs({ activeTranscriptPath: ctx?.transcriptPath || "" });
    if (/^[^/]+\/\.system_generated\//i.test(normRel)) for (const bDir of brainDirs) results.push(path.join(bDir, normRel));
    if (convId && convId !== "global") {
      const tokMatch = (taskMatch && cleanTok.replace(/\\/g, "/") === cleanFileToken(taskMatch.token).replace(/\\/g, "/") ? taskMatch : null) || matchTaskLogToken(expandedTok, convId, ctx);
      if (tokMatch) {
        const resolved = resolveTaskPaths(tokMatch, convId, ctx);
        if (resolved.logPath) results.push(resolved.logPath);
        const baseLog = /\.log$/i.test(normalizedTok) ? path.posix.basename(normalizedTok) : "";
        if (baseLog) for (const bDir of brainDirs) results.push(path.join(bDir, convId, ".system_generated", "tasks", baseLog));
      }
      const spillMatch = isSpillover && isStepSpilloverPath(normalizedTok) && normalizedTok.match(/(?:^|\/)(\.system_generated\/steps\/\d+\/output\.txt)$/i);
      if (spillMatch) for (const bDir of brainDirs) results.push(path.join(bDir, convId, spillMatch[1]));
    }
  }
  return [...new Set(results)];
}

export function getTaskState(match, convId, ctx = {}) {
  const { taskName, logPath, transcript } = resolveTaskPaths(match, convId, ctx);
  if (transcript) {
    const tail = readTail(transcript, TASK_TAIL_BYTES);
    if (tail) {
      let state = scanTaskMarkers(tail.text, taskName);
      if (!state && !tail.whole) { try { state = scanTaskMarkers(fs.readFileSync(transcript, "utf-8"), taskName); } catch {} }
      if (state) return state;
    }
  }
  if (logPath) { try { return (Date.now() - fs.statSync(logPath).mtimeMs) > TASK_QUIET_MS ? "COMPLETED" : "RUNNING"; } catch {} }
  return "UNKNOWN";
}

export const TRANSCRIPT_OUT_HINT = "(no &&, ;, ||; analyze has no pipes/redirects; keep read-only filter pipes <10 KiB inline; inspect authorized 10-45 KiB spills with read_file; narrow fields/ranges before --full/--out; list/health have no --out)";

function buildInternalStateDenial(kindLabel, convId = "global", ctx = {}, matched = "") {
  const accessEval = evaluateCallerTranscriptAccess(convId, ctx);
  const matchedLine = matched ? `\n- Matched: '${matched}'. If this is a search pattern or message text rather than a file path, rewrite it without that literal filename.` : "";
  const taskLine = "- To inspect background tasks: Pure Yield (end turn; no 'schedule'/status card; await <SYSTEM_MESSAGE>). Do not read internal task logs." + matchedLine;
  if (!accessEval.allowed) {
    return (
      `Antigravity Execution Governance: Direct ${kindLabel} to internal Antigravity execution state (.system_generated and governance state) is strictly prohibited.\n` +
      "- Transcript inspection ('agy-context transcript' and '.system_generated/logs/') is DISABLED for this session by parent governance (Parent Transcript Isolation). Do NOT retry transcript commands or alternative file/shell reads; proceed using only your assigned workspace files and task brief.\n" +
      taskLine
    );
  }
  if (accessEval.mode === "self-only") {
    return (
      `Antigravity Execution Governance: Direct ${kindLabel} to internal Antigravity execution state (.system_generated and governance state) is strictly prohibited.\n` +
      `- Cross-session transcript inspection is DISABLED for this session (mode: self-only). For your own session only: agy-context transcript analyze ${convId} --jq '<expr>' (or --jq64), query text, step known fields, or read recent turns. ${TRANSCRIPT_OUT_HINT}\n` +
      taskLine
    );
  }
  return (
    `Antigravity Execution Governance: Direct ${kindLabel} to internal Antigravity execution state (.system_generated) is strictly prohibited to prevent transcript bloat and polling loops.\n` +
    `- Inspect authorized transcripts with 'agy-context transcript': analyze <id> --jq '<expr>' for structured analysis, query for text, step for known fields, read recent turns; list/health only for discovery/metrics. ${TRANSCRIPT_OUT_HINT}\n` +
    taskLine
  );
}

export const buildInternalStateShellDenial = (convId = "global", ctx = {}, matched = "") => buildInternalStateDenial("shell access", convId, ctx, matched);
export const buildInternalStateToolDenial = (convId = "global", ctx = {}, matched = "") => buildInternalStateDenial("access", convId, ctx, matched);
