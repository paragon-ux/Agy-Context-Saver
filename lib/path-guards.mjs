/**
 * Shared path canonicalization, brain-root discovery, and export/state containment guards.
 * Single source of truth for `lib/transcript-core.mjs`, `bin/agy-context.mjs`, and PreToolUse hooks.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getStateDir } from "../scripts/state-dir.mjs";

const MAX_SYMLINK_DEPTH = 40;
let brainDirsCacheKey = null;
let brainDirsCacheValue = null;

export function getProfileHomeDir() {
  return process.env.AGY_TEST_PROFILE_DIR || os.homedir();
}

export function stripTrailingSlashes(p) {
  const s = String(p || "");
  let end = s.length;
  while (end > 0 && (s[end - 1] === "/" || s[end - 1] === "\\")) end--;
  return end === s.length ? s : s.slice(0, end);
}

export function inferBrainRootFromTranscriptPath(tp) {
  if (!tp || typeof tp !== "string") return "";
  const norm = tp.replace(/\\/g, "/");
  const lower = norm.toLowerCase();
  const marker = "/.system_generated/";
  let matched = "";
  let searchFrom = 0;
  while (searchFrom < lower.length) {
    const markerIdx = lower.indexOf(marker, searchFrom);
    if (markerIdx === -1) break;
    const convSlash = lower.lastIndexOf("/", markerIdx - 1);
    if (convSlash > 6 && convSlash < markerIdx - 1 && lower.slice(convSlash - 6, convSlash) === "/brain") {
      matched = norm.slice(0, convSlash);
      break;
    }
    searchFrom = markerIdx + marker.length;
  }
  if (!matched && lower.endsWith("/brain") && norm.length > 6) {
    matched = norm;
  }
  if (!matched) return "";
  return os.platform() === "win32" ? path.normalize(matched) : matched;
}

export function getBrainDir({ activeTranscriptPath = "" } = {}) {
  const envBrain = process.env.AGY_BRAIN_DIR && process.env.AGY_BRAIN_DIR.trim();
  if (envBrain) return envBrain;
  const fromTranscript = inferBrainRootFromTranscriptPath(activeTranscriptPath);
  if (fromTranscript) return fromTranscript;
  return path.join(getProfileHomeDir(), ".gemini", "antigravity", "brain");
}

export function getBrainDirs({ bypassCache = false, activeTranscriptPath = "" } = {}) {
  const envBrain = process.env.AGY_BRAIN_DIR ? process.env.AGY_BRAIN_DIR.trim() : "";
  const envProfile = process.env.AGY_TEST_PROFILE_DIR || "";
  const tp = typeof activeTranscriptPath === "string" ? activeTranscriptPath : "";
  const cacheKey = `${envBrain}\0${envProfile}\0${tp}`;
  if (!bypassCache && brainDirsCacheKey === cacheKey && brainDirsCacheValue) {
    return [...brainDirsCacheValue];
  }
  let result;
  if (envBrain) {
    result = [envBrain];
  } else {
    const home = getProfileHomeDir();
    const candidates = [
      path.join(home, ".gemini", "antigravity", "brain"),
      path.join(home, ".gemini", "antigravity-cli", "brain"),
      path.join(home, ".gemini", "antigravity-ide", "brain")
    ];
    const fromTranscript = inferBrainRootFromTranscriptPath(tp);
    if (fromTranscript && !candidates.includes(fromTranscript)) {
      candidates.unshift(fromTranscript);
    }
    const existing = candidates.filter((dir) => {
      try { return fs.existsSync(dir); } catch { return false; }
    });
    result = existing.length > 0 ? existing : [candidates[0]];
  }
  brainDirsCacheKey = cacheKey;
  brainDirsCacheValue = result;
  return [...result];
}

export function normalizeWinDevicePath(p) {
  const s = String(p || "");
  if (/^\\\\\?\\UNC\\/i.test(s)) return "\\\\" + s.slice(8);
  if (/^\\\\[?.]\\/.test(s)) return s.slice(4);
  return s;
}

export function openRegularFile(file, { followSymlinks = false, expectedPath } = {}) {
  const statPath = followSymlinks ? fs.statSync : fs.lstatSync;
  const before = statPath(file, { bigint: true, throwIfNoEntry: false });
  if (!before) return null;
  if (!before.isFile()) throw new Error(`Expected regular file: ${file}`);
  const realPath = fs.realpathSync.native(file);
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0) |
    (followSymlinks ? 0 : (fs.constants.O_NOFOLLOW ?? 0));
  const fd = fs.openSync(file, flags);
  try {
    const stat = fs.fstatSync(fd, { bigint: true });
    const after = statPath(file, { bigint: true });
    if (!stat.isFile() || !after.isFile() || !stat.ino ||
        before.dev !== stat.dev || before.ino !== stat.ino ||
        after.dev !== stat.dev || after.ino !== stat.ino ||
        fs.realpathSync.native(file) !== realPath ||
        (process.platform === "linux" && fs.readlinkSync(`/proc/self/fd/${fd}`) !== realPath)) {
      throw new Error(`File identity changed: ${file}`);
    }
    const actual = normalizeWinDevicePath(realPath);
    const expected = normalizeWinDevicePath(expectedPath);
    if (expected && actual !== expected) {
      const comparable = process.platform === "win32" || process.platform === "darwin";
      if (!comparable || actual.toLowerCase() !== expected.toLowerCase() ||
          normalizeWinDevicePath(fs.realpathSync.native(expectedPath)) !== actual) {
        throw new Error(`File escapes expected path: ${file}`);
      }
    }
    return { fd, stat, realPath };
  } catch (err) { fs.closeSync(fd); throw err; }
}

export function readBoundedFile(opened, maxBytes) {
  const tooBig = () => Object.assign(new Error("File exceeds byte limit"), { code: "EFBIG" });
  if (opened.stat.size > BigInt(maxBytes)) throw tooBig();
  const buf = Buffer.allocUnsafe(maxBytes + 1);
  let offset = 0;
  while (offset < buf.length) {
    const bytes = fs.readSync(opened.fd, buf, offset, buf.length - offset, offset);
    if (!bytes) break;
    offset += bytes;
  }
  if (offset > maxBytes) throw tooBig();
  return buf.subarray(0, offset);
}

/**
 * Bounded synchronous line scanner with regular-file containment, progressive chunk growth,
 * early termination when `onLine` returns `true`, and EOF-only trailing-line dispatch.
 */
