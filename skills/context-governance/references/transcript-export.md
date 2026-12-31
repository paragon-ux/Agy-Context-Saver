# `agy-context transcript export`

Use this page to create an agent-safe redacted handoff index (`--sanitized`), a visual PNG timeline index (`--visual`), or a user-requested human-readable Markdown archive (`--user-export`).

## Commands (Alias: `dump`)

```bash
agy-context transcript export [<id>] [--id <conv[,conv...]>] [--parent <id>] --sanitized [--start N] [--end N] [--limit N] [--full] [--max-chars N] [--out|--output <path>] [--file <path>] [--json]
agy-context transcript export [<id>] [--id <conv[,conv...]>] [--parent <id>] --visual [--pre-compaction] [--model <id>] [--max-pages N] [--out-dir <dir>] [--force] [--start N] [--end N] [--limit N] [--file <path>] [--json]
agy-context transcript export [<id>] [--id <conv[,conv...]>] [--parent <id>] --user-export [dir] [--level 1|2|3] [--include-thinking] [--redact] [--redact-paths] [--start N] [--end N] [--limit N] [--file <path>] [--json]
```

## Choosing a `--user-export` Detail Level

Invoke `--user-export` only when the user explicitly requests it. Add `--include-thinking` when reasoning blocks are requested.

| User Request | Flag | Included Content |
| --- | --- | --- |
| "Export just our conversation" | `--level 1` (`Conversation`) | User requests (XML wrappers stripped outside fenced code blocks), assistant prose, and subagent responses; omits `SYSTEM_MESSAGE`, checkpoints, tool calls, tool outputs, and empty steps. |
| "Export this session" / handoff | `--level 2` (`Context`, default) | Level 1 plus cleaned `SYSTEM_MESSAGE`, `CHECKPOINT` badged `[auto-compact]` or `[manual /compact]`, error-marked steps, and compact `Tool Activity` (`name` plus summary or safe metadata hint). |
| "Export everything, including tool results" | `--level 3` (`Full`) | All step types (including unknown future types and badged checkpoints), structured fenced JSON tool call blocks, raw XML wrappers, and fenced tool outputs. |

## `--sanitized` vs. `--user-export` Rules

| Aspect | `--sanitized` | `--user-export` |
| --- | --- | --- |
| Audience | Agent-safe handoff index (`no force_ask`, subagent-safe). | User-only readable Markdown archive (top-level `force_ask`, child-denied). |
| Output limits | `9,200` B inline; `512 KB` via piped `--full` or literal `--out`/`--output <path>`. | Writes non-overwriting indexed `<convId>[-N].md` files directly to disk. |
| Destination | Workspace `--out` allowed; refuses `~/.gemini/transcripts`. | In chat: locked to `~/.gemini/transcripts` (auto-created after approval). Standalone terminal: defaults to `~/.gemini/transcripts` or accepts an existing safe custom directory (`~/`, local, or WSL path). |
| Mutual exclusions | Mutually exclusive with `--visual` and `--user-export`. | Mutually exclusive with `--sanitized`, `--visual`, `--out`, `--full`, and `--max-chars`. |

* **Visual timeline (`--visual`):** Renders up to `500` sanitized steps (`>= 12 KiB` default floor; `--pre-compaction` slices up to the latest `CHECKPOINT`) into `<= 1568x728` PNG pages + `factsheet.txt` under own `scratch/px/` (or `--out-dir`, confined to own `scratch/` in `self-only`). Mutually exclusive with `--sanitized`, `--user-export`, `--out`, `--full`, and `--max-chars`; prompts in `manual` mode and denies in `off` mode inside `PreToolUse`. See [Visual Context Pack](visual-pack.md).

## Limits and Gotchas

* **Subagent transcripts:** `--level 1` omits `SYSTEM_MESSAGE`, which drops a subagent's initial task brief. Keep default `--level 2` for subagents.
* **Redaction:** Pass `--redact` and `--redact-paths` before sharing externally (best-effort; review output). Without `--redact`, ACS warns on stderr if potential secrets appear.
* **Step limits & receipts:** `--limit N` counts retained steps after level filtering. Receipts and footers report `level`, `levelName`, and `omittedSteps`, and partial batch failures list already-written files.
* **Log fallback & layout:** Preserves layout, balances Markdown fences/HTML comments, emits bold metadata headers (with a compact-source warning if `transcript_full.jsonl` is absent), and falls back to contained `logs/chunks/` when primary logs are missing.
* **Access & filesystem boundaries:** Direct agent mutations to `~/.gemini/transcripts` are hard-denied, and restricted child sessions (`deny`/`self-only`) are blocked from reading `~/.gemini/transcripts`. Non-overwriting exports require hard-link support on the target filesystem (some WSL DrvFS mounts fail if hard links are unsupported).

## See Also

* [Visual Context Pack (`pack`, `export --visual`)](visual-pack.md)
* [Transcript Access Policies (`access`)](access-policy.md)
* [Transcript CLI Rules & Anti-Truncation](transcript-cli-rules.md)
* [Reading & Step Extraction (`read`, `step`)](transcript-read-step.md)
* [Wiki Home](../SKILL.md)
