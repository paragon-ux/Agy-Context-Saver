# RTK support and provisioning policy

## Current provisioner mapping

`scripts/provision-rtk.mjs` requires RTK `>= 1.1.0` (`MIN_RTK_VERSION = "1.1.0"`), prefers an already-installed compatible `rtk` binary on `PATH` before plugin-local directories, and verifies archive SHA-256 digests (`RTK_CHECKSUMS`) fail-closed during automated downloads when hashes are configured.

| Condition | Target Version / Source | Policy |
|---|---|---|
| Host `rtk` on `PATH` (`>= 1.1.0`) | System binary (`rtk hook antigravity`) | **Preferred.** Validated via `rtk --version`; no redundant binary download needed. |
| Plugin-local `bin/` (`>= 1.1.0`) | Provisioned local binary | Secondary fallback when host `PATH` lacks a compatible binary. |
| Incompatible (`< 1.1.0`) or missing `rtk` | Fail-closed preflight | Installer aborts cleanly with manual install instructions unless `--allow-degraded` is passed or verified checksums exist for the target platform (`linux-x64`, `linux-arm64`, `darwin-x64`, `darwin-arm64`, `win32-x64`; `win32-arm64` is unsupported for auto-provisioning and requires manual `rtk >= 1.1.0` on `PATH` or `--allow-degraded`). |

RTK release assets: <https://github.com/rtk-ai/rtk/releases/tag/v1.1.0>

## Enforced provisioning and compatibility policy

1. **Enforced minimum version (`>= 1.1.0`).** `findExistingRtk()` and `isCompatibleRtkVersion()` reject legacy `< 1.1.0` binaries across `PATH` and plugin-local directories because `rtk hook antigravity` native JSON rewriting is required.
2. **Narrow High-ROI RTK Pre-Gate and transcript CLI pass-through.** `scripts/hook/shell-guard.mjs` (loaded via `scripts/execution-guard-hook.mjs`) pre-gates shell segments (`AGY_RTK_MODE=pregate|off`, default `pregate`) before spawning `rtk hook antigravity`, delegating only noisy test/build/lint/container/`git status|push|pull|fetch` runners (including `python -m pytest`/`mypy`, `uv run pytest`/`ruff`/`mypy`/`ty`, `npm`/`pnpm` `lint` & `run lint`, `pnpm install`/`outdated`/`tsc`/`list`, `bun test`/`build`/`install`/`add`, and `2>&1`/`2>/dev/null` stderr redirects) and scoped internal spillover/completed task-log reads while leaving precision inspection tools (`find`, `grep`, `rg`, `ls`, `wc`, `diff`, `ps`, `git diff`/`show`/`log`, workspace `cat`/`head`/`tail`), generic `npm`/`pnpm`/`bun` `run` scripts (non-`lint`), pipes, stdout/file redirects, machine-readable outputs (`--json`, `--porcelain`, `git status -sb`, `-o json`, etc.), any explicit `--reporter`/`--reporters` flag on `vitest`/`jest` (direct or via `npx`/`bunx`), `npx`/`bunx` (and `pnpm tsc`) when a local `node_modules/.bin/<tool>` is shadowed by a different executable on global `PATH` (such as WSL2 `/mnt/c/.../tsc`), and `vitest >= 5` projects when host RTK is `< 1.2.0` (`1.1.0`) completely untouched and lossless with zero RTK subprocess overhead (bare `rg` is never silently rewritten to `grep` when host `rg` is absent). Explicit `rtk <cmd>` invocations remain preserved (including plugin-local off-`PATH` `rtk` rewriting and `uv run rtk ...`), and `agy-context transcript` subcommands pass through without RTK wrapping while injecting `--id <convId>` in both `open` and `self-only` modes when `--id` is omitted or `current`.
3. **Fail-closed SHA-256 verification and binary preservation.** `ensureRtkInstalled()` requires pinned `RTK_CHECKSUMS` for the target platform and aborts before extracting unverified archives. It verifies the staged binary before atomic replacement, keeping any existing `rtk` binary intact if verification fails, and on Windows `EBUSY`/`EACCES`/`EPERM` rename errors keeps the existing binary and advises stopping running `rtk` executables before retrying.
4. **Fail-closed installer preflight.** `runInstall()` validates configuration syntax and shape (`hooks.json`, `config.json`, `mcp_config.json`) and checks RTK `>= 1.1.0` before mutating user profile configurations or creating shims and links. Provisioning failures abort installation unless `--allow-degraded` is passed.
5. **Manual installation fallback.** Install `rtk >= 1.1.0` onto `PATH` (via official upstream installer, Cargo, or Homebrew) or pass `--allow-degraded` for hook-only governance without RTK rewriting.

## Release smoke tests

Run these checks before changing `MIN_RTK_VERSION` or `RTK_VERSION`:

- Run `node scripts/release-preflight.mjs` (`npm run preflight`) and the full 13-suite test matrix (`npm test`).
- Exercise live `rtk >= 1.1.0 hook antigravity` compound commands, `bash -c` wrappers, and `agy-context transcript` pass-through (plus `self-only` `--id <convId>` injection) via `node tests/test-rtk-integration.mjs` and `node tests/test-hook.mjs`.
- Put a legacy `< 1.1.0` binary on `PATH` and verify `findExistingRtk()` and `execution-guard-hook.mjs` reject it safely.
- Exercise lossless bare `rg`, `grep`, and env-prefixed precision commands under `pregate` and `off` modes in `node tests/test-hook.mjs`.
- Verify re-run idempotency and uninstall/restore using a temporary `AGY_TEST_PROFILE_DIR` sandbox rather than a developer's live profile.

## RTK configuration standardization and default modifications

To prevent diagnostic noise and promotional banners from polluting model context and command execution, `Agy-Context-Saver` standardizes upstream RTK configuration settings during installation (`scripts/provision-rtk.mjs` via `ensureRtkConfigured()`).

### Standardized configuration parameters

| Config File | Section | Parameter | Default Upstream Value | Agy-Context-Saver Standardized Value | Rationale & Forensic Justification |
|---|---|---|---|---|---|
| `%APPDATA%\rtk\config.toml` *(Windows)*<br>`~/Library/Application Support/rtk/config.toml` *(macOS)*<br>`~/.config/rtk/config.toml` *(Linux)* | `[hooks]` | `suppress_hook_warning` | `false` (or unconfigured) | `true` | **Context & Command Protection**:<br>Upstream RTK emits an unsolicited promotional banner (`[rtk] /!\ No hook installed - run rtk init -g for automatic token savings`) to `stdout` whenever Claude Code hooks are uninitialized. In autonomous agent environments, this banner pollutes context tokens and corrupts shell command rewrites (`[rtk] warning ... rtk git status`). Setting `suppress_hook_warning = true` silences this banner natively without requiring a fork of upstream RTK. |

### Configuration lifecycle and preservation guarantee

1. **Automatic initialization**: On a fresh installation, if no `config.toml` exists, `ensureRtkConfigured()` initializes `config.toml` with `[hooks]\nsuppress_hook_warning = true`.
2. **Non-destructive update**: If `config.toml` already exists, `ensureRtkConfigured()` checks whether `suppress_hook_warning` is absent or set to `false`, updating only this key while preserving all existing user sections (`[general]`, `[telemetry]`, custom parameters, and comments).
3. **Direct root resolution**: By setting `suppress_hook_warning = true` at the engine configuration layer, RTK suppresses banner output at the source. This avoids brittle regex or post-hoc line filtering in the execution hook and leaves piped commands (`cmd1 | cmd2`), multiline scripts, and commands referencing `rtk` untouched.