export function scanFileLinesSync(filePath, onLine, {
  fd: existingFd = undefined,
  chunkSize: initialChunkSize = 8192,
  maxBytes = Infinity,
  maxFirstLineBytes = maxBytes,
  maxLineBytes = 8 * 1024 * 1024,
  maxLines = Infinity
} = {}) {
  let fd = existingFd;
  const ownsFd = fd === undefined;
  let totalRead = 0, linesProcessed = 0, eof = false, hitLineCap = false, stopped = false;
  try {
    if (ownsFd) {
      let opened;
      try { opened = openRegularFile(filePath); } catch { return { unreadable: true, hitLineCap: false }; }
      if (!opened) return { unreadable: true, hitLineCap: false };
      fd = opened.fd;
    }
    const maxChunk = Math.max(initialChunkSize, 65536);
    const buf = Buffer.allocUnsafe(maxChunk);
    let chunkSize = initialChunkSize, pendingBytes = 0;
    const pendingParts = [];
    const dispatch = (lineStr, extending) => {
      if (!lineStr.trim()) return false;
      linesProcessed++;
      if (onLine(lineStr, linesProcessed - 1) === true || extending || linesProcessed >= maxLines) {
        stopped = true;
        return true;
      }
      return false;
    };
    while (!stopped && linesProcessed < maxLines) {
      const cap = totalRead < maxBytes ? maxBytes : (linesProcessed > 0 ? maxBytes : Math.max(maxBytes, maxFirstLineBytes));
      const toRead = Number.isFinite(cap) ? Math.min(chunkSize, cap - totalRead) : chunkSize;
      if (toRead <= 0) break;
      let bytesRead;
      try { bytesRead = fs.readSync(fd, buf, 0, toRead, totalRead); } catch { return { unreadable: true, hitLineCap }; }
      if (bytesRead <= 0) { eof = true; break; }
      const extending = Number.isFinite(maxBytes) && totalRead >= maxBytes;
      totalRead += bytesRead;
      if (chunkSize < maxChunk) chunkSize = Math.min(maxChunk, chunkSize * 2);

      let start = 0;
      for (let b = 0; b < bytesRead; b++) {
        if (buf[b] === 10) {
          const slice = buf.subarray(start, b);
          // shortcut (D-14b): stops on >maxLineBytes line instead of skipping to next \n
          if (pendingBytes + slice.length > maxLineBytes) { hitLineCap = true; stopped = true; break; }
          const lineBuf = pendingParts.length ? Buffer.concat([...pendingParts, slice]) : slice;
          pendingParts.length = 0;
          pendingBytes = 0;
          start = b + 1;
          if (dispatch(lineBuf.toString("utf-8"), extending)) break;
        }
      }
      if (!stopped && start < bytesRead) {
        const rem = buf.subarray(start, bytesRead);
        pendingBytes += rem.length;
        if (pendingBytes > maxLineBytes) { hitLineCap = true; break; }
        pendingParts.push(Buffer.from(rem));
      }
    }
    if (!stopped && eof && !hitLineCap && pendingParts.length > 0 && linesProcessed < maxLines) {
      dispatch(Buffer.concat(pendingParts).toString("utf-8"), false);
    }
    return { unreadable: false, hitLineCap };
  } finally {
    if (ownsFd && fd !== undefined) {
      try { fs.closeSync(fd); } catch {}
    }
  }
}

const STATE_WAIT = new Int32Array(new SharedArrayBuffer(4));
export function renameAtomicWithRetry(tmp, file) {
  for (let i = 0; ; i++) {
    try { fs.renameSync(tmp, file); return; }
    catch (err) {
      if (i === 2 || !["EPERM", "EACCES", "EBUSY"].includes(err.code)) throw err;
      Atomics.wait(STATE_WAIT, 0, 0, 5);
    }
  }
}

export function publishNewExportFile(tmp, file) {
  fs.linkSync(tmp, file);
  for (let i = 0; ; i++) {
    try { fs.unlinkSync(tmp); return null; }
    catch (err) {
      if (err?.code === "ENOENT") return null;
      if (i < 2 && ["EPERM", "EACCES", "EBUSY"].includes(err?.code)) { Atomics.wait(STATE_WAIT, 0, 0, 5); continue; }
      return `Export published; remove leftover temporary link '${tmp}' (${err?.code || err?.message}).`;
    }
  }
}

export function writeAtomicFile(file, bytes, mode = 0o600) {
  const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  let owned = false;
  try {
    const fd = fs.openSync(tmp, "wx", mode);
    owned = true;
    try {
      fs.writeFileSync(fd, bytes);
      if (process.platform !== "win32") fs.fchmodSync(fd, mode);
    } finally { fs.closeSync(fd); }
    renameAtomicWithRetry(tmp, file);
    owned = false;
  } finally { if (owned) { try { fs.unlinkSync(tmp); } catch {} } }
}

const heldStateLocks = new Map();
function releaseStateLock(lockPath) {
  const held = heldStateLocks.get(lockPath);
  if (!held) return;
  heldStateLocks.delete(lockPath);
  try { fs.closeSync(held.fd); } finally {
    try {
      const stat = fs.lstatSync(lockPath, { bigint: true });
      if (stat.isFile() && stat.dev === held.dev && stat.ino === held.ino) fs.unlinkSync(lockPath);
    } catch {} // Leave failed cleanup for the operator.
  }
}

export function releaseStateLocks() {
  for (const lockPath of heldStateLocks.keys()) releaseStateLock(lockPath);
}

