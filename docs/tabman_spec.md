# TabMan — Chrome Tab Management via Native Messaging + Claude Agent SDK (macOS, Devtool)

## 1. Overview

TabMan is a macOS-only developer tool for organizing Chrome tabs via a local Native Messaging host and a Chrome MV3 extension. It treats tab groups as the primary organizational unit for domains, tasks, and workspaces.

Claude (via the Claude Agent SDK) is required for planning how tabs should be organized. A natural-language interface (CLI in v0) guides the agent's plan and execution. For development, a direct CLI mode can invoke tools without Claude. The Bun/TypeScript native host handles Native Messaging while the extension performs tab operations.
Claude API access is required for normal operation.

### Goals
- Programmatic Chrome tab control (list/open/activate/move/pin/close), including moving tabs between windows.
- First-class tab group management (create/ensure/update/collapse).
- Safe, confirmable automation with limited undo.
- Claude-driven planning with a natural-language CLI.

### Non-goals (v1)
- Cross-browser support.
- Cloud sync.
- Deep page scraping by default.
- Rich UI (CLI-first; minimal local UI optional).

---

## 2. Deliverables

1. Chrome Extension (MV3) — unpacked dev install; background service worker with Native Messaging connection.
2. Native Host (Bun/TS) — stdio Native Messaging server + macOS install via Bun/TS script.
3. Agent Daemon — Claude Agent SDK integration + RPC router.
4. CLI (`tabman`) — talks to daemon; supports agent mode + direct tool mode (dev); install, status, list, organize, cleanup, ping, chat.

---

## 3. System Architecture

### Components
- **Chrome Extension (MV3)**
  - Background service worker.
  - Uses `chrome.tabs`, `chrome.windows`, `chrome.tabGroups`, `chrome.scripting`.
- **Native Host (Bun/TS)**
  - Runs via Chrome Native Messaging (stdio).
  - RPC server that proxies between extension and daemon.
- **Agent Daemon**
  - Claude Agent SDK integration (planning + execution).
  - Tool router to native host.
- **CLI**
  - Natural-language interface to the daemon.
  - Direct tool mode for development (bypasses Claude).

### Communication
- Extension ⇄ Native Host: Native Messaging (length-prefixed JSON).
- Native Host ⇄ Agent Daemon: local TCP (host connects to daemon).
- Agent Daemon ⇄ Claude: HTTPS (SDK/REST).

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

### Framing
- Chrome Native Messaging uses 4-byte little-endian length prefix, then UTF-8 JSON payload.
- Host must read/write framed JSON on stdio.

### Host Behavior
- The native host is launched by Chrome per connection.
- On startup, the host connects to the long-running Agent Daemon via a local Unix socket.
- Daemon address comes from config (default `127.0.0.1:45871`), with env var override for dev (e.g., `TABMAN_DAEMON_HOST`, `TABMAN_DAEMON_PORT`).
- If the daemon is unavailable, fail fast and return an error response; extension handles retry.

### Install Flow
- `tabman install-native-host --extension-id <id>` writes the manifest and wrapper script.

### Wrapper Script
- File: `~/dev/tabman/bin/tabman-host`
- Executes Bun entrypoint (logs to **stderr only**).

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

### Connection Strategy
- Extension initiates `chrome.runtime.connectNative()` to the host.
- Reconnect on service worker sleep/disconnect with backoff.
- RPC is request/response; host enforces timeouts.
- If host returns "daemon unavailable," extension retries (backoff).

### RPC Envelope
~~~ts
type Request = { id: string; method: string; params?: any };
type Response =
  | { id: string; ok: true; result: any }
  | { id: string; ok: false; error: { code: string; message: string; details?: any } };
~~~

### Data Types
~~~ts
type TabSnapshot = {
  tabId: number;
  windowId: number;
  groupId?: number;
  url: string;
  title: string;
  favIconUrl?: string;
  active: boolean;
  pinned: boolean;
  audible?: boolean;
  discarded?: boolean;
  index: number;
};

type WindowSnapshot = {
  windowId: number;
  focused: boolean;
  state: string;
  type: string;
};

type GroupSnapshot = {
  groupId: number;
  windowId: number;
  title?: string;
  color?: string;
  collapsed?: boolean;
};
~~~

### RPC Methods

#### Read
- `tabs.list({ windowId? }) -> TabSnapshot[]`
- `tabs.get({ tabId }) -> TabSnapshot`
- `windows.list() -> WindowSnapshot[]`
- `groups.list({ windowId? }) -> GroupSnapshot[]`

#### Write
- `tabs.activate({ tabId })`
- `tabs.open({ url, windowId?, active? })`
- `tabs.close({ tabIds })`
- `tabs.move({ tabIds, windowId?, index? })` (omitted `windowId` means current window)
- `tabs.pin({ tabIds, pinned })`
- `tabs.ungroup({ tabIds })`

#### Group-first Helpers (Primary)
- `tabs.group.ensure({ tabIds, title, color?, windowId? }) -> { groupId }`
  - Ensures a group with `title` exists in the window; adds tabs to it.
