/**
 * Per-user state location for Agy-Context-Saver (governance ledger, RTK rewrite cache).
 *
 * State lives in a folder owned by this user, never in the shared os.tmpdir():
 *   Windows: %LOCALAPPDATA%\agy-context-saver
 *   POSIX:   $XDG_STATE_HOME/agy-context-saver (default ~/.local/state/agy-context-saver)
 *   Legacy versions (<= 1.7.0) left session JSON files in os.tmpdir(); cleaned on setup/uninstall.
 * Under AGY_TEST_PROFILE_DIR the same layout is rooted in the test profile.
 * No side effects on import.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function getStateDir() {
  const profileHome = process.env.AGY_TEST_PROFILE_DIR;
  if (os.platform() === "win32") {
    const localAppData = profileHome
      ? path.join(profileHome, "AppData", "Local")
      : (process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"));
    return path.join(localAppData, "agy-context-saver");
  }
  const stateHome = profileHome
    ? path.join(profileHome, ".local", "state")
    : (process.env.XDG_STATE_HOME || path.join(os.homedir(), ".local", "state"));
  return path.join(stateHome, "agy-context-saver");
}

export function getCanonicalStateDir() {
  const dir = getStateDir();
  const before = fs.lstatSync(dir, { bigint: true, throwIfNoEntry: false });
  if (!before) return null;
  const root = fs.realpathSync.native(dir);
  const after = fs.lstatSync(root, { bigint: true });
  if (!before.isDirectory() || !after.isDirectory() || !before.ino || before.dev !== after.dev || before.ino !== after.ino) {
    throw new Error(`Invalid protected state directory: ${dir}`);
  }
  return root;
}

// Files that versions up to 1.7.0 left in the shared temp folder, plus their atomic-write temps.
function isLegacyTmpStateName(name) {
  if (typeof name !== "string") return false;
  let base = name;
  if (base.endsWith(".tmp")) {
    const dot = base.lastIndexOf(".json.");
    if (dot === -1 || dot + 6 >= base.length - 4) return false;
    base = base.slice(0, dot + 5);
  }
  return base === "agy-rtk-rewrite-cache.json" || (base.startsWith("agy-session-") && base.endsWith(".json") && base.length > 17);
}

/** Removes state files that older versions wrote to os.tmpdir(). Returns the paths removed. */
export function removeLegacyTmpState() {
  const removed = [];
  const tmp = os.tmpdir();
  let names = [];
  try { names = fs.readdirSync(tmp); } catch { return removed; }
  for (const name of names) {
    if (!isLegacyTmpStateName(name)) continue;
    const p = path.join(tmp, name);
    try {
      if (fs.lstatSync(p).isFile()) {
        fs.unlinkSync(p);
        removed.push(p);
      }
    } catch {}
  }
  return removed;
}

const VALID_PX_MODES = new Set(["auto", "manual", "off"]);

export function normalizeAgyPxMode(raw) {
  const norm = String(raw ?? "auto").trim().toLowerCase();
  if (norm === "off" || norm === "0" || norm === "false" || norm === "none" || norm === "disabled") return "off";
  if (norm === "manual" || norm === "explicit" || norm === "cli") return "manual";
  return "auto";
}

export function getPxConfigPath() {
  return path.join(getStateDir(), "px-config.json");
}

export function readPersistedPxMode() {
  const cfgPath = getPxConfigPath();
  let fd;
  try {
    const lst = fs.lstatSync(cfgPath);
    if (lst.isSymbolicLink() || !lst.isFile() || lst.size === 0 || lst.size > 4096) return null;
    fd = fs.openSync(cfgPath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size === 0 || st.size > 4096) return null;
    const data = JSON.parse(fs.readFileSync(fd, "utf8"));
    const m = typeof data?.mode === "string" ? data.mode.trim().toLowerCase() : "";
    return VALID_PX_MODES.has(m) ? m : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch {} }
  }
}

export function writePersistedPxMode(rawMode) {
  const mode = String(rawMode ?? "").trim().toLowerCase();
  if (!VALID_PX_MODES.has(mode)) {
    throw new Error(`Invalid Visual Context Pack mode '${rawMode}'. Expected 'auto', 'manual', or 'off'.`);
  }
  const stateDir = getStateDir();
  const st = fs.lstatSync(stateDir, { throwIfNoEntry: false });
  if (st && (st.isSymbolicLink() || !st.isDirectory())) {
    throw new Error(`Refusing to write Visual Context Pack config inside symlink/non-directory state dir: '${stateDir}'.`);
  }
  if (!st) fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const cfgPath = getPxConfigPath();
  const existing = fs.lstatSync(cfgPath, { throwIfNoEntry: false });
  if (existing && (existing.isSymbolicLink() || !existing.isFile())) {
    throw new Error(`Refusing to overwrite symlink/non-regular file: '${cfgPath}'.`);
  }
  const payload = JSON.stringify({ mode, updatedAt: new Date().toISOString() }, null, 2) + "\n";
  const tmpPath = `${cfgPath}.${process.pid}.${Date.now()}.tmp`;
  const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0);
  const fd = fs.openSync(tmpPath, flags, 0o600);
  try {
    fs.writeFileSync(fd, payload, "utf8");
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmpPath, cfgPath);
  return { mode, configPath: cfgPath };
}

export function resolveAgyPxModeWithSource(envRaw = process.env.AGY_PX_MODE) {
  if (envRaw !== undefined && envRaw !== null && String(envRaw).trim() !== "") {
    return { mode: normalizeAgyPxMode(envRaw), source: "env", configPath: getPxConfigPath() };
  }
  const persisted = readPersistedPxMode();
  if (persisted) {
    return { mode: persisted, source: "config", configPath: getPxConfigPath() };
  }
  return { mode: "auto", source: "default", configPath: getPxConfigPath() };
}
