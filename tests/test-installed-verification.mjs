import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setupHermeticTestEnv, HERMETIC_CONV_ID } from "./helpers/hermetic-fixture.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cliScript = path.resolve(__dirname, "../bin/agy-context.mjs");

console.log("=================================================");
console.log("Agy-Context-Saver v2.0.0 Installed System Verification");
console.log("=================================================\n");

const hermetic = await setupHermeticTestEnv({ forceShim: true, shimVersion: "1.1.0" });
const homeDir = process.env.AGY_TEST_PROFILE_DIR || os.homedir();
const geminiConfigDir = path.join(homeDir, ".gemini", "config");
const pluginDest = path.join(geminiConfigDir, "plugins", "agy-context-saver");
const pluginHooksPath = path.join(pluginDest, "hooks.json");
const globalHooksJsonPath = path.join(geminiConfigDir, "hooks.json");
const mcpJsonPath = path.join(geminiConfigDir, "mcp_config.json");
const antigravityMcpRootDir = path.join(homeDir, ".gemini", "antigravity", "mcp");
const antigravityBinDir = path.join(homeDir, ".gemini", "antigravity", "bin");
const { getStateDir } = await import("../scripts/state-dir.mjs");
const stateFile = path.join(getStateDir(), "agy-session-governance-state.json");

try {
  if (fs.existsSync(stateFile)) fs.unlinkSync(stateFile);
} catch {}

const { runInstall } = await import("../scripts/install-register.mjs");
const probeCollision = path.join(geminiConfigDir, `.preflight-${process.pid}-test-probe.tmp`);
fs.writeFileSync(probeCollision, "owned fixture", { flag: "wx" });
const { randomUUID } = crypto;
try {
  crypto.randomUUID = () => "test-probe";
  await assert.rejects(runInstall({ silent: true }), /Pre-flight check failed/);
  assert.equal(fs.readFileSync(probeCollision, "utf8"), "owned fixture");
} finally { crypto.randomUUID = randomUUID; fs.unlinkSync(probeCollision); }

// --- 1. Configuration, Single-Hook Registration & MCP Retirement ---
console.log("--- 1. Plugin Link, Single Hook & MCP Retirement Verification ---");
assert.ok(fs.existsSync(pluginDest), `Native plugin link missing at ${pluginDest}`);
assert.ok(fs.existsSync(pluginHooksPath), `Plugin hooks.json missing at ${pluginHooksPath}`);
assert.equal(fs.existsSync(path.join(geminiConfigDir, "config.json")), false, "Fresh setup must not create config.json unless re-enabling disabled entry");

const pluginHooks = JSON.parse(fs.readFileSync(pluginHooksPath, "utf-8"));
assert.deepEqual(pluginHooks, {}, "Plugin hooks.json must be empty '{}' under Decision A2 single-surface registration");

// Global hooks.json must prune legacy execution-guard, point directly at pluginDest/scripts/execution-guard-hook.mjs,
// remove any legacy standalone mirror, and preserve foreign hooks (Decision A2)
const legacyMirrorHook = path.join(geminiConfigDir, "scripts", "execution-guard-hook.mjs");
assert.equal(fs.existsSync(legacyMirrorHook), false, `Legacy standalone mirrored hook must be removed on install: ${legacyMirrorHook}`);
const globalHooks = JSON.parse(fs.readFileSync(globalHooksJsonPath, "utf-8"));
assert.equal(globalHooks["execution-guard"], undefined, "Legacy execution-guard must not be in global hooks.json");
const hookCmd = globalHooks["agy-context-saver"]?.PreToolUse?.[0]?.hooks?.[0]?.command;
assert.ok(hookCmd, "agy-context-saver must register in global hooks.json");
assert.equal(hookCmd.includes("ANTIGRAVITY_PLUGIN_ROOT"), false, "Global hooks.json must not reference unexpanded ANTIGRAVITY_PLUGIN_ROOT");
assert.equal(hookCmd.includes("--surface="), false, "Global hooks.json must not pass --surface= under single-surface Decision A2");
const expectedPluginHookNorm = path.join(pluginDest, "scripts", "execution-guard-hook.mjs").replace(/\\/g, "/");
const normalizeForCompare = (s) => (os.platform() === "win32" || os.platform() === "darwin" ? s.toLowerCase() : s);
assert.ok(
  normalizeForCompare(hookCmd.replace(/\\/g, "/")).includes(normalizeForCompare(expectedPluginHookNorm)),
  `Global hooks.json must point directly at pluginDest hook script (${expectedPluginHookNorm}), got: ${hookCmd}`
);
const hookMatcher = globalHooks["agy-context-saver"].PreToolUse[0].matcher;
for (const tool of ["manage_task", "schedule", "run_command", "read_file", "edit_file", "write_file", "grep_search", "find_by_name", "list_dir"]) {
  assert.ok(hookMatcher.includes(tool), `Matcher includes ${tool}`);
}
assert.ok(globalHooks["waymark-continuity"], "Foreign hook waymark-continuity must remain preserved");