export function withStateLock(lockPath, fn, { waitMs = 2500 } = {}) {
  if (heldStateLocks.has(lockPath)) return fn();
  const deadline = Date.now() + waitMs;
  for (;;) {
    let fd;
    try { fd = fs.openSync(lockPath, "wx", 0o600); }
    catch (err) {
      if (err.code !== "EEXIST" || Date.now() >= deadline ||
          fs.lstatSync(lockPath, { throwIfNoEntry: false })?.isFile() === false) {
        throw new Error(`State lock unavailable: ${lockPath}. If orphaned, confirm all relevant writers have stopped before removing it.`, { cause: err });
      }
      Atomics.wait(STATE_WAIT, 0, 0, 15);
      continue;
    }
    try {
      const { dev, ino } = fs.fstatSync(fd, { bigint: true });
      if (!ino) throw new Error(`Cannot verify lock ownership: ${lockPath}`);
      heldStateLocks.set(lockPath, { fd, dev, ino });
    } catch (err) { fs.closeSync(fd); throw err; }
    try {
      fs.writeFileSync(fd, `${process.pid}:${Date.now()}\n`);
      return fn();
    } finally { releaseStateLock(lockPath); }
  }
}

export function hasUncOrDevicePrefix(p) {
  return /^[\\/]{2}/.test(String(p || "").trim());
}

const WSL_UNC_RE = /^(?:\\\\|\/\/)(wsl\.localhost|wsl\$)[\\/]([^\\/]+)(?:[\\/](.*))?$/i;
const WSL_DISTRO_RE = /^[a-zA-Z0-9._-]+$/;

/**
 * Parses local WSL loopback UNC paths (`\\wsl.localhost\<distro>\...` or `\\wsl$\<distro>\...`).
 * Rejects device prefixes (`\\?\`, `\\.\`), traversal, invalid distro names, and non-WSL UNC paths.
 */
export function parseWslUncPath(p) {
  const raw = String(p || "").trim();
  if (!raw || raw.includes("\0") || /^[\\/]{2}[?.][\\/]/.test(raw)) return null;
  const m = WSL_UNC_RE.exec(raw);
  if (!m) return null;
  const [, host, distro, rest = ""] = m;
  if (!WSL_DISTRO_RE.test(distro) || distro === "." || distro === ".." || rest.split(/[\\/]/).includes("..")) return null;
  const normalizedPosix = stripTrailingSlashes(path.posix.normalize("/" + rest.replace(/\\/g, "/"))) || "/";
  const winRest = normalizedPosix.slice(1).replace(/\//g, "\\");
  return { host, distro, posixPath: normalizedPosix, winPath: winRest ? `\\\\${host}\\${distro}\\${winRest}` : `\\\\${host}\\${distro}` };
}

export function expandUserExportTilde(rawPath, { profileHome = getProfileHomeDir(), platform = os.platform() } = {}) {
  const trimmed = String(rawPath || "").trim();
  if (!trimmed.startsWith("~")) return trimmed;
  if (trimmed === "~") throw new Error("Invalid --user-export path '~': bare '~' is not allowed; specify an explicit destination (for example '~/.gemini/transcripts').");
  if (!trimmed.startsWith("~/")) throw new Error(`Invalid --user-export path '${rawPath}': only the exact leading '~/' prefix is supported.`);
  const tail = trimmed.slice(2).replace(/^\/+/, "");
  if (tail.split(/[\\/]/).includes("..")) throw new Error(`Invalid --user-export path '${rawPath}': '..' traversal is prohibited.`);
  const home = typeof profileHome === "string" ? profileHome.trim() : "";
  const wslHome = platform === "win32" ? parseWslUncPath(home) : null;
  const isReliableHome = Boolean(
    home && !home.includes("\0") && !home.split(/[\\/]/).includes("..") &&
    (platform === "win32"
      ? ((/^[A-Za-z]:[\\/]/.test(home) && path.win32.resolve(home) !== path.win32.parse(home).root) || Boolean(wslHome && wslHome.posixPath !== "/"))
      : (path.posix.isAbsolute(home) && !hasUncOrDevicePrefix(home) && path.posix.resolve(home) !== "/"))
  );
  if (!isReliableHome) throw new Error(`Invalid --user-export path '${rawPath}': unable to resolve a reliable profile home directory.`);
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  const normBase = (p) => stripTrailingSlashes(pathApi.normalize(p));
  const joined = tail ? pathApi.join(home, tail) : "";
  if (!joined || normBase(joined) === normBase(home)) throw new Error(`Invalid --user-export path '${rawPath}': specify a subdirectory after '~/'.`);
  return joined;
}

export function realOrNull(p) {
  if (!p) return null;
  try {
    return normalizeWinDevicePath(fs.realpathSync.native(p));
  } catch {
    return null;
  }
}

/**
 * Canonical symlink-following path resolver that handles non-existent tails and dangling
 * intermediate symlinks (up to 40 hops with cycle detection) so `--out` and containment
 * checks cannot be bypassed by dangling symlinks (PT-SEC-001).
 */
export function resolveRealOrAncestorPath(targetPath, { cwd = "", depth = 0, visited = new Set(), realpath = fs.realpathSync.native } = {}) {
  const raw = String(targetPath || "");
  if (!raw) return "";
  const normInput = normalizeWinDevicePath(raw);
  if (/^\\\\/.test(normInput) && os.platform() !== "win32") return normInput;
  const resolved = cwd ? path.resolve(cwd, normInput) : path.resolve(normInput);
  if (depth >= MAX_SYMLINK_DEPTH) return normalizeWinDevicePath(resolved);

  const tail = [];
  let cursor = resolved;
  if (realpath === fs.realpathSync.native && resolved.length > 64) {
    const { root } = path.parse(resolved);
    const segs = resolved.slice(root.length).split(path.sep).filter(Boolean);
    const hasEntry = (p) => { try { return Boolean(fs.lstatSync(p, { throwIfNoEntry: false })); } catch { return false; } };
    if (segs.length > 32 && !hasEntry(resolved)) {
      let lo = 0, hi = segs.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (hasEntry(root + segs.slice(0, mid).join(path.sep))) lo = mid;
        else hi = mid - 1;
      }
      cursor = lo > 0 ? root + segs.slice(0, lo).join(path.sep) : root;
      for (let k = segs.length - 1; k >= lo; k--) tail.push(segs[k]);
    }
  }
  while (true) {
    try {
      const realCursor = normalizeWinDevicePath(realpath(cursor));
      return normalizeWinDevicePath(tail.length > 0 ? path.join(realCursor, tail.reverse().join(path.sep)) : realCursor);
    } catch {
      try {
        const lst = fs.lstatSync(cursor);
        if (lst.isSymbolicLink()) {
          let linkDir = path.dirname(cursor);
          try { linkDir = normalizeWinDevicePath(realpath(linkDir)); } catch {}
          const linkKey = path.join(linkDir, path.basename(cursor));
          if (!visited.has(linkKey)) {
            const linkTarget = normalizeWinDevicePath(fs.readlinkSync(cursor));
            const tailParts = tail.slice().reverse();
            if (/^\\\\/.test(linkTarget) && os.platform() !== "win32") {
              return tailParts.length > 0 ? `${linkTarget}\\${tailParts.join("\\")}` : linkTarget;
            }
            const nextBase = path.resolve(linkDir, linkTarget);
            const nextPath = tailParts.length > 0 ? path.join(nextBase, tailParts.join(path.sep)) : nextBase;
            const nextVisited = new Set(visited);
            nextVisited.add(linkKey);
            return resolveRealOrAncestorPath(nextPath, { cwd: "", depth: depth + 1, visited: nextVisited, realpath });
          }
        }
      } catch {}
      const parent = path.dirname(cursor);
      if (parent === cursor) return normalizeWinDevicePath(resolved);
      tail.push(path.basename(cursor));
      cursor = parent;
    }
  }
}

