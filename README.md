# TabMan (v2)

TabMan is a macOS-only Chrome tab toolchain using a Native Messaging host, a long-running daemon, and an MCP HTTP server that exposes Chrome tab APIs.

## Repo layout
- `packages/extension/` Chrome MV3 extension
- `packages/host/` Native Messaging host (Bun/TS)
- `packages/daemon/` Daemon + MCP server (Bun/TS)
- `packages/cli/` CLI client (Bun/TS)
- `packages/shared/` Shared types, protocol, and config helpers
- `scripts/install-native-host.ts` Native Messaging manifest installer
- `bin/tabman-host` Native Messaging wrapper script

## Quick start (dev)

1. Start the daemon:
   - `bun run daemon`
2. Load the extension unpacked from `packages/extension`.
3. Install the native host manifest:
   - `bun packages/cli/src/index.ts install-native-host --extension-id <id>`
4. Use the CLI:
   - `bun packages/cli/src/index.ts ping`
   - `bun packages/cli/src/index.ts status`
   - `bun packages/cli/src/index.ts doctor`
   - `bun packages/cli/src/index.ts dev <method> [--params <json>]`

## Notes
- The daemon listens on `127.0.0.1:45871` by default.
- Override address with `TABMAN_DAEMON_HOST` and `TABMAN_DAEMON_PORT` env vars, or via `~/.tabman/config.json` (`daemonHost`, `daemonPort` keys).

## MCP server (v2)
- MCP HTTP server runs inside the daemon.
- Default: `http://127.0.0.1:45900/`
- Override with `TABMAN_MCP_HOST` and `TABMAN_MCP_PORT` env vars, or via `~/.tabman/config.json` (`mcpHost`, `mcpPort` keys).
- Tools mirror Chrome's native `chrome.tabs` API only (no v1 helpers).
- Initial tools: `tabs.query`, `tabs.get`, `tabs.update`, `tabs.create`, `tabs.remove`, `tabs.move`, `tabs.group`, `tabs.ungroup`.

## Auto-start the daemon (launchd)
Run the installer script to create a LaunchAgent and start it:
- `bun scripts/install-daemon-agent.ts`

Logs:
- `~/.tabman/logs/daemon.out.log`
- `~/.tabman/logs/daemon.err.log`

## Tray icon (SwiftBar)
SwiftBar can run a small script that shows daemon status in the menu bar.

1. Install SwiftBar: https://swiftbar.app/
2. Copy the plugin script into SwiftBar’s plugins folder:
   - `cp scripts/swiftbar/tabman.5s.sh ~/Library/Application\ Support/SwiftBar/Plugins/`
   - or `ln -s scripts/swiftbar/tabman.5s.sh ~/swiftbar_plugins/tabman.5s.sh` (if you use `~/swiftbar_plugins`)

The plugin refreshes every 5 seconds. Rename the file to change the interval.

### Tray status troubleshooting

| Tray label | Meaning | What to do |
|---|---|---|
| **OK** | Daemon running, Chrome extension connected via native host. Everything is working. | Nothing. |
| **NOHOST** | Daemon is running but the native messaging host is not connected. | Open Chrome and make sure the TabMan extension is loaded. If it is, reinstall the native host manifest (`bun packages/cli/src/index.ts install-native-host --extension-id <id>`) and restart Chrome. |
| **OFF** — "Daemon not reachable" | The CLI could not connect to the daemon. | Start the daemon (`bun run daemon`) or install the launchd agent (`bun scripts/install-daemon-agent.ts`). Check `~/.tabman/logs/` if it should already be running. |
| **OFF** — "bun not found" | SwiftBar cannot find `bun` in common paths. | Install bun or make sure it is in `/opt/homebrew/bin`, `/usr/local/bin`, or `~/.bun/bin`. |
| **OFF** — "python3 not found" | SwiftBar cannot find `python3` (used to parse status JSON). | Install Python 3 or verify `/usr/bin/python3` exists. |
| **OFF** — "CLI not found" | The plugin resolved a repo root that doesn't contain the CLI source. | If you moved the repo, re-copy or re-symlink the SwiftBar plugin so it resolves the new path. |
| **OFF** — "Non-JSON status" / "Status parse failed" | The daemon returned something unexpected. | Check `~/.tabman/logs/swiftbar.out.log` and `~/.tabman/logs/swiftbar.err.log` for details. |