// Default MCP retired cleanly
const mcpConfig = JSON.parse(fs.readFileSync(mcpJsonPath, "utf-8"));
assert.equal(mcpConfig.mcpServers?.["agy-context-saver"], undefined, "agy-context-saver must be retired from mcp_config.json");
assert.ok(mcpConfig.mcpServers?.["waymark-engine"], "Foreign MCP server waymark-engine must remain preserved");
if (fs.existsSync(antigravityMcpRootDir)) {
  const stale = fs.readdirSync(antigravityMcpRootDir).filter((n) => n.startsWith("agy-context-saver"));
  assert.deepEqual(stale, [], "Zero agy-context-saver* MCP schema directories may remain");
}
console.log("✓ Single-surface global hooks.json active (plugin hooks.json empty, legacy mirror absent); zero duplicate MCP configs; foreign entries preserved");

// --- 2. Detection & RTK Config ---
console.log("\n--- 2. Installer Status & RTK Config Verification ---");
const { detectExistingInstallation } = await import("../scripts/install-register.mjs");
const detection = detectExistingInstallation();
assert.equal(detection.isInstalled, true);
assert.equal(detection.isComplete, true);
assert.equal(detection.details.plugin.exists, true);
assert.equal(detection.details.hook.registered, true);
assert.equal(detection.details.hook.globalHookRegistered, true);
assert.equal(detection.details.hook.pluginHookRegistered, false);
assert.equal(detection.details.hook.legacyMirrorPresent, false);
assert.equal(detection.details.hook.mirroredHookExists, false);
assert.equal(detection.details.hook.scriptExists, true);
assert.equal(detection.details.cliShim.exists, true);
assert.equal(detection.details.mcp.clean, true);
assert.ok(detection.details.rtk, "RTK >= 1.1.0 must be detected");

const { getRtkConfigPath } = await import("../scripts/provision-rtk.mjs");
const rtkCfgPath = getRtkConfigPath();
assert.ok(fs.existsSync(rtkCfgPath));
assert.match(fs.readFileSync(rtkCfgPath, "utf-8"), /suppress_hook_warning\s*=\s*true/);
if (process.platform !== "win32") {
  const savedHooks = fs.readFileSync(globalHooksJsonPath, "utf-8");
  try {
    const parsedHooks = JSON.parse(savedHooks);
    parsedHooks["agy-context-saver"].PreToolUse[0].hooks[0].command = parsedHooks["agy-context-saver"].PreToolUse[0].hooks[0].command.replace(/\|\|\s*N="(?:\\.|[^"\\])+"/, '|| N="/opt/other-node/v22.0.0/bin/node"');
    fs.writeFileSync(globalHooksJsonPath, JSON.stringify(parsedHooks, null, 2));
    assert.equal(detectExistingInstallation().details.hook.globalHookRegistered, true, "CFG-1: status must tolerate Node fallback path upgrades");
    parsedHooks["agy-context-saver"].PreToolUse[0].hooks[0].command = parsedHooks["agy-context-saver"].PreToolUse[0].hooks[0].command.replace('|| N="/opt/other-node/v22.0.0/bin/node"', '|| N=""');
    fs.writeFileSync(globalHooksJsonPath, JSON.stringify(parsedHooks, null, 2));
    assert.equal(detectExistingInstallation().details.hook.globalHookRegistered, false, "CFG-1: empty Node fallback must fail status");
  } finally { fs.writeFileSync(globalHooksJsonPath, savedHooks); }
}
console.log(`✓ detectExistingInstallation() verified all 2.0 layers + RTK (${detection.details.rtk.version})`);

// --- 3. Live CLI Shim & Plugin Hook Execution Verification ---
console.log("\n--- 3. Live CLI Shim & Plugin Hook Execution ---");
const shimName = process.platform === "win32" ? "agy-context.cmd" : "agy-context";
const installedShim = path.join(antigravityBinDir, shimName);
assert.ok(fs.existsSync(installedShim), `CLI shim must exist at ${installedShim}`);

const shimStatus = spawnSync(process.platform === "win32" ? "cmd.exe" : installedShim,
  process.platform === "win32" ? ["/c", installedShim, "status", "--json"] : ["status", "--json"],
  { encoding: "utf-8" }
);
assert.equal(shimStatus.status, 0, `CLI shim failed: ${shimStatus.stderr}`);
assert.equal(JSON.parse(shimStatus.stdout).isComplete, true);

const shimQuery = spawnSync(process.execPath, [cliScript, "transcript", "query", "--id", HERMETIC_CONV_ID, "--query", "streaming", "--summary"], {
  encoding: "utf-8"
});
assert.equal(shimQuery.status, 0);
assert.match(shimQuery.stdout, /Step 3/);

