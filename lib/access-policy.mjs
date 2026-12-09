/**
 * Shared transcript access policy store, atomic 10s capability grants,
 * transcript lineage inspector, and 5-tier caller-access evaluator.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getCanonicalStateDir, getStateDir } from "../scripts/state-dir.mjs";
import { getBrainDirs, inferBrainRootFromTranscriptPath, openRegularFile, readBoundedFile, withStateLock, writeAtomicFile } from "./path-guards.mjs";

export const ACTIVE_SWARM_WINDOW_MS = 5 * 60 * 1000;
export const TRANSCRIPT_ACCESS_DEFAULT_TTL_MS = 3600000;
export const STATE_TTL_MS = 3600000;
export const HOOK_GRANT_TTL_MS = 10000;
export const USER_EXPORT_GRANT_TTL_MS = 5 * 60 * 1000;

function getGrantTtlMs(grant) {
  return grant?.subcommand === "user-export" ? USER_EXPORT_GRANT_TTL_MS : HOOK_GRANT_TTL_MS;
}

const STANDALONE_DIRECTIVE_LINE_RE = /^(?:@[a-zA-Z0-9_-]+\s+)?\[agy-transcript-access:\s*(deny|self-only|allow)\]\s*$/i;

let processClaimedGrantMeta = null;

export function getTranscriptAccessPolicyPath() {
  return path.join(getStateDir(), "transcript-access.json");
}

export function getGrantsDir() {
  return path.join(getStateDir(), "grants");
}

function normalizePatternList(rawList) {
  if (!rawList) return [];
  const arr = Array.isArray(rawList)
    ? rawList
    : String(rawList).split(",").map((s) => s.trim()).filter(Boolean);
  return Array.from(new Set(arr.map((s) => String(s).trim()).filter(Boolean)));
}

const isRecord = (value) => value && typeof value === "object" && !Array.isArray(value);
const isPatternList = (value) => value == null || typeof value === "string" ||
  (Array.isArray(value) && value.every((pattern) => typeof pattern === "string"));
const restrictsAccess = (policy) => policy.mode !== "open" || policy.allow.length > 0 || policy.deny.length > 0;

export function readStateJson(file, maxBytes, { since = -Infinity, observed = false, onFresh } = {}) {
  const opened = openRegularFile(file, { expectedPath: file });
  if (!opened) {
    if (observed) throw new Error(`Observed state disappeared: ${file}`);
    return null;
  }
  try {
    const mtimeMs = Number(opened.stat.mtimeMs);
    if (mtimeMs < since) return null;
    onFresh?.();
    const bytes = readBoundedFile(opened, maxBytes);
    const after = fs.fstatSync(opened.fd, { bigint: true });
    if (after.size !== opened.stat.size || after.mtimeNs !== opened.stat.mtimeNs) throw new Error(`State changed while reading: ${file}`);
    const parsed = JSON.parse(bytes.toString("utf8"));
    if (!isRecord(parsed)) throw new Error(`Invalid state object: ${file}`);
    return { parsed, mtimeMs };
  } finally { fs.closeSync(opened.fd); }
}

export function readTranscriptAccessStore() {
  const filePath = getTranscriptAccessPolicyPath();
  const now = Date.now();
  const baseStore = {
    version: 1,
    activeOwnerId: null,
    policies: Object.create(null),
    lastHookGrant: null,
    lastAccessMutationGrant: null
  };
  try {
    const root = getCanonicalStateDir();
    const snapshot = root && readStateJson(path.join(root, path.basename(filePath)), 1024 * 1024);
    if (!snapshot) return baseStore;
    const { parsed } = snapshot;
    const rawPolicies = parsed.policies;
    if (!isRecord(rawPolicies) || ![undefined, 1, 2].includes(parsed.version) ||
        (parsed.activeOwnerId != null && typeof parsed.activeOwnerId !== "string")) {
      throw new Error("Invalid policy store envelope");
    }
    const { policies } = baseStore;
    for (const [ownerId, pol] of Object.entries(rawPolicies)) {
      if (!isRecord(pol) || !["open", "allowlist", "self-only", "deny"].includes(pol.mode) ||
          (pol.ownerId !== undefined && pol.ownerId !== ownerId) || !isPatternList(pol.allow) || !isPatternList(pol.deny)) {
        throw new Error("Invalid policy entry");
      }
      const updatedAt = Number(pol.updatedAt || pol.createdAt || 0);
      const ttlMs = Number(pol.ttlMs) > 0 ? Number(pol.ttlMs) : TRANSCRIPT_ACCESS_DEFAULT_TTL_MS;
      const createdAt = Number(pol.createdAt || updatedAt);
      if (!Number.isFinite(updatedAt) || updatedAt <= 0 || !Number.isFinite(createdAt) || createdAt <= 0 || !Number.isFinite(ttlMs)) {
        throw new Error("Invalid policy timestamp or TTL");
      }
      if ((now - updatedAt) < ttlMs) {
        policies[ownerId] = {
          ownerId,
          mode: pol.mode,
          allow: normalizePatternList(pol.allow),
          deny: normalizePatternList(pol.deny),
          createdAt,
          updatedAt,
          ttlMs
        };
      }
    }

    let activeOwnerId = parsed.activeOwnerId && policies[parsed.activeOwnerId] ? parsed.activeOwnerId : null;
    if (!activeOwnerId) {
      const sortedOwners = Object.values(policies).sort((a, b) => b.updatedAt - a.updatedAt);
      if (sortedOwners.length > 0) activeOwnerId = sortedOwners[0].ownerId;
    }

    const freshGrant = (g) => isRecord(g) && typeof g.callerConvId === "string" && g.callerConvId &&
      Number.isFinite(g.ts) && g.ts <= now && (now - g.ts) < HOOK_GRANT_TTL_MS;

    return {
      version: 1,
      activeOwnerId,
      policies,
      lastHookGrant: freshGrant(parsed.lastHookGrant) && typeof parsed.lastHookGrant.subcommand === "string" ? parsed.lastHookGrant : null,
      lastAccessMutationGrant: freshGrant(parsed.lastAccessMutationGrant) && parsed.lastAccessMutationGrant.isMutation === true ? parsed.lastAccessMutationGrant : null
    };
  } catch (cause) {
    throw Object.assign(new Error(`Transcript policy state unavailable: ${filePath}. Stop active writers and repair or restore the policy file.`, { cause }), { code: "AGY_POLICY_STATE" });
  }
}

export function writeTranscriptAccessStore(store) {
  fs.mkdirSync(getStateDir(), { recursive: true });
  const file = path.join(getCanonicalStateDir(), "transcript-access.json");
  writeAtomicFile(file, JSON.stringify({
    version: 1,
    activeOwnerId: store.activeOwnerId || null,
    policies: store.policies || {},
    lastHookGrant: store.lastHookGrant || null,
    lastAccessMutationGrant: store.lastAccessMutationGrant || null
  }, null, 2));
}

function listFreshGrantRecords(prefix = "grant-") {
  const dir = getGrantsDir();
  if (!fs.existsSync(dir)) return [];
  const now = Date.now();
  const out = [];
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  for (const name of names) {
    if (!name.startsWith(prefix) || !name.endsWith(".json")) continue;
    const full = path.join(dir, name);
    try {
      const parsed = JSON.parse(fs.readFileSync(full, "utf-8"));
      if (!parsed || typeof parsed !== "object" || typeof parsed.ts !== "number" || !Number.isFinite(parsed.ts)) {
        try { fs.unlinkSync(full); } catch {}
        continue;
      }
      const age = now - parsed.ts;
      if (age >= getGrantTtlMs(parsed)) {
        try { fs.unlinkSync(full); } catch {}
        continue;
      }
      if (age < 0) continue;
      out.push({ filePath: full, grant: parsed });
    } catch {
      try {
        const st = fs.statSync(full);
        if ((now - st.mtimeMs) >= HOOK_GRANT_TTL_MS) fs.unlinkSync(full);
      } catch {}
    }
  }
  out.sort((a, b) => b.grant.ts - a.grant.ts);
  return out;
}

function claimGrantFileAtomically(filePath) {
  const claimedPath = `${filePath}.claimed.${process.pid}.${crypto.randomUUID()}`;
  try { fs.renameSync(filePath, claimedPath); } catch { return null; }
  try {
    const raw = fs.readFileSync(claimedPath, "utf-8");
    try { fs.unlinkSync(claimedPath); } catch {}
    const parsed = JSON.parse(raw);
    const age = Date.now() - parsed?.ts;
    if (parsed && typeof parsed.ts === "number" && Number.isFinite(parsed.ts) && age >= 0 && age < getGrantTtlMs(parsed)) {
      return parsed;
    }
    return null;
  } catch {
    try { fs.unlinkSync(claimedPath); } catch {}
    return null;
  }
}

export function recordTranscriptHookGrant({
  callerConvId = "global",
  subcommand = "read",
  targetConvId = null,
  mode = "open",
  isMutation = false,
  requestDigest = null
} = {}) {
  const grantsDir = getGrantsDir();
  const now = Date.now();
  const prefix = isMutation ? "mut-" : "grant-";
  const payloadObj = isMutation
    ? { callerConvId, ts: now, isMutation: true }
    : {
        callerConvId, subcommand, targetConvId, mode, ts: now,
        ...((subcommand === "analyze" || subcommand === "user-export") && requestDigest ? { requestDigest } : {})
      };

  listFreshGrantRecords(prefix);

  try {
    fs.mkdirSync(grantsDir, { recursive: true });
    for (let attempt = 0; attempt < 4; attempt++) {
      const filePath = path.join(grantsDir, `${prefix}${now}-${process.pid}-${crypto.randomUUID()}.json`);
      try {
        const fd = fs.openSync(filePath, "wx", 0o600);
        try { fs.writeFileSync(fd, JSON.stringify(payloadObj), "utf-8"); } finally { fs.closeSync(fd); }
        return true;
      } catch {}
    }
  } catch {}
  return false;
}

const SESSION_FILE_RE = /^agy-session-([a-zA-Z0-9_-]+)\.json$/;
export const isSafeSessionId = (id) => typeof id === "string" && /^[a-zA-Z0-9_-]+$/.test(id) && id !== "governance-state";

export function resolveCallerEnvId() {
  const nativeId = process.env.ANTIGRAVITY_CONVERSATION_ID?.trim();
  const legacyId = process.env.GEMINI_CONVERSATION_ID?.trim();
  if (nativeId && legacyId && nativeId !== legacyId) throw new Error("Conflicting Antigravity caller identities");
  const id = nativeId || legacyId;
  if (id && !isSafeSessionId(id)) throw new Error("Invalid Antigravity caller identity");
  return id || null;
}

function readLaunchSession(root, id, since, options) {
  if (!isSafeSessionId(id)) throw new Error("Invalid launch session ID");
  const snapshot = readStateJson(path.join(root, `agy-session-${id}.json`), 256 * 1024, { since, ...options });
  if (!snapshot) return null;
  const { parsed, mtimeMs } = snapshot;
  const { conversationId, lineage, lastPollTime, lastSeenTime } = parsed;
  if ((conversationId !== undefined && conversationId !== id) ||
      (lineage !== undefined && (!isRecord(lineage) || ![null, undefined, "allow", "deny", "self-only"].includes(lineage.launchDirective) ||
        (lineage.parentConvId != null && !isSafeSessionId(lineage.parentConvId)))) ||
      [lastPollTime, lastSeenTime].some((ts) => ts !== undefined && !Number.isFinite(ts))) {
    throw new Error(`Invalid protected launch session: ${id}`);
  }
  return { ...parsed, mtimeMs };
}

function hasActiveLaunchRestrictedSession({ targetConvId = null, isMutation = false, isList = false } = {}) {
  const envConvId = resolveCallerEnvId();
  if (!envConvId && !isMutation && !isList && !targetConvId) return false;
  const stateDir = getCanonicalStateDir();
  if (!stateDir) return false;
  const since = Date.now() - ACTIVE_SWARM_WINDOW_MS;
  if (envConvId) {
    const directive = readLaunchSession(stateDir, envConvId, since)?.lineage?.launchDirective;
    return directive === "deny" || directive === "self-only";
  }
  const rawTarget = String(targetConvId || "");
  const multi = rawTarget.startsWith("multi:");
  const targets = multi ? rawTarget.slice(6).split(",") : [rawTarget.replace(/^parent:/, "")];
  let visited = 0;
  let fresh = 0;
  const onFresh = () => {
    if (++fresh > 256) throw new Error("Launch session scan exceeded 256 fresh records");
  };
  const dir = fs.opendirSync(stateDir);
  try {
    for (let entry; (entry = dir.readSync()); ) {
      if (++visited > 512) throw new Error("Launch session scan exceeded 512 entries");
      const id = SESSION_FILE_RE.exec(entry.name)?.[1];
      if (!id || id === "governance-state") continue;
      const lineage = readLaunchSession(stateDir, id, since, { observed: true, onFresh })?.lineage;
      const directive = lineage?.launchDirective;
      if (directive !== "deny" && directive !== "self-only") continue;
      if (isMutation || (isList && !targetConvId) || targets.includes(lineage.parentConvId) ||
          ((directive === "deny" || multi) && targets.includes(id))) return true;
    }
  } finally { dir.closeSync(); }
  return false;
}

export function canonicalizeTranscriptSubcommand(sub) {
  const s = String(sub || "").trim().toLowerCase();
  if (s === "read" || s === "outline" || s === "summary") return "read";
  if (s === "query" || s === "grep" || s === "search" || s === "find" || s === "tools") return "query";
  if (s === "step") return "step";
  if (s === "health" || s === "stats" || s === "info") return "health";
  if (s === "list" || s === "ls") return "list";
  if (s === "export" || s === "dump") return "export";
  if (s === "user-export") return "user-export";
  if (s === "analyze") return "analyze";
  if (s === "resolve") return "resolve";
  return s;
}

export function clearProcessTranscriptGrant() {
  processClaimedGrantMeta = null;
}

function cleanupGrantMatches(grant, reqCanon, targetConvId, envConvId, allowWildcard) {
  if (!grant || (envConvId && grant.callerConvId !== envConvId)) return false;
  if (canonicalizeTranscriptSubcommand(grant.subcommand) !== reqCanon) return false;
  if (targetConvId === "") return false;
  const gTarget = grant.targetConvId || null;
  if (targetConvId !== null && targetConvId !== undefined) {
    if (!gTarget) return false;
    const normCur = (v, fallback) => {
      const s = String(v);
      const low = s.toLowerCase();
      if (low === "current") return fallback;
      if (low === "parent:current") return `parent:${fallback}`;
      return s;
    };
    const effReq = normCur(targetConvId, envConvId || "current");
    const effGrant = normCur(gTarget, envConvId && grant.callerConvId === envConvId ? envConvId : "current");
    return effReq === effGrant;
  }
  return allowWildcard || gTarget === null;
}

export function consumeTranscriptAccessGrant({ subcommand = null, targetConvId = null, allowHelpCleanup = false } = {}) {
  let envConvId;
  try { envConvId = resolveCallerEnvId(); }
  catch { clearProcessTranscriptGrant(); return; }
  if (envConvId && processClaimedGrantMeta?.grant?.callerConvId !== envConvId) clearProcessTranscriptGrant();
  const reqCanon = subcommand ? canonicalizeTranscriptSubcommand(subcommand) : "";
  if (!reqCanon) { clearProcessTranscriptGrant(); return; }
  if (processClaimedGrantMeta?.filePath) {
    if (cleanupGrantMatches(processClaimedGrantMeta.grant, reqCanon, targetConvId, envConvId, allowHelpCleanup || targetConvId === null)) {
      claimGrantFileAtomically(processClaimedGrantMeta.filePath);
      clearProcessTranscriptGrant();
      return;
    }
  }
  const eligible = listFreshGrantRecords("grant-").filter(({ grant }) =>
    cleanupGrantMatches(grant, reqCanon, targetConvId, envConvId, allowHelpCleanup)
  );
  if (targetConvId === null || targetConvId === undefined || !envConvId) {
    if (eligible.length === 1) claimGrantFileAtomically(eligible[0].filePath);
  } else if (eligible.length >= 1) {
    claimGrantFileAtomically(eligible[0].filePath);
  }
}

function grantMatchesRequest(grant, reqCanon, targetConvId, isImplicitCurrent, envConvId, requestDigest = null) {
  if (envConvId && grant.callerConvId !== envConvId) {
    return { matches: false, reason: "caller" };
  }
  const grantCanon = canonicalizeTranscriptSubcommand(grant.subcommand);
  if (!reqCanon || !grantCanon || reqCanon !== grantCanon) {
    return { matches: false, reason: "subcommand", grantCanon };
  }
  if (grant.mode === "self-only") {
    if (reqCanon === "list") return { matches: false, reason: "self-only-list" };
    if (targetConvId !== null && (!grant.callerConvId || grant.callerConvId === "global" || targetConvId !== grant.callerConvId)) {
      return { matches: false, reason: "self-only-cross" };
    }
  }
  if (reqCanon === "list" && (grant.targetConvId || null) !== (targetConvId || null)) {
    return { matches: false, reason: "target" };
  }
  if (targetConvId !== null && grant.targetConvId) {
    const isGrantCurrent = String(grant.targetConvId).toLowerCase() === "current";
    if (isGrantCurrent ? !isImplicitCurrent : targetConvId !== grant.targetConvId) {
      return { matches: false, reason: "target" };
    }
  }
  if (reqCanon === "user-export" && (typeof requestDigest !== "string" || !/^[a-f0-9]{64}$/.test(requestDigest) || grant.requestDigest !== requestDigest)) {
    return { matches: false, reason: "digest" };
  }
  return { matches: true };
}

export function verifyTranscriptCoreAccess({
  targetConvId = null,
  subcommand = "read",
  consumeGrant = true,
  isImplicitCurrent = false,
  requestDigest = null
} = {}) {
  const reqCanon = canonicalizeTranscriptSubcommand(subcommand);
  let hasRestriction, envConvId;
  try {
    envConvId = resolveCallerEnvId();
    const store = readTranscriptAccessStore();
    hasRestriction = Object.values(store.policies).some(restrictsAccess) ||
      hasActiveLaunchRestrictedSession({ targetConvId, isList: reqCanon === "list" });
  } catch (error) {
    consumeTranscriptAccessGrant({ subcommand, targetConvId });
    return { allowed: false, hasRestriction: true, error: error.message };
  }
  const needsGrant = hasRestriction || (reqCanon === "user-export" && Boolean(envConvId));
  if (!needsGrant) {
    if (consumeGrant) clearProcessTranscriptGrant();
    return { allowed: true, mode: "open", hasRestriction: false };
  }

  const freshRecords = listFreshGrantRecords("grant-").filter(({ grant }) => !envConvId || grant.callerConvId === envConvId);

  let grant = null;
  let claimedMeta = null;

  for (const rec of freshRecords) {
    if (grantMatchesRequest(rec.grant, reqCanon, targetConvId, isImplicitCurrent, envConvId, requestDigest).matches) {
      if (consumeGrant) {
        const claimed = claimGrantFileAtomically(rec.filePath);
        if (claimed && grantMatchesRequest(claimed, reqCanon, targetConvId, isImplicitCurrent, envConvId, requestDigest).matches) {
          grant = claimed;
          break;
        }
      } else {
        grant = rec.grant;
        claimedMeta = rec;
        break;
      }
    }
  }

  const denyGrant = (error) => {
    clearProcessTranscriptGrant();
    return { allowed: false, hasRestriction: true, error };
  };

  if (!grant && freshRecords.length > 0) {
    const sameSub = freshRecords.filter(({ grant: g }) => canonicalizeTranscriptSubcommand(g.subcommand) === reqCanon);
    const fallbackRecords = reqCanon === "list" || sameSub.length > 0 ? sameSub : freshRecords;
    const diag =
      (processClaimedGrantMeta?.grant && (!envConvId || processClaimedGrantMeta.grant.callerConvId === envConvId) &&
        canonicalizeTranscriptSubcommand(processClaimedGrantMeta.grant.subcommand) === reqCanon ? processClaimedGrantMeta.grant : null) ||
      (envConvId && reqCanon !== "list" ? fallbackRecords.find((r) => r.grant.callerConvId === envConvId)?.grant : null) ||
      (fallbackRecords.length === 1 ? fallbackRecords[0].grant : null) ||
      (sameSub.length > 0 ? sameSub[0].grant : null);
    if (diag) {
      const check = grantMatchesRequest(diag, reqCanon, targetConvId, isImplicitCurrent, envConvId, requestDigest);
      if (!check.matches) {
        if (check.reason === "subcommand") {
          return denyGrant(`Antigravity Execution Governance: Capability grant subcommand mismatch (grant authorized '${diag.subcommand}', but '${subcommand}' was requested).`);
        }
        if (check.reason === "self-only-list") {
          return denyGrant(`Antigravity Execution Governance: 'agy-context transcript ${subcommand}' is disabled in self-only mode (caller: ${diag.callerConvId}).`);
        }
        if (check.reason === "self-only-cross") {
          return denyGrant(`Antigravity Execution Governance: Cross-session transcript inspection of '${targetConvId}' is disabled in self-only mode (caller: ${diag.callerConvId}).`);
        }
        if (check.reason === "caller") return denyGrant("Antigravity Execution Governance: Capability grant caller mismatch.");
        if (check.reason === "target") {
          return denyGrant(`Antigravity Execution Governance: Capability grant target mismatch (grant authorized '${diag.targetConvId}', but '${targetConvId}' was requested).`);
        }
        if (check.reason === "digest") return denyGrant("Antigravity Execution Governance: Capability grant parameter mismatch (approved '--user-export' level or options differ from the requested invocation).");
      }
    }
  }

  if (!grant) {
    return denyGrant(hasRestriction
      ? "Antigravity Execution Governance: Transcript access is currently restricted by parent governance policy; direct or unverified transcript-core invocation outside an authorized PreToolUse CLI call is blocked."
      : "Antigravity Execution Governance: In-session '--user-export' requires explicit PreToolUse confirmation; direct or unverified invocation is blocked.");
  }

  if (consumeGrant) {
    clearProcessTranscriptGrant();
  } else {
    processClaimedGrantMeta = claimedMeta;
  }

  return {
    allowed: true,
    hasRestriction,
    mode: grant.mode || "open",
    callerConvId: grant.callerConvId,
    targetConvId: grant.targetConvId || null,
    subcommand: grant.subcommand || null
  };
}

export function pruneExpiredSessionFile(file, now) {
  const expired = () => {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    return stat?.isFile() && now - stat.mtimeMs > STATE_TTL_MS;
  };
  try {
    if (!expired()) return false;
    return withStateLock(file.slice(0, -5) + ".lock", () => {
      if (!expired()) return false;
      fs.unlinkSync(file);
      return true;
    }, { waitMs: 0 });
  } catch { return false; }
}

export function scanRecentLaunchRestrictions({
  ownerId = null,
  windowMs = ACTIVE_SWARM_WINDOW_MS
} = {}) {
  const realStateDir = getCanonicalStateDir();
  const empty = {
    scope: "recent-child-sessions",
    windowMs,
    restrictedCount: 0,
    denyCount: 0,
    selfOnlyCount: 0,
    sessions: []
  };
  if (!realStateDir) return empty;

  const entries = fs.readdirSync(realStateDir, { withFileTypes: true });

  const now = Date.now();
  const recordsById = new Map();
  for (const entry of entries) {
    const nameMatch = SESSION_FILE_RE.exec(entry.name);
    if (!nameMatch || nameMatch[1] === "governance-state") continue;
    const fullPath = path.join(realStateDir, entry.name);
    if (pruneExpiredSessionFile(fullPath, now)) continue;
    const parsed = readLaunchSession(realStateDir, nameMatch[1], now - windowMs, { observed: true });
    if (!parsed) continue;

    const activityTime = Math.max(Number(parsed.lastPollTime || 0), Number(parsed.lastSeenTime || 0));
    if (Number.isFinite(activityTime) && activityTime > 0 && (now - activityTime) > windowMs) continue;

    const lin = parsed.lineage;
    if (!lin || typeof lin !== "object" || Array.isArray(lin)) continue;
    if (lin.isTopLevelUserSession && !lin.isChildSession) continue;

    const parentConvId = typeof lin.parentConvId === "string" && lin.parentConvId.trim()
      ? lin.parentConvId.trim()
      : null;
    if (!lin.isChildSession && !lin.isSwarmChild && !parentConvId) continue;

    const convId = typeof parsed.conversationId === "string" && parsed.conversationId.trim()
      ? parsed.conversationId.trim()
      : nameMatch[1];
    const dirVal = typeof lin.launchDirective === "string" ? lin.launchDirective.trim().toLowerCase() : null;
    const rosterName = typeof lin.rosterName === "string" && lin.rosterName.trim()
      ? lin.rosterName.trim().replace(/^@/, "")
      : null;

    recordsById.set(convId, {
      conversationId: convId,
      parentConvId,
      rosterName,
      launchDirective: dirVal,
      lastActivityMs: Number.isFinite(activityTime) && activityTime > 0 ? activityTime : parsed.mtimeMs
    });
  }

  const normalizedOwner =
    ownerId && ownerId !== "local-operator" && ownerId !== "global" ? String(ownerId).trim() : null;

  const belongsToOwner = (rec) => {
    if (!normalizedOwner) return true;
    if (rec.conversationId === normalizedOwner) return false;
    let curParent = rec.parentConvId;
    const visited = new Set([rec.conversationId]);
    for (let hop = 0; curParent && !visited.has(curParent) && hop < 8; hop++) {
      if (curParent === normalizedOwner) return true;
      visited.add(curParent);
      curParent = recordsById.get(curParent)?.parentConvId || null;
    }
    return false;
  };

  const restricted = [];
  let denyCount = 0;
  let selfOnlyCount = 0;
  for (const rec of recordsById.values()) {
    if (rec.launchDirective !== "deny" && rec.launchDirective !== "self-only") continue;
    if (!belongsToOwner(rec)) continue;
    if (rec.launchDirective === "deny") denyCount++;
    else selfOnlyCount++;
    restricted.push(rec);
  }

  restricted.sort((a, b) => (b.lastActivityMs - a.lastActivityMs) || a.conversationId.localeCompare(b.conversationId));
  return {
    scope: "recent-child-sessions",
    windowMs,
    restrictedCount: denyCount + selfOnlyCount,
    denyCount,
    selfOnlyCount,
    sessions: restricted.slice(0, 50).map((rec) => ({
      conversationId: rec.conversationId,
      parentConvId: rec.parentConvId,
      rosterName: rec.rosterName,
      mode: rec.launchDirective,
      source: "launch-directive"
    }))
  };
}

export function formatTranscriptAccessStatus(store = null, { ownerId: explicitOwnerId = null, allowUnavailableLaunchScan = false } = {}) {
  const current = store || readTranscriptAccessStore();
  const policies = Object.values(current.policies || {}).sort((a, b) => b.updatedAt - a.updatedAt);
  const activePolicy = (current.activeOwnerId && current.policies?.[current.activeOwnerId]) || policies[0] || null;
  const hasRestrictivePolicy = Boolean(
    activePolicy && (activePolicy.mode !== "open" || activePolicy.allow.length > 0 || activePolicy.deny.length > 0)
  );

  let launchRestrictions = null;
  let launchRestrictionsError;
  try {
    const envConvId = resolveCallerEnvId();
    let ownerScope = hasRestrictivePolicy ? activePolicy.ownerId : (explicitOwnerId || activePolicy?.ownerId || null);
    if (!ownerScope || ownerScope === "local-operator" || ownerScope === "global") {
      if (envConvId && envConvId !== "global") {
        const root = getCanonicalStateDir();
        const lineage = root && readLaunchSession(root, envConvId, Date.now() - ACTIVE_SWARM_WINDOW_MS)?.lineage;
        ownerScope = lineage?.isChildSession && !lineage.isTopLevelUserSession
          ? lineage.parentConvId || envConvId : envConvId;
      } else {
        ownerScope = null;
      }
    }
    launchRestrictions = scanRecentLaunchRestrictions({ ownerId: ownerScope });
  } catch (error) {
    if (!allowUnavailableLaunchScan) throw Object.assign(error, { launchRestrictionsError: error.message });
    launchRestrictionsError = error.message;
  }

  const formatRestrictedSummaryLines = () => {
    if (!launchRestrictions) return [`- Launch restrictions: UNAVAILABLE (${launchRestrictionsError})`];
    if (launchRestrictions.restrictedCount === 0) return [];
    const preview = launchRestrictions.sessions
      .slice(0, 8)
      .map((s) => `${s.rosterName ? `@${s.rosterName} (${s.conversationId})` : s.conversationId}: ${s.mode}`)
      .join(", ");
    const moreSuffix = launchRestrictions.sessions.length > 8 ? `, +${launchRestrictions.sessions.length - 8} more` : "";
    return [
      `- Recently active launch-restricted children: ${launchRestrictions.restrictedCount}`,
      `- Launch directives: ${launchRestrictions.denyCount} deny, ${launchRestrictions.selfOnlyCount} self-only`,
      `- Restricted sessions: ${preview}${moreSuffix}`
    ];
  };

  if (!hasRestrictivePolicy) {
    const text = launchRestrictions?.restrictedCount !== 0
      ? [
          "Transcript Access Policy: OPEN (parent CLI policy)",
          ...formatRestrictedSummaryLines(),
          "- Reset clears parent policy overrides; launch directives remain in effect."
        ].join("\n")
      : "Transcript Access Policy: OPEN (default — all sessions permitted)";
    return {
      active: false,
      mode: "open",
      ownerId: explicitOwnerId ? null : (activePolicy ? activePolicy.ownerId : null),
      allow: [],
      deny: [],
      policiesCount: policies.length,
      launchRestrictions,
      ...(launchRestrictionsError === undefined ? {} : { launchRestrictionsError }),
      text
    };
  }

  const expiresSec = Math.max(0, Math.round(((activePolicy.updatedAt + activePolicy.ttlMs) - Date.now()) / 1000));
  const textLines = [
    `Transcript Access Policy: ${activePolicy.mode.toUpperCase()}`,
    `- Owner Session: ${activePolicy.ownerId}`,
    `- Mode: ${activePolicy.mode}`,
    `- Allow List: ${activePolicy.allow.length > 0 ? activePolicy.allow.join(", ") : "(none)"}`,
    `- Deny List: ${activePolicy.deny.length > 0 ? activePolicy.deny.join(", ") : "(none)"}`,
    `- Expires In: ${expiresSec}s`,
    ...formatRestrictedSummaryLines()
  ];

  return {
    active: true,
    mode: activePolicy.mode,
    ownerId: activePolicy.ownerId,
    allow: activePolicy.allow,
    deny: activePolicy.deny,
    createdAt: activePolicy.createdAt,
    updatedAt: activePolicy.updatedAt,
    ttlMs: activePolicy.ttlMs,
    expiresInSec: expiresSec,
    policiesCount: policies.length,
    launchRestrictions,
    ...(launchRestrictionsError === undefined ? {} : { launchRestrictionsError }),
    text: textLines.join("\n")
  };
}

export function manageTranscriptAccessPolicy(options = {}) {
  const isStatusOnly =
    Boolean(options.status) &&
    !options.off &&
    !options.denyChildren &&
    !options.on &&
    !options.reset &&
    !options.selfOnly &&
    options.mode === undefined &&
    options.allow === undefined &&
    options.deny === undefined &&
    options.ttl === undefined;
  if (isStatusOnly) return formatTranscriptAccessStatus();
  const envId = resolveCallerEnvId();
  fs.mkdirSync(getStateDir(), { recursive: true });
  const lock = path.join(getCanonicalStateDir(), "transcript-access.lock");
  const { store, ownerId } = withStateLock(lock, () => mutateTranscriptAccessPolicy(options, envId));
  return formatTranscriptAccessStatus(store, { ownerId, allowUnavailableLaunchScan: true });
}

function mutateTranscriptAccessPolicy(options, envId) {
  const store = readTranscriptAccessStore();
  const mutRecords = listFreshGrantRecords("mut-");
  const matching = mutRecords.find(({ grant }) => grant.isMutation === true && (!envId || grant.callerConvId === envId));
  const mutGrantFromDisk = matching ? claimGrantFileAtomically(matching.filePath) : null;
  const mutGrant = mutGrantFromDisk || store.lastAccessMutationGrant;
  let ownerId = options._testAuthorizedOwner || null;

  if (!ownerId) {
    if (mutGrant?.callerConvId && (!envId || mutGrant.callerConvId === envId) && (Date.now() - mutGrant.ts) < HOOK_GRANT_TTL_MS) {
      ownerId = mutGrant.callerConvId;
    } else if (Object.values(store.policies).some(restrictsAccess) || hasActiveLaunchRestrictedSession({ isMutation: true })) {
      throw new Error(
        "Antigravity Execution Governance: Unauthorized 'agy-context transcript access' mutation outside PreToolUse while a parent policy restriction is active."
      );
    } else {
      ownerId =
        envId ||
        store.activeOwnerId ||
        "local-operator";
    }
  }

  store.lastAccessMutationGrant = null;
  store.lastHookGrant = null;
  clearProcessTranscriptGrant();

  const now = Date.now();
  let ttlMs = TRANSCRIPT_ACCESS_DEFAULT_TTL_MS;
  if (options.ttl !== undefined) {
    const ttlSec = Number(options.ttl);
    if (!Number.isFinite(ttlSec) || !Number.isInteger(ttlSec) || ttlSec <= 0) {
      throw new Error(`Invalid '--ttl' value '${options.ttl}': expected a positive integer number of seconds.`);
    }
    ttlMs = ttlSec * 1000;
  }

  if ((options.on || options.reset || options.mode === "open") && options.allow === undefined && options.deny === undefined) {
    delete store.policies[ownerId];
    if (store.activeOwnerId === ownerId) {
      const remaining = Object.values(store.policies).sort((a, b) => b.updatedAt - a.updatedAt);
      store.activeOwnerId = remaining.length > 0 ? remaining[0].ownerId : null;
    }
    writeTranscriptAccessStore(store);
    return { store, ownerId };
  }

  if (ownerId !== "local-operator" && ownerId !== "global") {
    delete store.policies["local-operator"];
    delete store.policies["global"];
  }

  const existing = store.policies[ownerId] || {
    ownerId,
    mode: "open",
    allow: [],
    deny: [],
    createdAt: now,
    updatedAt: now,
    ttlMs
  };

  let nextMode = existing.mode;
  if (options.off || options.denyChildren) nextMode = "deny";
  else if (options.selfOnly) nextMode = "self-only";
  else if (options.on || options.reset) nextMode = "open";
  else if (options.mode !== undefined) {
    const m = String(options.mode).trim().toLowerCase();
    if (!["open", "allowlist", "self-only", "deny"].includes(m)) {
      throw new Error(`Invalid --mode '${options.mode}'. Expected 'open', 'allowlist', 'self-only', or 'deny'.`);
    }
    nextMode = m;
  } else if (options.allow !== undefined && existing.mode === "open") {
    nextMode = "allowlist";
  }

  store.policies[ownerId] = {
    ownerId,
    mode: nextMode,
    allow: options.allow !== undefined ? normalizePatternList(options.allow) : existing.allow,
    deny: options.deny !== undefined ? normalizePatternList(options.deny) : existing.deny,
    createdAt: existing.createdAt || now,
    updatedAt: now,
    ttlMs
  };
  store.activeOwnerId = ownerId;
  writeTranscriptAccessStore(store);
  return { store };
}

export function extractFirstLineDirective(bodyText) {
  if (!bodyText || typeof bodyText !== "string") return null;
  let cleaned = bodyText.replace(/<\/SYSTEM_MESSAGE>[\s\S]*$/i, "");
  cleaned = cleaned.replace(/^\s*<USER_REQUEST>\s*/i, "");
  for (const line of cleaned.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const m = trimmed.match(STANDALONE_DIRECTIVE_LINE_RE);
    return m ? m[1].toLowerCase() : null;
  }
  return null;
}

