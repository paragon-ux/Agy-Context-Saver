# Structured Analysis & DB-Only Fallback (`analyze`, SQLite)

Use this page for local `jq` filtering, counting, and joins over normalized JSONL records (`analyze`), or for read-only SQLite diagnostics when required evidence is absent from JSONL.

## 1. `agy-context transcript analyze`

Runs a bounded `jq` 1.7/1.8 filter over an array of normalized physical transcript records when one computation is cheaper than fetching many steps.

```bash
agy-context transcript analyze current --jq 'length'
agy-context transcript analyze <id> --jq '[.[] | select(.status=="ERROR" or .detectedError==true) | {fileOrdinal,step_index}]'
agy-context transcript analyze <id> --jq64 <unpadded-base64url-UTF8-expression>
```

Use `--jq64` to avoid `cmd.exe` or shell quoting ambiguity; both `--jq` and `--jq64` require the same hook authorization.

### Normalized Record Schema

Guard optional fields with `// []`, `// ""`, or `?`. Top-level `thinking` and unlisted keys are omitted; results are not sanitized.

| Category | Available Keys |
| --- | --- |
| Identity & type | `fileOrdinal`, `step_index` (may be `null` or duplicate), `type` (`USER_INPUT`, `PLANNER_RESPONSE`, `GENERIC`, `SYSTEM_MESSAGE`, `CHECKPOINT`), `status`, optional `source`, `created_at` |
| Telemetry | `model`, `input_tokens`, `output_tokens`, `cache_read_tokens`, `compactionKind` (`"auto"` / `"manual"`) |
| Payloads & flags | `exit_code`, `content`, `tool_calls`, `truncated_fields`, `upstreamTruncated`, `hookRewritten`, `detectedError`, `maskedError` |

### `analyze` Limits and Gotchas

* No external pipes, redirects, `--out`, or `\(...)` string interpolation (use `+` and `tostring`; quoted search strings such as `\\(` or `#` are allowed).
* Pre-filter whole records (or filter by `step_index`) before `split("\n")[] | select(test(...))` because `jq` recompiles regexes on every call; use `query` for full-transcript regex search.
* Source and normalized input cap at `16 MiB` each; filter timeout is `5 s`. Success JSON returns `{ source, records, incompleteTrailingRecordOmitted, results }`.
* Single top-level arrays exceeding `9,200` bytes (up to `64 KiB` raw `jq` stdout) auto-clamp and exit `0` with `clamped: true`, `shownItems`, `totalItems`, and `next: ".[K:]"` (append `| .[K:]` to continue).
* Oversized scalars, non-array objects, multi-value streams, and single items over `9,200` bytes (`<= 64 KiB` raw) fail closed with exact byte counts; `> 64 KiB` raw outputs fail closed reporting `65,536` bytes. Omit raw `content`/`tool_calls` arrays and use `step` for full payloads.
* Count records vs. unique steps explicitly, and stop on authorization, integrity, or unknown-source failures without retrying or reading raw logs.

## 2. DB-Only Read-Only SQLite Fallback

Use ACS JSONL tools first. Read-only SQLite is allowed only for JSONL-missing evidence (HTTP 429 quota gaps, `[hook-rewritten]` post-hook effective args, or pre-fork rows).

| Rule | Details |
| --- | --- |
| Allowed callers | Verified unrestricted sessions in `open` mode (top-level sessions, policy owners, and unrestricted or `--allow` / `[agy-transcript-access: allow]` approved children). Missing caller identity and restricted children (`deny`, `self-only`, unmatched `allowlist`, corrupt policy) are hard-denied on read and write. |
| Allowed read-only open | `python3` `sqlite3.connect("file:...?mode=ro", uri=True)` (literal URI), `sqlite3 -readonly`, or Node `new DatabaseSync(path, { readOnly: true })`. Print targeted excerpts (`<= 4 KB`); never infer hook rewrites from local source. |
| Covered DB paths | `~/.gemini/antigravity{,-cli,-ide}/{conversations,annotations,chapter_titles}`, `conversation_summaries.db*`, `*_summaries_proto.pb`. |
| Hard-denied everywhere | Any mutation, non-read-only open, `immutable=1` or `nolock=1` URI flags, and bulk copy/archive/dump (`cp`, `tar`, `zip`, `rsync`, SQLite `.backup`/`.dump`). |

## See Also

* [Reading & Step Extraction (`read`, `step`)](transcript-read-step.md)
* [Searching & Outlines (`query`)](transcript-query.md)
* [Transcript Access Policies (`access`)](access-policy.md)
* [Wiki Home](../SKILL.md)
