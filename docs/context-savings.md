# Context Savings & Benchmarks

Agy-Context-Saver reduces context growth across two layers: **Core ACS** keeps routine live sessions lean (idle prompt overhead, on-demand agent wiki loading, selective RTK shell compression, bounded file reads, and polling elimination), and **ACS-Transcript** cuts post-compaction search and audit output without spilling stdout.

This page collects every measured result and enforced ceiling in one place, separating live measurements from deterministic caps and naming what is not yet benchmarked end-to-end.

## Summary at a glance

| Surface | Module | Measured result or enforced ceiling | Evidence type |
| :--- | :--- | :--- | :--- |
| Idle MCP schema overhead | Core ACS | `0` MCP tool schemas loaded on idle turns | Architectural (v1.x MCP server retired) |
| Always-loaded rules | Core ACS | `3,394 B` (`rules/AGENTS.md`, down from `5,661 B`) + `475 B` skill frontmatter | Exact file size on disk |
| On-demand agent wiki lookup | Core ACS + ACS-Transcript | **`-53.9%`** median wiki bytes loaded per lookup (`31.1 KiB` split into 10 pages `<= 5 KiB`) | Live 8/8 A/B probe (`claude-sonnet-5-5-low`) |
| Noisy shell runner compression | Core ACS (RTK Pre-Gate) | **`-60.4%` to `-96.0%`** output bytes across verified `rtk 1.1.0` `git` and `cargo test` runs | Reproducible local `rtk 1.1.0` command runs |
| Workspace file reads | Core ACS | Direct read cap `<= 800` lines and `<= 45 KiB`; `read_many_files` blocked | Deterministic `PreToolUse` cap |
| Background task & subagent waits | Core ACS | `0` polling turns under Pure Yield; `30 s -> 600 s` task / `180 s -> 600 s` repeat subagent backoff | Deterministic `PreToolUse` rule |
| Markdown conversation export | ACS-Transcript | `0` exported transcript bytes enter model context (returns saved path only) | Deterministic CLI contract |
| Post-compaction 214-step audit | ACS-Transcript | **`-65%`** delivered output (`372.9 KB -> 131.3 KB`), **`-85%`** turns (`47 -> 7`), **`7.06x`** faster (`332 s -> 47 s`), `25 -> 0` spillovers | Matched live 214-step A/B audit (Iteration 9) |

---

## 1. Idle prompt overhead and on-demand agent wiki

Every byte loaded into the system prompt is paid on every turn of a conversation. Agy-Context-Saver minimizes always-loaded context and moves deep operational guidance into a 10-page local reference wiki:

| Component | Prior baseline | Current | Effect |
| :--- | ---: | ---: | :--- |
| MCP tool schemas on idle turns | v1.x MCP server tools | `0` schemas | Zero tool-schema tax on routine turns |
| Always-loaded `rules/AGENTS.md` | `5,661 B` (v2.1.x) | `3,394 B` | `-40.0%` smaller always-loaded rulebook |
| Bundled `SKILL.md` entry page | `15.1 KiB` (v2.1.x) | `3,106 B` (`475 B` frontmatter) | Keeps `<skills>` metadata compact |
| Local `context-governance` references | `31.1 KiB` (2 files: `20.2 KiB` + `10.9 KiB`) | 10 pages (`2,892 B` to `4,515 B`, capped `<= 5 KiB`) | 4 Core ACS pages + 6 ACS-Transcript pages loaded one page at a time |

In a live A/B legibility probe (`tests/live-wiki-legibility-probe.mjs`, 8 scenarios on `claude-sonnet-5-5-low`), splitting the `31.1 KiB` monolithic references into 10 atomic pages reduced median wiki bytes loaded per lookup by **`-53.9%`** while holding `8/8` accuracy parity, `0` unrelated page reads, and `0` Turn-1 skill activations.

---

## 2. Live-session shell compression (Core ACS RTK Pre-Gate)

Core ACS pre-gates `run_command` segments (`AGY_RTK_MODE=pregate`) and routes only high-volume test, build, lint, container, and `git status`/`push`/`pull`/`fetch` runners through `rtk 1.1.0`. Precision inspection commands (`rg`, `grep`, `find`, `ls`, `git diff`, `git log`, workspace `cat`/`head`/`tail`), pipes, redirects, and machine-readable outputs (`--json`, `--porcelain`, explicit `--reporter`) run natively with zero RTK overhead.

Each row below was verified end-to-end through `scripts/execution-guard-hook.mjs` and measured on Linux x64 with `rtk 1.1.0` (`NO_COLOR=1`, `CARGO_TERM_COLOR=never`) using clean temporary Git and Rust fixtures:

