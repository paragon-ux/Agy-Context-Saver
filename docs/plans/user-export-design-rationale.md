# User Transcript Export (`--user-export`) Design Rationale

## Decision

Lock in-chat `--user-export` to a single fixed, user-created directory (`<profileHome>/.gemini/transcripts`) with full agent mutation protection, restricted-child read blocking, `--out` refusal inside that directory, and a verified `+758` net production line diff (under a `<= +760` cap) against base commit `9f64e98`.

## Trade-Off Analysis

### Why a fixed directory was not the first proposal

1. **Reversing a configurable-path option:** A dedicated protected JSON config file (`~/.gemini/config/agy-context-saver.json`) lets users pick a custom directory once outside chat. Hardcoding `~/.gemini/transcripts` drops custom in-chat path configuration.
2. **No custom in-chat destinations:** Locking chat exports to `~/.gemini/transcripts` means an in-chat user cannot target another drive (`D:\transcripts`), a cross-environment WSL path from Windows (`\\wsl.localhost\Ubuntu\...`), or a synced notes folder without running the CLI from a standalone terminal or moving the exported file afterward.
3. **Keeping script-level mutation protection:** An earlier tight-budget variant dropped `node -e` and `python -c` mutation checks to save lines, which would have left a script-based mutation bypass against `~/.gemini/transcripts`.

### Why the fixed directory with full mutation protection is stronger here

- **Zero config attack surface or setup friction:** There is no JSON config file to parse, size-cap, symlink-check, protect against agent creation or tampering, or maintain in docs. One-time setup is just creating `~/.gemini/transcripts` manually outside chat (for example `mkdir -p ~/.gemini/transcripts`).
- **No grant destination replay risk by construction:** Because in-chat exports accept only one canonical destination (`<profileHome>/.gemini/transcripts`), a pending or user-denied `force_ask` capability grant cannot be replayed against a different directory.
- **Full mutation and read-isolation protection within the `<= +760` net production line cap (`+758` verified):** Dropping the JSON config reader and grant-directory plumbing frees enough room to keep full mutation guards against `<profileHome>/.gemini/transcripts` even before the directory exists: native file tools (`write_file`, `write_to_file`, `edit_file`, `replace_file_content`, `multi_replace_file_content`), `--out` refusal inside `<profileHome>/.gemini/transcripts`, shell write redirects and file/directory mutation verbs (`rm`, `mv`, `cp`, `ln`, `tee`, `sed -i`, `perl -i`, `truncate`, `shred`, `dd`, `chmod`, `chown`, `mkdir`, `md`, `rmdir`, `touch`, `new-item`, `set-content`, `add-content`, `out-file`, `rsync`, `tar`, `zip`, `unzip`, `curl`, `wget`, `git clone`/`init`), `cd`/`pushd`/`popd` and `env -C` tracking for relative writes, destructive ancestor operations, piped/here-string/process-substitution/`find -exec`/`xargs` shell wrappers, and code-interpreter (`node`, `bun`, `deno`, `python`, `perl`, `ruby`, `php`, `pwsh`, heredocs, upstream pipes) filesystem mutations. The hook also blocks restricted child sessions (`deny` and `self-only`) from reading `<profileHome>/.gemini/transcripts` through native inspection tools, shell commands (including recursive readers, `git grep`, globs, and `xargs`), and written child scripts, while top-level sessions keep read access.
- **Standalone terminal flexibility preserved:** Outside Antigravity chat (no caller session ID set), bare `--user-export` targets existing `~/.gemini/transcripts`, while `--user-export <existing-dir>` accepts any safe already-existing non-symlink directory (including exact leading `~/` expansion and local WSL UNC paths, while blocking `~/.ssh`, `~/.gnupg`, `~/.aws`, `~/.kube`, protected Antigravity/state/brain/git/benchmark roots, symlinks, unexpanded shell variables, `..`, remote UNC/device paths, and filesystem roots).

## Rule of Thumb

- Choose a protected config file (`<= +860` net production lines) only if users require custom, cross-drive, or cross-environment export folders directly from chat.
- Choose the fixed `~/.gemini/transcripts` directory with full mutation and restricted-child read protection (`<= +760` net production lines, `+758` verified) when one predictable export folder in chat is sufficient and minimal code surface is the priority.
