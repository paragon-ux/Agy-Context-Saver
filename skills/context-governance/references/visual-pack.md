# Visual Context Pack (`agy-context pack` & `transcript export --visual`)

Pack dense multi-file source code or pre-compaction transcripts into line-numbered full-body `1568x728` Spleen `5x8` PNG pages plus a deterministic code-tuned verbatim `factsheet.txt` (~2x fewer fresh input tokens and `-19%` to `-40%` est. billable tokens on Gemini 4 with 100% of function bodies preserved; zero proxy, zero OAuth interception, zero MCP schemas).

## When to Use Visual Packing vs. Plain `read_file`

- **Use `agy-context pack`** when ingesting `>= 64 KiB` of dense multi-file code (`>= 3` files or a large unfamiliar module) for **comprehension, architecture tracing, review, or finding existing helpers** (explicit CLI runs accept `>= 24 KiB` or `--force`; `>= 64 KiB` is the conservative spontaneous floor that clears dense-pixel thinking overhead).
- **Use plain text `read_file`** for small files (`< 64 KiB` spontaneous / `< 24 KiB` CLI), latency-sensitive 1-turn lookups, exact regex/boundary inspection, and **always before `edit_file`** (indentation, quotes, and single-pixel pairs such as `0`/`8` are not byte-safe off pixels alone).
- **Use `agy-context transcript export --visual`** to pack a **sanitized visual timeline index** (`>= 12 KiB` floor) for broad post-compaction orientation or cross-session handoffs (`--pre-compaction` finds the latest `CHECKPOINT` before applying `--limit`). Raw tool payloads and secrets stay excluded; every rendered row keeps `[Step N]` headers so you can fetch full step payloads via `agy-context transcript step <N>`.

## Commands

```bash
# Bulk code comprehension (>= 64 KiB spontaneous; >= 24 KiB explicit CLI)
agy-context pack lib/access-policy.mjs lib/backoff.mjs scripts/hook/task-guard.mjs
agy-context pack lib/ --include "*.mjs" --exclude "*.test.mjs"
agy-context pack --git                    # Uncommitted diff + untracked files
agy-context pack --diff HEAD~3 src/       # Scoped commit range diff

# Visual transcript handoff / post-compaction recovery
agy-context transcript export current --visual --pre-compaction
agy-context transcript export <old-uuid> --visual --start 0 --end 180
```

## Reading Emitted Pages

1. Inspect the inline `factsheet.txt` printed by the command (verbatim `CONST = expr`, `*_RE = /.../flags`, Python/Go/Rust loop bounds, paths, SHAs, and non-ASCII Unicode spillover lines; verify any dropped literals if a cap notice appears).
2. Load all emitted `page-NNN.png` files in **one parallel turn** with native `read_file` and `ImageOptions: { MediaResolution: "high" }` (`~7 ms` local, zero cloud safety checks). Indentation-sensitive files (`.py`, `.yaml`, `.yml`, `Makefile`, `.hs`, `.nim`) preserve line breaks automatically.
3. Before calling `edit_file`, run a targeted text `read_file(StartLine, EndLine)` using the `<N>|` line numbers shown on the PNG.

## Model Profiles, Hooks & Kill Switch

- **Supported Tier-1 profiles:** `PreToolUse` auto-injects `--model` onto `agy-context pack` and `transcript export --visual` from the active session (falling back to the trailing `transcript.jsonl` model). `gemini` (`<= 1568x728`, bare `5x8`) covers `gemini-4-*`, `gemini-helium`, `gemini-3.6/3.7/3.8-flash`, and `gemini-pro-orchestrator`; `claude-spaced` (`+2px` row spacing) covers `claude-opus-5-6` and `claude-fable-5-1/5-2` (`claude-fable-5` uses bare `5x8`). Unsupported weak readers (`claude-sonnet-5-5`, `claude-haiku-*`, `gpt-*`, `grok-*`) decline unless `--force` is passed.
- **Mode control (`AGY_PX_MODE`):** `auto` (default) enables `read_many_files` auto-pack (`>= 64 KiB` on verified Tier-1 models; fails closed when model is unknown) and CLI `pack`. `manual` disables `read_many_files` auto-pack while keeping explicit CLI `pack`. `off` (`0`/`false`/`none`/`disabled`) disables both auto-pack and CLI `pack` unless `--force` is passed.
- **Long `>150k` sessions & multi-agent workflows (AOR/ASQ):** If a main session is already heavy (`>150k` tokens), run `pack` / `export --visual` inside a short-lived `research` subagent and return a compact pure-text brief so images do not stay pinned. In Agy-Squad or orchestrated reviews, cite both `manifest.json` and the `page-NNN.png` reads (plus targeted text `read_file` before edits) as scope inspection evidence.

## Security & Hygiene

- Respects `.gitignore` in Git repos and skips secret files (`.env*`, `*.pem`, `*.key`, `id_rsa*`, `id_ed25519*`, `*credentials*`, `*secrets*`, `*.tfstate*`), lockfiles, minified bundles, binaries, `.system_generated/`, state dir, native conversation DBs, `~/.gemini/config/`, `~/.gemini/transcripts/`, and symlink escapes.
- Content-addressed pack folders write to `<ownBrainDir>/scratch/px/` (or `~/.gemini/cache/agy-context-px/` outside sessions, removed on `uninstall`), auto-pruning past 20 packs or 24 hours. `self-only` children stay confined to own `scratch/` for `--out-dir`.

## See Also

* [Sanitized & User Export (`export`)](transcript-export.md)
* [File, Spillover & Config Guards](file-and-config-guards.md)
* [Reading & Step Extraction (`read`, `step`)](transcript-read-step.md)
* [Wiki Home](../SKILL.md)