export function tryRealpath(p) {
  if (!p) return "";
  return resolveRealOrAncestorPath(p, { realpath: fs.realpathSync });
}

function isRelParentEscape(rel) {
  return rel === ".." || rel.startsWith(".." + path.sep) || rel.startsWith("../") || rel.startsWith("..\\");
}

export function isContainedInDir(targetPath, parentDir, { platform = os.platform(), cwd = "", allowEqual = true } = {}) {
  if (!targetPath || !parentDir) return false;
  const cleanTarget = resolveRealOrAncestorPath(targetPath, { cwd });
  const cleanParent = resolveRealOrAncestorPath(parentDir, { cwd });
  if (!cleanTarget || !cleanParent) return false;
  if (hasUncOrDevicePrefix(cleanTarget) || hasUncOrDevicePrefix(cleanParent)) return false;
  const isCaseInsensitive = platform === "win32" || platform === "darwin";
  const norm = (p) => (isCaseInsensitive ? p.toLowerCase() : p);
  const rel = path.relative(norm(cleanParent), norm(cleanTarget));
  if (rel === "") return allowEqual;
  return !isRelParentEscape(rel) && !path.isAbsolute(rel);
}

export function isContainedInAnyBrainDir(targetPath, brainDirs = getBrainDirs(), selfConvId = null, options = {}) {
  for (const dir of brainDirs) {
    const checkDir = selfConvId ? path.join(dir, String(selfConvId)) : dir;
    if (isContainedInDir(targetPath, checkDir, options)) return dir;
  }
  return null;
}

