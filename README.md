<p align="center">
  <img src="https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/assets/logo.svg" width="140" alt="Agy-Context-Saver shield crest">
</p>

<h1 align="center">Agy-Context-Saver</h1>

<p align="center"><strong>Zero-MCP Context Guardrail, Visual Context Pack &amp; Transcript Recall Plugin for Google Antigravity</strong></p>

<p align="center">
  <a href="https://github.com/paragon-ux/Agy-Context-Saver/blob/main/CHANGELOG.md"><img src="https://img.shields.io/github/v/tag/paragon-ux/Agy-Context-Saver?label=version&amp;sort=semver&amp;style=flat-square&amp;color=38BDF8&amp;labelColor=0F172A" alt="version"></a>
  <a href="https://www.npmjs.com/package/agy-context-saver"><img src="https://img.shields.io/npm/v/agy-context-saver?style=flat-square&amp;logo=npm&amp;logoColor=white&amp;color=CB3837&amp;labelColor=0F172A" alt="npm version"></a>
  <a href="https://paragon-ux.github.io/Agy-Context-Saver/installation/"><img src="https://img.shields.io/badge/node-%3E%3D22-22C55E?style=flat-square&amp;logo=node.js&amp;logoColor=white&amp;labelColor=0F172A" alt="Node.js >= 22"></a>
  <a href="https://github.com/paragon-ux/Agy-Context-Saver/blob/main/package.json"><img src="https://img.shields.io/badge/runtime%20deps-0-38BDF8?style=flat-square&amp;labelColor=0F172A" alt="Runtime Dependencies: 0"></a>
  <a href="https://paragon-ux.github.io/Agy-Context-Saver/installation/"><img src="https://img.shields.io/badge/platform-Linux%20%7C%20macOS%20%7C%20Windows-64748B?style=flat-square&amp;labelColor=0F172A" alt="Platforms: Linux, macOS, Windows"></a>
  <a href="https://github.com/paragon-ux/Agy-Context-Saver/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT%20%2B%20Fonts-22C55E?style=flat-square&amp;labelColor=0F172A" alt="License: MIT + Fonts"></a>
  <a href="https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/ci-matrix.yml"><img src="https://img.shields.io/github/actions/workflow/status/paragon-ux/Agy-Context-Saver/ci-matrix.yml?branch=main&amp;label=CI&amp;style=flat-square&amp;labelColor=0F172A" alt="CI"></a>
  <a href="https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/github-code-scanning/codeql"><img src="https://img.shields.io/github/actions/workflow/status/paragon-ux/Agy-Context-Saver/github-code-scanning%2Fcodeql?branch=main&amp;label=CodeQL&amp;style=flat-square&amp;labelColor=0F172A" alt="CodeQL"></a>
</p>

