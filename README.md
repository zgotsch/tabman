# TabMan (v2)

TabMan is a macOS-only Chrome tab toolchain using a Native Messaging host, a long-running daemon, and an MCP HTTP server that exposes Chrome tab APIs.

## Repo layout
- `packages/extension/` Chrome MV3 extension
- `packages/host/` Native Messaging host (Bun/TS)
- `packages/daemon/` Daemon + MCP server (Bun/TS)
- `packages/cli/` CLI client (Bun/TS)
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

## Notes
- The daemon listens on `127.0.0.1:45871` by default.
- Override address with `TABMAN_DAEMON_HOST` and `TABMAN_DAEMON_PORT`.

## MCP server (v2)
- MCP HTTP server runs inside the daemon.
- Default: `http://127.0.0.1:45900/`
- Override with `TABMAN_MCP_HOST` and `TABMAN_MCP_PORT`.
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
   - `cp scripts/swiftbar/tabman.5s.sh ~/Library/Application\\ Support/SwiftBar/Plugins/`
   - or `ln -s scripts/swiftbar/tabman.5s.sh ~/swiftbar_plugins/tabman.5s.sh` (if you use `~/swiftbar_plugins`)

The plugin refreshes every 5 seconds. Rename the file to change the interval.