| Command (hook decision) | Raw output | With `rtk 1.1.0` | Byte reduction | Signal preserved |
| :--- | ---: | ---: | ---: | :--- |
| `git status` (10 modified, 5 untracked; rewritten) | `737 B` (`26` lines) | `292 B` (`16` lines) | **`-60.4%`** | Exit `0`; branch header and every file path kept |
| `git pull origin main` (6 files updated; rewritten) | `364 B` (`12` lines) | `17 B` (`1` line) | **`-95.3%`** | Exit `0`; prints `ok 6 files +6 -6` |
| `cargo test` (20 passing unit tests; rewritten) | `998 B` (`33` lines) | `40 B` (`1` line) | **`-96.0%`** | Exit `0`; prints `cargo test: 20 passed (2 suites, 0.00s)` |
| `cargo test` (19 pass, 1 fail; rewritten) | `1,177 B` (`42` lines) | `373 B` (`11` lines) | **`-68.3%`** | Exit `101`; keeps panic location, assertion diff, summary, and `rtk recall` ID |
| `rg foo src/` (control; untouched) | Lossless native | Untouched | `0%` (by design) | Zero RTK subprocess overhead; exact match output |

Short commands that emit minimal progress lines (such as pushing one commit to a local bare remote: `74 B` raw vs. `82 B` through RTK) do not shrink further, and savings grow substantially on larger test suites and multi-package builds. See [RTK support matrix](RTK-SUPPORT-MATRIX.md) for the full Pre-Gate allowlist and bypass rules.

---

## 3. Deterministic per-call ceilings and turn savings (Core ACS)

Even when no shell command is compressed, Core ACS prevents three common context-window failure modes:

- **Bounded workspace reads:** Ordinary files up to `800` lines and `45 KiB` read in one call; larger files require explicit line slices (`<= 800` lines), and `read_many_files` is denied. One stray read of a lockfile or multi-thousand-line bundle cannot flood the active window.
- **Zero-poll background waits:** Under Pure Yield, agents end their turn while a local background command runs instead of calling `manage_task(Action="status")` in a loop. Opt-in task watchdogs enforce `30 s -> 75 s -> 188 s -> 469 s -> 600 s` backoff (`< 15 s` hard-denied), and direct-subagent repeat checks enforce `180 s -> 450 s -> 600 s` after one unclamped initial check-in timer (`>= 30 s`). Every eliminated polling turn avoids re-sending the entire accumulated conversation history.
- **Zero-context Markdown exports:** `agy-context transcript export --user-export` writes `0600` Markdown files directly to `~/.gemini/transcripts` and returns only the output file path (`0` exported transcript bytes enter model context).

---

## 4. Post-compaction audit and recall benchmark (ACS-Transcript)

In a matched 214-step live audit using the same Antigravity model, setup, and prompt (Iteration 9, improving on Iteration 8's three-run median of `78 s` and `191.5 KB`):

![Agy-Context-Saver Transcript CLI benchmark vs. native Antigravity](assets/transcript-cli-benchmark.svg)

| Metric | Native Antigravity logs | With ACS-Transcript | Change |
| :--- | ---: | ---: | :--- |
| Wall time | `332 s` | `47 s` | **`7.06x` faster** |
| Model turns | `47` | `7` | **`-85%`** |
| Delivered output | `372.9 KB` | `131.3 KB` | **`-65%`** |
| Terminal spillovers (`> ~10 KB`) | `25` | `0` | **`-100%`** (`9,200 B` inline cap) |

See [ACS-Transcript vs. native Antigravity](transcript-cli.md) for the complete nine-iteration progression, output budgets, and design invariants.

---

## 5. Methodology, caveats, and open benchmarks

- **Bytes are not billed tokens:** Delivered stdout and file-read bytes correlate with context pressure, not exact tokenizer billing. Real savings depend on repository size, test verbosity, and model behavior.
- **What is not yet benchmarked end-to-end:** The repository does not yet include a matched multi-turn live coding-session A/B benchmark measuring cumulative `agy-context transcript health` tokens across a full feature build with Core ACS enabled vs. disabled. Now that `agy-context transcript health` records cumulative `input_tokens`, `output_tokens`, `cache_read_tokens`, `peakContextTokens`, and `auto` vs. `manual /compact` events, that live Core ACS benchmark is tracked as a follow-up milestone.

## Related guides

- [Core ACS guide](core-acs/index.md): Live-session protection, RTK routing, file bounds, and timers.
- [ACS-Transcript guide](transcript/index.md): All 8 commands, telemetry, and exports.
- [ACS-Transcript vs. native Antigravity](transcript-cli.md): Nine-iteration transcript benchmark.
- [RTK support matrix](RTK-SUPPORT-MATRIX.md): RTK version policy, Pre-Gate allowlist, and configuration.
- [Installation and setup](installation.md): Prerequisites, what setup modifies, and rollback.
