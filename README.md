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

<p align="center"><strong>English</strong> &middot; <a href="https://github.com/paragon-ux/Agy-Context-Saver/blob/main/README.zh-CN.md">简体中文</a> &middot; <a href="https://github.com/paragon-ux/Agy-Context-Saver/blob/main/README.zh-TW.md">繁體中文</a> &middot; <a href="#quick-start">Quick Start</a> &middot; <a href="#2-visual-context-pack-proxy-free-pxpipe-style-png-reads-for-gemini-4">Visual Context Pack</a> &middot; <a href="#3-acs-transcript-local-conversation-search-and-recall">ACS-Transcript</a> &middot; <a href="https://paragon-ux.github.io/Agy-Context-Saver/paper/">Research Paper</a> &middot; <a href="https://paragon-ux.github.io/Agy-Context-Saver/">Docs</a> &middot; <a href="https://github.com/paragon-ux/Agy-Context-Saver/blob/main/CHANGELOG.md">Changelog</a></p>

**Agy-Context-Saver** keeps long Google Antigravity sessions (Desktop, IDE, and `agy` CLI) lean without running an MCP server or proxying API traffic. One local `PreToolUse` hook trims noisy build and test logs through [RTK](https://github.com/rtk-ai/rtk), packs large multi-file code reads into line-numbered PNG pages (**Visual Context Pack**), stops polling loops, guards critical files, and searches local conversation history (**ACS-Transcript**).

| Bulk Read Fresh Input | Peak Context Window | Transcript Prefill Volume | Footprint &amp; Setup |
| :---: | :---: | :---: | :---: |
| **`-51.9%`**<br><sub>`-61.5%` on 8-file packs &middot; `99/99` rubric</sub> | **`-53.2%`**<br><sub>`2.14x` smaller peak &middot; `N=3` (18 runs)</sub> | **`-81.9%`**<br><sub>`7.06x` faster audit &middot; `0` log spills</sub> | **`0` MCP**<br><sub>`0` runtime deps &middot; `0` proxy or patching</sub> |

![Agy-Context-Saver Architecture: Core ACS, Visual Context Pack, and ACS-Transcript](https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/docs/assets/architecture-overview.svg)

---

## Quick Start

Requires **Node.js 22+** and Google Antigravity Desktop / IDE 2.0+ or `agy` CLI on Linux, macOS, or Windows (tested on `agy` 1.6.1 to 1.6.7).

```bash
npx --package=agy-context-saver@latest agy-context setup
npx --package=agy-context-saver@latest agy-context status
```

> [!TIP]
> Run `agy-context setup` (not `agy plugin install` alone) to register the global hook, terminal wrapper commands, and a SHA-256-verified RTK (`>= 1.1.0`) binary, then reload Antigravity. Full file audit: [What setup changes on your machine](https://paragon-ux.github.io/Agy-Context-Saver/installation/#what-setup-changes-on-your-machine).

### Pause or uninstall

To pause the live hook in Desktop / IDE, disable `agy-context-saver` under **Customizations -> Plugins**; from a terminal:

```bash
# Pause live hook (standalone CLI commands stay active; resume with: agy plugin enable agy-context-saver)
agy plugin disable agy-context-saver

# Remove hooks, wrapper commands, cached Visual Pack images, and registration (--restore-backups restores prior hooks)
npx --package=agy-context-saver@latest agy-context uninstall
```

Uninstall leaves other plugins, third-party MCP servers, your own files in `scratch/`, and pre-existing user RTK installs untouched. Reload Antigravity after uninstalling.

### What you type & what your agent sees

- **What you type:** Nothing new in daily chat. Ask questions, inspect code, and run tests normally; when you ask about earlier work ("what command failed before compaction?", "export this session as Markdown"), the agent runs `agy-context transcript` automatically. Six transcript commands (`read`, `list`, `health`, `query`, `step`, `export`) and `agy-context pack` also run directly in any terminal.
- **What your agent sees:** Always-loaded `rules/AGENTS.md` (`3.5 KB`), 11 on-demand reference pages (5 Core ACS, 6 ACS-Transcript), and short hints when a read or polling loop crosses a limit. For transcripts, it receives compact summaries with step/line pointers, catches failures that return exit code 0, and surfaces token/compaction stats instead of dumping raw JSONL.

---

## 1. Core ACS: live-session guardrails

Core ACS governs top-level sessions, direct subagents, and `/swarm` workers through one global `PreToolUse` hook while keeping Antigravity's native shell, file, and task tools intact (`0` idle MCP tool definitions).

| Context waste | How Core ACS stops it |
| :--- | :--- |
| **Noisy build, test &amp; `git` output** | Routes verbose runners (`pytest`, `vitest`, `jest`, `tsc`, `eslint`, `ruff`, `cargo`, `go`, package installs, `docker`, `kubectl`, `git status/push/pull/fetch`) through [RTK](https://github.com/rtk-ai/rtk), cutting local sample test runs by `60%` to `96%`. Precision search/diff tools (`rg`, `grep`, `find`, `git diff/show/log`), pipes, and `--json`/`--porcelain` flags pass through untouched (`AGY_RTK_MODE=off` bypasses RTK). |
| **Oversized &amp; multi-file reads** | Opens workspace files up to `800` lines / `45 KiB` in one read and slices larger files. Intercepts `read_many_files` so large multi-file code batches (`>= 64 KiB`) auto-pack into Visual Context Pack images on supported vision models, or fall back to bounded text reads. |
| **Repeated polling loops** | Enforces longer waits (`30 s` up to `10 min`) between repeated background-task status checks (and `30 s`, then `180 s` to `10 min` for direct subagents), blocks reading raw `RUNNING` logs, and prompts for confirmation after five premature checks. |
| **Accidental config &amp; DB edits** | Blocks writes to hook files, state files, `hooks.json`, and conversation databases, and prompts before modifying `benchmarks/` or `scoring/` (`AGY_DISABLE_BENCHMARK_GUARD=1` skips the prompt). Top-level sessions can still run read-only SQLite checks (`mode=ro`) when JSONL logs lack host records such as HTTP 429s, rewritten args, or earlier conversation branch history. |
| **Unscoped subagent history access** | Lets parent sessions set child transcript rules (`open`, `allowlist`, `self-only`, or `deny`) on subagents and `/swarm` workers and inspect all child runs in one command (`agy-context transcript health --parent`). Also underpins [Agy-Squad](https://github.com/paragon-ux/Agy-Squad) and [Agy-Orchestrator](https://github.com/paragon-ux/Agy-Orchestrator). |

### How ACS compares

| Nearby tool | How ACS differs |
| :--- | :--- |
| **Standalone RTK** | ACS uses RTK for terminal log compression, then adds file-read limits, Visual Context Pack, polling backoff, protected edits, and local transcript search/access controls in one hook. |
| **MCP context servers** *(e.g. `context-mode`)* | MCP servers run a background process and inject tool schemas on every turn. ACS uses `0` MCP servers and keeps Antigravity's native `read_file` and `run_command` tools. |
| **`pxpipe`** | `pxpipe` intercepts API requests through a local HTTP proxy. ACS renders Spleen 5x8 (7x11-spaced) PNGs locally in Node.js (`lib/px-core.mjs`) and loads them with native `read_file`, without touching API traffic or OAuth tokens. |

<details>
<summary><strong>Compare default Antigravity vs. Core ACS guardrails (visual overview)</strong></summary>

![Default Antigravity session vs. Antigravity with Agy-Context-Saver](https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/docs/assets/default-vs-context-saver.svg)

</details>

---

## 2. Visual Context Pack (proxy-free, pxpipe-style PNG reads for Gemini 4)

Reading 5 to 8 large files as raw text fills a context window quickly, while outline-only code summaries drop implementation bodies and lead agents to duplicate helpers. **Visual Context Pack** (`agy-context pack`) renders full line-numbered source files into compact PNG pages alongside an exact text factsheet, taking advantage of vision models billing images by pixel dimensions instead of character count. Across the `N=3` real-repository benchmark, it cut fresh input tokens by **`51.9%`**; in the `v3.1.0` `7x11` density ablation, it reduced weighted billable cost by **`24.3%` to `30.5%`** while running **`1.14x` to `1.28x` faster**.

| Capability | How it works |
| :--- | :--- |
| **Full code + exact factsheet** | Renders lossless `<= 1568x728` PNG pages using `lib/px-core.mjs` and the bundled Spleen `5x8` bitmap font (`7x11` spacing, `222` cols, token- and line-boundary-aware wrapping, `20`-page default cap on Gemini). Pairs the pages with a verbatim factsheet of regexes, constants, `<`/`<=` loop bounds, Rust symbols, Unicode strings, and token/URL literals so exact values never rely on tiny pixels alone. |
| **Language-aware &amp; secret-filtered** | Switches to 3-column indentation-safe layouts for Python, YAML, Makefile, Haskell, and Nim (2 columns for `git diff`), respects `.gitignore`, and skips common secret paths (`.env*`, `*.tfvars*`, `*.tfstate*`, `*.pem`, `*.key`, SSH keys, `secrets/`, `credentials/`, `private-keys/`). |
| **Native reads, text before edit** | Loads all PNG pages in one parallel native `read_file` turn, keeps small files (`< 64 KiB` auto / `< 24 KiB` CLI) on plain text, and uses narrow verbatim text slices (`<= 60` lines) before calling `edit_file`, quoting exact syntax, or verifying comments and literals not covered by the factsheet. |
| **Zero external infrastructure** | Pure Node.js `zlib` rendering with zero HTTP proxy, zero runtime npm dependencies, and zero MCP servers. |

![Visual Context Pack cross-model density ablation: accuracy and billable cost across 5 models](https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/docs/assets/visual-pack-density-ablation.svg)

### Sample rendered PNG output

![Sample historical Visual Context Pack page-001.png (1568x728, Spleen 5x8 line-numbered source code)](https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/docs/assets/visual-pack-example.png)

*Historical unmodified `5x8` capture `page-001.png` (`1568x728`, `83.8 KB`) from `agy-context pack lib/backoff.mjs scripts/hook/task-guard.mjs lib/access-policy.mjs` (`85.6 KB` total -> 4 pages, `79.2%` est. input saved).*

### CLI examples

```bash
agy-context pack lib/ scripts/hook/ --include "**/*.mjs"         # Pack directories into PNG pages + factsheet
agy-context pack --git --exclude "**/*.test.js"                  # Pack working-tree diff + untracked text files
agy-context pack --diff main src/                                # Pack a scoped branch diff
agy-context transcript export current --visual --pre-compaction  # Pack pre-compaction sanitized timeline index
```

### Speed, accuracy & controls

- **Faster than native once packed (`v3.1.0` `7x11` density ablation, 37 runs across 5 models):** Widening cell spacing from `6x9` (`8` pages) to `7x11` (`12` pages, boundary-aware wrap) removes the pixel-squinting penalty from retired `v3.0` `6x9` (`+101.4%` thinking and `1.98x` duration on real repos; `2.02x` slower on stress tests). On a `123.9 KB` (`3,918`-line) 7-file JS + Rust benchmark across four Gemini 4 models and Claude Opus 5.5 High, `7x11` hit **`12/12` (`100%`)** perfect `25/25` scores on Gemini 4 (up from `0/12` at `6x9`), cut Gemini 4 thinking tokens `15.9%` (visual-only) to `31.6%` (with `<= 60`-line slices) below native text, lowered pooled weighted billable cost by **`24.3%`** to **`30.5%`** (`1 : 0.1 : 5` fresh:cache:output), and ran **`1.14x` to `1.28x` faster** than native.
- **When to skip packing:** Local PNG rendering takes `< 0.5 s`, so the only overhead on short uncached tasks is one extra shell turn for `agy-context pack`; keep small or 1-turn lookups on plain text (`< 64 KiB` auto / `< 24 KiB` CLI). Read Section 5 of the [research paper](https://paragon-ux.github.io/Agy-Context-Saver/paper/) ([PDF](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/paper/main.pdf)) for the formal billable cost model and Inverse Density-to-Cost Law, or open the primary [Visual Pack density ablation](https://paragon-ux.github.io/Agy-Context-Saver/visual-pack-benchmark/) tables and reproduction script.
- **Model safety & long sessions:** Active sessions auto-detect the running model and stay on plain text when the model is unknown or outside the supported Gemini 4 family unless `--force` is passed. Above `150k` context tokens, pack inside a short-lived `research` subagent so image pages stay out of your main chat history.
- **Mode switch (`auto` | `manual` | `off`):** Persist a default across Desktop, IDE, and CLI with `agy-context pack --set-mode <auto|manual|off>` (or override per shell via `AGY_PX_MODE`). `manual` disables auto-pack and asks before packing in chat; `off` disables visual packing completely inside sessions.

<details>
<summary><strong>Supported models, mode details, cache cleanup &amp; billing math</strong></summary>

- **Supported vision models (Gemini 4 family):** `PreToolUse` auto-injects `--model` from the active session (falling back to trailing `transcript.jsonl`, or `gemini-4` in standalone terminals). Supported models cover Gemini 4 (Argon, Neon, Carbon, Hydrogen, Pro, Flash), Gemini Helium, and `Orchestrator` (`gemini-pro-orchestrator`, `Orchestrator (Neon|Carbon)`); non-Gemini-4 models (including Claude, Gemini 3.x, and GPT) and `lite` variants stay on plain text unless `--force` is passed. The 37-run density ablation below spans JS + Rust across four Gemini 4 models and Claude Opus 5.5 High; the `N=3` real-repo benchmark below ran on JS/TS with `gemini-4-neon-high`.
- **Factsheet & image loading:** Each pack emits verbatim `[REGEXES]`, `[CONSTANTS]`, `[LOOP_BOUNDS]`, `[SYMBOLS]`, `[UNICODE_VERBATIM]`, and `[TOKENS]` sections, rendered from a `5.4 KB` SHA-256-verified 722-glyph atlas (`assets/spleen-5x8-gray.bin.gz`), and read at `MediaResolution: "high"`.
- **Mode thresholds & storage:** `agy-context pack --set-mode <auto|manual|off>` (or `npx --package=agy-context-saver@latest agy-context pack --set-mode <auto|manual|off>`) writes `<stateDir>/px-config.json`. `auto` (default) enables `>= 64 KiB` auto-pack, `>= 24 KiB` CLI packing, and `>= 12 KiB` visual transcript export; `manual` prompts for confirmation before running CLI `pack` or `transcript export --visual` in chat; `off` hard-denies visual packing in `PreToolUse` with no `--force` bypass. Managed packs write to `~/.gemini/antigravity/brain/<conversation-id>/scratch/px/` in sessions (or `~/.gemini/cache/agy-context-px/` in standalone terminals), auto-prune past 20 packs or 24 hours, and `agy-context uninstall` removes only pack folders created by ACS.
- **Billable equivalent legend:** `1 : 0.1 : 5` weights `non_cache + 0.1 * cache_read + 5 * output`, reported in fresh-input equivalents (`eq`); `1 : 0.1 : 8` weights output at `8x` (`-20.6%` pure / `-28.8%` calibrated on the `v3.1.0` `7x11` ablation; `-18.6%` on the `v3.0` `N=3` real-repo suite).

</details>

<details>
<summary><strong>Cross-model 6x9 vs. 7x11 density ablation pooled table (37 runs, 5 models)</strong></summary>

| Arm (`Iter 1`, pooled across all 5 models) | Exact `25/25` | Total score | Billable (`1 : 0.1 : 5`) | Delta vs. Native | Avg peak context | Total duration |
| :--- | :---: | :---: | ---: | :---: | ---: | ---: |
| **`native`** (plain text, `7` files) | `5/5` | `125/125` | `938,668` | baseline | `68,317` | `625.4 s` |
| **`v30_6x9_blind`** (`6x9`, `8` pg, blind wrap) | `0/5` | `74/125` | `1,351,907` | `+44.0%` | `33,852` (`-50.4%`) | `1,265.6 s` (`0.49x`) |
| **`p1_6x9_smart`** (`6x9`, `8` pg, boundary wrap) | `0/5` | `95/125` | `867,615` | `-7.6%` | `37,851` (`-44.6%`) | `687.5 s` (`0.91x`) |
| **`v31_7x11_pure`** (`7x11`, `12` pg, zero reads) | `4/5` (`4/4` Gemini 4) | `124/125` | `710,739` | **`-24.3%`** | `39,153` (`-42.7%`) | `548.6 s` (**`1.14x`**) |
| **`v31_7x11_cal`** (`7x11`, `12` pg + `<= 60`L slices) | **`5/5`** | **`125/125`** | **`652,412`** | **`-30.5%`** | `44,299` (`-35.2%`) | **`488.9 s`** (**`1.28x`**) |

Full per-model tables, `N=3` flagship variance bounds (`gemini-4-neon-high` and `gemini-4-carbon-high`), retry notes, and CLI reproduction commands live in [Visual Pack density ablation](https://paragon-ux.github.io/Agy-Context-Saver/visual-pack-benchmark/).

</details>

<details>
<summary><strong>Real-repository N=3 benchmark methodology and full tables (18 runs, retired v3.0 6x9 layout)</strong></summary>

![Core ACS Visual Context Pack vs. Native File Reading N=3 Benchmark (retired v3.0 6x9 layout)](https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/docs/assets/visual-pack-benchmark.svg)

We ran 3 matched multi-file workloads (`162 KB` to `265 KB`, 5 to 8 real repository files each) for `N=3` iterations in alternating order on `gemini-4-neon-high`, flipping run order across all 3 workloads in iteration 2. Each pair compared `9` ACS runs against `9` plugin-isolated native runs (`agy plugin disable/enable agy-context-saver`, `agy-context` removed from `PATH`, headless, `0` prompt hints). The ACS arm discovered and invoked `agy-context pack` on **9/9** runs (`0/9` on native), including reading the single edited file as verbatim text alongside packed PNGs for the 4 context files in the feature-edit workload. A Turn-1 flip probe on the same model measured the always-loaded footprint of `rules/AGENTS.md` (`3,394 B`) plus skill metadata at **`+1,257` initial input tokens** (`17,193` ACS vs. `15,936` native, `0` MCP schemas).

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

## 3. ACS-Transcript: local conversation search and recall

Built on a zero-dependency local engine (`lib/transcript-core.mjs`), **ACS-Transcript** (`agy-context transcript`) searches and inspects Antigravity's local JSONL conversation logs across Desktop, IDE, and CLI without dumping raw files into context. Six commands (`read`, `list`, `health`, `query`, `step`, `export`) work directly in any terminal even when the hook is paused; in-session `analyze` (`jq` filtering) and child `access` policies run through Core ACS.

On a `~1.4 MB` (`18,765`-line) Antigravity log pair, ACS-Transcript ran the audit tool phase **`7.06x` faster** (`47 s` vs. `332 s`; prior `N=3` median `78 s` / `4.26x`) in **`85%` fewer turns** (`6` tool / `7` total vs. `47`). It also returned **`65%` less output** (`131.3 KB` vs. `372.9 KB`) and triggered **`0` vs. `25`** saved-log spills above Antigravity's `~10 KB` inline cutoff. Read Section 4 of the [research paper](https://paragon-ux.github.io/Agy-Context-Saver/paper/) ([PDF](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/paper/main.pdf)) for the triangular prefix compounding model, 5-workload provider token analysis, and 9-iteration audit progression.

![Agy-Context-Saver Transcript CLI benchmark vs. native Antigravity](https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/docs/assets/transcript-cli-benchmark.svg)

<details>
<summary><strong>Matched 4-workload transcript benchmark (provider tokens, cache &amp; causal math)</strong></summary>

We ran 4 matched transcript workloads in alternating order on the same model (`4` ACS vs. `4` plugin-isolated native runs, `N=1` per pair, headless). Both arms passed `4/4` blinded factual checks, and ACS recovered verified details that native missed on 3 of 4 workloads:

| Metric | Native Antigravity | With Agy-Context-Saver | Delta |
| :--- | ---: | ---: | :--- |
| Non-cache input tokens | `909,024` | `464,998` | **`-48.8%`** |
| Cache-read tokens (re-sent prefix) | `13,153,893` | `2,074,916` | **`-84.2%`** |
| Combined input + cache (prefill volume) | `14,062,917` | `2,539,914` | **`-81.9%` (`5.54x` fewer)** |
| Output tokens (total / non-thinking) | `154,956` / `72,771` | `112,906` / `33,417` | **`-27.1%` / `-54.1%`** |
| Tool turns / saved-log spills (`> ~10 KB`) | `123` / `54` | `35` / `0` | **`-71.5%` turns, `0` spills** |
| End-to-end duration | `899.9 s` | `566.6 s` | **`1.59x` faster** (`-37.0%`) |

- Because every turn re-sends the growing prefix from cache, batching structured lookups (`4.31` vs. `1.41` tools/turn, `0.28x` turns) while capping inline responses at `<= 9.2 KB` (`0.51x` accumulated input) compounds directly into the `84.2%` cache-read drop (`~0.28 x ~0.51 ≈ 0.15`).
- Model thinking tokens stayed flat (`79.5k` vs. `82.2k`, `-3.3%`), while non-thinking output dropped `54.1%` by eliminating 88 extra native turns spent writing ad-hoc Python and shell parsers for raw JSONL and SQLite logs.
- Fixed prompt footprint stays at `0` MCP tool schemas (`+1,228` to `+1,257` measured Turn-1 input tokens for `rules/AGENTS.md` + skill metadata). Short, clean 4-turn edits over small files do not pay back that upfront cost immediately; Core ACS targets multi-turn sessions, noisy builds, bulk multi-file reads, and async waits.

Full 5-workload suite and methodology: [Context savings and benchmarks](https://paragon-ux.github.io/Agy-Context-Saver/context-savings/).

</details>

---

## Documentation

### Research paper

*Breaking Prefix Compounding and Visual Squinting in Coding Agents: Structured Local Transcript Retrieval and Legibility-Calibrated Bitmap Packing* (paragon-ux, Agy-Context-Saver `v3.1.0`, January 2027) consolidates the ACS-Transcript prefix-compounding study and the 37-run Visual Context Pack density ablation with 26 verified references and reproducible evaluation artifacts.

- [Read the web paper](https://paragon-ux.github.io/Agy-Context-Saver/paper/) or [download the compiled LaTeX PDF](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/paper/main.pdf) (`10` pages, single-column preprint)
- [LaTeX source and BibTeX](https://github.com/paragon-ux/Agy-Context-Saver/tree/main/paper) · [37-run raw JSONL dataset](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/paper/data/visual-pack-ablation-37runs.jsonl) · [Reproduction harness](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/scripts/bench-visual-pack.mjs)

### Guides & references

- [Core ACS](https://paragon-ux.github.io/Agy-Context-Saver/core-acs/): live-session guardrails, Visual Context Pack, RTK routing, file bounds, timers, and child access controls.
- [Context savings and benchmarks](https://paragon-ux.github.io/Agy-Context-Saver/context-savings/): `N=3` Visual Pack tables, transcript token/cache tables, causal math, RTK 1.1.0 sample runs, and methodology.
- [Visual Pack density ablation](https://paragon-ux.github.io/Agy-Context-Saver/visual-pack-benchmark/): 37-run cross-model `6x9` vs. `7x11` benchmark across Gemini 4 and Claude Opus 5.5 High, with reproducible CLI harness.
- [ACS-Transcript](https://paragon-ux.github.io/Agy-Context-Saver/transcript/): local transcript engine covering all 8 commands, log tracing, telemetry, chat vs. terminal modes, and exports.
- [Installation and setup](https://paragon-ux.github.io/Agy-Context-Saver/installation/): prerequisites, every path setup modifies, PATH setup, and rollback.
- [Documentation index](https://paragon-ux.github.io/Agy-Context-Saver/): architecture, RTK support matrix, full CLI reference, publishing, and roadmap.

### Related projects

Standalone Antigravity plugins that work alone or together (ACS adds the global hook, RTK, Visual Context Pack, and local transcript/access layer underneath any session):

- [Agy-Orchestrator](https://github.com/paragon-ux/Agy-Orchestrator) ([docs](https://paragon-ux.github.io/Agy-Orchestrator/)): pure skill (`0` hooks, `0` MCP) for single-coordinator coupled coding, live browser checks, and fresh-context read-only review via `/orchestrate`.
- [Agy-Squad](https://github.com/paragon-ux/Agy-Squad) ([docs](https://paragon-ux.github.io/Agy-Squad/)): governed `/swarm` boards, subagent review groups, turnkey review commands (`/pr-review`, `/full-review`, `/day-one-review`), and SHA-256 + transcript-audited evidence bundles.

## Citation

If you cite the paper, benchmarks, or Agy-Context-Saver in research or engineering reports, use [`CITATION.cff`](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/CITATION.cff) or the BibTeX entry below:

```bibtex
@misc{paragonux2027acs,
  title        = {Breaking Prefix Compounding and Visual Squinting in Coding Agents: Structured Local Transcript Retrieval and Legibility-Calibrated Bitmap Packing},
  author       = {{paragon-ux}},
  year         = {2027},
  month        = jan,
  howpublished = {Agy-Context-Saver v3.1.0 Technical Report},
  url          = {https://paragon-ux.github.io/Agy-Context-Saver/paper/}
}
```

## Credits

Agy-Context-Saver builds directly on open-source tools and bitmap font work from these projects:

- **[RTK (Rust Token Killer)](https://github.com/rtk-ai/rtk)** by RTK AI Labs: powers Core ACS's terminal output compression for builds, test runners, and `git` commands (`agy-context setup` provisions a SHA-256-verified binary, `>= 1.1.0`).
- **[`teamchong/pxpipe`](https://github.com/teamchong/pxpipe)** and `claude-image-proxy` contributors: built the Spleen `5x8` visual code proxy that inspired Visual Context Pack's proxy-free Node.js renderer (`lib/px-core.mjs`, [MIT License](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/assets/PXPIPE_LICENSE.txt)).
- **[Spleen](https://github.com/fcambus/spleen)** by Frederic Cambus ([BSD-2-Clause License](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/assets/SPLEEN_LICENSE.txt)) and **[GNU Unifont 16.0.04](https://unifoundry.com/unifont/)** by Roman Czyborra and Paul Hardy ([OFL-1.1 or GPL-2.0-or-later with Font Exception](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/assets/UNIFONT_LICENSE.txt)): supply the bundled ASCII and Unicode fallback glyphs in `assets/spleen-5x8-gray.bin.gz`.

## License

Source code in this repository is licensed under the [MIT License](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/LICENSE) (Copyright (c) 2026 paragon-ux). The published package distributes bundled bitmap font glyphs under the compound SPDX expression `MIT AND BSD-2-Clause AND (OFL-1.1 OR GPL-2.0-or-later WITH Font-exception-2.0)`. Commercial and corporate users may elect SIL Open Font License 1.1 (`OFL-1.1`) for the bundled Unifont fallback glyphs. Maintainers can rebuild and verify the pinned atlas checksums from source with `node scripts/build-px-atlas.mjs --verify`.
