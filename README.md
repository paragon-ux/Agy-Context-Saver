<p align="center">
  <img src="https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/assets/logo.svg" width="140" alt="Agy-Context-Saver shield crest">
</p>

<h1 align="center">Agy-Context-Saver</h1>

<p align="center"><strong>Stop leaking your context window. Recall any turn after compaction.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/agy-context-saver"><img src="https://img.shields.io/npm/v/agy-context-saver.svg" alt="npm version"></a>
  <a href="https://github.com/paragon-ux/Agy-Context-Saver/blob/main/LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT"></a>
  <a href="https://paragon-ux.github.io/Agy-Context-Saver/"><img src="https://img.shields.io/badge/docs-Zensical-purple.svg" alt="Docs"></a>
  <a href="https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/ci-matrix.yml"><img src="https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/ci-matrix.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/github-code-scanning/codeql"><img src="https://github.com/paragon-ux/Agy-Context-Saver/actions/workflows/github-code-scanning/codeql/badge.svg" alt="CodeQL"></a>
</p>

Long Google Antigravity sessions compact early because four leaks compound across turns: verbose build and test output, full-file reads on large files, status-polling doomloops during waits, and raw megabyte log dumps when checking prior turns. Every extra turn re-sends the full accumulated context window; every oversized tool output stays in context for every turn after it.

