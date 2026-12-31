# Installation & Setup

`Agy-Context-Saver` installs across Windows, macOS, and Linux with zero external npm runtime dependencies.

---

## Prerequisites

- **Node.js**: Version 22.0.0 or later (`>=22` required; tested on Node 22 and 24 across Windows, macOS, and Linux).
- **Google Antigravity**: Antigravity Desktop / IDE 2.0+ or `agy` CLI (Windows, macOS, or Linux; maintainer tests on `agy` 1.6.1 on Linux/WSL2).
- **RTK (`>= 1.1.0`)**: Either pre-installed on `PATH` (`brew install rtk`, `cargo install --locked rtk`, or the official install script) or automatically downloaded into `~/.gemini/config/plugins/agy-context-saver/bin/` (`npx` installs) or `<repo>/bin/` (writable local checkouts) during `agy-context setup` and verified against pinned `rtk v1.1.0` SHA-256 release checksums (on Windows ARM64, install `rtk` manually or pass `--allow-degraded`; see [RTK Support Matrix](RTK-SUPPORT-MATRIX.md)).
- **Optional `jq` (`1.7` or `1.8`, for `agy-context transcript analyze` only)**: Must live in a trusted system path (`/usr/bin/jq`, `/usr/local/bin/jq`, `/opt/homebrew/bin/jq`, or `/opt/local/bin/jq` with non-group/world-writable ancestor directories on POSIX; `%ProgramFiles%\jq\jq.exe` or `%ProgramFiles%\jq.exe` on Windows; user `PATH` shims are ignored; see [CLI and hook reference](tools.md#4b-agy-context-transcript-analyze)).

---

## Installation Methods

### Option 1: NPX Global Registration (Recommended)

Run the single-command installer to register and activate `Agy-Context-Saver`:

```bash
# Register and activate immediately
npx --package=agy-context-saver@latest agy-context setup
```

See [What setup changes on your machine](#what-setup-changes-on-your-machine) below for the full list of files and settings setup creates or updates.

After setup finishes, reload Antigravity Desktop / IDE or start a new CLI session so the plugin hook, rules, and skill activate.

> **Upgrading from v1.x:** Running `agy-context setup` automatically removes legacy `mcp_config.json` entries, sweeps stale `~/.gemini/antigravity/mcp/agy-context-saver*` schema caches, and replaces the retired v1.x MCP server with the on-demand `agy-context` CLI and updated `PreToolUse` hook.

### Add `~/.gemini/antigravity/bin` to `PATH` (or use `npx`)

`agy-context setup` checks whether `~/.gemini/antigravity/bin` is already on your shell `PATH`. Inside Antigravity, the `PreToolUse` hook automatically resolves bare `agy-context` and `rtk` commands to the installed shims even if your shell `PATH` has not been updated yet. To run `agy-context` directly in your terminal, add `~/.gemini/antigravity/bin` to `PATH`:

=== "macOS / Linux (Bash or Zsh)"
    ```bash
    # Add to ~/.bashrc or ~/.zshrc
    export PATH="$HOME/.gemini/antigravity/bin:$PATH"
    ```

=== "Windows (PowerShell)"
    ```powershell
    # Current session (idempotent)
    $bin = "$env:USERPROFILE\.gemini\antigravity\bin"
    $parts = @($env:Path -split ';' | Where-Object { $_.Trim() })
    if (@($parts | ForEach-Object { $_.TrimEnd('\') }) -notcontains $bin) {
      $env:Path = ($parts + $bin) -join ';'
    }

    # Persistent user PATH (idempotent, preserves REG_EXPAND_SZ)
    $bin = "$env:USERPROFILE\.gemini\antigravity\bin"
    $raw = '%USERPROFILE%\.gemini\antigravity\bin'
    $k = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
    try {
      $cur = [string]$k.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
      $parts = @($cur -split ';' | Where-Object { $_.Trim() })
      $norm = @($parts | ForEach-Object { $_.TrimEnd('\') })
      if ($norm -notcontains $bin -and $norm -notcontains $raw) {
        $k.SetValue('Path', (($parts + $raw) -join ';'), [Microsoft.Win32.RegistryValueKind]::ExpandString)
      }
    } finally {
      $k.Close()
    }
    ```

If you prefer not to edit `PATH`, run commands directly through `npx`:

```bash
npx --package=agy-context-saver@latest agy-context status
npx --package=agy-context-saver@latest agy-context uninstall
```

!!! note "RTK Default Configuration Notice"
    To protect agent context and prevent shell command corruption, `Agy-Context-Saver` sets `suppress_hook_warning = true` in RTK's user configuration (`%APPDATA%\rtk\config.toml` on Windows, `~/Library/Application Support/rtk/config.toml` on macOS, or `$XDG_CONFIG_HOME/rtk/config.toml` on Linux, defaulting to `~/.config/rtk/config.toml`). This silences upstream promotional banners while preserving all existing user settings. See [RTK Support Matrix](RTK-SUPPORT-MATRIX.md) for full details.

### Option 2: Local Repository Setup

If you have cloned the repository locally:

```bash
# Clone the repository
git clone https://github.com/paragon-ux/Agy-Context-Saver.git
cd Agy-Context-Saver

# Run registration
npm run setup
```

You can also run the platform installer scripts directly:

=== "Windows (PowerShell)"
    ```powershell
    .\install.ps1
    ```

=== "macOS / Linux (Bash)"
    ```bash
    ./install.sh
    ```

---

## What setup changes on your machine

Running `agy-context setup` makes seven scoped changes on your machine:

1. Links or copies the package into `~/.gemini/config/plugins/agy-context-saver`, from which Antigravity loads `rules/AGENTS.md` and the `context-governance` skill (the plugin's own `hooks.json` stays `{}` so every governed call spawns one Node process across top-level chats, subagents, and `/swarm` workers).
2. Registers one `agy-context-saver` `PreToolUse` hook entry in `~/.gemini/config/hooks.json` pointing to `scripts/execution-guard-hook.mjs`, removes any legacy `execution-guard` entry and standalone hook mirror, and creates a `0600` backup (`hooks.json.agy-context-saver.bak`) before changing an existing file. Disabling the plugin in Antigravity Desktop / IDE (**Customizations -> Plugins**) or via `agy plugin disable agy-context-saver` pauses enforcement automatically, and the hook falls back cleanly to `{"decision":"allow"}` if the plugin directory is removed.
3. Updates `~/.gemini/config/config.json` only if `plugins["agy-context-saver"].enabled` is explicitly `false`, setting it back to `true`.
4. Removes legacy `agy-context-saver*` keys from `~/.gemini/config/mcp_config.json` (writing a `0600` `~/.gemini/config/mcp_config.json.agy-context-saver.bak` backup when modified) and removes stale `~/.gemini/antigravity/mcp/agy-context-saver*` schema caches while preserving all third-party MCP servers.
5. Installs `agy-context` and `agy-context-saver` shims into `~/.gemini/antigravity/bin/` (plus a managed `rtk` shim when a local plugin-bundled `rtk` binary is provisioned and no compatible `rtk` is on `PATH`), and cleans up any legacy managed Windows `node.cmd` wrapper (restoring `node.cmd.bak` if present).
6. Reuses an existing `rtk >= 1.1.0` binary on `PATH` (making zero network calls) or downloads pinned `rtk v1.1.0` from GitHub into `~/.gemini/config/plugins/agy-context-saver/bin/` (`npx` installs) or `<repo>/bin/` (writable local checkouts), failing closed on any SHA-256 checksum mismatch (this is the only network request setup ever makes), and sets `suppress_hook_warning = true` in RTK's `config.toml` without changing global Git settings.
7. Stores hook backoff timers, one-shot confirmation overrides (capability grants), the RTK environment cache, persistent Visual Context Pack defaults (`px-config.json`, set from a user terminal via `agy-context pack --set-mode <auto|manual|off>` for Antigravity Desktop, IDE, and CLI), and transcript access policies in `$XDG_STATE_HOME/agy-context-saver` (POSIX, defaulting to `~/.local/state/agy-context-saver`) or `%LOCALAPPDATA%\agy-context-saver` (Windows), and removes legacy temp-folder state from v1.x releases.

At runtime, Visual Context Pack (`agy-context pack`, `transcript export --visual`, or `read_many_files` auto-pack) writes content-addressed `pack-<hash>/` PNG pages, `factsheet.txt`, and `manifest.json` (`0700` dirs / `0600` files on POSIX; per-user Windows ACLs under `%USERPROFILE%`/`%LOCALAPPDATA%` on Windows; auto-pruned past `20` packs or `24` hours) into `~/.gemini/antigravity/brain/<conversation-id>/scratch/px/` during active Antigravity sessions, or into `~/.gemini/cache/agy-context-px/` during standalone terminal runs.

### What uninstall leaves untouched

Running `agy-context uninstall` removes the plugin link or copy (including any copy-mode bundled `bin/rtk`), global `hooks.json` entry, `plugins["agy-context-saver"]` entry in `config.json`, legacy `mcp_config.json` entries and `mcp/agy-context-saver*` caches, legacy hook mirror, legacy Windows `node.cmd`, CLI shims, managed `rtk` shim, runtime state directory, standalone Visual Context Pack cache (`~/.gemini/cache/agy-context-px/`), and sentinel-verified (`.acs-px-pack`) pack folders under `<brainDir>/<conversation-id>/scratch/px/` (never following symlinked `scratch/` directories), while leaving these items untouched:

- Foreign entries in `~/.gemini/config/hooks.json`, `~/.gemini/config/config.json`, and `~/.gemini/config/mcp_config.json`.
- Any pre-existing user-installed `rtk` binary and RTK's `config.toml` (plus `<repo>/bin/rtk` in symlink-mode local checkouts).
- Namespaced `.bak` backup files, which remain untouched even after `agy-context uninstall --restore-backups` or `agy-context restore-backups` restores their entries.
- Exported Markdown files in `~/.gemini/transcripts/` and user-owned files inside `<brainDir>/<conversation-id>/scratch/`.
- Manual `PATH` lines you added to `~/.bashrc`, `~/.zshrc`, or Windows Environment variables.

---

## Health Auditing & Verification

Audit all integration layers from your shell:

```bash
agy-context status
# or
npm run status
```

`status` exits 0 for a complete installation and 1 when a component is missing, disabled, or out of sync. Output:
```text
Checking Agy-Context-Saver installation status...

- Native Plugin Link: ACTIVE (~/.gemini/config/plugins/agy-context-saver)
- Execution Governor Hook (agy-context-saver): ACTIVE (global hooks.json)
- CLI Shim (agy-context): INSTALLED (~/.gemini/antigravity/bin)
- RTK Command Optimizer (>= 1.1.0): INSTALLED (rtk 1.1.0)
- Visual Context Pack: AUTO (default; atlas OK (SHA-256 verified))
- MCP Cleanup: CLEAN (0 duplicate MCP configs/schemas)
- Plugin Enabled (config.json): ENABLED
- Transcript Access Policy: OPEN (default)

Overall Status: HEALTHY & ACTIVE
```

When a parent session restricts child transcript inspection via `agy-context transcript access` (for example, `--off`, `--self-only`, or `--mode allowlist`), the `Transcript Access Policy` line reports the active policy mode and owner conversation ID (`DENY (owner: <convId>)` or `SELF-ONLY (owner: <convId>)`). When no parent policy is active (`OPEN`), it reports `OPEN (default)` unless recently active launch-restricted children are present (`OPEN (parent CLI policy) | Recent launch-restricted children: ...`). If scanning child session files fails while the policy store remains readable, `agy-context status` preserves the readable status (`DENY (owner: <convId>)` or `OPEN (parent CLI policy)`) and appends `| Launch restrictions: UNAVAILABLE (<reason>)`; if `<stateDir>/transcript-access.json` itself is corrupt or unreadable, it reports `UNAVAILABLE (policy state: <reason>)`.

### Manual recovery

- `agy-context transcript access --on` and `--reset` remove only the caller's own `policies[ownerId]` entry when `<stateDir>/transcript-access.json` is valid JSON. If the policy file itself becomes corrupt, stop active writers and repair or delete `<stateDir>/transcript-access.json` manually.
- State lock files (`*.lock`) wait up to `2500ms` on `EEXIST` contention and never auto-evict existing regular lock files. Confirm all active writers have exited before deleting an orphaned `.lock` file manually.
- `agy-context setup` verifies any newly downloaded `rtk` binary in a staging directory before replacing the installed binary, keeping your existing `rtk` executable intact if verification fails or Windows reports an in-use lock (`EBUSY`, `EACCES`, or `EPERM`). Stop running `rtk` processes and re-run `agy-context setup`.

---

## Clean Uninstallation & Rollback

Remove `Agy-Context-Saver` without disturbing foreign hooks, third-party MCP servers, or any pre-existing user `rtk` binary:

```bash
# Standard clean uninstallation (preserves non-Agy configurations)
agy-context uninstall

# Clean uninstallation with validated, non-clobbering backup restoration
agy-context uninstall --restore-backups

# Zero-PATH fallback via npx (works from any directory)
npx --package=agy-context-saver@latest agy-context uninstall
npx --package=agy-context-saver@latest agy-context uninstall --restore-backups
```

!!! important "Reload Antigravity after `uninstall`"
    After `agy-context uninstall` finishes, reload Antigravity Desktop / IDE or start a new CLI session so cached in-memory `PreToolUse` hook registrations clear cleanly before running further tool calls.

Uninstall removes the global `agy-context-saver` hook entry, plugin link, CLI shims, and hook state directory, and automatically cleans up any legacy `~/.gemini/config/scripts/execution-guard-hook.mjs` mirror or legacy managed Windows `~/.gemini/config/node.cmd` wrapper (restoring `node.cmd.bak` if present). When `--restore-backups` (or `agy-context restore-backups`) is run, namespaced backups (`hooks.json.agy-context-saver.bak`, `mcp_config.json.agy-context-saver.bak`) are validated as JSON objects and key-merge restored without clobbering other installed plugins' hooks or MCP servers.

From a local `Agy-Context-Saver` repository checkout:

```bash
npm run uninstall
node scripts/install-register.mjs --uninstall --restore-backups
```

### Child Session Lifecycle & Governance Protection

To prevent restricted subagents or `/swarm` workers from disabling governance mid-run, `PreToolUse` blocks restricted child sessions from:
- Running mutating lifecycle commands via `agy-context` or `scripts/install-register.mjs`. For the installer entry point, running it without arguments installs the plugin.
- Mutating installed or repository governance files (`~/.gemini/config/plugins/agy-context-saver/`, `~/.gemini/config/hooks.json`, and `<stateDir>/transcript-access.json`) via file tools or shell writes.