// Run the registered global hook command from pluginDest (preserving Windows quoting via /d /s /c + windowsVerbatimArguments)
const hookPayload = JSON.stringify({
  toolCall: { name: "run_command", args: { CommandLine: "git status" } }
});
const hookRes = process.platform === "win32"
  ? spawnSync(process.env.ComSpec || process.env.COMSPEC || "cmd.exe", ["/d", "/s", "/c", `"${hookCmd}"`], {
      cwd: pluginDest,
      input: hookPayload,
      encoding: "utf-8",
      windowsVerbatimArguments: true
    })
  : spawnSync("sh", ["-c", hookCmd], {
      cwd: pluginDest,
      input: hookPayload,
      encoding: "utf-8"
    });
assert.equal(hookRes.status, 0, `Global hooks.json command failed in ${pluginDest}: ${hookRes.stderr}`);
const parsedHookOut = JSON.parse(hookRes.stdout.trim());
assert.equal(parsedHookOut.decision, "allow");
assert.equal(parsedHookOut.overwrite?.CommandLine, "rtk git status");
assert.equal(parsedHookOut.overwrite?.WaitMsBeforeAsync, 10000);
console.log("✓ Installed CLI shim and global hooks.json execution verified");

// Status on an uninstalled/incomplete profile must exit non-zero (both CLI and direct install-register.mjs --status)
const installScript = path.resolve(__dirname, "../scripts/install-register.mjs");
const completeDirectStatus = spawnSync(process.execPath, [installScript, "--status"], { encoding: "utf-8" });
assert.equal(completeDirectStatus.status, 0, "install-register.mjs --status on complete profile must exit 0");
assert.doesNotMatch(completeDirectStatus.stdout, /Execution guard: DISABLED/);

const disabledConfig = path.join(geminiConfigDir, "config.json");
fs.writeFileSync(disabledConfig, JSON.stringify({ plugins: { "agy-context-saver": { enabled: false } } }));
try {
  const disabledStatus = spawnSync(process.execPath, [cliScript, "status"], { encoding: "utf8" });
  assert.equal(disabledStatus.status, 1);
  assert.match(disabledStatus.stdout, /Execution Governor Hook \(agy-context-saver\): PAUSED/);
  const directDisabled = spawnSync(process.execPath, [installScript, "--status"], { encoding: "utf8" });
  assert.equal(directDisabled.status, 1);
  assert.ok(directDisabled.stdout.includes("Execution guard: DISABLED in config.json (plugins.agy-context-saver.enabled=false)"));
} finally {
  fs.unlinkSync(disabledConfig);
}

const badRestoreArgs = spawnSync(process.execPath, [cliScript, "restore-backups", "--bogus-flag"], { encoding: "utf-8" });
assert.notEqual(badRestoreArgs.status, 0, "restore-backups must reject unknown flags");
const badRestorePos = spawnSync(process.execPath, [cliScript, "restore-backups", "extra"], { encoding: "utf-8" });
assert.notEqual(badRestorePos.status, 0, "restore-backups must reject unexpected positional args (ACS-TEST-004)");
const restoreHelp = spawnSync(process.execPath, [cliScript, "restore-backups", "--help"], { encoding: "utf-8" });
assert.equal(restoreHelp.status, 0, "restore-backups --help must exit 0 (ACS-TEST-004)");

// ACS-PR4-DEP-001: detectExistingInstallation surfaces symlink/copy-fallback/version mismatch
const preCheck = detectExistingInstallation();
assert.equal(typeof preCheck.details.plugin.isSymlink, "boolean");
assert.equal(preCheck.details.plugin.pointsElsewhere, false);
assert.equal(preCheck.details.plugin.versionMismatch, false);

