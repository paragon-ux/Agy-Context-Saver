# Breaking Prefix Compounding and Visual Squinting in Coding Agents

**Structured Local Transcript Retrieval and Legibility-Calibrated Bitmap Packing**

**Author:** [paragon-ux](https://github.com/paragon-ux) (Independent)  
**Release Anchor:** Agy-Context-Saver `v3.1.0` (January 2027)  
**Artifacts:** [Compiled LaTeX PDF](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/paper/main.pdf) · [LaTeX Source & BibTeX](https://github.com/paragon-ux/Agy-Context-Saver/tree/main/paper) · [37-Run Raw Archive](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/paper/data/visual-pack-ablation-37runs.jsonl) · [Reproduction Harness](https://github.com/paragon-ux/Agy-Context-Saver/blob/main/scripts/bench-visual-pack.mjs)

!!! info "Primary benchmark appendices"
    Every empirical number in this paper traces directly to three primary benchmark records in this repository:
    1. **[Visual Context Pack: Cross-Model Density Ablation Benchmark](visual-pack-benchmark.md)** (37-run 5-model `6x9` vs. `7x11` ablation and `N=3` flagship variance bounds)
    2. **[ACS-Transcript vs. Native Antigravity](transcript-cli.md)** (9-iteration 214-step forensic audit progression and module invariants)
    3. **[Context Savings & Benchmarks](context-savings.md)** (5-workload matched transcript token/cache campaign and `N=3` real-repository Visual Context Pack benchmark)

---

## Abstract

Long-horizon AI coding agents fail economically and operationally at two distinct context-delivery bottlenecks: multi-turn log forensics, where exploratory shell commands append large raw outputs that re-transmit on every subsequent turn, and multi-file code comprehension, where reading full source files consumes tens of thousands of fresh input tokens while outline summaries omit implementation bodies. We present **Agy-Context-Saver (ACS)**, a zero-MCP, single-hook `PreToolUse` architecture (`0` idle tool schemas, `+1,228` to `+1,257` Turn-1 prompt tokens) combining two deterministic client-side mechanisms: **ACS-Transcript**, a local streaming JSON Lines log engine enforcing a universal `9,200`-byte inline ceiling, and **Visual Context Pack (VCP)**, a proxy-free pure-Node.js Spleen `5x8` bitmap renderer paired with a verbatim ASCII factsheet and calibrated narrow text verification.

Across four matched transcript-audit workloads against plugin-isolated native Antigravity, ACS-Transcript reduces combined input plus cache-read prefill volume by **`-81.9%`** (`5.54x` fewer tokens: `2.54M` vs. `14.06M`), cuts tool turns by **`-71.5%`** (`35` vs. `123`), eliminates all `54` stdout spillovers (`0` vs. `54`), and completes **`1.59x` faster** end to end (`566.6 s` vs. `899.9 s`) by breaking triangular prefix compounding (`0.28x` turns times `0.51x` accumulated prefix yields `-84.2%` cache reads). On a matched 214-step live forensic audit (`1.4 MB` raw log), iterative CLI refinement cuts audit tool-phase wall time **`7.06x`** (`47 s` vs. `332 s`; `N=3` prior median `78 s`, `4.26x`).

For multi-file code comprehension, an `N=3` real-repository campaign (`162 KB` to `265 KB`, `18` runs) cuts fresh input **`-51.9%`** and peak context **`-53.2%`** at `99/99` rubric parity, but reveals a severe pixel-squinting penalty under tight `6x9` cell packing (`+101.4%` thinking tokens, `1.98x` duration). A controlled **37-run, 5-model pre-rendered density ablation** (`gemini-4-neon-high`, `gemini-4-carbon-high`, `gemini-helium-high`, `gemini-4-hydrogen-high`, and `claude-opus-5-5-high` across five arms on a `123.9 KB` JS and Rust canary corpus) uncovers an **Inverse Density-to-Cost Law**: widening glyph cell spacing from `6x9` (`8` pages) to `7x11` (`12` pages, `+50%` more image pages) with token-boundary wrapping raises Gemini 4 zero-read accuracy from **`0/8` on `v30_6x9_blind` (`0/12` across all Gemini 4 zero-read `6x9` runs) to `8/8` on `v31_7x11_pure` (`100%`, 4 Iter-1 + 4 flagship `N=3` repeats; `12/12` including calibrated slices)** while cutting pooled 5-model billable cost (`1 : 0.1 : 5`) by **`-47.4%`** relative to `6x9` and **`-24.3%`** relative to native plain text, running **`1.14x` faster** than native. Pairing `7x11` pages with calibrated `<= 60`-line verbatim slices (`~6%` of source lines) reaches **`125/125` (`5/5` exact)** across all five models, including Claude Opus 5.5 High (`15/25` at `2.67x` cost under `6x9` recovering to `24/25` pure and `25/25` calibrated at `-35.2%` cost), while cutting pooled billable cost **`-30.5%`** below native text (`-28.8%` at `1 : 0.1 : 8`) and running **`1.28x` faster**.

---

## 1. Introduction

Coding agents executing multi-step software engineering tasks over real repositories [Jimenez et al., 2024; Yang et al., 2024; Wang et al., 2025] operate under asymmetric API billing and finite attention budgets [Liu et al., 2024; Anthropic Engineering, 2025]. Every observation appended to a conversation enters the cached prompt prefix and is re-processed on every subsequent turn, while reasoning ("thinking") tokens are billed at full output token prices, typically `5x` to `8x` fresh input rates [Google AI for Developers, 2026; Anthropic, 2025]. Two practical workflows expose how sharply these economics break down in native agent harnesses:

1. **Multi-turn transcript and forensic log inspection (triangular prefix compounding).** Inspecting prior sessions, subagent teams, or compacted history through raw shell commands produces unindexed JSON Lines dumps that overflow inline stdout cutoffs (`~10 KB`), forcing dozens of sequential ad-hoc parsing turns. Because each turn re-reads the growing prefix, cumulative cache-read volume scales roughly quadratically with turn count ($O(T^2)$ for constant per-turn growth).
2. **Bulk multi-file code comprehension (the visual squinting trap).** Reading five to eight full source files as raw text consumes `60k` to `100k` fresh input tokens immediately, whereas outline-only summaries omit implementation bodies and cause agents to duplicate existing helpers. Optical context compression [Wei et al., 2025; Cheng et al., 2026; teamchong, 2026] offers a compelling alternative under pixel-billed vision APIs, yet recent critique cautions that lossy visual encoding can degrade exact factual recall [Lee et al., 2026]. As our ablations demonstrate, maximizing pixel density (`6x9` cells, blind right-edge wrapping) in closed reasoning vision-language models (VLMs) backfires: models misread dense glyphs, spin in extended reasoning, and burn **more** total billable dollars and wall-clock time than native plain text.

This paper consolidates the design and empirical evaluation of **Agy-Context-Saver (ACS)** (`v3.1.0`), making three concrete contributions:

- **Zero-MCP `PreToolUse` context governance:** A single-hook, zero-runtime-dependency Node.js architecture that enforces file bounds, transcript access policies, and visual packing without resident MCP tool schemas (`0` idle schemas, `+1,228` to `+1,257` Turn-1 tokens, `-53.9%` median on-demand reference lookup bytes).
- **Breaking triangular prefix compounding with ACS-Transcript:** A deterministic streaming JSON Lines retrieval engine (`lib/transcript-core.mjs`) that caps inline responses at `9,200` UTF-8 bytes, hydrates truncated payloads in one pass, and detects exit-0 masked failures, cutting combined prefill tokens `-81.9%` (`5.54x` fewer) across four matched workloads and speeding up a 214-step forensic audit `7.06x` (`47 s` vs. `332 s`), while honestly documenting short-task break-even bounds.
- **The Inverse Density-to-Cost Law in Visual Context Pack:** A controlled 37-run, 5-model density ablation showing that adding whitespace (`6x9 -> 7x11`, `+50%` more PNG pages) and token-boundary wrapping eliminates `1 px` squinting, collapses thinking tokens below native text (`-15.9%` to `-31.6%` on Gemini 4), and shifts visual code reading into the strict Pareto frontier: **`100%` accuracy (`12/12` Gemini 4; `125/125` with `<= 60`-line slices across all 5 models)**, **`-24.3%` to `-30.5%` lower billable cost**, **`-35.2%` to `-42.7%` smaller peak context**, and **`1.14x` to `1.28x` faster execution** than native plain text.

---

## 2. Related Work

### 2.1 Optical and visual context compression

Recent research explores rendering long text into 2D images so vision encoders compress token sequences beyond byte-pair tokenization. DeepSeek-OCR [Wei et al., 2025] trains a dedicated vision encoder (`DeepEncoder`) and `DeepSeek3B-MoE-A570M` decoder to achieve roughly `97%` OCR decoding accuracy at under `10x` vision-token compression. Glyph [Cheng et al., 2026] applies LLM-driven genetic search over rendering layouts combined with VLM continual pretraining to reach `3x` to `4x` token compression and faster prefill. VIST [Xing et al., 2025] adopts a slow-fast dual path that encodes distant context visually via a trained resampler while keeping proximal tokens in raw text. Critically, Lee et al. [2026] argue that optical context compression acts as a suboptimal autoencoding detour that underperforms direct text pooling when model weights can be trained.

ACS Visual Context Pack complements and sharpens this literature in the **deployed closed-API billing regime**, where developers cannot train custom resamplers or alter model attention. Closest in deployment spirit is `pxpipe` [teamchong, 2026], which intercepts coding-agent API traffic through a local HTTP proxy to replace bulky text payloads with Spleen `5x8` PNGs. ACS removes the MITM HTTP proxy altogether, rendering Spleen `5x8` [Cambus, 2018] and GNU Unifont [Czyborra and Hardy, 1998] PNGs locally in pure Node.js (`lib/px-core.mjs`), pairing images with an explicit verbatim ASCII factsheet and narrow text slices (a client-side analogue to VIST's hybrid intuition), and empirically proving Lee et al.'s warning under dense `6x9` packing while showing how `7x11` geometry flips both accuracy and total billable USD past native plain text.

### 2.2 Text-based prompt compression and agent context management

Token-pruning compressors such as Selective Context [Li et al., 2023], LLMLingua [Jiang et al., 2023], and LongLLMLingua [Jiang et al., 2024] score and drop low-information tokens using an auxiliary language model. While effective for natural-language QA, lossy token deletion corrupts exact identifiers, line numbers, regexes, and stack traces required by software engineering agents. For long-horizon agents, ACON [Kang et al., 2026] optimizes compression guidelines and distills trajectory compressors to cut peak tokens `26%` to `54%`, whereas Lindenbauer et al. [2025] reveal a "complexity trap" on SWE-bench Verified: simple deterministic observation masking halves token cost while matching or beating expensive LLM-based summarization. ACS-Transcript extends this deterministic, zero-LLM-compressor principle to historical and cross-session transcript retrieval, keeping active prefixes lean without invoking an auxiliary summarizer model.

### 2.3 Agent-computer interfaces and prompt-cache economics

SWE-bench [Jimenez et al., 2024] established repository-scale multi-file reasoning as a central test of coding agents, and SWE-agent [Yang et al., 2024] demonstrated that well-designed Agent-Computer Interfaces (ACIs) such as windowed file viewers sharply outperform raw shells. OpenHands [Wang et al., 2025] generalizes event-stream execution across long multi-turn trajectories, while Agentless [Xia et al., 2025] shows that deterministic structured pipelines cut cost relative to open-ended search loops.

At the serving layer, PagedAttention [Kwon et al., 2023], RadixAttention [Zheng et al., 2024], and Prompt Cache [Gim et al., 2024] optimize KV-cache reuse across shared prefixes. Production APIs [Google AI for Developers, 2026; Anthropic, 2025] expose exact-prefix caching with discounted cache reads and charge thinking tokens at full output rates. Because early-turn mutations invalidate downstream caches, client-side tools must preserve prefix stability while minimizing both turn count and appended bytes per turn. ACS integrates orthogonal shell-stdout compression via RTK [RTK AI Labs, 2026] while avoiding the per-turn schema overhead of resident Model Context Protocol (MCP) servers [Anthropic, 2024].

---

## 3. System Architecture

### 3.1 Zero-MCP `PreToolUse` governance

Agy-Context-Saver registers a single global `PreToolUse` hook (`scripts/execution-guard-hook.mjs`) governing native tool calls (`read_file`, `read_many_files`, `edit_file`, `write_file`, `run_command`, `manage_task`, `schedule`) across top-level sessions, subagents, and `/swarm` cohorts without starting background MCP processes. Keeping schemas at `0` limits always-loaded prompt overhead to `rules/AGENTS.md` (`3,394 B` in `v3.0.x`, `-40.0%` vs. `v2.1.x`'s `5,661 B`, where live Turn-1 flip probes measured **`+1,228` to `+1,257` initial input tokens** including compact skill metadata; `3,459 B` in `v3.1.0`, `-38.9%` vs. `v2.1.x`, strictly `<= 3,500 B`). Detailed procedures live in `11` on-demand local reference pages (`2,892 B` to `4,761 B` across `10` pages `<= 5 KiB`, plus `visual-pack.md` at `5,766 B` under its `6 KiB` ceiling), cutting median lookup bytes **`-53.9%`** vs. `v2.1.x` monolithic reference files across an `8/8` live legibility probe.

As an orthogonal live-session layer, Core ACS pre-gates verbose shell test, build, and `git` commands through `rtk 1.1.0` [RTK AI Labs, 2026] (`-60.4%` to `-96.0%` stdout bytes on local smoke fixtures while passing `rg`, `git diff`, pipes, and JSON flags untouched), enforces `<= 800`-line / `<= 45 KiB` direct file-read ceilings, and eliminates status-polling loops through `0`-turn reactive waits and exponential backoff (`30 s` to `600 s`).

### 3.2 ACS-Transcript: bounded local log engine

Google Antigravity writes compact (`transcript.jsonl`) and full (`transcript_full.jsonl`) JSON Lines logs across separate Desktop, CLI, and IDE roots without a structured query tool. ACS-Transcript (`lib/transcript-core.mjs`, isolated from hook and installer modules) enforces six core invariants:

1. **Universal `9,200`-byte inline ceiling:** `read`, `query`, `step`, `analyze`, and `export --sanitized` stay strictly below Antigravity's `~10 KiB` (`9,892 B`) stdout spillover cutoff, emitting line-aware (`--line-start`) or step-batch (`--step`, `.[K:]`) continuation cursors instead of spilling to disk.
2. **Single-pass `transcript_full.jsonl` hydration:** `query --mode auto` scans `transcript.jsonl` with a fixed ring buffer and hydrates matched `truncated_fields` records from `transcript_full.jsonl` in one streaming pass.
3. **Linear-time NFA matching with `[L#]` parity:** `query "<pattern>" --summary` compiles a bounded Thompson NFA once (`~30 ms` vs. `/usr/bin/jq` recompiling regexes per line) and emits exact `[L#]` line numbers matching `step --field content`.
4. **Batched call extraction (`step N#C`):** Extracts exact tool calls from multi-call turns using `[prev tool: Step P#idx toolName (hint)]` pointers without paginating unrelated calls.
5. **Masked exit-0 failure detection:** Flags shell failures hidden behind `|| true`, `|| :`, `; true`, or `2>&1` pipes directly in `health`, `query --roles error`, and `analyze`.
6. **Bounded local `jq` analysis (`analyze`) and zero-context Markdown export:** Auto-clamps oversized `jq` arrays at `9,200` bytes with `next: ".[K:]"`, while `export --user-export` writes readable archives directly to `~/.gemini/transcripts` with `0` exported bytes entering model context.

### 3.3 Visual Context Pack: `7x11` bitmap rendering and calibrated slicing

Visual Context Pack (`lib/px-core.mjs`) converts multi-file source code (`>= 64 KiB` spontaneous / `read_many_files` auto-pack; `>= 24 KiB` explicit CLI) into lossless `<= 1568x728` grayscale PNG pages using pure Node.js `zlib` and a `5.4 KB` SHA-256-verified 722-glyph atlas (`assets/spleen-5x8-gray.bin.gz`) combining Spleen `5x8` ASCII glyphs [Cambus, 2018] with GNU Unifont Unicode fallbacks [Czyborra and Hardy, 1998]. Every pack emits a deterministic verbatim ASCII `factsheet.txt` extracting `[REGEXES]`, `[CONSTANTS]`, `[LOOP_BOUNDS]`, `[SYMBOLS]` (test-suppressed Rust declarations), `[UNICODE_VERBATIM]`, and `[TOKENS]` (budgeted at `5.5%` of source bytes up to `45 KiB`).

Based on the density ablation in Section 5, `v3.1.0` introduces three legibility mechanisms on Gemini 4:

- **`7x11` cell geometry (`222` columns, `20`-page default cap):** Widens inter-character padding from `1 px` horizontal / `1 px` vertical (`6x9`, `260` columns) to `2 px` horizontal / `3 px` vertical (`7x11`, `222` columns), separating confusable ASCII clusters (`0/O/1/l/I/5/S/8/B`, `rn`/`m`).
- **Token- and line-boundary-aware wrapping (`findSafeWrapSplit`):** Replaces blind column slicing with splits preferring ` ↵ ` line sentinels, protecting short quoted literals (with guards ignoring apostrophes like `don't` and Rust lifetimes like `&'static`), preventing orphaned `NNN|` line markers or `//` comment prefixes, preserving leading indentation, and falling back losslessly on unbreakable runs.
- **Calibrated `<= 60`-line verification rule:** Directs agents to read PNG pages at `MediaResolution: "high"` alongside `factsheet.txt` for full-body comprehension, then open targeted `<= 60`-line text slices via `read_file` before editing, quoting exact syntax, or verifying un-factsheeted inline literals and comments.

---

## 4. Empirical Evaluation I: ACS-Transcript & Triangular Prefix Compounding

### 4.1 Triangular prefix compounding model

In an exact-prefix-cached multi-turn session of $T$ tool turns where turn $t$ appends $g_t$ tokens of tool output and assistant messages to an initial prompt $P_0$, the cumulative cached prefill volume processed across the session scales as:

$$
C_{\text{cache}} \approx \sum_{t=1}^{T} \left(P_0 + \sum_{k=1}^{t-1} g_k\right) \approx T \cdot \bar{P}
$$

When an unindexed agent explores raw JSONL logs sequentially, both $T$ and accumulated prefix $\bar{P}$ inflate simultaneously, driving $C_{\text{cache}} \propto g \cdot T^2$. Batching structured `<= 9.2 KB` lookups reduces turn count by a factor $\alpha = T_{\text{ACS}} / T_{\text{Native}}$ and accumulated input mass by $\beta = \bar{P}_{\text{ACS}} / \bar{P}_{\text{Native}}$, yielding a multiplicative cache-read reduction of roughly $\alpha \cdot \beta$.

### 4.2 Matched 5-workload provider token and cache campaign

We executed five matched workloads sequentially in alternating ACS/Native order (`N=1` per pair, headless `agy -p --output-format json --dangerously-skip-permissions`, strict isolation via `agy plugin disable/enable agy-context-saver` with `agy-context` removed from `PATH`, `0/5` Native ACS invocations verified from logs; primary source: [Context savings and benchmarks](context-savings.md)). All `10` runs passed blinded factual rubrics (`5/5` ACS, `5/5` Native), with ACS recovering extra verified details missed by Native on `4/5` workloads (including masked exit-0 failures, HTTP `429` records, and hidden fork gaps).

![Why does structured log retrieval cut prefill tokens 5.54x and audit time 7.06x?](assets/transcript-prefix-compounding.svg)

| Metric | 4 Transcript Workloads (ACS) | 4 Transcript Workloads (Native) | Delta (Transcript 4) | All 5 Workloads (ACS) | All 5 Workloads (Native) | Delta (All 5) |
| :--- | ---: | ---: | :---: | ---: | ---: | :---: |
| Non-cache input tokens | `464,998` | `909,024` | **`-48.8%`** | `508,700` | `955,819` | **`-46.8%`** |
| Cache-read tokens | `2,074,916` | `13,153,893` | **`-84.2%`** | `2,299,601` | `13,342,479` | **`-82.8%`** |
| Combined input + cache | `2,539,914` | `14,062,917` | **`-81.9%` (`5.54x`)** | `2,808,301` | `14,298,298` | **`-80.4%` (`5.09x`)** |
| Output tokens (total) | `112,906` | `154,956` | **`-27.1%`** | `123,222` | `161,420` | **`-23.7%`** |
| Thinking tokens (subset) | `79,489` | `82,185` | `-3.3%` | `87,573` | `87,057` | `+0.6%` |
| Non-thinking output | `33,417` | `72,771` | **`-54.1%`** | `35,649` | `74,363` | **`-52.1%`** |
| Tool turns (`tools/turn`) | `35` (`4.31`) | `123` (`1.41`) | **`-71.5%`** | `43` (`3.93`) | `127` (`1.46`) | **`-66.1%`** |
| Delivered bytes / spills | `689.9 KB` / `0` | `1,380.5 KB` / `54` | **`-50.0%` / `-100%`** | `722.3 KB` / `0` | `1,450.9 KB` / `54` | **`-50.2%` / `-100%`** |
| End-to-end duration | `566.6 s` | `899.9 s` | **`1.59x` faster** | `644.6 s` | `955.9 s` | **`1.48x` faster** |

The empirical ratios confirm the compounding model closely: on the four transcript workloads, $\alpha = 35/123 = 0.285$ and the non-cache fresh-input proxy $\beta = 464{,}998 / 909{,}024 = 0.512$ predict $\alpha \cdot \beta = 0.146$ (`-85.4%`) against the measured **`-84.2%`** cache-read drop. Thinking volume stayed flat (`-3.3%`), while non-thinking output fell **`-54.1%`** by eliminating `88` extra Native turns spent writing ad-hoc JSONL/SQLite parsers.

**Short-task break-even boundary (Workload 1):** On the single routine-coding pair (small-file edit and async test), Core ACS cut delivered bytes `-54.0%` (`32.4 KB` vs. `70.3 KB`) and fresh input `-6.6%` (`43,702` vs. `46,795`) after paying the `+1,228`-token Turn-1 prompt cost, but used `8` turns vs. `4` on Native (including one ordinary `git` exit-128 command in a non-git fixture while verifying an extra async test detail Native omitted), raising combined input + cache `+14.0%` and wall time (`77.9 s` vs. `56.0 s`). Core ACS does not amortize its fixed `+1.2k`-token prompt on clean 4-turn small-file edits; its savings accrue on longer sessions, bulk reads, and log forensics.

### 4.3 Nine-iteration 214-step live forensic audit progression

On a matched 214-step live forensic audit (`~1.4 MB` raw log, `18,765` lines; primary source: [ACS-Transcript vs. Native Antigravity](transcript-cli.md)), iterative enforcement of the six invariants cut audit tool-phase wall time (excluding final report synthesis on both arms) from `332 s` (Native, `47` turns, `25` spills, `372.9 KB`) to `205 s` (Iter 1 prototype), `127 s` (Iter 6, first `0`-spill release), `78 s` (Iter 8 `N=3` median, `4.26x` faster, `7` turns, `0/3` spills), and **`47 s`** in final `v2.3.0` (Iter 9, **`7.06x` faster**, `40 s` model think + `7 s` CLI across `31` structured calls in `6` tool turns, `131.3 KB`, `0` spills, `-82%` combined input+cache vs. Iter 1; isolated Native provider token logs for this 214-step audit were not retained, so paired ACS vs. Native provider token comparisons live in Section 4.2). In an omitted-`AGENTS.md` control run during Iteration 8, runtime CLI caps alone held spillovers to `0`.

---

## 5. Empirical Evaluation II: Visual Context Pack & the Inverse Density-to-Cost Law

### 5.1 Real-repository `N=3` spontaneous benchmark (motivating the density study)

We first evaluated Core ACS Visual Context Pack on three matched real-repository coding and audit workloads (`162 KB` to `265 KB` across `5` to `8` files, `N=3` alternating-order iterations = `18` total runs on `gemini-4-neon-high`, `0` prompt hints; primary source: [Context savings and benchmarks](context-savings.md)). The ACS agent discovered and invoked `agy-context pack` spontaneously on **`9/9` runs** (`0/9` Native), achieving **`99/99` automated rubric parity**, **`-51.9%`** non-cache fresh input (`361,995` vs. `752,698`, `9/9` wins), **`-53.2%`** average peak context (`35,692` vs. `76,262`, reaching **`-64.1%`** median on 8-file reads), and **`-27.9%`** estimated billable tokens at `1 : 0.1 : 5` (`-18.6%` at `1 : 0.1 : 8`).

However, that `v3.0.x` `6x9` campaign exposed an acute latency and reasoning tax: output tokens rose **`+92.8%`** (`+101.4%` thinking tokens: `37,045` vs. `18,396`) and duration rose **`1.98x`** (`467.1 s` vs. `236.0 s`). Diagnosing whether this penalty was intrinsic to visual code reading or an artifact of `6x9` pixel density motivated the controlled ablation below.

### 5.2 Formal billable cost model and the Inverse Density-to-Cost Law

Under asymmetric reasoning-model billing [Google AI for Developers, 2026; Anthropic, 2025], total fresh-input-equivalent billable cost at output multiplier $\lambda \in \{5, 8\}$ is:

$$
B_{\lambda} = I_{\text{fresh}} + 0.1\,I_{\text{cache}} + \lambda\,\left(O_{\text{text}} + O_{\text{think}}\right)
$$

When pixel cell spacing widens from `6x9` to `7x11`, visual input tokens increase by $\Delta I_{\text{vis}} > 0$ (here `+4` PNG pages: `+4,480` est. visual tokens under ACS's `1,120`/page heuristic, and `+4,864` mean observed provider peak-context tokens on Gemini 4, `~1,216`/page). Holding cache-hit structure and non-thinking text output constant, if eliminating `1 px` glyph ambiguity reduces squinting-induced reasoning tokens by $-\Delta O_{\text{think}} > \Delta I_{\text{vis}} / \lambda$, the net billable delta turns strictly negative:

$$
\Delta B_{\lambda} = \Delta I_{\text{vis}} + \lambda\,\Delta O_{\text{think}} < 0 \iff -\Delta O_{\text{think}} > \frac{\Delta I_{\text{vis}}}{\lambda}
$$

At $\lambda = 5$, saving `896` thinking tokens (`973` under observed provider peak delta) pays for `4` additional PNG pages. Across our stress ablation, `v31_7x11_pure` saved a mean of **`18,753` thinking tokens per Gemini 4 model** relative to `v30_6x9_blind` (`20.9x` heuristic / `19.3x` observed break-even; median `9,733` [`10.9x`], ranging from `+1,270` on Carbon to `-56,816` on Hydrogen), driving pooled billable cost and latency sharply downward.

### 5.3 Controlled 37-run cross-model density ablation

We built a deterministic, zero-memorization 7-file JavaScript and Rust stress corpus (`123,864 B`, `3,918` lines in `scripts/bench-visual-pack.mjs`) containing anchored regexes, confusable glyph strings (`0/O/1/l/I/5/S/8/B`), multi-step bitwise execution traces, cross-language Rust/JS cache-key delimiter bugs, an un-factsheeted auth-bypass literal (`"vault_bypass"`), and a stale numeric comment (`45000ms` vs. `31250`), scored against a deterministic **25-point binary JSON oracle**. All packs were pre-rendered so every model saw identical pixel inputs with zero shell turns, audited live from `agy --no-server -p --output-format stream-json` (`37/37` runs `SUCCESS` and `37/37` compliant; primary source: [Visual Context Pack: Cross-Model Density Ablation Benchmark](visual-pack-benchmark.md); raw archive: `paper/data/visual-pack-ablation-37runs.jsonl`).

We tested five arms across five frontier models (`gemini-4-neon-high`, `gemini-4-carbon-high`, `gemini-helium-high`, `gemini-4-hydrogen-high`, `claude-opus-5-5-high`) on Iteration 1 (`25` runs), plus `N=3` iterations on flagship `gemini-4-neon-high` and `gemini-4-carbon-high` across `native`, `v30_6x9_blind`, and `v31_7x11_pure` (`+12` runs = `37` total):

1. `native`: Direct plain-text `read_file` of all 7 files.
2. `v30_6x9_blind`: Retired `v3.0.x` `6x9` (`260` cols, `8` pg, `10,797` est. vis tokens) + factsheet, `0` source reads.
3. `p1_6x9_smart`: `6x9` (`259` cols, `8` pg) + boundary-aware wrapping + factsheet, `0` source reads.
4. `v31_7x11_pure`: `v3.1.0` `7x11` (`222` cols, `12` pg, `15,277` est. vis tokens) + boundary-aware wrapping + factsheet, `0` source reads.
5. `v31_7x11_cal`: `v3.1.0` `7x11` (`12` pg) + factsheet + calibrated `<= 60`-line text slices (`212` to `288` lines = `5.4%` to `7.4%` of corpus).

![Does wider 7x11 pixel spacing cut total cost while reaching 25/25?](assets/visual-pack-density-ablation.svg)

#### Pooled 5-model and Gemini 4 results (Iteration 1)

| Arm (Iter 1) | 5-Model Exact | 5-Model Score | 5-Model Billable `1:0.1:5` (vs. Native) | 5-Model Billable `1:0.1:8` | 5-Model Avg Peak | 5-Model Dur (Speed) | Gemini 4 Thinking (vs. Native) |
| :--- | :---: | :---: | ---: | ---: | ---: | ---: | ---: |
| **`native`** | `5/5` | `125/125` | `938,668` (base) | `1,280,665` | `68,317` | `625.4 s` (`1.00x`) | `91,279` (base) |
| **`v30_6x9_blind`** | `0/5` | `74/125` | `1,351,907` (`+44.0%`) | `2,051,180` (`+60.2%`) | `33,852` (`-50.4%`) | `1,265.6 s` (`0.49x`) | `151,796` (`+66.3%`) |
| **`p1_6x9_smart`** | `0/5` | `95/125` | `867,615` (`-7.6%`) | `1,264,716` (`-1.2%`) | `37,851` (`-44.6%`) | `687.5 s` (`0.91x`) | `94,241` (`+3.2%`) |
| **`v31_7x11_pure`** | `4/5` (`4/4` G4) | `124/125` | `710,739` (**`-24.3%`**) | `1,016,973` (**`-20.6%`**) | `39,153` (`-42.7%`) | `548.6 s` (**`1.14x`**) | `76,785` (**`-15.9%`**) |
| **`v31_7x11_cal`** | **`5/5`** | **`125/125`** | **`652,412`** (**`-30.5%`**) | **`911,237`** (**`-28.8%`**) | `44,299` (`-35.2%`) | **`488.9 s`** (**`1.28x`**) | **`62,391`** (**`-31.6%`**) |

#### Per-model Iter 1 outcomes and flagship `N=3` variance

| Model | `native` (`b5` / dur) | `v30_6x9_blind` (score / `b5` / dur) | `p1_6x9_smart` (score / `b5`) | `v31_7x11_pure` (score / `b5` / dur) | `v31_7x11_cal` (score / `b5` / dur) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **`gemini-4-neon-high`** | `25/25` (`187.5k` / `128.2 s`) | `15/25` (`147.7k`, `-21.2%` / `115.4 s`) | `21/25` (`139.2k`, `-25.7%`) | **`25/25`** (`149.1k`, `-20.5%` / `109.6 s`) | **`25/25`** (`128.3k`, `-31.5%` / `98.6 s`) |
| **`gemini-4-carbon-high`** | `25/25` (`242.3k` / `279.6 s`) | `14/25` (`186.6k`, `-23.0%` / `245.4 s`) | `23/25` (`166.4k`, `-31.4%`) | **`25/25`** (`186.5k`, `-23.0%` / `254.3 s`) | **`25/25`** (`185.7k`, `-23.4%` / `229.2 s`) |
| **`gemini-helium-high`** | `25/25` (`178.6k` / `70.7 s`) | `15/25` (`227.0k`, **`+27.1%`** / `110.5 s`) | `24/25` (`171.0k`, `-4.3%`) | **`25/25`** (`135.4k`, `-24.2%` / `55.4 s`) | **`25/25`** (`130.9k`, `-26.7%` / `43.6 s`) |
| **`gemini-4-hydrogen-high`** | `25/25` (`187.1k` / `65.9 s`) | `15/25` (`408.7k`, **`+118.5%`** / `277.4 s`) | `15/25` (`194.0k`, `+3.7%`) | **`25/25`** (`145.7k`, `-22.1%` / `55.4 s`) | **`25/25`** (`114.7k`, `-38.7%` / `58.8 s`) |
| **`claude-opus-5-5-high`** | `25/25` (`143.1k` / `81.0 s`) | `15/25` (`382.0k`, **`+166.9%`** / `516.9 s`) | `12/25` (`197.0k`, `+37.7%`) | `24/25` (`94.1k`, `-34.3%` / `73.9 s`) | **`25/25`** (`92.7k`, `-35.2%` / `58.6 s`) |

On the **`N=3` flagship variance check** (18 runs total), `v31_7x11_pure` scored **`3/3` (`25/25` on every run)** on both `gemini-4-neon-high` (median `130,853` eq, range `123,383..149,059`, **`-30.2%`** vs. Native median `187,466`, `109.6 s` vs. `127.1 s`, `-44.0%` peak context) and `gemini-4-carbon-high` (median `186,529` eq, range `172,776..194,677`, **`-22.7%`** vs. Native median `241,410`, `245.7 s` vs. `279.6 s`, `-40.4%` peak context). In contrast, `v30_6x9_blind` went **`0/6` exact** (`14/25` to `15/25`). Even the single costliest `v31_7x11_pure` iteration stayed cheaper than the cheapest `native` iteration on both models.

Four empirical findings stand out:

1. **Both wrapping and spacing are necessary.** Smart wrapping alone (`p1_6x9_smart`) repaired line-split cascades on Neon, Carbon, and Helium, yet left **`0/5` models at `25/25`** because `1 px` character gaps still caused confusable-glyph errors. Only adding `7x11` geometry pushed all four Gemini 4 models to **`12/12` (`100%`) exact `25/25`**.
2. **Wider spacing beat native plain text on cost and latency across every model and cut pooled cost sharply vs. `6x9`.** Relative to `native`, `v31_7x11_pure` was cheaper and faster on `5/5` models; compared directly against `v30_6x9_blind`, it cut pooled 5-model billable cost **`-47.4%`** (`-50.4%` at `1:0.1:8`) and sped up pooled execution **`2.31x`** (`548.6 s` vs. `1,265.6 s`) by eliminating extreme squinting blowups on Helium, Hydrogen, and Opus plus Neon's three timeouts (while matching `6x9` `1:0.1:5` cost on Carbon with `+11` accuracy points).
3. **Narrow `<= 60`-line slices beat pure-PNG reads on cost, speed, and accuracy.** Verifying `~6%` of source lines via bounded slices (`212` to `288` lines, max single slice `49` lines) reduced Gemini 4 thinking tokens a further `-18.7%` vs. `v31_7x11_pure` (`-31.6%` vs. Native), achieving `125/125` exact across all five models at the lowest pooled cost (`-30.5%`) and fastest pooled time (`1.28x`).
4. **Claude Opus 5.5 High recovered at `7x11`.** Opus collapsed at `6x9` (`15/25` at `2.67x` cost, `66,990` output tokens, `516.9 s` blind; `12/25` at `1.38x` cost smart), then jumped to `24/25` (`-34.3%` cost, `73.9 s`, missing only the un-factsheeted string `"vault_bypass"` read as `"static_bypass"`) on `v31_7x11_pure` and **`25/25`** (`-35.2%` cost, `58.6 s`) on `v31_7x11_cal`. ACS `v3.1.0` keeps automatic packing gated to Gemini 4 because Gemini 4 hit `8/8` zero-read `25/25` and Claude's `--force` profile currently uses `5x10` rather than `7x11`; evaluating a dedicated `7x11` Claude profile is planned for `v3.2.0`.

---

## 6. Discussion, Limitations, and Threats to Validity

- **Pre-rendered ablation vs. spontaneous live packing:** Section 5.3 pre-rendered all packs to isolate visual legibility with zero shell turns. In a live session on a short uncached task, invoking `agy-context pack` adds one CLI round-trip (`< 0.5 s` local Node.js render time plus one model turn). Re-measuring Section 5.1's spontaneous real-repo `N=3` suite at `7x11` end to end remains an open follow-up; until then, ACS retains conservative size floors (`>= 64 KiB` auto / `>= 24 KiB` CLI) so short lookups stay on plain text.
- **Canary stress density vs. typical repositories:** Our 7-file canary corpus intentionally concentrates confusable glyphs, bitwise expressions, and long wrapped lines into `123.9 KB`, making it a harsher legibility test than ordinary application code. Paired with Section 5.1's real-repository `N=3` results (`162 KB` to `265 KB`), the two studies bracket both real-world ROI and worst-case OCR failure modes.
- **Sample size and telemetry differences:** Non-flagship models in Section 5.3 and the matched transcript workloads in Section 4.2 ran at `N=1` per cell, complemented by `N=3` variance checks on flagship Neon, Carbon, real-repo VCP, and Iteration 8 of the 214-step audit. In Antigravity CLI telemetry, `claude-opus-5-5-high` reports extended thinking inside `output_tokens` (`thinking_tokens = 0`), whereas Gemini 4 reports `thinking_tokens` as an explicit subset of `output_tokens`; billable cost formulas weight total `output_tokens` uniformly across all models.
- **Pre-retry operational failures:** During the 37-run ablation, `v30_6x9_blind` triggered three headless print timeouts on Neon (`7m`, `10m`, `7m`) and one 5-hour quota exhaustion on Opus (`409.9 s`, `54,301` output tokens), while Carbon `v31_7x11_pure` iter 3 hit an immediate pre-run Gemini quota limit (`0` tokens, `2.1 s`). Across `v31_7x11`, `13/14` runs succeeded on initial launch (`14/14` once execution began, excluding Carbon iter 3's `0`-token pre-run quota rejection), and all five pre-retry rows remain preserved verbatim in `paper/data/visual-pack-ablation-37runs.jsonl`.
- **Single harness and security boundary:** All live runs executed on Google Antigravity (`agy` CLI `1.6.7`, Node.js `v22.19.0`, Linux x64). `PreToolUse` hooks enforce a single-OS-account cooperating-writer boundary rather than a kernel sandbox.
- **Drafting workflow provenance:** This manuscript followed the multi-stage structure of PaperOrchestra [Song et al., 2026] (raw experimental logs, outline, web-verified literature synthesis, antislop publication plotting, section drafting, and independent peer-review verification) with direct human approval at each design gate.

---

## 7. Conclusion and Reproducibility

Client-side context governance can cut coding-agent token burn and wall-clock latency simultaneously without modifying model weights, running resident MCP servers, or proxying API traffic, provided the delivery layer respects both prefix-cache compounding and reasoning-token economics. ACS-Transcript breaks triangular prefix compounding (`-81.9%` combined input+cache, `7.06x` forensic audit speedup) through universal `9,200`-byte bounded local retrieval, while Visual Context Pack's `7x11` geometry and calibrated `<= 60`-line verification rule flip optical code compression from a squinting liability into a Pareto improvement (`12/12` Gemini 4 exact `25/25`, `125/125` with slices across five models, `-24.3%` to `-30.5%` billable cost, `1.14x` to `1.28x` faster than native plain text).

Every table in Section 5.3 can be reproduced verbatim from the committed dataset and harness:

```bash
node scripts/bench-visual-pack.mjs --summarize paper/data/visual-pack-ablation-37runs.jsonl
node scripts/bench-visual-pack.mjs --self-test
```

### How to cite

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

---

## References

- Anthropic (2024). *Model Context Protocol (MCP)*. [modelcontextprotocol.io](https://modelcontextprotocol.io)
- Anthropic (2025). *Prompt Caching: Claude Platform Documentation*. [platform.claude.com](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)
- Anthropic Engineering (2025). *Effective Context Engineering for AI Agents*. [anthropic.com](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- Cambus, F. (2018). *Spleen: Monospaced Bitmap Fonts*. [github.com/fcambus/spleen](https://github.com/fcambus/spleen)
- Cheng, J., Liu, Y., Zhang, X., et al. (2026). *Glyph: Scaling Context Windows via Visual-Text Compression*. ACL 2026, pp. 37145-37158. [aclanthology.org/2026.acl-long.1722](https://aclanthology.org/2026.acl-long.1722/)
- Czyborra, R. and Hardy, P. (1998). *GNU Unifont*. [unifoundry.com/unifont](https://unifoundry.com/unifont/)
- Gim, I., Chen, G., Lee, S., et al. (2024). *Prompt Cache: Modular Attention Reuse for Low-Latency Inference*. MLSys 2024. [arxiv.org/abs/2311.04934](https://arxiv.org/abs/2311.04934)
- Google AI for Developers (2026). *Gemini Developer API Pricing, Context Caching, and Thinking Documentation*. [ai.google.dev/gemini-api/docs/pricing](https://ai.google.dev/gemini-api/docs/pricing)
- Jiang, H., Wu, Q., Lin, C.-Y., Yang, Y., and Qiu, L. (2023). *LLMLingua: Compressing Prompts for Accelerated Inference of Large Language Models*. EMNLP 2023, pp. 13358-13376. [aclanthology.org/2023.emnlp-main.825](https://aclanthology.org/2023.emnlp-main.825/)
- Jiang, H., Wu, Q., Luo, X., et al. (2024). *LongLLMLingua: Accelerating and Enhancing LLMs in Long Context Scenarios via Prompt Compression*. ACL 2024, pp. 1658-1677. [aclanthology.org/2024.acl-long.91](https://aclanthology.org/2024.acl-long.91/)
- Jimenez, C. E., Yang, J., Wettig, A., et al. (2024). *SWE-bench: Can Language Models Resolve Real-World GitHub Issues?* ICLR 2024 (Oral). [arxiv.org/abs/2310.06770](https://arxiv.org/abs/2310.06770)
- Kang, M., Chen, W.-N., Han, D., et al. (2026). *ACON: Optimizing Context Compression for Long-horizon LLM Agents*. ICML 2026. [arxiv.org/abs/2510.00615](https://arxiv.org/abs/2510.00615)
- Kwon, W., Li, Z., Zhuang, S., et al. (2023). *Efficient Memory Management for Large Language Model Serving with PagedAttention*. SOSP 2023, pp. 611-626. [doi.org/10.1145/3600006.3613165](https://doi.org/10.1145/3600006.3613165)
- Lee, I. Y., Yang, C., and Berg-Kirkpatrick, T. (2026). *Optical Context Compression Is Just (Bad) Autoencoding*. COLM 2026. [arxiv.org/abs/2512.03643](https://arxiv.org/abs/2512.03643)
- Li, Y., Dong, B., Guerin, F., and Lin, C. (2023). *Compressing Context to Enhance Inference Efficiency of Large Language Models*. EMNLP 2023, pp. 6342-6353. [aclanthology.org/2023.emnlp-main.391](https://aclanthology.org/2023.emnlp-main.391/)
- Lindenbauer, T., Slinko, I., Felder, L., Bogomolov, E., and Zharov, Y. (2025). *The Complexity Trap: Simple Observation Masking Is as Efficient as LLM Summarization for Agent Context Management*. NeurIPS 2025 DL4C Workshop. [arxiv.org/abs/2508.21433](https://arxiv.org/abs/2508.21433)
- Liu, N. F., Lin, K., Hewitt, J., et al. (2024). *Lost in the Middle: How Language Models Use Long Contexts*. TACL, 12:157-173. [aclanthology.org/2024.tacl-1.9](https://aclanthology.org/2024.tacl-1.9/)
- RTK AI Labs (2026). *RTK (Rust Token Killer): CLI Proxy for AI Coding Agent Token Reduction*. [github.com/rtk-ai/rtk](https://github.com/rtk-ai/rtk)
- Song, Y., Song, Y., Pfister, T., and Yoon, J. (2026). *PaperOrchestra: A Multi-Agent Framework for Automated AI Research Paper Writing*. arXiv:2604.05018. [arxiv.org/abs/2604.05018](https://arxiv.org/abs/2604.05018)
- teamchong (2026). *pxpipe: Local API Proxy for Visual Context Compression in AI Coding Agents*. [github.com/teamchong/pxpipe](https://github.com/teamchong/pxpipe)
- Wang, X., Li, B., Song, Y., et al. (2025). *OpenHands: An Open Platform for AI Software Developers as Generalist Agents*. ICLR 2025. [arxiv.org/abs/2407.16741](https://arxiv.org/abs/2407.16741)
- Wei, H., Sun, Y., and Li, Y. (2025). *DeepSeek-OCR: Contexts Optical Compression*. arXiv:2510.18234. [arxiv.org/abs/2510.18234](https://arxiv.org/abs/2510.18234)
- Xia, C. S., Deng, Y., Dunn, S., and Zhang, L. (2025). *Demystifying LLM-Based Software Engineering Agents*. Proc. ACM Softw. Eng. (FSE), 2:801-824. [doi.org/10.1145/3715754](https://doi.org/10.1145/3715754)
- Xing, L., Wang, A. J., Yan, R., Shu, X., and Tang, J. (2025). *Vision-centric Token Compression in Large Language Model*. NeurIPS 2025 (Spotlight). [arxiv.org/abs/2502.00791](https://arxiv.org/abs/2502.00791)
- Yang, J., Jimenez, C. E., Wettig, A., et al. (2024). *SWE-agent: Agent-Computer Interfaces Enable Automated Software Engineering*. NeurIPS 2024. [arxiv.org/abs/2405.15793](https://arxiv.org/abs/2405.15793)
- Zheng, L., Yin, L., Xie, Z., et al. (2024). *SGLang: Efficient Execution of Structured Language Model Programs*. NeurIPS 2024. [arxiv.org/abs/2312.07104](https://arxiv.org/abs/2312.07104)
