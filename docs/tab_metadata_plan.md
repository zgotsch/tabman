# Tab Metadata Enrichment Plan

## Goal
Provide Claude with richer tab context (open time, opener, last active) while minimizing additional state complexity.

## Constraints
- Avoid persistent or complex state in v0.
- Prefer data already available from Chrome APIs.

## What Chrome Provides Today
- `tab.openerTabId` (when available)
- `tab.active`, `tab.audible`, `tab.discarded`, `tab.pinned`, `tab.index`
- `tab.lastAccessed` (milliseconds since epoch; Chrome may or may not populate consistently)

## Proposed Minimal Additions (No New State)
- Extend `TabSnapshot` with:
  - `openerTabId?: number` (from `tab.openerTabId`)
  - `lastAccessed?: number` (from `tab.lastAccessed` if present)
- Update snapshots to pass these fields through.

## Deferred (Requires State Tracking)
- `openedAt` (track via `tabs.onCreated`)
- `lastActiveAt` (track via `tabs.onActivated` / `windows.onFocusChanged`)
- `openerUrl` snapshot (requires capturing opener tab at creation)

## Next Steps
1. Confirm Chrome’s `tab.lastAccessed` availability in MV3 service worker.
2. If reliable, add `openerTabId` + `lastAccessed` to `TabSnapshot` and update daemon prompt to use them.
3. Re-evaluate stateful tracking only if the model needs more signal.
