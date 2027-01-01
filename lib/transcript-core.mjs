/**
 * Agy-Context-Saver: Hardened Streaming Transcript & Health Engine (v2.3.0)
 *
 * Zero-dependency ESM core powering the `bin/agy-context.mjs` CLI.
 */

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { findExistingRtk } from "../scripts/provision-rtk.mjs";
import { getCanonicalStateDir, getStateDir } from "../scripts/state-dir.mjs";
import {
  getProfileHomeDir,
  getBrainDir,
  getBrainDirs,
  isContainedInDir,
  isContainedInAnyBrainDir,
  extractConvId,
  realOrNull,
  resolveRealOrAncestorPath,
  openRegularFile,
  scanFileLinesSync,
  publishNewExportFile,
  resolveBrainChunkLogs,
  resolveUserExportOutDir,
  ensureFixedUserExportDir,
  stripTrailingSlashes
} from "./path-guards.mjs";
import {
  ACTIVE_SWARM_WINDOW_MS,
  readStateJson,
  recordTranscriptHookGrant,
  canonicalizeTranscriptSubcommand,
  resolveCallerEnvId,
  consumeTranscriptAccessGrant,
  verifyTranscriptCoreAccess,
  scanRecentLaunchRestrictions,
  formatTranscriptAccessStatus,
  manageTranscriptAccessPolicy,
  inspectTranscriptLineageFromFile,
  inspectConvLineageFromDisk,
  isSafeSessionId,
  isTopLevelUnrestrictedSession,
  evaluateCallerTranscriptAccessFromLineage,
  validateAnalyzeJqExpression,
  computeAnalyzeRequestDigest, computeUserExportRequestDigest, planUserExportFiles,
  claimAnalyzeGrant
} from "./access-policy.mjs";
import {
  getRequiredBackoffSeconds,
  getRequiredSubagentBackoffSeconds,
  extractTaskBackoffKey,
  hasValidTaskTimerCondition,
  hasValidSubagentTimerCondition,
  isTaskPollSchedule,
  isRemoteCiPollSchedule,
  extractRemoteCiBackoffKey,
  isSwarmPollSchedule,
  isSubagentPollSchedule,
  classifyScheduleCall,
  stepBackoffState
} from "./backoff.mjs";

export {
  getProfileHomeDir,
  getBrainDir,
  getBrainDirs,
  extractConvId,
  ACTIVE_SWARM_WINDOW_MS,
  recordTranscriptHookGrant,
  consumeTranscriptAccessGrant,
  verifyTranscriptCoreAccess,
  scanRecentLaunchRestrictions,
  formatTranscriptAccessStatus,
  manageTranscriptAccessPolicy,
  inspectTranscriptLineageFromFile,
  getRequiredBackoffSeconds,
  getRequiredSubagentBackoffSeconds,
  extractTaskBackoffKey,
  hasValidTaskTimerCondition,
  hasValidSubagentTimerCondition,
  isTaskPollSchedule,
  isRemoteCiPollSchedule,
  extractRemoteCiBackoffKey,
  isSwarmPollSchedule,
  isSubagentPollSchedule,
  classifyScheduleCall
};

const MAX_LINE_CHARS = 1000;
const MAX_TURN_CHARS = 6000;
const MAX_OUTPUT_CHARS = 45000;
export const MAX_FIELD_CHARS = 45000;
export const INLINE_SAFE_CHARS = 9200;
export const MAX_DEEP_OUTPUT_CHARS = 512 * 1024;
export const MAX_BOUNDED_READ_STEPS = 200;
const MAX_HEALTH_LINES = 100000;

function utf8ByteLength(str) {
  return Buffer.byteLength(String(str ?? ""), "utf8");
}

export function utf8SliceToBytes(str, maxBytes) {
  const s = String(str ?? "");
  if (maxBytes <= 0) return "";
  if (Buffer.byteLength(s, "utf8") <= maxBytes) return s;
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (Buffer.byteLength(s.slice(0, mid), "utf8") <= maxBytes) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  // Avoid cutting inside a UTF-16 surrogate pair
  if (lo > 0 && lo < s.length) {
    const code = s.charCodeAt(lo - 1);
    if (code >= 0xd800 && code <= 0xdbff) {
      lo--;
    }
  }
  return s.slice(0, lo);
}

/**
 * Fixed-capacity O(1) circular ring buffer (`ring`, `head`, `count`)
 * eliminating O(n) `Array.shift()` overhead during large transcript streams.
 */
export class CircularRingBuffer {
  constructor(capacity) {
    this.cap = Math.max(1, Math.floor(Number(capacity) || 1));
    this.ring = new Array(this.cap);
    this.head = 0;
    this.count = 0;
  }

  push(item) {
    this.ring[this.head] = item;
    this.head = (this.head + 1) % this.cap;
    if (this.count < this.cap) {
      this.count++;
    }
  }

  toArray() {
    if (this.count === 0) return [];
    const out = new Array(this.count);
    const start = this.count < this.cap ? 0 : this.head;
    for (let i = 0; i < this.count; i++) {
      out[i] = this.ring[(start + i) % this.cap];
    }
    return out;
  }
}

function siblingModePath(filePath, mode) {
  const isFull = mode === "full";
  if (isFull && filePath.endsWith("transcript.jsonl")) {
    const fullCandidate = filePath.replace(/transcript\.jsonl$/, "transcript_full.jsonl");
    if (fs.existsSync(fullCandidate)) return fullCandidate;
  }
  if (!isFull && filePath.endsWith("transcript_full.jsonl")) {
    const compactCandidate = filePath.replace(/transcript_full\.jsonl$/, "transcript.jsonl");
    if (fs.existsSync(compactCandidate)) return compactCandidate;
  }
  return filePath;
}

function resolveFullSiblingPath(filePath) {
  if (!filePath) return null;
  if (filePath.endsWith("transcript_full.jsonl")) return filePath;
  const verifiedParentDir = path.dirname(realOrNull(filePath) || filePath);
  const rawSibling = filePath.replace(/transcript\.jsonl$/, "transcript_full.jsonl");
  if (rawSibling === filePath || !fs.existsSync(rawSibling)) return null;
  const realSibling = realOrNull(rawSibling);
  try {
    if (realSibling && fs.statSync(realSibling).isFile() && isContainedInDir(realSibling, verifiedParentDir)) {
      return realSibling;
    }
  } catch {}
  return null;
}

async function visitFullSteps(filePath, wanted, visit) {
  if (!filePath || !wanted || wanted.size === 0) return;
  const isCountMap = wanted instanceof Map;
  const occCounts = new Map();
  let stream;
  let lines;
  try {
    stream = fs.createReadStream(filePath, { encoding: "utf-8" });
    lines = readline.createInterface({ input: stream, crlfDelay: Infinity });
    for await (const line of lines) {
      if (!line.trim()) continue;
      let item;
      try {
        item = JSON.parse(line);
      } catch {
        continue;
      }
      const sIdx = item.step_index;
      if (isCountMap) {
        const rem = wanted.get(sIdx);
        if (!rem) continue;
        const occ = occCounts.get(sIdx) || 0;
        occCounts.set(sIdx, occ + 1);
        if (rem <= 1) wanted.delete(sIdx);
        else wanted.set(sIdx, rem - 1);
        visit(item, occ);
      } else {
        if (!wanted.delete(sIdx)) continue;
        visit(item, 0);
      }
      if (wanted.size === 0) break;
    }
  } catch {} finally {
    if (lines) lines.close();
    if (stream) stream.destroy();
  }
}

function clampRenderedBlocksToBudget(items, {
  direction = "backward",
  headerBytes = 0,
  effectiveBudget,
  sepBytes = 7,
  countFirstSep = false,
  overflowReserve = 48,
  overflowSuffix = "\n... [Block truncated to inline ceiling]",
  render
}) {
  const blocks = [];
  const displayed = [];
  let currentBytes = headerBytes;
  let clamped = false;
  const forward = direction === "forward";
  for (let i = forward ? 0 : items.length - 1; forward ? i < items.length : i >= 0; i += forward ? 1 : -1) {
    const rendered = render(items[i], i);
    const block = typeof rendered === "string" ? rendered : rendered.block;
    const entry = typeof rendered === "string" ? items[i] : rendered.item;
    const extraSep = (countFirstSep || blocks.length > 0) ? sepBytes : 0;
    const blockBytes = utf8ByteLength(block);
    if (currentBytes + extraSep + blockBytes > effectiveBudget) {
      if (blocks.length === 0) {
        const suffix = typeof overflowSuffix === "function" ? overflowSuffix(entry) : overflowSuffix;
        const reserve = Math.max(overflowReserve, utf8ByteLength(suffix));
        const avail = Math.max(40, effectiveBudget - headerBytes - reserve);
        const truncated = `${utf8SliceToBytes(block, avail)}${suffix}`;
        if (forward) {
          blocks.push(truncated);
          displayed.push(entry);
        } else {
          blocks.unshift(truncated);
          displayed.unshift(entry);
        }
      }
      clamped = true;
      break;
    }
    if (forward) {
      blocks.push(block);
      displayed.push(entry);
    } else {
      blocks.unshift(block);
      displayed.unshift(entry);
    }
    currentBytes += extraSep + blockBytes;
  }
  return { blocks, displayed, clamped };
}

/**
 * Counts non-empty JSONL lines in a transcript file without JSON.parse overhead.
 */
function countTranscriptStepsFast(filePath) {
  if (!filePath) return 0;
  const CHUNK_SIZE = 65536;
  const buf = Buffer.allocUnsafe(CHUNK_SIZE);
  let count = 0;
  let lineHasNonWs = false;
  let fd;
  try {
    const opened = openRegularFile(filePath, { expectedPath: filePath });
    if (!opened) return 0;
    fd = opened.fd;
    while (true) {
      const bytesRead = fs.readSync(fd, buf, 0, CHUNK_SIZE, null);
      if (bytesRead <= 0) break;
      for (let i = 0; i < bytesRead; i++) {
        const byte = buf[i];
        if (byte === 10) {
          if (lineHasNonWs) {
            count++;
            lineHasNonWs = false;
          }
        } else if (byte !== 13 && byte !== 32 && byte !== 9) {
          lineHasNonWs = true;
        }
      }
    }
    if (lineHasNonWs) count++;
  } catch {
    return 0;
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch {}
    }
  }
  return count;
}

const VALID_LIST_KINDS = new Set(["top-level", "subagent", "swarm", "all"]);
const STEP_INDEX_HEAD_RE = /"step_index"\s*:\s*(-?\d+)/;
const PLAIN_LITERAL_RE = /^[A-Za-z0-9_ -]+$/;

function createStepRangeTracker({ trackUnique = false } = {}) {
  let min = Infinity, max = -Infinity, count = 0;
  const seen = trackUnique ? new Set() : null;
  return {
    observe(stepIdx) {
      if (!Number.isInteger(stepIdx)) return;
      count++;
      seen?.add(stepIdx);
      if (stepIdx < min) min = stepIdx;
      if (stepIdx > max) max = stepIdx;
    },
    summary() {
      const hasRange = Number.isFinite(min);
      const unique = seen ? seen.size : count;
      return {
        hasRange,
        min: hasRange ? min : null,
        max: hasRange ? max : null,
        gapCount: hasRange && seen ? Math.max(0, (max - min + 1) - unique) : 0,
        duplicateCount: seen ? Math.max(0, count - unique) : 0
      };
    }
  };
}

const SECRET_ARG_KEY_RE = /(?:pass(?:word|wd|phrase)?|secret|api[_-]?key|private[_-]?key|auth(?:orization|[_-]?token|[_-]?key|[_-]?header)|^auth$|credential|bearer|[_-]?token$)/i;
const TRUNCATED_FIELDS_NONEMPTY_RE = /"truncated_fields"\s*:\s*\[\s*"/;

function redactListToolArgValue(val, key = "", depth = 0) {
  if (key && SECRET_ARG_KEY_RE.test(key) && val !== null && val !== undefined && val !== "") return "[REDACTED]";
  if (typeof val === "string") return redactUserExportSecrets(val);
  if (depth >= 2 || !val || typeof val !== "object") return val;
  if (Array.isArray(val)) return val.map((v) => redactListToolArgValue(v, "", depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(val)) out[k] = redactListToolArgValue(v, k, depth + 1);
  return out;
}

function formatListPreview(item, { maxChars = 96, queryRegex = null, stripSwarmPrefix = false, fallbackToTools = false } = {}) {
  const raw = typeof item?.content === "string" ? item.content : "";
  let flat = "";
  if (raw.trim()) {
    const typeUpper = String(item?.type || "").toUpperCase();
    let text = raw;
    if (typeUpper === "USER_INPUT") text = stripUserExportXmlWrappers(raw);
    else if (typeUpper === "SYSTEM_MESSAGE") {
      text = stripSystemMessageWrappers(raw).replace(/^\[Message\][^\n]*?\bcontent=/i, "");
      if (stripSwarmPrefix) text = text.replace(/^Your assignment \(recorded on the board as #\d+ for @[a-zA-Z0-9_-]+\):\s*/i, "");
    }
    flat = redactUserExportSecrets(text).replace(/\s+/g, " ").trim();
  }
  const hasTools = fallbackToTools && Array.isArray(item?.tool_calls) && item.tool_calls.length > 0;
  const formatTools = () => {
    const safeTools = item.tool_calls.map((tc) => {
      const rawArgs = tc?.args || tc?.arguments;
      if (!rawArgs || typeof rawArgs !== "object" || Array.isArray(rawArgs)) return tc;
      const safeArgs = redactListToolArgValue(rawArgs);
      return { ...tc, ...(tc.args ? { args: safeArgs } : { arguments: safeArgs }) };
    });
    return `[tools: ${formatCompactToolList(safeTools, { fullArgs: false, collapseDuplicates: true, maxTotalChars: maxChars, matchRegex: queryRegex })}]`;
  };
  if (flat) {
    if (queryRegex) {
      const span = queryRegex.test(flat, MATCH_SPAN);
      if (span) return flat.length <= maxChars ? flat : centerAroundSpan(flat, span, maxChars);
      if (hasTools) return formatTools();
    }
    return flat.length <= maxChars ? flat : `${utf8SliceToBytes(flat, Math.max(24, maxChars - 3)).trimEnd()}...`;
  }
  return hasTools ? formatTools() : "";
}

function readOpeningStepFromFullSync(compactFilePath, targetStepIndex) {
  const fullPath = resolveFullSiblingPath(compactFilePath);
  if (!fullPath || fullPath === compactFilePath) return null;
  const hasTarget = Number.isInteger(targetStepIndex) && targetStepIndex >= 0;
  let found = null;
  scanFileLinesSync(fullPath, (rawLine) => {
    try {
      const item = JSON.parse(rawLine.trim());
      if (!item || typeof item !== "object" || Array.isArray(item)) return false;
      if (hasTarget) {
        if (item.step_index === targetStepIndex) { found = item; return true; }
      } else if (!found || (found.type === "CHECKPOINT" && item.type !== "CHECKPOINT")) {
        found = item;
        if (item.type !== "CHECKPOINT") return true;
      }
    } catch {}
    return false;
  }, { chunkSize: 65536, maxBytes: 8 * 1024 * 1024, maxLineBytes: 16 * 1024 * 1024, maxLines: hasTarget ? Math.min(4096, Math.max(64, targetStepIndex + 64)) : 48 });
  return found;
}

function searchTranscriptFileSync(filePath, queryRegex, { openingOnly = false, openingRecord = null, isPlainLiteral = false } = {}) {
  if (!queryRegex) return { matched: true };
  const isCompactFile = !filePath.endsWith("transcript_full.jsonl");
  const buildHit = (rec, matchedIn, fallbackStep, fallbackToTools = false) => ({
    matched: true,
    matchedIn,
    matchStep: Number.isInteger(rec.step_index) ? rec.step_index : fallbackStep,
    matchRole: normalizeRoleLabel(rec),
    matchPreview: formatListPreview(rec, { maxChars: 110, queryRegex, fallbackToTools })
  });
  let openingHydrated = false;
  const matchOpening = (rec) => {
    if (!rec || typeof rec.content !== "string") return null;
    const searchable = String(rec.type || "").toUpperCase() === "USER_INPUT" ? stripUserExportXmlWrappers(rec.content) : rec.content;
    return queryRegex.test(searchable) ? buildHit(rec, "opening", rec.step_index) : null;
  };
  if (openingRecord && typeof openingRecord.content === "string") {
    const directHit = matchOpening(openingRecord);
    if (directHit) return directHit;
    if (isCompactFile && openingRecord.contentTruncated) {
      const hydrated = readOpeningStepFromFullSync(filePath, openingRecord.step_index);
      if (hydrated) openingHydrated = true;
      const hydratedHit = matchOpening(hydrated);
      if (hydratedHit) return hydratedHit;
      if (openingOnly) return { matched: false, ...(hydrated ? {} : { hadTruncatedCompact: true }) };
    } else if (openingOnly) {
      return { matched: false };
    }
  }

  let matchHit = null, malformedLines = 0, hadTruncatedCompact = false;
  const scan = scanFileLinesSync(filePath, (rawLine, lineIndex) => {
    const trimmed = rawLine.trim();
    if (isCompactFile && TRUNCATED_FIELDS_NONEMPTY_RE.test(trimmed)) {
      const isHydratedOpening = openingHydrated && (
        (Number.isInteger(openingRecord?.step_index) && Number(STEP_INDEX_HEAD_RE.exec(trimmed)?.[1]) === openingRecord.step_index) ||
        (!Number.isInteger(openingRecord?.step_index) && lineIndex === 0)
      );
      if (!isHydratedOpening) hadTruncatedCompact = true;
    }
    if (isPlainLiteral && !queryRegex.test(trimmed)) {
      // shortcut (D-12): O(1) outer-brace check skips JSON.parse on non-matching literal lines
      if (trimmed.charCodeAt(0) !== 123 || trimmed.charCodeAt(trimmed.length - 1) !== 125) malformedLines++;
      return false;
    }
    let item;
    try { item = JSON.parse(trimmed); } catch {}
    if (!item || typeof item !== "object" || Array.isArray(item)) { malformedLines++; return false; }
    if (!itemMatchesQuery(item, queryRegex, { includeThinking: false })) return false;
    matchHit = buildHit(item, lineIndex === 0 ? "opening" : "body", lineIndex, true);
    return true;
  }, { chunkSize: 65536, maxLineBytes: 16 * 1024 * 1024, maxLines: openingOnly ? 1 : Infinity });

  if (matchHit) return malformedLines > 0 ? { ...matchHit, malformedLines } : matchHit;
  if (scan.unreadable) return { matched: false, unreadable: true };
  if (scan.hitLineCap) malformedLines++;
  return {
    matched: false,
    ...(malformedLines > 0 ? { malformedLines } : {}),
    ...(hadTruncatedCompact ? { hadTruncatedCompact: true } : {})
  };
}

function discoverBrainTranscriptEntries(brainDirs, { allowChunks = false } = {}) {
  const byId = new Map();
  let unreadableDirCount = 0;
  let unreadableStatCount = 0;
  for (const dir of brainDirs) {
    if (!dir || !fs.existsSync(dir)) continue;
    const brainRootName = path.basename(path.dirname(dir)) || dir;
    let dirEntries = [];
    try {
      dirEntries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      unreadableDirCount++;
      continue;
    }
    for (const d of dirEntries) {
      if (!d.isDirectory() || d.isSymbolicLink()) continue;
      const convDir = path.join(dir, d.name);
      const logsDir = path.join(convDir, ".system_generated", "logs");
      const compactFile = path.join(logsDir, "transcript.jsonl");
      const fullFile = path.join(logsDir, "transcript_full.jsonl");
      const targetFile = fs.existsSync(compactFile) ? compactFile : fs.existsSync(fullFile) ? fullFile : null;
      const chunks = (!targetFile && allowChunks) ? resolveBrainChunkLogs(logsDir, dir, convDir, { preferFull: false }) : null;
      const filePath = targetFile ? realOrNull(targetFile) : (chunks && !chunks.error ? chunks.chunkFiles[0] : null);
      if (!filePath || !isContainedInDir(filePath, convDir) || !isContainedInDir(filePath, dir)) continue;
      try {
        const stat = fs.statSync(filePath);
        const mtimeMs = chunks && !chunks.error ? chunks.mtimeMs : stat.mtimeMs;
        const prev = byId.get(d.name);
        if (!prev || mtimeMs > prev.mtimeMs) {
          byId.set(d.name, { conversationId: d.name, updatedAt: new Date(mtimeMs).toISOString(), mtimeMs, bytes: stat.size, filePath, brainRoot: brainRootName });
        }
      } catch {
        unreadableStatCount++;
      }
    }
  }
  return {
    entries: Array.from(byId.values()).sort((a, b) => b.mtimeMs - a.mtimeMs),
    unreadableDirCount,
    unreadableStatCount
  };
}

function listTranscriptConversationsInternal({
  limit = 10,
  parentId = null,
  includeLineage = false,
  query = null,
  kind = null,
  idPrefix = null,
  hasChildren = false,
  openingOnly = false,
  includePreview = false,
  includeStepCounts = true,
  enforceAccess = false,
  allowChunks = false
} = {}) {
  const brainDirs = getBrainDirs();
  let resolvedParentId = null, grantTargetConvId = null, validationError = null;
  if (parentId !== null && parentId !== undefined) {
    const trimmedParent = String(parentId).trim();
    if (!trimmedParent) {
      validationError = "Flag '--parent' must be a non-empty conversation ID or 'current'.";
    } else if (trimmedParent.toLowerCase() === "current") {
      resolvedParentId = resolveCallerEnvId();
      grantTargetConvId = `parent:${resolvedParentId || "current"}`;
      if (!resolvedParentId) validationError = "Cannot resolve '--parent current': no Antigravity caller identity is set. Pass an explicit parent UUID.";
    } else {
      resolvedParentId = trimmedParent;
      grantTargetConvId = `parent:${resolvedParentId}`;
    }
  }
  const normalizedKind = kind !== null && kind !== undefined && String(kind).trim() !== ""
    ? String(kind).trim().toLowerCase()
    : null;
  if (!validationError && normalizedKind && !VALID_LIST_KINDS.has(normalizedKind)) {
    validationError = `Invalid --kind '${kind}' for 'transcript list' (expected 'top-level', 'subagent', 'swarm', or 'all').`;
  }
  if (enforceAccess) {
    const access = verifyTranscriptCoreAccess({ subcommand: "list", targetConvId: grantTargetConvId, consumeGrant: true });
    if (!access.allowed) return { isError: true, text: access.error, error: access.error };
    if (!access.hasRestriction && validationError) consumeTranscriptAccessGrant({ subcommand: "list", targetConvId: grantTargetConvId });
  }
  if (validationError) throw new Error(validationError);
  const effectiveKind = normalizedKind && normalizedKind !== "all" ? normalizedKind : null;
  const normalizedIdPrefix = idPrefix !== null && idPrefix !== undefined ? String(idPrefix).trim().toLowerCase() : "";
  const normalizedQuery = query !== null && query !== undefined ? String(query).trim() : "";
  const queryRegex = normalizedQuery ? getCompiledRegex(normalizedQuery) : null;
  const isPlainLiteralQuery = Boolean(normalizedQuery && PLAIN_LITERAL_RE.test(normalizedQuery));
  const wantHasChildren = Boolean(hasChildren);
  const wantOpeningOnly = Boolean(openingOnly);

  const discovered = discoverBrainTranscriptEntries(brainDirs, { allowChunks });
  let entries = discovered.entries;
  const totalDiscovered = entries.length;
  if (normalizedIdPrefix) {
    entries = entries.filter((item) => item.conversationId.toLowerCase().startsWith(normalizedIdPrefix));
  }
  const isFiltering = Boolean(resolvedParentId || effectiveKind || wantHasChildren || queryRegex || normalizedIdPrefix);
  const wantMetadata = Boolean(includeLineage || isFiltering || includePreview);

  const childCounts = new Map();
  let unclassifiedCount = 0;
  let unreadableCount = discovered.unreadableStatCount;
  let malformedSessionCount = 0;
  if (isFiltering) {
    entries = entries.map((item) => {
      const lineage = inspectTranscriptLineageFromFile(item.filePath, {
        expectedPath: item.filePath,
        captureOpening: Boolean(queryRegex)
      });
      if (lineage.fileUnreadable) unreadableCount++;
      else if (lineage.line0Malformed) malformedSessionCount++;
      else if (lineage.sessionKind === "unknown") unclassifiedCount++;
      if (lineage.parentConvId) {
        childCounts.set(lineage.parentConvId, (childCounts.get(lineage.parentConvId) || 0) + 1);
      }
      return { ...item, _lineage: lineage };
    });
  }

  if (resolvedParentId) entries = entries.filter((item) => item._lineage.parentConvId === resolvedParentId);
  if (effectiveKind) entries = entries.filter((item) => item._lineage.sessionKind === effectiveKind);
  if (wantHasChildren) entries = entries.filter((item) => (childCounts.get(item.conversationId) || 0) > 0);

  const candidateCount = entries.length;
  let scannedCount = candidateCount;
  let stoppedEarly = false;
  let compactTruncatedSkippedCount = 0;

  if (queryRegex) {
    const matched = [];
    scannedCount = 0;
    for (const item of entries) {
      scannedCount++;
      if (item._lineage?.fileUnreadable) continue;
      const hit = searchTranscriptFileSync(item.filePath, queryRegex, {
        openingOnly: wantOpeningOnly,
        openingRecord: item._lineage?._openingRecord || null,
        isPlainLiteral: isPlainLiteralQuery
      });
      if (hit.unreadable) unreadableCount++;
      if (hit.malformedLines && !item._lineage?.line0Malformed) malformedSessionCount++;
      if (hit.matched) {
        matched.push({ ...item, _match: hit });
        if (!wantOpeningOnly && matched.length >= limit && scannedCount < candidateCount) {
          stoppedEarly = true;
          break;
        }
      } else if (hit.hadTruncatedCompact) {
        compactTruncatedSkippedCount++;
      }
    }
    entries = matched;
  }

  const sliced = entries.slice(0, limit).map((item) => {
    const base = {
      conversationId: item.conversationId,
      updatedAt: item.updatedAt,
      bytes: item.bytes
    };
    if (!wantMetadata) return base;
    const showPreview = Boolean(includePreview);
    const needOpeningOnSlice = showPreview && !item._lineage?._openingRecord && !item._lineage?.fileUnreadable;
    const lineage = (!item._lineage || needOpeningOnSlice)
      ? inspectTranscriptLineageFromFile(item.filePath, {
          expectedPath: item.filePath,
          captureOpening: showPreview
        })
      : item._lineage;
    const stepCount = includeStepCounts ? countTranscriptStepsFast(item.filePath) : 0;
    const firstStepIndex = Number.isInteger(lineage.firstStepIndex) ? lineage.firstStepIndex : null;
    const childCount = childCounts.get(item.conversationId) || 0;
    const openingPrompt = showPreview ? formatListPreview(lineage._openingRecord, { maxChars: 96, stripSwarmPrefix: true }) : "";
    const m = item._match || null;
    return {
      ...base,
      ...(includeStepCounts ? { stepCount } : {}),
      ...(firstStepIndex !== null ? { firstStepIndex } : {}),
      ...(childCount > 0 ? { childCount } : {}),
      parentConvId: lineage.parentConvId,
      rosterName: lineage.rosterName,
      isChildSession: lineage.isChildSession,
      isSwarmChild: lineage.isSwarmChild,
      isTopLevelUserSession: lineage.isTopLevelUserSession,
      sessionKind: lineage.sessionKind,
      brainRoot: item.brainRoot,
      ...(openingPrompt ? { openingPrompt } : {}),
      ...(m ? {
        matchedIn: m.matchedIn,
        matchStep: m.matchStep,
        matchRole: m.matchRole,
        ...(m.matchPreview ? { matchPreview: m.matchPreview } : {})
      } : {})
    };
  });

  const hasExtendedFilter = Boolean(effectiveKind || wantHasChildren || queryRegex || normalizedIdPrefix);
  const caveatUnclassified = effectiveKind ? unclassifiedCount : 0;
  return {
    brainDirs,
    total: entries.length,
    ...(hasExtendedFilter ? { totalDiscovered, candidateCount, scannedCount, stoppedEarly } : {}),
    ...(isFiltering && discovered.unreadableDirCount > 0 ? { unreadableDirCount: discovered.unreadableDirCount } : {}),
    ...(isFiltering && unreadableCount > 0 ? { unreadableCount } : {}),
    ...(isFiltering && caveatUnclassified > 0 ? { unclassifiedCount: caveatUnclassified } : {}),
    ...(isFiltering && malformedSessionCount > 0 ? { malformedSessionCount } : {}),
    ...(isFiltering && compactTruncatedSkippedCount > 0 ? { compactTruncatedSkippedCount } : {}),
    ...(resolvedParentId ? { parentFilter: resolvedParentId } : {}),
    ...(effectiveKind ? { kindFilter: effectiveKind } : {}),
    ...(normalizedIdPrefix ? { idPrefixFilter: normalizedIdPrefix } : {}),
    ...(wantHasChildren ? { hasChildrenFilter: true } : {}),
    ...(normalizedQuery ? { query: normalizedQuery, openingOnly: wantOpeningOnly } : {}),
    ...(wantMetadata ? { includeLineage: true } : {}),
    conversations: sliced
  };
}

/**
 * Lists conversations across all brain roots with optional `--parent`, `--kind`, `--has-children`, `--query`, and `--lineage` filtering.
 * Enforces `verifyTranscriptCoreAccess({ subcommand: "list" })` at the library boundary.
 */
export function listTranscriptConversations(options = {}) {
  return listTranscriptConversationsInternal({ ...options, includeStepCounts: true, allowChunks: false, enforceAccess: true });
}

/**
 * Resolves a conversation ID or explicit transcript file path.
 *
 * Security & disambiguation rules:
 * - When `explicitFile` (`--file`) is given, it must exist, be a file, and end with `.jsonl`.
 * - When `conversationId` is omitted or `"current"`, checks native/legacy Antigravity caller identity, else scans
 *   `getBrainDirs()`. If >= 2 transcripts were modified in the last 5 minutes (active swarm),
 *   returns a clear disambiguation error listing candidate UUIDs.
 * - Unless `explicitFile` or `allowExternalPaths` is true, enforces `fs.realpathSync` containment
 *   inside `realpath(brainDir)`.
 */
function resolveTranscriptPath(target, mode = "compact", options = {}) {
  const {
    explicitFile = null,
    allowExternalPaths = false,
    subcommand = "read",
    retainGrantForFallback = false, requestDigest = null
  } = options;
  const isFull = mode === "full";
  const fileName = isFull ? "transcript_full.jsonl" : "transcript.jsonl";
  const brainDirs = getBrainDirs();

  const hasExplicitFile = explicitFile !== null && explicitFile !== undefined && String(explicitFile).trim() !== "";
  const rawTargetInput = String(target || "").trim();
  const isImplicitCurrent = !hasExplicitFile && (!rawTargetInput || rawTargetInput.toLowerCase() === "current");

  const preAccess = verifyTranscriptCoreAccess({ subcommand, consumeGrant: false, isImplicitCurrent, requestDigest });
  if (!preAccess.allowed) {
    return { error: preAccess.error, isGovernanceError: true };
  }
  const requireBrainContainment = preAccess.hasRestriction || (subcommand === "user-export" && Boolean(preAccess.callerConvId));

  const failResolution = (errorMsg, extra = {}) => {
    if (!retainGrantForFallback) {
      consumeTranscriptAccessGrant({ subcommand, targetConvId: rawTargetInput || null });
    }
    return { error: errorMsg, ...extra };
  };
  if (explicitFile !== null && explicitFile !== undefined && String(explicitFile).trim() === "") {
    return failResolution("Invalid --file path '': explicit transcript file must end with .jsonl.");
  }

  const enforceResolvedFileContainment = (candidatePath) => {
    if (preAccess.mode === "self-only") {
      if (
        !preAccess.callerConvId ||
        preAccess.callerConvId === "global" ||
        !isContainedInAnyBrainDir(candidatePath, brainDirs, preAccess.callerConvId)
      ) {
        return failResolution(
          `Antigravity Execution Governance: Cross-session '--file' access outside '${preAccess.callerConvId}' is disabled in self-only mode.`,
          { isGovernanceError: true }
        );
      }
    } else if (requireBrainContainment && !isContainedInAnyBrainDir(candidatePath, brainDirs)) {
      return failResolution(
        `Security containment error: '--file' path '${candidatePath}' escapes brain directory scope [${brainDirs.join(", ")}] under restricted or in-session user-export access.`,
        { isGovernanceError: true }
      );
    }
    return null;
  };

  const finalizeResolution = (filePath, convId) => {
    if (requireBrainContainment && !convId) {
      return failResolution(
        `Security containment error: unable to derive a valid conversation directory inside brain directories for '${filePath}'.`,
        { isGovernanceError: true }
      );
    }
    const postAccess = verifyTranscriptCoreAccess({
      targetConvId: convId,
      subcommand,
      consumeGrant: !retainGrantForFallback,
      isImplicitCurrent, requestDigest
    });
    if (!postAccess.allowed) {
      return { error: postAccess.error, isGovernanceError: true };
    }
    return { filePath, convId };
  };

  // 0. Explicit --file operator path
  if (hasExplicitFile) {
    const fileStr = String(explicitFile).trim();
    if (!fileStr.toLowerCase().endsWith(".jsonl")) {
      return failResolution(`Invalid --file path '${fileStr}': explicit transcript file must end with .jsonl.`);
    }
    const resolvedFile = path.resolve(fileStr);
    if (preAccess.mode === "self-only" || requireBrainContainment) {
      const preContainErr = enforceResolvedFileContainment(resolveRealOrAncestorPath(resolvedFile));
      if (preContainErr) return preContainErr;
    }
    if (!fs.existsSync(resolvedFile)) {
      return failResolution(`Transcript file not found at --file path: '${resolvedFile}'.`);
    }
    const realFile = realOrNull(resolvedFile);
    if (!realFile) {
      return failResolution(`Unable to resolve realpath for --file path: '${resolvedFile}'.`);
    }
    try {
      if (!fs.statSync(realFile).isFile()) {
        return failResolution(`Invalid --file path '${resolvedFile}': target is not a regular file.`);
      }
    } catch (err) {
      return failResolution(`Unable to stat --file path '${resolvedFile}': ${err.message}`);
    }
    const modeCandidate = siblingModePath(realFile, mode);
    const finalPath = realOrNull(modeCandidate) || modeCandidate;
    try {
      if (!fs.statSync(finalPath).isFile()) {
        return failResolution(`Invalid --file path '${finalPath}': target is not a regular file.`);
      }
    } catch (err) {
      return failResolution(`Unable to stat --file path '${finalPath}': ${err.message}`);
    }
    const containmentErr = enforceResolvedFileContainment(finalPath);
    if (containmentErr) return containmentErr;
    const brainDir = isContainedInAnyBrainDir(finalPath, brainDirs);
    return finalizeResolution(
      finalPath,
      extractConvId(finalPath, { strictBrainContainment: Boolean(brainDir) || requireBrainContainment, brainDir })
    );
  }

  // 1. Omitted or "current": check native/legacy caller identity, else scan <brainDirs> with active-swarm disambiguation
  let raw = rawTargetInput;
  if (!raw || raw.toLowerCase() === "current") {
    const envId = resolveCallerEnvId();
    if (envId) {
      raw = envId;
    } else if (preAccess.mode === "self-only" && preAccess.callerConvId && preAccess.callerConvId !== "global") {
      raw = preAccess.callerConvId;
    } else {
      const candidates = discoverBrainTranscriptEntries(brainDirs).entries;
      const now = Date.now();
      const recent = candidates.filter((c) => (now - c.mtimeMs) <= ACTIVE_SWARM_WINDOW_MS);

      if (recent.length >= 2) {
        const listing = recent
          .map((c) => `- ${c.conversationId} (modified ${Math.max(0, Math.round((now - c.mtimeMs) / 1000))}s ago)`)
          .join("\n");
        return failResolution(
          `Ambiguous active conversation: ${recent.length} transcripts in [${brainDirs.join(", ")}] were modified in the last 5 minutes (active swarm). Specify an explicit --id <uuid>:\n${listing}`,
          { candidates: recent.map((c) => c.conversationId) }
        );
      }
      if (recent.length === 1) {
        raw = recent[0].conversationId;
      } else if (candidates.length > 0) {
        raw = candidates[0].conversationId;
      } else {
        return failResolution(
          `No conversation transcripts found in brain directories [${brainDirs.join(", ")}]. Specify --id <uuid> or --file <path>.`
        );
      }
    }
  }

  // 2. Reject path traversal / external path tokens in --id unless allowExternalPaths is explicitly enabled
  const normalized = raw.replace(/\\/g, "/");
  if (!allowExternalPaths || requireBrainContainment) {
    if (raw.includes("\0") || raw.includes("..") || raw.includes("/") || raw.includes("\\") || normalized.endsWith(".jsonl")) {
      return failResolution(
        `Invalid conversation ID '${raw}': must be a bare conversation UUID/folder inside brain directory. Use --file <path> for explicit external .jsonl files.`
      );
    }
  }

  // 3. Direct file path (legacy compatibility when allowExternalPaths === true and no restriction is active)
  if (allowExternalPaths && !requireBrainContainment && normalized.endsWith(".jsonl") && fs.existsSync(normalized)) {
    const modeCandidate = siblingModePath(normalized, mode);
    const finalPath = realOrNull(modeCandidate) || modeCandidate;
    const containmentErr = enforceResolvedFileContainment(finalPath);
    if (containmentErr) return containmentErr;
    return finalizeResolution(
      finalPath,
      extractConvId(finalPath, { strictBrainContainment: requireBrainContainment })
    );
  }

  // 4. UUID / Directory resolution under each <brainDir>/<id>
  const searchedCandidates = [];
  for (const dir of brainDirs) {
    const expectedSessionDir = path.join(dir, normalized);
    const checkBrainCandidate = (candidatePath) => {
      const realCandidate = realOrNull(candidatePath);
      if (!realCandidate) {
        return failResolution(`Unable to resolve realpath for '${candidatePath}'.`);
      }
      if ((!allowExternalPaths || requireBrainContainment) && (!isContainedInDir(realCandidate, dir) || !isContainedInDir(realCandidate, expectedSessionDir))) {
        return failResolution(
          `Security containment error: resolved path '${realCandidate}' escapes conversation directory '${expectedSessionDir}'.`,
          { isGovernanceError: true }
        );
      }
      try { if (!fs.statSync(realCandidate).isFile()) return failResolution(`Invalid transcript path '${candidatePath}': target is not a regular file.`); }
      catch (err) { return failResolution(`Unable to stat transcript path '${candidatePath}': ${err.message}`); }
      const derivedConvId = extractConvId(realCandidate, { strictBrainContainment: requireBrainContainment }) || normalized;
      return finalizeResolution(realCandidate, derivedConvId);
    };

    const brainCandidate = path.join(expectedSessionDir, ".system_generated", "logs", fileName);
    searchedCandidates.push(brainCandidate);
    if (fs.existsSync(brainCandidate)) {
      return checkBrainCandidate(brainCandidate);
    }
    if (isFull) {
      const compactFallback = path.join(expectedSessionDir, ".system_generated", "logs", "transcript.jsonl");
      if (fs.existsSync(compactFallback)) {
        return checkBrainCandidate(compactFallback);
      }
    } else {
      const fullFallback = path.join(expectedSessionDir, ".system_generated", "logs", "transcript_full.jsonl");
      if (fs.existsSync(fullFallback)) {
        return checkBrainCandidate(fullFallback);
      }
    }
    if (subcommand === "user-export") {
      const ch = resolveBrainChunkLogs(path.join(expectedSessionDir, ".system_generated", "logs"), dir, expectedSessionDir, { preferFull: isFull });
      if (ch?.error) return failResolution(ch.error, { isGovernanceError: true });
      if (ch) {
        const fin = finalizeResolution(ch.chunkFiles[0], extractConvId(ch.chunkFiles[0], { strictBrainContainment: requireBrainContainment }) || normalized);
        return fin.error ? fin : { ...fin, chunkDir: ch.chunkDir, chunkFiles: ch.chunkFiles, fromCompact: ch.fromCompact };
      }
    }
  }

  // 5. Legacy local relative/absolute directory path (only when allowExternalPaths === true and no restriction is active)
  if (allowExternalPaths && !requireBrainContainment) {
    const localCandidate = path.resolve(normalized, ".system_generated", "logs", fileName);
    if (fs.existsSync(localCandidate)) {
      const realLocal = realOrNull(localCandidate) || localCandidate;
      return finalizeResolution(realLocal, extractConvId(realLocal));
    }
    const directCandidate = path.resolve(normalized, fileName);
    if (fs.existsSync(directCandidate)) {
      const realDirect = realOrNull(directCandidate) || directCandidate;
      return finalizeResolution(realDirect, extractConvId(realDirect));
    }
  }

  return failResolution(`Transcript not found for target: '${target}'. Searched: ${searchedCandidates.join(", ")}`);
}

function isUrlTokenAtOffset(str, offset) {
  let start = offset;
  while (start > 0 && !/\s/.test(str[start - 1])) {
    start--;
  }
  const tokenPrefix = str.slice(start, offset + 12);
  return /(?:https?|ftp|file|ssh|git|ws|wss):\/\//i.test(tokenPrefix);
}

function isLikelyRawBase64(token) {
  if (token.length < 256) return false;
  // Must not have '=' anywhere except up to 2 trailing padding chars
  const eqIdx = token.indexOf("=");
  if (eqIdx !== -1 && eqIdx < token.length - 2) return false;
  if (eqIdx !== -1 && !/={1,2}$/.test(token)) return false;

  // Preserve hex hashes / SHAs: pure lowercase hex OR hex containing digits 0-9
  if (/^[0-9a-f]+$/.test(token)) return false;
  if (/^[0-9a-fA-F]+$/.test(token) && /[0-9]/.test(token)) return false;

  // Preserve single-case snake_case / kebab-case / CONSTANT identifiers (e.g. long_symbol_name_...)
  if (/^[a-z_-]+$/.test(token) || /^[A-Z_-]+$/.test(token)) return false;

  // Standard or URL-safe base64 length check (mod 4 === 0, or unpadded URL-safe with _/-)
  const hasPlusSlashEq = /[+/=]/.test(token);
  const hasUrlSafe = /[_-]/.test(token);
  if (!hasPlusSlashEq && !hasUrlSafe) {
    // Alphanumeric-only token >= 256: require valid base64 quartet alignment and mixed/non-hex content
    if (token.length % 4 !== 0) return false;
  }
  return true;
}

function normalizeLineEndings(str) {
  if (typeof str !== "string") return str;
  return str.includes("\r") ? str.replace(/\r\n?/g, "\n") : str;
}
function stripTrailingNewlines(s) {
  const str = String(s);
  let end = str.length;
  while (end > 0 && str[end - 1] === "\n") {
    end--;
    if (end > 0 && str[end - 1] === "\r") end--;
  }
  return end === str.length ? str : str.slice(0, end);
}

function collapseExcessBlankLines(str) {
  if (typeof str !== "string") return str;
  return str.includes("\n\n\n") ? str.replace(/\n{3,}/g, "\n\n") : str;
}

function isDialogueType(itemOrType) {
  const raw = itemOrType && typeof itemOrType === "object" ? itemOrType.type : itemOrType;
  const upper = String(raw || "").toUpperCase();
  return upper === "USER_INPUT" || upper === "PLANNER_RESPONSE" || upper === "SUBAGENT_RESPONSE";
}

const HOST_TIMESTAMP_HEADER = /^(?:Created|Completed) At:\s*[^\n]+$/i;
const HOST_HOOK_REWRITE_HEADER = /^A pre-tool hook changed the arguments of this tool call before it ran\.?(?:\s+Changed:[^\n]*)?$/i;
const HOST_TRUNCATION_HEADER = /^The tool's output was truncated due to being too long\. You can find the full output in a file at [^\n]+$/i;

function matchLeadingHostHeader(rawStep, targetRe, skipRewrite = false) {
  const type = String(rawStep?.type || "").toUpperCase();
  if ((type !== "GENERIC" && type !== "TOOL_RESULT") || typeof rawStep?.content !== "string") return false;
  const s = rawStep.content;
  for (let start = 0; start < s.length; ) {
    let end = start;
    while (end < s.length && s.charCodeAt(end) !== 10 && s.charCodeAt(end) !== 13) end++;
    const trimmed = s.slice(start, end).trim();
    if (!trimmed || HOST_TIMESTAMP_HEADER.test(trimmed) || (skipRewrite && HOST_HOOK_REWRITE_HEADER.test(trimmed))) {
      if (end >= s.length) break;
      start = (s.charCodeAt(end) === 13 && s.charCodeAt(end + 1) === 10) ? end + 2 : end + 1;
      continue;
    }
    return targetRe.test(trimmed);
  }
  return false;
}

export const hasRecordedUpstreamTruncation = (rawStep) => matchLeadingHostHeader(rawStep, HOST_TRUNCATION_HEADER, true);
export const hasRecordedHookRewrite = (rawStep) => matchLeadingHostHeader(rawStep, HOST_HOOK_REWRITE_HEADER, false);

function resolveNativeDbHintPath(filePath, convId) {
  if (!filePath || !isSafeSessionId(convId)) return null;
  let callerId;
  try { callerId = resolveCallerEnvId(); } catch { return null; }
  if (callerId === "global") return null;
  const lineage = inspectConvLineageFromDisk(callerId);
  if (callerId && lineage.lineageStatus === "indeterminate") return null;
  const access = evaluateCallerTranscriptAccessFromLineage(callerId, lineage);
  if (access.error || !access.allowed || access.mode === "self-only" || access.isRestrictedChild) return null;
  const dbPath = path.resolve(path.dirname(filePath), "../../../..", "conversations", `${convId}.db`);
  try { return fs.statSync(dbPath).isFile() ? dbPath : null; } catch { return null; }
}

function stripLeadingHostTimestampHeaders(content) {
  if (typeof content !== "string") return content;
  const normalized = normalizeLineEndings(content);
  const keptPrefixLines = [];
  let sawSpillNotice = false;
  let strippedAny = false;
  let pos = 0;

  while (pos < normalized.length) {
    const nl = normalized.indexOf("\n", pos);
    const end = nl === -1 ? normalized.length : nl;
    const line = normalized.slice(pos, end);
    const nextPos = nl === -1 ? normalized.length : nl + 1;
    const trimmed = line.trim();
    if (!trimmed) {
      if (keptPrefixLines.length > 0 && keptPrefixLines[keptPrefixLines.length - 1] !== "") {
        keptPrefixLines.push("");
      }
      pos = nextPos;
      continue;
    }
    if (HOST_TIMESTAMP_HEADER.test(trimmed)) {
      strippedAny = true;
      pos = nextPos;
      continue;
    }
    if (HOST_HOOK_REWRITE_HEADER.test(trimmed)) {
      keptPrefixLines.push(line);
      pos = nextPos;
      continue;
    }
    if (HOST_TRUNCATION_HEADER.test(trimmed)) {
      sawSpillNotice = true;
      keptPrefixLines.push(line);
      pos = nextPos;
      continue;
    }
    if (sawSpillNotice && /^Here is a preview[^\n]*:$/i.test(trimmed)) {
      keptPrefixLines.push(line);
      pos = nextPos;
      continue;
    }
    break;
  }

  if (!strippedAny) return normalized;

  while (pos < normalized.length) {
    const nl = normalized.indexOf("\n", pos);
    const end = nl === -1 ? normalized.length : nl;
    if (normalized.slice(pos, end).trim() !== "") break;
    pos = nl === -1 ? normalized.length : nl + 1;
  }
  while (keptPrefixLines.length > 0 && keptPrefixLines[keptPrefixLines.length - 1] === "") {
    keptPrefixLines.pop();
  }
  const rest = pos < normalized.length ? normalized.slice(pos) : "";
  if (keptPrefixLines.length === 0) return rest;
  if (!rest) return keptPrefixLines.join("\n");
  const lastPrefixTrimmed = keptPrefixLines[keptPrefixLines.length - 1].trim();
  const sep = /^Here is a preview[^\n]*:$/i.test(lastPrefixTrimmed) ? "\n" : "\n\n";
  return `${keptPrefixLines.join("\n")}${sep}${rest}`;
}

function clampOrPrettyPrintLongLine(line, maxLineChars, allowJsonPretty = true, minCharsForJson = maxLineChars) {
  const finiteMax = Number.isFinite(maxLineChars);
  const triggerThreshold = finiteMax ? maxLineChars : minCharsForJson;
  if (line.length <= triggerThreshold) return { text: line, changed: false };
  if (allowJsonPretty && line.length <= 65536) {
    const trimmed = line.trim();
    if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
      try {
        const parsed = JSON.parse(trimmed);
        const prettyLines = JSON.stringify(parsed, null, 2).split("\n");
        const safeLines = finiteMax
          ? prettyLines.map((pl) => (pl.length > maxLineChars ? `${pl.slice(0, maxLineChars)} ... [line clamped]` : pl))
          : prettyLines;
        return { text: safeLines.join("\n"), changed: true };
      } catch {
        // Not valid JSON; fall through to standard line clamp
      }
    }
  }
  if (!finiteMax) return { text: line, changed: false };
  return { text: `${line.slice(0, maxLineChars)} ... [line clamped]`, changed: true };
}

function scrubInlineBase64(text) {
  if (typeof text !== "string" || !text) return text;
  const out = text.includes("base64")
    ? text.replace(/data:image\/[^;:\s/]+;base64,[A-Za-z0-9+/=_-]+/g, "[Embedded Media/Binary Omitted]")
    : text;
  if (out.length < 256) return out;
  return out.replace(/[A-Za-z0-9+/=_-]{256,}/g, (m, off, s) =>
    (isUrlTokenAtOffset(s, off) || !isLikelyRawBase64(m)) ? m : "[Binary/Base64 Payload Omitted]"
  );
}

function centerAroundSpan(flat, span, maxLen) {
  if (typeof flat !== "string" || flat.length <= maxLen) return String(flat ?? "");
  if (!span || maxLen <= 12) return flat.slice(0, Math.max(0, maxLen - 3)).trimEnd() + "...";
  const inner = Math.max(1, maxLen - 6);
  const start = Math.max(0, Math.min(flat.length - inner, span.index - Math.floor(Math.max(0, inner - Math.max(1, span.end - span.index)) / 2)));
  const left = start > 0, budget = maxLen - (left ? 3 : 0), right = start + budget < flat.length;
  let s = flat.slice(start, start + (right ? Math.max(1, budget - 3) : budget));
  if (left) s = "..." + s.trimStart();
  return right ? s.trimEnd() + "..." : s;
}

function normalizeContentForStepLines(item) {
  const rawVal = toFieldDisplayString(item?.content, "(No content in step)");
  let out = collapseExcessBlankLines(normalizeLineEndings(rawVal));
  if (item?.content !== undefined && item?.content !== null && item?.content !== "" && !isDialogueType(item)) {
    out = stripLeadingHostTimestampHeaders(out) || "(No content in step)";
  }
  if (out.length <= MAX_LINE_CHARS) return out;
  let changed = false;
  const lines = out.split("\n").map((l) => {
    if (l.length <= MAX_LINE_CHARS) return l;
    const r = clampOrPrettyPrintLongLine(l, Infinity, true, MAX_LINE_CHARS);
    if (r.changed) changed = true;
    return r.text;
  });
  return changed ? lines.join("\n") : out;
}

function extractLeadingSpillTag(stepText) {
  const line = typeof stepText === "string"
    ? stepText.split("\n", 4).map((l) => l.trim()).find((l) => l && !HOST_HOOK_REWRITE_HEADER.test(l))
    : "";
  const m = line && line.toLowerCase().startsWith(SPILL_BANNER_PREFIX) && /[\\/]steps[\\/](\d+)[\\/]output\.txt/i.exec(line);
  return m ? `[spill: steps/${m[1]}] ` : "";
}

function extractSummaryContentMatch(item, queryRegex, maxChars, rawContentFallback = null) {
  const hasRaw = rawContentFallback !== undefined && rawContentFallback !== null && rawContentFallback !== "";
  if (!queryRegex || ((item?.content === undefined || item?.content === null || item?.content === "") && !hasRaw)) return null;
  const stepText = normalizeContentForStepLines(item);
  const spillTag = isDialogueType(item) ? "" : extractLeadingSpillTag(stepText);
  const matchText = (text, withLineNums) => {
    const trimmed = text.endsWith("\n") ? text.slice(0, -1) : text;
    const lines = trimmed.split("\n");
    const totalLines = withLineNums ? lines.length : 0;
    const singleLong = lines.length === 1 && trimmed.length > 120;
    let bestIdx = -1, count = 0;
    const hitLines = [];
    for (let i = 0; i < lines.length; i++) {
      if (!queryRegex.test(lines[i])) continue;
      if (bestIdx === -1) bestIdx = i;
      if (withLineNums && hitLines.length < 5) hitLines.push(i + 1);
      count++;
      if (!withLineNums) break;
    }
    if (bestIdx !== -1) {
      const flat = scrubInlineBase64(lines[bestIdx]).replace(/\s+/g, " ").trim();
      const prefix = `${spillTag}${withLineNums && !singleLong ? `[L${bestIdx + 1}] ` : ""}`;
      let suffix = "";
      if (withLineNums && !singleLong && count > 1) {
        const extras = hitLines.slice(1).map((n) => `L${n}`).join(",");
        suffix = extras ? ` (+${count - 1} more: ${extras}${count > hitLines.length ? "..." : ""})` : ` (+${count - 1} more)`;
      }
      return {
        preview: `${prefix}${centerAroundSpan(flat || "(empty line)", flat ? queryRegex.test(flat, MATCH_SPAN) : null, Math.max(40, maxChars - prefix.length - suffix.length))}${suffix}`,
        totalLines
      };
    }
    const whole = queryRegex.test(text, MATCH_SPAN);
    if (!whole) return null;
    let lineNum = 1;
    if (withLineNums && !singleLong) for (let i = 0; i < whole.index; i++) if (text.charCodeAt(i) === 10) lineNum++;
    const winStart = Math.max(0, whole.index - maxChars);
    const win = scrubInlineBase64(text.slice(winStart, Math.min(text.length, whole.end + maxChars))).replace(/\s+/g, " ").trim();
    const approx = Math.max(0, Math.min(win.length, whole.index - winStart));
    const span = (win && queryRegex.test(win, MATCH_SPAN)) || { index: approx, end: Math.min(win.length, approx + Math.max(1, whole.end - whole.index)) };
    const prefix = `${spillTag}${withLineNums && !singleLong ? `[L${lineNum}] ` : ""}`;
    return {
      preview: `${prefix}${centerAroundSpan(win, span, Math.max(40, maxChars - prefix.length))}`,
      totalLines
    };
  };
  const hit = matchText(stepText, true);
  if (hit) return hit;
  const rawNorm = collapseExcessBlankLines(normalizeLineEndings(toFieldDisplayString(hasRaw ? rawContentFallback : item.content, "")));
  return rawNorm && rawNorm !== stepText ? matchText(rawNorm, false) : null;
}

/**
 * Sanitizes message content:
 * 1. Strips data:image base64 URIs, large non-URL/non-hex base64 payloads (>=256 chars),
 *    and Git CRLF/LF warnings BEFORE `maxChars` slicing.
 * 2. Normalizes CRLF line endings, collapses excess blank lines, and pretty-prints bounded single-line JSON before clamping lines exceeding MAX_LINE_CHARS.
 * 3. Slices to `maxChars` using either verbose banner or clean `...` ellipsis.
 */
export function cleanMessageContent(content, maxChars = MAX_TURN_CHARS, options = {}) {
  if (content === null || content === undefined) return "";
  const { truncationStyle = "banner", maxLineChars = MAX_LINE_CHARS, full = false, formatJsonLines = true, preserveLayout = false, truncationHint = null, snippetMatch = null } = options;
  const effectiveMaxLineChars = full ? Infinity : maxLineChars;
  let text = typeof content === "string" ? content : JSON.stringify(content, null, 2);

  // Fast-path: short normalized text without base64 or CRLF warning noise
  if (
    text.length <= 120 &&
    !text.includes("\r") &&
    !text.includes("\n\n\n") &&
    !text.includes("base64") &&
    !text.includes("will be replaced by")
  ) {
    return truncationStyle === "ellipsis" && text.length > maxChars
      ? text.slice(0, Math.max(0, maxChars - 3)).trimEnd() + "..."
      : text;
  }

  // Cap pathological multi-MB inputs at a generous ceiling before regex passes, never at small maxChars
  const SANITIZE_CAP = Math.max(maxChars * 8, 512 * 1024);
  let wasPreCapped = false;
  const rawOrigLength = text.length;
  if (text.length > SANITIZE_CAP) {
    text = text.slice(0, SANITIZE_CAP);
    wasPreCapped = true;
  }

  // 1 & 2. Strip embedded data:image base64 URIs and raw base64 payloads BEFORE maxChars slicing
  text = scrubInlineBase64(text);

  // 3. Normalize PTY CRLF/CR endings, strip Git CRLF/LF diagnostic warnings, and collapse excess blank runs BEFORE maxChars slicing
  text = normalizeLineEndings(text);
  if (!preserveLayout) {
    if (text.includes("will be replaced by")) {
      text = text.replace(
        /(?:#\s*)?warning:\s*(?:in the working copy of [^,\n]{1,512},\s*)?(?:CRLF will be replaced by LF|LF will be replaced by CRLF)[^\n]*(?:\n)?/gi,
        ""
      );
    }
    text = collapseExcessBlankLines(text);
  }

  let snippet;
  const match = text.length > maxChars ? snippetMatch?.test(text, MATCH_SPAN) : null;
  if (match) {
    let start = Math.max(0, Math.min(match.index - Math.min(300, Math.floor(maxChars / 2)), text.length - maxChars));
    let end = start + maxChars;
    const firstBreak = text.indexOf("\n", start);
    const lastBreak = text.lastIndexOf("\n", end - 1);
    if (start > 0 && firstBreak >= start && firstBreak < match.index && firstBreak - start <= 80) start = firstBreak + 1;
    if (end < text.length && lastBreak >= match.end && end - lastBreak <= 80) end = lastBreak;
    snippet = text.slice(start, end);
  }

  // 4. Pretty-format valid JSON lines or clamp lines exceeding effectiveMaxLineChars when finite
  const lineTriggerThreshold = Number.isFinite(effectiveMaxLineChars) ? effectiveMaxLineChars : MAX_LINE_CHARS;
  if (text.length > lineTriggerThreshold && truncationStyle !== "ellipsis" && (Number.isFinite(effectiveMaxLineChars) || formatJsonLines)) {
    const lines = text.split("\n");
    let changed = false;
    const clampedLines = lines.map((l) => {
      const res = clampOrPrettyPrintLongLine(l, effectiveMaxLineChars, formatJsonLines, MAX_LINE_CHARS);
      if (res.changed) changed = true;
      return res.text;
    });
    if (changed) {
      text = clampedLines.join("\n");
    }
  }

  const effectiveLength = wasPreCapped ? rawOrigLength : text.length;
  if (snippet || effectiveLength > maxChars || text.length > maxChars) {
    if (truncationStyle === "ellipsis") {
      const collapsed = text.replace(/\s+/g, " ").trim();
      if (collapsed.length <= maxChars) return collapsed;
      return collapsed.slice(0, Math.max(0, maxChars - 3)).trimEnd() + "...";
    }
    const preview = snippet ?? text.slice(0, maxChars);
    const omitted = Math.max(effectiveLength - (snippet?.length ?? maxChars), 0);
    const detail = truncationHint
      ? `${truncationHint.upstream ? "; record also compacted upstream" : ` (${omitted} chars omitted)`}; ${truncationHint.text}`
      : ` (${omitted} chars omitted to preserve token budget)`;
    return preview + `\n\n... [Content Truncated${detail}] ...`;
  }
  return text;
}

function unwrapCompactArgValue(v) {
  if (typeof v !== "string") return v;
  if (v.length >= 2 && v.startsWith('"')) {
    if (v.endsWith('"')) {
      try {
        const parsed = JSON.parse(v);
        if (typeof parsed === "string") {
          return normalizeLineEndings(parsed);
        }
      } catch {
        // Keep original string if not valid JSON string literal
      }
      return normalizeLineEndings(v);
    }
    const truncMatch = v.match(/(\r?\n<truncated \d+ bytes>)\s*$/);
    if (truncMatch) {
      const bodyRaw = v.slice(0, truncMatch.index);
      const validPrefix = bodyRaw.match(/^"(?:[^"\\]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*/);
      if (validPrefix) {
        const tailRemainder = bodyRaw.slice(validPrefix[0].length);
        if (/^(?:\\(?:u[0-9a-fA-F]{0,3})?)?$/.test(tailRemainder)) {
          try {
            const parsed = JSON.parse(`${validPrefix[0]}"`);
            if (typeof parsed === "string") {
              return normalizeLineEndings(`${parsed}${truncMatch[1]}`);
            }
          } catch {
            // Keep original string if prefix fails to parse
          }
        }
      }
    }
  }
  return normalizeLineEndings(v);
}

function normalizeJsonValueStrings(v) {
  if (typeof v === "string") return normalizeLineEndings(v);
  if (Array.isArray(v)) return v.map((el) => normalizeJsonValueStrings(el));
  if (v && typeof v === "object") {
    const copy = {};
    for (const [k, val] of Object.entries(v)) {
      copy[k] = normalizeJsonValueStrings(val);
    }
    return copy;
  }
  return v;
}

function normalizeCompactJsonArgValue(v) {
  if (Array.isArray(v)) return v.map((el) => normalizeCompactJsonArgValue(el));
  if (v && typeof v === "object") {
    const copy = {};
    for (const [k, val] of Object.entries(v)) {
      copy[k] = normalizeCompactJsonArgValue(val);
    }
    return copy;
  }
  if (typeof v !== "string") return v;
  if (v.startsWith('"')) return unwrapCompactArgValue(v);
  if (v === "true") return true;
  if (v === "false") return false;
  if (v === "null") return null;
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(v)) {
    const num = Number(v);
    if (Number.isFinite(num) && String(num) === v) return num;
  }
  if ((v.startsWith("[") && v.endsWith("]")) || (v.startsWith("{") && v.endsWith("}"))) {
    try {
      return normalizeCompactJsonArgValue(JSON.parse(v));
    } catch {
      // Preserve original string if not valid JSON container
    }
  }
  return normalizeLineEndings(v);
}

function normalizeStepRecordForOutput(item, { fromCompact = false, preserveLayout = false, includeThinking = true } = {}) {
  if (!item || typeof item !== "object") return item;
  const out = { ...item };
  if (typeof out.content === "string") {
    let normalizedContent = normalizeLineEndings(out.content);
    if (!preserveLayout) normalizedContent = collapseExcessBlankLines(normalizedContent);
    if (!isDialogueType(out)) {
      normalizedContent = stripLeadingHostTimestampHeaders(normalizedContent);
    }
    out.content = normalizedContent;
  }
  if (!includeThinking) {
    delete out.thinking;
  } else if (typeof out.thinking === "string") {
    out.thinking = preserveLayout ? stripTrailingNewlines(normalizeLineEndings(out.thinking)) : collapseExcessBlankLines(normalizeLineEndings(out.thinking)).trimEnd();
  }
  if (Array.isArray(out.tool_calls)) {
    out.tool_calls = out.tool_calls.map((tc) => {
      if (!tc || typeof tc !== "object") return tc;
      const nextTc = { ...tc };
      const normalizeArgsObj = (rawArgs) => {
        if (!rawArgs || typeof rawArgs !== "object" || Array.isArray(rawArgs)) return rawArgs;
        const nextArgs = {};
        for (const [k, val] of Object.entries(rawArgs)) {
          nextArgs[k] = fromCompact ? normalizeCompactJsonArgValue(val) : normalizeJsonValueStrings(val);
        }
        return nextArgs;
      };
      if (tc.args && typeof tc.args === "object") nextTc.args = normalizeArgsObj(tc.args);
      if (tc.arguments && typeof tc.arguments === "object") nextTc.arguments = normalizeArgsObj(tc.arguments);
      return nextTc;
    });
  }
  return out;
}

const LARGE_BODY_ARG_KEYS = new Set(["Content", "content", "Replacement", "Target", "CodeContent", "brief"]);
const PATH_ARG_KEYS = new Set([
  "Path", "path", "TargetFile", "targetFile", "AbsolutePath",
  "ArtifactPath", "DirectoryPath", "SearchPath", "file_path", "cwd", "Cwd"
]);

function elideArgString(flat, maxLen, isPath = false) {
  if (flat.length <= maxLen) return flat;
  if (isPath && maxLen >= 32) {
    const tailLen = Math.min(Math.floor((maxLen - 3) * 0.68), flat.length - 12);
    const headLen = Math.max(8, maxLen - 3 - tailLen);
    return `${flat.slice(0, headLen)}...${flat.slice(flat.length - tailLen)}`;
  }
  const clipLen = Math.max(3, maxLen - 3);
  return `${flat.slice(0, clipLen)}...`;
}

function formatArgumentDescriptor(k, v, options = {}) {
  const { fullArgs = false, unclampLargeArgs = false, compactMaxStr = 84, fromCompact = false } = options;
  const val = fromCompact ? normalizeCompactJsonArgValue(v) : normalizeJsonValueStrings(v);
  if (typeof val === "string") {
    if (unclampLargeArgs) {
      return `${k}=${JSON.stringify(val)}`;
    }
    if (fullArgs && LARGE_BODY_ARG_KEYS.has(k) && val.length > 600) {
      const preview = val.replace(/[\r\n\t]+/g, " ").slice(0, 240).trim();
      const sizeKb = (Buffer.byteLength(val, "utf8") / 1024).toFixed(1);
      return `${k}="${preview}..." [${sizeKb} KB body; use 'step --step <N> --field tool_args:${k}' for full text]`;
    }
    const isPathKey = PATH_ARG_KEYS.has(k);
    const effectiveMaxStr = isPathKey ? Math.max(compactMaxStr, 108) : compactMaxStr;
    if (fullArgs || (val.length <= effectiveMaxStr && !val.includes("\n"))) {
      return `${k}=${JSON.stringify(val)}`;
    }
    const flat = val.replace(/[\r\n\t]+/g, " ").trim();
    const preview = elideArgString(flat, effectiveMaxStr, isPathKey);
    const byteLen = Buffer.byteLength(val, "utf8");
    if (byteLen < 256) {
      return `${k}=${JSON.stringify(preview)}`;
    }
    const sizeKb = (byteLen / 1024).toFixed(1);
    return `${k}=${JSON.stringify(preview)} [${sizeKb} KB]`;
  }
  if (typeof val === "number" || typeof val === "boolean" || val === null) {
    return `${k}=${val}`;
  }
  if (fullArgs || unclampLargeArgs) {
    return `${k}=${JSON.stringify(val)}`;
  }
  if (Array.isArray(val)) {
    return `${k}=[Array(${val.length})]`;
  }
  if (typeof val === "object") {
    const keys = Object.keys(val);
    return `${k}={Object(${keys.length} keys)}`;
  }
  return `${k}=${String(val).slice(0, 60)}`;
}

const KEY_ARG_PRIORITY = [
  "Path", "path", "TargetFile", "targetFile", "AbsolutePath",
  "CommandLine", "command", "query", "SearchQuery", "Pattern",
  "TaskId", "taskId", "Action", "action", "url", "Url", "Prompt", "prompt"
];
const L2_SAFE_PATH_KEYS = ["Path", "path", "TargetFile", "targetFile", "AbsolutePath"];
const L2_SAFE_META_KEYS = ["focus", "Role", "TypeName", "Action"];
function formatL2SafeToolHint(args) {
  if (!args || typeof args !== "object" || Array.isArray(args)) return "";
  for (const k of L2_SAFE_PATH_KEYS) if (typeof args[k] === "string" && args[k].trim()) { const base = path.basename(stripTrailingSlashes(args[k].trim())); if (base) return base; }
  for (const k of L2_SAFE_META_KEYS) if (typeof args[k] === "string" && args[k].trim()) return args[k].trim();
  return "";
}

export function formatCompactToolList(toolCalls, options = {}) {
  const { fullArgs = false, collapseDuplicates = !fullArgs, maxTotalChars = 0, fromCompact = false, matchRegex = null } = options;
  if (!Array.isArray(toolCalls) || toolCalls.length === 0) return "";
  const normVal = (v) => (fromCompact ? normalizeCompactJsonArgValue(v) : normalizeJsonValueStrings(v));
  const entries = toolCalls.map((tc) => {
    const name = tc.name || tc.tool_name || "unknown_tool";
    const args = tc.args || tc.arguments || {};
    const keys = Object.keys(args);
    const canonical = JSON.stringify({ n: name, a: [...keys].sort().map((k) => [k, args[k]]) });
    let matched = Boolean(matchRegex && matchRegex.test(name));
    if (keys.length === 0) return { label: `${name}()`, canonical, matched };
    if (fullArgs) {
      if (matchRegex && !matched) matched = keys.some((k) => matchRegex.test(k) || matchRegex.test(typeof args[k] === "string" ? args[k] : JSON.stringify(args[k])));
      return { label: `${name}(${Object.entries(args).map(([k, v]) => formatArgumentDescriptor(k, v, { fullArgs: true, fromCompact })).join(", ")})`, canonical, matched };
    }
    let chosenKey = null, val, chosenMatched = false;
    if (matchRegex) {
      for (const k of keys) {
        const nv = normVal(args[k]);
        const s = typeof nv === "string" ? nv : JSON.stringify(nv);
        if (matchRegex.test(k) || (s && matchRegex.test(s))) { chosenKey = k; val = nv; chosenMatched = matched = true; break; }
      }
    }
    if (!chosenKey) {
      chosenKey = KEY_ARG_PRIORITY.find((k) => Object.prototype.hasOwnProperty.call(args, k) && args[k] !== undefined && args[k] !== "") || keys[0];
      val = normVal(args[chosenKey]);
    }
    let valStr;
    if (typeof val === "string") {
      const flat = (chosenMatched ? scrubInlineBase64(val) : val).replace(/\s+/g, " ").trim();
      const isPath = PATH_ARG_KEYS.has(chosenKey), cap = (maxTotalChars > 0 && maxTotalChars <= 140) ? (isPath ? 80 : 68) : (isPath ? 96 : 84);
      const span = chosenMatched && matchRegex && flat.length > cap ? matchRegex.test(flat, MATCH_SPAN) : null;
      valStr = JSON.stringify(span ? centerAroundSpan(flat, span, cap) : elideArgString(flat, cap, isPath));
    } else {
      valStr = (typeof val === "number" || typeof val === "boolean" || val == null) ? String(val) : (Array.isArray(val) ? `[${val.length}]` : "{...}");
    }
    return { label: `${name}(${chosenKey}=${valStr})`, canonical, matched };
  });

  const rendered = [];
  for (let i = 0; i < entries.length; i++) {
    let count = 1, m = entries[i].matched;
    if (collapseDuplicates && entries.length > 1) {
      while (i + 1 < entries.length && entries[i + 1].canonical === entries[i].canonical) { m = m || entries[++i].matched; count++; }
    }
    rendered.push({ label: count > 1 ? `${entries[i].label} (x${count})` : entries[i].label, matched: m });
  }

  let joined = rendered.map((e) => e.label).join(", ");
  if (maxTotalChars > 0 && joined.length > maxTotalChars) {
    if (matchRegex && rendered.some((e) => e.matched)) {
      joined = [...rendered.filter((e) => e.matched), ...rendered.filter((e) => !e.matched)].map((e) => e.label).join(", ");
    }
    return `${utf8SliceToBytes(joined, Math.max(80, maxTotalChars - 24))}... (+${toolCalls.length} total)`;
  }
  return joined;
}

function normalizeRoleLabel(item) {
  const type = String(item?.type || "UNKNOWN").toUpperCase();
  if (type === "USER_INPUT") return "USER";
  if (type === "PLANNER_RESPONSE") return "ASSISTANT";
  if (type === "SUBAGENT_RESPONSE") return "SUBAGENT";
  return type;
}

const EXEC_ERROR_LINE_RE = /(?:^|\r?\n)Encountered error in (?:tool|step) execution:/;
const EXIT_CODE_LINE_RE = /(?:^|\r?\n)Command exited with code (-?\d+)\./g;
const SYSTEM_TASK_START_RE = /(?:^|\bcontent=)Task id "[^"\n]+" finished with result:\r?\n/;

function extractExecutionHeader(content, maxLen = 1024) {
  return content.slice(0, maxLen).split(/\r?\n(?:\r?\n)?(?:Command output:|Log output:)/)[0];
}

function lastExitCodeInHeader(header) {
  let code = null;
  EXIT_CODE_LINE_RE.lastIndex = 0;
  for (let m; (m = EXIT_CODE_LINE_RE.exec(header)); ) code = Number(m[1]);
  return code;
}

function isStructuredErrorItem(item) {
  if (!item || typeof item !== "object") return false;
  if (String(item.status || "").toUpperCase() === "ERROR") return true;
  if (item.error !== undefined && item.error !== null && item.error !== false && item.error !== "") return true;
  if (item.isError === true) return true;
  if (Number.isInteger(item.exit_code) && item.exit_code !== 0) return true;
  if (Array.isArray(item.tool_calls)) {
    for (const tc of item.tool_calls) {
      if (!tc || typeof tc !== "object") continue;
      if (String(tc.status || "").toUpperCase() === "ERROR") return true;
      if (tc.error !== undefined && tc.error !== null && tc.error !== false && tc.error !== "") return true;
      if (tc.isError === true) return true;
    }
  }
  if (typeof item.content !== "string") return false;
  const type = String(item.type || "").toUpperCase();
  if (type === "GENERIC" || type === "TOOL_RESULT") {
    const header = extractExecutionHeader(item.content, 1024);
    const code = lastExitCodeInHeader(header);
    return code !== null ? code !== 0 : EXEC_ERROR_LINE_RE.test(header);
  }
  if (type === "SYSTEM_MESSAGE") {
    const sysSlice = item.content.slice(0, 4096);
    const taskMatch = SYSTEM_TASK_START_RE.exec(sysSlice);
    if (!taskMatch) return false;
    const code = lastExitCodeInHeader(extractExecutionHeader(sysSlice.slice(taskMatch.index + taskMatch[0].length), 4096));
    return code !== null && code !== 0;
  }
  return false;
}

export function detectedErrorMetadata(normalizedItem) {
  return String(normalizedItem?.status ?? "").toUpperCase() !== "ERROR" && isStructuredErrorItem(normalizedItem)
    ? { detectedError: true }
    : {};
}

const SHELL_EXIT_MASK_RE = /(?:\|\|\s*(?:true|:)(?=\s|[;|&)#]|$)|;\s*(?:true|:)(?=\s|[;|&)#]|$)|2>&1\s*(?:;|\|(?![|&])))/;
const MASKED_CLI_PREFIX_RE = /^(?:(?:\/[\w.-]+)*\/)?[a-z0-9._-]+:\s+/i;
const MASKED_CLI_MSG_RE = /(?:cannot (?:access|open|create|stat|read|remove)|no such file|not found|permission denied|not a directory|is a directory|invalid option|unrecognized option|operation not permitted|can't open)/i;
const MASKED_STANDALONE_ERR_RE = /^(?:Unknown \S+ field:|fatal:|(?:SyntaxError|TypeError|ReferenceError|RangeError|ValueError|KeyError|ImportError|ModuleNotFoundError|FileNotFoundError|PermissionError|OSError):|Traceback \(most recent call last\):|HTTP (?:Error )?[45]\d\d\b|curl: \(\d+\)|jq: error\b|npm (?:ERR!|error\b)|Command failed\b)/i;

function isMaskedStderrLine(line) {
  if (typeof line !== "string" || !line || line.charCodeAt(0) <= 32) return false;
  const head = line.slice(0, 512);
  return MASKED_STANDALONE_ERR_RE.test(head) || (MASKED_CLI_PREFIX_RE.test(head) && MASKED_CLI_MSG_RE.test(head));
}

const MASKED_STDERR_MATCHER = {
  test(str, mode) {
    if (typeof str !== "string" || !str || str.includes("\n")) return mode === MATCH_SPAN ? null : false;
    if (!isMaskedStderrLine(str)) return mode === MATCH_SPAN ? null : false;
    return mode === MATCH_SPAN ? { index: 0, end: Math.min(str.length, 48) } : true;
  }
};

function isMaskedExitErrorItem(item, precedingTool) {
  if (!precedingTool?.masksExit || typeof item?.content !== "string") return false;
  const type = String(item.type || "").toUpperCase();
  if (type !== "GENERIC" && type !== "TOOL_RESULT") return false;
  const header = extractExecutionHeader(item.content, 1024);
  if (lastExitCodeInHeader(header) !== 0) return false;
  const sepMatch = /\r?\n(?:\r?\n)?(?:Command output:|Log output:)\r?\n/.exec(item.content);
  if (!sepMatch) return false;
  const body = item.content.slice(sepMatch.index + sepMatch[0].length);
  for (const line of body.split(/\r?\n/)) {
    if (isMaskedStderrLine(line)) return true;
  }
  return false;
}

const parseFenceOpen = (l) => { const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(l); return m && (m[1][0] !== "`" || !m[2].includes("`")) ? { ch: m[1][0], len: m[1].length } : null; };
const isFenceClose = (l, o) => { const m = /^ {0,3}(`{3,}|~{3,})[ \t\r]*$/.exec(l); return Boolean(m && m[1][0] === o.ch && m[1].length >= o.len); };
const tickRunEnd = (s, i) => { while (i < s.length && s.charCodeAt(i) === 96) i++; return i; };
const findTickClose = (s, i, len) => { for (let c = i; (c = s.indexOf("`", c)) !== -1; ) { const e = tickRunEnd(s, c); if (e - c === len) return e; c = e; } return -1; };
const maxBacktickRun = (s) => (s.match(/`+/g) || []).reduce((m, r) => Math.max(m, r.length), 0);
const formatInlineCode = (t) => { const s = String(t), d = "`".repeat(maxBacktickRun(s) + 1); return `${d}${s.startsWith("`") || s.endsWith("`") || (s.length > 1 && s.startsWith(" ") && s.endsWith(" ") && /[^ \n\r]/.test(s)) ? ` ${s} ` : s}${d}`; };
const wrapInDynamicFence = (t, language = "text") => { const s = String(t).replace(/\r?\n$/, ""); const f = "`".repeat(Math.max(3, maxBacktickRun(s) + 1)); return s ? `${f}${language}\n${s}\n${f}` : ""; };
// shortcut: balances CommonMark fences and HTML comments; Types 1/3/4/5 HTML blocks (<pre>/<script>/<style>/<?/<!/<![CDATA[) are out of scope unless needed.
function balanceMarkdownBlock(text) {
  const lines = String(text).split("\n"), noClose = new Set();
  let openFence = null, inComment = 0, inlineTicks = 0, inPara = false;
  const resetPara = () => { inlineTicks = 0; noClose.clear(); inPara = false; };
  const hasClose = (li, ci, len) => {
    if (noClose.has(len)) return false;
    for (let r = li; r < lines.length && (r === li || (!/^(?:[ \t\r]*$| {0,3}(?:>|<!--))/.test(lines[r]) && !parseFenceOpen(lines[r]))); r++) if (findTickClose(lines[r], r === li ? ci : 0, len) !== -1) return true;
    noClose.add(len); return false;
  };
  for (const [li, line] of lines.entries()) {
    if (openFence) { if (isFenceClose(line, openFence)) openFence = null; continue; }
    if (/^[ \t\r]*$/.test(line) || (inComment !== 2 && (/^ {0,3}>/.test(line) || (!inPara && /^(?: {4}|\t)/.test(line))))) { if (inComment === 1) inComment = 0; resetPara(); continue; }
    if (inComment !== 2 && (openFence = parseFenceOpen(line))) { inComment = 0; resetPara(); continue; }
    if (!inComment) { if (/^ {0,3}<!--/.test(line)) resetPara(); else inPara = true; }
    for (let i = 0; i < line.length; ) {
      if (inComment) { const end = line.indexOf("-->", i); if (end === -1) break; inComment = 0; i = end + 3; }
      else if (inlineTicks > 0) { const e = findTickClose(line, i, inlineTicks); if (e === -1) break; inlineTicks = 0; i = e; }
      else if (line[i] === "\\" && i + 1 < line.length) i += 2;
      else if (line.charCodeAt(i) === 96) { const e = tickRunEnd(line, i); if (hasClose(li, e, e - i)) inlineTicks = e - i; i = e; }
      else if (line.startsWith("<!--", i)) { if (line[i + 4] === ">") i += 5; else if (line.startsWith("->", i + 4)) i += 6; else { inComment = /^ {0,3}$/.test(line.slice(0, i)) ? 2 : 1; i += 4; } }
      else i++;
    }
  }
  return openFence ? `${text}\n${openFence.ch.repeat(openFence.len)}` : (inComment ? `${text}\n-->` : text);
}
function stripUserExportXmlWrappers(text) {
  const src = String(text), fences = [], out = [];
  let tag = "\x00F", open = null, buf = [];
  while (src.includes(tag)) tag += "_";
  for (const line of src.split("\n")) {
    if (open) { buf.push(line); if (isFenceClose(line, open)) { out.push(`${tag}${fences.push(buf.join("\n")) - 1}\x00`); open = null; buf = []; } }
    else if ((open = parseFenceOpen(line))) buf = [line];
    else out.push(line);
  }
  if (open) out.push(`${tag}${fences.push(buf.join("\n")) - 1}\x00`);
  let s = out.join("\n");
  for (const name of ["ADDITIONAL_METADATA", "USER_SETTINGS_CHANGE", "USER_REQUEST"]) {
    let cut = 0, m; const cRe = new RegExp(`</${name}>[ \\t\\r]*$`, "gm");
    while ((m = cRe.exec(s))) cut = m.index + m[0].length;
    if (cut) s = s.slice(0, cut).replace(new RegExp(`^[ \\t]*<${name}>([\\s\\S]*?)</${name}>[ \\t\\r]*$`, "gm"), (_, b) => (name === "USER_REQUEST" ? b.replace(/^\r?\n|\r?\n$/g, "") : "")) + s.slice(cut);
  }
  const stripped = stripEdgeBlankLines(s);
  return fences.length ? stripped.replace(new RegExp(`${tag}(\\d+)\x00`, "g"), (_, i) => fences[Number(i)]) : stripped;
}
function stripEdgeBlankLines(s, stripLeading = true) {
  let start = 0, end = s.length;
  if (stripLeading) {
    while (start < end) {
      let i = start;
      while (i < end && (s[i] === " " || s[i] === "\t")) i++;
      if (i < end && s[i] === "\r" && i + 1 < end && s[i + 1] === "\n") start = i + 2;
      else if (i < end && s[i] === "\n") start = i + 1;
      else break;
    }
  }
  while (end > start) {
    let i = end;
    while (i > start && (s[i - 1] === " " || s[i - 1] === "\t")) i--;
    if (i > start && s[i - 1] === "\n") end = (i - 1 > start && s[i - 2] === "\r") ? i - 2 : i - 1;
    else break;
  }
  return start === 0 && end === s.length ? s : s.slice(start, end);
}
const HOST_SYSTEM_MSG_PREAMBLE_RE = /^The following is a <SYSTEM_MESSAGE> not actually sent by the user\.[^\n]*\r?\n(?:[ \t]*\r?\n)*/;
function stripSystemMessageWrappers(text) {
  let s = normalizeLineEndings(text).replace(HOST_SYSTEM_MSG_PREAMBLE_RE, "");
  if (/^[ \t]*<SYSTEM_MESSAGE>[ \t]*\n/.test(s)) {
    const trimmed = stripEdgeBlankLines(s.replace(/^[ \t]*<SYSTEM_MESSAGE>[ \t]*\n/, ""), false);
    const lastNl = trimmed.lastIndexOf("\n");
    s = (lastNl !== -1 && /^[ \t]*<\/SYSTEM_MESSAGE>[ \t]*$/.test(trimmed.slice(lastNl + 1))) ? trimmed.slice(0, lastNl) : trimmed;
  }
  return stripEdgeBlankLines(s);
}

function isManualCompactUserInput(item) {
  if (!item || item.type !== "USER_INPUT" || typeof item.content !== "string") return false;
  if (!/\/compact/i.test(item.content)) return false;
  const unwrapped = stripUserExportXmlWrappers(item.content)
    .replace(/^\s*<USER_REQUEST>\s*/i, "")
    .replace(/\s*<\/USER_REQUEST>\s*$/i, "")
    .trim();
  return /^\/compact(?:\s|$)/i.test(unwrapped);
}

function isRawManualCompactLine(line) {
  if (!line.includes('"USER_INPUT"') || !/\/compact/i.test(line)) return false;
  try {
    return isManualCompactUserInput(JSON.parse(line));
  } catch {
    return false;
  }
}

function nextManualCompactState(prev, item) {
  if (!item || typeof item !== "object") return false;
  if (item.type === "SYSTEM_MESSAGE") return prev;
  return isManualCompactUserInput(item);
}

function nextRawManualCompactState(prev, line) {
  if (prev && line.includes('"SYSTEM_MESSAGE"')) {
    try {
      if (JSON.parse(line)?.type === "SYSTEM_MESSAGE") return true;
    } catch {
      return false;
    }
  }
  return isRawManualCompactLine(line);
}

export function formatTranscriptItem(item, options = {}) {
  const {
    includeThinking = false,
    includeToolCalls = false, toolCallMode = "default",
    fullArgs = false,
    explicitFullArgs = fullArgs,
    full = false,
    field = null,
    fromCompact = false,
    maxContentChars = MAX_TURN_CHARS,
    maxFieldChars = maxContentChars,
    maxThinkingChars = 4000,
    stripBoilerplate = false,
    readableExport = false,
    convId = null,
    snippetMatch = null
  } = options;
  const effectiveItem = fromCompact ? normalizeStepRecordForOutput(item, { fromCompact: true }) : item;
  const stepIdx = effectiveItem.step_index !== undefined ? effectiveItem.step_index : "?";
  const role = normalizeRoleLabel(effectiveItem);
  const time = effectiveItem.created_at ? effectiveItem.created_at.replace(/\.\d+Z$/, "Z") : "";
  const timeStr = time ? ` (${time})` : "";
  const compKind = effectiveItem._compactionKind || effectiveItem.compactionKind || null;
  const compactionBadge = compKind === "manual" ? " [manual /compact]" : (compKind === "auto" ? " [auto-compact]" : "");
  const isStructuredErr = isStructuredErrorItem(effectiveItem);
  const isMaskedErr = !isStructuredErr && Boolean(effectiveItem._maskedError);
  const errorBadge = isStructuredErr ? " [ERROR]" : (isMaskedErr ? " [MASKED-ERROR]" : "");

  const normalizedField = field ? String(field).trim() : null;
  if (normalizedField && normalizedField !== "all") {
    const single = formatSingleStepDetail(effectiveItem, stepIdx, normalizedField, {
      capLargeFileBodies: !full && !explicitFullArgs,
      maxFieldChars,
      full,
      fromCompact: false
    });
    return single.text;
  }

  const effectiveFullArgs = options.fullArgs !== undefined ? Boolean(fullArgs) : Boolean(full);
  const parts = [];
  parts.push(`### [Step ${stepIdx} | ${role}]${compactionBadge}${errorBadge}${timeStr}`);

  if (includeThinking && effectiveItem.thinking) {
    const cleanThinking = cleanMessageContent(effectiveItem.thinking, full ? maxContentChars : maxThinkingChars, { full, ...(readableExport ? { formatJsonLines: false, preserveLayout: true } : {}) });
    if (cleanThinking.trim()) {
      const thinkingBody = readableExport ? stripTrailingNewlines(cleanThinking) : cleanThinking.trim();
      parts.push(`> <thinking>\n> ${balanceMarkdownBlock(thinkingBody).split("\n").join("\n> ")}\n> </thinking>`);
    }
  }

  const showTools = toolCallMode === "summary" || (toolCallMode !== "none" && (includeToolCalls || effectiveFullArgs || role === "ASSISTANT"));
  if (showTools && Array.isArray(effectiveItem.tool_calls) && effectiveItem.tool_calls.length > 0) {
    const isSummary = toolCallMode === "summary";
    const tcSummary = effectiveItem.tool_calls.map((tc) => {
      const name = tc.name || tc.tool_name || "unknown_tool";
      if (readableExport && !isSummary) {
        const label = formatInlineCode(String(name).replace(/[\r\n]+/g, " ").trim() || "unknown_tool");
        return `**Tool:** ${label}\n\n${wrapInDynamicFence(JSON.stringify(tc.args || tc.arguments || {}, null, 2), "json")}`;
      }
      if (isSummary) {
        const cleanName = String(name).replace(/[\r\n]+/g, " ").trim() || "unknown_tool";
        const rawSum = (typeof tc.args?.toolSummary === "string" && tc.args.toolSummary.trim()) ? tc.args.toolSummary : (readableExport ? formatL2SafeToolHint(tc.args || tc.arguments) : "");
        const sum = rawSum ? scrubReadableBase64(rawSum, { formatJsonLines: false }).replace(/\s+/g, " ").trim().slice(0, 160) : "";
        return sum ? `- ${formatInlineCode(cleanName)} - ${sum.replace(/(\\*)(`)/g, "$1$1\\$2")}` : `- ${formatInlineCode(cleanName)}`;
      }
      const compactArgs = Object.entries(tc.args || tc.arguments || {})
        .map(([k, v]) => formatArgumentDescriptor(k, v, { fullArgs: effectiveFullArgs, unclampLargeArgs: Boolean(full && explicitFullArgs), fromCompact: false }))
        .join(", ");
      return `- ${formatInlineCode(`${name}(${compactArgs})`)}`;
    });
    const toolSep = readableExport && !isSummary ? "\n\n" : "\n";
    parts.push(`**${isSummary ? "Tool Activity" : "Tool Calls"} (${effectiveItem.tool_calls.length}):**${toolSep}${tcSummary.join(toolSep)}`);
  }

  if (effectiveItem.content) {
    const isDialogue = isDialogueType(effectiveItem);
    let rawContent = effectiveItem.content;
    if (!isDialogue) {
      rawContent = stripBoilerplate && !full
        ? stripSummaryStepBoilerplate(rawContent, { stripWrappers: false, preserveSpillTag: true })
        : stripLeadingHostTimestampHeaders(rawContent);
    }
    const truncationHint = convId && stepIdx !== "?" ? {
      upstream: Array.isArray(effectiveItem.truncated_fields) && effectiveItem.truncated_fields.includes("content"),
      text: `full text: agy-context transcript step ${stepIdx} --id ${convId} --field content`
    } : null;
    const cleaned = cleanMessageContent(rawContent, maxContentChars, { full, truncationHint, snippetMatch, ...(readableExport ? { formatJsonLines: false, preserveLayout: true } : {}) });
    if (cleaned.trim()) {
      parts.push(readableExport ? stripTrailingNewlines(cleaned) : cleaned.trim());
    }
  }

  return parts.join("\n\n");
}

const regexCache = new Map();
const MAX_REGEX_CACHE_ENTRIES = 100;

const MAX_QUERY_REGEX_CHARS = 512;
const MAX_NFA_STATES = 512;
const MATCH_SPAN = Symbol("transcript match span");
const MAX_QUANT_REPEAT = 256;
const REGEX_META_RE = /[.*+?^${}()|[\]\\]/;
const GROUP_NAME_RE = /^[$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]*$/u;
const BRACE_QUANT_RE = /^\{(\d+)(?:,(\d*))?\}/;

const isWordCode = (c) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
const isSpaceCode = (c) => c === 32 || (c >= 9 && c <= 13) || c === 0xa0 || c === 0x2028 || c === 0x2029 || c === 0xfeff;
const isLineTerm = (c) => c === 10 || c === 13 || c === 0x2028 || c === 0x2029;

function matchShorthand(kind, c) {
  if (kind === "d") return c >= 48 && c <= 57;
  if (kind === "D") return !(c >= 48 && c <= 57);
  if (kind === "w") return isWordCode(c);
  if (kind === "W") return !isWordCode(c);
  if (kind === "s") return isSpaceCode(c);
  if (kind === "S") return !isSpaceCode(c);
  return false;
}

function readEscape(pat, idx, inClass) {
  if (idx >= pat.length) return { kind: "unsupported" };
  const ch = pat[idx];
  if (!inClass && ((ch >= "1" && ch <= "9") || ch === "k")) return { kind: "unsupported" };
  if (ch === "p" || ch === "P" || ch === "c") return { kind: "unsupported" };
  if (inClass && ch >= "1" && ch <= "7") return { kind: "unsupported" };
  if (!inClass && (ch === "b" || ch === "B")) return { kind: "assert", op: ch, next: idx + 1 };
  if (ch === "d" || ch === "D" || ch === "w" || ch === "W" || ch === "s" || ch === "S") {
    return { kind: "short", op: ch, next: idx + 1 };
  }
  const ctrl = { t: 9, n: 10, v: 11, f: 12, r: 13, b: 8, "0": 0 };
  if (ch === "0" && pat[idx + 1] >= "0" && pat[idx + 1] <= "7") return { kind: "unsupported" };
  if (ch in ctrl) return { kind: "lit", code: ctrl[ch], next: idx + 1 };
  if (ch === "x" && /^[0-9a-fA-F]{2}/.test(pat.slice(idx + 1, idx + 3))) {
    return { kind: "lit", code: parseInt(pat.slice(idx + 1, idx + 3), 16), next: idx + 3 };
  }
  if (ch === "u" && /^[0-9a-fA-F]{4}/.test(pat.slice(idx + 1, idx + 5))) {
    return { kind: "lit", code: parseInt(pat.slice(idx + 1, idx + 5), 16), next: idx + 5 };
  }
  return { kind: "lit", code: ch.charCodeAt(0), next: idx + 1 };
}

const SHORT_BIT = { d: 1, D: 2, w: 4, W: 8, s: 16, S: 32 };

function foldNonAscii(code) {
  const ch = String.fromCharCode(code);
  const lc = ch.toLowerCase();
  const uc = ch.toUpperCase();
  const lo = lc.length === 1 ? lc.charCodeAt(0) : code;
  const hi = uc.length === 1 ? uc.charCodeAt(0) : code;
  return [
    code >= 128 && lo < 128 ? code : lo,
    code >= 128 && hi < 128 ? code : hi
  ];
}

function inRanges(ranges, x) {
  let lo = 0, hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const r = ranges[mid];
    if (x < r[0]) hi = mid - 1;
    else if (x > r[1]) lo = mid + 1;
    else return true;
  }
  return false;
}

function makeCharClassPred(pat, startIdx) {
  let i = startIdx + 1;
  const neg = pat[i] === "^";
  if (neg) i++;
  const rawRanges = [];
  let shortMask = 0;
  const addSingle = (code) => {
    rawRanges.push([code, code]);
    if (code >= 128) {
      const [lo, hi] = foldNonAscii(code);
      if (lo !== code) rawRanges.push([lo, lo]);
      if (hi !== code && hi !== lo) rawRanges.push([hi, hi]);
    }
  };
  while (i < pat.length && pat[i] !== "]") {
    let item;
    if (pat[i] === "\\") {
      item = readEscape(pat, i + 1, true);
      if (item.kind === "unsupported") return null;
      i = item.next;
    } else {
      item = { kind: "lit", code: pat.charCodeAt(i) };
      i++;
    }
    if (item.kind === "lit" && pat[i] === "-" && i + 1 < pat.length && pat[i + 1] !== "]") {
      i++;
      let rhs;
      if (pat[i] === "\\") {
        rhs = readEscape(pat, i + 1, true);
        if (rhs.kind === "unsupported") return null;
        i = rhs.next;
      } else {
        rhs = { kind: "lit", code: pat.charCodeAt(i) };
        i++;
      }
      if (rhs.kind === "lit") {
        if (rhs.code < item.code) return null;
        if (rhs.code === item.code) addSingle(item.code);
        else rawRanges.push([item.code, rhs.code]);
        continue;
      }
      // Annex-B literal '-' before shorthand class (e.g. [a-\d])
      addSingle(item.code);
      rawRanges.push([45, 45]);
      shortMask |= SHORT_BIT[rhs.op] || 0;
      continue;
    }
    if (item.kind === "lit") addSingle(item.code);
    else if (item.kind === "short") shortMask |= SHORT_BIT[item.op] || 0;
  }
  if (i >= pat.length || pat[i] !== "]") return null;

  rawRanges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged = [];
  for (const r of rawRanges) {
    if (merged.length > 0 && r[0] <= merged[merged.length - 1][1] + 1) {
      if (r[1] > merged[merged.length - 1][1]) merged[merged.length - 1][1] = r[1];
    } else {
      merged.push([r[0], r[1]]);
    }
  }

  const ascii = new Uint8Array(128);
  const nonAscii = [];
  for (const [lo, hi] of merged) {
    if (lo < 128) {
      const end = hi < 127 ? hi : 127;
      for (let c = lo; c <= end; c++) {
        ascii[c] = 1;
        if (c >= 65 && c <= 90) ascii[c + 32] = 1;
        else if (c >= 97 && c <= 122) ascii[c - 32] = 1;
      }
    }
    if (hi >= 128) nonAscii.push([lo > 128 ? lo : 128, hi]);
  }
  if (shortMask) {
    for (let c = 0; c < 128; c++) {
      if (ascii[c]) continue;
      const isD = c >= 48 && c <= 57;
      const isW = isWordCode(c);
      const isS = isSpaceCode(c);
      if (
        ((shortMask & 1) && isD) || ((shortMask & 2) && !isD) ||
        ((shortMask & 4) && isW) || ((shortMask & 8) && !isW) ||
        ((shortMask & 16) && isS) || ((shortMask & 32) && !isS)
      ) ascii[c] = 1;
    }
  }
  if (neg) {
    for (let c = 0; c < 128; c++) ascii[c] ^= 1;
  }

  let lastC = -1;
  let lastRes = false;
  const pred = (c) => {
    if (c < 128) return ascii[c] === 1;
    if (c === lastC) return lastRes;
    let hit = false;
    if (shortMask) {
      if (shortMask & (2 | 8)) hit = true;
      else if ((shortMask & 16) && isSpaceCode(c)) hit = true;
      else if ((shortMask & 32) && !isSpaceCode(c)) hit = true;
    }
    if (!hit && nonAscii.length > 0) {
      if (inRanges(nonAscii, c)) hit = true;
      else {
        const [lo, hi] = foldNonAscii(c);
        if ((lo !== c && inRanges(nonAscii, lo)) || (hi !== c && hi !== lo && inRanges(nonAscii, hi))) hit = true;
      }
    }
    const res = neg ? !hit : hit;
    lastC = c;
    lastRes = res;
    return res;
  };
  return { pred, next: i + 1 };
}

function canonCode(code) {
  if (code >= 97 && code <= 122) return code - 32;
  if (code < 128) return code;
  const uc = String.fromCharCode(code).toUpperCase();
  if (uc.length !== 1) return code;
  const cu = uc.charCodeAt(0);
  return cu < 128 ? code : cu;
}

function charPred(code) {
  const target = canonCode(code);
  return (c) => canonCode(c) === target;
}

function decodeGroupName(raw) {
  if (!raw) return null;
  let out = "";
  for (let i = 0; i < raw.length;) {
    if (raw[i] !== "\\") {
      const cp = raw.codePointAt(i);
      if (cp >= 0xd800 && cp <= 0xdfff) return null;
      out += String.fromCodePoint(cp);
      i += cp > 0xffff ? 2 : 1;
      continue;
    }
    if (raw[i + 1] !== "u") return null;
    if (raw[i + 2] === "{") {
      const close = raw.indexOf("}", i + 3);
      if (close === -1) return null;
      const hex = raw.slice(i + 3, close);
      if (!/^[0-9a-fA-F]+$/.test(hex) || hex.replace(/^0+/, "").length > 6) return null;
      const cp = parseInt(hex, 16);
      if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return null;
      out += String.fromCodePoint(cp);
      i = close + 1;
    } else {
      const m = /^\\u([0-9a-fA-F]{4})(?:\\u([0-9a-fA-F]{4}))?/.exec(raw.slice(i));
      if (!m) return null;
      const u1 = parseInt(m[1], 16), u2 = m[2] ? parseInt(m[2], 16) : -1;
      if (u1 >= 0xdc00 && u1 <= 0xdfff) return null;
      if (u1 >= 0xd800 && u1 <= 0xdbff) {
        if (u2 < 0xdc00 || u2 > 0xdfff) return null;
        out += String.fromCharCode(u1, u2); i += 12;
      } else { out += String.fromCharCode(u1); i += 6; }
    }
  }
  return GROUP_NAME_RE.test(out) ? out : null;
}

// Bounded Thompson NFA compiler + simulator: guaranteed O(states * str.length) worst-case time, zero backtracking
function compileLinearNfa(pat) {
  let pos = 0;
  function parseAlt(activeGroups) {
    const branch0Groups = new Set(activeGroups);
    const first = parseSeq(branch0Groups);
    if (!first) return null;
    const branches = [first];
    const allBranchGroups = new Set(branch0Groups);
    while (pos < pat.length && pat[pos] === "|") {
      pos++;
      const branchGroups = new Set(activeGroups);
      const b = parseSeq(branchGroups);
      if (!b) return null;
      branches.push(b);
      for (const g of branchGroups) allBranchGroups.add(g);
    }
    for (const g of allBranchGroups) activeGroups.add(g);
    return branches.length === 1 ? branches[0] : { type: "alt", branches };
  }
  function parseSeq(seqGroups) {
    const items = [];
    while (pos < pat.length && pat[pos] !== "|" && pat[pos] !== ")") {
      const atom = parseAtom(seqGroups);
      if (!atom) return null;
      items.push(parseQuant(atom));
      if (!items[items.length - 1]) return null;
    }
    return items.length === 1 ? items[0] : { type: "seq", items };
  }
  function parseAtom(seqGroups) {
    const ch = pat[pos];
    if (ch === "(") {
      pos++;
      if (pat[pos] === "?") {
        if (pat[pos + 1] === ":") pos += 2;
        else if (pat[pos + 1] === "<" && pat[pos + 2] !== "=" && pat[pos + 2] !== "!") {
          const gt = pat.indexOf(">", pos + 2);
          if (gt === -1) return null;
          const gName = decodeGroupName(pat.slice(pos + 2, gt));
          if (!gName || seqGroups.has(gName)) return null;
          seqGroups.add(gName);
          pos = gt + 1;
        } else return null; // lookarounds unsupported -> literal fallback
      }
      const inner = parseAlt(seqGroups);
      if (!inner || pat[pos] !== ")") return null;
      pos++;
      return { type: "group", node: inner };
    }
    if (ch === "[") {
      const cls = makeCharClassPred(pat, pos);
      if (!cls) return null;
      pos = cls.next;
      return { type: "pred", pred: cls.pred };
    }
    if (ch === "\\") {
      const esc = readEscape(pat, pos + 1, false);
      if (esc.kind === "unsupported") return null;
      pos = esc.next;
      if (esc.kind === "assert") return { type: "assert", op: esc.op };
      if (esc.kind === "short") return { type: "pred", pred: (c) => matchShorthand(esc.op, c) };
      return { type: "pred", pred: charPred(esc.code) };
    }
    if (ch === ".") { pos++; return { type: "pred", pred: (c) => !isLineTerm(c) }; }
    if (ch === "^" || ch === "$") { pos++; return { type: "assert", op: ch }; }
    if (ch === "*" || ch === "+" || ch === "?" || (ch === "{" && BRACE_QUANT_RE.test(pat.slice(pos)))) return null;
    pos++;
    return { type: "pred", pred: charPred(ch.charCodeAt(0)) };
  }
  function parseQuant(node) {
    if (pos >= pat.length) return node;
    const ch = pat[pos];
    let min = -1, max = -1;
    if (ch === "?") { min = 0; max = 1; pos++; }
    else if (ch === "*") { min = 0; max = Infinity; pos++; }
    else if (ch === "+") { min = 1; max = Infinity; pos++; }
    else if (ch === "{") {
      const m = BRACE_QUANT_RE.exec(pat.slice(pos));
      if (m) {
        min = Number(m[1]);
        max = m[0].includes(",") ? (m[2] === "" ? Infinity : Number(m[2])) : min;
        if (max < min || min > MAX_QUANT_REPEAT || (Number.isFinite(max) && max > MAX_QUANT_REPEAT)) return null;
        pos += m[0].length;
      }
    }
    if (min === -1) return node;
    if (node.type === "assert") return null;
    if (pat[pos] === "?") pos++;
    if (pos < pat.length) {
      const nextCh = pat[pos];
      if (nextCh === "*" || nextCh === "+" || nextCh === "?" || (nextCh === "{" && BRACE_QUANT_RE.test(pat.slice(pos)))) {
        return null;
      }
    }
    return { type: "quant", node, min, max };
  }

  const ast = parseAlt(new Set());
  if (!ast || pos !== pat.length) return null;

  // States: { kind: "pred"|"assert"|"split"|"match", pred?, op?, out1, out2 }
  const states = [];
  let buildOps = 0;
  const MAX_BUILD_OPS = MAX_NFA_STATES * 4;
  const add = (st) => {
    if (states.length >= MAX_NFA_STATES) return -1;
    states.push({ kind: st.kind, pred: st.pred || null, op: st.op || "", out1: st.out1, out2: st.out2 });
    return states.length - 1;
  };
  function build(node, nextState) {
    while (node.type === "group") node = node.node;
    if (nextState < 0 || ++buildOps > MAX_BUILD_OPS) return -1;
    if (node.type === "pred") return add({ kind: "pred", pred: node.pred, out1: nextState, out2: -1 });
    if (node.type === "assert") return add({ kind: "assert", op: node.op, out1: nextState, out2: -1 });
    if (node.type === "seq") {
      let cur = nextState;
      for (let i = node.items.length - 1; i >= 0; i--) {
        cur = build(node.items[i], cur);
        if (cur < 0) return -1;
      }
      return cur;
    }
    if (node.type === "alt") {
      let cur = build(node.branches[node.branches.length - 1], nextState);
      if (cur < 0) return -1;
      for (let i = node.branches.length - 2; i >= 0; i--) {
        const b = build(node.branches[i], nextState);
        if (b < 0) return -1;
        cur = add({ kind: "split", out1: b, out2: cur });
        if (cur < 0) return -1;
      }
      return cur;
    }
    if (node.type === "quant") {
      let cur = nextState;
      if (node.max === Infinity) {
        const splitIdx = add({ kind: "split", out1: -1, out2: cur });
        if (splitIdx < 0) return -1;
        const body = build(node.node, splitIdx);
        if (body < 0) return -1;
        states[splitIdx].out1 = body;
        cur = splitIdx;
      } else {
        for (let k = node.min; k < node.max; k++) {
          const optBody = build(node.node, cur);
          if (optBody < 0) return -1;
          cur = add({ kind: "split", out1: optBody, out2: cur });
          if (cur < 0) return -1;
        }
      }
      for (let k = 0; k < node.min; k++) {
        cur = build(node.node, cur);
        if (cur < 0) return -1;
      }
      return cur;
    }
    return -1;
  }

  const matchState = add({ kind: "match", out1: -1, out2: -1 });
  const startState = build(ast, matchState);
  if (startState < 0) return null;

  const n = states.length;
  const seen = new Int32Array(n);
  const stack = new Int32Array(n * 2 + 2);
  let curr = new Int32Array(n);
  let next = new Int32Array(n);
  let gen = 0;

  function stepEps(list, listLen, initState, str, idx, origins, origin = idx) {
    let sp = 0;
    stack[sp++] = initState;
    while (sp > 0) {
      const s = stack[--sp];
      if (s < 0 || seen[s] === gen) continue;
      seen[s] = gen;
      const st = states[s];
      if (st.kind === "match") return -1;
      if (st.kind === "split") {
        if (st.out2 >= 0) stack[sp++] = st.out2;
        if (st.out1 >= 0) stack[sp++] = st.out1;
      } else if (st.kind === "assert") {
        let ok = false;
        if (st.op === "^") ok = idx === 0;
        else if (st.op === "$") ok = idx === str.length;
        else {
          const prevW = idx > 0 && isWordCode(str.charCodeAt(idx - 1));
          const nextW = idx < str.length && isWordCode(str.charCodeAt(idx));
          ok = st.op === "b" ? prevW !== nextW : prevW === nextW;
        }
        if (ok && st.out1 >= 0) stack[sp++] = st.out1;
      } else {
        list[listLen++] = s;
        if (origins) origins[s] = origin;
      }
    }
    return listLen;
  }

  return {
    source: pat,
    flags: "i",
    test(input, mode = null) {
      const str = typeof input === "string" ? input : String(input);
      const len = str.length;
      let origins = mode === MATCH_SPAN ? new Int32Array(n) : null;
      let nextOrigins = origins ? new Int32Array(n) : null;
      if (++gen >= 0x7ffffff0) { seen.fill(0); gen = 1; }
      let currLen = stepEps(curr, 0, startState, str, 0, origins);
      if (currLen < 0) return origins ? { index: 0, end: 0 } : true;
      for (let i = 0; i < len; i++) {
        const c = str.charCodeAt(i);
        if (++gen >= 0x7ffffff0) { seen.fill(0); gen = 1; }
        let nextLen = 0;
        for (let j = 0; j < currLen; j++) {
          const st = states[curr[j]];
          if (st.pred(c)) {
            const out = st.out1;
            if (out >= 0 && seen[out] !== gen) {
              const origin = origins?.[curr[j]];
              if (states[out].kind === "pred") {
                seen[out] = gen;
                next[nextLen++] = out;
                if (nextOrigins) nextOrigins[out] = origin;
              } else {
                nextLen = stepEps(next, nextLen, out, str, i + 1, nextOrigins, origin);
                if (nextLen < 0) return origins ? { index: origin, end: i + 1 } : true;
              }
            }
          }
        }
        nextLen = stepEps(next, nextLen, startState, str, i + 1, nextOrigins);
        if (nextLen < 0) return origins ? { index: i + 1, end: i + 1 } : true;
        const tmp = curr; curr = next; next = tmp;
        const priorOrigins = origins; origins = nextOrigins; nextOrigins = priorOrigins;
        currLen = nextLen;
      }
      return false;
    },
    toString() { return `/${pat}/i`; }
  };
}

function makeLiteralMatcher(pat) {
  const pLen = pat.length;
  const needle = new Uint16Array(pLen);
  for (let i = 0; i < pLen; i++) needle[i] = canonCode(pat.charCodeAt(i));
  const lps = new Int32Array(pLen);
  for (let i = 1, len = 0; i < pLen;) {
    if (needle[i] === needle[len]) lps[i++] = ++len;
    else if (len > 0) len = lps[len - 1];
    else lps[i++] = 0;
  }
  const n0 = needle[0];
  return {
    source: pat,
    flags: "i",
    test(input, mode = null) {
      const str = typeof input === "string" ? input : String(input);
      const sLen = str.length;
      if (sLen < pLen) return false;
      if (pLen === 1) {
        for (let i = 0; i < sLen; i++) {
          if (canonCode(str.charCodeAt(i)) === n0) return mode === MATCH_SPAN ? { index: i, end: i + 1 } : true;
        }
        return false;
      }
      let j = 0;
      for (let i = 0; i < sLen; i++) {
        const c = canonCode(str.charCodeAt(i));
        while (j > 0 && c !== needle[j]) j = lps[j - 1];
        if (c === needle[j] && ++j === pLen) return mode === MATCH_SPAN ? { index: i - pLen + 1, end: i + 1 } : true;
      }
      return false;
    },
    toString() { return `/${pat}/i`; }
  };
}

/**
 * Compile a transcript query into a cached, zero-backtracking case-insensitive matcher.
 * Intentional public contract: returns `{ source: string, flags: "i", test(input: string): boolean, toString(): string }`
 * (not a native `RegExp` instance and without `.exec()`) for both bounded NFA regexes and KMP literal queries,
 * or `null` when `pattern` is empty or not a string.
 */
export function getCompiledRegex(pattern) {
  if (!pattern || typeof pattern !== "string") return null;
  const cached = regexCache.get(pattern);
  if (cached) return cached;

  let rx;
  if (pattern.length > MAX_QUERY_REGEX_CHARS || !REGEX_META_RE.test(pattern)) {
    rx = makeLiteralMatcher(pattern);
  } else {
    rx = compileLinearNfa(pattern) || makeLiteralMatcher(pattern);
  }

  if (regexCache.size >= MAX_REGEX_CACHE_ENTRIES) {
    const firstKey = regexCache.keys().next().value;
    regexCache.delete(firstKey);
  }
  regexCache.set(pattern, rx);
  return rx;
}

function resolveToolArgsObj(tc) {
  if (tc?.args && typeof tc.args === "object" && !Array.isArray(tc.args)) return tc.args;
  return tc?.arguments && typeof tc.arguments === "object" && !Array.isArray(tc.arguments) ? tc.arguments : null;
}

function extractToolCallHint(tc, fromCompact = false) {
  const rawArgs = resolveToolArgsObj(tc);
  if (!rawArgs) return null;
  const str = (v) => (typeof v === "string" ? (fromCompact ? unwrapCompactArgValue(v) : v).trim() : "");
  const posInt = (v) => {
    if (typeof v !== "string" && typeof v !== "number") return null;
    const raw = typeof v === "string" ? str(v) : v;
    if (raw === "" || raw === "null") return null;
    const n = Number(raw);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  };
  const clean = (s, maxLen, isPath = false) => {
    const flat = scrubInlineBase64(normalizeLineEndings(String(s))).replace(/\s+/g, " ").trim();
    return flat ? elideArgString(flat, maxLen, isPath) : null;
  };
  const summary = str(rawArgs.toolSummary);
  if (summary) return clean(summary, 55);
  for (const k of PATH_ARG_KEYS) {
    const rawPath = str(rawArgs[k]);
    if (rawPath) {
      const shortPath = rawPath.split(/[\\/]+/).filter(Boolean).slice(-3).join("/") || rawPath;
      const sLine = posInt(rawArgs.StartLine), eLine = posInt(rawArgs.EndLine);
      const range = sLine != null || eLine != null ? ` L${sLine ?? ""}-${eLine ?? ""}` : "";
      const elided = clean(shortPath, Math.max(12, 55 - range.length), true);
      return elided ? `${elided}${range}` : null;
    }
  }
  const cmd = str(rawArgs.CommandLine);
  if (cmd) {
    const firstLine = normalizeLineEndings(cmd).split("\n").map((l) => l.trim()).find(Boolean) || "";
    return clean(firstLine, 50);
  }
  return null;
}

function updateLastToolPlanner(current, item, fromCompact = false) {
  if (item?.type === "PLANNER_RESPONSE" && Array.isArray(item.tool_calls) && item.tool_calls.length > 0 && Number.isInteger(item.step_index)) {
    const calls = item.tool_calls.map((tc) => {
      const name = String(tc?.name || tc?.tool_name || "tool").replace(/[\r\n]+/g, " ").trim() || "tool";
      const rawArgs = resolveToolArgsObj(tc);
      const cmdRaw = name === "run_command" && typeof rawArgs?.CommandLine === "string"
        ? (fromCompact ? unwrapCompactArgValue(rawArgs.CommandLine) : rawArgs.CommandLine)
        : "";
      return {
        name,
        hint: extractToolCallHint(tc, fromCompact),
        masksExit: Boolean(cmdRaw && SHELL_EXIT_MASK_RE.test(cmdRaw))
      };
    });
    return {
      stepIndex: item.step_index,
      toolCount: calls.length,
      singleToolName: calls.length === 1 ? calls[0].name : null,
      calls,
      resultCount: 0,
      sawSkip: false
    };
  }
  return item && (item.type === "USER_INPUT" || item.type === "CHECKPOINT" || item.type === "PLANNER_RESPONSE") ? null : current;
}

function resolvePrecedingToolSlot(planner, item) {
  if (!planner || !(item?.type === "GENERIC" || item?.type === "TOOL_RESULT")) return null;
  const idx = planner.sawSkip ? -1 : planner.resultCount++;
  const matched = idx >= 0 && idx < planner.calls.length ? planner.calls[idx] : null;
  return {
    stepIndex: planner.stepIndex,
    toolCount: planner.toolCount,
    singleToolName: planner.singleToolName,
    ...(matched ? {
      callIndex: idx,
      toolName: matched.name,
      ...(matched.hint ? { toolSummary: matched.hint } : {}),
      ...(matched.masksExit ? { masksExit: true } : {})
    } : {})
  };
}

const precedingToolJsonMeta = (pt) => (pt && pt.stepIndex !== undefined ? {
  precedingToolStep: pt.stepIndex,
  precedingToolCount: pt.toolCount,
  ...(pt.callIndex !== undefined ? { precedingToolCallIndex: pt.callIndex, precedingToolName: pt.toolName } : {}),
  ...(pt.toolSummary ? { precedingToolSummary: pt.toolSummary } : {})
} : {});

async function batchFindFullSteps(fullPath, stepIndicesSet, outMeta = null, fromCompact = false) {
  const result = new Map();
  if (!stepIndicesSet || stepIndicesSet.size === 0 || !fullPath) return result;

  let fileStream;
  let rl;
  let lastToolPlanner = null;
  const rangeTracker = createStepRangeTracker();
  let totalRecords = 0;
  try {
    fileStream = fs.createReadStream(fullPath, { encoding: "utf-8" });
    rl = readline.createInterface({ input: fileStream, crlfDelay: Infinity });

    for await (const line of rl) {
      if (!line.trim()) continue;
      try {
        const item = JSON.parse(line);
        totalRecords++;
        rangeTracker.observe(item.step_index);
        lastToolPlanner = updateLastToolPlanner(lastToolPlanner, item, fromCompact);
        const resolvedPt = outMeta ? resolvePrecedingToolSlot(lastToolPlanner, item) : null;
        if (stepIndicesSet.has(item.step_index)) {
          result.set(item.step_index, item);
          if (outMeta) {
            if (resolvedPt) {
              outMeta.precedingTools.set(item.step_index, resolvedPt);
            } else {
              outMeta.precedingTools.delete(item.step_index);
            }
          }
          if (result.size >= stepIndicesSet.size) {
            break;
          }
        }
      } catch {}
    }
  } catch {} finally {
    if (rl) rl.close();
    if (fileStream) fileStream.destroy();
  }
  const range = rangeTracker.summary();
  if (outMeta && totalRecords > 0 && range.hasRange) {
    outMeta.minStep = Math.min(outMeta.minStep, range.min);
    outMeta.maxStep = Math.max(outMeta.maxStep, range.max);
    outMeta.totalRecords = Math.max(outMeta.totalRecords, totalRecords);
  }
  return result;
}

function itemMatchesRole(item, roleSet, matchAllRoles) {
  if (matchAllRoles) return true;
  const type = String(item.type || "").toUpperCase();
  if (roleSet.has("user") && type === "USER_INPUT") return true;
  if (roleSet.has("assistant") && type === "PLANNER_RESPONSE") return true;
  if (roleSet.has("subagent") && type === "SUBAGENT_RESPONSE") return true;
  if (roleSet.has("generic") && type === "GENERIC") return true;
  if (roleSet.has("system") && type === "SYSTEM_MESSAGE") return true;
  if (roleSet.has("checkpoint") && type === "CHECKPOINT") return true;
  if (roleSet.has("tool") && Array.isArray(item.tool_calls) && item.tool_calls.length > 0) return true;
  if (roleSet.has("error") && isStructuredErrorItem(item)) return true;
  return false;
}

function itemMatchesQuery(item, queryRegex, { includeThinking = false } = {}) {
  if (!queryRegex) return true;
  if (!item || typeof item !== "object" || Array.isArray(item)) return false;
  if (typeof item.content === "string" && queryRegex.test(item.content)) return true;
  if (item.content && typeof item.content !== "string" && queryRegex.test(JSON.stringify(item.content))) return true;
  if (includeThinking && typeof item.thinking === "string" && queryRegex.test(item.thinking)) return true;
  if (Array.isArray(item.tool_calls) && item.tool_calls.length > 0 && queryRegex.test(JSON.stringify(item.tool_calls))) return true;
  return false;
}

/**
 * Bounded streaming reader for Antigravity compact & full transcripts.
 */
function isSubstantiveWorkerPromptItem(item) {
  if (!item) return false;
  const isSystem = item.type === "SYSTEM_MESSAGE" || item.source === "SYSTEM";
  if (!isSystem) return false;
  const content = typeof item.content === "string" ? item.content : "";
  if (!content.trim()) return false;
  if (content.includes("content=[swarm] new board message")) return false;
  return true;
}

/**
 * Streams a transcript file, optionally clamping turns and content lengths.
 */
export async function readTranscript({
  conversationId,
  filePath: explicitFile,
  mode = "compact",
  lastTurns = 3,
  offset,
  limit,
  includeThinking = false,
  full = false,
  maxOutputChars,
  allowExternalPaths = false
} = {}) {
  const effectiveMode = full && mode === "compact" ? "full" : mode;
  const resolved = resolveTranscriptPath(conversationId, effectiveMode, {
    explicitFile,
    allowExternalPaths,
    subcommand: "read"
  });
  if (resolved.error) {
    return { isError: true, text: resolved.error, error: resolved.error, candidates: resolved.candidates };
  }

  const { filePath, convId } = resolved;
  const hasExplicitPagination = offset !== undefined || limit !== undefined;
  const parsedLastTurns = Number(lastTurns);
  const effectiveLastTurns = Number.isFinite(parsedLastTurns) ? parsedLastTurns : 3;

  const pageOffset = Math.max(0, Math.floor(Number(offset) || 0));
  const pageLimit = Math.min(MAX_BOUNDED_READ_STEPS, Math.max(1, Math.floor(Number(limit) || 50)));
  const ringCap = effectiveLastTurns > 0
    ? Math.min(2000, Math.max(100, effectiveLastTurns * 25))
    : MAX_BOUNDED_READ_STEPS;

  const ringBuffer = hasExplicitPagination ? null : new CircularRingBuffer(ringCap);
  const turnStartRing = ringBuffer && effectiveLastTurns > 0
    ? new CircularRingBuffer(Math.min(ringCap, effectiveLastTurns))
    : null;
  let userTurnCount = 0;
  const pageLines = hasExplicitPagination ? [] : null;
  let hasMorePaged = false;

  let fileStream;
  let rl;
  let totalStepsCount = 0;
  let prevWasManualCompact = false;

  try {
    fileStream = fs.createReadStream(filePath, { encoding: "utf-8" });
    rl = readline.createInterface({ input: fileStream, crlfDelay: Infinity });
    for await (const line of rl) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const wasPrevManualCompact = prevWasManualCompact;
      prevWasManualCompact = nextRawManualCompactState(prevWasManualCompact, trimmed);
      if (hasExplicitPagination) {
        if (totalStepsCount >= pageOffset) {
          if (pageLines.length < pageLimit) {
            pageLines.push({ raw: trimmed, fileOrdinal: totalStepsCount, prevWasManualCompact: wasPrevManualCompact });
          } else {
            hasMorePaged = true;
            totalStepsCount++;
            break;
          }
        }
        totalStepsCount++;
      } else {
        ringBuffer.push({ raw: trimmed, fileOrdinal: totalStepsCount, prevWasManualCompact: wasPrevManualCompact });
        if (turnStartRing && trimmed.includes('"USER_INPUT"')) {
          try {
            if (JSON.parse(trimmed)?.type === "USER_INPUT") {
              turnStartRing.push(totalStepsCount);
              userTurnCount++;
            }
          } catch {
            // Tolerate incomplete writes just as the window parser does.
          }
        }
        totalStepsCount++;
      }
    }
  } catch (err) {
    const msg = `Error reading transcript stream: ${err.message}`;
    return { isError: true, text: msg, error: msg };
  } finally {
    if (rl) rl.close();
    if (fileStream) fileStream.destroy();
  }

  if (totalStepsCount === 0) {
    const msg = `Transcript is empty at: ${filePath}`;
    return { convId, filePath, mode: effectiveMode, totalSteps: 0, selectedSteps: 0, displayedSteps: 0, clamped: false, nextCursor: null, steps: [], text: msg };
  }

  const rawEntries = hasExplicitPagination ? pageLines : ringBuffer.toArray();
  const items = [];
  const fileOrdinalMap = new WeakMap();
  for (let i = 0; i < rawEntries.length; i++) {
    try {
      const parsed = JSON.parse(rawEntries[i].raw);
      parsed._fileOrd = rawEntries[i].fileOrdinal;
      if (parsed.type === "CHECKPOINT") {
        parsed._compactionKind = rawEntries[i].prevWasManualCompact ? "manual" : "auto";
      }
      fileOrdinalMap.set(parsed, rawEntries[i].fileOrdinal);
      items.push(parsed);
    } catch {
      // Tolerates incomplete trailing flushes during concurrent writes
    }
  }

  let selected = items;
  let turnWindowClipped = false;
  if (userTurnCount > 0) {
    const windowStart = rawEntries[0].fileOrdinal;
    const earliestTurn = effectiveLastTurns > ringCap && userTurnCount > ringCap
      ? -1
      : turnStartRing.toArray()[0];
    turnWindowClipped = earliestTurn < windowStart;
    selected = items.filter((it) => it._fileOrd >= earliestTurn);
  } else if (turnStartRing) {
    const workerPromptItems = items.filter((it) => isSubstantiveWorkerPromptItem(it));
    const turnItems = workerPromptItems.length > 0
      ? workerPromptItems
      : items.filter((it) => it.type === "PLANNER_RESPONSE");
    const cutoff = Math.max(0, turnItems.length - effectiveLastTurns);
    const anchor = turnItems[cutoff];
    if (anchor) {
      const minOrd = anchor._fileOrd ?? 0;
      selected = items.filter((it) => (it._fileOrd ?? 0) >= minOrd);
    }
  }

  const fromCompact = !filePath.endsWith("transcript_full.jsonl");
  const fullSteps = new Map();
  const hydrated = new WeakSet();
  if (fromCompact && hasExplicitPagination) {
    const wanted = new Set(items
      .filter((it) => it.step_index !== undefined && Array.isArray(it.truncated_fields) && it.truncated_fields.length > 0)
      .map((it) => it.step_index));
    if (wanted.size > 0) {
      await visitFullSteps(resolveFullSiblingPath(filePath), wanted, (it) => fullSteps.set(it.step_index, it));
    }
  }
  selected = selected.map((it) => {
    const fullItem = fullSteps.get(it.step_index);
    const normalizedItem = normalizeStepRecordForOutput(fullItem || it, { fromCompact: fromCompact && !fullItem });
    if (fullItem) {
      normalizedItem._fileOrd = it._fileOrd;
      hydrated.add(normalizedItem);
    }
    delete normalizedItem._compactionKind;
    if (it._compactionKind) {
      normalizedItem.compactionKind = it._compactionKind;
    }
    if (fileOrdinalMap.has(it)) {
      fileOrdinalMap.set(normalizedItem, fileOrdinalMap.get(it));
    }
    return normalizedItem;
  });

  const parsedMaxChars = Number(maxOutputChars);
  const hasExplicitMaxChars = Number.isFinite(parsedMaxChars) && parsedMaxChars > 0;
  const maxWindowChars = hasExplicitMaxChars
    ? Math.min(MAX_DEEP_OUTPUT_CHARS, Math.floor(parsedMaxChars))
    : (full ? MAX_DEEP_OUTPUT_CHARS : (effectiveMode === "compact" ? INLINE_SAFE_CHARS : MAX_OUTPUT_CHARS));
  const modeSuffix = full
    ? (maxWindowChars >= MAX_DEEP_OUTPUT_CHARS ? " (unclamped)" : ` (capped at ${maxWindowChars} B)`)
    : "";
  const buildHeader = (displayedCount) => {
    const scopeDesc = hasExplicitPagination
      ? `page offset=${pageOffset}, limit=${pageLimit}`
      : effectiveLastTurns > 0
        ? `${effectiveLastTurns} turns${turnWindowClipped
          ? `, clipped to ${selected.length} steps because the earliest turn starts before this window; page with --offset/--limit` : ""}`
        : `all (bounded window ${selected.length} steps)`;
    return [
      `# Conversation Transcript: \`${convId}\``,
      `- Mode: **${effectiveMode}**${modeSuffix} (${path.basename(filePath)})`,
      `- Total Steps in Log: ${hasExplicitPagination ? `${totalStepsCount}+ (paged)` : totalStepsCount}`,
      `- Displayed Steps: ${displayedCount} (showing last ${scopeDesc})`,
      "",
      "---",
      ""
    ].join("\n");
  };

  // Reserve exact header space + footer reserve based on UTF-8 bytes
  const headerBytes = utf8ByteLength(buildHeader(selected.length)) + 16;
  const footerReserve = 240;
  const effectiveBudget = Math.max(0, maxWindowChars - footerReserve);

  const formatReadBlock = (item) => {
    const isDialogueTurn =
      item.type === "USER_INPUT" ||
      item.type === "PLANNER_RESPONSE" ||
      item.type === "SUBAGENT_RESPONSE";
    return formatTranscriptItem(item, {
      includeThinking,
      includeToolCalls: true,
      convId,
      fullArgs: Boolean(full),
      explicitFullArgs: Boolean(full),
      full: Boolean(full),
      stripBoilerplate: effectiveMode === "compact" && !full,
      maxContentChars: full
        ? maxWindowChars
        : (effectiveMode === "compact" && !isDialogueTurn && !hydrated.has(item) ? 750 : MAX_TURN_CHARS),
      maxThinkingChars: full ? maxWindowChars : 4000
    });
  };

  const {
    blocks: formattedBlocks,
    displayed: displayedItems,
    clamped
  } = clampRenderedBlocksToBudget(selected, {
    direction: hasExplicitPagination ? "forward" : "backward",
    headerBytes,
    effectiveBudget,
    overflowSuffix: (item) => item.step_index === undefined
      ? "\n... [Block truncated to inline ceiling]"
      : `\n... [Block truncated to inline ceiling; full step: agy-context transcript step ${item.step_index} --id ${convId} --field content]`,
    render: formatReadBlock
  });

  let nextCursor = null;
  if (hasExplicitPagination && (clamped || hasMorePaged)) {
    const nextOrd = displayedItems.length > 0
      ? (fileOrdinalMap.get(displayedItems[displayedItems.length - 1]) ?? (pageOffset + displayedItems.length - 1)) + 1
      : pageOffset + pageLimit;
    nextCursor = { offset: nextOrd, limit: pageLimit };
  } else if (!hasExplicitPagination && clamped && displayedItems.length > 0) {
    const firstOrd = fileOrdinalMap.get(displayedItems[0]) ?? 0;
    if (firstOrd > 0) {
      const prevLimit = Math.min(MAX_BOUNDED_READ_STEPS, firstOrd);
      nextCursor = { offset: 0, limit: prevLimit };
    }
  }

  const header = buildHeader(formattedBlocks.length);
  let fullOutput = header + formattedBlocks.join("\n\n---\n\n");
  if (clamped || (hasExplicitPagination && hasMorePaged)) {
    const ceilingLabel = full
      ? `${(maxWindowChars / 1024).toFixed(0)} KB deep`
      : effectiveMode === "compact"
        ? `${(maxWindowChars / 1024).toFixed(1)} KB inline`
        : `${(maxWindowChars / 1024).toFixed(0)} KB`;
    const nextHint = nextCursor
      ? `; next: \`--offset ${nextCursor.offset} --limit ${nextCursor.limit}\``
      : "";
    const reasonPrefix = clamped
      ? `Transcript display clamped at ${ceilingLabel} ceiling`
      : `More steps follow (${pageOffset}..${pageOffset + displayedItems.length - 1} shown)`;
    fullOutput += `\n\n... [${reasonPrefix}${nextHint}; or use \`agy-context transcript outline --id ${convId}\` / \`--out <path>\`] ...`;
  }

  return {
    convId,
    filePath,
    mode: effectiveMode,
    totalSteps: totalStepsCount,
    selectedSteps: selected.length,
    displayedSteps: formattedBlocks.length,
    clamped: clamped || (hasExplicitPagination && hasMorePaged),
    nextCursor,
    steps: displayedItems,
    text: fullOutput
  };
}

const MAX_BATCH_STEPS = 200;

function parseStepSelector(stepIndex, startStep, endStep, callIndex = undefined) {
  const indexSet = new Set();
  const callSets = new Map();
  let isMulti = false;
  const addCallForStep = (stepNum, callNum) => {
    let s = callSets.get(stepNum);
    if (!s) { s = new Set(); callSets.set(stepNum, s); }
    s.add(callNum);
  };

  const hasStart = startStep !== undefined && startStep !== null && startStep !== "";
  const hasEnd = endStep !== undefined && endStep !== null && endStep !== "";

  if (hasStart || hasEnd) {
    if (!hasStart || !hasEnd) {
      return { error: "Error: Both '--start' and '--end' must be provided when specifying a step range." };
    }
    const s = Number(startStep);
    const e = Number(endStep);
    if (!Number.isInteger(s) || !Number.isInteger(e) || s < 0 || e < s) {
      return { error: `Error: Invalid step range start=${startStep}, end=${endStep} (expected non-negative integers with end >= start).` };
    }
    if (e - s + 1 > MAX_BATCH_STEPS) {
      return { error: `Error: Step range ${s}..${e} exceeds maximum batch size of ${MAX_BATCH_STEPS} steps.` };
    }
    isMulti = true;
    for (let idx = s; idx <= e; idx++) {
      indexSet.add(idx);
    }
  }

  if (stepIndex !== undefined && stepIndex !== null && stepIndex !== "") {
    if (typeof stepIndex === "number") {
      if (!Number.isInteger(stepIndex) || stepIndex < 0) {
        return { error: `Error: 'stepIndex' must be a non-negative integer (received: ${stepIndex}).` };
      }
      indexSet.add(stepIndex);
    } else if (Array.isArray(stepIndex)) {
      isMulti = true;
      for (const part of stepIndex) {
        const sub = parseStepSelector(part);
        if (sub.error) return sub;
        for (const idx of sub.indices) indexSet.add(idx);
        for (const [k, vals] of sub.callMap.entries()) {
          for (const v of vals) addCallForStep(k, v);
        }
      }
    } else {
      const raw = String(stepIndex).trim();
      const singleCallMatch = raw.match(/^(\d+)#(\d+)$/);
      if (/^\d+$/.test(raw)) {
        indexSet.add(Number(raw));
      } else if (singleCallMatch) {
        const sNum = Number(singleCallMatch[1]);
        indexSet.add(sNum);
        addCallForStep(sNum, Number(singleCallMatch[2]));
      } else if (/^\d+(?:#\d+)?(?:\s*(?:,|-|\.\.)\s*\d+(?:#\d+)?)+$/.test(raw)) {
        isMulti = true;
        const segments = raw.split(",").map((s) => s.trim()).filter(Boolean);
        for (const seg of segments) {
          const rangeMatch = seg.match(/^(\d+)\s*(?:-|\.\.)\s*(\d+)$/);
          const segCallMatch = seg.match(/^(\d+)#(\d+)$/);
          if (rangeMatch) {
            const s = Number(rangeMatch[1]);
            const e = Number(rangeMatch[2]);
            if (e < s) {
              return { error: `Error: Invalid step range '${seg}' (end must be >= start).` };
            }
            if (e - s + 1 > MAX_BATCH_STEPS) {
              return { error: `Error: Step range '${seg}' exceeds maximum batch size of ${MAX_BATCH_STEPS} steps.` };
            }
            for (let idx = s; idx <= e; idx++) indexSet.add(idx);
          } else if (segCallMatch) {
            const sNum = Number(segCallMatch[1]);
            indexSet.add(sNum);
            addCallForStep(sNum, Number(segCallMatch[2]));
          } else if (/^\d+$/.test(seg)) {
            indexSet.add(Number(seg));
          } else {
            return { error: `Error: 'stepIndex' must be a number, step#call, comma-separated list, or range (received: ${stepIndex}).` };
          }
        }
      } else {
        return { error: `Error: 'stepIndex' must be a number (received: ${stepIndex}).` };
      }
    }
  }

  if (indexSet.size === 0) {
    return { error: `Error: 'stepIndex' must be a number (received: ${stepIndex}).` };
  }
  if (indexSet.size > MAX_BATCH_STEPS) {
    return { error: `Error: Requested ${indexSet.size} steps, exceeding maximum batch size of ${MAX_BATCH_STEPS}.` };
  }

  const indices = Array.from(indexSet).sort((a, b) => a - b);
  if (callIndex !== undefined && callIndex !== null && callIndex !== "") {
    const ci = Number(callIndex);
    if (!Number.isInteger(ci) || ci < 0) {
      return { error: `Error: '--call' must be a non-negative integer (received: ${callIndex}).` };
    }
    if (callSets.size > 0) {
      return { error: "Error: Conflicting tool-call selectors: use either '<step>#<call>' or '--call <N>', not both." };
    }
    for (const idx of indices) addCallForStep(idx, ci);
  }

  const callMap = new Map();
  for (const [k, s] of callSets.entries()) {
    callMap.set(k, Array.from(s).sort((a, b) => a - b));
  }
  if (indices.length > 1) isMulti = true;
  else if (indices.length === 1 && !hasStart && !hasEnd) isMulti = false;
  return { indices, isMulti, callMap };
}

function applyLineSlice(str, { headLines, tailLines, lineStart, lineEnd } = {}) {
  if (!str || typeof str !== "string") return { text: str, sliced: false, totalLines: 0, startLine: 0, endLine: 0, isSingleLongLine: false };
  const hasStart = lineStart !== undefined && lineStart !== null && Number.isFinite(Number(lineStart)) && Number(lineStart) > 0;
  const hasEnd = lineEnd !== undefined && lineEnd !== null && Number.isFinite(Number(lineEnd)) && Number(lineEnd) > 0;
  const h = Number(headLines);
  const t = Number(tailLines);
  const hasHead = Number.isFinite(h) && h > 0;
  const hasTail = Number.isFinite(t) && t > 0;

  const trimmedTrailingNl = str.endsWith("\r\n") ? str.slice(0, -2) : (str.endsWith("\n") ? str.slice(0, -1) : str);
  let lines = trimmedTrailingNl.split(/\r?\n/);
  const isSingleLongLine = lines.length === 1 && trimmedTrailingNl.length > 120;
  if (!hasStart && !hasEnd && !hasHead && !hasTail) {
    return { text: str, sliced: false, totalLines: lines.length, startLine: 1, endLine: lines.length, isSingleLongLine };
  }

  if (isSingleLongLine) {
    const chunks = [];
    let start = 0;
    let end = 0;
    let length = 0;
    for (const ch of trimmedTrailingNl) {
      end += ch.length;
      if (++length === 120) {
        chunks.push(trimmedTrailingNl.slice(start, end));
        start = end;
        length = 0;
      }
    }
    if (start < end) chunks.push(trimmedTrailingNl.slice(start, end));
    lines = chunks;
  }

  const totalLines = lines.length;
  let startIdx = 0;
  let endIdx = totalLines;

  if (hasStart || hasEnd) {
    startIdx = hasStart ? Math.min(totalLines, Math.max(0, Math.floor(Number(lineStart)) - 1)) : 0;
    endIdx = hasEnd ? Math.min(totalLines, Math.max(startIdx, Math.floor(Number(lineEnd)))) : totalLines;
  }

  if (startIdx >= totalLines) {
    const reqStart = hasStart ? Math.floor(Number(lineStart)) : 1;
    const reqEnd = hasEnd ? Math.floor(Number(lineEnd)) : totalLines;
    return {
      text: `[No lines in requested range ${reqStart}-${reqEnd} (total lines: ${totalLines})]`,
      sliced: false,
      totalLines,
      startLine: 0,
      endLine: 0,
      isSingleLongLine
    };
  }

  let subset = lines.slice(startIdx, endIdx);
  if (hasHead && subset.length > h) {
    endIdx = startIdx + h;
    subset = subset.slice(0, h);
  }
  if (hasTail && subset.length > t) {
    startIdx = endIdx - t;
    subset = subset.slice(-t);
  }

  const sliced = startIdx > 0 || endIdx < totalLines;
  const joined = isSingleLongLine ? subset.join("") : subset.join("\n");
  return {
    text: joined,
    sliced,
    totalLines,
    startLine: totalLines === 0 ? 0 : startIdx + 1,
    endLine: endIdx,
    isSingleLongLine
  };
}

function clampFieldBody(bodyStr, numIndex, fieldLabel, { maxFieldChars, reserveBytes = 1, isBatch = false, full = false, sliceMeta = null, allowLineNext = true, callHint = null }) {
  const effectiveBody = String(bodyStr);
  const lineInfo = sliceMeta?.sliced ? `\n\n[Lines ${sliceMeta.startLine}-${sliceMeta.endLine} of ${sliceMeta.totalLines}]` : "";
  const fullWithMeta = effectiveBody + lineInfo;
  const maxBodyBytes = Math.max(0, maxFieldChars - reserveBytes);
  if (utf8ByteLength(fullWithMeta) <= maxBodyBytes && fullWithMeta.length <= maxBodyBytes) {
    return { body: fullWithMeta, clamped: false };
  }
  const limitDesc = maxFieldChars >= 2048 ? `${Math.round(maxFieldChars / 1024)} KB` : `${maxFieldChars} chars`;
  const where = isBatch ? `clamped in batch view at ${limitDesc}` : `clamped at ${limitDesc} ${full ? "deep ceiling" : "limit"}`;
  const callOpt = callHint !== null ? `, or --step ${callHint}#<call>` : "";
  const orOpts = full ? "(or --max-chars <N>)" : `(or --out <path> / pipe --full${callOpt})`;
  const lineNotice = (baseStart, shownEnd, total) =>
    `\n... [Lines ${baseStart}-${shownEnd} of ${total}; Step ${numIndex} (${fieldLabel}) ${where}; next: --step ${numIndex} --field ${fieldLabel} --line-start ${shownEnd + 1} ${orOpts}]`;

  if (allowLineNext && sliceMeta && !sliceMeta.isSingleLongLine && sliceMeta.totalLines > 1 && sliceMeta.startLine > 0) {
    const { startLine: baseStart, totalLines } = sliceMeta;
    const bodyLines = (effectiveBody.endsWith("\r\n") ? effectiveBody.slice(0, -2) : (effectiveBody.endsWith("\n") ? effectiveBody.slice(0, -1) : effectiveBody)).split(/\r?\n/);
    const lineBudget = maxBodyBytes - utf8ByteLength(lineNotice(baseStart, totalLines, totalLines));
    if (lineBudget > 0) {
      let used = 0, fit = 0;
      for (let i = 0; i < bodyLines.length; i++) {
        const b = (i ? 1 : 0) + utf8ByteLength(bodyLines[i]);
        if (used + b > lineBudget) break;
        used += b;
        fit = i + 1;
      }
      while (fit > 0) {
        const shownEnd = baseStart + fit - 1;
        const notice = shownEnd < totalLines ? lineNotice(baseStart, shownEnd, totalLines) : "";
        const truncated = notice ? bodyLines.slice(0, fit).join("\n") : "";
        if (notice && utf8ByteLength(truncated) + utf8ByteLength(notice) <= maxBodyBytes) return { body: `${truncated}${notice}`, clamped: true };
        fit--;
      }
    }
  }

  const recovery = isBatch
    ? `run --step ${numIndex} --field ${fieldLabel} --out <path> (or pipe --full)`
    : full
      ? "pass --max-chars <N> or --out <path>"
      : (fieldLabel === "all" && !allowLineNext ? "pass --field content, --field tool_calls, or --out <path>" : (maxFieldChars < INLINE_SAFE_CHARS ? "pass --max-chars <N>, --out <path>, or pipe --full" : "pass --out <path> or pipe --full"));
  const notice = `\n... [Step ${numIndex} (${fieldLabel}) ${where}; ${recovery}]`;
  const bodyBudget = maxBodyBytes - utf8ByteLength(notice);
  return {
    body: bodyBudget <= 0 ? utf8SliceToBytes(effectiveBody, maxBodyBytes) : `${utf8SliceToBytes(effectiveBody, bodyBudget)}${notice}`,
    clamped: true
  };
}

function toFieldDisplayString(val, fallback) {
  if (val === undefined || val === null || val === "") return fallback;
  return typeof val === "string" ? val : JSON.stringify(val, null, 2);
}

export function formatSingleStepDetail(step, numIndex, field, options = {}) {
  const {
    maxFieldChars,
    capLargeFileBodies = false,
    full = false,
    includeThinking = false,
    isBatch = false,
    fromCompact = false,
    slicedJson = false,
    headLines,
    tailLines,
    lineStart,
    lineEnd,
    callIndices = null,
    upstreamTruncated = hasRecordedUpstreamTruncation(step),
    hookRewritten = hasRecordedHookRewrite(step),
    precedingTool = null
  } = options;
  const effectiveStep = fromCompact ? normalizeStepRecordForOutput(step, { fromCompact: true }) : step;
  const upstreamMeta = { ...(upstreamTruncated ? { upstreamTruncated: true } : {}), ...(hookRewritten ? { hookRewritten: true } : {}) };
  const hasCallFilter = Array.isArray(callIndices) && callIndices.length > 0;
  const stepLabel = hasCallFilter ? `${numIndex}#${callIndices.join(",")}` : String(numIndex);
  const stepSpec = hasCallFilter ? callIndices.map((ci) => `${numIndex}#${ci}`).join(",") : String(numIndex);
  const selectIndexedToolCalls = () => {
    const rawCalls = Array.isArray(effectiveStep.tool_calls) ? effectiveStep.tool_calls : [];
    const selected = hasCallFilter
      ? callIndices.filter((ci) => ci >= 0 && ci < rawCalls.length).map((ci) => ({ index: ci, tc: rawCalls[ci] }))
      : rawCalls.map((tc, idx) => ({ index: idx, tc }));
    const emptyText = hasCallFilter && rawCalls.length > 0 && selected.length === 0
      ? `Step ${numIndex} has ${rawCalls.length} tool call(s) (indices 0..${rawCalls.length - 1}); requested #${callIndices.join(",#")} not found.`
      : (rawCalls.length === 0 ? `Step ${numIndex} contains no tool calls.` : "");
    return { rawCalls, selected, emptyText };
  };
  const hasExplicitMax = Number.isFinite(Number(maxFieldChars)) && Number(maxFieldChars) > 0;
  const effectiveMax = hasExplicitMax
    ? Math.min(MAX_DEEP_OUTPUT_CHARS, Math.floor(Number(maxFieldChars)))
    : (full ? MAX_DEEP_OUTPUT_CHARS : INLINE_SAFE_CHARS);
  const f = field ? String(field).trim() : "all";
  const sliceOpts = { headLines, tailLines, lineStart, lineEnd };
  const hasAnySlice = Boolean(
    (headLines !== undefined && Number(headLines) > 0) ||
    (tailLines !== undefined && Number(tailLines) > 0) ||
    (lineStart !== undefined && Number(lineStart) > 0) ||
    (lineEnd !== undefined && Number(lineEnd) > 0)
  );
  const sliceJsonText = (rawValue, displaySlice) => {
    if (typeof rawValue !== "string" || rawValue.length === 0) {
      return { data: rawValue ?? null, lineSlice: { startLine: 0, endLine: 0, totalLines: 0, sliced: false } };
    }
    const sliceRes = displaySlice ?? applyLineSlice(rawValue, sliceOpts);
    const sliced = sliceRes.startLine === 0 ? sliceRes.totalLines > 0 : sliceRes.sliced;
    const lineSlice = { startLine: sliceRes.startLine, endLine: sliceRes.endLine, totalLines: sliceRes.totalLines, sliced };
    return { data: sliceRes.startLine === 0 ? "" : sliceRes.text, lineSlice };
  };

  if (slicedJson && (f === "content" || f === "thinking")) {
    return { stepIndex: numIndex, field: f, step: effectiveStep, ...sliceJsonText(effectiveStep[f]) };
  }

  if (f === "content") {
    const prefix = `### Step ${numIndex} Content\n\n`;
    const normalizedContent = normalizeContentForStepLines(effectiveStep);
    const sliceRes = applyLineSlice(normalizedContent, sliceOpts);
    const baseReserve = utf8ByteLength(prefix) + 1;
    const { body, clamped } = clampFieldBody(sliceRes.text, numIndex, "content", {
      maxFieldChars: effectiveMax,
      reserveBytes: baseReserve,
      isBatch,
      full,
      sliceMeta: sliceRes
    });
    const text = `${prefix}${body}`;
    const jsonSlice = hasAnySlice ? sliceJsonText(effectiveStep.content, sliceRes) : { data: effectiveStep.content ?? null };
    return { stepIndex: numIndex, field: f, clamped, ...upstreamMeta, step: effectiveStep, ...jsonSlice, text };
  }

  if (f === "thinking") {
    const rawVal = toFieldDisplayString(effectiveStep.thinking, "(No thinking block in step)");
    const prefix = `### Step ${numIndex} Thinking\n\n`;
    const normalizedThinking = effectiveStep.thinking !== undefined && effectiveStep.thinking !== null && effectiveStep.thinking !== ""
      ? collapseExcessBlankLines(normalizeLineEndings(rawVal)).trim() || "(No thinking block in step)"
      : rawVal;
    const sliceRes = applyLineSlice(normalizedThinking, sliceOpts);
    const { body, clamped } = clampFieldBody(sliceRes.text, numIndex, "thinking", {
      maxFieldChars: effectiveMax,
      reserveBytes: utf8ByteLength(prefix) + 1,
      isBatch,
      full,
      sliceMeta: sliceRes
    });
    const text = `${prefix}${body}`;
    const jsonSlice = hasAnySlice ? sliceJsonText(effectiveStep.thinking, sliceRes) : { data: effectiveStep.thinking ?? null };
    return { stepIndex: numIndex, field: f, clamped, step: effectiveStep, ...jsonSlice, text };
  }

  if (f === "tool_calls") {
    const { rawCalls, selected, emptyText } = selectIndexedToolCalls();
    if (hasCallFilter && emptyText) {
      return { stepIndex: numIndex, field: f, clamped: false, step: effectiveStep, data: [], text: emptyText };
    }
    const calls = selected.map((e) => e.tc);
    const rawVal = isBatch && !full
      ? (calls.length ? `[\n${calls.map((c) => `  ${JSON.stringify(c)}`).join(",\n")}\n]` : "[]")
      : JSON.stringify(calls, null, 2);
    const prefix = `### Step ${stepLabel} Tool Calls (${calls.length}${hasCallFilter ? ` of ${rawCalls.length}` : ""})\n\`\`\`json\n`;
    const suffix = "\n```";
    const sliceRes = applyLineSlice(rawVal, sliceOpts);
    const { body, clamped } = clampFieldBody(sliceRes.text, stepSpec, "tool_calls", {
      maxFieldChars: effectiveMax,
      reserveBytes: utf8ByteLength(prefix) + utf8ByteLength(suffix) + 1,
      isBatch,
      full,
      sliceMeta: sliceRes,
      callHint: !hasCallFilter && rawCalls.length > 1 ? numIndex : null
    });
    const text = `${prefix}${body}${suffix}`;
    return { stepIndex: numIndex, field: f, clamped, step: effectiveStep, data: calls, text };
  }

  if (f === "tool_args" || f.startsWith("tool_args:")) {
    const argName = f.includes(":") ? f.slice(f.indexOf(":") + 1).trim() : null;
    const { rawCalls, selected, emptyText } = selectIndexedToolCalls();
    if (emptyText) {
      return { stepIndex: numIndex, field: f, clamped: false, step: effectiveStep, data: [], text: emptyText };
    }

    const mappedCalls = selected.map(({ index: idx, tc }) => {
      const name = tc.name || tc.tool_name || "unknown_tool";
      const tcArgs = tc.args || tc.arguments || {};
      if (!capLargeFileBodies || full) {
        return { index: idx, name, args: tcArgs };
      }
      const displayArgs = {};
      for (const [k, v] of Object.entries(tcArgs)) {
        const un = normalizeJsonValueStrings(v);
        if (typeof un === "string" && LARGE_BODY_ARG_KEYS.has(k) && un.length > 600) {
          displayArgs[k] = `${un.slice(0, 300)}... [${un.length} chars; use 'step --step ${numIndex} --field tool_args:${k}' for full text]`;
        } else {
          displayArgs[k] = un;
        }
      }
      return { index: idx, name, args: tcArgs, displayArgs };
    });

    if (argName) {
      const extracted = mappedCalls.map((entry) => ({
        index: entry.index,
        name: entry.name,
        hasKey: Object.prototype.hasOwnProperty.call(entry.args, argName),
        value: Object.prototype.hasOwnProperty.call(entry.args, argName) ? entry.args[argName] : undefined
      }));
      let hasNonTextTarget = false;
      const jsonData = !hasAnySlice ? extracted : extracted.map((entry) => {
        if (!entry.hasKey) return entry;
        if (typeof entry.value !== "string") {
          hasNonTextTarget = true;
          return entry;
        }
        const slicedArg = sliceJsonText(normalizeLineEndings(entry.value));
        return { ...entry, value: slicedArg.data, lineSlice: slicedArg.lineSlice };
      });

      const projection = {
        stepIndex: numIndex,
        field: f,
        step: effectiveStep,
        data: jsonData,
        ...(hasNonTextTarget ? { _hasNonTextTarget: true } : {})
      };
      if (slicedJson) return projection;

      let rawBody;
      let headerLine;
      if (extracted.length === 1) {
        rawBody = extracted[0].hasKey
          ? (typeof extracted[0].value === "string" ? extracted[0].value : JSON.stringify(extracted[0].value, null, 2))
          : "(not present)";
        headerLine = `### Step ${stepLabel} Argument: \`${argName}\`${hasCallFilter ? ` (\`${extracted[0].name}\`)` : ""}`;
      } else {
        const sections = extracted.map((entry) => {
          const valStr = entry.hasKey
            ? (typeof entry.value === "string" ? entry.value : JSON.stringify(entry.value, null, 2))
            : "(not present)";
          return `- **[${entry.index}] \`${entry.name}\`**:\n${String(valStr)}`;
        });
        rawBody = sections.join("\n\n");
        headerLine = `### Step ${stepLabel} Argument: \`${argName}\` (across ${extracted.length} tool calls)`;
      }
      const prefix = `${headerLine}\n\n`;
      const sliceRes = applyLineSlice(String(rawBody), sliceOpts);
      const { body, clamped } = clampFieldBody(sliceRes.text, stepSpec, f, {
        maxFieldChars: effectiveMax,
        reserveBytes: utf8ByteLength(prefix) + 1,
        isBatch,
        full,
        sliceMeta: sliceRes
      });
      return {
        ...projection,
        clamped,
        text: `${prefix}${body}`
      };
    }

    let rawBody;
    let headerLine;
    let isJsonFence = false;
    if (mappedCalls.length === 1) {
      const renderedArgs = mappedCalls[0].displayArgs || mappedCalls[0].args;
      rawBody = JSON.stringify(renderedArgs, null, 2);
      headerLine = hasCallFilter
        ? `### Step ${stepLabel} Tool Arguments (call #${mappedCalls[0].index} of ${rawCalls.length}: \`${mappedCalls[0].name}\`)`
        : `### Step ${numIndex} Tool Arguments (1 tool call: \`${mappedCalls[0].name}\`)`;
      isJsonFence = true;
    } else {
      const blocks = mappedCalls.map(
        (entry) => `#### [${entry.index}] \`${entry.name}\`\n\`\`\`json\n${JSON.stringify(entry.displayArgs || entry.args, null, 2)}\n\`\`\``
      );
      rawBody = blocks.join("\n\n");
      headerLine = `### Step ${stepLabel} Tool Arguments (${mappedCalls.length}${hasCallFilter ? ` of ${rawCalls.length}` : ""} tool calls)`;
    }
    const prefix = isJsonFence ? `${headerLine}\n\`\`\`json\n` : `${headerLine}\n\n`;
    const suffix = isJsonFence ? "\n```" : "";
    const sliceRes = applyLineSlice(rawBody, sliceOpts);
    const { body, clamped } = clampFieldBody(sliceRes.text, stepSpec, "tool_args", {
      maxFieldChars: effectiveMax,
      reserveBytes: utf8ByteLength(prefix) + utf8ByteLength(suffix) + 1,
      isBatch,
      full,
      sliceMeta: sliceRes,
      callHint: !hasCallFilter && rawCalls.length > 1 ? numIndex : null
    });
    const text = `${prefix}${body}${suffix}`;
    return { stepIndex: numIndex, field: f, clamped, step: effectiveStep, data: mappedCalls.map(({ index, name, args }) => ({ index, name, args })), text };
  }

  const stepForAll = hasCallFilter ? { ...effectiveStep, tool_calls: selectIndexedToolCalls().selected.map((e) => e.tc) } : effectiveStep;
  let formatted = formatTranscriptItem(stepForAll, {
    includeThinking: Boolean(includeThinking),
    includeToolCalls: true,
    fullArgs: true,
    explicitFullArgs: true,
    full: Boolean(full || hasAnySlice),
    fromCompact: false,
    maxContentChars: hasAnySlice ? MAX_DEEP_OUTPUT_CHARS : effectiveMax,
    maxThinkingChars: (full || hasAnySlice) ? (hasAnySlice ? MAX_DEEP_OUTPUT_CHARS : effectiveMax) : Math.min(4000, effectiveMax)
  });
  const showPrecedingTool = Boolean(precedingTool && (effectiveStep.type === "GENERIC" || effectiveStep.type === "TOOL_RESULT"));
  if (showPrecedingTool) {
    const ptLabel = precedingTool.toolCount === 1
      ? `Step ${precedingTool.stepIndex} (${precedingTool.singleToolName})`
      : `Step ${precedingTool.stepIndex} (${precedingTool.toolCount} tool calls)`;
    const nlIdx = formatted.indexOf("\n");
    const ptLine = `[Preceding tool turn: ${ptLabel}]`;
    formatted = nlIdx === -1 ? `${formatted}\n${ptLine}` : `${formatted.slice(0, nlIdx)}\n${ptLine}${formatted.slice(nlIdx)}`;
  }
  const sliceRes = applyLineSlice(formatted, sliceOpts);
  const { body, clamped } = clampFieldBody(sliceRes.text, stepSpec, "all", {
    maxFieldChars: effectiveMax,
    reserveBytes: 1,
    isBatch,
    full,
    sliceMeta: sliceRes,
    allowLineNext: Boolean(full || hasAnySlice)
  });
  return {
    stepIndex: numIndex,
    field: "all",
    clamped,
    ...upstreamMeta,
    ...(showPrecedingTool ? precedingToolJsonMeta(precedingTool) : {}),
    step: stepForAll,
    data: stepForAll,
    text: body
  };
}

function stepDetailProjection({ field, step, data, lineSlice }) {
  if (field === "all") return { step };
  return {
    data,
    ...(lineSlice ? { lineSlice } : {}),
    ...(field === "content" && Array.isArray(step?.truncated_fields) && step.truncated_fields.includes("content")
      ? { truncated_fields: ["content"] }
      : {})
  };
}

/**
 * Surgical single-step or multi-step batch extraction (`step` subcommand / `stepIndex` mode).
 * Supports `--step N`, `--step N,M,K`, `--step N-M` / `N..M`, and `--start N --end M`,
 * plus `tool_args` and `tool_args:<Key>` across ALL `step.tool_calls[0..N]`.
 */
export async function getStepDetail({
  conversationId,
  filePath: explicitFile,
  stepIndex,
  callIndex,
  startStep,
  endStep,
  field,
  headLines,
  tailLines,
  lineStart,
  lineEnd,
  slicedJson = false,
  full = false,
  includeThinking = false,
  maxOutputChars,
  allowExternalPaths = false
} = {}) {
  const parsedSelector = parseStepSelector(stepIndex, startStep, endStep, callIndex);
  if (parsedSelector.error) {
    consumeTranscriptAccessGrant({ subcommand: "step", targetConvId: conversationId || null });
    return { isError: true, text: parsedSelector.error, error: parsedSelector.error };
  }

  const { indices, isMulti, callMap } = parsedSelector;
  const effectiveField = field || (callMap.size > 0 ? "tool_args" : "all");
  const targetSet = new Set(indices);

  const resolvedFull = resolveTranscriptPath(conversationId, "full", {
    explicitFile,
    allowExternalPaths,
    subcommand: "step",
    retainGrantForFallback: true
  });
  if (resolvedFull.error && (explicitFile || resolvedFull.isGovernanceError)) {
    if (!resolvedFull.isGovernanceError) consumeTranscriptAccessGrant({ subcommand: "step", targetConvId: conversationId || null });
    return { isError: true, text: resolvedFull.error, error: resolvedFull.error, candidates: resolvedFull.candidates, isGovernanceError: Boolean(resolvedFull.isGovernanceError) };
  }
  const resolvedCompact = resolveTranscriptPath(conversationId, "compact", {
    explicitFile,
    allowExternalPaths,
    subcommand: "step",
    retainGrantForFallback: true
  });
  if (resolvedCompact.error && resolvedCompact.isGovernanceError) {
    return { isError: true, text: resolvedCompact.error, error: resolvedCompact.error, candidates: resolvedCompact.candidates, isGovernanceError: true };
  }
  if (resolvedCompact.error && !resolvedFull.filePath) {
    consumeTranscriptAccessGrant({ subcommand: "step", targetConvId: conversationId || null });
    return { isError: true, text: resolvedCompact.error, error: resolvedCompact.error, candidates: resolvedCompact.candidates };
  }
  if (resolvedFull.convId && resolvedCompact.convId && resolvedFull.convId !== resolvedCompact.convId) {
    consumeTranscriptAccessGrant({ subcommand: "step", targetConvId: conversationId || null });
    const msg = `Security containment error: full and compact transcripts resolved to different conversations ('${resolvedFull.convId}' vs '${resolvedCompact.convId}').`;
    return { isError: true, text: msg, error: msg, isGovernanceError: true };
  }

  let usedConvId = resolvedFull.convId || resolvedCompact.convId;
  let usedFilePath = resolvedFull.filePath || resolvedCompact.filePath;
  const finalAccess = verifyTranscriptCoreAccess({
    subcommand: "step",
    targetConvId: usedConvId,
    consumeGrant: true,
    isImplicitCurrent: !explicitFile && (!conversationId || String(conversationId).toLowerCase() === "current")
  });
  if (!finalAccess.allowed) {
    return { isError: true, text: finalAccess.error, error: finalAccess.error, isGovernanceError: true };
  }
  const foundMap = new Map();
  const scanMeta = { minStep: Infinity, maxStep: -Infinity, totalRecords: 0, precedingTools: new Map() };

  if (resolvedFull && resolvedFull.filePath && fs.existsSync(resolvedFull.filePath)) {
    const fullMatches = await batchFindFullSteps(resolvedFull.filePath, targetSet, scanMeta, !resolvedFull.filePath.endsWith("transcript_full.jsonl"));
    for (const [k, v] of fullMatches.entries()) {
      foundMap.set(k, v);
    }
  }

  const compactMatchIndices = new Set();
  if (foundMap.size < targetSet.size) {
    const missingSet = new Set(indices.filter((idx) => !foundMap.has(idx)));
    if (
      resolvedCompact &&
      resolvedCompact.filePath &&
      resolvedCompact.filePath !== resolvedFull.filePath &&
      fs.existsSync(resolvedCompact.filePath)
    ) {
      if (foundMap.size === 0) usedFilePath = resolvedCompact.filePath;
      const compactMatches = await batchFindFullSteps(resolvedCompact.filePath, missingSet, scanMeta, true);
      for (const [k, v] of compactMatches.entries()) {
        foundMap.set(k, v);
        compactMatchIndices.add(k);
      }
    }
  }

  const formatMissingStepRangeSuffix = (requestedNums) => {
    if (!scanMeta.totalRecords || !Number.isFinite(scanMeta.minStep)) return "";
    const allInside = requestedNums.every((n) => n >= scanMeta.minStep && n <= scanMeta.maxStep);
    return allInside
      ? ` (step gap within available range ${scanMeta.minStep}..${scanMeta.maxStep}, ${scanMeta.totalRecords} records)`
      : ` (available step_index range: ${scanMeta.minStep}..${scanMeta.maxStep}, ${scanMeta.totalRecords} records)`;
  };

  const baseUsedCompact = usedFilePath && !usedFilePath.endsWith("transcript_full.jsonl");
  const parsedMaxChars = Number(maxOutputChars);
  const hasExplicitMaxChars = Number.isFinite(parsedMaxChars) && parsedMaxChars > 0;
  const effectiveCeiling = hasExplicitMaxChars
    ? Math.min(MAX_DEEP_OUTPUT_CHARS, Math.floor(parsedMaxChars))
    : (full ? MAX_DEEP_OUTPUT_CHARS : INLINE_SAFE_CHARS);

  if (!isMulti) {
    const numIndex = indices[0];
    const rawStep = foundMap.get(numIndex);
    if (!rawStep) {
      const msg = `Step index ${numIndex} not found in transcript${formatMissingStepRangeSuffix([numIndex])}.`;
      return { isError: true, text: msg, error: msg };
    }
    const upstreamTruncated = hasRecordedUpstreamTruncation(rawStep);
    const hookRewritten = hasRecordedHookRewrite(rawStep);
    const precedingTool = scanMeta.precedingTools.get(numIndex) || null;
    const step = normalizeStepRecordForOutput(rawStep, {
      fromCompact: Boolean(baseUsedCompact || compactMatchIndices.has(numIndex))
    });
    const single = formatSingleStepDetail(step, numIndex, effectiveField, {
      maxFieldChars: effectiveCeiling,
      full,
      includeThinking,
      isBatch: false,
      slicedJson,
      headLines,
      tailLines,
      lineStart,
      lineEnd,
      callIndices: callMap.get(numIndex) || null,
      upstreamTruncated,
      hookRewritten,
      precedingTool
    });
    return {
      convId: usedConvId,
      filePath: usedFilePath,
      stepIndex: numIndex,
      field: single.field,
      clamped: Boolean(single.clamped),
      ...(upstreamTruncated ? { upstreamTruncated: true } : {}),
      ...(hookRewritten ? { hookRewritten: true } : {}),
      ...(single.precedingToolStep !== undefined ? precedingToolJsonMeta(precedingTool) : {}),
      ...detectedErrorMetadata(step),
      nextCursor: null,
      ...(single._hasNonTextTarget ? { _hasNonTextTarget: true } : {}),
      ...stepDetailProjection(single),
      text: single.text
    };
  }

  const foundSteps = [];
  const missingSteps = [];
  const footerReserve = 280;
  const effectiveBatchBudget = Math.max(0, effectiveCeiling - footerReserve);
  const perStepMaxChars = full
    ? effectiveCeiling
    : (effectiveBatchBudget > 0 ? effectiveBatchBudget : effectiveCeiling);
  for (const idx of indices) {
    const rawStep = foundMap.get(idx);
    if (rawStep) {
      const upstreamTruncated = hasRecordedUpstreamTruncation(rawStep);
      const hookRewritten = hasRecordedHookRewrite(rawStep);
      const precedingTool = scanMeta.precedingTools.get(idx) || null;
      const step = normalizeStepRecordForOutput(rawStep, {
        fromCompact: Boolean(baseUsedCompact || compactMatchIndices.has(idx))
      });
      foundSteps.push({
        ...formatSingleStepDetail(step, idx, effectiveField, {
          maxFieldChars: perStepMaxChars,
          capLargeFileBodies: !slicedJson && !full && indices.length >= 3,
          full,
          includeThinking,
          isBatch: true,
          slicedJson,
          headLines,
          tailLines,
          lineStart,
          lineEnd,
          callIndices: callMap.get(idx) || null,
          upstreamTruncated,
          hookRewritten,
          precedingTool
        }),
        ...(upstreamTruncated ? { upstreamTruncated: true } : {}),
        ...(hookRewritten ? { hookRewritten: true } : {})
      });
    } else {
      missingSteps.push(idx);
    }
  }

  if (foundSteps.length === 0) {
    const msg = `Step indices [${indices.join(", ")}] not found in transcript${formatMissingStepRangeSuffix(indices)}.`;
    return { isError: true, text: msg, error: msg };
  }

  const normalizedField = foundSteps[0].field;
  const {
    blocks,
    displayed: retainedSteps,
    clamped: batchClamped
  } = slicedJson ? { blocks: [], displayed: foundSteps, clamped: false } : clampRenderedBlocksToBudget(foundSteps, {
    direction: "forward",
    headerBytes: 0,
    effectiveBudget: effectiveBatchBudget,
    overflowReserve: 40,
    overflowSuffix: "",
    render: (entry) => ({ block: entry.text, item: entry })
  });

  let joined = blocks.join("\n\n---\n\n");
  const anyStepClamped = retainedSteps.some((s) => s.clamped);
  const remainingSteps = batchClamped
    ? foundSteps.slice(blocks.length).map((s) => s.stepIndex)
    : [];
  const remainingHasCalls = remainingSteps.some((s) => callMap.has(s));
  const remainingIsContiguous =
    !remainingHasCalls &&
    remainingSteps.length > 1 &&
    remainingSteps.every((s, idx) => idx === 0 || s === remainingSteps[idx - 1] + 1);
  const formatRemainingStep = (s) => (callMap.has(s) ? callMap.get(s).map((c) => `${s}#${c}`).join(",") : String(s));
  const nextCursor = remainingSteps.length > 0
    ? {
        step: remainingIsContiguous
          ? `${remainingSteps[0]}-${remainingSteps[remainingSteps.length - 1]}`
          : remainingSteps.map(formatRemainingStep).join(",")
      }
    : null;

  if (batchClamped) {
    const firstSkipped = blocks.length < foundSteps.length ? foundSteps[blocks.length] : null;
    const skippedNote = firstSkipped
      ? ` (step ${firstSkipped.stepIndex} is ${firstSkipped.clamped ? ">=" : "~"}${(utf8ByteLength(firstSkipped.text) / 1024).toFixed(1)} KB)`
      : "";
    const nextHint = nextCursor ? `; next: \`--step ${nextCursor.step}\`${skippedNote}` : "";
    joined += `\n\n... [Batch step output clamped at ${effectiveCeiling.toLocaleString("en-US")}-character ceiling (showed ${retainedSteps.length} of ${foundSteps.length} steps)${nextHint}; or pass \`--out <path>\` / pipe \`--full\`] ...`;
  }

  return {
    convId: usedConvId,
    filePath: usedFilePath,
    stepIndex: retainedSteps[0].stepIndex,
    stepIndices: retainedSteps.map((s) => s.stepIndex),
    requestedSteps: indices,
    missingSteps,
    field: normalizedField,
    clamped: batchClamped || anyStepClamped,
    nextCursor,
    ...(foundSteps.some((s) => s._hasNonTextTarget) ? { _hasNonTextTarget: true } : {}),
    steps: retainedSteps.map((s) => ({
      stepIndex: s.stepIndex,
      ...(callMap.has(s.stepIndex) ? { callIndices: callMap.get(s.stepIndex) } : {}),
      ...(s.upstreamTruncated ? { upstreamTruncated: true } : {}),
      ...(s.hookRewritten ? { hookRewritten: true } : {}),
      ...(s.precedingToolStep !== undefined ? precedingToolJsonMeta(scanMeta.precedingTools.get(s.stepIndex)) : {}),
      ...detectedErrorMetadata(s.step),
      ...stepDetailProjection(s)
    })),
    text: joined
  };
}

function consumeLeadingLineIf(text, predicate) {
  const trimmed = text.trimStart();
  if (!trimmed) return { matched: false, rest: text };
  const nlIdx = trimmed.indexOf("\n");
  const firstLine = nlIdx === -1 ? trimmed : trimmed.slice(0, nlIdx);
  if (!predicate(firstLine)) return { matched: false, rest: text };
  return { matched: true, rest: nlIdx === -1 ? "" : trimmed.slice(nlIdx + 1) };
}

function stripTrailingClosingTags(text, lowerTags) {
  if (typeof text !== "string" || !text) return text;
  let end = text.length;
  while (end > 0 && /\s/.test(text[end - 1])) end--;
  const lower = text.slice(0, end).toLowerCase();
  for (const tag of lowerTags) {
    if (lower.endsWith(tag)) {
      end -= tag.length;
      while (end > 0 && /\s/.test(text[end - 1])) end--;
      return text.slice(0, end);
    }
  }
  return text;
}

const SPILL_BANNER_PREFIX =
  "the tool's output was truncated due to being too long. you can find the full output in a file at file://";

export function stripSummaryStepBoilerplate(content, options = {}) {
  if (typeof content !== "string") return content;
  const { stripWrappers = true, preserveSpillTag = true } = options;
  let working = normalizeLineEndings(content);
  let spillTag = "";
  let taskShort = "";
  let taskExit = null;
  let strippedAny = false;

  for (let pass = 0; pass < 6; pass++) {
    const before = working;

    // 1. Pre-tool hook mutation notice (linear line-by-line scan)
    while (true) {
      const res = consumeLeadingLineIf(working, (line) =>
        /^A pre-tool hook changed the arguments of this tool call before it ran\.?(?:[ \t]+Changed:.*)?$/i.test(line.trim())
      );
      if (!res.matched) break;
      working = res.rest;
    }

    // 2. Host Created/Completed At timestamp headers (linear line-by-line scan)
    while (true) {
      const res = consumeLeadingLineIf(working, (line) => /^(?:Created|Completed) At:/i.test(line.trim()));
      if (!res.matched) break;
      working = res.rest;
    }

    // 3. Background task duration/exit header or successful command exit header (linear)
    if (taskShort) {
      const durRes = consumeLeadingLineIf(working, (line) => /^Duration:\s+[\w.]+(?:\s+[\w.]+)?$/i.test(line.trim()));
      if (durRes.matched) working = durRes.rest;
      if (taskExit === null) {
        const trimmedTask = working.trimStart();
        const taskExitMatch = trimmedTask.match(/^Command exited with code (-?\d+)\.(?:[ \t]*(?:\r?\n|$))/i);
        if (taskExitMatch) {
          taskExit = taskExitMatch[1];
          working = trimmedTask.slice(taskExitMatch[0].length);
          const outRes = consumeLeadingLineIf(working, (line) => /^(?:Command|Log) output:$/i.test(line.trim()));
          if (outRes.matched) working = outRes.rest;
        }
      }
    }
    const exitRes = consumeLeadingLineIf(working, (line) => /^Command exited with code 0\.$/i.test(line.trim()));
    if (exitRes.matched) {
      working = exitRes.rest;
      const outRes = consumeLeadingLineIf(working, (line) => /^Command output:$/i.test(line.trim()));
      if (outRes.matched) {
        working = outRes.rest;
      }
    }

    // 4. Truncation spillover banner + optional `Here is a preview...:` line (linear)
    const spillTrimmed = working.trimStart();
    const spillNlIdx = spillTrimmed.indexOf("\n");
    if (spillNlIdx !== -1) {
      const firstLine = spillTrimmed.slice(0, spillNlIdx);
      if (firstLine.toLowerCase().startsWith(SPILL_BANNER_PREFIX)) {
        const stepIdMatch = /[\\/]steps[\\/](\d+)[\\/]output\.txt/i.exec(firstLine);
        if (stepIdMatch) {
          if (preserveSpillTag && !spillTag && stepIdMatch[1]) {
            spillTag = `[spill: steps/${stepIdMatch[1]}] `;
          }
          let restStart = spillNlIdx + 1;
          while (restStart < spillTrimmed.length && spillTrimmed[restStart] === "\n") {
            restStart++;
          }
          let restAfterSpill = spillTrimmed.slice(restStart);
          const previewNlIdx = restAfterSpill.indexOf("\n");
          const previewLine = previewNlIdx === -1 ? restAfterSpill : restAfterSpill.slice(0, previewNlIdx);
          const previewTrimmed = previewLine.trimEnd();
          if (previewTrimmed.toLowerCase().startsWith("here is a preview") && previewTrimmed.endsWith(":")) {
            restAfterSpill = previewNlIdx === -1 ? "" : restAfterSpill.slice(previewNlIdx + 1);
          }
          working = restAfterSpill;
        }
      }
    }

    if (stripWrappers) {
      working = working
        .replace(/^\s*The following is a <SYSTEM_MESSAGE> not actually sent by the user\.[^\r\n]*(?:\r?\n|$)/i, "")
        .replace(/^\s*<\/?(?:SYSTEM_MESSAGE|USER_REQUEST)>\s*(?:\r?\n|$)/i, "");
      const msgMatch = working.match(/^\s*\[Message\]\s*timestamp=\S+\s+sender=(\S+)\s+priority=\S+\s+content=/i);
      if (msgMatch) {
        working = working.slice(msgMatch[0].length);
      }
      if (!taskShort) {
        const taskMatch = working.match(/^Task id "([^"\n]+)" finished with result:[ \t]*(?:\r?\n|$)/i);
        if (taskMatch) {
          taskShort = taskMatch[1].split("/").pop() || taskMatch[1];
          working = working.slice(taskMatch[0].length);
        }
      }
    }

    if (working !== before) strippedAny = true;
    working = working.trimStart();
    if (working === before) break;
  }

  if (stripWrappers) {
    working = stripTrailingClosingTags(working, ["</system_message>", "</user_request>"]).trim();
  }
  const taskTag = taskShort ? `[${taskShort}${taskExit !== null ? ` exit ${taskExit}` : ""}] ` : "";
  const combined = (taskTag + spillTag + working).trim();
  if (combined) return combined;
  return strippedAny ? "" : content;
}

/**
 * Forensic streaming query engine across Antigravity transcripts.
 */
export async function queryTranscript(args = {}) {
  const {
    conversationId,
    filePath: explicitFile,
    query,
    roles = ["all"],
    mode = "auto",
    startStep,
    endStep,
    lastTurns,
    includeThinking = false,
    includeToolCalls = false,
    fullArgs = false,
    full = false,
    maxOutputChars,
    maxResults,
    summaryOnly = false,
    stepIndex,
    field,
    allowExternalPaths = false,
    subcommand = "query"
  } = args;

  const isFullRender = Boolean(full);

  if (stepIndex !== undefined && stepIndex !== null) {
    return getStepDetail({
      conversationId,
      filePath: explicitFile,
      stepIndex,
      startStep,
      endStep,
      field,
      includeThinking,
      full: isFullRender,
      maxOutputChars,
      allowExternalPaths
    });
  }

  const effectiveSubcommand =
    canonicalizeTranscriptSubcommand(subcommand) === "read" && Boolean(summaryOnly) && !query
      ? "read"
      : "query";

  const normalizedField = field ? String(field).trim() : null;
  const fieldImpliesTools = Boolean(
    normalizedField === "tool_args" ||
    normalizedField === "tool_calls" ||
    (normalizedField && normalizedField.startsWith("tool_args:"))
  );
  const explicitFullArgs = Boolean(fullArgs);
  const effectiveFullArgs = Boolean(explicitFullArgs || fieldImpliesTools || (isFullRender && !summaryOnly));
  const effectiveIncludeTools = Boolean(includeToolCalls || effectiveFullArgs);

  const resolved = resolveTranscriptPath(conversationId, mode === "full" ? "full" : "compact", {
    explicitFile,
    allowExternalPaths,
    subcommand: effectiveSubcommand
  });
  if (resolved.error) {
    return { isError: true, text: resolved.error, error: resolved.error, candidates: resolved.candidates };
  }

  const { filePath, convId } = resolved;
  const baseFileIsFull = filePath.endsWith("transcript_full.jsonl");
  const fullSiblingPath = resolveFullSiblingPath(filePath);

  const roleList = Array.isArray(roles)
    ? roles
    : String(roles || "user,assistant").split(",").map((s) => s.trim()).filter(Boolean);
  const roleSet = new Set(roleList.map((r) => String(r).toLowerCase()));
  const matchAllRoles = roleSet.has("all");

  const queryRegex = getCompiledRegex(query);
  const isPlainLiteral = Boolean(query && PLAIN_LITERAL_RE.test(query));

  const parsedMaxOutput = Number(maxOutputChars);
  const hasExplicitMaxOutput = Number.isFinite(parsedMaxOutput) && parsedMaxOutput > 0;
  const effectiveCeiling = hasExplicitMaxOutput
    ? Math.min(MAX_DEEP_OUTPUT_CHARS, Math.floor(parsedMaxOutput))
    : isFullRender
      ? MAX_DEEP_OUTPUT_CHARS
      : INLINE_SAFE_CHARS;

  const hasExplicitStart =
    startStep !== undefined &&
    startStep !== null &&
    Number.isFinite(Number(startStep)) &&
    Number(startStep) >= 0;
  const hasExplicitEnd =
    endStep !== undefined &&
    endStep !== null &&
    Number.isFinite(Number(endStep)) &&
    Number(endStep) >= 0;
  const hasExplicitStepRange =
    hasExplicitStart &&
    hasExplicitEnd &&
    Number(endStep) >= Number(startStep);
  const maxRangeCap = isFullRender || (hasExplicitMaxOutput && effectiveCeiling > MAX_OUTPUT_CHARS) ? 5000 : 500;
  const rangeSpan = hasExplicitStepRange
    ? Math.min(maxRangeCap, Math.floor(Number(endStep)) - Math.floor(Number(startStep)) + 1)
    : 0;
  const baseDefaultMax = isFullRender ? 500 : (summaryOnly ? 100 : 25);
  const defaultMaxResults = hasExplicitStepRange ? Math.max(baseDefaultMax, rangeSpan) : baseDefaultMax;
  const parsedMax = Number(maxResults);
  const effectiveMaxResults = Number.isFinite(parsedMax) && parsedMax > 0 ? Math.floor(parsedMax) : defaultMaxResults;

  const parsedLastTurns = Number(lastTurns);
  const effectiveLastTurns = Number.isFinite(parsedLastTurns) && parsedLastTurns > 0 ? Math.floor(parsedLastTurns) : 0;

  // Ring buffer capacity must hold all steps within the last N dialogue turns, never collapsing turns to steps
  const ringCap = effectiveLastTurns > 0
    ? Math.max(effectiveMaxResults, effectiveLastTurns * 25, 200)
    : effectiveMaxResults;

  const compactRing = new CircularRingBuffer(ringCap);
  const userTurnStepRing = effectiveLastTurns > 0 ? new CircularRingBuffer(effectiveLastTurns) : null;
  const workerTurnStepRing = effectiveLastTurns > 0 ? new CircularRingBuffer(effectiveLastTurns) : null;
  const plannerTurnStepRing = effectiveLastTurns > 0 ? new CircularRingBuffer(effectiveLastTurns) : null;

  // PT-SVC-001: Collect candidate truncated step occurrences during the compact pass,
  // then perform at most ONE streaming pass over `transcript_full.jsonl` afterward.
  const truncatedCandidates = new Map();
  const hydratedMatchesRing = new CircularRingBuffer(ringCap);
  const fullHydratedItems = new WeakSet();
  let totalHydratedMatches = 0;

  let compactMatchedCount = 0;
  let lineOrdinal = 0;
  let totalObservedRecords = 0;
  const rangeTracker = createStepRangeTracker();
  let inRangeRecords = 0;
  let lastToolPlanner = null;
  const stepOccurrenceCounts = new Map();
  const trackErrorCallers = Boolean(roleSet.has("error") || (summaryOnly && (roleSet.has("generic") || matchAllRoles)));
  const evaluateRoleMatch = (candidate, precedingTool) => {
    if (itemMatchesRole(candidate, roleSet, matchAllRoles)) return { matched: true, maskedErr: false };
    if (roleSet.has("error") && isMaskedExitErrorItem(candidate, precedingTool)) {
      candidate._maskedError = true;
      return { matched: true, maskedErr: true };
    }
    return { matched: false, maskedErr: false };
  };
  let fileStream;
  let rl;
  let prevWasManualCompact = false;

  try {
    fileStream = fs.createReadStream(filePath, { encoding: "utf-8" });
    rl = readline.createInterface({ input: fileStream, crlfDelay: Infinity });

    for await (const line of rl) {
      if (!line.trim()) continue;
      lineOrdinal++;
      totalObservedRecords++;
      const wasPrevManualCompact = prevWasManualCompact;
      prevWasManualCompact = nextRawManualCompactState(prevWasManualCompact, line);

      // PERF-12: Raw-line prefilter for plain literal queries, BUT never skip truncated lines in mode="auto" or turn-anchor lines when lastTurns is set
      const mayHaveTruncatedTail = mode === "auto" && Boolean(queryRegex) && line.includes('"truncated_fields"');
      const lineMatchesPrefilter = !isPlainLiteral || queryRegex.test(line) || mayHaveTruncatedTail;
      const mayBeTurnAnchor =
        effectiveLastTurns > 0 &&
        (line.includes('"USER_INPUT"') ||
          line.includes('"SYSTEM_MESSAGE"') ||
          line.includes('"SYSTEM"') ||
          line.includes('"PLANNER_RESPONSE"'));
      const mayBeToolPlanner = trackErrorCallers && (
        line.includes('"PLANNER_RESPONSE"') ||
        line.includes('"USER_INPUT"') ||
        line.includes('"CHECKPOINT"')
      );
      if (!lineMatchesPrefilter && !mayBeTurnAnchor && !mayBeToolPlanner) {
        if (trackErrorCallers && lastToolPlanner) lastToolPlanner.sawSkip = true;
        if (mode === "auto" || hasExplicitStart || hasExplicitEnd) {
          const sm = STEP_INDEX_HEAD_RE.exec(line);
          if (sm) {
            const n = Number(sm[1]);
            if (mode === "auto") stepOccurrenceCounts.set(n, (stepOccurrenceCounts.get(n) || 0) + 1);
            if (hasExplicitStart || hasExplicitEnd) {
              rangeTracker.observe(n);
              if ((startStep === undefined || n >= Number(startStep)) && (endStep === undefined || n <= Number(endStep))) {
                inRangeRecords++;
              }
            }
          }
        }
        continue;
      }

      let item;
      try {
        item = JSON.parse(line);
      } catch {
        continue;
      }

      const stepIdx = item.step_index !== undefined ? item.step_index : lineOrdinal;
      item._ordinal = lineOrdinal;
      if (item.type === "CHECKPOINT") {
        item._compactionKind = wasPrevManualCompact ? "manual" : "auto";
      }
      if (item.step_index !== undefined) {
        const occ = stepOccurrenceCounts.get(item.step_index) || 0;
        stepOccurrenceCounts.set(item.step_index, occ + 1);
        item._occ = occ;
        rangeTracker.observe(item.step_index);
      }

      let resolvedPt = null;
      if (trackErrorCallers) {
        lastToolPlanner = updateLastToolPlanner(lastToolPlanner, item, !baseFileIsFull);
        resolvedPt = resolvePrecedingToolSlot(lastToolPlanner, item);
      }

      if (effectiveLastTurns > 0) {
        if (item.type === "USER_INPUT") {
          userTurnStepRing.push(stepIdx);
        } else if (isSubstantiveWorkerPromptItem(item)) {
          workerTurnStepRing.push(stepIdx);
        } else if (item.type === "PLANNER_RESPONSE") {
          plannerTurnStepRing.push(stepIdx);
        }
      }

      if (startStep !== undefined && stepIdx < Number(startStep)) continue;
      if (endStep !== undefined && stepIdx > Number(endStep)) continue;
      inRangeRecords++;

      if (!lineMatchesPrefilter) continue;

      if (resolvedPt) {
        item._precedingTool = resolvedPt;
      }

      const hasTruncatedFields = Array.isArray(item.truncated_fields) && item.truncated_fields.length > 0;
      const roleMayBeTruncated = !matchAllRoles && hasTruncatedFields && (
        (roleSet.has("tool") && item.truncated_fields.includes("tool_calls")) ||
        (roleSet.has("error") && Boolean(resolvedPt?.masksExit) && item.truncated_fields.includes("content"))
      );
      const { matched: roleMatched } = evaluateRoleMatch(item, resolvedPt);

      if (!roleMatched && !(mode === "auto" && roleMayBeTruncated)) {
        continue;
      }

      const matchedCompact = roleMatched && itemMatchesQuery(item, queryRegex, { includeThinking });
      if (matchedCompact) {
        compactMatchedCount++;
        compactRing.push(item);
      } else if (
        mode === "auto" &&
        (queryRegex || roleMayBeTruncated) &&
        hasTruncatedFields &&
        item.step_index !== undefined &&
        filePath !== fullSiblingPath
      ) {
        const occ = item._occ || 0;
        truncatedCandidates.set(`${item.step_index}#${occ}`, {
          stepIndex: item.step_index,
          occ,
          ordinal: item._ordinal,
          precedingTool: item._precedingTool || null,
          compactionKind: item._compactionKind || null
        });
      }
    }
  } catch (err) {
    const msg = `Error streaming transcript: ${err.message}`;
    return { isError: true, text: msg, error: msg };
  } finally {
    if (rl) rl.close();
    if (fileStream) fileStream.destroy();
  }

  // Compute dialogue-turn cutoff if lastTurns > 0 (prefer USER_INPUT anchors, then promptless worker SYSTEM_MESSAGE prompts, then PLANNER_RESPONSE)
  let minTurnStep = 0;
  const activeTurnRing =
    userTurnStepRing && userTurnStepRing.count > 0
      ? userTurnStepRing
      : workerTurnStepRing && workerTurnStepRing.count > 0
        ? workerTurnStepRing
        : plannerTurnStepRing;
  if (activeTurnRing && activeTurnRing.count > 0) {
    minTurnStep = activeTurnRing.toArray()[0];
  }

  const compactItems = compactRing
    .toArray()
    .filter((it) => (it.step_index !== undefined ? it.step_index : (it._ordinal || 0)) >= minTurnStep)
    .sort((a, b) => {
      const idxA = a.step_index !== undefined ? a.step_index : (a._ordinal || 0);
      const idxB = b.step_index !== undefined ? b.step_index : (b._ordinal || 0);
      return idxA !== idxB ? idxA - idxB : (a._ordinal || 0) - (b._ordinal || 0);
    });

  const candidateOccMap = new Map();
  const combinedNeedMap = new Map();
  for (const [occKey, meta] of truncatedCandidates.entries()) {
    if (minTurnStep <= 0 || meta.stepIndex >= minTurnStep) {
      candidateOccMap.set(occKey, meta);
      combinedNeedMap.set(meta.stepIndex, Math.max(combinedNeedMap.get(meta.stepIndex) || 0, meta.occ + 1));
    }
  }

  const needsFullRenderHydration = Boolean(!summaryOnly || effectiveFullArgs || normalizedField || isFullRender);
  const needsSummaryQueryHydration = Boolean(summaryOnly && queryRegex);
  const compactHydrateOccKeys = new Set();
  if (mode === "auto" && (needsFullRenderHydration || needsSummaryQueryHydration) && fullSiblingPath && filePath !== fullSiblingPath) {
    for (const it of compactItems.slice(-effectiveMaxResults)) {
      if (it.step_index === undefined) continue;
      const hasTruncated = Array.isArray(it.truncated_fields) && it.truncated_fields.length > 0;
      const needsFullTools = needsFullRenderHydration && (effectiveFullArgs || normalizedField || isFullRender) && Array.isArray(it.tool_calls) && it.tool_calls.length > 0;
      if (hasTruncated || needsFullTools || (needsFullRenderHydration && (normalizedField || isFullRender))) {
        const occ = it._occ || 0;
        compactHydrateOccKeys.add(`${it.step_index}#${occ}`);
        combinedNeedMap.set(it.step_index, Math.max(combinedNeedMap.get(it.step_index) || 0, occ + 1));
      }
    }
  }

  // Single streaming pass over `transcript_full.jsonl` for both truncated-tail candidates and full-render hydration
  const compactFullMap = new Map();
  if (mode === "auto" && fullSiblingPath && filePath !== fullSiblingPath && combinedNeedMap.size > 0) {
    await visitFullSteps(fullSiblingPath, combinedNeedMap, (fullItem, occ) => {
      fullItem._occ = occ;
      const occKey = `${fullItem.step_index}#${occ}`;
      const candMeta = candidateOccMap.get(occKey);
      if (candMeta && evaluateRoleMatch(fullItem, candMeta.precedingTool).matched && itemMatchesQuery(fullItem, queryRegex, { includeThinking })) {
        fullItem._ordinal = candMeta.ordinal;
        if (candMeta.precedingTool) fullItem._precedingTool = candMeta.precedingTool;
        if (candMeta.compactionKind) fullItem._compactionKind = candMeta.compactionKind;
        totalHydratedMatches++;
        fullHydratedItems.add(fullItem);
        hydratedMatchesRing.push(fullItem);
      }
      if (compactHydrateOccKeys.has(occKey)) {
        compactFullMap.set(occKey, fullItem);
        fullHydratedItems.add(fullItem);
      }
    });
  }

  const tailItems = hydratedMatchesRing
    .toArray()
    .filter((it) => (it.step_index !== undefined ? it.step_index : (it._ordinal || 0)) >= minTurnStep);

  const allMatched = [
    ...compactItems.map((it) => {
      const occKey = it.step_index !== undefined ? `${it.step_index}#${it._occ || 0}` : `ord:${it._ordinal}`;
      const resolvedItem = it.step_index !== undefined && compactFullMap.has(occKey) ? compactFullMap.get(occKey) : it;
      if (it._precedingTool && !resolvedItem._precedingTool) resolvedItem._precedingTool = it._precedingTool;
      if (it._maskedError && !resolvedItem._maskedError) resolvedItem._maskedError = true;
      if (it._compactionKind && !resolvedItem._compactionKind) resolvedItem._compactionKind = it._compactionKind;
      if (it._ordinal && !resolvedItem._ordinal) resolvedItem._ordinal = it._ordinal;
      return resolvedItem;
    }),
    ...tailItems
  ].sort((a, b) => (a._ordinal || 0) - (b._ordinal || 0));

  const mergedMap = new Map();
  let duplicateStepCount = 0;
  const duplicateStepIndicesSet = new Set();
  for (const it of allMatched) {
    const key = it.step_index !== undefined ? it.step_index : `ord:${it._ordinal}`;
    if (mergedMap.has(key)) {
      duplicateStepCount++;
      if (Number.isInteger(it.step_index) && duplicateStepIndicesSet.size < 20) duplicateStepIndicesSet.add(it.step_index);
    }
    mergedMap.set(key, it);
  }
  const duplicateStepIndices = Array.from(duplicateStepIndicesSet);
  const dupNote = duplicateStepCount > 0
    ? `; ${duplicateStepCount} duplicate step_index collapsed${duplicateStepIndices.length ? `: [${duplicateStepIndices.join(", ")}]` : ""}`
    : "";

  const mergedItems = Array.from(mergedMap.values()).sort((a, b) => {
    const idxA = a.step_index !== undefined ? a.step_index : (a._ordinal || 0);
    const idxB = b.step_index !== undefined ? b.step_index : (b._ordinal || 0);
    return idxA !== idxB ? idxA - idxB : (a._ordinal || 0) - (b._ordinal || 0);
  });

  const ringsUnclamped = compactMatchedCount <= compactRing.cap && totalHydratedMatches <= hydratedMatchesRing.cap;
  const matchedCount = effectiveLastTurns > 0 || ringsUnclamped
    ? mergedItems.length
    : compactMatchedCount + totalHydratedMatches;

  if (mergedItems.length === 0) {
    const obsRange = rangeTracker.summary();
    const rangeClause = hasExplicitStart || hasExplicitEnd
      ? `, range: ${hasExplicitStart ? startStep : "*"}..${hasExplicitEnd ? endStep : "*"}`
      : "";
    const outOfRangeNote = (hasExplicitStart || hasExplicitEnd) && inRangeRecords === 0 && totalObservedRecords > 0 && obsRange.hasRange
      ? ` Note: transcript spans step_index ${obsRange.min}..${obsRange.max} (${totalObservedRecords} records; 0 records in requested range).`
      : "";
    const msg = `No matching steps found in transcript for \`${convId}\` (query: "${query || "*"}", roles: [${Array.from(roleSet).join(", ")}]${rangeClause}).${outOfRangeNote}`;
    return {
      convId,
      filePath,
      mode,
      query: query || null,
      roles: Array.from(roleSet),
      ...((!isPlainLiteral || hasExplicitStart || hasExplicitEnd) && totalObservedRecords > 0 && obsRange.hasRange ? {
        stepRange: { min: obsRange.min, max: obsRange.max, totalRecords: totalObservedRecords, inRangeRecords }
      } : {}),
      matchedCount: 0,
      displayedCount: 0,
      clamped: false,
      items: [],
      text: msg
    };
  }

  const finalItems = mergedItems.length > effectiveMaxResults
    ? mergedItems.slice(-effectiveMaxResults)
    : mergedItems;
  const maxResultsTruncated = matchedCount > finalItems.length;

  const normalizedFinalItems = finalItems.map((it) =>
    normalizeStepRecordForOutput(it, { fromCompact: !(baseFileIsFull || fullHydratedItems.has(it)) })
  );

  const getItemStepNum = (it) => (it && it.step_index !== undefined ? Number(it.step_index) : Number(it?._ordinal || 0));
  const footerReserve = 240;
  const effectiveBudget = Math.max(0, effectiveCeiling - footerReserve);

  if (summaryOnly) {
    const utcDates = new Set();
    for (const it of normalizedFinalItems) {
      if (typeof it.created_at === "string" && /^\d{4}-\d{2}-\d{2}T/.test(it.created_at)) {
        utcDates.add(it.created_at.slice(0, 10));
      }
    }
    const singleUtcDate = utcDates.size === 1 ? Array.from(utcDates)[0] : null;
    const contentPreviewBudget = isFullRender ? 400 : (queryRegex ? 160 : 80);
    const thinkingPreviewBudget = isFullRender ? 120 : 80;
    const summaryFullArgs = Boolean(explicitFullArgs);

    const buildSummaryHeader = (shownCount) => [
      `## Transcript Query Summary: \`${convId}\``,
      `- Filter: query=${query ? `"${query}"` : "NONE"}, roles=[${Array.from(roleSet).join(", ")}], mode=${mode}${singleUtcDate ? `, date=${singleUtcDate} UTC` : ""}`,
      `- Matched Steps: ${matchedCount} (showing ${shownCount} in compact summary mode${dupNote})`,
      "",
      "---",
      ""
    ].join("\n");

    const headerBytes = utf8ByteLength(buildSummaryHeader(normalizedFinalItems.length)) + 12;

    const formatSummaryEntry = (it, itemIdx) => {
      const stepNum = getItemStepNum(it);
      const step = it.step_index ?? "?";
      const role = normalizeRoleLabel(it);
      const cleanIso = it.created_at ? String(it.created_at).replace(/\.\d+Z$/, "Z") : null;
      const timeCore = cleanIso
        ? (singleUtcDate && cleanIso.startsWith(singleUtcDate + "T") ? cleanIso.slice(singleUtcDate.length + 1) : cleanIso)
        : "";
      const compKind = finalItems[itemIdx]?._compactionKind || null;
      const compactionBadge = compKind === "manual" ? " [manual /compact]" : (compKind === "auto" ? " [auto-compact]" : "");
      const isStructuredErr = isStructuredErrorItem(it);
      const isMaskedErr = !isStructuredErr && Boolean(finalItems[itemIdx]?._maskedError);
      const isErr = isStructuredErr || isMaskedErr;
      const errorBadge = isStructuredErr ? " [ERROR]" : (isMaskedErr ? " [MASKED-ERROR]" : "");
      const isHookRewritten = hasRecordedHookRewrite(finalItems[itemIdx]);
      const hookRewriteBadge = isHookRewritten ? " [hook-rewritten]" : "";

      const parts = [];
      let contentMatched = false;
      let contentTotalLines = 0;
      const rawItemContent = finalItems[itemIdx]?.content;
      const summaryMatcher = queryRegex || (isMaskedErr ? MASKED_STDERR_MATCHER : null);
      if (it.content || rawItemContent) {
        const matchHit = summaryMatcher ? extractSummaryContentMatch(it, summaryMatcher, contentPreviewBudget, rawItemContent) : null;
        if (matchHit) {
          contentMatched = true;
          contentTotalLines = matchHit.totalLines;
          parts.push(matchHit.preview);
        } else if (it.content) {
          const itemTypeUpper = String(it.type || "").toUpperCase();
          let summaryInput = it.content;
          if (itemTypeUpper === "USER_INPUT") {
            summaryInput = stripTrailingClosingTags(
              String(it.content).replace(/^\s*<USER_REQUEST>\s*(?:\r?\n|$)/i, ""),
              ["</user_request>"]
            );
          } else if (itemTypeUpper !== "PLANNER_RESPONSE" && itemTypeUpper !== "SUBAGENT_RESPONSE") {
            summaryInput = stripSummaryStepBoilerplate(it.content, { stripWrappers: true, preserveSpillTag: true });
          }
          const preview = cleanMessageContent(summaryInput, contentPreviewBudget, { truncationStyle: "ellipsis", full: false })
            .replace(/\s+/g, " ")
            .trim();
          if (preview) parts.push(preview);
        }
      }
      if (includeThinking && it.thinking) {
        const thinkPreview = cleanMessageContent(it.thinking, thinkingPreviewBudget, { truncationStyle: "ellipsis", full: false })
          .replace(/\s+/g, " ")
          .trim();
        if (thinkPreview) parts.push(`[thinking: ${thinkPreview}]`);
      }
      const hasTools = Array.isArray(it.tool_calls) && it.tool_calls.length > 0;
      const toolsMatchedQuery = Boolean(hasTools && queryRegex && !contentMatched && queryRegex.test(JSON.stringify(it.tool_calls)));
      if (hasTools && (effectiveIncludeTools || roleSet.has("tool") || !it.content || toolsMatchedQuery)) {
        parts.push(
          `[tools: ${formatCompactToolList(it.tool_calls, {
            fullArgs: summaryFullArgs,
            collapseDuplicates: !summaryFullArgs,
            maxTotalChars: summaryFullArgs ? (isFullRender ? 0 : 1200) : (queryRegex || isFullRender ? 180 : 130),
            matchRegex: queryRegex
          })}]`
        );
      }

      const summaryBody = parts.join(" ") || "(empty)";
      const metaParts = [timeCore, contentTotalLines > 1 ? `${contentTotalLines}L` : ""].filter(Boolean);
      const time = metaParts.length ? ` (${metaParts.join(", ")})` : "";
      const rawPt = finalItems[itemIdx]?._precedingTool || null;
      let callerTag = "";
      if (isErr && rawPt && (it.type === "GENERIC" || it.type === "TOOL_RESULT")) {
        const hintPart = rawPt.toolSummary ? ` (${rawPt.toolSummary})` : "";
        const detail = rawPt.callIndex !== undefined && rawPt.toolName
          ? `${rawPt.toolCount > 1 ? `#${rawPt.callIndex}` : ""} ${rawPt.toolName}${hintPart}`
          : (rawPt.toolCount === 1 ? ` ${rawPt.singleToolName}` : ` (${rawPt.toolCount} calls)`);
        callerTag = ` [prev tool: Step ${rawPt.stepIndex}${detail}]`;
      }
      const summaryItem = {
        step_index: stepNum,
        type: it.type || "UNKNOWN",
        role: String(role || "unknown").toLowerCase(),
        created_at: cleanIso,
        status: isStructuredErr ? "ERROR" : "OK",
        ...(compKind ? { compactionKind: compKind } : {}),
        ...(isMaskedErr ? { maskedError: true } : {}),
        ...(isHookRewritten ? { hookRewritten: true } : {}),
        ...(contentTotalLines > 1 ? { totalLines: contentTotalLines } : {}),
        ...(isErr && rawPt ? precedingToolJsonMeta(rawPt) : {}),
        summary: isStructuredErr ? `[ERROR] ${summaryBody}` : (isMaskedErr ? `[MASKED-ERROR] ${summaryBody}` : summaryBody)
      };
      const line = `- **[Step ${step} | ${role}]**${compactionBadge}${errorBadge}${hookRewriteBadge}${time}${callerTag}: ${summaryBody}`;
      return { block: line, item: summaryItem };
    };

    const {
      blocks: summaryLines,
      displayed: summaryItems,
      clamped
    } = clampRenderedBlocksToBudget(normalizedFinalItems, {
      direction: maxResultsTruncated ? "backward" : "forward",
      headerBytes,
      effectiveBudget,
      sepBytes: 1,
      countFirstSep: true,
      overflowReserve: 8,
      overflowSuffix: "...",
      render: formatSummaryEntry
    });

    const firstDisplayed = summaryItems[0];
    const lastFinal = normalizedFinalItems[normalizedFinalItems.length - 1];
    let nextCursor = null;
    if (maxResultsTruncated && firstDisplayed) {
      const firstShownStep = getItemStepNum(firstDisplayed);
      const minStartBound = hasExplicitStart ? Math.floor(Number(startStep)) : 0;
      if (firstShownStep > minStartBound) {
        nextCursor = minStartBound > 0
          ? { start: minStartBound, end: firstShownStep - 1 }
          : { end: firstShownStep - 1 };
      }
    } else if (clamped && summaryItems.length < normalizedFinalItems.length) {
      const nextUnshown = normalizedFinalItems[summaryItems.length];
      const nextStart = getItemStepNum(nextUnshown);
      const nextEnd = hasExplicitEnd ? Math.floor(Number(endStep)) : getItemStepNum(lastFinal);
      nextCursor = { start: nextStart, end: nextEnd };
    }

    let output = buildSummaryHeader(summaryLines.length) + summaryLines.join("\n");
    const isTruncated = clamped || maxResultsTruncated || matchedCount > summaryLines.length;
    if (clamped) {
      const ceilLabel = effectiveCeiling <= INLINE_SAFE_CHARS
        ? "~9 KB inline ceiling"
        : `${Math.round(effectiveCeiling / 1024)} KB ceiling`;
      const hintParts = [];
      if (nextCursor && nextCursor.start !== undefined && nextCursor.end !== undefined) {
        hintParts.push(`--start ${nextCursor.start} --end ${nextCursor.end}`);
      } else if (nextCursor && nextCursor.end !== undefined) {
        hintParts.push(`--end ${nextCursor.end}`);
      }
      hintParts.push("--out <path>");
      const shownLabel = maxResultsTruncated
        ? `showing last ${summaryLines.length} of ${matchedCount}`
        : `showing ${summaryLines.length} of ${matchedCount}`;
      output += `\n\n... [Truncated: reached ${ceilLabel} (${shownLabel} matching steps); pass ${hintParts.join(" or ")} to inspect remaining steps] ...`;
    } else if (isTruncated) {
      const cursorHint = nextCursor && nextCursor.end !== undefined
        ? (nextCursor.start !== undefined ? `--start ${nextCursor.start} --end ${nextCursor.end}` : `--end ${nextCursor.end}`)
        : "--start/--end";
      output += `\n\n... [Truncated: showing last ${summaryLines.length} of ${matchedCount} matching steps; pass ${cursorHint}, or --limit <N> to inspect earlier steps] ...`;
    }
    if (summaryItems.some((it) => it.hookRewritten)) {
      const rwDbPath = resolveNativeDbHintPath(filePath, convId);
      const rwNote = rwDbPath
        ? `\n\nNote: [hook-rewritten] steps omit effective post-hook arguments in JSONL (do not infer from local hook source); inspect read-only \`${rwDbPath}\` (\`python3\` \`sqlite3.connect("file:...?mode=ro", uri=True)\` with a literal URI or \`sqlite3 -readonly\`; print <=4 KB excerpts; no skill load) only if effective arguments are required by the task.`
        : "\n\nNote: [hook-rewritten] steps omit effective post-hook arguments in JSONL (do not infer them from local hook source).";
      if (utf8ByteLength(output) + utf8ByteLength(rwNote) <= effectiveCeiling) output += rwNote;
    }

    return {
      convId,
      filePath,
      mode,
      query: query || null,
      roles: Array.from(roleSet),
      matchedCount,
      displayedCount: summaryLines.length,
      ...(duplicateStepCount > 0 ? { duplicateStepCount, duplicateStepIndices } : {}),
      clamped: isTruncated,
      nextCursor,
      items: summaryItems,
      _summaryDirection: maxResultsTruncated ? "backward" : "forward",
      text: output
    };
  }

  const buildResultsHeader = (shownCount) => [
    `## Transcript Query Results: \`${convId}\``,
    `- Filter: query=${query ? `"${query}"` : "NONE"}, roles=[${Array.from(roleSet).join(", ")}], mode=${mode}`,
    `- Matched Steps: ${matchedCount} (showing ${shownCount}${dupNote})`,
    "",
    "---",
    ""
  ].join("\n");

  const resHeaderBytes = utf8ByteLength(buildResultsHeader(normalizedFinalItems.length)) + 12;
  const maxPerItemFieldChars = Math.max(80, effectiveCeiling - resHeaderBytes - footerReserve - 40);
  const snippetMatch = !isFullRender && effectiveCeiling <= INLINE_SAFE_CHARS ? queryRegex : null;
  const {
    blocks,
    displayed: displayedItems,
    clamped
  } = clampRenderedBlocksToBudget(normalizedFinalItems, {
    direction: "backward",
    headerBytes: resHeaderBytes,
    effectiveBudget,
    render: (item) => formatTranscriptItem(item, {
      includeThinking,
      includeToolCalls: effectiveIncludeTools || roleSet.has("tool"),
      convId,
      snippetMatch,
      fullArgs: effectiveFullArgs,
      explicitFullArgs,
      full: isFullRender,
      field: normalizedField,
      maxFieldChars: isFullRender ? effectiveCeiling : Math.min(MAX_FIELD_CHARS, maxPerItemFieldChars),
      maxContentChars: isFullRender ? effectiveCeiling : Math.min(snippetMatch ? 700 : MAX_TURN_CHARS, maxPerItemFieldChars),
      maxThinkingChars: isFullRender ? effectiveCeiling : Math.min(4000, maxPerItemFieldChars),
      stripBoilerplate: !isFullRender
    })
  });

  const isTruncated = clamped || maxResultsTruncated || matchedCount > blocks.length;
  const firstShownStep = displayedItems[0] ? getItemStepNum(displayedItems[0]) : 0;
  const nextCursor = isTruncated && firstShownStep > 0 ? { end: firstShownStep - 1 } : null;

  let output = buildResultsHeader(blocks.length) + blocks.join("\n\n---\n\n");
  if (clamped) {
    const ceilLabel = effectiveCeiling <= INLINE_SAFE_CHARS
      ? "~9 KB inline ceiling"
      : `${Math.round(effectiveCeiling / 1024)} KB ceiling`;
    const endHint = nextCursor ? ` (--end ${nextCursor.end})` : "";
    output += `\n\n... [Truncated: reached ${ceilLabel} (showing last ${blocks.length} of ${matchedCount} matching steps); narrow fields/range${endHint} or pass --out <path> (or pipe --full) to inspect earlier steps] ...`;
  } else if (isTruncated) {
    const endHint = nextCursor ? `--end ${nextCursor.end}` : "--start/--end";
    output += `\n\n... [Truncated: showing last ${blocks.length} of ${matchedCount} matching steps; pass ${endHint}, or --limit <N> to inspect earlier steps] ...`;
  }

  return {
    convId,
    filePath,
    mode,
    query: query || null,
    roles: Array.from(roleSet),
    matchedCount,
    displayedCount: blocks.length,
    ...(duplicateStepCount > 0 ? { duplicateStepCount, duplicateStepIndices } : {}),
    clamped: isTruncated,
    nextCursor,
    items: displayedItems.map(({ _ordinal, _occ, _precedingTool, _maskedError, _compactionKind, ...pub }) => ({ ...pub, ...detectedErrorMetadata(pub), ...(_maskedError ? { maskedError: true } : {}), ...(_compactionKind ? { compactionKind: _compactionKind } : {}) })),
    text: output
  };
}

function resolveMultiTranscriptTargets({
  normalizedIds = [],
  trimmedParent = null,
  subcommand = "export", requestDigest = null,
  fail
}) {
  let displayParentFilter = trimmedParent;
  const targets = [];

  if (trimmedParent) {
    let resolvedParentId = trimmedParent;
    if (trimmedParent.toLowerCase() === "current") {
      const envId = resolveCallerEnvId();
      if (!envId) {
        return { error: fail("Cannot resolve '--parent current': no Antigravity caller identity is set. Pass an explicit parent UUID.") };
      }
      resolvedParentId = envId;
    }
    displayParentFilter = resolvedParentId;

    const access = verifyTranscriptCoreAccess({
      targetConvId: `parent:${resolvedParentId}`,
      subcommand,
      consumeGrant: true,
      isImplicitCurrent: false, requestDigest
    });
    if (!access.allowed) return { error: fail(access.error, subcommand === "user-export") };

    const allowChunks = subcommand === "user-export";
    const listed = listTranscriptConversationsInternal({ limit: 500, parentId: resolvedParentId, includeLineage: true, includePreview: false, includeStepCounts: false, allowChunks });
    if (listed.conversations.length === 0) {
      return { error: fail(`No child conversations found for parent '${resolvedParentId}'.`, false) };
    }

    const brainDirs = getBrainDirs();
    for (const item of listed.conversations) {
      const candidatePath = resolveTargetFileInBrainDirs(brainDirs, item.conversationId, { allowChunks, preferFull: allowChunks });
      if (candidatePath.error) return { error: fail(candidatePath.error, false) };
      targets.push({ convId: item.conversationId, filePath: candidatePath.filePath, chunkDir: candidatePath.chunkDir || null, chunkFiles: candidatePath.chunkFiles || null, fromCompact: candidatePath.fromCompact });
    }
    return { targets, displayParentFilter };
  }

  if (normalizedIds.some((id) => id.toLowerCase() === "current")) {
    const subLabel = subcommand === "user-export" ? "export" : subcommand;
    return { error: fail(`Placeholder 'current' cannot be combined with multiple '--id' values in 'transcript ${subLabel}'.`) };
  }
  const grantKey = `multi:${[...normalizedIds].sort().join(",")}`;
  const access = verifyTranscriptCoreAccess({
    targetConvId: grantKey,
    subcommand,
    consumeGrant: true,
    isImplicitCurrent: false, requestDigest
  });
  if (!access.allowed) return { error: fail(access.error, subcommand === "user-export") };

  const brainDirs = getBrainDirs();
  const allowChunks = subcommand === "user-export";
  for (const id of normalizedIds) {
    const candidatePath = resolveTargetFileInBrainDirs(brainDirs, id, { allowChunks, preferFull: allowChunks });
    if (candidatePath.error) return { error: fail(candidatePath.error, false) };
    targets.push({ convId: id, filePath: candidatePath.filePath, chunkDir: candidatePath.chunkDir || null, chunkFiles: candidatePath.chunkFiles || null, fromCompact: candidatePath.fromCompact });
  }
  return { targets, displayParentFilter };
}

function classifyHealthStatus(pollingViolations, userTurns) {
  if (pollingViolations > 3) return "CRITICAL (Active Polling Loops Detected)";
  if (pollingViolations > 0 && userTurns > 40) return "WARNING (High Turn Budget & Polling Violations Detected)";
  if (pollingViolations > 0) return "WARNING (Polling Violations Detected)";
  if (userTurns > 40) return "WARNING (High Turn Budget)";
  return "HEALTHY";
}

function formatCompactTokens(n) {
  if (n < 1000) return String(n);
  if (n < 1000000) return `${(n / 1000).toFixed(1)}k`;
  return `${(n / 1000000).toFixed(2)}M`;
}

function formatCompactDuration(sec) {
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) {
    const m = Math.floor(sec / 60), s = sec % 60;
    return s > 0 ? `${m}m${s}s` : `${m}m`;
  }
  if (sec < 86400) {
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
    return m > 0 ? `${h}h${m}m` : `${h}h`;
  }
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600);
  return h > 0 ? `${d}d${h}h` : `${d}d`;
}

async function analyzeSingleTranscriptHealth(filePath, convId, { maxLines = MAX_HEALTH_LINES } = {}) {
  const fileStream = fs.createReadStream(filePath, { encoding: "utf-8" });
  let endsWithLineBreak = true;
  fileStream.on("data", (chunk) => {
    if (chunk.length > 0) endsWithLineBreak = chunk.endsWith("\n") || chunk.endsWith("\r");
  });
  const rl = readline.createInterface({ input: fileStream, crlfDelay: Infinity });

  let totalSteps = 0;
  let userTurns = 0;
  let modelTurns = 0;
  let toolCalls = 0;
  let pollingViolations = 0;
  let legalChecks = 0;
  let totalBytes = 0;
  let corruptLines = 0;
  let pendingBadBytes = null;
  let hitLineCap = false;
  let firstStepTs = null;
  let lastStepTs = null;
  let tokenStepCount = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCacheReadTokens = 0;
  let lastContextTokens = null;
  let peakContextTokens = null;
  let lastModel = null;
  let prevWasManualCompact = false;
  let lastCtxForCompaction = null;
  let pendingCompaction = null;
  let lastCompaction = null;
  let autoCompactionCount = 0;
  let manualCompactionCount = 0;
  const compactions = [];
  const rangeTracker = createStepRangeTracker({ trackUnique: true });
  let checkpointCount = 0;
  const checkpointSteps = [];
  let errorCount = 0;
  const errorSteps = [];
  let maskedErrorCount = 0;
  const maskedErrorSteps = [];
  let backgroundTaskCount = 0;
  let failedBackgroundTaskCount = 0;
  const isFullFile = filePath.endsWith("transcript_full.jsonl");
  let lastToolPlanner = null;
  const stepOccCounts = new Map();
  const maskedHydrate = new Map();
  const maskedNeedMap = new Map();

  // Simulated per-task & per-subagent hook backoff ledger state across transcript timestamps
  const taskBackoff = new Map();
  const fallbackBucket = { pollCount: 0, lastPollTime: 0, pendingWatchdog: null };
  const getBackoffBucket = (key) => {
    if (!key) return fallbackBucket;
    if (!taskBackoff.has(key)) {
      taskBackoff.set(key, { pollCount: 0, lastPollTime: 0, pendingWatchdog: null });
    }
    return taskBackoff.get(key);
  };

  try {
    for await (const line of rl) {
      if (pendingBadBytes !== null) {
        corruptLines++;
        pendingBadBytes = null;
      }
      if (!line.trim()) continue;
      if (totalSteps >= maxLines) {
        hitLineCap = true;
        break;
      }
      totalSteps++;
      totalBytes += line.length;

      let item;
      try {
        item = JSON.parse(line);
        if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("non-object");
      } catch {
        prevWasManualCompact = false;
        pendingBadBytes = line.length;
        continue;
      }

      const hasStepIdx = Number.isInteger(item.step_index);
      const stepTsMs = typeof item.created_at === "string" && /^\d{4}-\d{2}-\d{2}/.test(item.created_at) ? Date.parse(item.created_at) : NaN;
      const hasValidTs = Number.isFinite(stepTsMs);
      if (hasValidTs) {
        firstStepTs = firstStepTs === null ? stepTsMs : Math.min(firstStepTs, stepTsMs);
        lastStepTs = lastStepTs === null ? stepTsMs : Math.max(lastStepTs, stepTsMs);
      }

      const occ = hasStepIdx ? (stepOccCounts.get(item.step_index) || 0) : 0;
      if (hasStepIdx) stepOccCounts.set(item.step_index, occ + 1);
      rangeTracker.observe(item.step_index);
      lastToolPlanner = updateLastToolPlanner(lastToolPlanner, item, !isFullFile);
      const resolvedPt = resolvePrecedingToolSlot(lastToolPlanner, item);
      if (item.type === "USER_INPUT") userTurns++;
      if (item.type === "PLANNER_RESPONSE") {
        modelTurns++;
        if (typeof item.model === "string") {
          const normModel = item.model.replace(/\s+/g, " ").trim().slice(0, 128);
          if (normModel) lastModel = normModel;
        }
        const isValidTok = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0;
        const hasIn = isValidTok(item.input_tokens);
        const hasOut = isValidTok(item.output_tokens);
        const hasCache = isValidTok(item.cache_read_tokens);
        if (hasIn || hasOut || hasCache) {
          tokenStepCount++;
          if (hasIn) totalInputTokens += item.input_tokens;
          if (hasOut) totalOutputTokens += item.output_tokens;
          if (hasCache) totalCacheReadTokens += item.cache_read_tokens;
          if (hasIn || hasCache) {
            const ctx = (hasIn ? item.input_tokens : 0) + (hasCache ? item.cache_read_tokens : 0);
            if (ctx > 0) {
              lastContextTokens = ctx;
              peakContextTokens = peakContextTokens === null ? ctx : Math.max(peakContextTokens, ctx);
              lastCtxForCompaction = ctx;
              if (pendingCompaction) {
                pendingCompaction.afterTokens = ctx;
                pendingCompaction = null;
              }
            }
          }
        }
      }
      if (item.type === "CHECKPOINT") {
        checkpointCount++;
        if (checkpointSteps.length < 50 && hasStepIdx) checkpointSteps.push(item.step_index);
        const compKind = prevWasManualCompact ? "manual" : "auto";
        if (compKind === "manual") manualCompactionCount++;
        else autoCompactionCount++;
        const compEntry = {
          ...(hasStepIdx ? { step: item.step_index } : {}),
          kind: compKind,
          ...(hasValidTs ? { at: item.created_at.replace(/\.\d+Z$/, "Z") } : {}),
          ...(lastCtxForCompaction !== null ? { beforeTokens: lastCtxForCompaction } : {})
        };
        if (compactions.length < 50) compactions.push(compEntry);
        lastCompaction = compEntry;
        pendingCompaction = compEntry;
        lastCtxForCompaction = null;
      }
      const isErr = isStructuredErrorItem(item);
      if (isErr) {
        errorCount++;
        if (errorSteps.length < 30 && hasStepIdx) errorSteps.push(item.step_index);
      } else if (resolvedPt?.masksExit) {
        if (isMaskedExitErrorItem(item, resolvedPt)) {
          maskedErrorCount++;
          if (maskedErrorSteps.length < 30 && hasStepIdx) maskedErrorSteps.push(item.step_index);
        } else if (!isFullFile && hasStepIdx && Array.isArray(item.truncated_fields) && item.truncated_fields.includes("content")) {
          maskedHydrate.set(`${item.step_index}#${occ}`, { stepIndex: item.step_index, precedingTool: resolvedPt });
          maskedNeedMap.set(item.step_index, Math.max(maskedNeedMap.get(item.step_index) || 0, occ + 1));
        }
      }
      if (String(item.type || "").toUpperCase() === "SYSTEM_MESSAGE" && typeof item.content === "string" && SYSTEM_TASK_START_RE.test(item.content.slice(0, 4096))) {
        backgroundTaskCount++;
        if (isErr) failedBackgroundTaskCount++;
      }

      if (Array.isArray(item.tool_calls) && item.tool_calls.length > 0) {
        toolCalls += item.tool_calls.length;
        for (const tc of item.tool_calls) {
          if (!tc || typeof tc !== "object") continue;
          const name = tc.tool_name || tc.name;
          const tcArgs = tc.args || tc.arguments || {};

          if (name === "manage_task") {
            const action = String(tcArgs.Action || tcArgs.action || "").replace(/^["']|["']$/g, "").trim().toLowerCase();
            if (action === "status") {
              const bucket = getBackoffBucket(extractTaskBackoffKey("manage_task", tcArgs));
              const stepRes = stepBackoffState("manage_task", bucket, { nowMs: stepTsMs, hasValidTs });
              if (stepRes.violation) pollingViolations++;
              else legalChecks++;
            }
          } else if (name === "schedule") {
            const sched = classifyScheduleCall(tcArgs, convId);
            if (sched?.kind === "swarm_poll") {
              pollingViolations++;
            } else if (sched) {
              const bucket = !sched.key && sched.kind === "subagent_schedule"
                ? { pollCount: 0, lastPollTime: 0 }
                : getBackoffBucket(sched.key);
              const stepRes = stepBackoffState(sched.kind, bucket, {
                durationSec: sched.durationSec,
                hasValidCond: sched.hasValidCond,
                nowMs: stepTsMs,
                hasValidTs
              });
              if (stepRes.violation) pollingViolations++;
              else legalChecks++;
            }
          }
        }
      }

      prevWasManualCompact = nextManualCompactState(prevWasManualCompact, item);
    }

    if (pendingBadBytes !== null) {
      if (!hitLineCap && !endsWithLineBreak) {
        totalSteps = Math.max(0, totalSteps - 1);
        totalBytes = Math.max(0, totalBytes - pendingBadBytes);
      } else {
        corruptLines++;
      }
    }
  } catch (err) {
    const msg = `Failed to inspect transcript: ${err.message}`;
    return { isError: true, text: msg, error: msg };
  } finally {
    rl.close();
    fileStream.destroy();
  }

  const fullSiblingPath = !isFullFile && maskedHydrate.size > 0 ? resolveFullSiblingPath(filePath) : null;
  if (fullSiblingPath) {
    const hydratedSteps = [];
    await visitFullSteps(fullSiblingPath, maskedNeedMap, (fullItem, occ) => {
      const cand = maskedHydrate.get(`${fullItem.step_index}#${occ}`);
      if (cand && !isStructuredErrorItem(fullItem) && isMaskedExitErrorItem(fullItem, cand.precedingTool)) {
        hydratedSteps.push(cand.stepIndex);
      }
    });
    if (hydratedSteps.length > 0) {
      maskedErrorCount += hydratedSteps.length;
      const merged = [...maskedErrorSteps, ...hydratedSteps].sort((a, b) => a - b);
      maskedErrorSteps.length = 0;
      maskedErrorSteps.push(...merged.slice(0, 30));
    }
  }

  const kb = (totalBytes / 1024).toFixed(1);
  const range = rangeTracker.summary();
  const elapsedSec = firstStepTs !== null && lastStepTs !== null ? Math.max(0, Math.round((lastStepTs - firstStepTs) / 1000)) : null;
  const idleSec = lastStepTs !== null ? Math.max(0, Math.round((Date.now() - lastStepTs) / 1000)) : null;
  return {
    convId,
    filePath,
    status: classifyHealthStatus(pollingViolations, userTurns),
    metrics: {
      totalSteps,
      userTurns,
      modelTurns,
      toolCalls,
      pollingViolations,
      legalChecks,
      totalBytes,
      kb: Number(kb),
      corruptLines,
      ...(range.hasRange ? { firstStepIndex: range.min, lastStepIndex: range.max } : {}),
      ...(range.gapCount > 0 ? { stepGapCount: range.gapCount } : {}),
      ...(range.duplicateCount > 0 ? { duplicateStepCount: range.duplicateCount } : {}),
      ...(checkpointCount > 0 ? { checkpointCount, checkpointSteps, compactions } : {}),
      ...(errorCount > 0 ? { errorCount, errorSteps } : {}),
      ...(maskedErrorCount > 0 ? { maskedErrorCount, maskedErrorSteps } : {}),
      ...(backgroundTaskCount > 0 ? { backgroundTaskCount, failedBackgroundTaskCount } : {}),
      ...(tokenStepCount > 0 ? { totalInputTokens, totalOutputTokens, totalCacheReadTokens, tokenStepCount } : {}),
      ...(lastContextTokens !== null ? { lastContextTokens, peakContextTokens } : {}),
      ...(lastModel !== null ? { lastModel } : {}),
      ...(elapsedSec !== null ? { elapsedSec, idleSec } : {})
    },
    kbLabel: kb,
    compactionCounts: { auto: autoCompactionCount, manual: manualCompactionCount },
    lastCompaction
  };
}

/**
 * Unified Context Health & Proportional Backoff Evaluator (ACS-MCP-01, ACS-HOOK-12).
 * Supports single-session checks as well as multi-ID (`conversationIds`) and `--parent` cohorts.
 */
export async function checkContextHealth({
  conversationId,
  conversationIds = [],
  parentId = null,
  transcriptPath,
  filePath: explicitFile,
  allowExternalPaths = false,
  _maxLines = MAX_HEALTH_LINES
} = {}) {
  const effectiveMaxLines = Number.isInteger(_maxLines) && _maxLines > 0 && _maxLines <= MAX_HEALTH_LINES ? _maxLines : MAX_HEALTH_LINES;
  const rawIds = [
    ...(Array.isArray(conversationIds) ? conversationIds : (conversationIds ? [conversationIds] : [])),
    ...(conversationId ? [conversationId] : [])
  ];
  const normalizedIds = [...new Set(rawIds.flatMap((id) => String(id || "").split(",")).map((id) => { const t = id.trim(); return t.toLowerCase() === "current" ? "current" : t; }).filter(Boolean))];
  const trimmedParent = parentId !== null && parentId !== undefined ? String(parentId).trim() : null;
  const hasEmptyFile = explicitFile !== null && explicitFile !== undefined && String(explicitFile).trim() === "";
  const hasExplicitFile = (explicitFile !== null && explicitFile !== undefined && String(explicitFile).trim() !== "") || Boolean(transcriptPath);
  const conflict = (hasExplicitFile && (trimmedParent || normalizedIds.length > 0)) || (trimmedParent && normalizedIds.length > 0);
  const healthTarget = conflict || hasEmptyFile || (parentId !== null && parentId !== undefined && trimmedParent === "")
    ? ""
    : trimmedParent ? `parent:${trimmedParent}`
      : normalizedIds.length > 1 ? `multi:${[...normalizedIds].sort().join(",")}`
      : normalizedIds.length === 1 ? normalizedIds[0] : null;
  const failHealth = (msg, consume = true) => {
    if (consume) consumeTranscriptAccessGrant({ subcommand: "health", targetConvId: healthTarget });
    return { isError: true, text: msg, error: msg };
  };
  if (hasEmptyFile) return failHealth("Invalid --file path '': explicit transcript file must end with .jsonl.");
  if (parentId !== null && parentId !== undefined && trimmedParent === "") {
    return failHealth("Flag '--parent' must be a non-empty conversation ID or 'current'.");
  }
  if (hasExplicitFile && (trimmedParent || normalizedIds.length > 0)) {
    return failHealth("Conflicting selectors for 'transcript health': pass only one of '--id', '--parent', or '--file'.");
  }
  if (trimmedParent && normalizedIds.length > 0) {
    return failHealth("Conflicting selectors for 'transcript health': pass either '--parent' or '--id', not both.");
  }

  // Multi-ID or --parent cohort health mode
  if (trimmedParent || normalizedIds.length > 1) {
    const multi = resolveMultiTranscriptTargets({
      normalizedIds,
      trimmedParent,
      subcommand: "health",
      fail: failHealth
    });
    if (multi.error) return multi.error;

    const sessions = [];
    const totals = {
      totalSteps: 0,
      userTurns: 0,
      modelTurns: 0,
      toolCalls: 0,
      pollingViolations: 0,
      legalChecks: 0,
      totalBytes: 0,
      kb: 0,
      corruptLines: 0
    };
    let maxUserTurns = 0;

    for (const target of multi.targets) {
      const analyzed = await analyzeSingleTranscriptHealth(target.filePath, target.convId, { maxLines: effectiveMaxLines });
      if (analyzed.isError) return analyzed;
      const {
        checkpointSteps, compactions, errorSteps, maskedErrorSteps, stepGapCount, duplicateStepCount,
        firstStepIndex, lastStepIndex, totalInputTokens, totalOutputTokens, totalCacheReadTokens,
        tokenStepCount, peakContextTokens, elapsedSec, ...baseMetrics
      } = analyzed.metrics;
      const isContiguousZeroBased = firstStepIndex === 0 && lastStepIndex === baseMetrics.totalSteps - 1 && !stepGapCount && !duplicateStepCount;
      const sessionMetrics = isContiguousZeroBased || firstStepIndex === undefined
        ? baseMetrics
        : { ...baseMetrics, firstStepIndex, lastStepIndex };
      sessions.push({
        convId: analyzed.convId,
        filePath: analyzed.filePath,
        status: analyzed.status,
        metrics: sessionMetrics
      });
      totals.totalSteps += analyzed.metrics.totalSteps;
      totals.userTurns += analyzed.metrics.userTurns;
      totals.modelTurns += analyzed.metrics.modelTurns;
      totals.toolCalls += analyzed.metrics.toolCalls;
      totals.pollingViolations += analyzed.metrics.pollingViolations;
      totals.legalChecks += analyzed.metrics.legalChecks;
      totals.totalBytes += analyzed.metrics.totalBytes;
      totals.corruptLines += analyzed.metrics.corruptLines;
      if (analyzed.metrics.checkpointCount) totals.checkpointCount = (totals.checkpointCount || 0) + analyzed.metrics.checkpointCount;
      if (analyzed.metrics.errorCount) totals.errorCount = (totals.errorCount || 0) + analyzed.metrics.errorCount;
      if (analyzed.metrics.maskedErrorCount) totals.maskedErrorCount = (totals.maskedErrorCount || 0) + analyzed.metrics.maskedErrorCount;
      if (analyzed.metrics.backgroundTaskCount) totals.backgroundTaskCount = (totals.backgroundTaskCount || 0) + analyzed.metrics.backgroundTaskCount;
      if (analyzed.metrics.failedBackgroundTaskCount) totals.failedBackgroundTaskCount = (totals.failedBackgroundTaskCount || 0) + analyzed.metrics.failedBackgroundTaskCount;
      if (analyzed.metrics.tokenStepCount > 0) {
        totals.totalInputTokens = (totals.totalInputTokens || 0) + analyzed.metrics.totalInputTokens;
        totals.totalOutputTokens = (totals.totalOutputTokens || 0) + analyzed.metrics.totalOutputTokens;
        totals.totalCacheReadTokens = (totals.totalCacheReadTokens || 0) + analyzed.metrics.totalCacheReadTokens;
        totals.tokenStepCount = (totals.tokenStepCount || 0) + analyzed.metrics.tokenStepCount;
      }
      if (analyzed.metrics.lastContextTokens !== undefined) {
        totals.maxLastContextTokens = Math.max(totals.maxLastContextTokens || 0, analyzed.metrics.lastContextTokens);
        totals.maxPeakContextTokens = Math.max(totals.maxPeakContextTokens || 0, analyzed.metrics.peakContextTokens);
      }
      if (analyzed.metrics.userTurns > maxUserTurns) maxUserTurns = analyzed.metrics.userTurns;
    }

    const canonicalRoots = sessions.map((s) => {
      const suffix = `${path.sep}${s.convId}${path.sep}.system_generated${path.sep}logs${path.sep}transcript.jsonl`;
      return s.filePath.length > suffix.length && s.filePath.endsWith(suffix)
        ? s.filePath.slice(0, -suffix.length)
        : null;
    });
    const commonBrainDir = sessions.length > 0 && canonicalRoots.every(Boolean) && new Set(canonicalRoots).size === 1
      ? canonicalRoots[0]
      : null;
    const outputSessions = commonBrainDir
      ? sessions.map(({ filePath: _fp, ...rest }) => rest)
      : sessions;

    const totalKbLabel = (totals.totalBytes / 1024).toFixed(1);
    totals.kb = Number(totalKbLabel);
    const overallStatus = classifyHealthStatus(totals.pollingViolations, maxUserTurns);
    const rtkInfo = findExistingRtk({ silent: true });
    const scopeLabel = multi.displayParentFilter
      ? `parent=\`${multi.displayParentFilter}\``
      : `explicit \`--id\` list (${sessions.length} sessions)`;
    const extraTotals = [
      totals.checkpointCount ? `Checkpoints=${totals.checkpointCount}` : "",
      totals.errorCount ? `Errors=${totals.errorCount}` : "",
      totals.maskedErrorCount ? `Masked=${totals.maskedErrorCount}` : "",
      totals.backgroundTaskCount ? `Tasks=${totals.backgroundTaskCount - (totals.failedBackgroundTaskCount || 0)} ok/${totals.failedBackgroundTaskCount || 0} failed` : "",
      totals.tokenStepCount > 0 ? `Tokens=${formatCompactTokens(totals.totalInputTokens)} in/${formatCompactTokens(totals.totalCacheReadTokens)} cache/${formatCompactTokens(totals.totalOutputTokens)} out` : "",
      totals.maxLastContextTokens !== undefined ? `MaxCtx=${formatCompactTokens(totals.maxLastContextTokens)}` : ""
    ].filter(Boolean);

    const reportLines = [
      `### Cohort Context Health Report: ${overallStatus} (${sessions.length} session${sessions.length === 1 ? "" : "s"})`,
      `- Scope: ${scopeLabel}`,
      `- Totals: Steps=${totals.totalSteps}, User Turns=${totals.userTurns}, Assistant=${totals.modelTurns}, Tool Calls=${totals.toolCalls}, Busy-Polling=${totals.pollingViolations}, Legal Checks=${totals.legalChecks}, Size=${totalKbLabel} KB${extraTotals.length ? `, ${extraTotals.join(", ")}` : ""}`,
      `- RTK Command Optimizer: ${rtkInfo ? `Active (${rtkInfo.version})` : "Missing (run agy-context setup)"}`,
      "",
      "| Session | Status | Steps | User | Asst | Tools | Errors | Violations | Size (KB) | Ctx | Idle |",
      "| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |"
    ];
    for (const s of outputSessions) {
      const shortStatus = s.status.startsWith("CRITICAL")
        ? "CRITICAL"
        : s.status.startsWith("WARNING")
          ? "WARNING"
          : "HEALTHY";
      const ctxCell = s.metrics.lastContextTokens !== undefined ? formatCompactTokens(s.metrics.lastContextTokens) : "-";
      const idleCell = s.metrics.idleSec !== undefined ? formatCompactDuration(s.metrics.idleSec) : "-";
      reportLines.push(
        `| \`${s.convId}\` | ${shortStatus} | ${s.metrics.totalSteps} | ${s.metrics.userTurns} | ${s.metrics.modelTurns} | ${s.metrics.toolCalls} | ${s.metrics.errorCount || 0} | ${s.metrics.pollingViolations} | ${(s.metrics.totalBytes / 1024).toFixed(1)} | ${ctxCell} | ${idleCell} |`
      );
    }

    const reportText = reportLines.join("\n");
    return {
      parentFilter: multi.displayParentFilter || null,
      ...(commonBrainDir ? { brainDir: commonBrainDir } : {}),
      sessionCount: outputSessions.length,
      status: overallStatus,
      totals,
      sessions: outputSessions,
      rtkInfo: rtkInfo || null,
      reportText,
      text: reportText
    };
  }

  // Single-session mode (100% backward-compatible schema)
  const singleId = normalizedIds[0];
  const resolved = explicitFile
    ? resolveTranscriptPath(null, "compact", { explicitFile, allowExternalPaths, subcommand: "health" })
    : resolveTranscriptPath(transcriptPath || singleId || "current", "compact", {
        allowExternalPaths: allowExternalPaths || Boolean(transcriptPath),
        subcommand: "health"
      });

  if (resolved.error) {
    return { isError: true, text: resolved.error, error: resolved.error, candidates: resolved.candidates };
  }

  const analyzed = await analyzeSingleTranscriptHealth(resolved.filePath, resolved.convId, { maxLines: effectiveMaxLines });
  if (analyzed.isError) return analyzed;

  const { convId, filePath, status: healthStatus, metrics, kbLabel: kb } = analyzed;
  const rtkInfo = findExistingRtk({ silent: true });
  const reportLines = [
    `### Context Health Report: ${healthStatus}`,
    "",
    "#### [Active Session Metrics]",
    `- Total Steps: ${metrics.totalSteps}`,
    `- User Turns: ${metrics.userTurns}`,
    `- Assistant Responses: ${metrics.modelTurns}`,
    `- Tool Calls: ${metrics.toolCalls}`,
    `- Detected Busy-Polling Events: ${metrics.pollingViolations}`,
    `- Legal Backoff-Compliant Checks/Watchdogs: ${metrics.legalChecks}`,
    `- Approximate Raw Transcript Size: ${kb} KB`
  ];
  const formatStepBadge = (label, count, steps) =>
    steps.length ? `${label}: ${count} [${steps.join(", ")}${count > steps.length ? ", ..." : ""}]` : `${label}: ${count}`;
  const structParts = [
    ...(metrics.stepGapCount ? [`${metrics.stepGapCount} step gap${metrics.stepGapCount === 1 ? "" : "s"}`] : []),
    ...(metrics.duplicateStepCount ? [`${metrics.duplicateStepCount} duplicate step_index`] : []),
    ...(metrics.checkpointCount ? [formatStepBadge("Checkpoints", metrics.checkpointCount, metrics.checkpointSteps)] : []),
    ...(metrics.errorCount ? [formatStepBadge("Errors", metrics.errorCount, metrics.errorSteps)] : []),
    ...(metrics.maskedErrorCount ? [formatStepBadge("Masked", metrics.maskedErrorCount, metrics.maskedErrorSteps)] : []),
    ...(metrics.backgroundTaskCount ? [`Tasks: ${metrics.backgroundTaskCount - (metrics.failedBackgroundTaskCount || 0)} ok, ${metrics.failedBackgroundTaskCount || 0} failed`] : [])
  ];
  if (metrics.firstStepIndex !== undefined) {
    reportLines.push(`- Step Index Range: ${metrics.firstStepIndex}..${metrics.lastStepIndex}${structParts.length ? ` (${structParts.join("; ")})` : ""}`);
  } else if (structParts.length > 0) {
    reportLines.push(`- Structural Events: ${structParts.join("; ")}`);
  }

  if (metrics.corruptLines > 0) {
    reportLines.push(`- Corrupted/Unparsed Lines: ${metrics.corruptLines}`);
  }

  const hasCompacted = (metrics.checkpointCount || 0) >= 1;
  const compBreakdown = hasCompacted
    ? [
        analyzed.compactionCounts.auto ? `${analyzed.compactionCounts.auto} auto` : "",
        analyzed.compactionCounts.manual ? `${analyzed.compactionCounts.manual} manual /compact` : ""
      ].filter(Boolean).join(", ")
    : "";

  if (metrics.lastContextTokens !== undefined) {
    reportLines.push(`- Context Occupancy: ${metrics.lastContextTokens.toLocaleString("en-US")} tokens (peak ${metrics.peakContextTokens.toLocaleString("en-US")})`);
  }
  if (metrics.tokenStepCount > 0) {
    reportLines.push(`- Cumulative Tokens (${metrics.tokenStepCount} steps): ${metrics.totalInputTokens.toLocaleString("en-US")} input, ${metrics.totalCacheReadTokens.toLocaleString("en-US")} cache read, ${metrics.totalOutputTokens.toLocaleString("en-US")} output`);
  }
  if (metrics.lastModel !== undefined) {
    reportLines.push(`- Last Model: ${metrics.lastModel}`);
  }
  if (metrics.elapsedSec !== undefined) {
    reportLines.push(`- Timing: ${formatCompactDuration(metrics.elapsedSec)} elapsed, ${formatCompactDuration(metrics.idleSec)} idle`);
  }
  if (hasCompacted) {
    const lastComp = analyzed.lastCompaction;
    if (lastComp && lastComp.step !== undefined) {
      const lastKindLabel = lastComp.kind === "manual" ? "manual /compact" : "auto";
      const tokSuffix = lastComp.beforeTokens !== undefined && lastComp.afterTokens !== undefined
        ? `, ${formatCompactTokens(lastComp.beforeTokens)} -> ${formatCompactTokens(lastComp.afterTokens)} tokens`
        : lastComp.beforeTokens !== undefined
          ? `, from ${formatCompactTokens(lastComp.beforeTokens)} tokens`
          : lastComp.afterTokens !== undefined
            ? `, to ${formatCompactTokens(lastComp.afterTokens)} tokens`
            : "";
      reportLines.push(`- Compactions: ${metrics.checkpointCount} (${compBreakdown}; last: Step ${lastComp.step} ${lastKindLabel}${tokSuffix})`);
    } else {
      reportLines.push(`- Compactions: ${metrics.checkpointCount} (${compBreakdown})`);
    }
  }

  reportLines.push("");
  reportLines.push("#### [Local RTK Environment]");
  reportLines.push(`- RTK Command Optimizer: ${rtkInfo ? `Active (${rtkInfo.version})` : "Missing (run agy-context setup)"}`);
  reportLines.push(`- Note: Lifetime token gains from 'rtk gain' represent cumulative machine-wide host savings, not single-session metrics.`);
  reportLines.push("");

  if (metrics.pollingViolations > 0) {
    reportLines.push("⚠️ Recommendation: Background polling violations detected! Default to Pure Yield for local background tasks (end turn; no 'schedule' timer or status card; await <SYSTEM_MESSAGE>), avoid premature manage_task(status) or /swarm schedule polling, and load 'context-governance' only if you need an opt-in conditioned stall watchdog.");
  }
  if (metrics.userTurns >= 35) {
    reportLines.push("💡 Recommendation: Turn budget approaching threshold. Summarize progress and continue in a fresh conversation to preserve context.");
  }
  if (hasCompacted) {
    reportLines.push(`ℹ️ Note: Session has experienced compaction (${metrics.checkpointCount} checkpoint${metrics.checkpointCount === 1 ? "" : "s"}: ${compBreakdown}). Review active context occupancy before continuing long work.`);
  }
  if (metrics.pollingViolations === 0 && metrics.userTurns < 35 && healthStatus === "HEALTHY" && !hasCompacted) {
    reportLines.push("✓ Context footprint is well-managed.");
  }
  const gapDbPath = (metrics.stepGapCount > 0 || (metrics.firstStepIndex != null && metrics.firstStepIndex > 0))
    ? resolveNativeDbHintPath(filePath, convId)
    : null;
  if (gapDbPath) {
    reportLines.push(`Note: Missing JSONL step gaps or pre-fork steps may contain DB-only evidence (e.g., API 429 errors) in read-only \`${gapDbPath}\`; inspect only missing evidence relevant to the task (\`python3 -c 'import sqlite3; sqlite3.connect("file:...?mode=ro", uri=True)'\` with a literal URI or \`sqlite3 -readonly\`; print <=4 KB excerpts; no skill load; never mutate/copy/dump).`);
  }

  return {
    convId,
    filePath,
    status: healthStatus,
    metrics,
    rtkInfo: rtkInfo || null,
    reportText: reportLines.join("\n"),
    text: reportLines.join("\n")
  };
}

function redactSensitiveSecrets(raw) {
  if (!raw || typeof raw !== "string") return "";
  return raw
    .replace(/data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=_-]+/gi, "[Embedded Media/Binary Omitted]")
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 [REDACTED]")
    .replace(/\b(sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|npm_[A-Za-z0-9]{20,}|xox[baprs]-[0-9A-Za-z-]{10,}|AKIA[0-9A-Z]{16})\b/g, "[REDACTED]");
}
const EXTRA_EXPORT_SECRET_PATTERNS = [
  { re: /-----BEGIN (?:[A-Z0-9 ]{1,40} )?PRIVATE KEY-----[\s\S]{1,16384}?-----END (?:[A-Z0-9 ]{1,40} )?PRIVATE KEY-----/g, rep: () => "[REDACTED]" },
  { re: /-----BEGIN (?:[A-Z0-9 ]{1,40} )?PRIVATE KEY-----[^\r\n"']{0,4096}(?:\r?\n[A-Za-z0-9+/= .:-]{1,256}){0,256}/g, rep: () => "[REDACTED]" },
  { re: /\beyJ[A-Za-z0-9_-]{10,256}\.eyJ[A-Za-z0-9_-]{10,1024}(?:\.[A-Za-z0-9_-]{1,512})?\b/g, rep: () => "[REDACTED]" },
  { re: /((?:api[_-]?key|secret|token|password|auth_token)\s*[:=]\s*(?:\\?["'])?)[A-Za-z0-9_./+\-]{16,256}((?:\\?["'])?)/gi, rep: (_, p, s) => `${p}[REDACTED]${s || ""}` }
];
const CORE_SECRET_DETECT_RE = /\b(?:(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}|(?:sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|npm_[A-Za-z0-9]{20,}|xox[baprs]-[0-9A-Za-z-]{10,}|AKIA[0-9A-Z]{16}))\b/i;
function redactUserExportSecrets(text) {
  let out = redactSensitiveSecrets(text);
  for (const { re, rep } of EXTRA_EXPORT_SECRET_PATTERNS) out = out.replace(re, rep);
  return out;
}
function hasPotentialUserExportSecrets(text) {
  if (!text || typeof text !== "string") return false;
  if (CORE_SECRET_DETECT_RE.test(text)) return true;
  return EXTRA_EXPORT_SECRET_PATTERNS.some(({ re }) => { re.lastIndex = 0; const hit = re.test(text); re.lastIndex = 0; return hit; });
}
function redactUserExportPaths(text, { workspacePath = null, profileHome = getProfileHomeDir() } = {}) {
  if (!text || typeof text !== "string") return "";
  const isCI = process.platform === "win32" || process.platform === "darwin", reps = [];
  const add = (raw, placeholder) => {
    if (!raw || typeof raw !== "string") return;
    const t = stripTrailingSlashes(raw.trim());
    if (t.length < 4 || /^[A-Za-z]:$/.test(t)) return;
    const fwd = t.replace(/\\/g, "/"), back = t.replace(/\//g, "\\");
    reps.push({ needle: fwd, placeholder, ci: isCI });
    if (back !== fwd) reps.push({ needle: back, placeholder, ci: true });
  };
  add(workspacePath, "<workspace>"); if (workspacePath) add(realOrNull(workspacePath), "<workspace>");
  add(profileHome, "<home>"); add(realOrNull(profileHome), "<home>");
  const seen = new Set();
  let out = text;
  for (const { needle, placeholder, ci } of reps.sort((a, b) => b.needle.length - a.needle.length)) {
    const key = `${ci ? needle.toLowerCase() : needle}\0${placeholder}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out = out.replace(new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), ci ? "gi" : "g"), placeholder);
  }
  return out;
}

const EXPORT_OMITTED_ARG_KEYS = new Set([
  ...LARGE_BODY_ARG_KEYS,
  "ReplacementChunks",
  "replacementChunks"
]);

function sanitizeToolCallsForExport(toolCalls) {
  if (!Array.isArray(toolCalls) || toolCalls.length === 0) return [];
  return toolCalls.map((tc) => {
    if (!tc || typeof tc !== "object") return tc;
    const rawArgs = tc.args || tc.arguments;
    if (!rawArgs || typeof rawArgs !== "object" || Array.isArray(rawArgs)) return tc;
    const safeArgs = {};
    for (const [k, v] of Object.entries(rawArgs)) {
      if (EXPORT_OMITTED_ARG_KEYS.has(k)) {
        safeArgs[k] = "[omitted]";
      } else if (typeof v === "string") {
        safeArgs[k] = redactSensitiveSecrets(v);
      } else {
        safeArgs[k] = v;
      }
    }
    return {
      ...tc,
      ...(tc.args ? { args: safeArgs } : { arguments: safeArgs })
    };
  });
}

function sanitizeTableCellText(raw, maxLen = 120) {
  if (!raw || typeof raw !== "string") return "";
  let cleaned = cleanMessageContent(raw, Math.max(maxLen * 4, 600), { truncationStyle: "ellipsis" });
  cleaned = redactSensitiveSecrets(cleaned)
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length > maxLen) {
    return cleaned.slice(0, Math.max(0, maxLen - 3)).trimEnd() + "...";
  }
  return cleaned;
}

function sanitizeExportContentPreview(item) {
  const raw = typeof item?.content === "string"
    ? item.content
    : item?.content !== undefined && item?.content !== null
      ? JSON.stringify(item.content)
      : "";
  if (!raw.trim()) return "";
  const stripped = stripSummaryStepBoilerplate(raw, { stripWrappers: true, preserveSpillTag: true });
  return sanitizeTableCellText(stripped, 120);
}

async function findLatestCheckpointStep(filePath) {
  let latestStep = null;
  let lineOrdinal = 0;
  let fileStream;
  let rl;
  try {
    fileStream = fs.createReadStream(filePath, { encoding: "utf-8" });
    rl = readline.createInterface({ input: fileStream, crlfDelay: Infinity });
    for await (const line of rl) {
      if (!line.trim()) continue;
      lineOrdinal++;
      if (!line.includes("CHECKPOINT")) continue;
      let item;
      try { item = JSON.parse(line); } catch { continue; }
      if (item?.type === "CHECKPOINT") {
        latestStep = item.step_index !== undefined ? Number(item.step_index) : lineOrdinal;
      }
    }
  } finally {
    if (rl) rl.close();
    if (fileStream) fileStream.destroy();
  }
  return latestStep;
}

async function summarizeTranscriptForSanitizedExport({
  convId,
  filePath,
  startStep,
  endStep,
  preCompaction = false,
  maxStepsPerSession = 200,
  collectFromHead = false
}) {
  const lineage = inspectTranscriptLineageFromFile(filePath, { expectedPath: filePath });
  const fullSiblingPath = resolveFullSiblingPath(filePath);
  let preCompactionCutoff = null;
  let effectiveEndStep = endStep;
  if (preCompaction && effectiveEndStep === undefined) {
    const cpStep = await findLatestCheckpointStep(filePath);
    if (cpStep !== null) {
      preCompactionCutoff = cpStep;
      effectiveEndStep = cpStep;
    }
  }

  const ring = collectFromHead ? null : new CircularRingBuffer(maxStepsPerSession);
  const headItems = collectFromHead ? [] : null;
  let totalSteps = 0;
  let matchingSteps = 0;
  let userTurns = 0;
  let assistantTurns = 0;
  let toolCallCount = 0;
  let errorCount = 0;
  let lineOrdinal = 0;
  let fileStream;
  let rl;

  try {
    fileStream = fs.createReadStream(filePath, { encoding: "utf-8" });
    rl = readline.createInterface({ input: fileStream, crlfDelay: Infinity });
    for await (const line of rl) {
      if (!line.trim()) continue;
      lineOrdinal++;
      let item;
      try {
        item = JSON.parse(line);
      } catch {
        continue;
      }
      totalSteps++;
      const stepIdx = item.step_index !== undefined ? item.step_index : lineOrdinal;
      if (item.step_index === undefined) item._ordinal = lineOrdinal;
      if (item.type === "USER_INPUT") userTurns++;
      if (item.type === "PLANNER_RESPONSE") assistantTurns++;
      if (Array.isArray(item.tool_calls)) toolCallCount += item.tool_calls.length;
      if (isStructuredErrorItem(item)) errorCount++;

      if (startStep !== undefined && stepIdx < Number(startStep)) continue;
      if (effectiveEndStep !== undefined && stepIdx > Number(effectiveEndStep)) continue;
      matchingSteps++;
      if (collectFromHead) {
        if (headItems.length < maxStepsPerSession) {
          headItems.push(item);
        }
      } else {
        ring.push(item);
      }
    }
  } finally {
    if (rl) rl.close();
    if (fileStream) fileStream.destroy();
  }

  const selectedItems = collectFromHead ? headItems : ring.toArray();
  const baseFileIsFull = filePath.endsWith("transcript_full.jsonl");
  const hydratedToolSteps = new WeakSet();
  // Hydrate truncated tool_calls from transcript_full.jsonl when needed (never exporting raw thinking/content bodies)
  if (fullSiblingPath && fullSiblingPath !== filePath && fs.existsSync(fullSiblingPath)) {
    const needToolHydration = new Set();
    for (const it of selectedItems) {
      if (
        it.step_index !== undefined &&
        Array.isArray(it.truncated_fields) &&
        it.truncated_fields.includes("tool_calls")
      ) {
        needToolHydration.add(it.step_index);
      }
    }
    if (needToolHydration.size > 0) {
      const fullMap = await batchFindFullSteps(fullSiblingPath, needToolHydration);
      for (const it of selectedItems) {
        if (it.step_index !== undefined && fullMap.has(it.step_index)) {
          const full = fullMap.get(it.step_index);
          if (Array.isArray(full?.tool_calls)) {
            it.tool_calls = full.tool_calls;
            hydratedToolSteps.add(it);
          }
        }
      }
    }
  }

  const rows = selectedItems.map((it) => {
    const step = it.step_index !== undefined ? it.step_index : it._ordinal || "?";
    const role = normalizeRoleLabel(it);
    const isErr = isStructuredErrorItem(it);
    const status = isErr ? "ERROR" : "OK";
    const fromCompactTools = !(baseFileIsFull || hydratedToolSteps.has(it));
    const safeTools = sanitizeToolCallsForExport(it.tool_calls);
    const toolsCompact = safeTools.length > 0
      ? sanitizeTableCellText(formatCompactToolList(safeTools, { fullArgs: false, fromCompact: fromCompactTools }), 140)
      : "—";
    const note = sanitizeExportContentPreview(it) || "—";
    return {
      step,
      role,
      status,
      timestamp: it.created_at ? String(it.created_at).replace(/\.\d+Z$/, "Z") : null,
      tools: toolsCompact,
      summary: note
    };
  });

  return {
    convId,
    sessionKind: lineage.sessionKind,
    parentConvId: lineage.parentConvId,
    rosterName: lineage.rosterName,
    totalSteps,
    matchingSteps,
    displayedSteps: rows.length,
    truncatedSteps: matchingSteps > rows.length,
    userTurns,
    assistantTurns,
    toolCallCount,
    errorCount,
    ...(preCompactionCutoff !== null ? { preCompactionCutoff } : {}),
    rows
  };
}

function buildSanitizedExportMarkdown(sessionList, totalSessionsCount, wasClamped, { generatedAt, displayParentFilter }) {
  const outLines = [
    "# Sanitized Transcript Index",
    "",
    `- Generated At: ${generatedAt}`,
    ...(displayParentFilter ? [`- Parent Session Filter: \`${displayParentFilter}\``] : []),
    `- Exported Sessions: ${sessionList.length}${sessionList.length < totalSessionsCount ? ` (of ${totalSessionsCount})` : ""}`,
    "- Transcript Isolation: Sanitized summary index only — raw `.system_generated/` JSONL lines, `thinking` blocks, and full file payloads omitted.",
    "",
    "| Conversation ID | Kind | Roster | Parent | Steps | Tool Calls | Errors |",
    "| --- | --- | --- | --- | ---: | ---: | ---: |"
  ];
  for (const sess of sessionList) {
    const rosterCell = sess.rosterName ? `@${sess.rosterName}` : "—";
    const parentCell = sess.parentConvId ? `\`${sess.parentConvId}\`` : "—";
    outLines.push(
      `| \`${sess.convId}\` | ${sess.sessionKind} | ${rosterCell} | ${parentCell} | ${sess.totalSteps} | ${sess.toolCallCount} | ${sess.errorCount} |`
    );
  }
  for (const sess of sessionList) {
    outLines.push(
      "",
      `## Session \`${sess.convId}\`${sess.rosterName ? ` (@${sess.rosterName})` : ""}`,
      `- Kind: ${sess.sessionKind} | Parent: ${sess.parentConvId || "none"} | Steps Shown: ${sess.displayedSteps} of ${sess.matchingSteps}${sess.truncatedSteps ? " (truncated)" : ""} | Errors: ${sess.errorCount}`,
      "",
      "| Step | Role | Status | Tool Calls | Sanitized Summary |",
      "| ---: | --- | --- | --- | --- |"
    );
    if (sess.rows.length === 0) {
      outLines.push("| — | — | — | — | (no matching steps) |");
    } else {
      for (const row of sess.rows) {
        outLines.push(`| ${row.step} | ${row.role} | ${row.status} | ${row.tools} | ${row.summary} |`);
      }
    }
  }
  let rendered = outLines.join("\n");
  if (wasClamped) {
    rendered += "\n\n... [Sanitized transcript export clamped at safety ceiling; pass --start/--end/--limit, --max-chars, or --out <path>] ...";
  }
  return rendered;
}

function projectExportSessionsWithCounts(sessions, rowCounts, keepTail = false) {
  return rowCounts.map((count, idx) => {
    const sess = sessions[idx];
    const keptRows = keepTail
      ? (count > 0 ? sess.rows.slice(sess.rows.length - count) : [])
      : sess.rows.slice(0, count);
    return {
      ...sess,
      rows: keptRows,
      displayedSteps: keptRows.length,
      truncatedSteps: Boolean(sess.truncatedSteps) || keptRows.length < sess.rows.length
    };
  });
}

function maxFitting(lo, hi, fits) {
  let low = lo;
  let high = hi;
  while (low < high) {
    const mid = Math.floor((low + high + 1) / 2);
    if (fits(mid)) low = mid;
    else high = mid - 1;
  }
  return low;
}

function fitBalancedExportLayout({ sessions, measureFits, onZeroFitError, keepTail = false }) {
  const fullProjected = projectExportSessionsWithCounts(sessions, sessions.map((s) => s.rows.length), keepTail);
  const baseClamped = sessions.some((s) => s.truncatedSteps);
  if (measureFits(fullProjected, baseClamped)) {
    return { retainedSessions: fullProjected, clamped: baseClamped };
  }
  if (!measureFits(projectExportSessionsWithCounts(sessions, [0], keepTail), true)) {
    return { error: onZeroFitError() };
  }

  const retainedCount = maxFitting(1, sessions.length, (n) =>
    measureFits(projectExportSessionsWithCounts(sessions, new Array(n).fill(0), keepTail), true)
  );
  const maxSessionRows = Math.max(0, ...sessions.slice(0, retainedCount).map((s) => s.rows.length));
  const rowCap = maxFitting(0, maxSessionRows, (cap) =>
    measureFits(
      projectExportSessionsWithCounts(sessions, sessions.slice(0, retainedCount).map((s) => Math.min(s.rows.length, cap)), keepTail),
      true
    )
  );

  const counts = sessions.slice(0, retainedCount).map((s) => Math.min(s.rows.length, rowCap));
  for (let i = 0; i < retainedCount; i++) {
    if (counts[i] >= sessions[i].rows.length) continue;
    counts[i] = maxFitting(counts[i], sessions[i].rows.length, (extra) => {
      const trial = [...counts];
      trial[i] = extra;
      return measureFits(projectExportSessionsWithCounts(sessions, trial, keepTail), true);
    });
  }

  return {
    retainedSessions: projectExportSessionsWithCounts(sessions, counts, keepTail),
    clamped: true
  };
}

function computeExportTargetKey(conversationIds, parentId, explicitFile, subcommand = "export") {
  const ids = [...new Set((Array.isArray(conversationIds) ? conversationIds : [conversationIds])
    .flatMap((id) => String(id || "").split(",")).map((id) => { const t = id.trim(); return t.toLowerCase() === "current" ? "current" : t; }).filter(Boolean))];
  const parent = parentId != null ? String(parentId).trim() : null;
  const hasFile = explicitFile != null && String(explicitFile).trim() !== "";
  const emptyFile = explicitFile != null && String(explicitFile).trim() === "";
  const emptyParent = parentId != null && parent === "";
  const conflict = (hasFile && (parent || ids.length > 0)) || (parent && ids.length > 0);
  let targetKey = conflict || emptyParent || emptyFile ? "" : parent ? `parent:${parent}` : ids.length > 1 ? `multi:${[...ids].sort().join(",")}` : ids[0] || null;
  if (!conflict && !emptyParent && !emptyFile && !targetKey) {
    if (hasFile) targetKey = extractConvId(explicitFile, { strictBrainContainment: true }) || null;
    else if (subcommand === "user-export") { try { targetKey = resolveCallerEnvId(); } catch {} }
  }
  return { normalizedIds: ids, trimmedParent: parent, hasExplicitFile: hasFile, hasEmptyFile: emptyFile, hasEmptyParent: emptyParent, targetKey };
}

function resolveExportTargets({
  sel, explicitFile = null, startStep, endStep,
  subcommand, singleMode = "compact", preferFullSibling = false, allowExternalPaths = false, requestDigest = null, fail
}) {
  const { normalizedIds, trimmedParent, hasExplicitFile, hasEmptyFile, hasEmptyParent } = sel;
  if (hasEmptyFile) return { error: fail("Invalid --file path '': explicit transcript file must end with .jsonl.") };
  if (hasEmptyParent) return { error: fail("Flag '--parent' must be a non-empty conversation ID or 'current'.") };
  if (startStep != null && (!Number.isInteger(Number(startStep)) || Number(startStep) < 0)) {
    return { error: fail(`Invalid '--start' step '${startStep}': expected a non-negative integer.`) };
  }
  if (endStep != null && (!Number.isInteger(Number(endStep)) || Number(endStep) < 0)) {
    return { error: fail(`Invalid '--end' step '${endStep}': expected a non-negative integer.`) };
  }
  if (startStep != null && endStep != null && Number(endStep) < Number(startStep)) {
    return { error: fail(`Invalid step range '--start ${startStep} --end ${endStep}': '--end' must be >= '--start'.`) };
  }
  if (hasExplicitFile && (trimmedParent || normalizedIds.length > 0)) {
    return { error: fail("Conflicting selectors for 'transcript export': pass only one of '--id', '--parent', or '--file'.") };
  }
  if (trimmedParent && normalizedIds.length > 0) {
    return { error: fail("Conflicting selectors for 'transcript export': pass either '--parent' or '--id', not both.") };
  }

  let displayParentFilter = trimmedParent;
  const targets = [];
  if (trimmedParent || normalizedIds.length > 1) {
    const multi = resolveMultiTranscriptTargets({ normalizedIds, trimmedParent, subcommand, requestDigest, fail });
    if (multi.error) return { error: multi.error };
    displayParentFilter = multi.displayParentFilter;
    for (const t of multi.targets) {
      targets.push({ ...t, filePath: !t.chunkFiles && preferFullSibling ? (resolveFullSiblingPath(t.filePath) || t.filePath) : t.filePath });
    }
  } else {
    const resolved = resolveTranscriptPath(normalizedIds[0], singleMode, { explicitFile, allowExternalPaths, subcommand, requestDigest });
    if (resolved.error) {
      if (subcommand === "user-export") consumeTranscriptAccessGrant({ subcommand, targetConvId: sel.targetKey });
      return { error: { isError: true, text: resolved.error, error: resolved.error, candidates: resolved.candidates } };
    }
    targets.push({ convId: resolved.convId, filePath: resolved.filePath, chunkDir: resolved.chunkDir || null, chunkFiles: resolved.chunkFiles || null, fromCompact: resolved.fromCompact });
  }
  return { targets, displayParentFilter };
}

/**
 * Generates a sanitized transcript summary index (for scratch/ artifacts or restricted child review).
 * Never emits raw `.system_generated/` JSONL lines, `thinking` blocks, or full file payloads.
 */
export async function exportSanitizedTranscript({
  conversationIds = [], parentId = null, filePath: explicitFile = null, sanitized = false,
  startStep, endStep, preCompaction = false, limit, maxOutputChars, allowDeep = true, outputFormat = "both", allowExternalPaths = false
} = {}) {
  const sel = computeExportTargetKey(conversationIds, parentId, explicitFile);
  const failExport = (msg, consume = true) => {
    if (consume) consumeTranscriptAccessGrant({ subcommand: "export", targetConvId: sel.targetKey });
    return { isError: true, text: msg, error: msg };
  };
  if (sanitized !== true) {
    return failExport("Flag '--sanitized' is required for 'transcript export' to enforce transcript isolation (raw transcript export is prohibited).");
  }
  const resolvedTargets = resolveExportTargets({
    sel, explicitFile, startStep, endStep,
    subcommand: "export", singleMode: "compact", preferFullSibling: false, allowExternalPaths, fail: failExport
  });
  if (resolvedTargets.error) return resolvedTargets.error;
  const parsedLimit = limit != null ? Number(limit) : 150;
  const maxStepsPerSession = Math.min(500, Math.max(1, Math.floor(Number.isFinite(parsedLimit) && parsedLimit > 0 ? parsedLimit : 150)));
  const { targets, displayParentFilter } = resolvedTargets;

  const hasExplicitStart = startStep !== undefined && startStep !== null;
  const keepTail = !hasExplicitStart;
  const sessions = [];
  for (const target of targets) {
    sessions.push(await summarizeTranscriptForSanitizedExport({
      convId: target.convId,
      filePath: target.filePath,
      startStep,
      endStep,
      preCompaction: Boolean(preCompaction),
      maxStepsPerSession,
      collectFromHead: hasExplicitStart
    }));
  }

  const generatedAt = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  const mdMeta = { generatedAt, displayParentFilter };
  const parsedMaxOutput = Number(maxOutputChars);
  const effectiveCeiling = Number.isFinite(parsedMaxOutput) && parsedMaxOutput > 0
    ? Math.min(MAX_DEEP_OUTPUT_CHARS, Math.floor(parsedMaxOutput))
    : INLINE_SAFE_CHARS;
  const totalRowsAll = sessions.reduce((sum, s) => sum + s.rows.length, 0);

  const computeSingleSessionCursor = (keptSess, origSess) => {
    if (!(keptSess.truncatedSteps || keptSess.rows.length < origSess.rows.length)) return null;
    const endPart = endStep !== undefined && endStep !== null ? { end: Number(endStep) } : {};
    if (hasExplicitStart) {
      const lastStep = keptSess.rows.length > 0 ? Number(keptSess.rows[keptSess.rows.length - 1].step) : NaN;
      if (Number.isInteger(lastStep)) return { start: lastStep + 1, ...endPart };
      const firstOrig = origSess.rows.length > 0 ? Number(origSess.rows[0].step) : NaN;
      return Number.isInteger(firstOrig) ? { start: firstOrig, ...endPart } : null;
    }
    const firstStep = keptSess.rows.length > 0 ? Number(keptSess.rows[0].step) : NaN;
    if (Number.isInteger(firstStep) && firstStep > 0) return { end: firstStep - 1 };
    const lastOrig = origSess.rows.length > 0 ? Number(origSess.rows[origSess.rows.length - 1].step) : NaN;
    return Number.isInteger(lastOrig) && lastOrig >= 0 ? { end: lastOrig } : null;
  };

  const computeJsonNextCursor = (list) => {
    if (sessions.length === 1) return computeSingleSessionCursor(list[0], sessions[0]);
    const incompleteRetained = list.filter((s, idx) => s.truncatedSteps || s.rows.length < sessions[idx].rows.length);
    const omittedSessions = sessions.slice(list.length);
    if (incompleteRetained.length === 0 && omittedSessions.length > 0) {
      return { id: omittedSessions.map((s) => s.convId).join(",") };
    }
    if (incompleteRetained.length === 1 && omittedSessions.length === 0) {
      const idx = list.indexOf(incompleteRetained[0]);
      const sc = computeSingleSessionCursor(incompleteRetained[0], sessions[idx]);
      return sc ? { id: incompleteRetained[0].convId, ...sc } : null;
    }
    return null;
  };

  const buildJsonObject = (list, isClamped, { includeJsonTruncation = false } = {}) => {
    const retainedRows = list.reduce((sum, s) => sum + s.rows.length, 0);
    const nextCursor = (includeJsonTruncation || isClamped) ? computeJsonNextCursor(list) : null;
    const base = {
      sanitized: true,
      generatedAt,
      parentFilter: displayParentFilter,
      exportedCount: list.length,
      totalSessions: sessions.length,
      clamped: isClamped,
      ...(!includeJsonTruncation && nextCursor ? { nextCursor } : {})
    };
    if (includeJsonTruncation) {
      const multiSessionTrimmed =
        sessions.length > 1 &&
        !nextCursor &&
        list.some((s, idx) => s.truncatedSteps || s.rows.length < sessions[idx].rows.length);
      return {
        ...base,
        jsonTruncated: true,
        jsonSessionsIncluded: list.length,
        jsonSessionsTotal: sessions.length,
        jsonRowsIncluded: retainedRows,
        jsonRowsTotal: totalRowsAll,
        ...(nextCursor ? { nextCursor } : {}),
        jsonTruncatedReason: multiSessionTrimmed
          ? `Output exceeds the byte budget and trimmed rows across multiple sessions. Inspect individual sessions via --id <convId>, or ${allowDeep || effectiveCeiling < INLINE_SAFE_CHARS ? "use --max-chars or --out" : "use --out <path> or pipe --full"}.`
          : `Output exceeds the byte budget. Use a narrower --start/--end/--limit selection, or ${allowDeep || effectiveCeiling < INLINE_SAFE_CHARS ? "use --max-chars or --out" : "use --out <path> or pipe --full"}.`,
        sessions: list
      };
    }
    return { ...base, sessions: list };
  };

  const formatTooSmallError = (fmtLabel) =>
    failExport(`The ${effectiveCeiling}-byte budget is too small for sanitized transcript export ${fmtLabel} metadata. Narrow the selection or ${allowDeep || effectiveCeiling < INLINE_SAFE_CHARS ? "increase --max-chars" : "use --out <path> or pipe --full"}.`, false);

  if (outputFormat === "markdown") {
    const layout = fitBalancedExportLayout({
      sessions,
      keepTail,
      measureFits: (list, isClamped) =>
        utf8ByteLength(buildSanitizedExportMarkdown(list, sessions.length, isClamped, mdMeta) + "\n") <= effectiveCeiling,
      onZeroFitError: () => formatTooSmallError("Markdown")
    });
    if (layout.error) return layout.error;
    const text = buildSanitizedExportMarkdown(layout.retainedSessions, sessions.length, layout.clamped, mdMeta);
    return { ...buildJsonObject(layout.retainedSessions, layout.clamped), text, _serializedMarkdown: text + "\n" };
  }

  if (outputFormat === "json") {
    const baseClamped = sessions.some((s) => s.truncatedSteps);
    const unTruncatedObj = buildJsonObject(sessions, baseClamped);
    for (const serialized of [JSON.stringify(unTruncatedObj, null, 2) + "\n", JSON.stringify(unTruncatedObj) + "\n"]) {
      if (utf8ByteLength(serialized) <= effectiveCeiling) {
        return {
          ...unTruncatedObj,
          text: buildSanitizedExportMarkdown(sessions, sessions.length, baseClamped, mdMeta),
          _serializedJson: serialized
        };
      }
    }

    const layout = fitBalancedExportLayout({
      sessions,
      keepTail,
      measureFits: (list) =>
        utf8ByteLength(JSON.stringify(buildJsonObject(list, true, { includeJsonTruncation: true })) + "\n") <= effectiveCeiling,
      onZeroFitError: () => formatTooSmallError("JSON")
    });
    if (layout.error) return layout.error;

    const finalObj = buildJsonObject(layout.retainedSessions, true, { includeJsonTruncation: true });
    const prettyFitted = JSON.stringify(finalObj, null, 2) + "\n";
    return {
      ...finalObj,
      text: buildSanitizedExportMarkdown(layout.retainedSessions, sessions.length, true, mdMeta),
      _serializedJson: utf8ByteLength(prettyFitted) <= effectiveCeiling ? prettyFitted : JSON.stringify(finalObj) + "\n"
    };
  }

  const jointLayout = fitBalancedExportLayout({
    sessions,
    keepTail,
    measureFits: (list, isClamped) =>
      utf8ByteLength(buildSanitizedExportMarkdown(list, sessions.length, isClamped, mdMeta) + "\n") <= effectiveCeiling &&
      utf8ByteLength(JSON.stringify(buildJsonObject(list, isClamped), null, 2) + "\n") <= effectiveCeiling,
    onZeroFitError: () => formatTooSmallError("JSON/Markdown")
  });
  if (jointLayout.error) return jointLayout.error;

  const text = buildSanitizedExportMarkdown(jointLayout.retainedSessions, sessions.length, jointLayout.clamped, mdMeta);
  return { ...buildJsonObject(jointLayout.retainedSessions, jointLayout.clamped), text };
}

const ANY_MIME_BASE64_URI_RE = /data:(?:[a-z0-9.+-]+\/[a-z0-9.+-]+)?(?:;[a-z0-9.+-]{1,32}=[^;,\s"'<>:()[\]]{1,64}){0,8};base64,[A-Za-z0-9+/=_-]+/gi;
const WRAPPED_B64_LINE_RE = /^[A-Za-z0-9+/=_-]{60,100}$/;
const WRAPPED_B64_TAIL_RE = /^[A-Za-z0-9+/=_-]{1,100}$/;

function stripWrappedBase64Blocks(str) {
  if (!str || str.length < 256 || !str.includes("\n")) return str;
  const isPathLine = (t) => t.startsWith("/") || ((t.match(/\//g)?.length || 0) >= 2 && !/[+=]/.test(t));
  const isPlausibleTail = (t) => !isPathLine(t) && !/^[0-9a-f]+$/i.test(t) && !/^[-_=]+$/.test(t) &&
    (t.endsWith("=") || (t.length >= 4 && /[+/]/.test(t)) || (t.length >= 8 && /[A-Z]/.test(t) && /[a-z]/.test(t)));
  const isB64Run = (items) => {
    if (items.length < 4 || items.every((r) => isPathLine(r.trimmed))) return false;
    const lineLen = items[0].trimmed.length;
    if (!items.slice(0, -1).every((r) => r.trimmed.length === lineLen) || items.at(-1).trimmed.length > lineLen) return false;
    const joined = items.map((r) => r.trimmed).join("");
    if (joined.length < 256 || joined.length % 4 === 1 || (/[+/]/.test(joined) && /[_-]/.test(joined)) || /^[a-z/]+$/.test(joined)) return false;
    if (!/[+/=_-]/.test(joined) && (joined.match(/[0-9]/g)?.length || 0) * 20 < joined.length) return false;
    return isLikelyRawBase64(joined);
  };
  const out = [];
  let run = [];
  const flush = () => {
    if (isB64Run(run)) out.push("[Binary/Base64 Payload Omitted]");
    else if (run.length) out.push(...run.map((r) => r.raw));
    run = [];
  };
  for (const line of str.split("\n")) {
    const trimmed = line.trim();
    if (WRAPPED_B64_LINE_RE.test(trimmed) && !/^[-_=]+$/.test(trimmed) && !/^[0-9a-f]+$/i.test(trimmed)) {
      if (run.length > 0 && (trimmed.length !== run[0].trimmed.length || run.at(-1).trimmed.endsWith("="))) {
        if (trimmed.length < run[0].trimmed.length && run.length >= 3 && !run.at(-1).trimmed.endsWith("=") &&
            isPlausibleTail(trimmed) && isB64Run([...run, { raw: line, trimmed }])) {
          out.push("[Binary/Base64 Payload Omitted]");
          run = [];
          continue;
        }
        flush();
      }
      run.push({ raw: line, trimmed });
    } else if (run.length >= 3 && !run.at(-1).trimmed.endsWith("=") && WRAPPED_B64_TAIL_RE.test(trimmed) &&
        isPlausibleTail(trimmed) && isB64Run([...run, { raw: line, trimmed }])) {
      out.push("[Binary/Base64 Payload Omitted]");
      run = [];
    } else { flush(); out.push(line); }
  }
  flush();
  return out.join("\n");
}

function scrubReadableBase64(text, { formatJsonLines = false } = {}) {
  if (text === null || text === undefined) return "";
  let str = typeof text === "string" ? text : JSON.stringify(text, null, 2);
  if (/base64/i.test(str)) str = str.replace(ANY_MIME_BASE64_URI_RE, "[Embedded Media/Binary Omitted]");
  return stripWrappedBase64Blocks(cleanMessageContent(str, Infinity, { full: true, formatJsonLines, preserveLayout: true }));
}

function scrubToolArgValue(val, depth = 0) {
  if (typeof val === "string") return scrubReadableBase64(val, { formatJsonLines: false });
  if (!val || typeof val !== "object" || depth >= 12) return val;
  if (Array.isArray(val)) return val.map((v) => scrubToolArgValue(v, depth + 1));
  return Object.fromEntries(Object.entries(val).map(([k, v]) => [k, scrubToolArgValue(v, depth + 1)]));
}

const USER_EXPORT_LEVEL_NAMES = { 1: "Conversation", 2: "Context", 3: "Full" };
const USER_EXPORT_L1_TYPES = new Set(["USER_INPUT", "PLANNER_RESPONSE", "SUBAGENT_RESPONSE"]);
const USER_EXPORT_L2_TYPES = new Set([...USER_EXPORT_L1_TYPES, "SYSTEM_MESSAGE", "CHECKPOINT"]), USER_EXPORT_RAW_TOOL_TYPES = new Set(["GENERIC", "TOOL_RESULT", "VIEW_FILE"]);
function prepareReadableExportItem(item, includeThinking = false, { scrubFullToolArgs = true, parseToolArgs = scrubFullToolArgs, fenceRaw = false } = {}) {
  const out = { ...item };
  if (item.created_at != null && typeof item.created_at !== "string") out.created_at = String(item.created_at);
  if (Array.isArray(item.tool_calls)) {
    out.tool_calls = item.tool_calls
      .filter((tc) => tc && typeof tc === "object" && !Array.isArray(tc))
      .map((tc) => {
        let args = tc.args != null ? tc.args : tc.arguments;
        if (typeof args === "string" && (scrubFullToolArgs || parseToolArgs || args.includes("toolSummary") || args.includes("\\u"))) {
          let parsed = null;
          try { parsed = JSON.parse(args.trim()); } catch {}
          args = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : { raw: args };
        } else if (Array.isArray(args)) args = { args };
        return { ...tc, args: args && typeof args === "object" ? (scrubFullToolArgs ? scrubToolArgValue(args) : args) : {} };
      });
  }
  if (includeThinking && item.thinking != null && item.thinking !== "") out.thinking = scrubReadableBase64(item.thinking);
  let rawContent = item.content != null && item.content !== "" ? scrubReadableBase64(item.content) : "";
  if (fenceRaw && rawContent.trim()) {
    rawContent = stripLeadingHostTimestampHeaders(rawContent);
    if (rawContent.trim()) rawContent = wrapInDynamicFence(rawContent);
  }
  const errText = item.error != null && item.error !== false && item.error !== "" ? `**Error:** ${scrubReadableBase64(item.error)}` : "";
  out.content = rawContent.trim() && errText ? `${stripTrailingNewlines(rawContent)}\n\n${errText}` : (rawContent.trim() ? rawContent : errText);
  return out;
}

function resolveExportWorkspacePath(convId, filePath, { explicitWorkspace = null, envConvId = null } = {}) {
  if (typeof explicitWorkspace === "string" && explicitWorkspace.trim()) return explicitWorkspace.trim();
  if (isSafeSessionId(convId)) {
    try {
      const root = getCanonicalStateDir(), snap = root && readStateJson(path.join(root, `agy-session-${convId}.json`), 256 * 1024);
      if (typeof snap?.parsed?.workspacePath === "string" && snap.parsed.workspacePath.trim()) return snap.parsed.workspacePath.trim();
    } catch {}
  }
  if (envConvId && convId === envConvId) return process.cwd();
  try {
    const fd = fs.openSync(filePath, "r");
    try {
      const buf = Buffer.alloc(4096), n = fs.readSync(fd, buf, 0, 4096, 0);
      const m = /(?:Active Workspaces?:|Active Document:)\s*(?:-\s*)?([^"\r\n]+)/i.exec(buf.toString("utf8", 0, n).replace(/\\r\\n|\\n|\\r/g, "\n"));
      if (m && m[1].trim()) {
        const raw = m[1].trim().replace(/^file:\/\//i, "");
        return /Active Document:/i.test(m[0]) ? path.dirname(raw) : raw;
      }
    } finally { fs.closeSync(fd); }
  } catch {}
  return null;
}

async function streamReadableTranscriptToFile({ convId, filePath, outFilePath, generatedAt, startStep, endStep, maxSteps = Infinity, level = 2, includeThinking = false, redact = false, redactPaths = false, chunkDir = null, chunkFiles = null, fromCompactOverride = null, workspacePath = null, envConvId = null, _testHooks = null, _fileIndex = 0 }) {
  const sourceFiles = Array.isArray(chunkFiles) && chunkFiles.length ? chunkFiles : [filePath];
  const lineage = inspectTranscriptLineageFromFile(sourceFiles[0], { expectedPath: sourceFiles[0] });
  const fromCompact = fromCompactOverride !== null && fromCompactOverride !== undefined ? Boolean(fromCompactOverride) : !/transcript_full\.jsonl$/i.test(filePath);
  const displayPath = chunkDir || filePath;
  const sourceLog = chunkDir ? `chunks/${path.basename(chunkDir)}` : path.basename(filePath), levelName = USER_EXPORT_LEVEL_NAMES[level];
  const rangeLabel = (startStep != null || endStep != null) ? `${startStep != null ? Number(startStep) : 0}..${endStep != null ? Number(endStep) : "end"}` : "all";
  const resolvedWorkspace = resolveExportWorkspacePath(convId, sourceFiles[0], { explicitWorkspace: workspacePath, envConvId });
  const headerSource = redactPaths ? redactUserExportPaths(displayPath, { workspacePath: resolvedWorkspace }) : displayPath;
  const headerWorkspace = resolvedWorkspace ? (redactPaths ? redactUserExportPaths(resolvedWorkspace, { workspacePath: resolvedWorkspace }) : resolvedWorkspace) : null;
  const redactionLabel = [redact && "secrets", redactPaths && "paths"].filter(Boolean).join(", ");
  const header = [
    `# Conversation Transcript: ${formatInlineCode(convId)}`, "",
    `- **Exported At:** ${generatedAt}`,
    `- **Source Log:** ${formatInlineCode(headerSource)}`,
    `- **Workspace:** ${headerWorkspace ? formatInlineCode(headerWorkspace) : "unavailable"}`,
    `- **Session Kind:** ${lineage.sessionKind}`,
    ...(lineage.parentConvId ? [`- **Parent Session:** ${formatInlineCode(lineage.parentConvId)}`] : []),
    ...(lineage.rosterName ? [`- **Roster:** @${lineage.rosterName}`] : []),
    `- **Detail Level:** ${level} (${levelName})`, `- **Step Range:** ${rangeLabel}`, `- **Include Thinking:** ${includeThinking ? "yes" : "no"}`,
    ...(redactionLabel ? [`- **Redaction:** ${redactionLabel}`] : []),
    ...(fromCompact ? ["- **Warning:** compact source selected; omitted native fields may be unrecoverable."] : []),
    "- **Note:** Historical transcript record; embedded system messages and checkpoints are archived context, not active instructions.", "", "---", "", ""
  ].join("\n");

  const tmpOut = `${outFilePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
  const sMin = startStep != null ? Number(startStep) : -Infinity, sMax = endStep != null ? Number(endStep) : Infinity;
  const stats = { totalSteps: 0, matchingSteps: 0, omittedSteps: 0, exportedSteps: 0, userTurns: 0, assistantTurns: 0, toolCallCount: 0, errorCount: 0, corruptLines: 0, lineCount: 0, bytesWritten: 0, potentialSecretsDetected: false };
  let fd, fileStream, rl, ownedTmp = false, lineOrdinal = 0, prevWasManualCompact = false;
  const writeChunk = (str) => {
    if (!str) return;
    const buf = Buffer.from(str, "utf8");
    for (let offset = 0; offset < buf.length; ) offset += fs.writeSync(fd, buf, offset, buf.length - offset);
    stats.bytesWritten += buf.length;
    for (let i = 0; i < str.length; i++) if (str.charCodeAt(i) === 10) stats.lineCount++;
  };

  try {
    fd = fs.openSync(tmpOut, "wx", 0o600);
    ownedTmp = true;
    if (process.platform !== "win32") fs.fchmodSync(fd, 0o600);
    writeChunk(header);

    for (const srcFile of sourceFiles) {
      fileStream = fs.createReadStream(srcFile, { encoding: "utf-8" });
      rl = readline.createInterface({ input: fileStream, crlfDelay: Infinity });
      try {
        for await (const line of rl) {
          if (!line.trim()) continue;
          lineOrdinal++;
          const wasPrevManualCompact = prevWasManualCompact;
          prevWasManualCompact = false;
          let item;
          try { item = JSON.parse(line); } catch { stats.corruptLines++; continue; }
          if (!item || typeof item !== "object" || Array.isArray(item)) { stats.corruptLines++; continue; }
          if (item.type === "CHECKPOINT") item._compactionKind = wasPrevManualCompact ? "manual" : "auto";
          prevWasManualCompact = nextManualCompactState(wasPrevManualCompact, item);
          stats.totalSteps++;
          const stepIdx = (Number.isSafeInteger(item.step_index) && item.step_index >= 0) ? item.step_index : (item.step_index = lineOrdinal);
          if (item.type === "USER_INPUT") stats.userTurns++;
          if (item.type === "PLANNER_RESPONSE") stats.assistantTurns++;
          if (Array.isArray(item.tool_calls)) stats.toolCallCount += item.tool_calls.filter((tc) => tc && typeof tc === "object" && !Array.isArray(tc)).length;
          const isErr = isStructuredErrorItem(item), typeUp = String(item.type || "").toUpperCase();
          if (isErr) stats.errorCount++;
          if (stepIdx < sMin || stepIdx > sMax) continue;
          if (level < 3 && !(level === 1 ? USER_EXPORT_L1_TYPES.has(typeUp) : (USER_EXPORT_L2_TYPES.has(typeUp) || isErr))) { stats.omittedSteps++; continue; }

          const normItem = fromCompact ? normalizeStepRecordForOutput(item, { fromCompact: true, preserveLayout: true }) : item;
          const prepared = prepareReadableExportItem(normItem, includeThinking, { scrubFullToolArgs: level === 3, parseToolArgs: level >= 2, fenceRaw: level >= 2 && USER_EXPORT_RAW_TOOL_TYPES.has(typeUp) });
          if (level < 3 && typeUp === "USER_INPUT" && typeof prepared.content === "string") prepared.content = stripUserExportXmlWrappers(prepared.content);
          if (level === 2 && typeUp === "SYSTEM_MESSAGE" && typeof prepared.content === "string") prepared.content = stripSystemMessageWrappers(prepared.content);
          const block = formatTranscriptItem(prepared, {
            includeThinking: Boolean(includeThinking), includeToolCalls: level === 3, toolCallMode: level === 1 ? "none" : level === 2 ? "summary" : "default",
            fullArgs: level === 3, explicitFullArgs: level === 3, full: true, fromCompact: false, maxContentChars: Infinity, maxThinkingChars: Infinity, stripBoilerplate: false, readableExport: true, convId
          });
          if (level < 3 && !block.includes("\n\n")) { stats.omittedSteps++; continue; }
          stats.matchingSteps++;
          if (stats.exportedSteps >= maxSteps) continue;
          if (stats.exportedSteps > 0) writeChunk("\n\n---\n\n");
          let outBlock = balanceMarkdownBlock(block);
          if (redact) outBlock = redactUserExportSecrets(outBlock);
          else if (!stats.potentialSecretsDetected && hasPotentialUserExportSecrets(outBlock)) stats.potentialSecretsDetected = true;
          if (redactPaths) outBlock = redactUserExportPaths(outBlock, { workspacePath: resolvedWorkspace });
          writeChunk(outBlock);
          stats.exportedSteps++;
        }
      } finally { rl.close(); fileStream.destroy(); rl = undefined; fileStream = undefined; }
    }

    if (stats.exportedSteps === 0) writeChunk("*(No matching steps)*");
    writeChunk(
      `\n\n---\n\n*Exported ${stats.exportedSteps} step(s) at level ${level} (${levelName}) (of ${stats.matchingSteps} matching, ${stats.omittedSteps} omitted by level filter, ${stats.totalSteps} total; ` +
      `${stats.userTurns} user turns, ${stats.assistantTurns} assistant turns, ${stats.toolCallCount} tool calls, ${stats.errorCount} errors` +
      `${stats.corruptLines > 0 ? `, ${stats.corruptLines} corrupt line(s) skipped` : ""}).*\n`
    );

    fs.closeSync(fd);
    fd = undefined;
    let cleanupWarning = null;
    for (let attempt = 0; ; attempt++) {
      try {
        _testHooks?.beforePublish?.(outFilePath, { convId, index: _fileIndex, attempt });
        cleanupWarning = publishNewExportFile(tmpOut, outFilePath);
        ownedTmp = false;
        break;
      } catch (err) {
        if (err?.code !== "EEXIST" || attempt >= 15) {
          if (err && typeof err === "object") err.failedOutputPath = outFilePath;
          throw err;
        }
        outFilePath = planUserExportFiles([convId], path.dirname(outFilePath))[0];
      }
    }
    return { conversationId: convId, sourceLog, sourcePath: displayPath, workspacePath: resolvedWorkspace, outputPath: outFilePath, sessionKind: lineage.sessionKind, parentConvId: lineage.parentConvId, rosterName: lineage.rosterName, level, levelName, ...stats, truncatedSteps: stats.matchingSteps > stats.exportedSteps, ...(cleanupWarning ? { cleanupWarning } : {}) };
  } finally {
    rl?.close(); fileStream?.destroy();
    if (fd !== undefined) { try { fs.closeSync(fd); } catch {} }
    if (ownedTmp) { try { fs.unlinkSync(tmpOut); } catch {} }
  }
}

// Streams full human-readable Markdown transcripts (`<convId>.md`) into an existing user-created directory.
export async function exportReadableTranscriptToDir({
  conversationIds = [], parentId = null, filePath: explicitFile = null,
  outDir, startStep, endStep, limit, level = 2, includeThinking = false, redact = false, redactPaths = false, allowExternalPaths = false, workspacePath = null, _testHooks = null
} = {}) {
  const sel = computeExportTargetKey(conversationIds, parentId, explicitFile, "user-export");
  const failExport = (msg, consume = true) => {
    if (consume) consumeTranscriptAccessGrant({ subcommand: "user-export", targetConvId: sel.targetKey });
    return { isError: true, text: msg, error: msg };
  };

  let envConvId = null;
  try { envConvId = resolveCallerEnvId(); } catch (err) { return failExport(err.message); }
  if (envConvId) {
    const callerLineage = inspectConvLineageFromDisk(envConvId);
    if (envConvId === "global" || callerLineage.lineageStatus !== "ok" || !isTopLevelUnrestrictedSession(envConvId, callerLineage)) {
      return failExport(`Antigravity Execution Governance: Full readable '--user-export' is restricted to verified top-level user sessions and is disabled for child/subagent/swarm or unverified sessions (caller: ${envConvId}).`);
    }
  }

  if (level !== 1 && level !== 2 && level !== 3) return failExport(`Invalid '--level' value '${level}': expected 1 (Conversation), 2 (Context), or 3 (Full).`);
  const rawIdList = Array.isArray(conversationIds) ? conversationIds : (conversationIds != null ? [conversationIds] : []);
  if (rawIdList.some((v) => String(v ?? "").split(",").every((p) => !p.trim()))) return failExport("Flag '--id' must contain at least one non-empty conversation ID or 'current'.");
  let safeOutDir;
  try { safeOutDir = resolveUserExportOutDir(outDir, { requireFixed: Boolean(envConvId), allowMissingFixed: true }); } catch (err) { return failExport(err.message); }
  if (limit != null && (!Number.isInteger(Number(limit)) || Number(limit) <= 0)) return failExport(`Invalid '--limit' value '${limit}': expected a positive integer.`);
  const maxSteps = limit != null ? Number(limit) : Infinity;
  const requestDigest = computeUserExportRequestDigest({ level, includeThinking: Boolean(includeThinking), redact: Boolean(redact), redactPaths: Boolean(redactPaths), start: startStep ?? null, end: endStep ?? null, limit: limit ?? null });

  const resolvedTargets = resolveExportTargets({
    sel, explicitFile, startStep, endStep, requestDigest,
    subcommand: "user-export", singleMode: "full", preferFullSibling: true, allowExternalPaths, fail: failExport
  });
  if (resolvedTargets.error) return resolvedTargets.error;
  const { targets, displayParentFilter } = resolvedTargets;

  try { safeOutDir = ensureFixedUserExportDir(outDir, { requireFixed: Boolean(envConvId) }); } catch (err) { return failExport(err.message, false); }

  let outPaths;
  try { outPaths = planUserExportFiles(targets.map((t) => t.convId), safeOutDir); } catch (err) { return failExport(err.message, false); }

  const generatedAt = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  const files = [];
  for (const [i, target] of targets.entries()) {
    try {
      files.push(await streamReadableTranscriptToFile({ convId: target.convId, filePath: target.filePath, chunkDir: target.chunkDir || null, chunkFiles: target.chunkFiles || null, fromCompactOverride: target.fromCompact, outFilePath: outPaths[i], generatedAt, startStep, endStep, maxSteps, level, includeThinking: Boolean(includeThinking), redact: Boolean(redact), redactPaths: Boolean(redactPaths), workspacePath, envConvId, _testHooks, _fileIndex: i }));
    } catch (err) {
      const failedPath = err?.failedOutputPath || outPaths[i];
      const result = failExport(`Failed to write readable transcript export '${failedPath}': ${err.message}`, false);
      return { ...result, partial: files.length > 0, exportedCount: files.length, files, failedConversationId: target.convId, notAttemptedConversationIds: targets.slice(i + 1).map((t) => t.convId) };
    }
  }
  return { userExport: true, generatedAt, outputDir: safeOutDir, parentFilter: displayParentFilter, level, levelName: USER_EXPORT_LEVEL_NAMES[level], includeThinking: Boolean(includeThinking), redact: Boolean(redact), redactPaths: Boolean(redactPaths), omittedSteps: files.reduce((sum, f) => sum + (f.omittedSteps || 0), 0), exportedCount: files.length, files };
}

function resolveTargetFileInBrainDirs(brainDirs, convId, { allowChunks = false, preferFull = false } = {}) {
  if (!convId || typeof convId !== "string" || /[\\/]|\.\./.test(convId)) {
    return { error: `Invalid conversation ID '${convId}'.` };
  }
  const searched = [];
  let newest = null;
  for (const brainDir of brainDirs) {
    const realBrain = realOrNull(brainDir) || path.resolve(brainDir);
    const expectedSessionDir = path.join(realBrain, convId);
    if (!fs.existsSync(expectedSessionDir)) {
      searched.push(expectedSessionDir);
      continue;
    }
    const logsDir = path.join(expectedSessionDir, ".system_generated", "logs");
    const compactPath = path.join(logsDir, "transcript.jsonl"), fullPath = path.join(logsDir, "transcript_full.jsonl");
    const targetPath = fs.existsSync(compactPath) ? compactPath : fs.existsSync(fullPath) ? fullPath : null;
    if (!targetPath) {
      if (allowChunks) {
        const ch = resolveBrainChunkLogs(logsDir, brainDir, expectedSessionDir, { preferFull });
        if (ch?.error) return { error: ch.error };
        if (ch && (!newest || ch.mtimeMs > newest.mtimeMs)) newest = { filePath: ch.chunkFiles[0], chunkDir: ch.chunkDir, chunkFiles: ch.chunkFiles, fromCompact: ch.fromCompact, convId, mtimeMs: ch.mtimeMs };
        if (ch) continue;
      }
      searched.push(compactPath);
      continue;
    }
    const realCandidate = realOrNull(targetPath);
    if (!realCandidate || !isContainedInDir(realCandidate, expectedSessionDir) || !isContainedInAnyBrainDir(realCandidate, brainDirs)) {
      return {
        error: `Security containment error: resolved path '${realCandidate || targetPath}' escapes conversation directory '${expectedSessionDir}'.`
      };
    }
    let mtimeMs = 0;
    try { const st = fs.statSync(realCandidate); if (!st.isFile()) return { error: `Invalid transcript path '${targetPath}': target is not a regular file.` }; mtimeMs = st.mtimeMs; } catch (err) { return { error: `Unable to stat transcript path '${targetPath}': ${err.message}` }; }
    if (!newest || mtimeMs > newest.mtimeMs) {
      newest = { filePath: realCandidate, convId, mtimeMs };
    }
  }
  if (newest) return { filePath: newest.filePath, chunkDir: newest.chunkDir || null, chunkFiles: newest.chunkFiles || null, fromCompact: newest.fromCompact, convId };
  return { error: `Transcript not found for conversation '${convId}'. Searched: ${searched.join(", ")}` };
}

export const ANALYZE_RECORD_KEYS = Object.freeze([
  "fileOrdinal", "step_index", "type", "status", "source", "created_at", "model",
  "input_tokens", "output_tokens", "cache_read_tokens", "exit_code",
  "content", "tool_calls", "truncated_fields", "upstreamTruncated", "hookRewritten", "detectedError", "maskedError", "compactionKind"
]);
const ANALYZE_SOURCE_CAP = 16 * 1024 * 1024, ANALYZE_OUTPUT_CAP = INLINE_SAFE_CHARS, ANALYZE_PROBE_CAP = 64 * 1024, ANALYZE_TIMEOUT_MS = 5000;

export function captureAnalyzeSourceFile(candidatePath, expectedReal, canonRoot, hooks = null) {
  const cap = BigInt(ANALYZE_SOURCE_CAP);
  const before = fs.lstatSync(candidatePath, { bigint: true });
  if (!before.isFile() || before.nlink !== 1n || before.size < 1n || before.size > cap) throw new Error("Transcript source failed integrity or 16 MiB size check");
  const opened = openRegularFile(candidatePath, { followSymlinks: false, expectedPath: expectedReal });
  if (!opened || opened.stat.nlink !== 1n || opened.stat.size < 1n || opened.stat.size > cap) { if (opened) fs.closeSync(opened.fd); throw new Error("Transcript source failed regular-file open check"); }
  try {
    hooks?.afterOpen?.();
    const buf = Buffer.alloc(Number(opened.stat.size));
    for (let off = 0; off < buf.length; ) { const k = fs.readSync(opened.fd, buf, off, buf.length - off, off); if (!k) throw new Error("Transcript source truncated during read"); off += k; }
    hooks?.afterRead?.();
    const f = fs.fstatSync(opened.fd, { bigint: true }), p = fs.lstatSync(candidatePath, { bigint: true }), realAfter = fs.realpathSync.native(candidatePath);
    if (!p.isFile() || p.nlink !== 1n || f.nlink !== 1n || f.dev !== opened.stat.dev || f.ino !== opened.stat.ino || p.dev !== opened.stat.dev || p.ino !== opened.stat.ino ||
        f.size < opened.stat.size || p.size < opened.stat.size || realAfter !== opened.realPath || !isContainedInDir(realAfter, canonRoot)) throw new Error("Transcript source identity changed during read");
    return buf;
  } finally { fs.closeSync(opened.fd); }
}

function resolveAnalyzeSourcePath(targetConvId) {
  const found = new Map();
  for (const root of getBrainDirs()) {
    let st, cur = root, missing = false;
    try { st = fs.lstatSync(root); } catch (e) { if (e?.code === "ENOENT") continue; return { error: "Invalid brain root" }; }
    if (st.isSymbolicLink() || !st.isDirectory()) return { error: "Untrusted brain root" };
    for (const seg of [targetConvId, ".system_generated", "logs"]) {
      cur = path.join(cur, seg);
      try { st = fs.lstatSync(cur); } catch (e) { if (e?.code === "ENOENT") { missing = true; break; } return { error: "Inaccessible transcript directory" }; }
      if (st.isSymbolicLink() || !st.isDirectory()) return { error: "Untrusted symlink in transcript directory" };
    }
    if (missing) continue;
    const convReal = fs.realpathSync.native(path.join(root, targetConvId)), rootReal = fs.realpathSync.native(root);
    if (!isContainedInDir(convReal, rootReal)) return { error: "Transcript escapes brain root" };
    if (!found.has(convReal)) found.set(convReal, { logsDir: cur, rootReal });
  }
  if (found.size !== 1) return { error: found.size > 1 ? "Ambiguous transcript ownership across brain roots" : "Authorized transcript not found" };
  const { logsDir, rootReal } = found.values().next().value, fullPath = path.join(logsDir, "transcript_full.jsonl");
  let usedCompact = false;
  try { const fsStat = fs.lstatSync(fullPath); if (fsStat.isSymbolicLink() || !fsStat.isFile()) return { error: "Untrusted full transcript file" }; }
  catch (e) { if (e?.code !== "ENOENT") return { error: "Full transcript file is inaccessible" }; usedCompact = true; }
  const leafPath = usedCompact ? path.join(logsDir, "transcript.jsonl") : fullPath;
  try {
    const ls = fs.lstatSync(leafPath), realLeaf = !ls.isSymbolicLink() && ls.isFile() ? fs.realpathSync.native(leafPath) : "";
    return realLeaf && isContainedInDir(realLeaf, rootReal) ? { leafPath, realLeaf, rootReal, usedCompact } : { error: "Untrusted transcript leaf file" };
  } catch { return { error: "Authorized transcript file not found" }; }
}

function resolveTrustedJqPath() {
  const isWin = process.platform === "win32";
  const excluded = [process.cwd(), os.tmpdir(), getStateDir(), ...getBrainDirs()].map(realOrNull).filter(Boolean);
  const candidates = isWin
    ? [...new Set([process.env.ProgramFiles, process.env.ProgramW6432].filter(Boolean))].flatMap((pf) => [[path.join(pf, "jq", "jq.exe"), [pf]], [path.join(pf, "jq.exe"), [pf]]])
    : [["/usr/bin/jq", ["/usr/bin"]], ["/usr/local/bin/jq", ["/usr/local/bin", "/usr/local/Cellar/jq"]], ["/opt/homebrew/bin/jq", ["/opt/homebrew/bin", "/opt/homebrew/Cellar/jq"]], ["/opt/local/bin/jq", ["/opt/local/bin"]]];
  for (const [cand, prefixes] of candidates) {
    try { fs.lstatSync(cand); } catch (e) { if (e?.code === "ENOENT") continue; return { error: "Trusted jq candidate inaccessible" }; }
    const real = realOrNull(cand);
    if (!real || !prefixes.map(realOrNull).filter(Boolean).some((p) => isContainedInDir(real, p)) || excluded.some((x) => isContainedInDir(real, x))) return { error: "Untrusted jq executable location" };
    try {
      const st = fs.statSync(real);
      if (!st.isFile() || (!isWin && (st.mode & 0o111) === 0)) return { error: "Untrusted jq executable permissions" };
      if (!isWin) for (let cur = real; ; cur = path.dirname(cur)) { if ((fs.lstatSync(cur).mode & 0o022) !== 0) return { error: "Unsafe writable jq ancestor directory" }; if (path.dirname(cur) === cur) break; }
    } catch { return { error: "Unable to verify trusted jq executable" }; }
    return { jqPath: real };
  }
  return { error: "Trusted jq 1.7/1.8 executable is not installed" };
}

function classifyJqFailure(res) {
  const errText = res.stderr ? res.stderr.toString("utf8") : "";
  if (res.status === 3 || /compile error/i.test(errText)) {
    return /Invalid escape/i.test(errText)
      ? "Analytical jq filter failed (compile error: invalid string escape; use --jq64 for quotes)"
      : "Analytical jq filter failed (compile/syntax error)";
  }
  const idxMatch = errText.match(/Cannot index (string|number|boolean|array|object|null) with (string|number)/i);
  if (idxMatch) {
    const obj = idxMatch[1].toLowerCase(), key = idxMatch[2].toLowerCase();
    const hint = obj === "array" && key === "string" ? "; input is a JSON array, wrap with [.[] | ...]" : "";
    return `Analytical jq filter failed (runtime type error: cannot index ${obj} with ${key}${hint})`;
  }
  if (/Cannot iterate over null|null \(null\) (?:has no keys|cannot be matched)/i.test(errText)) {
    return 'Analytical jq filter failed (runtime null error: guard optional fields with // [] or // "" or ?)';
  }
  const iterMatch = errText.match(/Cannot iterate over (string|number|boolean)/i);
  if (iterMatch) {
    return `Analytical jq filter failed (runtime type error: cannot iterate over ${iterMatch[1].toLowerCase()})`;
  }
  if (/split input and separator must be strings/i.test(errText)) {
    return 'Analytical jq filter failed (runtime string error: guard optional text fields with // "")';
  }
  return "Analytical jq filter failed";
}

function measureAnalyzeArrayFit(arr, envBytes, { maxItems = arr.length, extraForK = () => 0 } = {}) {
  let bodyBytes = 0, fitCount = 0, firstItemBytes = 0;
  const itemJson = [];
  for (let i = 0; i < arr.length; i++) {
    const s = JSON.stringify(arr[i]);
    const b = Buffer.byteLength(s, "utf8") + (i > 0 ? 1 : 0);
    if (i === 0) firstItemBytes = b;
    if (i >= maxItems || envBytes + extraForK(i + 1) + bodyBytes + b > ANALYZE_OUTPUT_CAP) break;
    itemJson.push(s);
    bodyBytes += b;
    fitCount = i + 1;
  }
  return { fitCount, firstItemBytes, itemJson };
}

function formatAnalyzeBudgetShapeHint(parsedVals, outBytes, envelopeBytes) {
  if (parsedVals.length === 1 && Array.isArray(parsedVals[0]) && parsedVals[0].length > 0) {
    const arr = parsedVals[0];
    const { fitCount: exactFit, firstItemBytes } = measureAnalyzeArrayFit(arr, envelopeBytes + 2);
    const avg = Math.max(1, Math.round(outBytes / arr.length));
    if (exactFit > 0) return ` [${arr.length} items, ~${avg} B/item; ${exactFit} fit, try .[:${exactFit}]]`;
    const maxSingleItem = ANALYZE_OUTPUT_CAP - (envelopeBytes + 2);
    return ` [${arr.length} items; item 0 is ${firstItemBytes.toLocaleString("en-US")} B (max ${maxSingleItem.toLocaleString("en-US")} B after envelope); project fewer fields or use step --field]`;
  }
  return parsedVals.length > 1 ? ` [${parsedVals.length} values; wrap in [...] and slice or count]` : "";
}

export function analyzeTranscript({ conversationId, expression } = {}) {
  const fail = (error, errorCode = null) => ({ isError: true, error, ...(errorCode ? { errorCode } : {}) });
  const validExpr = validateAnalyzeJqExpression(expression);
  if (!validExpr.ok) return fail(validExpr.error);
  const rawTarget = String(conversationId || "").trim();
  if (!rawTarget || (rawTarget.toLowerCase() !== "current" && (!isSafeSessionId(rawTarget) || rawTarget === "global"))) return fail("Invalid conversation ID");
  const auth = claimAnalyzeGrant({ targetConvId: rawTarget, requestDigest: computeAnalyzeRequestDigest(expression) });
  if (!auth.allowed) return fail(auth.error);
  const src = resolveAnalyzeSourcePath(auth.targetConvId);
  if (src.error) return fail(src.error);
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(captureAnalyzeSourceFile(src.leafPath, src.realLeaf, src.rootReal)); } catch (e) { return fail(e.message || "Transcript source failed integrity or UTF-8 decode"); }
  const lines = text.split("\n"), terminated = text.endsWith("\n");
  if (terminated) lines.pop();
  let incomplete = false, normBytes = 0, lastToolPlanner = null, prevWasManualCompact = false;
  const rows = [];
  for (let i = 0; i < lines.length; i++) {
    let r;
    try { r = JSON.parse(lines[i]); } catch { if (i === lines.length - 1 && !terminated && lines[i].trim()) { incomplete = true; break; } return fail("Transcript contains malformed record"); }
    if (!r || typeof r !== "object" || Array.isArray(r) || (r.step_index != null && !Number.isSafeInteger(r.step_index)) || ("content" in r && typeof r.content !== "string") ||
        ("tool_calls" in r && !Array.isArray(r.tool_calls)) || ("truncated_fields" in r && !Array.isArray(r.truncated_fields)) ||
        ["source", "type", "status", "created_at"].some((k) => k in r && r[k] !== null && typeof r[k] !== "string")) return fail("Transcript contains invalid record schema");
    const norm = normalizeStepRecordForOutput(r, { fromCompact: src.usedCompact, includeThinking: false });
    lastToolPlanner = updateLastToolPlanner(lastToolPlanner, r, src.usedCompact);
    const resolvedPt = resolvePrecedingToolSlot(lastToolPlanner, r);
    const out = { fileOrdinal: i, step_index: r.step_index ?? null, type: r.type ?? null, status: r.status ?? null };
    for (const k of ["source", "created_at", "model"]) if (k in r && (r[k] === null || typeof r[k] === "string")) out[k] = r[k];
    for (const k of ["input_tokens", "output_tokens", "cache_read_tokens", "exit_code"]) if (k in r && typeof r[k] === "number" && Number.isFinite(r[k])) out[k] = r[k];
    for (const k of ["content", "tool_calls"]) if (k in norm && norm[k] !== undefined) out[k] = norm[k];
    if (Array.isArray(norm.truncated_fields) && norm.truncated_fields.length) out.truncated_fields = norm.truncated_fields;
    if (hasRecordedUpstreamTruncation(r)) out.upstreamTruncated = true;
    if (hasRecordedHookRewrite(r)) out.hookRewritten = true;
    if (detectedErrorMetadata(norm).detectedError) out.detectedError = true;
    else if (!isStructuredErrorItem(norm) && isMaskedExitErrorItem(r, resolvedPt)) out.maskedError = true;
    if (r.type === "CHECKPOINT") out.compactionKind = prevWasManualCompact ? "manual" : "auto";
    prevWasManualCompact = nextManualCompactState(prevWasManualCompact, r);
    const row = JSON.stringify(out) + "\n";
    if ((normBytes += Buffer.byteLength(row, "utf8")) > ANALYZE_SOURCE_CAP) return fail("Normalized transcript exceeds 16 MiB cap", "SOURCE_CAP");
    rows.push(row);
  }
  if (!rows.length) return fail("Transcript contains no valid records");
  const jq = resolveTrustedJqPath();
  if (jq.error) return fail(jq.error, jq.error === "Trusted jq 1.7/1.8 executable is not installed" ? "JQ_MISSING" : null);
  const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-analyze-"));
  try {
    if (process.platform !== "win32") fs.chmodSync(emptyDir, 0o700);
    const env = { HOME: emptyDir, USERPROFILE: emptyDir, LC_ALL: "C", ...(process.platform === "win32" && process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}), ...(process.platform === "win32" && process.env.WINDIR ? { WINDIR: process.env.WINDIR } : {}) };
    const opts = { shell: false, cwd: emptyDir, env, killSignal: "SIGKILL", windowsHide: true };
    const ver = spawnSync(jq.jqPath, ["--version"], { ...opts, timeout: 1000, maxBuffer: 256 });
    if (ver.error || ver.status !== 0 || ver.signal || ver.stderr?.length || !/^jq-1\.(?:7|8)(?:\.\d+)?(?:-apple)?$/.test(ver.stdout.toString("utf8").trim())) return fail("Unsupported or unavailable jq version (requires 1.7.x or 1.8.x)", "JQ_UNSUPPORTED");
    const res = spawnSync(jq.jqPath, ["-L", emptyDir, "-s", "-c", "--", expression], { ...opts, input: Buffer.from(rows.join(""), "utf8"), timeout: ANALYZE_TIMEOUT_MS, maxBuffer: ANALYZE_PROBE_CAP });
    if (res.error?.code === "ETIMEDOUT") return fail("Analytical filter timeout after 5 seconds", "TIMEOUT");
    if (res.stderr?.length) return fail(classifyJqFailure(res), "JQ_FAILED");
    if (res.error?.code === "ENOBUFS") return fail(`Analytical output exceeds ${ANALYZE_PROBE_CAP.toLocaleString("en-US")} bytes (hard limit ${ANALYZE_OUTPUT_CAP.toLocaleString("en-US")} bytes)`, "BUDGET_EXCEEDED");
    if (res.error || res.status !== 0 || res.signal) return fail(classifyJqFailure(res), "JQ_FAILED");
    let outStr;
    try { outStr = new TextDecoder("utf-8", { fatal: true }).decode(res.stdout); } catch { return fail("Analytical filter emitted invalid UTF-8"); }
    let vals = [];
    const parsedVals = [];
    if (outStr.length > 0) {
      if (!outStr.endsWith("\n")) return fail("Analytical filter emitted unterminated JSON output");
      vals = (outStr.endsWith("\r\n") ? outStr.slice(0, -2) : outStr.slice(0, -1)).split(/\r?\n/);
      for (const v of vals) { if (!v.trim()) return fail("Analytical filter emitted blank output line"); try { parsedVals.push(JSON.parse(v)); } catch { return fail("Analytical filter emitted invalid JSON"); } }
    }
    const source = src.usedCompact ? "compact" : "full";
    const envelopePrefix = `{"source":"${source}","records":${rows.length},"incompleteTrailingRecordOmitted":${incomplete},"results":[`;
    const envelopeSuffix = "]}\n";
    const json = `${envelopePrefix}${vals.join(",")}${envelopeSuffix}`;
    const outBytes = Buffer.byteLength(json, "utf8");
    let finalJson = json;
    let clamped = false;
    if (outBytes > ANALYZE_OUTPUT_CAP) {
      if (parsedVals.length === 1 && Array.isArray(parsedVals[0]) && parsedVals[0].length > 1) {
        const arr = parsedVals[0];
        const baseEnvBytes = Buffer.byteLength(
          `{"source":"${source}","records":${rows.length},"incompleteTrailingRecordOmitted":${incomplete},"clamped":true,"shownItems":,"totalItems":${arr.length},"next":".[:]","results":[[]]}\n`,
          "utf8"
        );
        const { fitCount: bestK, itemJson } = measureAnalyzeArrayFit(arr, baseEnvBytes, { maxItems: arr.length - 1, extraForK: (k) => 2 * String(k).length });
        if (bestK >= 1) {
          const clampedJson = `{"source":"${source}","records":${rows.length},"incompleteTrailingRecordOmitted":${incomplete},"clamped":true,"shownItems":${bestK},"totalItems":${arr.length},"next":".[${bestK}:]","results":[[${itemJson.join(",")}]]}\n`;
          if (Buffer.byteLength(clampedJson, "utf8") <= ANALYZE_OUTPUT_CAP) { finalJson = clampedJson; clamped = true; }
        }
      }
      if (!clamped) {
        const envelopeBytes = Buffer.byteLength(envelopePrefix, "utf8") + Buffer.byteLength(envelopeSuffix, "utf8");
        const shapeHint = formatAnalyzeBudgetShapeHint(parsedVals, outBytes, envelopeBytes);
        return fail(`Analytical output is ${outBytes.toLocaleString("en-US")} bytes (hard limit ${ANALYZE_OUTPUT_CAP.toLocaleString("en-US")} bytes)${shapeHint}`, "BUDGET_EXCEEDED");
      }
    }
    try { fs.rmSync(emptyDir, { recursive: true, force: true }); } catch { return fail("Temporary execution directory cleanup failed"); }
    return fs.existsSync(emptyDir) ? fail("Temporary execution directory cleanup failed") : { json: finalJson, source, records: rows.length, incompleteTrailingRecordOmitted: incomplete, ...(clamped ? { clamped: true } : {}) };
  } finally { try { fs.rmSync(emptyDir, { recursive: true, force: true }); } catch {} }
}
