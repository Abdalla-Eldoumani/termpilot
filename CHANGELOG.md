# Changelog

All notable changes to termpilot are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project follows semantic versioning.

## [0.1.0-alpha.1] - 2026-12-27

### Fixed

- The last lines of a program's output could go missing. With a few thousand lines of it, they usually did.
- `terminal_wait_for` with `prompt` came back at once, on the prompt that was already there. It now wants the cursor at a prompt that came after the last input. `idle` no longer counts a program that hasn't printed anything.
- `since_last` returned empty rows. It starts at the first row that changed, and a row keeps its ref while it's in the history.
- Snapshots and screenshots use the new size after `terminal_resize`.
- Programs that have finished no longer count against `TERMPILOT_MAX_SESSIONS`.
- `termpilot-mcp --version` prints the version and stops.
- The tool list is valid JSON Schema 2020-12, which some clients insist on.
- `grep -rn reboot kernel` is no longer refused as a power-off.

### Security

- Closing a session, or the client going away, ends everything that was started in it, background jobs included.
- `/usr/bin/sudo` and `bash -c "sudo ..."` are refused like `sudo`.
- In allowlist mode the whole command has to be on the list, and a call can't set `PATH` or other variables that change what runs.
- A relative `cwd` counts from the workspace root, and the session starts in the folder that was checked.
- Patterns from the client stop after two seconds. One bad pattern could hang the server.
- Sizes, timeouts, text and pictures have upper limits.
- The audit log is readable by you only.

### Added

- `rows_left_out` in every snapshot, and `max_lines` for `terminal_run`.
- Every parameter has a description, and each tool says whether it only reads.
- `termpilot-mcp` as a command, next to `termpilot`.
- `scripts/reliability.mjs`, which counts how often the awkward cases come back right.

## [0.1.0-alpha.0] - 2026-05-04

The first public alpha. Stdio-only MCP server with the ten core tools, default-conservative security posture, and platform coverage for Linux, macOS, and Windows on Node 20 and 22.

### Added

- Ten MCP tools, each with a Zod-validated input schema and a JSON Schema generated for the protocol surface.
  - `terminal_open`: spawn a session with optional `args`, `cwd`, `env`, `cols`, `rows`, `name`, `prompt_regex`. Returns the initial snapshot with the session id.
  - `terminal_close`: terminate a session. SIGTERM with a two-second SIGKILL escalation. Returns the final snapshot.
  - `terminal_list`: enumerate active and recently-exited sessions. Returns YAML metadata only, never buffer contents.
  - `terminal_resize`: change `cols` and `rows`. Returns an updated snapshot.
  - `terminal_type`: send literal text to a session. Optional `submit: true` appends a carriage return.
  - `terminal_press`: send named keys (Enter, Tab, Esc, Backspace, Delete, arrows, Home, End, PageUp, PageDown, F1-F12, Shift-Tab, Ctrl-X, Alt-X).
  - `terminal_snapshot`: capture screen state as YAML with stable line refs. Optional `include_styles`, `max_lines`, `since_last`.
  - `terminal_wait_for`: block until a predicate matches (`text`, `regex`, `prompt`, `idle`, `exit`, `any_of`, `all_of`). Returns the snapshot at fire time; throws on timeout with the snapshot in the error.
  - `terminal_screenshot`: render the current buffer to PNG. Themes `dark` and `light`, optional `font_size` and `font_family`. Honors 256-color and truecolor cells plus bold/italic/underline/inverse.
  - `terminal_run`: open + optional input + wait + close in one call. Default predicate is `exit`, default timeout 60 seconds.
- Security posture, documented in `SECURITY.md`.
  - Policy modes: `unrestricted`, `warn` (default), `denylist`, `allowlist`.
  - Workspace containment via realpath comparison (symlink-resistant).
  - Privileged-command refusal on `sudo`, `doas`, `su`, `pkexec`, `runuser`, even in `unrestricted` mode unless `TERMPILOT_ALLOW_PRIVILEGED=true`.
  - Dangerous-pattern detector: `rm -rf` (combined- and split-flag), fork bombs, `dd` to/from block devices, `mkfs` on `/dev/`, `chmod -R 000 /`, pipe-to-shell from network, redirects to block devices, system power-off commands.
  - Resource caps: `TERMPILOT_MAX_SESSIONS` (default 16), `TERMPILOT_MAX_OUTPUT_BYTES` (default 1 MiB), `TERMPILOT_SESSION_TIMEOUT_MS` (default 30 minutes).
  - Environment allowlist: only `PATH`, `HOME`, `USER`, `LANG`, `LC_ALL`, `TERM`, `SHELL` inherit by default; user-provided env always overrides.
  - Append-only JSONL audit log when `TERMPILOT_AUDIT_LOG` is set; one entry per refused attempt and one entry per session exit with `exit_code` and `duration_ms`.
- Cross-platform support: macOS (arm64, x64), Linux (x64, arm64), Windows (ConPTY).
- Public docs: `README.md`, `SECURITY.md`, `CONTRIBUTING.md` and the pages in `docs/`.
- CI matrix on GitHub Actions: Linux, macOS, Windows by Node 20 and 22.
- Release workflow that publishes to npm with `--provenance` on tag push.

### Known limitations

- No per-process CPU or memory rlimits; deferred to v0.2.
- No network-egress block; document network-namespace and container recipes instead.
- Stdio only; Streamable HTTP transport deferred to v0.2.
- No daemon mode; one MCP client owns one termpilot process.
- Snapshot cursor visibility always reports `true`; runtime visibility detection deferred.

[0.1.0-alpha.1]: https://github.com/Abdalla-Eldoumani/termpilot/compare/v0.1.0-alpha.0...v0.1.0-alpha.1
[0.1.0-alpha.0]: https://github.com/Abdalla-Eldoumani/termpilot/releases/tag/v0.1.0-alpha.0
