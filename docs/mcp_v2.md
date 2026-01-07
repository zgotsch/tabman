# TabMan V2 MCP (HTTP)

## Overview
TabMan V2 exposes an MCP HTTP server inside the daemon. Tools are named to match Chrome APIs.

Default endpoint:
- `http://127.0.0.1:45900/`

Config:
- `TABMAN_MCP_HOST`
- `TABMAN_MCP_PORT`

## Tools (tab management)
- `tabs.query`
- `tabs.get`
- `tabs.update`
- `tabs.create`
- `tabs.remove`
- `tabs.move`
- `tabs.group`

These map one-to-one to the corresponding Chrome APIs only (no v1 helper methods).
