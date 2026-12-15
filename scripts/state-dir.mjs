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