const staleCopyProfile = fs.mkdtempSync(path.join(os.tmpdir(), "agy-stale-copy-"));
try {
  const staleEnv = { ...process.env, AGY_TEST_PROFILE_DIR: staleCopyProfile };
  const setupStale = spawnSync(process.execPath, [installScript], { encoding: "utf8", env: staleEnv });
  assert.equal(setupStale.status, 0, setupStale.stderr || setupStale.stdout);
  const stalePluginDir = path.join(staleCopyProfile, ".gemini", "config", "plugins", "agy-context-saver");
  fs.rmSync(stalePluginDir, { recursive: true, force: true });
  fs.cpSync(path.resolve(__dirname, ".."), stalePluginDir, {
    recursive: true,
    filter: (s) => !s.includes(`${path.sep}.git`) && !s.includes(`${path.sep}scratch`)
  });
  const stalePkgPath = path.join(stalePluginDir, "package.json");
  const stalePkg = JSON.parse(fs.readFileSync(stalePkgPath, "utf8"));
  stalePkg.version = "1.9.9-stale";
  fs.writeFileSync(stalePkgPath, JSON.stringify(stalePkg, null, 2));
  const staleStatus = spawnSync(process.execPath, [cliScript, "status", "--json"], {
    encoding: "utf-8",
    env: staleEnv
  });
  assert.notEqual(staleStatus.status, 0, "Stale copy-fallback version mismatch must fail status check (ACS-PR4-DEP-001)");
  const staleParsed = JSON.parse(staleStatus.stdout);
  assert.equal(staleParsed.details.plugin.isCopyFallback, true);
  assert.equal(staleParsed.details.plugin.versionMismatch, true);

  // Missing pluginDest hook script must fail status check independently of version mismatch (Decision A2)
  const repoPkgVersion = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../package.json"), "utf8")).version;
  fs.writeFileSync(stalePkgPath, JSON.stringify({ ...stalePkg, version: repoPkgVersion }, null, 2));
  const stalePluginHookPath = path.join(stalePluginDir, "scripts", "execution-guard-hook.mjs");
  fs.unlinkSync(stalePluginHookPath);
  const missingHookStatus = spawnSync(process.execPath, [cliScript, "status", "--json"], {
    encoding: "utf-8",
    env: staleEnv
  });
  assert.notEqual(missingHookStatus.status, 0, "Missing plugin hook script must fail status check");
  const missingHookParsed = JSON.parse(missingHookStatus.stdout);
  assert.equal(missingHookParsed.details.plugin.versionMismatch, false);
  assert.equal(missingHookParsed.details.hook.scriptExists, false);
  assert.equal(missingHookParsed.details.hook.registered, false);
  assert.equal(missingHookParsed.isComplete, false);
} finally {
  fs.rmSync(staleCopyProfile, { recursive: true, force: true });
}

const emptyProfile = fs.mkdtempSync(path.join(os.tmpdir(), "agy-status-empty-"));
try {
  const emptyStatus = spawnSync(process.execPath, [cliScript, "status", "--json"], {
    encoding: "utf-8",
    env: { ...process.env, AGY_TEST_PROFILE_DIR: emptyProfile }
  });
  assert.notEqual(emptyStatus.status, 0, "agy-context status on incomplete profile must exit non-zero");
  assert.equal(JSON.parse(emptyStatus.stdout).isComplete, false);

  const emptyDirectStatus = spawnSync(process.execPath, [installScript, "--status"], {
    encoding: "utf-8",
    env: { ...process.env, AGY_TEST_PROFILE_DIR: emptyProfile }
  });
  assert.notEqual(emptyDirectStatus.status, 0, "install-register.mjs --status on incomplete profile must exit non-zero (ACS-SVC-001-P3-1)");

  // S2-DEP-004 & S2-SCRIPT-012: direct install-register.mjs --status --json works with empty stderr on both complete & incomplete profiles
  const emptyDirectJson = spawnSync(process.execPath, [installScript, "--status", "--json"], {
    encoding: "utf-8",
    env: { ...process.env, AGY_TEST_PROFILE_DIR: emptyProfile }
  });
  assert.notEqual(emptyDirectJson.status, 0);
  assert.equal(emptyDirectJson.stderr.trim(), "", "status --json must not pollute stderr (S2-SCRIPT-012)");
  assert.equal(JSON.parse(emptyDirectJson.stdout).isComplete, false);
} finally {
  fs.rmSync(emptyProfile, { recursive: true, force: true });
}

const completeDirectJson = spawnSync(process.execPath, [installScript, "--status", "--json"], { encoding: "utf-8" });
assert.equal(completeDirectJson.status, 0, `Direct install-register.mjs --status --json failed: ${completeDirectJson.stderr}`);
assert.equal(completeDirectJson.stderr.trim(), "");
assert.equal(JSON.parse(completeDirectJson.stdout).isComplete, true);