export function extractConvId(p, { strictBrainContainment = false, platform = os.platform(), brainDir } = {}) {
  const rawStr = String(p || "");
  try {
    const targetResolved = resolveRealOrAncestorPath(rawStr);
    const isCaseInsensitive = platform === "win32" || platform === "darwin";
    const norm = (s) => (isCaseInsensitive ? s.toLowerCase() : s);
    const home = getProfileHomeDir();
    const candidateDirs = brainDir ? [brainDir] :
      process.env.AGY_BRAIN_DIR && process.env.AGY_BRAIN_DIR.trim()
        ? getBrainDirs()
        : Array.from(new Set([
            ...getBrainDirs(),
            path.join(home, ".gemini", "antigravity", "brain"),
            path.join(home, ".gemini", "antigravity-cli", "brain"),
            path.join(home, ".gemini", "antigravity-ide", "brain")
          ]));
    for (const candidateDir of candidateDirs) {
      const brainRoot = resolveRealOrAncestorPath(candidateDir);
      const rel = path.relative(norm(brainRoot), norm(targetResolved));
      if (rel && !isRelParentEscape(rel) && !path.isAbsolute(rel)) {
        const relSegments = rel.split(path.sep).filter(Boolean);
        const targetSegments = targetResolved.split(path.sep).filter(Boolean);
        const origIdx = targetSegments.length - relSegments.length;
        const firstSeg = origIdx >= 0 ? targetSegments[origIdx] : relSegments[0];
        if (firstSeg && firstSeg !== "." && firstSeg !== "..") {
          if (strictBrainContainment && relSegments.length === 1 && (brainDir || firstSeg.toLowerCase().endsWith(".jsonl"))) {
            return null;
          }
          return firstSeg;
        }
      }
    }
  } catch {}
  if (strictBrainContainment) return null;
  const normalized = rawStr.replace(/\\/g, "/");
  const brainMatch = normalized.match(/\/brain\/([^/]+)\//);
  if (brainMatch) return brainMatch[1];
  const logsMatch = normalized.match(/\/([^/]+)\/\.system_generated\/logs\//);
  if (logsMatch) return logsMatch[1];
  return path.basename(normalized, path.extname(normalized));
}

export function isProtectedBenchmarkPath(targetPath) {
  if (!targetPath || typeof targetPath !== "string") return false;
  const normalized = targetPath.replace(/\\/g, "/");
  return (
    /(?:^|\/)(?:benchmarks?|evaluators?|evaluation|scoring|ground_truth|prompt_templates)(?:\/|$)/i.test(normalized) ||
    /(?:^|\/)(?:eval_[^/]+\.(?:py|json|toml)|bench_[^/]+\.(?:py|json|toml))$/i.test(normalized)
  );
}

const BRAIN_PREFIX_RE = /\.gemini[\/\\]+antigravity(?:-cli|-ide)?[\/\\]+brain[\/\\]+/gi;
const USER_BRAIN_SUBDIRS = new Set(["scratch", "browser_sandbox", "swarm_view"]);
const INTERNAL_BRAIN_SUBDIRS = new Set(["logs", "tasks", "steps"]);
const PROTECTED_GEMINI_CONFIG_DIR_RE = /\/\.gemini\/(config|antigravity(?:-cli|-ide)?)\/([^/]+)$/i;

// Linear O(N) scan: blocks `$`, `..`, and `logs/`|`tasks/`|`steps/` under brain/<id>/ except inside user subdirs
export function isProtectedBrainSubpath(targetPath) {
  if (!targetPath || typeof targetPath !== "string") return false;
  BRAIN_PREFIX_RE.lastIndex = 0;
  let m;
  let scanPos = 0;
  let activeQuote = "";
  while ((m = BRAIN_PREFIX_RE.exec(targetPath)) !== null) {
    const startIdx = m.index + m[0].length;
    for (let i = scanPos; i < startIdx; i++) {
      const ch = targetPath[i];
      if (activeQuote) { if (ch === activeQuote) activeQuote = ""; }
      else if (ch === "'" || ch === '"') activeQuote = ch;
    }
    scanPos = startIdx;
    let quote = activeQuote;
    let tail = "";
    for (let i = startIdx; i < targetPath.length; i++) {
      const ch = targetPath[i];
      if (quote) {
        if (ch === quote) { quote = ""; continue; }
        tail += ch;
        continue;
      }
      if (ch === "'" || ch === '"') { quote = ch; continue; }
      if (/[\s;|&()<>`,]/.test(ch)) break;
      tail += ch;
    }
    if (!tail) continue;
    if (tail.includes("$")) return true;
    const parts = tail.split(/[/\\]+/);
    if (parts.includes("..")) return true;
    const topSub = (parts[1] || "").toLowerCase();
    if (USER_BRAIN_SUBDIRS.has(topSub)) continue;
    for (let i = 1; i < parts.length - 1; i++) {
      if (INTERNAL_BRAIN_SUBDIRS.has(parts[i].toLowerCase())) return true;
    }
  }
  return false;
}

// Linear O(N) check covering hooks.json, mcp_config.json, config.json, node.cmd, and all .bak / .<tag>.bak backups
export function isProtectedGeminiConfigFile(normalizedPath) {
  if (!normalizedPath || typeof normalizedPath !== "string") return false;
  const m = PROTECTED_GEMINI_CONFIG_DIR_RE.exec(normalizedPath);
  if (!m) return false;
  const dirKind = m[1].toLowerCase();
  const base = m[2].toLowerCase();
  if (base === "hooks.json" || base === "mcp_config.json" || base === "config.json") return true;
  if (base.endsWith(".bak") && (base.startsWith("hooks.json.") || base.startsWith("mcp_config.json.") || base.startsWith("config.json."))) {
    return true;
  }
  if (dirKind === "config" && (base === "node.cmd" || (base.startsWith("node.cmd.") && base.endsWith(".bak")))) {
    return true;
  }
  return false;
}

export function isProtectedInternalOutPath(targetPath) {
  if (!targetPath || typeof targetPath !== "string") return false;
  const normalized = targetPath.replace(/\\/g, "/");
  return (
    /(?:^|\/)\.system_generated(?:\/|$)/i.test(normalized) ||
    /(?:^|\/)\.git(?:\/|$)/i.test(normalized) ||
    isProtectedGeminiConfigFile(normalized) ||
    /\/\.gemini\/config\/scripts\/execution-guard-hook\.mjs$/i.test(normalized) ||
    /(?:^|\/)hooks\.json$/i.test(normalized) ||
    /\b(?:transcript-access|agy-session-governance-state|agy-rtk-rewrite-cache)\.json\b/i.test(normalized) ||
    /\bagy-session-[a-zA-Z0-9_-]+\.json\b/i.test(normalized) ||
    isProtectedBrainSubpath(normalized) ||
    isProtectedBenchmarkPath(normalized)
  );
}

const PROTECTED_CREDENTIAL_OR_AGY_PATH_RE = [
  /(?:^|\/)\.(?:ssh|gnupg|aws|kube|azure)(?:\/|$)/i,
  /(?:^|\/)\.config\/(?:gh|gcloud)(?:\/|$)/i,
  /^\/(?:private\/)?etc\/(?:shadow|gshadow|master\.passwd)(?:\/|$)/,
  /\/\.gemini\/config(?:\/|$)/i,
  /\/\.gemini\/antigravity(?:-cli|-ide)?\/(?:conversations|annotations|chapter_titles|bin|mcp)(?:\/|$)/i,
  /\/\.gemini\/antigravity(?:-cli|-ide)?\/[^/]*conversation_summaries\.db/i
];

export function isProtectedVisualTargetPath(targetPath, { cwd = "", includeStateDir = true, includeUserExportDir = true } = {}) {
  if (!targetPath || typeof targetPath !== "string") return false;
  const rawNorm = targetPath.replace(/\\/g, "/");
  const canon = resolveRealOrAncestorPath(targetPath, { cwd });
  const canonNorm = canon.replace(/\\/g, "/");
  if (isProtectedInternalOutPath(targetPath) || isProtectedInternalOutPath(canon)) return true;
  if (PROTECTED_CREDENTIAL_OR_AGY_PATH_RE.some((re) => re.test(rawNorm) || re.test(canonNorm))) return true;
  if (includeStateDir && isContainedInDir(canon, getStateDir())) return true;
  if (includeUserExportDir && isContainedInDir(canon, getUserExportFixedDir())) return true;
  return false;
}

function getProtectedOutRoots({ includeUserExport = true } = {}) {
  const home = getProfileHomeDir();
  return [
    getStateDir(),
    path.join(home, ".gemini", "config"),
    ...(includeUserExport ? [getUserExportFixedDir(home)] : []),
    path.join(home, ".gemini", "antigravity", "bin"),
    path.join(home, ".gemini", "antigravity", "mcp"),
    path.join(home, ".gemini", "antigravity-cli", "bin"),
    path.join(home, ".gemini", "antigravity-cli", "mcp"),
    path.join(home, ".gemini", "antigravity-ide", "bin"),
    path.join(home, ".gemini", "antigravity-ide", "mcp")
  ].map((p) => resolveRealOrAncestorPath(p));
}

export function validateSafeExportOutPath(outArg, { cwd = "" } = {}) {
  if (outArg === undefined) return undefined;
  const trimmed = String(outArg).trim();
  if (!trimmed || trimmed.includes("\0")) throw new Error(`Invalid --out path '${outArg}'.`);
  if (hasUncOrDevicePrefix(trimmed)) {
    throw new Error(`Invalid --out path '${outArg}': UNC and device paths are prohibited.`);
  }
  if (trimmed.split(/[\\/]/).includes("..")) {
    throw new Error(`Invalid --out path '${outArg}': '..' traversal is prohibited.`);
  }
  if (!/\.(?:md|json|txt)$/i.test(trimmed)) {
    throw new Error(`Invalid --out path '${outArg}': must end with .md, .json, or .txt.`);
  }
  const abs = cwd ? path.resolve(cwd, trimmed) : path.resolve(trimmed);
  if (hasUncOrDevicePrefix(abs)) {
    throw new Error(`Invalid --out path '${outArg}': UNC and device paths are prohibited.`);
  }
  if (isProtectedInternalOutPath(abs)) {
    throw new Error(`Refusing '--out' inside protected internal, governance, or benchmark directory: '${abs}'.`);
  }

  let absLst = null;
  try { absLst = fs.lstatSync(abs); } catch {}
  if (absLst && (absLst.isSymbolicLink() || !absLst.isFile())) {
    throw new Error(`Invalid --out path '${abs}': refusing symlink or non-regular file.`);
  }

  const resolvedTarget = resolveRealOrAncestorPath(abs);
  if (hasUncOrDevicePrefix(resolvedTarget) || isProtectedInternalOutPath(resolvedTarget)) {
    throw new Error(`Refusing '--out' inside protected internal, governance, or benchmark directory: '${resolvedTarget}'.`);
  }
  for (const pr of getProtectedOutRoots()) {
    if (pr && isContainedInDir(resolvedTarget, pr)) {
      throw new Error(`Refusing '--out' inside protected governance, state, or user-export directory: '${resolvedTarget}'.`);
    }
  }
  return abs;
}

const PROTECTED_POSIX_ROOT_RE =
  /(?:^|\/)(?:\.(?:ssh|gnupg|aws|kube)|\.gemini\/(?:config|antigravity(?:-cli|-ide)?\/(?:bin|mcp|brain))|\.local\/state\/agy-context-saver|AppData\/Local\/agy-context-saver)(?:\/|$)/i;
const isProtectedExportDirPath = (p) =>
  Boolean(p && typeof p === "string" && (isProtectedInternalOutPath(p) || PROTECTED_POSIX_ROOT_RE.test(p.replace(/\\/g, "/"))));

const normExportDirPath = (p, platform) => {
  const s = stripTrailingSlashes(normalizeWinDevicePath(p || ""));
  return (platform === "win32" || platform === "darwin") ? s.toLowerCase() : s;
};

function assertExistingNonSymlinkDir(targetPath, requireExisting = false, { failOnStatError = requireExisting } = {}) {
  let lst = null;
  try { lst = fs.lstatSync(targetPath, { throwIfNoEntry: false }); }
  catch (err) {
    if (err?.code !== "ENOENT" && failOnStatError) throw new Error(`Invalid --user-export path '${targetPath}': unable to inspect directory (${err.code || err.message}).`);
  }
  if (!lst) {
    if (requireExisting) throw new Error(`Invalid --user-export path '${targetPath}': directory does not exist.`);
    return;
  }
  if (lst.isSymbolicLink() || !lst.isDirectory()) throw new Error(`Invalid --user-export path '${targetPath}': refusing symlink or non-directory.`);
}

export const getUserExportFixedDir = (profileHome = getProfileHomeDir()) => path.join(profileHome, ".gemini", "transcripts");

export function resolveUserExportOutDir(outDirArg, {
  cwd = "", requireFixed = false, allowMissingFixed = false, platform = os.platform(),
  wslDistro = process.env.WSL_DISTRO_NAME || "", profileHome = getProfileHomeDir()
} = {}) {
  const opts = { cwd, platform, wslDistro, profileHome, requireExisting: true, failOnStatError: true };
  const isNative = platform === os.platform();
  const canonical = (p) => (isNative ? resolveRealOrAncestorPath(p) : p);
  if (!requireFixed && outDirArg != null) {
    if (!allowMissingFixed) return validateSafeExportOutDir(outDirArg, opts);
    const cand = validateSafeExportOutDir(outDirArg, { ...opts, requireExisting: false });
    if (normExportDirPath(canonical(cand), platform) !== normExportDirPath(canonical(getUserExportFixedDir(profileHome)), platform)) {
      return validateSafeExportOutDir(outDirArg, opts);
    }
  }
  const fixed = validateSafeExportOutDir(getUserExportFixedDir(profileHome), { ...opts, cwd: "", requireExisting: !allowMissingFixed });
  if (isNative) {
    let home;
    try { home = fs.realpathSync.native(profileHome); }
    catch (err) { throw new Error(`Invalid profile home '${profileHome}': unable to inspect directory (${err.code || err.message}).`); }
    const parent = path.dirname(fixed);
    assertExistingNonSymlinkDir(parent, true, { failOnStatError: true });
    if (normExportDirPath(fs.realpathSync.native(parent), platform) !== normExportDirPath(path.join(home, ".gemini"), platform)) {
      throw new Error(`Invalid fixed export parent '${parent}': refusing redirected profile directory.`);
    }
    let st = null;
    try { st = fs.lstatSync(fixed, { throwIfNoEntry: false }); }
    catch (err) {
      if (err?.code !== "ENOENT") throw new Error(`Invalid fixed export directory '${fixed}': unable to inspect directory (${err.code || err.message}).`);
    }
    if (st && process.platform !== "win32" && (st.mode & 0o002)) {
      throw new Error(`Invalid fixed export directory '${fixed}': directory is world-writable (run 'chmod 700 "${fixed}"').`);
    }
  }
  if (outDirArg == null) return fixed;
  const cand = validateSafeExportOutDir(outDirArg, { ...opts, requireExisting: !allowMissingFixed });
  const a = normExportDirPath(canonical(cand), platform), b = normExportDirPath(canonical(fixed), platform);
  if (!a || !b || a !== b) throw new Error(`Refusing '--user-export' to '${cand}': in-session exports are locked to '${fixed}'.`);
  return fixed;
}

export function ensureFixedUserExportDir(outDirArg, {
  requireFixed = false, cwd = "", platform = os.platform(),
  wslDistro = process.env.WSL_DISTRO_NAME || "", profileHome = getProfileHomeDir()
} = {}) {
  const opts = { requireFixed, cwd, platform, wslDistro, profileHome };
  const dir = resolveUserExportOutDir(outDirArg, { ...opts, allowMissingFixed: true });
  if (!requireFixed && outDirArg != null && normExportDirPath(dir, platform) !== normExportDirPath(getUserExportFixedDir(profileHome), platform)) return dir;
  try { fs.mkdirSync(dir, { mode: 0o700 }); }
  catch (err) { if (err.code !== "EEXIST") throw err; }
  return resolveUserExportOutDir(outDirArg, opts);
}

const getProtectedExportDirRoots = () => [...getProtectedOutRoots({ includeUserExport: false }), ...getBrainDirs().map((d) => resolveRealOrAncestorPath(d))];

const isWslContainedInProtectedRoots = (wslTarget) => getProtectedExportDirRoots().some((pr) => {
  const prWsl = parseWslUncPath(pr);
  if (!prWsl || prWsl.distro.toLowerCase() !== wslTarget.distro.toLowerCase()) return false;
  const rel = path.posix.relative(prWsl.posixPath, wslTarget.posixPath);
  return rel === "" || (!isRelParentEscape(rel) && !path.posix.isAbsolute(rel));
});

export function validateSafeExportOutDir(outDirArg, {
  cwd = "", platform = os.platform(), wslDistro = process.env.WSL_DISTRO_NAME || "",
  profileHome = getProfileHomeDir(), requireExisting = false, failOnStatError = requireExisting
} = {}) {
  if (outDirArg === undefined) return undefined;
  const trimmed = String(outDirArg).trim();
  if (!trimmed || trimmed.includes("\0")) throw new Error(`Invalid --user-export path '${outDirArg}'.`);
  if (trimmed.split(/[\\/]/).includes("..")) throw new Error(`Invalid --user-export path '${outDirArg}': '..' traversal is prohibited.`);

  let effectiveInput = expandUserExportTilde(trimmed, { profileHome, platform });
  const isNativePlatform = platform === os.platform();
  const wsl = parseWslUncPath(effectiveInput);
  const rawCheck = wsl ? wsl.posixPath : trimmed;
  const normS = (p) => stripTrailingSlashes(String(p || "").replace(/\\/g, "/"));
  const isCI = platform === "win32" || platform === "darwin";
  const sn = normS(rawCheck), snC = isCI ? sn.toLowerCase() : sn;
  const homeHit = [profileHome, isNativePlatform && realOrNull(profileHome)].filter(Boolean)
    .flatMap((h) => { const w = parseWslUncPath(h); return w ? [normS(h), w.posixPath] : [normS(h)]; })
    .find((h) => h && snC.startsWith(isCI ? h.toLowerCase() : h) && (sn.length === h.length || sn[h.length] === "/"));
  if (/\$|%[^%\s/\\]+%/.test(homeHit ? sn.slice(homeHit.length) : rawCheck)) {
    throw new Error(`Invalid --user-export path '${outDirArg}': shell environment variables are not expanded.`);
  }
  if (wsl) {
    const assertSafeWsl = (w, label) => {
      if (!w || w.posixPath === "/") throw new Error(`Refusing '--user-export' at WSL distribution root: '${label}'.`);
      if (isProtectedExportDirPath(w.posixPath) || isWslContainedInProtectedRoots(w)) {
        throw new Error(`Refusing '--user-export' inside protected internal, governance, or benchmark directory: '${label}'.`);
      }
    };
    assertSafeWsl(wsl, outDirArg);
    if (platform === "win32") {
      if (isNativePlatform) {
        assertExistingNonSymlinkDir(wsl.winPath, requireExisting, { failOnStatError });
        const resolvedWin = resolveRealOrAncestorPath(wsl.winPath);
        assertSafeWsl(parseWslUncPath(resolvedWin), resolvedWin);
      }
      return wsl.winPath;
    }
    if (wslDistro && wslDistro.trim().toLowerCase() === wsl.distro.toLowerCase()) effectiveInput = wsl.posixPath;
    else throw new Error(`Invalid --user-export path '${outDirArg}': WSL UNC path targets distro '${wsl.distro}', which is not reachable from this environment. Pass a local path (for example '${wsl.posixPath}').`);
  }

  if (hasUncOrDevicePrefix(effectiveInput) || /^\\/.test(effectiveInput)) {
    throw new Error(`Invalid --user-export path '${outDirArg}': UNC, device, and leading-backslash paths are prohibited.`);
  }
  if (platform !== "win32" && /^[A-Za-z]:[\\/]/.test(effectiveInput)) {
    throw new Error(`Invalid --user-export path '${outDirArg}': Windows drive paths are not reachable from this environment. Pass a local path (for example '/mnt/${effectiveInput[0].toLowerCase()}${effectiveInput.slice(2).replace(/\\/g, "/")}').`);
  }

  const pathApi = platform === "win32" ? path.win32 : path.posix;
  const abs = cwd ? pathApi.resolve(cwd, effectiveInput) : pathApi.resolve(effectiveInput);
  if (hasUncOrDevicePrefix(abs)) throw new Error(`Invalid --user-export path '${outDirArg}': UNC and device paths are prohibited.`);
  if (abs === pathApi.parse(abs).root) throw new Error(`Refusing '--user-export' at filesystem root: '${outDirArg}'.`);
  if (platform === "win32" && abs.split(/[\\/]/).some((seg) => /[. ]$/.test(seg))) {
    throw new Error(`Invalid --user-export path '${outDirArg}': trailing dots or spaces in Windows path segments are prohibited.`);
  }
  if (isProtectedExportDirPath(abs)) throw new Error(`Refusing '--user-export' inside protected internal, governance, or benchmark directory: '${abs}'.`);
  if (!isNativePlatform) return abs;

  assertExistingNonSymlinkDir(abs, requireExisting, { failOnStatError });
  const resolvedTarget = resolveRealOrAncestorPath(abs);
  if (hasUncOrDevicePrefix(resolvedTarget) || isProtectedExportDirPath(resolvedTarget) || getProtectedExportDirRoots().some((pr) => pr && isContainedInDir(resolvedTarget, pr))) {
    throw new Error(`Refusing '--user-export' inside protected internal, governance, state, brain, or benchmark directory: '${resolvedTarget}'.`);
  }
  return abs;
}

export function isProtectedExportOutPath(outPath, resolvedOut, { cwd = "" } = {}) {
  const effectiveOut = resolvedOut || (cwd ? path.resolve(cwd, String(outPath || "")) : path.resolve(String(outPath || "")));
  const cleanTarget = normalizeWinDevicePath(effectiveOut);
  if (
    hasUncOrDevicePrefix(outPath) ||
    hasUncOrDevicePrefix(cleanTarget) ||
    /^\\/.test(String(outPath || "").trim()) ||
    /(?:^|[\\/])\.git(?:[\\/]|$)/i.test(String(outPath || "")) ||
    /(?:^|[\\/])\.git(?:[\\/]|$)/i.test(effectiveOut)
  ) {
    return true;
  }
  try {
    const lst = fs.lstatSync(effectiveOut);
    if (lst.isSymbolicLink() || !lst.isFile()) return true;
  } catch {}

  const realTarget = resolveRealOrAncestorPath(effectiveOut, { cwd });
  if (!realTarget || hasUncOrDevicePrefix(realTarget) || isProtectedInternalOutPath(realTarget)) {
    return true;
  }
  return getProtectedOutRoots().some((pr) => pr && isContainedInDir(realTarget, pr));
}

export function isSafeSelfOnlyOutPath(outPath, resolvedOut, convId, { cwd = "", allowEqual = false, activeTranscriptPath = "" } = {}) {
  if (!convId || convId === "global") return false;
  const effectiveOut = resolvedOut || (cwd ? path.resolve(cwd, String(outPath || "")) : path.resolve(String(outPath || "")));
  const realTarget = resolveRealOrAncestorPath(effectiveOut, { cwd });
  if (!realTarget || hasUncOrDevicePrefix(outPath) || hasUncOrDevicePrefix(realTarget)) return false;

  const baseDir = cwd ? path.resolve(cwd) : process.cwd();
  const wsScratch = resolveRealOrAncestorPath(path.join(baseDir, "scratch"));
  if (isContainedInDir(realTarget, wsScratch, { allowEqual })) return true;

  for (const brainDir of getBrainDirs({ activeTranscriptPath })) {
    const ownScratch = resolveRealOrAncestorPath(path.join(brainDir, String(convId), "scratch"));
    if (isContainedInDir(realTarget, ownScratch, { allowEqual })) return true;
  }
  return false;
}

const MAX_BRAIN_CHUNKS = 10000;
export function resolveBrainChunkLogs(logsDir, brainDir, expectedSessionDir, { preferFull = true } = {}) {
  const inspectDir = (p, label, roots) => {
    let lst = null;
    try { lst = fs.lstatSync(p, { throwIfNoEntry: false }); }
    catch (err) { return { error: `Unable to inspect ${label} '${p}': ${err.code || err.message}` }; }
    if (!lst) return null;
    if (lst.isSymbolicLink() || !lst.isDirectory()) return { error: `Invalid ${label} '${p}': refusing symlink or non-directory.` };
    const real = realOrNull(p);
    if (!real || roots.some((r) => !isContainedInDir(real, r))) return { error: `Security containment error: ${label} '${p}' escapes conversation directory.` };
    return { real };
  };
  const root = inspectDir(path.join(logsDir, "chunks"), "transcript chunk directory", [brainDir, expectedSessionDir]);
  if (!root || root.error) return root;
  for (const sub of preferFull ? ["transcript_full", "transcript", "."] : ["transcript", "transcript_full", "."]) {
    const subRes = sub === "." ? { real: root.real } : inspectDir(path.join(root.real, sub), "transcript chunk subdirectory", [root.real]);
    if (!subRes) continue;
    if (subRes.error) return subRes;
    let names;
    try { names = fs.readdirSync(subRes.real).filter((f) => f.toLowerCase().endsWith(".jsonl")); }
    catch (err) { return { error: `Unable to read chunk subdirectory '${subRes.real}': ${err.code || err.message}` }; }
    if (!names.length) continue;
    if (names.length > MAX_BRAIN_CHUNKS) return { error: `Chunk directory '${subRes.real}' exceeds ${MAX_BRAIN_CHUNKS} chunk file limit.` };
    names.sort((a, b) => a.localeCompare(b, "en", { numeric: true, sensitivity: "base" }));
    const chunkFiles = []; let mtimeMs = 0;
    for (const name of names) {
      const cand = path.join(subRes.real, name);
      let lst; try { lst = fs.lstatSync(cand); } catch (err) { return { error: `Unable to inspect chunk file '${cand}': ${err.code || err.message}` }; }
      if (lst.isSymbolicLink() || !lst.isFile()) return { error: `Invalid transcript chunk file '${cand}': refusing symlink or non-regular file.` };
      const rf = realOrNull(cand);
      if (!rf || !isContainedInDir(rf, subRes.real) || !isContainedInDir(rf, brainDir)) return { error: `Security containment error: chunk file '${cand}' escapes conversation directory.` };
      chunkFiles.push(rf);
      if (lst.mtimeMs > mtimeMs) mtimeMs = lst.mtimeMs;
    }
    return { chunkDir: subRes.real, chunkFiles, fromCompact: sub === "transcript", mtimeMs };
  }
  return null;
}