**Agy-Context-Saver** plugs all four leaks on Linux, macOS, and Windows (zero external npm dependencies) via two modules installed together: **Core ACS** (live guardrails + [RTK](https://github.com/rtk-ai/rtk)) and **ACS-Transcript** (a faster transcript engine for log tracing, token/compaction telemetry, post-compaction recall, and zero-context Markdown exports).

## What you get over native Antigravity

Matched 5-workload ABBA benchmark (routine coding + four transcript tasks; 5 ACS vs. 5 plugin-isolated native runs on the same Antigravity reasoning model, `5/5` blind-oracle pass on both, with ACS recovering verified details native missed on `4` of `5` workloads):

| Metric | Native Antigravity | With Agy-Context-Saver | Delta |
| :--- | ---: | ---: | :--- |
| Non-cache input tokens | `955,819` | `508,700` | **`-46.8%`** (`5/5` wins) |
| Cache-read tokens (re-sent context) | `13,342,479` | `2,299,601` | **`-82.8%`** (`4/5` wins) |
| Combined input + cache tokens | `14,298,298` | `2,808,301` | **`-80.4%` (`5.09x` fewer)** |
| Output tokens | `161,420` | `123,222` | **`-23.7%`** |
| Tool turns / stdout spillovers | `127` / `54` | `43` / `0` | **`-66.1%` turns, `0` spills** |
| Agent duration | `955.9 s` | `644.6 s` | **`1.48x` faster** (`-32.6%`) |

### Core ACS: live-session savings

- **RTK shell compression (`rtk 1.1.0`):** Cuts verified output bytes **`-60.4%`** (`git status`), **`-95.3%`** (`git pull`), **`-96.0%`** (passing `cargo test`), and **`-68.3%`** (failing `cargo test`, keeping panic diffs and exit `101`); `rg`, `git diff`, `ls`, pipes, and `--json` stay lossless.
- **No full-file dumps:** Caps direct reads at `<= 800` lines / `<= 45 KiB` (`read_many_files` blocked; larger files use `<= 800`-line slices). On matched routine coding, targeted slicing cut delivered bytes **`-54.0%`** (`32.4 KB` vs. `70.3 KB`) and non-cache input **`-6.6%`** (`43.7k` vs. `46.8k`) net of Turn-1 prompt cost.
- **No polling doomloops:** Stops status-check loops (which re-send the full context window on every wasted turn) using `0`-turn Pure Yield waits, `30 s -> 600 s` task-watchdog backoff, and one initial `>= 30 s` direct-subagent check-in timer before `180 s -> 450 s -> 600 s` repeat backoff.
- **Low prompt overhead:** `0` MCP tool schemas (`+1,228` measured Turn-1 input tokens for `3,394 B` `rules/AGENTS.md` + skill metadata), plus 10 on-demand local wiki pages (`<= 5 KiB` each) cutting median lookup bytes **`-53.9%`** (8/8 live probe).
- **Multi-agent supervision & isolation:** Audits a full `/swarm` or subagent cohort's active context, idle time, and errors in one `<= 9.2 KB` `health --parent` call, while `access` policies (`open`, `allowlist`, `self-only`, `deny`) and launch directives block restricted children from reading sibling logs or mutating configs mid-run.

### ACS-Transcript: a faster transcript engine

- **4 matched transcript workloads:** **`-81.9%`** combined input + cache (`5.54x` fewer tokens), **`-48.8%`** non-cache input, **`-84.2%`** cache reads, **`-71.5%`** turns, **`0` vs. `54`** spills, **`1.59x`** faster.
- **214-step audit (Iteration 9 vs. native):** **`7.06x` faster** (`47 s` vs. `332 s`), **`-85%` turns** (`7` vs. `47`), **`-65%` output** (`131.3 KB` vs. `372.9 KB`), **`0` vs. `25`** spills, **`74.4k` peak context** (`74.4k` input / `268.2k` cache-read / `26.7k` output; `-63%` peak and `-82%` combined tokens vs. Iteration 1).
- **Higher audit accuracy:** Automatically detects masked exit-0 shell failures (`2>&1 || true`) with `[prev tool: Step P#idx]` caller pointers, and pairs with Core ACS's read-only SQLite fallback (`mode=ro`) to recover database-only events (HTTP `429` quota errors, rewritten commands, pre-fork rows) while denying writes and bulk copies.

![Agy-Context-Saver Transcript CLI benchmark vs. native Antigravity](https://raw.githubusercontent.com/paragon-ux/Agy-Context-Saver/main/docs/assets/transcript-cli-benchmark.svg)

*Scope: 5-workload ABBA runs ran headless (`N=1`/pair; routine-coding single-trial cache reads were `+19.1%` over `8` vs. `4` turns while cutting bytes `-54.0%` and input `-6.6%`). Iteration 9 is a single run (prior three-run median `78 s`, `191.5 KB`). Full data: [Context savings and benchmarks](https://paragon-ux.github.io/Agy-Context-Saver/context-savings/).*

## How it compares to Native Antigravity

Large headline gains can look suspicious unless the mechanics add up. Here is why those numbers move together:

- **Why combined input + cache tokens drop `-80.4%` (`5.09x` fewer):** Context cost is multiplicative (`turns x prefix size`). Native Antigravity delivered `1,450.9 KB` across `127` tool turns (`54` stdout spillovers over `~10 KB`, `79` of `127` turns running a single tool call at `1.46` tools/turn). ACS cut delivered output in half (`722.3 KB`, `-50.2%`, `0` spills -> **`-46.8%`** non-cache input) **and** cut tool turns by two-thirds (`43` turns, averaging `3.93` batched tools/turn). Because every model turn re-sends the accumulated prefix as cache reads, halving payload growth and cutting turns `3x` compounds into **`-82.8%`** fewer cache-read tokens (`2.30M` vs. `13.34M`) and **`-80.4%`** combined input + cache.
- **Why total output tokens drop `-23.7%` (`161.4k` -> `123.2k`) without hurting answer quality:** Thinking tokens stayed flat (`87,573` ACS vs. `87,057` native, `+0.6%`), and both arms passed `5/5` blind-oracle checks with comparable final answers (`23.7k` vs. `27.0k` response chars). The entire reduction came from **non-thinking output tokens** (tool-call payloads, ad-hoc parsing scripts, and intermediate turn chatter) falling **`-52.1%`** (`35,649` vs. `74,363`): native spent `84` extra turns writing multi-line Python/shell parsers for raw JSONL and SQLite protobufs, while ACS emitted compact `agy-context transcript` calls.
- **Why the ACS-Transcript engine ran `7.06x` faster (`47 s` vs. `332 s`) on the 214-step audit:** Model round-trips, not shell speed, dominate wall clock. Native had no session indexer, line-centered matcher, or masked-error detector, so auditing a `~1.4 MB` (`18,765`-line) log pair took **`47` sequential turns** (`43` commands, `25` spillovers). ACS-Transcript streamed all `31` structured calls (`1` `health`, `5` `query`, `22` batched `step N#C`, `3` `analyze`) in **`7 s` total tool time** across just **`7` turns** (`40 s` model think + host gaps), eliminating `40` model round-trips. (Across the broader 5-workload suite, where native used ad-hoc Python/SQLite scripts and batched ACS turns thought longer per turn, wall time still improved `1.48x`, or `1.59x` across the 4 transcript workloads.)

Detailed causal breakdown and per-workload tables: [Why the benchmark numbers move together](https://paragon-ux.github.io/Agy-Context-Saver/context-savings/#why-the-benchmark-numbers-move-together).

## What you type & what your agent sees

**What you type:** Nothing new. Chat and run builds/tests normally while Core ACS guards tool calls. Ask for prior work ("what command did I run before compaction?", "export this conversation as Markdown") and the model runs `agy-context transcript`, or run the 6 standalone commands directly in a terminal.

**What your agent sees:**

- **Core ACS:** `rules/AGENTS.md` (`3.4 KB`), 4 on-demand Core ACS wiki pages, RTK-compressed runner output, and short corrective hints on oversized reads or polling loops.
- **ACS-Transcript:** 6 on-demand transcript wiki pages and bounded inline output (`<= 9.2 KB`) with step/line pointers, token/compaction `health` telemetry, and resume cursors instead of raw JSONL; exports return only the saved path (`0` exported bytes in context).

## Quickstart

Requires Node.js 22+ and Google Antigravity 2.0+. Setup reuses RTK 1.1.0+ or downloads a SHA-256-verified binary. Run `agy-context setup` (not `agy plugin install` alone) to register the global hook, shims, and RTK, then reload Antigravity after setup or uninstall.

```bash
npx --package=agy-context-saver agy-context setup
npx --package=agy-context-saver agy-context status
```

Full file audit: [What setup changes on your machine](https://paragon-ux.github.io/Agy-Context-Saver/installation/#what-setup-changes-on-your-machine).

### To undo it

```bash
# Pause live hook (standalone transcript commands stay active)
agy plugin disable agy-context-saver

# Remove hooks, shims, and registration (add --restore-backups to restore prior hooks/MCP entries)
npx --package=agy-context-saver agy-context uninstall
```

Other plugins' hooks, third-party MCP servers, and pre-existing user RTK stay untouched. Reload Antigravity after uninstalling.

## Full Documentation

- [Context savings and benchmarks](https://paragon-ux.github.io/Agy-Context-Saver/context-savings/): Paired token/cache tables, RTK 1.1.0 runs, ceilings, and methodology.
- [Core ACS](https://paragon-ux.github.io/Agy-Context-Saver/core-acs/): Live protection, RTK routing, file bounds, timers, and child access controls.
- [ACS-Transcript](https://paragon-ux.github.io/Agy-Context-Saver/transcript/): Faster transcript engine covering all 8 commands, log tracing, telemetry, chat vs. terminal modes, and exports.
- [Installation and setup](https://paragon-ux.github.io/Agy-Context-Saver/installation/): Prerequisites, every path setup modifies, PATH setup, and rollback.
- [Documentation index](https://paragon-ux.github.io/Agy-Context-Saver/): Architecture, RTK support matrix, full CLI reference, publishing, and roadmap.

## Related projects

Standalone plugins that work alone or together: [Agy-Squad](https://github.com/paragon-ux/Agy-Squad) ([docs](https://paragon-ux.github.io/Agy-Squad/)) for `/swarm` teams and [Agy-Orchestrator](https://github.com/paragon-ux/Agy-Orchestrator) ([docs](https://paragon-ux.github.io/Agy-Orchestrator/)) for `/orchestrate` delegation.

## License

MIT License. Copyright (c) 2026 paragon-ux.