// S2-SCRIPT-005, S2-SCRIPT-006, S2-SCRIPT-011, S2-DEP-001, S2-DEP-006 regressions
{
  const w3Profile = fs.mkdtempSync(path.join(os.tmpdir(), "agy-w3-parity-"));
  const w3Env = { ...process.env, AGY_TEST_PROFILE_DIR: w3Profile };
  try {
    const setupW3 = spawnSync(process.execPath, [installScript], { encoding: "utf-8", env: w3Env });
    assert.equal(setupW3.status, 0, setupW3.stderr || setupW3.stdout);
    const { resolveProfilePaths, runUninstall } = await import("../scripts/install-register.mjs");
    const prevProfileEnv = process.env.AGY_TEST_PROFILE_DIR;
    process.env.AGY_TEST_PROFILE_DIR = w3Profile;
    try {
      const dynPaths = resolveProfilePaths();
      assert.ok(dynPaths.pluginDest.startsWith(w3Profile), "resolveProfilePaths() must dynamically reflect AGY_TEST_PROFILE_DIR (S2-DEP-006)");

      // S2-DEP-001: legacy MCP stripping creates namespaced mcp_config.json.agy-context-saver.bak without touching foreign companion backups
      const companionBak = path.join(dynPaths.geminiConfigDir, "mcp_config.json.companion-plugin.bak");
      fs.writeFileSync(companionBak, JSON.stringify({ mcpServers: { "companion-plugin": { command: "node" } } }), "utf8");
      fs.writeFileSync(dynPaths.mcpJsonPath, JSON.stringify({ mcpServers: { "agy-context-saver": { command: "node" }, other: { command: "x" } } }), "utf8");
      const reSync = spawnSync(process.execPath, [installScript], { encoding: "utf-8", env: w3Env });
      assert.equal(reSync.status, 0, reSync.stderr || reSync.stdout);
      assert.ok(fs.existsSync(dynPaths.mcpBakPath), "Must create namespaced mcp_config.json.agy-context-saver.bak (S2-DEP-001)");
      assert.match(dynPaths.mcpBakPath, /mcp_config\.json\.agy-context-saver\.bak$/);
      assert.ok(fs.existsSync(companionBak), "Companion mcp_config.json.companion-plugin.bak must remain untouched");

      // S2-SCRIPT-006: malformed hooks.json, mcp_config.json, and config.json all fail closed BEFORE removing pluginDest or pluginHookScript
      for (const [cfgPath, badBody, label] of [
        [dynPaths.hooksJsonPath, "{ malformed json", "hooks.json"],
        [dynPaths.mcpJsonPath, "{ malformed mcp", "mcp_config.json"],
        [dynPaths.configJsonPath, "[]", "config.json"]
      ]) {
        const prevExists = fs.existsSync(cfgPath);
        const savedBody = prevExists ? fs.readFileSync(cfgPath, "utf8") : null;
        fs.writeFileSync(cfgPath, badBody, "utf8");
        await assert.rejects(() => runUninstall({ silent: true }), /Configuration error|invalid JSON|must contain a JSON object/i);
        assert.ok(fs.existsSync(dynPaths.pluginDest), `Fail-closed runUninstall must preserve pluginDest when ${label} is malformed (S2-SCRIPT-006)`);
        assert.ok(fs.existsSync(dynPaths.pluginHookScript), `Fail-closed runUninstall must preserve pluginHookScript when ${label} is malformed (S2-SCRIPT-006)`);
        if (prevExists) fs.writeFileSync(cfgPath, savedBody, "utf8");
        else fs.rmSync(cfgPath, { force: true });
      }
      // Array config.json.plugins must also fail closed in runInstall() without corrupting config.json
      const { runInstall } = await import("../scripts/install-register.mjs");
      const savedConfigBody = fs.existsSync(dynPaths.configJsonPath) ? fs.readFileSync(dynPaths.configJsonPath, "utf8") : null;
      fs.writeFileSync(dynPaths.configJsonPath, JSON.stringify({ plugins: ["antislop"] }), "utf8");
      await assert.rejects(() => runInstall({ silent: true }), /property "plugins" must be a JSON object/i);
      assert.deepEqual(JSON.parse(fs.readFileSync(dynPaths.configJsonPath, "utf8")), { plugins: ["antislop"] });
      if (savedConfigBody !== null) fs.writeFileSync(dynPaths.configJsonPath, savedConfigBody, "utf8");
      else fs.rmSync(dynPaths.configJsonPath, { force: true });

      // S2-SCRIPT-005 & S2-SCRIPT-011: broken pluginDest, broken destHook, and broken shim symlinks detected & unlinked
      let madeSymlinks = false;
      try {
        await runUninstall({ silent: true });
        fs.mkdirSync(path.dirname(dynPaths.pluginDest), { recursive: true });
        fs.mkdirSync(path.dirname(dynPaths.destHook), { recursive: true });
        fs.mkdirSync(dynPaths.antigravityBinDir, { recursive: true });
        fs.symlinkSync(path.join(w3Profile, "missing-plugin-target"), dynPaths.pluginDest, os.platform() === "win32" ? "junction" : "dir");
        fs.symlinkSync(path.join(w3Profile, "missing-hook-target.mjs"), dynPaths.destHook, "file");
        const shimFile = path.join(dynPaths.antigravityBinDir, os.platform() === "win32" ? "agy-context.cmd" : "agy-context");
        fs.symlinkSync(path.join(w3Profile, "missing-shim-target"), shimFile, "file");
        madeSymlinks = true;
      } catch (err) {
        if (err?.code !== "EPERM") throw err;
      }
      if (madeSymlinks) {
        const brokenStatus = spawnSync(process.execPath, [installScript, "--status", "--json"], { encoding: "utf-8", env: w3Env });
        assert.notEqual(brokenStatus.status, 0);
        const brokenJson = JSON.parse(brokenStatus.stdout);
        assert.equal(brokenJson.isInstalled, true, "Broken pluginDest symlink must report isInstalled=true (PARTIAL INSTALLATION) (S2-SCRIPT-005)");
        assert.equal(brokenJson.isComplete, false);
        assert.equal(brokenJson.details.plugin.brokenSymlink, true);

        const brokenHuman = spawnSync(process.execPath, [installScript, "--status"], { encoding: "utf-8", env: w3Env });
        assert.match(brokenHuman.stdout, /BROKEN SYMLINK/);
        assert.match(brokenHuman.stdout, /PARTIAL INSTALLATION/);

        await runUninstall({ silent: true });
        assert.throws(() => fs.lstatSync(dynPaths.pluginDest), { code: "ENOENT" }, "runUninstall must remove broken pluginDest symlink");
        assert.throws(() => fs.lstatSync(dynPaths.destHook), { code: "ENOENT" }, "runUninstall must remove broken destHook symlink (S2-SCRIPT-011)");
        const shimFile = path.join(dynPaths.antigravityBinDir, os.platform() === "win32" ? "agy-context.cmd" : "agy-context");
        assert.throws(() => fs.lstatSync(shimFile), { code: "ENOENT" }, "runUninstall must remove broken CLI shim symlink (S2-SCRIPT-011)");
      }
    } finally {
      if (prevProfileEnv === undefined) delete process.env.AGY_TEST_PROFILE_DIR;
      else process.env.AGY_TEST_PROFILE_DIR = prevProfileEnv;
    }

    // S2R-SCRIPT-001: status and status --json must surface corrupt=true and error details on malformed hooks.json, mcp_config.json, and config.json
    const { hooksJsonPath, mcpJsonPath: w3McpPath, configJsonPath: w3CfgPath } = (() => {
      const cfgDir = path.join(w3Profile, ".gemini", "config");
      return {
        hooksJsonPath: path.join(cfgDir, "hooks.json"),
        mcpJsonPath: path.join(cfgDir, "mcp_config.json"),
        configJsonPath: path.join(cfgDir, "config.json")
      };
    })();
    const reSetupW3 = spawnSync(process.execPath, [installScript], { encoding: "utf-8", env: w3Env });
    assert.equal(reSetupW3.status, 0, reSetupW3.stderr || reSetupW3.stdout);
    fs.writeFileSync(w3CfgPath, JSON.stringify({ plugins: { "agy-context-saver": { enabled: true } } }, null, 2), "utf8");
    for (const [cfgFile, badContent, detailKey] of [
      [hooksJsonPath, "{ bad hooks json", "hook"],
      [w3McpPath, "{ bad mcp json", "mcp"],
      [w3McpPath, JSON.stringify({ mcpServers: [] }), "mcp"],
      [w3CfgPath, "[]\n", "config"]
    ]) {
      const saved = fs.existsSync(cfgFile) ? fs.readFileSync(cfgFile, "utf8") : null;
      fs.writeFileSync(cfgFile, badContent, "utf8");
      const corruptHuman = spawnSync(process.execPath, [cliScript, "status"], { encoding: "utf-8", env: w3Env });
      assert.notEqual(corruptHuman.status, 0, `S2R-SCRIPT-001: corrupt ${detailKey} must fail status`);
      assert.match(corruptHuman.stdout, /CORRUPT/, `S2R-SCRIPT-001: corrupt ${detailKey} status output must include CORRUPT`);
      const corruptJsonRes = spawnSync(process.execPath, [cliScript, "status", "--json"], { encoding: "utf-8", env: w3Env });
      assert.notEqual(corruptJsonRes.status, 0, `S2R-SCRIPT-001: corrupt ${detailKey} must fail status --json`);
      const corruptJson = JSON.parse(corruptJsonRes.stdout);
      assert.equal(corruptJson.isComplete, false);
      assert.equal(corruptJson.details[detailKey].corrupt, true, `S2R-SCRIPT-001: details.${detailKey}.corrupt must be true`);
      assert.ok(corruptJson.details[detailKey].error, `S2R-SCRIPT-001: details.${detailKey}.error must be populated`);
      const directStatusJson = spawnSync(process.execPath, [installScript, "--status", "--json"], { encoding: "utf-8", env: w3Env });
      assert.notEqual(directStatusJson.status, 0, `S2R-SCRIPT-001: direct install-register --status --json must exit non-zero on corrupt ${detailKey}`);
      assert.equal(JSON.parse(directStatusJson.stdout).details[detailKey].corrupt, true);
      if (saved !== null) fs.writeFileSync(cfgFile, saved, "utf8");
      else fs.rmSync(cfgFile, { force: true });
    }
    // Also verify malformed plugin hooks.json (inside copy-fallback plugin dir) surfaces hook.corrupt=true
    const pluginLinkPath = path.join(w3Profile, ".gemini", "config", "plugins", "agy-context-saver");
    fs.rmSync(pluginLinkPath, { recursive: true, force: true });
    fs.mkdirSync(pluginLinkPath, { recursive: true });
    fs.writeFileSync(path.join(pluginLinkPath, "hooks.json"), "{ malformed plugin hooks", "utf8");
    const pluginCorruptRes = spawnSync(process.execPath, [cliScript, "status", "--json"], { encoding: "utf-8", env: w3Env });
    assert.notEqual(pluginCorruptRes.status, 0);
    const pluginCorruptJson = JSON.parse(pluginCorruptRes.stdout);
    assert.equal(pluginCorruptJson.details.hook.corrupt, true);
    assert.match(pluginCorruptJson.details.hook.error, /plugin hooks\.json/);
  } finally {
    fs.rmSync(w3Profile, { recursive: true, force: true });
  }
}

