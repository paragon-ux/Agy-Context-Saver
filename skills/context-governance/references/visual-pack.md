# Visual Context Pack (`agy-context pack` & `transcript export --visual`)

Pack dense multi-file code or pre-compaction transcripts into line-numbered `1568x728` Spleen `5x8` rendered at `7x11` PNG pages (`222` cols with token- and line-boundary-aware wrapping; `20`-page default / `32` hard cap) plus a deterministic verbatim `factsheet.txt` (~2x fewer fresh input tokens and `-17.4%` to `-40.1%` est. billable at `1:0.1:5` on Gemini 4 with full function bodies; zero proxy, zero MCP).

## When to Use Visual Packing vs. Plain `read_file`

- **Use `agy-context pack`** for `>= 64 KiB` of dense multi-file code (`>= 3` files or a large module; `>= 24 KiB` explicit CLI or `--force`) when doing **comprehension, architecture tracing, review, or helper lookup**.
- **Use plain text `read_file`** for small files (`< 64 KiB` spontaneous / `< 24 KiB` CLI), latency-sensitive 1-turn lookups, exact regex/boundary inspection, exhaustive byte-exact audits, and **always before `edit_file`** (pixel reads are not byte-safe for edits).
- **Never re-read a packed file in full:** After `pack`, restrict text `read_file` to narrow slices (`<= 60` lines) around exact lines you will edit, quote verbatim, or verify. If a task requires byte-exact reading of an entire file, **skip `pack` and use plain `read_file` directly** so you do not pay twice.
- **Use `agy-context transcript export --visual`** to pack a **sanitized visual timeline index** (`>= 12 KiB` floor) for post-compaction orientation (`--pre-compaction` slices up to the latest `CHECKPOINT` before `--limit`). Keeps `[Step N]` headers so you can fetch payloads via `agy-context transcript step <N>`.

## Commands

```bash
agy-context pack lib/access-policy.mjs lib/backoff.mjs scripts/hook/task-guard.mjs
agy-context pack lib/ --include "*.mjs" --exclude "*.test.mjs"
agy-context pack --git                    # Uncommitted diff + untracked files
agy-context pack --diff HEAD~3 src/       # Scoped commit range diff
agy-context pack --set-mode manual        # Terminal-only default (auto|manual|off)
agy-context transcript export current --visual --pre-compaction
```

## Reading Emitted Pages

1. Inspect inline `factsheet.txt` (`CONST = expr`, `*_RE`, Rust LazyLock/OnceLock/lazy_static! regexes, `[SYMBOLS]`, Go/Rust/Python/TS constants & loop bounds, paths, SHAs, and non-ASCII Unicode lines; verify dropped literals if capped).
2. Load all `page-NNN.png` files in **one parallel turn** via `read_file` with `ImageOptions: { MediaResolution: "high" }`. Indentation-sensitive files (`.py`, `.yaml`, `.yml`, `Makefile`, `.hs`, `.nim`) pack into 3 indentation-preserving columns; `git diff` packs into 2 columns with line breaks preserved.
3. Never guess un-factsheeted inline literals, magic numbers, string comparisons, or comments from pixels. Before calling `edit_file`, quoting exact syntax, or tracing exact un-factsheeted values, run a narrow text `read_file(StartLine, EndLine)` (`<= 60` lines) using the `<N>|` line numbers on the PNG; never re-read the entire packed file.

## Model Profiles, Modes & Long Sessions

- **Supported models (Gemini 4 family):** `PreToolUse` auto-injects `--model` from the active session (or trailing `transcript.jsonl`) and fails closed when unknown. The `gemini` profile (`<= 1568x728`, `7x11`, `222` cols, `20`-page default / `32` hard cap) covers Gemini 4 (`gemini-4-*` excl. `lite`), `gemini-helium`, `gemini-neon`, `gemini-carbon`, `gemini-hydrogen` (Hydrogen), `gemini-argon`, and `Orchestrator (Neon|Carbon)`. Non-Gemini-4 models (Claude, Gemini 3.x, GPT) decline unless `--force` is passed (`--force` on Claude uses `+2px` spaced rows).
- **Mode control (`AGY_PX_MODE` / `--set-mode`):** Precedence is `AGY_PX_MODE` env > `<stateDir>/px-config.json` (set from a user terminal via `agy-context pack --set-mode <auto|manual|off>`, blocked in active sessions) > `auto`. `auto` enables `read_many_files` auto-pack (`>= 64 KiB`) and CLI `pack`. `manual` disables auto-pack and triggers confirmation (`force_ask`) for CLI `pack` and `transcript export --visual`. `off` (`0`/`false`/`none`/`disabled`) hard-denies visual packing inside `PreToolUse` (no `--force` bypass).
- **Heavy `>150k` sessions & Agy-Orchestrator / Agy-Squad:** Above `150k` context tokens, run `pack` / `export --visual` inside a short-lived `research` subagent and return a compact text brief so vision tiles do not stay pinned in main context (under a parent `deny`/`self-only` policy, `pack` on workspace code still works while `export <parentId> --visual` requires `--allow`). In Agy-Squad or orchestrated reviews, cite `manifest.json` and `page-NNN.png` reads alongside targeted text `read_file` before edits.

## Security & Hygiene

- Enforces `.gitignore` (fail-closed in Git repos; initialized submodules use own Git rules), rename/copy-aware diff filtering (`-M -C --name-status -z`), per-file patch classification, and path-based secret skips (`.env*`, `*.tfvars*`, `*.pem`, `*.key`, `id_rsa*`, `id_ed25519*`, `secrets/`/`credentials/`/`private-keys/`), plus lockfiles, binaries, `.system_generated/`, state dir, native DBs, `~/.gemini/config/`, `~/.gemini/transcripts/`, and symlink/junction escapes. Verifies compressed and raw SHA-256 of `assets/spleen-5x8-gray.bin.gz` at load.
- Managed packs write to `<ownBrainDir>/scratch/px/` (or `~/.gemini/cache/agy-context-px/` in standalone terminals; sentinel-verified packs removed on `uninstall`), auto-pruning past 20 packs or 24h. `self-only` children stay confined to own `scratch/` for `--out-dir`.

## See Also

* [Sanitized & User Export (`export`)](transcript-export.md)
* [File, Spillover & Config Guards](file-and-config-guards.md)
* [Reading & Step Extraction (`read`, `step`)](transcript-read-step.md)
* [Wiki Home](../SKILL.md)
