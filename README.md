# TabMan (v0)

TabMan is a macOS-only Chrome tab organizer using a Native Messaging host, a long-running daemon, and a Claude-driven planner.

## Repo layout
- `packages/extension/` Chrome MV3 extension
- `packages/host/` Native Messaging host (Bun/TS)
- `packages/daemon/` Agent daemon (Bun/TS)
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
   - `bun packages/cli/src/index.ts list`
   - `bun packages/cli/src/index.ts organize --prompt "group by project"`

## Claude configuration

Set an API key:
- `CLAUDE_API_KEY` or `ANTHROPIC_API_KEY`
- or `~/.tabman/config.json` with `{ \"claudeApiKey\": \"...\" }`

Optional model override:
- `ANTHROPIC_MODEL` (defaults to `claude-opus-4-5`)

Optional mock mode for local development:
- `TABMAN_CLAUDE_MOCK=1`

Structured outputs:
- Uses Claude structured outputs beta (`structured-outputs-2025-11-13`) for schema-valid JSON.
- Structured outputs are parsed with Zod via `client.beta.messages.parse`.

## Plan execution order

Plans execute in a fixed order:
1. `tabMoves`
2. `groups` create/update
3. `tabGroupMoves`
4. `tabClosures`
5. `groups` delete

## Notes
- The daemon listens on `127.0.0.1:45871` by default.
- Override address with `TABMAN_DAEMON_HOST` and `TABMAN_DAEMON_PORT`.

## MCP server (v2)
- MCP HTTP server runs inside the daemon.
- Default: `http://127.0.0.1:45900/`
- Override with `TABMAN_MCP_HOST` and `TABMAN_MCP_PORT`.
- Tools mirror Chrome's native `chrome.tabs` API only (no v1 helpers).
- Initial tools: `tabs.query`, `tabs.get`, `tabs.update`, `tabs.create`, `tabs.remove`, `tabs.move`, `tabs.group`.