- `tabs.group.move({ tabIds, groupId })`
  - Moves tabs to a group; use `groupId: -1` to ungroup.
- `groups.update({ groupId, title?, color?, collapsed? })`
- `groups.delete({ groupId })` (best-effort; empty groups removed automatically)

#### Optional (Flagged)
- `page.extract({ tabId, mode })` — bounded metadata only (<=50KB).

### Errors
Codes: `INVALID_PARAMS`, `NOT_FOUND`, `CHROME_ERROR`, `RATE_LIMITED`, `INTERNAL`, `DAEMON_UNAVAILABLE`.

---

## 6. Agent Daemon

### Responsibilities
- **Claude Agent SDK integration** (plan -> execute).
- **Tool router** to native host (RPC client with timeouts).
- **Session orchestration** for CLI prompts and confirmations.

### Claude Requirements
- All organization actions are planned by Claude.
- The CLI provides a natural-language prompt to Claude and displays the plan before execution (unless `--yes`).
- Use newest Claude Agent SDK version at time of implementation.
- Claude API access is required.
- Claude API key can be supplied via env or `~/.tabman/config.json` (`claudeApiKey`).

### Snapshotting
- Uses RPC to fetch windows/tabs/groups as needed for planning.
- May keep an in-memory snapshot for a single session.

---

## 7. Group Organization

### v0 Approach
- Claude receives a snapshot of windows/tabs/groups plus the user's prompt.
- Claude produces a plan that groups tabs by purpose and reorganizes as needed.
- The system prompt applies to all uses; user prompts vary by command.

### Starter System Prompt
~~~text
You are TabMan, a Chrome tab organizer. Given the current tabs and user request, group tabs by purpose (tasks/projects/workflows) rather than only by domain. Prefer using tab groups; move tabs between windows if it improves organization. Avoid closing tabs unless explicitly asked.
~~~

---

## 8. Claude Agent API Integration

### Pattern
- Plan first, then execute.
- Claude is required for all organization actions.
- CLI displays the plan before execution (unless `--yes`).

### Inputs
- Snapshot of windows/tabs/groups.
- User prompt (natural language).
- System prompt (starter prompt from Section 7).

### Plan Schema (group-first)
~~~ts
type Plan = {
  goal: string;
  rationale: string;
  groups: Array<{
    action: "create" | "update" | "delete";
    groupId?: number;
    windowId?: number;
    title?: string;
    color?: string;
    collapsed?: boolean;
    tabIds?: number[]; // required for create
  }>;
  tabMoves: Array<{
    tabId: number;
    toWindowId?: number;
    toIndex?: number;
  }>;
  tabGroupMoves: Array<{
    tabId: number;
    groupId: number; // use -1 to ungroup (no group)
  }>;
  tabClosures: Array<{
    tabId: number;
    reason?: string;
    requiresConfirmation: boolean;
  }>;
};
~~~

### Execution Order
Plans are executed in a fixed order to support cross-window grouping:
1. `tabMoves` (move tabs to target windows/indexes)
2. `groups` with `action: "create"` and `action: "update"`
3. `tabGroupMoves` (assign or ungroup tabs)
4. `tabClosures`
5. `groups` with `action: "delete"`

---

## 9. CLI (`tabman`)

### Commands
- `install-native-host --extension-id <id>`
- `ping`
- `status`
- `list [--window <id>] [--json]`
- `organize [--prompt "<text>"] [--dry-run] [--yes]`
- `cleanup [--dry-run] [--yes]`
- `chat` (interactive single-thread session; one conversation until exit)
- `dev <method> [--params <json>]` (direct tool mode; bypass Claude)

### Organize Flow
1. Gather snapshot (tabs/groups/windows).
2. Call Claude with system prompt + user prompt (default prompt if `--prompt` omitted).
3. Display plan; confirm unless `--yes`.
4. Execute via daemon -> native host -> extension.

### Cleanup Flow
1. Gather snapshot (tabs/groups/windows).
2. Call Claude with system prompt + cleanup prompt.
3. Display plan; confirm unless `--yes`.
4. Execute via daemon -> native host -> extension.

### Default CLI Prompts (hard-coded in v0)
- **Organize (default user prompt)**: "Organize my tabs by purpose and group related tabs together. Minimize tab moves unless they improve grouping."
- **Cleanup (default user prompt)**: "Organize by purpose, deduplicate exact-URL duplicates (skip pinned/active), and ungroup unmatched tabs."

---

## 10. Repo Layout

~~~text
tabman/
  packages/
    extension/
    host/        # native messaging host (Bun/TS)
    daemon/      # Claude agent daemon (Bun/TS)
    cli/         # CLI + install logic (Bun/TS)
  bin/tabman-host
  scripts/install-native-host.ts
  README.md
~~~

---

## 11. Acceptance Criteria

- User-level install (no sudo).
- Claude-driven planning required for organization actions.
- Group-first organization is idempotent.
- Cleanup never closes pinned/active tabs.
- CLI can run both agent mode and direct tool mode.
- Chat mode supports a single-thread interactive session.
- Native host connects to daemon; daemon can be started independently.
- Uses Bun/TypeScript across host/daemon/CLI (including install script).
