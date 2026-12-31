# File, Spillover, Brain & Config Guards (Layer 2 & 3)

Use this page for `read_file` bounds, workspace discovery, spillover and completed task log inspection, Antigravity brain directory boundaries, user config protection, and benchmark guards.

## Workspace Discovery and `read_file` Bounds

* **Native discovery:** `grep_search`, `find_by_name`, and `list_dir` work on workspace paths and are blocked on `.system_generated/`, `getStateDir()`, and protected brain roots.
* **Unbounded `read_file`:** Allowed on ordinary files `<= 800` lines and `<= 45 KiB`, safe media (`.png`, `.jpg`, `.webp`, `.pdf`, audio/video), and special files (`SKILL.md`, `AGENTS.md`, `CLAUDE.md`, customization rules/skills, Antigravity MCP files, permitted brain artifacts, own non-symlink `.system_generated/swarm/plan.json` for read/write/edit, `swarm_view/`, `.gemini/config/`).
* **Larger files (`> 800` lines or `> 45 KiB`):** Pass explicit `StartLine`/`EndLine` slices up to `800` lines (EOF-clamped up to `1 MiB`; single-bound supported; batch independent slices in parallel). `read_many_files` auto-packs eligible `>= 64 KiB` workspace code on verified Tier-1 vision models (`AGY_PX_MODE=auto`, see [Visual Context Pack](visual-pack.md)) or denies for bounded `read_file` slices; ordinary files require line bounds when passing `ByteOffset`.
* **Choose by task & group edits:** Read a `620`-line / `30 KiB` file once unbounded if you need most of it, or read a known range directly. On larger files, locate sections with `grep_search`/`rg -n` then batch parallel slices. Gather related definitions and callers first, apply related edits in one patch, and verify once.

## Spillovers and `COMPLETED` Task Logs

Own non-symlink `.system_generated/steps/<step>/output.txt` spillovers and `COMPLETED` `tasks/<taskId>.log` files support three inspection paths:

| File Size | Allowed Inspection |
| --- | --- |
| `<= 800` lines and `<= 45 KiB` | Unbounded single-shot `read_file` (no `ByteOffset`) or single unchained `rtk read <path>`. |
| `> 800` lines or `> 45 KiB` | Bounded `read_file` slices (`<= 800` lines) or unchained `rtk read <path> --head-lines 800` / `--tail-lines 800`. |
| Shell auto-rewrite & fallback | `cat` / `head -n 800` / `tail -n 800` on allowed spillovers/completed logs auto-rewrite to `rtk read`; if RTK is unavailable, use `read_file` or a single bounded `head -n 800` / `tail -n 800`. |

## Brain Directories, User Configs & Benchmark Guard

| Target | Top-Level Unrestricted Session | Child / Restricted Session |
| --- | --- | --- |
| `.system_generated/` (except own `swarm/plan.json`) & `getStateDir()` | Hard `deny` | Hard `deny` |
| Own brain `scratch/`, `browser_sandbox/`, `swarm_view/` | Allowed (including nested `logs/`/`tasks/`/`steps/`); `..`, `$`, dotfiles, `.system_generated/`, `transcript*.jsonl` denied | Same allowed subdirs; same denied tokens |
| Non-symlink `~/.gemini/{config,antigravity*}/{mcp_config.json,config.json}` | `force_ask` (native edits and non-destructive shell edits such as `cp`, `install`, in-place `sed`) | Hard `deny` |
| Global `hooks.json`, `*.bak`, plugin files, symlinks, destructive shell verbs (`rm`, `mv`, `ln`, `truncate`, `shred`, `dd`, `chmod`, `chown`, `find`) on protected dirs | Hard `deny` | Hard `deny` |
| `benchmarks/`, `evaluation/`, `evaluators/`, `scoring/`, `ground_truth/`, `prompt_templates/` | `force_ask` (opt out in non-eval repos with `AGY_DISABLE_BENCHMARK_GUARD=1`) | `force_ask` (`AGY_DISABLE_BENCHMARK_GUARD=1` does NOT opt out restricted children) |

## See Also

* [RTK Pre-Gate, Tests & Lifecycle](rtk-and-lifecycle.md)
* [Tasks, Watchdogs & Timers](tasks-and-timers.md)
* [Structured Analysis & DB Fallback (`analyze`, SQLite)](transcript-analyze-db.md)
* [Transcript CLI Rules & Anti-Truncation](transcript-cli-rules.md)
* [Wiki Home](../SKILL.md)