// S2R-DEP-001: release-preflight.mjs package "files" matcher handles ! negation, * / ** globs, literal ?, and ./ prefixes
{
  const { isPackageFileCovered } = await import("../scripts/release-preflight.mjs");
  const sampleFiles = ["bin/agy-context.mjs", "./docs", "!docs/reviews/**", "!docs/*.draft.md", "scripts/*.mjs"];
  assert.equal(isPackageFileCovered("bin/agy-context.mjs", sampleFiles), true);
  assert.equal(isPackageFileCovered("docs/tools.md", sampleFiles), true);
  assert.equal(isPackageFileCovered("docs/reviews/audit.md", sampleFiles), false, "S2R-DEP-001: !docs/reviews/** must exclude nested files");
  assert.equal(isPackageFileCovered("docs/notes.draft.md", sampleFiles), false, "S2R-DEP-001: !docs/*.draft.md must exclude matching globs");
  assert.equal(isPackageFileCovered("scripts/install-register.mjs", sampleFiles), true, "S2R-DEP-001: scripts/*.mjs must match .mjs files");
  assert.equal(isPackageFileCovered("scripts/subdir/other.mjs", sampleFiles), false, "S2R-DEP-001: single * must not cross slashes");
  assert.equal(isPackageFileCovered("README.md", ["**/*.md"]), true, "S2R-DEP-001: **/*.md must match zero leading directories");
  assert.equal(isPackageFileCovered("a/b", ["a/**/b"]), true, "S2R-DEP-001: a/**/b must match zero intermediate directories");
  assert.equal(isPackageFileCovered("docs/b.md", ["docs/a?b*.md"]), false, "S2R-DEP-001: literal ? in pattern must not act as regex quantifier");
  assert.equal(isPackageFileCovered("docs/a?b1.md", ["docs/a?b*.md"]), true);
}

  // Exercise the persistent copy made by the real npm tarball and invoke its registered shims.
  {
    const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-context-tarball-"));
    const profile = path.join(testRoot, "profile");
    const cfg = path.join(profile, ".gemini", "config");
    const mcp = path.join(cfg, "mcp_config.json");
    const installed = path.join(cfg, "plugins", "agy-context-saver");
    const win = process.platform === "win32";
    const shell = process.env.ComSpec || process.env.COMSPEC || "cmd.exe";
    const env = { ...process.env, AGY_TEST_PROFILE_DIR: profile, npm_config_cache: path.join(testRoot, "npm-cache") };
    const foreign = { mcpServers: { "foreign-server": { command: "node", args: ["foreign.js"] } } };
    const npmCli = process.env.npm_execpath;
    const repoRoot = path.resolve(__dirname, "..");
    const npm = (args) => npmCli
      ? spawnSync(process.execPath, [npmCli, ...args], { env, cwd: repoRoot, encoding: "utf8" })
      : spawnSync(win ? "npm.cmd" : "npm", args, { env, cwd: repoRoot, encoding: "utf8", shell: win });
    const ok = (res) => assert.equal(res.status, 0, res.stderr || res.stdout || res.error?.message);
    function shim(command, ...args) {
      const launcher = win ? `${command}.cmd` : command;
      return win
        ? spawnSync(shell, ["/d", "/s", "/c", `""${launcher}" ${args.join(" ")}"`], { env, encoding: "utf8", windowsVerbatimArguments: true })
        : spawnSync(launcher, args, { env, encoding: "utf8" });
    }

    try {
      fs.mkdirSync(cfg, { recursive: true });
      fs.writeFileSync(mcp, JSON.stringify(foreign));
      const pack = npm(["pack", "--json", "--pack-destination", testRoot]);
      ok(pack);
      const tarball = path.join(testRoot, JSON.parse(pack.stdout)[0].filename);
      const prefix = path.join(testRoot, "npm-install");
      ok(npm(["install", "--offline", "--no-audit", "--no-fund", "--prefix", prefix, tarball]));
      const pkgShim = path.join(prefix, "node_modules", ".bin", "agy-context");
      const installedShim = path.join(profile, ".gemini", "antigravity", "bin", "agy-context");
      ok(shim(pkgShim, "setup"));
      assert.ok(fs.lstatSync(installed).isDirectory(), "npm setup must make a persistent plugin copy");
      for (const hiddenRel of [".git", "scratch", "site", "tests", "artifacts", "docs/plans", "docs/reviews"]) {
        assert.equal(fs.existsSync(path.join(installed, hiddenRel)), false, `Copy install must exclude ${hiddenRel}`);
      }
      const marker = path.join(installed, "preserve-on-repeat.txt");
      fs.writeFileSync(marker, "installed source");
      const globalHooksFile = path.join(cfg, "hooks.json");
      const legacyMirror = path.join(cfg, "scripts", "execution-guard-hook.mjs");
      assert.equal(fs.existsSync(legacyMirror), false, "npm setup must not install legacy standalone mirror (Decision A2)");
      fs.mkdirSync(path.dirname(legacyMirror), { recursive: true });
      fs.writeFileSync(legacyMirror, "// stale legacy mirror\n", "utf8");
      fs.unlinkSync(globalHooksFile);
      ok(shim(installedShim, "setup"));
      ok(shim(installedShim, "setup"));
      assert.equal(fs.readFileSync(marker, "utf8"), "installed source");
      assert.ok(fs.existsSync(globalHooksFile), "repeat setup should repair global hooks.json registration");
      assert.equal(fs.existsSync(legacyMirror), false, "repeat setup should remove legacy standalone mirror");
      const status = shim(installedShim, "status", "--json");
      ok(status);
      assert.equal(JSON.parse(status.stdout).isComplete, true);

      // The shim must propagate real failures and leave the working install intact.
      fs.writeFileSync(mcp, "{ malformed");
      const rejected = shim(installedShim, "uninstall");
      assert.equal(rejected.status, 1, rejected.stderr || rejected.stdout);
      assert.equal(fs.readFileSync(mcp, "utf8"), "{ malformed");
      assert.ok(fs.existsSync(marker));
      fs.writeFileSync(mcp, JSON.stringify(foreign));

      ok(shim(installedShim, "uninstall"));
      assert.equal(fs.existsSync(installed), false);
      assert.equal(fs.existsSync(legacyMirror), false);
      assert.equal(JSON.parse(fs.readFileSync(globalHooksFile, "utf8"))["agy-context-saver"], undefined);
      assert.equal(fs.existsSync(installedShim), false);
      if (win) assert.equal(fs.existsSync(`${installedShim}.cmd`), false);
      assert.deepEqual(JSON.parse(fs.readFileSync(mcp, "utf8")), foreign);
      ok(shim(pkgShim, "setup"));
      ok(shim(installedShim, "--version"));
      if (win) {
        const lockFile = path.join(installed, "uninstall-locked.txt");
        const lockScript = [
          "$lock = [IO.File]::Open($env:AGY_FIXTURE_LOCK, 'CreateNew', 'ReadWrite', 'None')",
          "try { & $env:AGY_FIXTURE_SHIM uninstall; exit $LASTEXITCODE } finally { $lock.Dispose() }"
        ].join("\n");
        const powershell = path.join(env.SystemRoot || env.windir || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
        const locked = spawnSync(powershell, ["-NoProfile", "-NonInteractive", "-Command", lockScript], {
          encoding: "utf8",
          env: { ...env, AGY_FIXTURE_LOCK: lockFile, AGY_FIXTURE_SHIM: `${installedShim}.cmd` }
        });
        assert.equal(locked.status, 1, locked.stderr || locked.stdout || locked.error?.message);
        assert.match(locked.stderr, /uninstall-locked\.txt/);
        assert.ok(fs.existsSync(lockFile));
        assert.ok(fs.existsSync(`${installedShim}.cmd`));
        assert.deepEqual(JSON.parse(fs.readFileSync(mcp, "utf8")), foreign);
        ok(shim(pkgShim, "uninstall"));
        assert.equal(fs.existsSync(installed), false);
      }
    } finally {
      fs.rmSync(testRoot, { recursive: true, force: true });
    }
  }

  // Verify deleted pluginDest fails open cleanly and re-install restores complete state
  {
    fs.rmSync(pluginDest, { recursive: true, force: true });
    const uninstallAllow = process.platform === "win32"
      ? spawnSync(process.env.ComSpec || process.env.COMSPEC || "cmd.exe", ["/d", "/s", "/c", `"${hookCmd}"`], {
          input: hookPayload, encoding: "utf-8", windowsVerbatimArguments: true
        })
      : spawnSync("sh", ["-c", hookCmd], { input: hookPayload, encoding: "utf-8" });
    assert.equal(uninstallAllow.status, 0, `Global hook command must fail open after UI plugin removal: ${uninstallAllow.stderr}`);
    assert.deepEqual(JSON.parse(uninstallAllow.stdout.trim()), { decision: "allow" });
    await runInstall({ silent: true });
    assert.equal(detectExistingInstallation().isComplete, true);
  }

hermetic.cleanup();
console.log("\n=================================================");
console.log("ALL 2.0 INSTALLED SYSTEM VERIFICATION TESTS PASSED!");
console.log("=================================================");
