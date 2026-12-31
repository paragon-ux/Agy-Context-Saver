# Visual Context Pack (`agy-context pack` & `transcript export --visual`)

Pack dense multi-file source code or pre-compaction transcripts into WYSIWYG `1568x720` Spleen `5x8` PNG pages plus a deterministic code-tuned verbatim `factsheet.txt` (~5x fewer input tokens on Gemini 4 with 100% of function bodies preserved; zero proxy, zero OAuth interception, zero MCP schemas).

## When to Use Visual Packing vs. Plain `read_file`

- **Use `agy-context pack`** when ingesting `>= 24 KiB` of dense multi-file code (`>= 3` files or a large unfamiliar module) for **comprehension, architecture tracing, review, or finding existing helpers**.
- **Use plain text `read_file`** for small files (`< 24 KiB` total), exact regex/boundary inspection, and **always before `edit_file`** (indentation, quotes, and single-pixel pairs such as `0`/`8` are not byte-safe off pixels alone).
- **Use `agy-context transcript export --visual`** to pack a **sanitized visual timeline index** for broad post-compaction orientation or cross-session handoffs (`--pre-compaction` finds the latest `CHECKPOINT` before applying `--limit`). Raw tool payloads and secrets stay excluded for transcript isolation; every rendered row keeps `[Step N]` headers so you can fetch full step payloads via `agy-context transcript step <N>`.

## Commands

```bash
# Bulk code comprehension (>= 24 KiB combined)
agy-context pack lib/access-policy.mjs lib/backoff.mjs scripts/hook/task-guard.mjs
agy-context pack lib/ --include "*.mjs" --exclude "*.test.mjs"
agy-context pack --git                    # Uncommitted diff + untracked files
agy-context pack --diff HEAD~3            # Commit range diff

# Visual transcript handoff / post-compaction recovery
agy-context transcript export current --visual --pre-compaction
agy-context transcript export <old-uuid> --visual --start 0 --end 180
```

## Reading Emitted Pages

1. Inspect the inline `factsheet.txt` printed by the command (verbatim `CONST = expr`, `*_RE = /.../flags`, loop bounds, paths, SHAs, and non-ASCII Unicode spillover lines).
2. Load all emitted `page-NNN.png` files in **one parallel turn** with native `read_file` and `ImageOptions: { MediaResolution: "high" }` (`~7 ms` local, zero cloud safety checks).
3. Before calling `edit_file`, run a targeted text `read_file(StartLine, EndLine)` using the `<N>|` line numbers shown on the PNG.

## Model Profiles, Hooks & Kill Switch

- **Supported Tier-1 profiles:**
  - `gemini` (`1568x720`, bare `5x8`, default): `gemini-4-*`, `gemini-helium`, `gemini-3.6/3.7/3.8-flash`, `gemini-pro-orchestrator`.
  - `claude-spaced` (`1568x720`, `+2px` row spacing): `claude-opus-5-6`, `claude-fable-5-1`, `claude-fable-5-2` (`claude-fable-5` uses bare `5x8`).
  - Unsupported weak dense-pixel readers (`claude-sonnet-5-5`, `claude-haiku-*`, `gpt-*`, `grok-*`) decline packing unless `--force` is passed.
- **`read_many_files` auto-pack:** On surfaces that expose `read_many_files`, `PreToolUse` automatically packs eligible `>= 24 KiB` workspace code batches on Tier-1 models into `<ownBrainDir>/scratch/px/pack-<hash>/` and returns the PNG paths + factsheet. Set `AGY_PX_MODE=off` to disable auto-pack while keeping explicit `agy-context pack`.
- **Long `>150k` sessions (Subagent Visual Digest):** If a main coding session is already heavy (`>150k` tokens), run `pack` / `export --visual` inside a short-lived `research` subagent and return a compact pure-text brief so images do not remain pinned in a marathon session.

## Security & Hygiene

- Enforces the same `lib/path-guards.mjs` and Parent Transcript Isolation boundaries as Core ACS: refuses `.system_generated/`, state dir, native conversation SQLite DBs, `~/.gemini/config/`, `~/.gemini/transcripts/`, binary/minified/lockfiles, and symlink escapes.
- Content-addressed pack folders under `<ownBrainDir>/scratch/px/` auto-prune past 20 packs or 24 hours.

## See Also

* [Sanitized & User Export (`export`)](transcript-export.md)
* [File, Spillover & Config Guards](file-and-config-guards.md)
* [Reading & Step Extraction (`read`, `step`)](transcript-read-step.md)
* [Wiki Home](../SKILL.md)
