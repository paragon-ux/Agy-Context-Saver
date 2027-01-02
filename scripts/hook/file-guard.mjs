/**
 * Sections 2 & 4 PreToolUse Guards:
 * - Native inspection (`read_file`, `view_file`, `read_many_files`, `grep_search`, `find_by_name`, `list_dir`)
 * - Native mutation (`write_file`, `write_to_file`, `edit_file`, `replace_file_content`, `multi_replace_file_content`)
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getStateDir } from "../state-dir.mjs";
import { getProfileHomeDir, getBrainDirs, isContainedInDir, isContainedInAnyBrainDir, isProtectedVisualTargetPath, realOrNull, resolveRealOrAncestorPath, tryRealpath, openRegularFile, readBoundedFile } from "../../lib/path-guards.mjs";
import {
  MAX_SAFE_SLICE_LINES,
  MAX_SMALL_AUTO_ALLOW_LINES,
  MAX_SMALL_AUTO_ALLOW_BYTES,
  MAX_SPILLOVER_SLICE_LINES,
  MAX_FULL_FILE_BYTES,
  MAX_LINE_COUNT_SCAN_BYTES,
  respond,
  resolveHookPath,
  expandLeadingTilde,
  cleanFileToken,
  expandAndResolvePathVariants,
  isExecutableScriptPath,
  evaluateCallerTranscriptAccess,
  isProtectedInternalState,
  CODE_FILE_ACCESS_RE,
  isProtectedInternalStatePath,
  hasInlineTranscriptCoreInvocation,
  isProtectedGovernanceFileMutationPath,
  featureEditPrompt,
  isUserEditableGeminiConfigPath,
  isProtectedUserExportDirPath,
  hasCodeInterpreterUserExportMutation,
  mentionsProtectedUserExportDir,
  isNativeConversationDbPath,
  mentionsNativeConversationDb,
  evaluateNativeDbAccess,
  isProtectedBenchmarkFilePath,
  isBenchmarkGuardDisabled,
  isCrossConversationTargetDenied,
  isSymlinkMaskedInternalPath,
  hasInternalSymlinkSegment,
  isStepSpilloverPath,
  validateSpilloverTarget,
  matchTaskLogToken,
  getTaskState,
  verifyCompletedTaskLog,
  resolveInternalReadStatPaths,
  buildInternalStateToolDenial,
  resolveAgyPxMode,
  resolveEffectiveHookModel
} from "./common.mjs";

const SAFE_MULTIMODAL_MEDIA_RE = /\.(?:png|jpe?g|gif|webp|bmp|ico|pdf|mp3|wav|ogg|flac|m4a|mp4|webm|mov)$/i;

const INSPECTION_PATH_KEYS = [
  "Path", "path", "AbsolutePath", "absolutePath", "absolute_path", "FilePath", "filePath", "file_path",
  "TargetFile", "targetFile", "target_file", "DirectoryPath", "directoryPath", "directory_path",
  "dirPath", "dir_path", "directory", "SearchDirectory", "searchDirectory", "search_directory",
  "SearchPath", "searchPath", "search_path", "SearchRoot", "searchRoot", "search_root"
];

const MUTATION_PATH_KEYS = [
  "Path", "path", "TargetFile", "targetFile", "target_file", "TargetPath", "targetPath", "target_path",
  "AbsolutePath", "absolutePath", "absolute_path", "FilePath", "filePath", "file_path"
];

function collectPathAliases(args, keys, includeArrays = false, preserveSpelling = false) {
  const seen = new Set();
  const push = (v) => { if (typeof v === "string" && v.trim()) seen.add(preserveSpelling ? v : v.trim()); };
  for (const k of keys) push(args[k]);
  if (includeArrays) {
    for (const arr of [args.paths, args.Paths]) if (Array.isArray(arr)) arr.forEach(push);
  }
  return [...seen];
}

export function parsePositiveLineInt(val) {
  if (typeof val === "boolean" || val === null || val === undefined) return NaN;
  if (typeof val === "number") return Number.isInteger(val) && val > 0 ? val : NaN;
  if (typeof val === "string") {
    const t = val.trim();
    if (!/^\d+$/.test(t)) return NaN;
    const n = Number(t);
    return Number.isSafeInteger(n) && n > 0 ? n : NaN;
  }
  return NaN;
}

function matchesSpecialFilePattern(norm) {
  return (
    norm.endsWith("/SKILL.md") || norm === "SKILL.md" ||
    norm.endsWith("/AGENTS.md") || norm === "AGENTS.md" ||
    norm.endsWith("/CLAUDE.md") || norm === "CLAUDE.md" ||
    norm.includes("/.agents/rules/") || norm.includes("/.gemini/config/") ||
    /(?:^|\/)(?:\.agents?|\.gemini(?:\/antigravity(?:-cli|-ide)?\/builtin)?|\.claude)\/skills\//i.test(norm) ||
    /\/\.gemini\/antigravity(?:-cli|-ide)?\/(?:brain|mcp)\//i.test(norm)
  );
}

function isAntigravitySpecialFile(targetPath, cwd = "") {
  if (!targetPath || typeof targetPath !== "string" || isProtectedInternalStatePath(targetPath, cwd)) return false;
  const cleaned = cleanFileToken(targetPath);
  if (!matchesSpecialFilePattern(cleaned.replace(/\\/g, "/"))) return false;
  const abs = resolveHookPath(expandLeadingTilde(cleaned), cwd);
  if (abs) {
    try {
      if (fs.lstatSync(abs).isSymbolicLink()) {
        const canonicalNorm = resolveRealOrAncestorPath(abs, { cwd }).replace(/\\/g, "/");
        if (!matchesSpecialFilePattern(canonicalNorm)) return false;
      }
    } catch {}
  }
  return true;
}

function isOwnSwarmPlanPath(rawPath, convId, ctx = {}) {
  if (!rawPath || typeof rawPath !== "string" || !convId || convId === "global") return false;
  if (/[/\\]/.test(convId) || convId === "." || convId === "..") return false;
  const cleaned = cleanFileToken(rawPath);
  if (!cleaned) return false;
  const cwd = ctx?.cwd || "";
  const resolved = resolveHookPath(expandLeadingTilde(cleaned), cwd);
  if (!resolved) return false;
  const canonical = resolveRealOrAncestorPath(resolved, { cwd });

  const isCI = os.platform() === "win32" || os.platform() === "darwin";
  const norm = (p) => {
    const s = String(p || "").replace(/\\/g, "/");
    return isCI ? s.toLowerCase() : s;
  };
  const resolvedNorm = norm(resolved);
  const canonicalNorm = norm(canonical);

  const brainDirs = getBrainDirs({ activeTranscriptPath: ctx?.transcriptPath || "" });
  let matchedBrainDir = null;
  for (const bDir of brainDirs) {
    if (!bDir) continue;
    const expectedRaw = path.join(bDir, convId, ".system_generated", "swarm", "plan.json");
    const expectedCanonical = resolveRealOrAncestorPath(expectedRaw, { cwd });
    const expRawNorm = norm(expectedRaw);
    const expCanonNorm = norm(expectedCanonical);
    if ((resolvedNorm === expRawNorm || resolvedNorm === expCanonNorm) && canonicalNorm === expCanonNorm) {
      matchedBrainDir = bDir;
      break;
    }
  }
  if (!matchedBrainDir) return false;

  // Reject any symlink at plan.json or within <convId>/.system_generated/swarm
  const convDir = path.join(matchedBrainDir, convId);
  const sysDir = path.join(convDir, ".system_generated");
  const swarmDir = path.join(sysDir, "swarm");
  for (const seg of [convDir, sysDir, swarmDir, resolved]) {
    try {
      if (fs.lstatSync(seg).isSymbolicLink()) return false;
    } catch {}
  }
  return true;
}

function isProtectedDiscoveryAncestorPath(candidateTarget, isDiscoveryTool, isRecursiveDiscoveryTool, ctx = {}) {
  if (!isDiscoveryTool) return false;
  const effectiveCandidate = candidateTarget || ctx?.cwd || "";
  if (!effectiveCandidate) return false;
  const isCI = os.platform() === "win32" || os.platform() === "darwin";
  const normDir = (p) => {
    if (!p) return "";
    const raw = tryRealpath(path.resolve(p)).replace(/\\/g, "/");
    let end = raw.length;
    while (end > 0 && raw.charCodeAt(end - 1) === 47) end--;
    const norm = raw.slice(0, end) || (raw.startsWith("/") ? "/" : raw);
    return isCI ? norm.toLowerCase() : norm;
  };
  const profileHomeNorm = normDir(getProfileHomeDir());
  const stateDirNorm = normDir(getStateDir());
  const stateParentNorm = normDir(path.dirname(getStateDir()));
  const stateGrandRaw = normDir(path.dirname(path.dirname(getStateDir())));
  const stateGrandNorm = [".local", "appdata", "library"].includes(path.basename(stateGrandRaw).toLowerCase()) ? stateGrandRaw : "";
  const brainDirNorms = getBrainDirs({ activeTranscriptPath: ctx?.transcriptPath || "" }).map(normDir).filter(Boolean);
  const agyRootNorms = brainDirNorms.map((b) => normDir(path.dirname(b))).filter(Boolean);
  const geminiRootNorms = agyRootNorms.map((a) => normDir(path.dirname(a))).filter(Boolean);

  for (const variant of expandAndResolvePathVariants(effectiveCandidate, ctx?.cwd || "")) {
    const nv = normDir(variant);
    if (!nv) continue;
    if (nv === stateDirNorm || brainDirNorms.includes(nv) || agyRootNorms.includes(nv) || geminiRootNorms.includes(nv)) return true;
    if (isRecursiveDiscoveryTool) {
      if (nv === "/" || /^[a-z]:$/i.test(nv) || (profileHomeNorm && nv === profileHomeNorm)) return true;
      if (stateParentNorm && stateParentNorm !== profileHomeNorm && nv === stateParentNorm) return true;
      if (stateGrandNorm && stateGrandNorm !== profileHomeNorm && nv === stateGrandNorm) return true;
      if (brainDirNorms.some((b) => nv.startsWith(b + "/") && !nv.slice(b.length + 1).includes("/"))) return true;
      try { if (fs.existsSync(path.join(variant, ".system_generated"))) return true; } catch {}
    }
  }
  return false;
}

function isConfirmedAbsentPath(resolved, cwd = "") {
  try { fs.lstatSync(resolved); return false; } catch (err) { if (err?.code !== "ENOENT") return false; }
  const parentDir = path.dirname(resolved);
  try { fs.lstatSync(parentDir); return fs.statSync(parentDir).isDirectory(); } catch (err) { if (err?.code !== "ENOENT") return false; }
  // Confirm missing intermediate subdirs only when canonically anchored inside an existing workspace cwd
  if (!cwd) return false;
  const resolvedCwd = path.resolve(cwd);
  const realCwd = realOrNull(resolvedCwd);
  if (!realCwd) return false;
  try { if (!fs.statSync(realCwd).isDirectory()) return false; } catch { return false; }
  const norm = (p, real = false) => ((os.platform() === "win32" || (!real && os.platform() === "darwin")) ? p.toLowerCase() : p);
  const inDir = (a, p, real = false) => { const r = path.relative(norm(a, real), norm(p, real)); return Boolean(r && !r.startsWith("..") && !path.isAbsolute(r)); };
  const anchor = [...new Set([resolvedCwd, realCwd])].find((a) => inDir(a, resolved));
  if (!anchor) return false;
  for (let cur = path.dirname(parentDir); ; cur = path.dirname(cur)) {
    try {
      fs.lstatSync(cur);
      const realCur = realOrNull(cur);
      return Boolean(realCur && (norm(realCur, true) === norm(realCwd, true) || inDir(realCwd, realCur, true)) && fs.statSync(realCur).isDirectory());
    } catch (err) { if (err?.code !== "ENOENT") return false; }
    if (!inDir(anchor, cur) || path.dirname(cur) === cur) return false;
  }
}

function getFileMetrics(filePath, cwd = "", { followSymlinks = true, verified = false } = {}) {
  if (!filePath || typeof filePath !== "string") return null;
  try {
    const resolved = resolveHookPath(expandLeadingTilde(cleanFileToken(filePath)), cwd);
    if (!resolved) return null;
    if (!fs.existsSync(resolved)) {
      return isConfirmedAbsentPath(resolved, cwd) ? { exists: false, bytes: 0, lineCount: 0, oversized: false } : null;
    }
    const opened = openRegularFile(resolved, { followSymlinks, expectedPath: verified ? filePath : undefined });
    if (!opened) return null;
    try {
      if (verified && opened.stat.nlink !== 1n) return null;
      const buf = readBoundedFile(opened, MAX_LINE_COUNT_SCAN_BYTES);
      const bytes = buf.length;
      if (verified && BigInt(bytes) !== opened.stat.size) return null;
      if (bytes === 0) return { exists: true, bytes: 0, lineCount: 0, oversized: false };
      let nlCount = 0;
      for (let i = 0; i < buf.length; i++) if (buf[i] === 0x0a) nlCount++;
      const lineCount = buf[buf.length - 1] === 0x0a ? Math.max(1, nlCount) : nlCount + 1;
      return { exists: true, bytes, lineCount, oversized: bytes > MAX_FULL_FILE_BYTES };
    } catch (err) {
      if (err.code !== "EFBIG") return null;
      const statBytes = Number(opened.stat.size);
      if (verified && statBytes <= MAX_LINE_COUNT_SCAN_BYTES) return null;
      const bytes = Math.max(statBytes, MAX_LINE_COUNT_SCAN_BYTES + 1);
      return { exists: true, bytes, lineCount: null, oversized: true };
    } finally { fs.closeSync(opened.fd); }
  } catch { return null; }
}

function internalSizeTag(validatedPath) {
  const metrics = getFileMetrics(validatedPath, "", { followSymlinks: false, verified: true });
  if (!metrics?.exists) return "";
  const { lineCount, bytes } = metrics;
  const limits = [
    lineCount > MAX_SMALL_AUTO_ALLOW_LINES ? `${MAX_SMALL_AUTO_ALLOW_LINES} lines` : "",
    bytes > MAX_SMALL_AUTO_ALLOW_BYTES ? "45 KiB" : ""
  ].filter(Boolean);
  if (!limits.length) return "";
  const kib = bytes % 512 === 0
    ? `${bytes / 1024} KiB`
    : `${(Math.ceil((bytes * 10) / 1024) / 10).toFixed(1)} KiB (${bytes.toLocaleString("en-US")} bytes)`;
  const actual = lineCount === null ? `${kib}, lines unknown` : `${lineCount} lines, ${kib}`;
  return ` (actual file: ${actual}). Exceeds ${limits.join(" and ")}`;
}

async function hasHostRtkAvailable() {
  const { resolveCachedHostEnv } = await import("./shell-guard.mjs");
  return Boolean(resolveCachedHostEnv().rtk);
}

function evaluateReadFileBounds(target, toolName, { rawStart, rawEnd, hasByteOffset, hasSliceParams }, cwd) {
  const guidance = `Check size with 'wc -l -c' or locate targets with 'grep_search' (or 'git grep'/'rg' via run_command), then pass parallel bounded slices ('StartLine' and 'EndLine', <= ${MAX_SAFE_SLICE_LINES} lines) to '${toolName}'`;
  const tag = (m) => {
    if (!m || m.exists === false) return "";
    const kib = (m.bytes / 1024).toFixed(1);
    if (m.lineCount === null) return ` (actual file: ${kib} KiB > 45 KiB)`;
    return m.oversized ? ` (actual file: ${m.lineCount} lines, ${kib} KiB > 45 KiB)` : ` (actual file: ${m.lineCount} lines, ${kib} KiB)`;
  };
  const deny = (reason, packMetrics = null) => ({ decision: "deny", reason, packMetrics });

  if (hasByteOffset && !hasSliceParams) {
    const metrics = getFileMetrics(target, cwd);
    return deny(`Antigravity Governance: Unbounded 'ByteOffset'-only read via '${toolName}'${tag(metrics)} is denied. ${guidance}.`, metrics);
  }

  if (hasSliceParams) {
    const startLine = rawStart !== undefined ? parsePositiveLineInt(rawStart) : 1;
    const hasExplicitEnd = rawEnd !== undefined;
    const endLine = hasExplicitEnd ? parsePositiveLineInt(rawEnd) : null;

    if (rawStart !== undefined && !hasExplicitEnd) {
      if (!Number.isInteger(startLine) || startLine <= 0) {
        return deny(`Antigravity Governance: Invalid slice range via '${toolName}'. Ensure StartLine and EndLine are positive integers with EndLine >= StartLine. ${guidance}.`);
      }
      const metrics = getFileMetrics(target, cwd);
      if (metrics?.exists === false) return { decision: "allow" };
      if (metrics && metrics.lineCount !== null) {
        if (startLine > metrics.lineCount || (metrics.lineCount - startLine + 1) <= MAX_SAFE_SLICE_LINES) return { decision: "allow" };
        const rem = metrics.lineCount - startLine + 1;
        return deny(`Antigravity Governance: Unbounded tail read from StartLine=${startLine} via '${toolName}' (${rem} remaining lines > ${MAX_SAFE_SLICE_LINES} lines max safe slice window)${tag(metrics)}. Pass an explicit EndLine (max ${MAX_SAFE_SLICE_LINES} lines). ${guidance}.`, metrics);
      }
      return deny(`Antigravity Governance: Unbounded tail read from StartLine=${startLine} via '${toolName}'${tag(metrics)} requires an explicit EndLine (max ${MAX_SAFE_SLICE_LINES} lines). ${guidance}.`, metrics);
    }

    if (!Number.isInteger(startLine) || !Number.isInteger(endLine) || startLine <= 0 || endLine < startLine) {
      return deny(`Antigravity Governance: Invalid slice range via '${toolName}'. Ensure StartLine and EndLine are positive integers with EndLine >= StartLine. ${guidance}.`);
    }
    const span = endLine - startLine + 1;
    if (span <= MAX_SAFE_SLICE_LINES) return { decision: "allow" };

    const metrics = getFileMetrics(target, cwd);
    if (metrics?.exists === false) return { decision: "allow" };
    if (metrics && metrics.lineCount !== null) {
      if (startLine > metrics.lineCount) return { decision: "allow" };
      const effSpan = Math.min(endLine, metrics.lineCount) - startLine + 1;
      if (effSpan >= 1 && effSpan <= MAX_SAFE_SLICE_LINES) return { decision: "allow" };
    }
    return deny(`Antigravity Governance: Oversized file slice via '${toolName}' (${span} lines > ${MAX_SAFE_SLICE_LINES} lines max safe slice window)${tag(metrics)}. ${guidance}.`, metrics);
  }

  const m = getFileMetrics(target, cwd);
  if (m?.exists === false) return { decision: "allow" };
  if (m && !m.oversized && m.lineCount !== null && m.lineCount <= MAX_SMALL_AUTO_ALLOW_LINES && m.bytes <= MAX_SMALL_AUTO_ALLOW_BYTES) {
    return { decision: "allow" };
  }
  return deny(`Antigravity Governance: Full-file inspection via '${toolName}' without explicit bounds is denied${tag(m)} (omitted bounds auto-allow files <= ${MAX_SMALL_AUTO_ALLOW_LINES} lines and <= ${Math.round(MAX_SMALL_AUTO_ALLOW_BYTES / 1024)} KiB). ${guidance}.`, m);
}

function quotePackHintArg(arg) {
  const str = String(arg || "");
  if (!/[^\w./:@+-]/.test(str)) return str;
  if (process.platform === "win32") return `'${str.replace(/'/g, "''")}'`;
  return `'${str.replace(/'/g, "'\\''")}'`;
}

async function buildReadFilePackHint(target, metrics, ctx, cwd) {
  if (!metrics?.exists || !Number.isFinite(metrics.bytes)) return "";
  if (resolveAgyPxMode() !== "auto") return "";
  const activeModel = resolveEffectiveHookModel(ctx, ctx?.convId);
  if (!activeModel) return "";
  const resolved = resolveHookPath(expandLeadingTilde(cleanFileToken(target)), cwd);
  if (!resolved || isProtectedInternalStatePath(resolved, cwd) || isNativeConversationDbPath(resolved, cwd, ctx)) return "";
  const realPath = realOrNull(resolved);
  const wsRoot = ctx?.workspacePath || cwd || "";
  if (!realPath || !wsRoot || !isContainedInDir(realPath, wsRoot) || isProtectedVisualTargetPath(realPath) || isProtectedUserExportDirPath(realPath, cwd)) return "";
  try {
    const px = await import("../../lib/px-core.mjs");
    if (metrics.bytes < px.PX_AUTO_PACK_MIN_BYTES || metrics.bytes > px.PX_MAX_FILE_BYTES) return "";
    const profile = px.resolvePxModelProfile(activeModel);
    if (!profile.supported || profile.inferred) return "";
    const rel = cwd ? path.relative(path.resolve(cwd), resolved) : resolved;
    const isRelInside = (r) => Boolean(r && r !== ".." && !r.startsWith("../") && !r.startsWith("..\\") && !path.isAbsolute(r));
    const label = isRelInside(rel) ? rel.replace(/\\/g, "/") : path.basename(resolved);
    const realWsRoot = realOrNull(wsRoot) || path.resolve(wsRoot);
    const realWsRel = path.relative(realWsRoot, realPath).replace(/\\/g, "/");
    if (
      px.isSkippablePackPath(label) ||
      (isRelInside(realWsRel) && px.isSkippablePackPath(realWsRel)) ||
      px.isSkippablePackPath(realPath, { checkDirSegments: false })
    ) return "";
    const opened = openRegularFile(resolved, { followSymlinks: true, expectedPath: realPath });
    if (!opened) return "";
    let rawBuf;
    try {
      rawBuf = readBoundedFile(opened, px.PX_MAX_FILE_BYTES);
    } finally {
      fs.closeSync(opened.fd);
    }
    if (rawBuf.length < px.PX_AUTO_PACK_MIN_BYTES || rawBuf.length > px.PX_MAX_FILE_BYTES) return "";
    const atlas = px.loadSpleenAtlas();
    if (!px.classifyPackFile(label, rawBuf, atlas).eligible) return "";
    const packArg = isRelInside(rel) ? label : resolved.replace(/\\/g, "/");
    const displayTarget = quotePackHintArg(packArg);
    return ` For full-file or multi-file comprehension (>= 64 KiB), run \`agy-context pack ${displayTarget} [more paths...]\` instead of chaining multiple ${MAX_SAFE_SLICE_LINES}-line slices; for targeted lookups or edits, use bounded slices.`;
  } catch {
    return "";
  }
}

export async function handleInspectionTool(ctx) {
  const { toolName, args, convId, cwd } = ctx;
  const isDiscoveryTool = toolName === "grep_search" || toolName === "find_by_name" || toolName === "list_dir";
  const isRecursiveDiscoveryTool = toolName === "grep_search" || toolName === "find_by_name";

  const allCandidates = collectPathAliases(args, INSPECTION_PATH_KEYS, true, toolName === "read_file");
  if (allCandidates.length === 0 && isDiscoveryTool && cwd) allCandidates.push(cwd);

  const rawStart = args.StartLine !== undefined ? args.StartLine : (args.startLine !== undefined ? args.startLine : args.start_line);
  const rawEnd = args.EndLine !== undefined ? args.EndLine : (args.endLine !== undefined ? args.endLine : args.end_line);
  const hasByteOffset = args.ByteOffset !== undefined || args.byteOffset !== undefined || args.byte_offset !== undefined;
  const hasSliceParams = rawStart !== undefined || rawEnd !== undefined;
  const omittedBounds = toolName === "read_file" && !hasSliceParams && !hasByteOffset;

  const isBoundedInternalSlice = (() => {
    if (toolName !== "read_file" || rawStart === undefined || rawEnd === undefined) return false;
    const s = parsePositiveLineInt(rawStart);
    const e = parsePositiveLineInt(rawEnd);
    return Number.isInteger(s) && Number.isInteger(e) && s > 0 && e >= s && (e - s + 1) <= MAX_SPILLOVER_SLICE_LINES;
  })();

  const canReadInternalFile = (cand, taskMatch, isSpillover, validatedPath) => {
    if (toolName !== "read_file" || isSymlinkMaskedInternalPath(cand, cwd)) return false;
    const statPaths = validatedPath ? [validatedPath] : resolveInternalReadStatPaths(cand, convId, ctx, taskMatch, isSpillover);
    if (statPaths.some((p) => hasInternalSymlinkSegment(p, ctx))) return false;
    if (isBoundedInternalSlice) return true;
    if (!omittedBounds) return false;
    for (const statPath of statPaths) {
      const m = getFileMetrics(statPath, "", { followSymlinks: false });
      if (m?.exists) {
        return !m.oversized && m.lineCount !== null && m.lineCount <= MAX_SMALL_AUTO_ALLOW_LINES && m.bytes <= MAX_SMALL_AUTO_ALLOW_BYTES;
      }
    }
    return false;
  };

  const safeHarborCandidates = new Set();
  const denyInternalRead = async (kind, pathForMetrics) => {
    const tag = pathForMetrics ? internalSizeTag(pathForMetrics) : "";
    const bound = MAX_SPILLOVER_SLICE_LINES;
    const cmd = (await hasHostRtkAvailable())
      ? `'rtk read --tail-lines ${bound} <path>' or 'rtk read --head-lines ${bound} <path>'`
      : `'tail -n ${bound} <path>' or 'head -n ${bound} <path>'`;
    respond({ decision: "deny", reason: `Antigravity Governance: Unbounded inspection of ${kind} via '${toolName}' is denied${tag}. Pass a bounded slice ('StartLine' and 'EndLine', max ${bound} lines) to 'read_file' or run ${cmd} via run_command.` });
  };

  // Pass 1: Isolation, internal-state, and RUNNING checks across EVERY candidate before any size-metric denial
  const callerAccess = evaluateCallerTranscriptAccess(convId, ctx);
  const isRestricted = Boolean(callerAccess.isRestrictedChild || !callerAccess.allowed || callerAccess.mode === "self-only");
  const pendingInternalReads = [];
  const handledInternal = new Set();
  for (const cand of allCandidates) {
    if (isStepSpilloverPath(cand) || expandAndResolvePathVariants(cand, cwd).some(isStepSpilloverPath)) {
      const target = validateSpilloverTarget(cand, convId, ctx, callerAccess);
      if (!target.allowed) respond({ decision: "deny", reason: target.reason });
      pendingInternalReads.push({ kind: "spillover", cand, target });
      handledInternal.add(cand);
      continue;
    }
    const taskMatch = matchTaskLogToken(cand, convId, ctx);
    if (taskMatch) {
      if (isCrossConversationTargetDenied(taskMatch.realPath || cand, convId, ctx, callerAccess)) {
        respond({ decision: "deny", reason: "Antigravity Execution Governance: Cross-conversation inspection of another session's task log is prohibited under Parent Transcript Isolation." });
      }
      const state = getTaskState(taskMatch, convId, ctx);
      if (state === "RUNNING") {
        const { denyRunningTask } = await import("./task-guard.mjs");
        denyRunningTask(taskMatch.id, convId, taskMatch.token, ctx);
      }
      if (state !== "COMPLETED") {
        respond({ decision: "deny", reason: "Antigravity Execution Governance: Direct access to internal Antigravity execution state (.system_generated/tasks) is strictly prohibited to prevent polling loops. Rely on native Reactive Wakeup (<SYSTEM_MESSAGE>) upon completion." });
      }
      pendingInternalReads.push({ kind: "task", cand, taskMatch });
      handledInternal.add(cand);
    }
  }

  // Check 2c: Internal state & discovery ancestor roots (never scanning Query/Pattern/Includes/Excludes/Extensions)
  const isSingleFileReadTool = toolName === "read_file" || toolName === "view_file";
  for (const cand of allCandidates) {
    if (handledInternal.has(cand)) continue;
    if (isSingleFileReadTool && !hasByteOffset && isOwnSwarmPlanPath(cand, convId, ctx)) {
      safeHarborCandidates.add(cand);
      continue;
    }
    if (isProtectedInternalStatePath(cand, cwd) || isProtectedDiscoveryAncestorPath(cand, isDiscoveryTool, isRecursiveDiscoveryTool, ctx)) {
      respond({ decision: "deny", reason: buildInternalStateToolDenial(convId, ctx, cand) });
    }
  }

  // Check 2d: Cross-conversation brain artifact, native conversation DB & restricted-child user-export isolation (runs BEFORE Pass 2 metrics!)
  for (const cand of allCandidates) {
    if (handledInternal.has(cand)) continue;
    if (isNativeConversationDbPath(cand, cwd, ctx, { includeAncestors: isRecursiveDiscoveryTool })) {
      const dbVerdict = evaluateNativeDbAccess(convId, ctx, { callerAccess });
      if (dbVerdict.decision === "deny") respond(dbVerdict);
    }
    if (isCrossConversationTargetDenied(cand, convId, ctx, callerAccess)) {
      respond({ decision: "deny", reason: "Antigravity Execution Governance: Cross-conversation inspection of another session's brain artifacts is prohibited under Parent Transcript Isolation." });
    }
    if (isRestricted && isProtectedUserExportDirPath(cand, cwd, { includeAncestors: isRecursiveDiscoveryTool })) {
      respond({ decision: "deny", reason: "Antigravity Execution Governance: Inspection of the user transcript export directory ('~/.gemini/transcripts') is prohibited for restricted child sessions under Parent Transcript Isolation." });
    }
  }

  // Pass 2: Safe-harbor & bounded-read metrics after every candidate cleared isolation
  for (const item of pendingInternalReads) {
    if (item.kind === "spillover") {
      if (canReadInternalFile(item.cand, null, true, isRestricted ? item.target.validatedPath : undefined)) {
        safeHarborCandidates.add(item.cand);
        continue;
      }
      await denyInternalRead("step spillover", omittedBounds ? item.target.validatedPath : null);
    } else {
      if (canReadInternalFile(item.cand, item.taskMatch, false)) {
        safeHarborCandidates.add(item.cand);
        continue;
      }
      const pathForMetrics = omittedBounds ? await verifyCompletedTaskLog(item.cand, item.taskMatch, convId, ctx) : null;
      await denyInternalRead("completed task logs", pathForMetrics);
    }
  }

  // Check 2f: Block unbounded multi-file dumps BEFORE special-file / media allows
  // When >=64 KiB of safe workspace code is requested on a verified Gemini 4 model, auto-pack into
  // dense Spleen 7x11-spaced PNG pages + verbatim factsheet under own scratch/px/ (AGY_PX_MODE=off|manual disables).
  if (toolName === "read_many_files") {
    const pxMode = resolveAgyPxMode();
    let autoPackErrNote = "";
    let packModelSupported = pxMode === "auto";
    if (pxMode === "auto") {
      try {
        const activeModel = resolveEffectiveHookModel(ctx, convId);
        if (!activeModel) {
          packModelSupported = false;
        } else {
          const px = await import("../../lib/px-core.mjs");
          const profile = px.resolvePxModelProfile(activeModel);
          packModelSupported = Boolean(profile.supported && !profile.inferred);
          if (packModelSupported && allCandidates.length >= 2 && allCandidates.length <= 64) {
            const pxEligible = [];
            const pxPreSkipped = [];
            let totalRawBytes = 0;
            let canAutoPack = true;
            const wsRoot = ctx?.workspacePath || cwd || "";
            const realWsRoot = wsRoot ? (realOrNull(wsRoot) || path.resolve(wsRoot)) : "";
            for (const cand of allCandidates) {
              if (safeHarborCandidates.has(cand) || isAntigravitySpecialFile(cand, cwd) || SAFE_MULTIMODAL_MEDIA_RE.test(cand)) {
                canAutoPack = false;
                break;
              }
              const resolved = resolveHookPath(expandLeadingTilde(cleanFileToken(cand)), cwd);
              if (!resolved || isProtectedInternalStatePath(resolved, cwd) || isNativeConversationDbPath(resolved, cwd, ctx)) {
                canAutoPack = false;
                break;
              }
              const realPath = realOrNull(resolved);
              if (
                !realPath ||
                !wsRoot ||
                !isContainedInDir(realPath, wsRoot) ||
                isProtectedVisualTargetPath(realPath) ||
                isProtectedUserExportDirPath(realPath, cwd)
              ) {
                canAutoPack = false;
                break;
              }
              const rel = cwd ? path.relative(path.resolve(cwd), resolved) : resolved;
              const isRelInside = (r) => Boolean(r && r !== ".." && !r.startsWith("../") && !r.startsWith("..\\") && !path.isAbsolute(r));
              const label = isRelInside(rel) ? rel.replace(/\\/g, "/") : path.basename(resolved);
              const realWsRel = realWsRoot ? path.relative(realWsRoot, realPath).replace(/\\/g, "/") : "";
              const pathSkip =
                px.isSkippablePackPath(label) ||
                (isRelInside(realWsRel) ? px.isSkippablePackPath(realWsRel) : null) ||
                px.isSkippablePackPath(realPath, { checkDirSegments: false });
              if (pathSkip) {
                pxPreSkipped.push({ label, reason: pathSkip });
                continue;
              }
              const opened = openRegularFile(resolved, { followSymlinks: true, expectedPath: realPath });
              if (!opened) { canAutoPack = false; break; }
              try {
                const rawBuf = readBoundedFile(opened, px.PX_MAX_FILE_BYTES);
                if (totalRawBytes + rawBuf.length > px.PX_MAX_TOTAL_SOURCE_BYTES) {
                  canAutoPack = false;
                  break;
                }
                totalRawBytes += rawBuf.length;
                // Copy tightly when readBoundedFile returns a slice backed by a larger slab buffer
                const ownedBuf = rawBuf.buffer.byteLength > rawBuf.byteLength * 2 ? Buffer.from(rawBuf) : rawBuf;
                pxEligible.push({ label, buf: ownedBuf });
              } finally {
                fs.closeSync(opened.fd);
              }
            }
            if (canAutoPack && totalRawBytes >= px.PX_AUTO_PACK_MIN_BYTES) {
              const atlas = px.loadSpleenAtlas();
              const entries = [];
              const skipped = [...pxPreSkipped];
              for (const item of pxEligible) {
                const cls = px.classifyPackFile(item.label, item.buf, atlas);
                if (cls.eligible) entries.push({ label: item.label, content: cls.text });
                else skipped.push({ label: item.label, reason: cls.reason });
              }
              if (entries.length >= 1) {
                let outBaseDir = "";
                const bDirs = getBrainDirs({ activeTranscriptPath: ctx?.transcriptPath || "" });
                if (ctx?.artifactDirectoryPath && convId && convId !== "global" && !/[/\\]/.test(convId)) {
                  const canonArt = resolveRealOrAncestorPath(ctx.artifactDirectoryPath);
                  const matchedBrain = isContainedInAnyBrainDir(canonArt, bDirs);
                  if (matchedBrain) {
                    const ownConvDir = resolveRealOrAncestorPath(path.join(matchedBrain, convId));
                    const ownScratchDir = resolveRealOrAncestorPath(path.join(ownConvDir, "scratch"));
                    const fold = (p) => (process.platform === "win32" || process.platform === "darwin" ? p.toLowerCase() : p);
                    if (fold(canonArt) === fold(ownConvDir)) {
                      outBaseDir = path.join(ctx.artifactDirectoryPath, "scratch", "px");
                    } else if (isContainedInDir(canonArt, ownScratchDir, { allowEqual: true })) {
                      outBaseDir = path.join(ctx.artifactDirectoryPath, "px");
                    }
                  }
                }
                if (!outBaseDir && convId && convId !== "global" && !/[/\\]/.test(convId)) {
                  const matched = bDirs.find((b) => fs.existsSync(path.join(b, convId))) || bDirs[0];
                  if (matched) outBaseDir = path.join(matched, convId, "scratch", "px");
                }
                if (!outBaseDir) outBaseDir = path.join(getProfileHomeDir(), ".gemini", "cache", "agy-context-px");
                const packed = px.packEntriesToVisual(entries, {
                  model: activeModel,
                  requireResolvedModel: true,
                  pxMode,
                  minBytes: px.PX_AUTO_PACK_MIN_BYTES,
                  allowTruncated: false,
                  outBaseDir,
                  prune: true,
                  skipped
                });
                if (packed.applied) {
                  const summary = px.formatVisualPackSummary(packed, { maxInlineBytes: 6000, kind: "code" });
                  respond({
                    decision: "deny",
                    reason: `Antigravity Governance: Native 'read_many_files' was auto-packed into dense visual pages (full source preserved; trades ~2x slower short-turn latency / higher thinking tokens for ~2x fewer fresh input tokens).\n${summary}`
                  });
                }
              }
            }
          }
        }
      } catch (err) {
        const msg = String(err?.message || err || "error").replace(/\s+/g, " ").trim().slice(0, 120);
        autoPackErrNote = ` (visual auto-pack skipped: ${msg})`;
      }
    }
    const hasRtk = await hasHostRtkAvailable();
    const packHint = packModelSupported ? "'agy-context pack <paths>' for bulk visual comprehension (>=64 KiB), " : "";
    respond({
      decision: "deny",
      reason: hasRtk
        ? `Antigravity Governance: Native multi-file reading via 'read_many_files' bypasses context bounds${autoPackErrNote}. Use bounded 'read_file' slices ('<= ${MAX_SAFE_SLICE_LINES}' lines) for editable workspace code, ${packHint}or run 'rtk read <file>' via run_command for read-only logs and spillovers instead.`
        : `Antigravity Governance: Native multi-file reading via 'read_many_files' bypasses context bounds${autoPackErrNote}. Use bounded 'read_file' slices ('<= ${MAX_SAFE_SLICE_LINES}' lines) for editable workspace code, ${packHint}or run bounded 'head -n ${MAX_SPILLOVER_SLICE_LINES} <file>' / 'tail -n ${MAX_SPILLOVER_SLICE_LINES} <file>' via run_command for read-only logs and spillovers instead.`
    });
  }

  if (safeHarborCandidates.size > 0 && safeHarborCandidates.size === allCandidates.length) respond({ decision: "allow" });
  if (allCandidates.length > 0 && allCandidates.every((c) => safeHarborCandidates.has(c) || isAntigravitySpecialFile(c, cwd))) {
    respond({ decision: "allow" });
  }

  // Check 2e: Unified 800L / 45 KiB workspace auto-allow & slice policy for read_file & view_file
  if (toolName === "read_file" || toolName === "view_file") {
    for (const cand of allCandidates) {
      if (safeHarborCandidates.has(cand) || isAntigravitySpecialFile(cand, cwd) || SAFE_MULTIMODAL_MEDIA_RE.test(cand)) continue;
      const verdict = evaluateReadFileBounds(cand, toolName, { rawStart, rawEnd, hasByteOffset, hasSliceParams }, cwd);
      if (verdict.decision !== "allow") {
        const packHint = verdict.packMetrics ? await buildReadFilePackHint(cand, verdict.packMetrics, ctx, cwd) : "";
        respond({ decision: verdict.decision, reason: verdict.reason + packHint });
      }
    }
  }

  respond({ decision: "allow" });
}

const SHELL_FILE_ACCESS_RE = /(?:^|[;&|\n(])[ \t\r]*(?:[\w./-]+\/)?(?:cat|head|tail|less|more|dd|sed|awk|grep|rg|cut|sort|type|get-content)\s|(?:^|\s)<[^<]|(?<=\w)<[~/$."']/i;

function getRestrictedChildScriptBlockReason(body) {
  if (!body || typeof body !== "string") return null;
  if (isProtectedInternalState(body) && (CODE_FILE_ACCESS_RE.test(body) || SHELL_FILE_ACCESS_RE.test(body))) return "internal-state";
  if (mentionsNativeConversationDb(body)) return "native-db";
  if (hasCodeInterpreterUserExportMutation(body, "", { includeReads: true }) || mentionsProtectedUserExportDir(body) ||
      (/(?:~|\/)\.gemini\/?(?:[\s'"`;&|)]|$)/i.test(body) && /(?:^|[;&|\n(])[ \t\r]*(?:[\w./-]+\/)?(?:rm|mv|rmdir|ls|du|cp|chmod|rg|grep|egrep|fgrep|find|fd|tar|zip|rsync|tree|git)(?:\s|$|[;|&)])/i.test(body))) {
    return "user-export";
  }
  if (hasInlineTranscriptCoreInvocation(body)) {
    return "inline-transcript-core";
  }
  if (
    /(?:^|[\s;|&(])(?:AGY_TEST_PROFILE_DIR|AGY_BRAIN_DIR|(?:ANTIGRAVITY|GEMINI)_CONVERSATION_ID|XDG_STATE_HOME|LOCALAPPDATA)=/i.test(body) ||
    /(?:process\.env|os\.environ)\s*(?:\.\s*(?:AGY_TEST_PROFILE_DIR|AGY_BRAIN_DIR|(?:ANTIGRAVITY|GEMINI)_CONVERSATION_ID|XDG_STATE_HOME|LOCALAPPDATA)\b|\[\s*['"](?:AGY_TEST_PROFILE_DIR|AGY_BRAIN_DIR|(?:ANTIGRAVITY|GEMINI)_CONVERSATION_ID|XDG_STATE_HOME|LOCALAPPDATA)['"]\s*\])/i.test(body) ||
    /(?:^|[\s;|&(])(?:unset\s+(?:--\s+)?|env\s+(?:-u\s+|--unset[=\s]+))(?:ANTIGRAVITY|GEMINI)_CONVERSATION_ID\b/i.test(body)
  ) return "governance-env";
  if (/\bagy-context(?:-saver)?(?:\.(?:m?js|cmd|exe|bat))?[\s'",\[\]()]{1,24}transcript\b/i.test(body)) return "non-canonical-cli";
  return null;
}

export function handleMutationTool(ctx) {
  const { args, convId, cwd } = ctx;
  const targetFiles = collectPathAliases(args, MUTATION_PATH_KEYS, false);
  const callerAccess = evaluateCallerTranscriptAccess(convId, ctx);

  let userConfigConfirmTarget = null;
  let featureConfirmTarget = null;
  for (const targetFile of targetFiles) {
    if (isProtectedInternalStatePath(targetFile, cwd) && !isOwnSwarmPlanPath(targetFile, convId, ctx)) {
      respond({ decision: "deny", reason: buildInternalStateToolDenial(convId, ctx, targetFile) });
    }
    const mutation = isProtectedGovernanceFileMutationPath(targetFile, convId, ctx);
    if (mutation === "feature-source") {
      featureConfirmTarget ??= targetFile;
    } else if (mutation) {
      if (isUserEditableGeminiConfigPath(targetFile, convId, ctx)) {
        if (!userConfigConfirmTarget) userConfigConfirmTarget = targetFile;
      } else {
        respond({ decision: "deny", reason: "Antigravity Execution Governance: Direct mutation of protected Antigravity hook, shim, or governance source files is strictly prohibited." });
      }
    }
    if (isProtectedUserExportDirPath(targetFile, cwd)) {
      respond({ decision: "deny", reason: "Antigravity Execution Governance: Direct mutation of the user transcript export directory ('~/.gemini/transcripts') is prohibited; only user-approved 'agy-context transcript export --user-export' may write there." });
    }
    if (isNativeConversationDbPath(targetFile, cwd, ctx)) {
      respond(evaluateNativeDbAccess(convId, ctx, { isMutation: true, callerAccess }));
    }
    if (isCrossConversationTargetDenied(targetFile, convId, ctx, callerAccess)) {
      respond({ decision: "deny", reason: "Antigravity Execution Governance: Cross-conversation mutation of another session's brain artifacts is prohibited under Parent Transcript Isolation." });
    }
  }

  // Scan script bodies ONLY for restricted child sessions (Finding #7: unrestricted top-level devs pass cleanly)
  if (callerAccess.isRestrictedChild) {
    const bodyParts = [
      args.Content, args.content, args.file_content, args.CodeContent, args.codeContent, args.code_content,
      args.Replacement, args.replacement, args.ReplacementContent, args.replacementContent, args.new_string
    ].filter((v) => typeof v === "string" && v);
    const rawChunks = [args.ReplacementChunks, args.replacementChunks, args.Edits, args.edits].filter(Array.isArray).flat();
    for (const ch of rawChunks) {
      const cb = ch && typeof ch === "object" ? (ch.ReplacementContent || ch.replacementContent || ch.Replacement || ch.replacement || ch.Content || ch.content || "") : "";
      if (typeof cb === "string" && cb) bodyParts.push(cb);
    }
    const bodyContent = bodyParts.join("\n");
    if (bodyContent && (targetFiles.some(isExecutableScriptPath) || /^\s*#!/.test(bodyContent))) {
      const code = getRestrictedChildScriptBlockReason(bodyContent);
      if (code === "inline-transcript-core") {
        respond({ decision: "deny", reason: "Antigravity Execution Governance: Direct inline script or interpreter imports of 'transcript-core.mjs' or 'bin/agy-context.mjs' are prohibited for restricted child sessions." });
      }
      if (code === "governance-env") {
        respond({ decision: "deny", reason: "Antigravity Execution Governance: Overriding Antigravity governance/state environment variables inside restricted child scripts is prohibited." });
      }
      if (code === "non-canonical-cli") {
        respond({ decision: "deny", reason: "Antigravity Execution Governance: 'agy-context transcript' must be invoked directly via run_command (read-only '|' ok; no '&&'/';'), not wrapped inside a script." });
      }
      if (code === "user-export") {
        respond({ decision: "deny", reason: "Antigravity Execution Governance: Restricted child scripts cannot access or mutate the user transcript export directory ('~/.gemini/transcripts')." });
      }
      if (code === "native-db") {
        respond({ decision: "deny", reason: "Antigravity Execution Governance: Restricted child scripts cannot access or mutate Antigravity conversation databases." });
      }
      if (code) respond({ decision: "deny", reason: buildInternalStateToolDenial(convId, ctx) });
    }
  }

  if (featureConfirmTarget) {
    respond({ decision: "force_ask", reason: featureEditPrompt(featureConfirmTarget) });
  }
  if (userConfigConfirmTarget) {
    respond({
      decision: "force_ask",
      reason: `[GEMINI CONFIG MUTATION] Editing Antigravity user configuration '${userConfigConfirmTarget}' requires explicit user confirmation.`
    });
  }

  if (!isBenchmarkGuardDisabled(convId, ctx)) {
    const matchedBench = targetFiles.find((t) => isProtectedBenchmarkFilePath(t, cwd));
    if (matchedBench) {
      respond({
        decision: "force_ask",
        reason: `[BENCHMARK MUTATION DETECTED] Mutation of protected evaluator/benchmark artifact '${matchedBench}' requires explicit user confirmation to prevent benchmark contamination. Set AGY_DISABLE_BENCHMARK_GUARD=1 to disable this guard for non-evaluation repos.`
      });
    }
  }

  respond({ decision: "allow" });
}