/**
 * Inspects initial transcript JSONL steps (up to 48 header lines / 512 KiB) to classify
 * session kind (`swarm`, `subagent`, `top-level`, `unknown`) and extract `parentConvId`,
 * `rosterName`, and any first-line `[agy-transcript-access: ...]` directive.
 */
export function inspectTranscriptLineageFromFile(filePath, { expectedPath, cachedLineage, captureOpening = false } = {}) {
  const empty = {
    transcriptFound: false,
    lineageStatus: "missing",
    lineageFinalized: false,
    isTopLevelUserSession: false,
    isChildSession: false,
    isSwarmChild: false,
    parentConvId: null,
    rosterName: null,
    sessionKind: "unknown",
    launchDirective: null,
    birthTimeMs: 0
  };
  if (!filePath) return empty;
  const indeterminate = { ...empty, lineageStatus: "indeterminate" };

  const MAX_HEADER_LINES = 48;
  let metadata;
  let isTopLevelUserSession = false;
  let isChildSession = false;
  let isSwarmChild = false;
  let parentConvId = null;
  let boardFallbackSender = null;
  let rosterName = null;
  let launchDirective = null;
  let line0Parsed = false;
  let lineageFinalized = false;
  let parsedNonBlankLines = 0;
  let openingRecord = null;
  let earlyReturn = null;

  const processHeaderLine = (rawLine) => {
    const trimmed = rawLine.trim();
    if (!trimmed) return false;
    const i = parsedNonBlankLines++;
    let item = null;
    try {
      item = JSON.parse(trimmed);
      if (i === 0) {
        if (!isRecord(item)) { earlyReturn = { ...indeterminate, ...metadata }; return true; }
        line0Parsed = true;
      }
    } catch {
      if (i === 0) { earlyReturn = { ...indeterminate, ...metadata }; return true; }
      return parsedNonBlankLines >= MAX_HEADER_LINES;
    }
    const content = typeof item?.content === "string" ? item.content : "";
    if (captureOpening && (!openingRecord || (openingRecord.type === "CHECKPOINT" && (item?.type === "USER_INPUT" || item?.source === "USER_EXPLICIT")))) {
      openingRecord = {
        step_index: Number.isInteger(item?.step_index) ? item.step_index : null,
        type: typeof item?.type === "string" ? item.type : null,
        content
      };
    }
    if (i === 0 && (item?.type === "USER_INPUT" || item?.source === "USER_EXPLICIT")) {
      isTopLevelUserSession = true;
      launchDirective = extractFirstLineDirective(content);
      return true;
    }

    if (item?.type === "SYSTEM_MESSAGE" || item?.source === "SYSTEM") {
      const senderMatch = content.match(/\[Message\][^\n]*\bsender=([a-zA-Z0-9_-]{4,})\b/);
      const isBoardNotification = content.includes("content=[swarm] new board message");
      if (senderMatch) {
        isChildSession = true;
        if (isBoardNotification) {
          if (!boardFallbackSender) boardFallbackSender = senderMatch[1];
        } else if (!parentConvId) {
          parentConvId = senderMatch[1];
        }
      }

      const swarmAssignMatch = content.match(
        /Your assignment \(recorded on the board as #\d+ for @([a-zA-Z0-9_-]+)\):([\s\S]*)$/
      );
      if (swarmAssignMatch) {
        isChildSession = true;
        isSwarmChild = true;
        const assignPrefix = content.slice(0, swarmAssignMatch.index);
        const assignSenders = [...assignPrefix.matchAll(/\[Message\][^\n]*\bsender=([a-zA-Z0-9_-]{4,})\b/g)];
        if (assignSenders.length > 0) {
          parentConvId = assignSenders[assignSenders.length - 1][1];
        } else if (senderMatch) {
          parentConvId = senderMatch[1];
        }
        rosterName = swarmAssignMatch[1];
        const dir = extractFirstLineDirective(swarmAssignMatch[2]);
        if (dir) launchDirective = dir;
        return true;
      }

      if (senderMatch && i === 0 && !isBoardNotification) {
        const msgBodyMatch = content.match(/\bpriority=MESSAGE_PRIORITY_[A-Z_]+\s+content=([\s\S]*)$/);
        if (msgBodyMatch) {
          const dir = extractFirstLineDirective(msgBodyMatch[1]);
          if (dir) launchDirective = dir;
        }
      }
    } else if (i > 0) {
      lineageFinalized = true;
      return true;
    }
    return parsedNonBlankLines >= MAX_HEADER_LINES;
  };

  try {
    const brainRoot = expectedPath === undefined ? inferBrainRootFromTranscriptPath(path.resolve(filePath)) : "";
    if (brainRoot && !fs.lstatSync(brainRoot, { throwIfNoEntry: false })) return empty;
    expectedPath ??= brainRoot ? path.join(fs.realpathSync.native(brainRoot), path.relative(brainRoot, filePath)) : filePath;
    const opened = openRegularFile(filePath, { expectedPath });
    if (!opened) return empty;
    const { fd, stat: st } = opened;
    try {
      const candidates = [st.birthtimeMs, st.ctimeMs, st.mtimeMs].map(Number).filter((n) => Number.isFinite(n) && n > 0);
      const birthTimeMs = candidates.length ? Math.min(...candidates) : 0;
      const fileSize = Number(st.size), fileMtimeMs = Number(st.mtimeMs);
      metadata = { lineageVersion: 3, fileSize, fileMtimeMs, fileDev: String(st.dev), fileIno: String(st.ino), birthTimeMs };
      if (!captureOpening && cachedLineage?.lineageVersion === 3 && cachedLineage.lineageStatus === "ok" &&
          cachedLineage.fileDev === metadata.fileDev && cachedLineage.fileIno === metadata.fileIno &&
          cachedLineage.birthTimeMs === birthTimeMs &&
          ((cachedLineage.fileSize === fileSize && cachedLineage.fileMtimeMs === fileMtimeMs) ||
           (cachedLineage.lineageFinalized && fileSize > cachedLineage.fileSize))) return Object.assign(cachedLineage, metadata);

      const MAX_HEADER_BYTES = 524288;
      const MAX_FIRST_RECORD_BYTES = 8 * 1024 * 1024;
      let chunkSize = 8192;
      let totalRead = 0;
      let firstComplete = false;
      let eof = false;
      let done = false;
      const pendingParts = [];

      while (!done && parsedNonBlankLines < MAX_HEADER_LINES) {
        const limit = firstComplete ? MAX_HEADER_BYTES : MAX_FIRST_RECORD_BYTES;
        const cap = totalRead < MAX_HEADER_BYTES ? MAX_HEADER_BYTES : limit;
        const toRead = Math.min(chunkSize, cap - totalRead);
        if (toRead <= 0) break;
        const buf = Buffer.allocUnsafe(toRead);
        const bytesRead = fs.readSync(fd, buf, 0, toRead, totalRead);
        if (bytesRead <= 0) { eof = true; break; }
        const extending = totalRead >= MAX_HEADER_BYTES;
        totalRead += bytesRead;
        if (chunkSize < 65536) chunkSize = Math.min(65536, chunkSize * 2);

        let start = 0;
        for (let b = 0; b < bytesRead; b++) {
          if (buf[b] === 10) {
            const slice = buf.subarray(start, b);
            const lineBuf = pendingParts.length ? Buffer.concat([...pendingParts, slice]) : slice;
            pendingParts.length = 0;
            start = b + 1;
            const lineStr = lineBuf.toString("utf-8");
            if (lineStr.trim()) {
              firstComplete = true;
              if (processHeaderLine(lineStr) || extending) { done = true; break; }
            }
          }
        }
        if (!done && start < bytesRead) {
          pendingParts.push(Buffer.from(buf.subarray(start, bytesRead)));
        }
      }
      if (!done && eof && pendingParts.length > 0 && parsedNonBlankLines < MAX_HEADER_LINES) {
        const tailStr = Buffer.concat(pendingParts).toString("utf-8");
        if (tailStr.trim()) processHeaderLine(tailStr);
      }
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return indeterminate;
  }

  if (earlyReturn) return earlyReturn;
  if (!parentConvId && boardFallbackSender) parentConvId = boardFallbackSender;

  const transcriptFound = parsedNonBlankLines > 0 && line0Parsed;
  const sessionKind = isSwarmChild
    ? "swarm"
    : isChildSession
      ? "subagent"
      : isTopLevelUserSession
        ? "top-level"
        : "unknown";

  return {
    transcriptFound,
    lineageFinalized: Boolean(lineageFinalized || isTopLevelUserSession || isSwarmChild),
    isTopLevelUserSession,
    isChildSession,
    isSwarmChild,
    parentConvId,
    rosterName,
    sessionKind,
    launchDirective,
    lineageStatus: isTopLevelUserSession || isChildSession ? "ok" : "indeterminate",
    ...(captureOpening ? { _openingRecord: openingRecord } : {}),
    ...metadata
  };
}

export function inspectConvLineageFromDisk(convId, brainDirs = null, cachedLineage = null) {
  const missing = inspectTranscriptLineageFromFile(null);
  if (!convId || convId === "global") return missing;
  const indeterminate = cachedLineage?.lineageVersion === 3 && ["deny", "self-only"].includes(cachedLineage.launchDirective)
    ? { ...cachedLineage, lineageStatus: "indeterminate", isTopLevelUserSession: false }
    : { ...missing, lineageStatus: "indeterminate" };
  if (!isSafeSessionId(convId)) return indeterminate;
  const dirs = brainDirs || getBrainDirs();
  for (const bDir of dirs) {
    try {
      if (!fs.lstatSync(bDir, { throwIfNoEntry: false })) continue;
      const root = fs.realpathSync.native(bDir);
      if (!fs.statSync(root).isDirectory()) return indeterminate;
      for (const log of ["transcript.jsonl", "transcript_full.jsonl"]) {
        const file = path.join(root, convId, ".system_generated", "logs", log);
        const lineage = inspectTranscriptLineageFromFile(file, { expectedPath: file, cachedLineage });
        if (lineage.lineageStatus === "ok") return lineage;
        if (lineage.lineageStatus === "indeterminate") return lineage.launchDirective ? lineage : indeterminate;
      }
    } catch { return indeterminate; }
  }
  return cachedLineage?.transcriptFound ? indeterminate : missing;
}

export function matchesAgentPattern(pattern, callerConvId, rosterName) {
  if (!pattern) return false;
  const rawPat = String(pattern).trim().toLowerCase();
  if (!rawPat) return false;
  const isRosterPat = rawPat.startsWith("@");
  const cleanPat = isRosterPat ? rawPat.slice(1) : rawPat;
  const isGlob = cleanPat.endsWith("*");
  const prefix = isGlob ? cleanPat.slice(0, -1) : cleanPat;

  if (rosterName) {
    const cleanRoster = String(rosterName).trim().toLowerCase().replace(/^@/, "");
    if (isGlob ? cleanRoster.startsWith(prefix) : cleanRoster === cleanPat) return true;
  }
  if (!isRosterPat && callerConvId) {
    const cleanId = String(callerConvId).trim().toLowerCase();
    if (isGlob ? cleanId.startsWith(prefix) : cleanId === cleanPat) return true;
  }
  return false;
}

export function matchesAgentList(list, callerConvId, rosterName) {
  return Array.isArray(list) && list.length > 0 && list.some((pat) => matchesAgentPattern(pat, callerConvId, rosterName));
}

export function findGoverningPolicyForCaller(store, convId, lineage, { getLineage = null, brainDirs = null, ancestry = null } = {}) {
  if (ancestry) ancestry.complete = false;
  const policies = store?.policies || {};
  const policyList = Object.values(policies).sort((a, b) => b.updatedAt - a.updatedAt);
  if (policyList.length === 0) return null;

  const lin = lineage || inspectTranscriptLineageFromFile(null);
  if (convId && Object.hasOwn(policies, convId)) return policies[convId];
  if (lin.isTopLevelUserSession && !lin.isChildSession) return null;

  const lookupLineage = typeof getLineage === "function"
    ? getLineage
    : (id) => inspectConvLineageFromDisk(id, brainDirs);

  if (lin.parentConvId) {
    const ancestors = [];
    const visited = new Set(convId ? [convId] : []);
    let link = lin;
    let verifiedPath = true;
    let curParent = lin.parentConvId;
    for (let depth = 0; curParent && !visited.has(curParent) && depth < 8; depth++) {
      verifiedPath &&= link.lineageStatus === "ok" && link.transcriptFound === true && link.lineageFinalized === true &&
        link.isTopLevelUserSession === false && link.isChildSession === true &&
        ((link.sessionKind === "swarm" && link.isSwarmChild === true) ||
         (link.sessionKind === "subagent" && link.isSwarmChild === false)) && isSafeSessionId(curParent);
      visited.add(curParent);
      ancestors.push(curParent);
      link = lookupLineage(curParent);
      curParent = link?.parentConvId || null;
      if (ancestry && verifiedPath && link?.lineageStatus === "ok" && link.transcriptFound === true &&
          link.lineageFinalized === true && link.sessionKind === "top-level" && link.isTopLevelUserSession === true &&
          link.isChildSession === false && link.isSwarmChild === false && link.parentConvId == null) ancestry.complete = true;
    }
    for (const anc of ancestors) {
      const pol = Object.hasOwn(policies, anc) ? policies[anc] : null;
      if (pol && (matchesAgentList(pol.deny, convId, lin.rosterName) || matchesAgentList(pol.allow, convId, lin.rosterName))) {
        return pol;
      }
    }
    for (const anc of ancestors) {
      if (Object.hasOwn(policies, anc)) return policies[anc];
    }
    return policies["local-operator"] || policies["global"] || null;
  }

  if (lin.isChildSession) {
    for (const pol of policyList) {
      if (matchesAgentList(pol.deny, convId, lin.rosterName) || matchesAgentList(pol.allow, convId, lin.rosterName)) {
        return pol;
      }
    }
    return policies["local-operator"] || policies["global"] || (store.activeOwnerId && policies[store.activeOwnerId]) || null;
  }

  if (!lin.transcriptFound) {
    for (const pol of policyList) {
      if (matchesAgentList(pol.deny, convId, lin.rosterName) || matchesAgentList(pol.allow, convId, lin.rosterName)) {
        return pol;
      }
    }
    return null;
  }
  return null;
}

export function evaluateCallerTranscriptAccessFromLineage(
  convId,
  lineage = null,
  { store = null, getLineage = null, brainDirs = null } = {}
) {
  const lin = lineage || inspectConvLineageFromDisk(convId, brainDirs);
  const result = (allowed, mode, source, isOwner, isRestrictedChild, ownerId) => ({
    allowed,
    mode,
    source,
    isOwner,
    isRestrictedChild,
    rosterName: lin.rosterName,
    ownerId
  });

  let activeStore;
  try { activeStore = store || readTranscriptAccessStore(); }
  catch (error) {
    if (error.code !== "AGY_POLICY_STATE") throw error;
    return { ...result(false, "deny", "indeterminate-state", false, true, null), error: error.message };
  }
  const ancestry = { complete: false };
  const policy = findGoverningPolicyForCaller(activeStore, convId, lin, { getLineage, brainDirs, ancestry });
  const restricted = Object.values(activeStore.policies || {}).some(restrictsAccess);
  if ((restricted && lin.lineageStatus === "indeterminate" && !["deny", "self-only"].includes(lin.launchDirective)) ||
      (restricted && lin.lineageStatus === "missing") ||
      (restricted && !policy && !lin.isTopLevelUserSession && !lin.launchDirective && !ancestry.complete)) {
    return result(false, "deny", "indeterminate-state", false, true, null);
  }
  // Tier 1: Policy owner
  if (lin.lineageStatus === "ok" && !lin.isChildSession && !lin.isSwarmChild &&
      !["deny", "self-only"].includes(lin.launchDirective) && policy && convId && policy.ownerId === convId) {
    return result(true, "open", "owner", true, false, policy.ownerId);
  }
  // Tier 2: Explicit CLI --deny match
  if (lin.lineageStatus === "ok" && policy && matchesAgentList(policy.deny, convId, lin.rosterName)) {
    return result(false, "deny", "cli-deny-list", false, true, policy.ownerId);
  }
  // Tier 3: Explicit CLI --allow match
  if (lin.lineageStatus === "ok" && policy && matchesAgentList(policy.allow, convId, lin.rosterName)) {
    return result(true, "open", "cli-allow-list", false, false, policy.ownerId);
  }
  // Tier 4: First-line launch directive
  if (lin.launchDirective) {
    const dirOwner = policy ? policy.ownerId : lin.parentConvId;
    if (lin.launchDirective === "deny") {
      return result(false, "deny", "launch-directive", false, true, dirOwner);
    }
    const parentOverrodeMidSession =
      Boolean(policy) &&
      (policy.mode === "deny" || policy.mode === "allowlist") &&
      lin.birthTimeMs > 0 &&
      policy.updatedAt > lin.birthTimeMs + 1000;
    if (parentOverrodeMidSession) {
      return result(false, policy.mode, "cli-policy-override", false, true, policy.ownerId);
    }
    if (lin.launchDirective === "self-only") {
      return result(true, "self-only", "launch-directive", false, true, dirOwner);
    }
    if (lin.launchDirective === "allow") {
      return result(true, "open", "launch-directive", false, false, dirOwner);
    }
  }
  // Tier 5: Cohort default mode from governing parent policy
  if (policy) {
    if (policy.mode === "deny" || policy.mode === "allowlist") {
      return result(false, policy.mode, "cli-policy", false, true, policy.ownerId);
    }
    if (policy.mode === "self-only") {
      return result(true, "self-only", "cli-policy", false, true, policy.ownerId);
    }
  }
  return result(true, "open", "default", !lin.isChildSession && lin.lineageStatus !== "indeterminate", false, policy ? policy.ownerId : null);
}

export function isTopLevelUnrestrictedSession(convId, lineage = null, accessEval = null) {
  const lin = lineage || inspectConvLineageFromDisk(convId);
  if (!lin || typeof lin !== "object") return false;
  if (lin.isChildSession || lin.isSwarmChild) return false;
  if (lin.launchDirective === "deny" || lin.launchDirective === "self-only") return false;
  const evalResult = accessEval || evaluateCallerTranscriptAccessFromLineage(convId, lin);
  if (evalResult && (evalResult.isRestrictedChild || !evalResult.allowed || evalResult.mode === "self-only")) {
    return false;
  }
  return lin.lineageStatus === "ok" ? lin.isTopLevelUserSession : lin.lineageStatus === "missing";
}

const ANALYZE_EXPR_DENY_RE = /\\\(|#|\b(?:import|include|module|modulemeta|env|input_filename|debug|stderr|halt|halt_error)\b|\$ENV\b|\$__loc__\b/;
export const computeAnalyzeRequestDigest = (expr) => crypto.createHash("sha256").update(expr, "utf8").digest("hex");
export function computeUserExportRequestDigest({ level = 2, includeThinking = false, redact = false, redactPaths = false, start = null, end = null, limit = null } = {}) {
  const norm = (v) => (v === null || v === undefined || v === "" ? "" : String(Number(v)));
  return crypto.createHash("sha256").update(`user-export:v1|l=${Number(level)}|t=${includeThinking ? 1 : 0}|r=${redact ? 1 : 0}|rp=${redactPaths ? 1 : 0}|s=${norm(start)}|e=${norm(end)}|lim=${norm(limit)}`).digest("hex");
}
export function planUserExportFiles(ids, outDir) {
  let entries = [];
  try { entries = fs.readdirSync(outDir); }
  catch (err) {
    if (err?.code !== "ENOENT") throw new Error(`Invalid export directory '${outDir}': unable to list entries (${err.code || err.message}).`);
  }
  const occupied = new Map();
  for (const entry of entries) {
    const key = entry.toLowerCase();
    const names = occupied.get(key) || [];
    names.push(entry); occupied.set(key, names);
  }
  const used = new Set();
  return ids.map((rawId) => {
    const t = String(rawId || "").trim();
    const base = (isSafeSessionId(t) ? t : t.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^\.+/, "")) || "transcript";
    for (let n = 1; n <= 10000; n++) {
      const name = `${base}${n === 1 ? "" : `-${n}`}.md`, key = name.toLowerCase();
      if (used.has(key)) continue;
      let collision = false;
      for (const existing of new Set([name, ...(occupied.get(key) || [])])) {
        const candidatePath = path.join(outDir, existing);
        let lst = null;
        try { lst = fs.lstatSync(candidatePath, { throwIfNoEntry: false }); }
        catch (err) {
          if (err?.code !== "ENOENT") throw new Error(`Invalid export target '${candidatePath}': unable to inspect path (${err.code || err.message}).`);
        }
        if (lst) {
          if (lst.isSymbolicLink() || !lst.isFile()) throw new Error(`Invalid export target '${candidatePath}': refusing symlink or non-regular file.`);
          collision = true;
        }
      }
      if (collision) continue;
      used.add(key);
      return path.join(outDir, name);
    }
    throw new Error(`No available indexed export filename for '${base}'.`);
  });
}

function stripSafeJqStrings(expr) {
  let out = "", inStr = false;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (!inStr) {
      if (ch === "#") return { error: "Disallowed jq expression construct" };
      if (ch === '"') { inStr = true; out += " "; }
      else out += ch;
      continue;
    }
    if (ch === "\\") {
      if (i + 1 >= expr.length) return { error: "Unterminated string literal in jq expression" };
      if (expr[i + 1] === "(") return { error: "String interpolation \\(...) is disallowed in jq (use + and tostring)" };
      i++;
      continue;
    }
    if (ch === '"') { inStr = false; out += " "; }
  }
  return inStr ? { error: "Unterminated string literal in jq expression" } : { codeOnly: out };
}

export function validateAnalyzeJqExpression(expr) {
  if (typeof expr !== "string" || !expr.trim() || Buffer.byteLength(expr, "utf8") > 4096 || /[\u0000-\u001f\u007f]/.test(expr)) return { ok: false, error: "Invalid jq expression" };
  const stripped = stripSafeJqStrings(expr);
  if (stripped.error) return { ok: false, error: stripped.error };
  return ANALYZE_EXPR_DENY_RE.test(stripped.codeOnly) ? { ok: false, error: "Disallowed jq expression construct" } : { ok: true, expression: expr };
}

export function parseAnalyzeArgs(restTokens, { rawTokens = null } = {}) {
  const err = (error) => ({ error });
  if (!Array.isArray(restTokens) || (rawTokens && rawTokens.length !== restTokens.length)) return err("Invalid analyze arguments");
  if (restTokens.length === 1 && (restTokens[0] === "--help" || restTokens[0] === "-h")) {
    return rawTokens && (rawTokens[0].quoted || rawTokens[0].raw !== restTokens[0]) ? err("Invalid help flag") : { help: true };
  }
  if (restTokens.length !== 3) return err("Expected: transcript analyze <id> (--jq '<expr>' | --jq64 <base64url>)");
  const [rawTarget, flag, exprTok] = restTokens;
  if (rawTokens && (rawTokens[0].quoted || rawTokens[0].raw !== rawTarget || rawTokens[1].quoted || rawTokens[1].raw !== flag)) return err("Target ID and flag must be literal unquoted tokens");
  const isCurrent = rawTarget.toLowerCase() === "current";
  if (!isCurrent && (!isSafeSessionId(rawTarget) || rawTarget === "global")) return err("Invalid conversation ID");
  if (flag !== "--jq" && flag !== "--jq64") return err("Expected --jq or --jq64");
  let expression = exprTok;
  if (flag === "--jq") {
    const r = rawTokens?.[2]?.raw;
    if (rawTokens && (r.length < 2 || !r.startsWith("'") || !r.endsWith("'") || r.slice(1, -1).includes("'") || exprTok !== r.slice(1, -1))) return err("--jq expression must be a single raw single-quoted token with no embedded single quotes");
  } else {
    if ((rawTokens && (rawTokens[2].quoted || rawTokens[2].raw !== exprTok)) || !/^[A-Za-z0-9_-]+$/.test(exprTok)) return err("Invalid unpadded base64url token for --jq64");
    const buf = Buffer.from(exprTok, "base64url");
    if (!buf.length || buf.length > 4096 || buf.toString("base64url") !== exprTok) return err("Non-canonical or oversized --jq64 token");
    try { expression = new TextDecoder("utf-8", { fatal: true }).decode(buf); } catch { return err("Invalid UTF-8 in --jq64 expression"); }
  }
  const valid = validateAnalyzeJqExpression(expression);
  return valid.ok ? { target: isCurrent ? "current" : rawTarget, isCurrent, flag, expression, requestDigest: computeAnalyzeRequestDigest(expression) } : err(valid.error);
}

export function claimAnalyzeGrant({ targetConvId, requestDigest } = {}) {
  const deny = (error) => ({ allowed: false, error });
  let envConvId, store;
  try { envConvId = resolveCallerEnvId(); } catch { return deny("Invalid or conflicting caller identity"); }
  if (!envConvId || !isSafeSessionId(envConvId) || envConvId === "global") return deny("Verified caller identity is required for transcript analyze");
  const resolvedTarget = String(targetConvId || "").toLowerCase() === "current" ? envConvId : String(targetConvId || "");
  if (!isSafeSessionId(resolvedTarget) || resolvedTarget === "global" || typeof requestDigest !== "string" || !/^[a-f0-9]{64}$/.test(requestDigest)) return deny("Invalid analyze target or digest");
  const matches = (g) => g && g.callerConvId === envConvId && g.subcommand === "analyze" && g.targetConvId === resolvedTarget && g.requestDigest === requestDigest;
  const claimed = listFreshGrantRecords("grant-").reduce((hit, rec) => {
    if (hit || !matches(rec.grant)) return hit;
    const c = claimGrantFileAtomically(rec.filePath);
    return c && matches(c) ? c : null;
  }, null);
  if (!claimed) return deny("Missing or invalid authorization grant for transcript analyze");
  try { store = readTranscriptAccessStore(); } catch { return deny("Transcript access policy state is unavailable"); }
  const brainDirs = getBrainDirs(), lineage = inspectConvLineageFromDisk(envConvId, brainDirs);
  if (lineage.lineageStatus !== "ok") return deny("Verified caller lineage is required for transcript analyze");
  const access = evaluateCallerTranscriptAccessFromLineage(envConvId, lineage, { store, brainDirs });
  if (access.error || !access.allowed || (access.mode === "self-only" && resolvedTarget !== envConvId)) return deny("Transcript analyze denied by active access policy");
  return { allowed: true, callerConvId: envConvId, targetConvId: resolvedTarget, mode: access.mode };
}
