# TabMan — MCP Chrome Tab Management (macOS, Devtool)

## 1. Overview

TabMan is a macOS-only developer tool for controlling Chrome tabs via a Chrome MV3 extension and a local Native Messaging host. A long-running daemon exposes Chrome’s `tabs` APIs through an MCP HTTP server. The MCP server is the only UI for v2.

### Goals
- Programmatic Chrome tab control via MCP tools that mirror Chrome’s `chrome.tabs` API.
- Local-only control for a single machine (no cloud dependencies).
- Simple dev tooling for installation and health checks.

### Non-goals (v2)
- Cross-browser support.
- Rich UI (MCP only).
- Tab-group heuristics or higher-level organization APIs.

---

## 2. Deliverables

1. **Chrome Extension (MV3)** — unpacked dev install.
2. **Native Host** — Bun/TypeScript, stdio Native Messaging server.
3. **Daemon** — Bun/TypeScript TCP server + MCP HTTP server.
4. **CLI (`tabman`)** — dev-only tooling: install, ping/status/doctor, dev passthrough.

---

## 3. System Architecture

### Components
- **Chrome Extension (MV3)**
  - Background service worker.
  - Implements a minimal RPC layer for `chrome.tabs` APIs.
- **Native Host (Bun/TS)**
  - Runs via Chrome Native Messaging (stdio).
  - Forwards requests to the daemon and returns responses to the extension.
- **Daemon (Bun/TS)**
  - TCP server for local clients (CLI).
  - MCP HTTP server for tool access.
- **CLI**
  - Lightweight helper for installation and diagnostics.

### Communication
- Extension ⇄ Native Host: Native Messaging (length-prefixed JSON).
- Native Host ⇄ Daemon: local TCP (`127.0.0.1:45871` by default).
- MCP clients ⇄ Daemon: HTTP (`127.0.0.1:45900` by default).

---

## 4. Native Messaging (macOS)

### Manifest Location (User-level)
~~~text
~/Library/Application Support/Google/Chrome/NativeMessagingHosts/
~~~

### Host Name
~~~text
com.tabman.host
~~~

### Manifest Template
~~~json
{
  "name": "com.tabman.host",
  "description": "TabMan Native Host (dev)",
  "path": "/Users/<USER>/dev/tabman/bin/tabman-host",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://<EXTENSION_ID>/"]
}
~~~

### Install Flow
- `tabman install-native-host --extension-id <id>` writes the manifest.

---

## 5. Chrome Extension (MV3)

### Permissions
~~~json
{
  "permissions": ["tabs", "tabGroups", "storage", "scripting"],
  "host_permissions": ["<all_urls>"],
  "background": { "service_worker": "background.js", "type": "module" },
  "manifest_version": 3
}
~~~

### RPC Envelope
~~~ts
type Request = { id: string; method: string; params?: any };
type Response =
  | { id: string; ok: true; result: any }
  | { id: string; ok: false; error: { code: string; message: string; details?: any } };
~~~

### Supported Methods (v2)
These mirror the Chrome API surface only:
- `tabs.query`
- `tabs.get`
- `tabs.update`
- `tabs.create`
- `tabs.remove`
- `tabs.move`
- `tabs.group`
- `tabs.ungroup`

---

## 6. MCP Server (HTTP)

### Endpoint
- Default: `http://127.0.0.1:45900/`
- Env overrides: `TABMAN_MCP_HOST`, `TABMAN_MCP_PORT`

### Tool Contract
- Tools are named to match `chrome.tabs.*`.
- Input/output is passed through to the extension without reshaping.

---

## 7. CLI (`tabman`) — Dev Tooling

### Commands
- `install-native-host --extension-id <id>`
- `ping`
- `status`
- `doctor` (alias of `status`)
- `dev <method> [--params <json>]` (direct RPC passthrough)

---

## 8. Config

Config file location:
~~~text
~/.tabman/config.json
~~~

Supported keys:
~~~json
{
  "daemonHost": "127.0.0.1",
  "daemonPort": 45871,
  "mcpHost": "127.0.0.1",
  "mcpPort": 45900
}
~~~

Env vars override config values:
- `TABMAN_DAEMON_HOST`
- `TABMAN_DAEMON_PORT`
- `TABMAN_MCP_HOST`
- `TABMAN_MCP_PORT`

---

## 9. Auto-start (launchd)

Use the LaunchAgent installer script:
~~~bash
bun scripts/install-daemon-agent.ts
~~~

Logs:
- `~/.tabman/logs/daemon.out.log`
- `~/.tabman/logs/daemon.err.log`

---

## 10. Tray icon (SwiftBar)

SwiftBar can show daemon status in the menu bar using a local script.

1. Install SwiftBar: https://swiftbar.app/
2. Copy the plugin into the SwiftBar plugins folder:
   - `cp scripts/swiftbar/tabman.5s.sh ~/Library/Application\\ Support/SwiftBar/Plugins/`
   - or `ln -s scripts/swiftbar/tabman.5s.sh ~/swiftbar_plugins/tabman.5s.sh` (if you use `~/swiftbar_plugins`)

Rename the file to adjust the refresh interval (e.g. `tabman.10s.sh`).