Long Google Antigravity sessions across Desktop, IDE, and `agy` CLI hit compaction early when noisy build and test logs, huge multi-file dumps, polling loops, and raw transcript reads fill the window. **Core ACS** stops all four through one zero-MCP, zero-proxy `PreToolUse` hook (Node.js 22+, zero external npm dependencies), routing noisy terminal output through [RTK](https://github.com/rtk-ai/rtk) while keeping Antigravity's native tools intact and letting parent sessions scope subagent and `/swarm` transcript access.

Core ACS also includes **Visual Context Pack** (`agy-context pack`), which renders large multi-file code batches (`>= 64 KiB`, roughly 1,500+ lines across several files, or `>= 24 KiB` from the CLI) into compact line-numbered PNG pages alongside a verbatim factsheet. Because vision models bill images by pixel dimensions instead of character count, packing bulk reads cuts fresh input tokens by `-51.9%` and average peak context by `-53.2%` (`N=3` / 18 runs) while keeping every function body intact. **ACS-Transcript** (`agy-context transcript`) ships alongside it as a local conversation history CLI for fast search, post-compaction recall, token and compaction telemetry, child access governance, and Markdown or visual exports (`-81.9%` combined tokens, `7.06x` faster audit tool phase).

![Agy-Context-Saver Architecture: Core ACS, Visual Context Pack, and ACS-Transcript](https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/docs/assets/architecture-overview.svg)

---

## 1. Core ACS: live-session guardrails & quickstart

Core ACS is the primary layer installed by `agy-context setup`. One global `PreToolUse` hook governs top-level sessions, direct subagents, and `/swarm` workers while keeping Antigravity's built-in shell, file, and task tools intact (`0` MCP tool schemas on idle turns).

### Quickstart

Requires Node.js 22+ and Google Antigravity Desktop / IDE 2.0+ or `agy` CLI on Linux, macOS, and Windows (maintainer tests on `agy` 1.6.1). Setup reuses RTK 1.1.0+ or downloads a SHA-256-verified binary. Run `agy-context setup` (not `agy plugin install` alone) to register the global hook, CLI shims, and RTK, then reload Antigravity after setup or uninstall.

```bash
npx --package=agy-context-saver@latest agy-context setup
npx --package=agy-context-saver@latest agy-context status
```

Full file audit: [What setup changes on your machine](https://paragon-ux.github.io/Agy-Context-Saver/installation/#what-setup-changes-on-your-machine).

#### Pause or uninstall

To pause the live hook in Antigravity Desktop / IDE, disable `agy-context-saver` in **Customizations -> Plugins**; from a terminal, use `agy plugin disable`:

```bash
# Pause live hook (standalone CLI commands stay active; resume with: agy plugin enable agy-context-saver)
agy plugin disable agy-context-saver

# Remove hooks, shims, standalone px cache, owned scratch packs, and registration (--restore-backups restores prior hooks)
npx --package=agy-context-saver@latest agy-context uninstall
```

Other plugins' hooks, third-party MCP servers, user files in `scratch/`, and pre-existing user RTK binaries and config stay untouched by uninstall. Reload Antigravity after uninstalling.

### What you type & what your agent sees

**What you type:** Nothing new in day-to-day chat. Ask questions, inspect code, and run builds or tests normally while Core ACS guards tool calls. When you ask about earlier work ("what command did I run before compaction?", "export this conversation as Markdown"), the model runs `agy-context transcript` automatically. Outside chat, you can also run `agy-context pack` and the 6 standalone transcript commands (`read`, `list`, `health`, `query`, `step`, `export`) directly in any terminal (`analyze` and child `access` enforcement require the active Core ACS hook inside a session).

**What your agent sees:** Always-loaded `rules/AGENTS.md` (`3.4 KB`), 11 on-demand reference pages (5 Core ACS, 6 ACS-Transcript), and short hints on oversized reads or polling loops. For large multi-file reads (`>= 64 KiB` spontaneous / `>= 24 KiB` CLI), it can pack context files into line-numbered PNG pages plus a verbatim factsheet. For transcripts, it receives structured summaries with step/line pointers, masked exit-0 error detection, and token/compaction telemetry instead of raw JSONL.

### What Core ACS protects during every session

- Core ACS routes noisy test runners and linters (`pytest`, `vitest`, `jest`, `tsc`, `eslint`, `ruff`, `cargo`, `go`), package installs, `docker`, `kubectl`, and `git status/push/pull/fetch` through [RTK](https://github.com/rtk-ai/rtk) (`>= 1.1.0`), cutting small local `git` and `cargo test` smoke fixtures by 60% to 96%. Precision inspection tools (`rg`, `grep`, `find`, `ls`, `wc`, `diff`, `git diff/show/log`), pipes, and machine-readable flags (`--json`, `--porcelain`) pass through untouched. Set `AGY_RTK_MODE=off` to bypass RTK while keeping other guards active.
- Workspace files up to 800 lines and 45 KiB open in a single read; larger files require explicit slices up to 800 lines, and `read_many_files` is intercepted so eligible `>= 64 KiB` workspace code batches auto-pack on verified Tier-1 vision models or fall back to bounded text reads.
- Repeated polls of a running background task hit an exponential backoff floor (`0 s`, `30 s`, `75 s`, `188 s`, `469 s`, capped at `600 s`), while direct subagents allow one initial expected-completion timer (`>= 30 s`, strict subagent UUID) before stepping at `180 s`, `450 s`, and `600 s`. Reading raw `RUNNING` task logs stays blocked, and five cumulative premature denials prompt for confirmation.
- Protected edits stop accidental writes to hook files, state files, `hooks.json`, and Antigravity conversation databases. Edits under `benchmarks/` or `scoring/` prompt for confirmation unless `AGY_DISABLE_BENCHMARK_GUARD=1` is set. Unrestricted top-level sessions can run read-only SQLite diagnostics (`mode=ro`) when JSONL logs lack host-internal records (HTTP 429s, rewritten args, or pre-fork rows), while mutations and bulk copies stay denied.
- Parent sessions enforce child transcript access policies (`open`, `allowlist`, `self-only`, or `deny`) on subagents and `/swarm` workers via `agy-context transcript access` or a first-line prompt directive, and audit child cohorts in one call (`agy-context transcript health --parent`). This multi-agent governance layer also underpins [Agy-Squad](https://github.com/paragon-ux/Agy-Squad) and [Agy-Orchestrator](https://github.com/paragon-ux/Agy-Orchestrator).

### How ACS compares to nearby tools

- **vs. standalone RTK:** RTK compresses noisy terminal stdout, and ACS uses RTK for that job, then adds file-read bounds, `read_many_files` visual packing, polling backoff, protected edits, and local transcript search/access governance in one Antigravity hook.
- **vs. MCP context servers (such as `context-mode`):** MCP servers add background processes and persistent tool schemas to every turn; ACS runs with `0` MCP servers and `0` idle tool schemas by keeping Antigravity's native `read_file` and `run_command` tools.
- **vs. `pxpipe`:** `pxpipe` intercepts API traffic through a local HTTP proxy; ACS implements the Spleen 5x8 PNG rendering pipeline directly in local Node.js (`lib/px-core.mjs`) and loads images through native `read_file` without proxying API calls or touching OAuth tokens.

<details>
<summary><strong>Compare default Antigravity vs. Core ACS guardrails (visual overview)</strong></summary>

![Default Antigravity session vs. Antigravity with Agy-Context-Saver](https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/docs/assets/default-vs-context-saver.svg)

</details>

---

## 2. Visual Context Pack: built-in Core ACS CLI capability

Reading 5 to 8 large files as raw text fills a context window fast, while AST skeletons strip out implementation details and cause agents to duplicate helpers. **Visual Context Pack** (`agy-context pack`, plus conditional `read_many_files` auto-packing on verified Tier-1 vision models) renders full line-numbered source code into lossless `<= 1568x728` Spleen `5x8` PNG pages alongside a deterministic verbatim factsheet (`[REGEXES]`, `[CONSTANTS]`, `[LOOP_BOUNDS]`, `[UNICODE_VERBATIM]`, `[TOKENS]`) so exact numbers, regexes, and `<`/`<=` bounds never rely on tiny pixels alone. It switches automatically to 3-column indentation-preserving layouts for Python, YAML, Makefile, Haskell, and Nim (and 2 columns for `git diff`), enforces `.gitignore` in Git repositories, and skips common secret paths (`.env*`, `*.tfvars*`, `*.pem`, `*.key`, SSH private keys, `secrets/`/`credentials/`/`private-keys/`). The agent loads all PNG pages in one parallel native `read_file` turn (`MediaResolution: "high"`) and reads edited files as verbatim text before calling `edit_file`. Small files (`< 64 KiB` spontaneous / `< 24 KiB` explicit CLI) and single-file edits stay on ordinary plain-text `read_file`.

The renderer lives directly in [`lib/px-core.mjs`](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/lib/px-core.mjs) using Node's built-in `zlib` and a `5.4 KB` SHA-256-verified 722-glyph atlas ([`assets/spleen-5x8-gray.bin.gz`](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/assets/spleen-5x8-gray.bin.gz)), with zero external proxy, zero runtime npm dependencies, and zero MCP servers.

![Core ACS Visual Context Pack vs. Native File Reading N=3 Benchmark](https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/docs/assets/visual-pack-benchmark.svg)

### Sample rendered PNG output

![Sample rendered Visual Context Pack page-001.png (1568x728, Spleen 5x8 line-numbered source code)](https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/docs/assets/visual-pack-example.png)

*Unmodified `page-001.png` (`1568x728`, `83.8 KB`) produced by `agy-context pack lib/backoff.mjs scripts/hook/task-guard.mjs lib/access-policy.mjs` (`85.6 KB` total -> 4 pages, `79.2%` est. input saved).*

### CLI examples

```bash
agy-context pack lib/ scripts/hook/ --include "**/*.mjs"         # Pack directories into PNG pages + factsheet
agy-context pack --git --exclude "**/*.test.js"                  # Pack working-tree diff + untracked text files
agy-context pack --diff main src/                                # Pack a scoped branch diff
agy-context transcript export current --visual --pre-compaction  # Pack pre-compaction sanitized timeline index
```

### Tradeoffs, controls, and scope

- **Latency and thinking tradeoff:** On short 2 to 5 turn tasks, decoding dense `5x8` pixels adds one packing turn, raises thinking tokens (`+101.4%`, total output `+92.8%`), and runs `1.98x` slower (`467.1 s` vs. `236.0 s`) while cutting fresh input `-51.9%`, average peak context `-53.2%`, and estimated net billable tokens `-27.9%` at `1 : 0.1 : 5` (`-18.6%` at `1 : 0.1 : 8`). *Billable legend: `1 : 0.1 : 5` weights `non_cache + 0.1 * cache_read + 5 * output`, reported in fresh-input equivalents (`eq`).*
- **Supported Tier-1 vision models & heavy sessions:** `PreToolUse` auto-injects `--model` from the active session (falling back to trailing `transcript.jsonl`) and fails closed when unknown in active sessions (standalone terminals default to `gemini-4`). Supported profiles cover Gemini 4 (Argon, Neon, Carbon, Pro, Flash), Gemini Helium, Gemini 3.6 to 3.8 Flash, `Orchestrator` (`gemini-pro-orchestrator`), Claude Opus 5.6 (spaced), and Claude Fable 5/5.1/5.2; weaker models (`claude-sonnet-5-5`, `claude-haiku-*`, `gpt-*`) stay on plain text unless `--force` is passed. Above `150k` context tokens, run packing inside a short-lived `research` subagent so image tiles stay in the subagent's disposable context instead of remaining pinned across every subsequent main-session turn. Benchmark results below are measured on JS/TS workloads with `gemini-4-neon-high`.
- **Mode switch & cache cleanup:** Persist a default across Antigravity Desktop, IDE, and CLI from your terminal with `agy-context pack --set-mode <auto|manual|off>` (or `npx --package=agy-context-saver@latest agy-context pack --set-mode <auto|manual|off>`, saved in `<stateDir>/px-config.json`), or override per shell with `AGY_PX_MODE=auto|manual|off`. `auto` (default) enables `>= 64 KiB` auto-pack, `>= 24 KiB` CLI packing, and `>= 12 KiB` visual transcript export; `manual` disables auto-pack and asks for confirmation (`force_ask`) before running CLI `pack` or `transcript export --visual` in chat; `off` hard-denies visual packing inside `PreToolUse` with no `--force` bypass. Managed packs write to `~/.gemini/antigravity/brain/<conversation-id>/scratch/px/` during active sessions (or `~/.gemini/cache/agy-context-px/` in standalone terminals), auto-prune past 20 packs or 24 hours, and sentinel-verified pack folders are cleaned up by `agy-context uninstall` without touching user files.

<details>
<summary><strong>Visual Context Pack N=3 benchmark methodology and full tables (18 runs)</strong></summary>

We ran 3 matched multi-file workloads (`162 KB` to `265 KB`, 5 to 8 real repository files each) for `N=3` iterations in alternating order on `gemini-4-neon-high` (`9` ACS vs. `9` plugin-isolated native runs via `agy plugin disable/enable agy-context-saver` with `agy-context` removed from `PATH`, headless, `0` prompt hints; iteration 2 flipped run order across all 3 workloads). The ACS arm discovered and invoked `agy-context pack` spontaneously on **9/9** runs (`0/9` on native), including reading the single edited file as verbatim text alongside packed PNGs for the 4 context files in the feature-edit workload. A Turn-1 flip probe on the same model measured the always-loaded footprint of `rules/AGENTS.md` (`3,394 B`) plus skill metadata at **`+1,257` initial input tokens** (`17,193` ACS vs. `15,936` native, `0` MCP schemas).

| Metric (pooled across 9 ACS vs. 9 Native runs) | Native Antigravity | Core ACS Visual Pack | Pooled Delta (wins) | `N=3` Suite Median‡ |
| :--- | ---: | ---: | :--- | :--- |
| Non-cache fresh input tokens | `752,698` | `361,995` | **`-51.9%`** (`2.08x` fewer, `9/9`) | `116,941` vs. `237,293` (**`-50.7%`**) |
| Cache-read tokens | `863,214` | `784,769` | **`-9.1%`** (`7/9`) | `260,895` vs. `302,901` (**`-13.9%`**) |
| Combined input + cache tokens | `1,615,912` | `1,146,764` | **`-29.0%`** (`1.41x` fewer, `9/9`) | `377,836` vs. `533,223` (**`-29.1%`**) |
| Average peak context occupancy | `76,262` | `35,692` | **`-53.2%`** (`2.14x` smaller, `9/9`) | `35,193` vs. `75,409` (**`-53.3%`**) |
| Output tokens (total / thinking / non-thinking) | `27,211` / `18,396` / `8,815` | `52,469` / `37,045` / `15,424` | `+92.8%` / `+101.4%` / `+75.0%` (`0/9`) | `17,418` vs. `8,966` (`+94.3%`) |
| Est. net billable (`1 : 0.1 : 5`) | `975,074` eq | `702,817` eq | **`-27.9%`** (`9/9`) | `230,121` vs. `315,886` (**`-27.2%`**) |
| Est. net billable (`1 : 0.1 : 8`) | `1,056,707` eq | `860,224` eq | **`-18.6%`** (`8/9`) | `284,784` vs. `344,203` (**`-17.3%`**) |
| Automated rubric score | `99 / 99` | `99 / 99` | Parity (`100%`) | `33/33` across every run |
| Tool turns / End-to-end duration | `21` / `236.0 s` | `36` / `467.1 s` | `+15` turns / `1.98x` slower | `12` / `158.3 s` vs. `7` / `80.2 s` |

*‡Each row in the `N=3` Suite Median column reports its own independent median across the three iterations, so additive rows do not necessarily sum to the independent median of their combined row.*

**Per-workload `N=3` median scaling:**
- **Workload 1 (6-file security & governance audit, `167` to `169 KB`, `42/42` rubric):** `-45.6%` fresh input (`36,836` vs. `67,691`), `-49.3%` peak context (`34,285` vs. `67,690`), `-17.4%` est. net billable at `1 : 0.1 : 5`.
- **Workload 2 (5-file comprehension + edit & verify, `162` to `163 KB`, `15/15` rubric):** `-42.5%` fresh input (`39,871` vs. `69,358`), `-39.1%` peak context (`35,632` vs. `58,481`), `-18.7%` est. net billable at `1 : 0.1 : 5`.
- **Workload 3 (8-file cross-module limits trace, `245` to `265 KB`, `42/42` rubric):** `-61.5%` fresh input (`38,486` vs. `100,027`), `-64.1%` peak context (`35,939` vs. `100,026`), `-40.1%` est. net billable at `1 : 0.1 : 5` (`-31.9%` at `1 : 0.1 : 8`).

Full tables and open multi-language/boundary benchmarks live in [Context savings and benchmarks](https://paragon-ux.github.io/Agy-Context-Saver/context-savings/).

</details>

---

## 3. ACS-Transcript: companion local history, recall & child access

Shipped alongside Core ACS behind a standalone zero-dependency boundary (`lib/transcript-core.mjs`), **ACS-Transcript** (`agy-context transcript`) indexes Antigravity's local JSONL conversation logs across Desktop, IDE, and CLI sessions without dumping raw files into context. Six commands (`read`, `list`, `health`, `query`, `step`, `export`) run standalone in any terminal even if the hook is paused; in-session `analyze` (`jq` filtering) and child `access` policy enforcement run through the active Core ACS hook.

On a `~1.4 MB` (`18,765`-line) Antigravity log pair with the same reasoning model, ACS-Transcript ran the forensic tool phase **7.06x faster** (`47 s` vs. `332 s` before final report write; `N=1` final run, prior `N=3` median `78 s` / `4.26x`), finished in **85% fewer turns** (`6` tool / `7` total vs. `47`), delivered **65% less output** (`131.3 KB` vs. `372.9 KB`), and triggered **0 vs. 25 stdout spillovers** above Antigravity's `~10 KB` inline cutoff.

![Agy-Context-Saver Transcript CLI benchmark vs. native Antigravity](https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/docs/assets/transcript-cli-benchmark.svg)

<details>
<summary><strong>Matched 4-workload transcript benchmark (provider tokens, cache & causal math)</strong></summary>

We ran 4 matched transcript workloads in alternating order on the same model (`4` ACS vs. `4` plugin-isolated native runs, `N=1` per pair, headless). Both arms passed `4/4` blinded factual checks, and ACS recovered verified details that native missed on 3 of 4 workloads:

| Metric | Native Antigravity | With Agy-Context-Saver | Delta |
| :--- | ---: | ---: | :--- |
| Non-cache input tokens | `909,024` | `464,998` | **`-48.8%`** |
| Cache-read tokens (re-sent prefix) | `13,153,893` | `2,074,916` | **`-84.2%`** |
| Combined input + cache (prefill volume) | `14,062,917` | `2,539,914` | **`-81.9%` (`5.54x` fewer)** |
| Output tokens (total / non-thinking) | `154,956` / `72,771` | `112,906` / `33,417` | **`-27.1%` / `-54.1%`** |
| Tool turns / stdout spillovers (`> ~10 KB`) | `123` / `54` | `35` / `0` | **`-71.5%` turns, `0` spills** |
| End-to-end duration | `899.9 s` | `566.6 s` | **`1.59x` faster** (`-37.0%`) |

- Because every turn re-sends the growing prefix from cache, batching structured lookups (`4.31` vs. `1.41` tools/turn, `0.28x` turns) while capping inline responses at `<= 9.2 KB` (`0.51x` accumulated input) compounds directly into the `-84.2%` cache-read drop (`~0.28 x ~0.51 ≈ 0.15`).
- Model thinking tokens stayed flat (`79.5k` vs. `82.2k`, `-3.3%`), while non-thinking output dropped `-54.1%` by eliminating 88 extra native turns spent writing ad-hoc Python and shell parsers for raw JSONL and SQLite logs.
- Fixed prompt footprint stays at `0` MCP tool schemas (`+1,228` to `+1,257` measured Turn-1 input tokens for `rules/AGENTS.md` + skill metadata). Short, clean 4-turn edits over small files do not pay back that upfront cost immediately; Core ACS targets multi-turn sessions, noisy builds, bulk multi-file reads, and async waits.

Full 5-workload suite and methodology: [Context savings and benchmarks](https://paragon-ux.github.io/Agy-Context-Saver/context-savings/).

</details>

---

## Documentation, related projects & attribution

### Full documentation

- [Core ACS](https://paragon-ux.github.io/Agy-Context-Saver/core-acs/): Live-session guardrails, Visual Context Pack, RTK routing, file bounds, timers, and child access controls.
- [Context savings and benchmarks](https://paragon-ux.github.io/Agy-Context-Saver/context-savings/): `N=3` Visual Pack tables, transcript token/cache tables, causal math, RTK 1.1.0 smoke runs, and methodology.
- [ACS-Transcript](https://paragon-ux.github.io/Agy-Context-Saver/transcript/): Local transcript engine covering all 8 commands, log tracing, telemetry, chat vs. terminal modes, and exports.
- [Installation and setup](https://paragon-ux.github.io/Agy-Context-Saver/installation/): Prerequisites, every path setup modifies, PATH setup, and rollback.
- [Documentation index](https://paragon-ux.github.io/Agy-Context-Saver/): Architecture, RTK support matrix, full CLI reference, publishing, and roadmap.

### Related projects

Standalone Antigravity plugins that work alone or together (ACS adds the global hook, RTK, Visual Context Pack, and local transcript/access layer underneath any session):

- [Agy-Orchestrator](https://github.com/paragon-ux/Agy-Orchestrator) ([docs](https://paragon-ux.github.io/Agy-Orchestrator/)): Pure skill (`0` hooks, `0` MCP) for single-coordinator coupled coding, live browser checks, and linear cold-context review via `/orchestrate`.
- [Agy-Squad](https://github.com/paragon-ux/Agy-Squad) ([docs](https://paragon-ux.github.io/Agy-Squad/)): Governed `/swarm` boards, `invoke_subagent` cohorts, turnkey review skills (`/pr-review`, `/full-review`, `/day-one-review`), and SHA-256 + transcript-audited evidence bundles.

### License & attribution

Source code in this repository is licensed under the MIT License (Copyright (c) 2026 paragon-ux). The package distributes bundled bitmap font glyphs under the compound SPDX expression `MIT AND BSD-2-Clause AND (OFL-1.1 OR GPL-2.0-or-later WITH Font-exception-2.0)`.

Visual Context Pack (`lib/px-core.mjs` and `assets/spleen-5x8-gray.bin.gz`) derives its Spleen 5x8 visual rendering pipeline from [`teamchong/pxpipe`](https://github.com/teamchong/pxpipe) (and `claude-image-proxy` contributors, [MIT License](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/assets/PXPIPE_LICENSE.txt)), bundling ASCII glyphs from Frederic Cambus's Spleen bitmap font ([BSD-2-Clause License](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/assets/SPLEEN_LICENSE.txt)) and Unicode fallback glyphs from GNU Unifont 16.0.04 ([OFL-1.1 or GPL-2.0-or-later with Font Exception](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/assets/UNIFONT_LICENSE.txt)). Commercial and corporate users may elect SIL Open Font License 1.1 (`OFL-1.1`) for the bundled Unifont fallback glyphs. Maintainers can reproduce and verify the pinned atlas checksums from source with `node scripts/build-px-atlas.mjs --verify`.
