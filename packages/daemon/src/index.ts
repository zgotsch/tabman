import net from "node:net";
import { randomUUID } from "node:crypto";
import {
  DaemonCliRequest,
  DaemonCliResponse,
  DaemonCliError,
  DaemonHostRequest,
  DaemonHostResponse,
  ExtensionRequest,
  ExtensionResponse,
  FrameParser,
  Plan,
  ERROR_CODES,
  resolveDaemonAddress,
  writeFrame,
} from "@tabman/shared";
import { fetchPlanFromClaude } from "./claude";
import { runChatAgent } from "./agent";
import { startMcpServer } from "./mcp";

const { host, port } = resolveDaemonAddress();

const DEFAULT_ORGANIZE_PROMPT =
  "Organize my tabs by purpose and group related tabs together. Minimize tab moves unless they improve grouping.";
const DEFAULT_CLEANUP_PROMPT =
  "Organize by purpose, deduplicate exact-URL duplicates (skip pinned/active), and ungroup unmatched tabs.";
const SYSTEM_PROMPT =
  "You are a Chrome tab managment personal assistant. Given the current tabs and user request, group tabs by purpose (tasks/projects/workflows) rather than only by domain. Prefer using tab groups; move tabs between windows if it improves organization. You may move tabs between windows to improve grouping when helpful. Avoid closing tabs unless explicitly asked. Reuse existing groups by title; do not create multiple groups with the same or equivalent purpose/title. Prefer fewer than 20 total groups (soft limit). Do not create generic or misc groups (e.g., \"Misc\", \"Other\", \"Unsorted\"); only create groups with a clear, specific theme or purpose. For any group you create, include the exact tabIds to add to that group.";
const CHAT_PROMPT_SUFFIX =
  "In chat, answer concisely and do not dump raw JSON. Summarize results (e.g., counts), and only show IDs when the user asks.";

let hostSocket: net.Socket | null = null;
const hostPending = new Map<string, (response: ExtensionResponse) => void>();

const server = net.createServer((socket) => {
  const parser = new FrameParser();
  let role: "host" | "cli" | null = null;

  socket.on("data", (chunk) => {
    parser.push(chunk, (message) => {
      if (message && typeof message === "object" && "type" in message) {
        const typed = message as { type: string };
        if (typed.type === "hello") {
          const hello = message as { role: "host" | "cli" };
          role = hello.role;
          if (role === "host") {
            hostSocket = socket;
          }
          return;
        }

        if (typed.type === "host.response") {
          const response = message as DaemonHostResponse;
          const resolver = hostPending.get(response.id);
          if (resolver) {
            hostPending.delete(response.id);
            resolver(response.response);
          }
          return;
        }

        if (typed.type === "cli.request") {
          const request = message as DaemonCliRequest;
          handleCliRequest(socket, request).catch((error) => {
            const response: DaemonCliError = {
              type: "cli.response",
              id: request.id,
              ok: false,
              error: {
                code: ERROR_CODES.INTERNAL,
                message:
                  error instanceof Error ? error.message : "Unknown error",
                details: error,
              },
            };
            writeFrame(socket, response);
          });
        }
      }
    });
  });

  socket.on("close", () => {
    if (role === "host" && hostSocket === socket) {
      hostSocket = null;
    }
  });
});

server.listen({ host, port }, () => {
  console.error(`TabMan daemon listening on ${host}:${port}`);
  startMcpServer({ callHost }).catch((error) => {
    console.error(`Failed to start MCP server: ${String(error)}`);
  });
});

async function handleCliRequest(socket: net.Socket, request: DaemonCliRequest) {
  const respond = (result: unknown) => {
    const response: DaemonCliResponse = {
      type: "cli.response",
      id: request.id,
      ok: true,
      result,
    };
    writeFrame(socket, response);
  };

  switch (request.command) {
    case "ping":
      respond({ daemon: "ok", hostConnected: Boolean(hostSocket) });
      return;
    case "status":
      respond({ host, port, hostConnected: Boolean(hostSocket) });
      return;
    case "list": {
      const params = request.params as { windowId?: number } | undefined;
      const tabs = await callHost("tabs.list", {
        windowId: params?.windowId,
      });
      respond({ tabs });
      return;
    }
    case "dev": {
      const params = request.params as
        | { method?: string; params?: unknown }
        | undefined;
      if (!params?.method) {
        throw new Error("Missing method for dev command");
      }
      const result = await callHost(params.method, params.params ?? {});
      respond({ result });
      return;
    }
    case "organize":
    case "cleanup":
    case "chat": {
      const params = (request.params ?? {}) as {
        prompt?: string;
        plan?: Plan;
        execute?: boolean;
        history?: Array<{ role: string; content: string }>;
      };

      if (request.command === "chat") {
        const prompt = params.prompt ?? "";
        const history = params.history ?? [];
        const response = await runChatAgent({
          systemPrompt: `${SYSTEM_PROMPT} ${CHAT_PROMPT_SUFFIX}`,
          userPrompt: prompt,
          history,
          model: process.env.ANTHROPIC_CHAT_MODEL || "claude-sonnet-4-5",
          callTool: (name, toolParams) => callHost(name, toolParams),
          onEvent: (event) => {
            writeFrame(socket, {
              type: "cli.event",
              id: request.id,
              event
            });
          }
        });
        respond({
          response: {
            responseText: response.responseText,
            toolTrace: response.toolTrace
          }
        });
        return;
      }

      if (params.execute && params.plan) {
        const executed = await executePlan(params.plan);
        respond({ plan: params.plan, executed });
        return;
      }

      const prompt = buildPrompt(
        request.command,
        params.prompt,
        params.history
      );
      const snapshot = compactSnapshot(await getSnapshot());
      const plan = await callClaudePlan({ prompt, snapshot });
      respond({ plan });
      return;
    }
    default:
      throw new Error(`Unknown command: ${request.command}`);
  }
}

async function callHost(method: string, params: unknown) {
  if (!hostSocket) {
    throw new Error("No host connection available");
  }
  const id = randomUUID();
  const request: ExtensionRequest = { id, method, params };
  const envelope: DaemonHostRequest = { type: "host.request", id, request };

  const response = await new Promise<ExtensionResponse>((resolve, reject) => {
    hostPending.set(id, resolve);
    try {
      writeFrame(hostSocket as net.Socket, envelope);
    } catch (error) {
      hostPending.delete(id);
      reject(error);
    }
  });

  if (!response.ok) {
    const error = new Error(response.error.message);
    (error as Error & { code?: string }).code = response.error.code;
    throw error;
  }

  return response.result;
}

async function getSnapshot() {
  const [tabs, windows, groups] = await Promise.all([
    callHost("tabs.list", {}),
    callHost("windows.list", {}),
    callHost("groups.list", {}),
  ]);
  return { tabs, windows, groups };
}

function compactSnapshot(snapshot: {
  tabs: Array<{
    tabId: number;
    windowId: number;
    groupId?: number;
    url: string;
    title: string;
    active: boolean;
    pinned: boolean;
  }>;
  windows: Array<{ windowId: number; focused: boolean }>;
  groups: Array<{
    groupId: number;
    windowId: number;
    title?: string;
    color?: string;
    collapsed?: boolean;
  }>;
}) {
  return {
    tabs: snapshot.tabs.map((tab) => ({
      id: tab.tabId,
      w: tab.windowId,
      g: tab.groupId ?? null,
      u: normalizeUrl(tab.url),
      t: tab.title,
      a: tab.active,
      p: tab.pinned,
    })),
    windows: snapshot.windows.map((win) => ({
      id: win.windowId,
      focused: win.focused,
    })),
    groups: snapshot.groups.map((group) => ({
      id: group.groupId,
      w: group.windowId,
      title: group.title ?? null,
      color: group.color ?? null,
      collapsed: group.collapsed ?? null,
    })),
  };
}

function normalizeUrl(raw: string) {
  try {
    const url = new URL(raw);
    const normalized = `${url.origin}${url.pathname}${url.search}`;
    return normalized;
  } catch {
    return raw;
  }
}


function buildPrompt(
  command: "organize" | "cleanup" | "chat",
  prompt?: string,
  history?: Array<{ role: string; content: string }>
) {
  const basePrompt =
    command === "cleanup" ? DEFAULT_CLEANUP_PROMPT : DEFAULT_ORGANIZE_PROMPT;
  const userPrompt = prompt && prompt.trim().length > 0 ? prompt : basePrompt;
  if (!history || history.length === 0) {
    return userPrompt;
  }
  const historyText = history
    .map((entry) => `${entry.role}: ${entry.content}`)
    .join("\n");
  return `Conversation history:\n${historyText}\nUser: ${userPrompt}`;
}

async function callClaudePlan({
  prompt,
  snapshot,
}: {
  prompt: string;
  snapshot: unknown;
}): Promise<Plan> {
  if (process.env.TABMAN_CLAUDE_MOCK === "1") {
    return {
      goal: "Mock plan",
      rationale: "TABMAN_CLAUDE_MOCK enabled",
      groups: [],
      tabMoves: [],
      tabGroupMoves: [],
      tabClosures: [],
    };
  }

  return fetchPlanFromClaude({
    systemPrompt: SYSTEM_PROMPT,
    userPrompt: prompt,
    snapshot,
    model: process.env.ANTHROPIC_MODEL || "claude-opus-4-5",
  });
}

async function executePlan(plan: Plan) {
  const results: Array<{ step: string; result: unknown }> = [];

  const runStep = async (step: string, fn: () => Promise<unknown>) => {
    try {
      const result = await fn();
      results.push({ step, result });
    } catch (error) {
      const err = error as Error & { code?: string };
      results.push({
        step,
        result: { skipped: true, code: err.code || ERROR_CODES.INTERNAL, message: err.message }
      });
      return;
    }
  };

  for (const move of plan.tabMoves) {
    await runStep("tabs.move", async () =>
      callHost("tabs.move", {
        tabIds: [move.tabId],
        windowId: move.toWindowId,
        index: move.toIndex,
      })
    );
  }

  for (const group of plan.groups) {
    if (group.action === "create") {
      if (!group.tabIds || group.tabIds.length === 0) {
        throw new Error("Group create requires tabIds");
      }
      await runStep("groups.create", async () =>
        callHost("tabs.group.ensure", {
          tabIds: group.tabIds,
          title: group.title,
          color: group.color,
          windowId: group.windowId,
        })
      );
      continue;
    }

    if (group.action === "update" && typeof group.groupId === "number") {
      await runStep("groups.update", async () =>
        callHost("groups.update", {
          groupId: group.groupId,
          title: group.title,
          color: group.color,
          collapsed: group.collapsed,
        })
      );
      continue;
    }
  }

  for (const move of plan.tabGroupMoves) {
    await runStep("tabs.group.move", async () =>
      callHost("tabs.group.move", {
        tabIds: [move.tabId],
        groupId: move.groupId,
      })
    );
  }

  if (plan.tabClosures.length > 0) {
    const tabIds = plan.tabClosures.map((closure) => closure.tabId);
    await runStep("tabs.close", async () => callHost("tabs.close", { tabIds }));
  }

  for (const group of plan.groups) {
    if (group.action === "delete" && typeof group.groupId === "number") {
      await runStep("groups.delete", async () =>
        callHost("groups.delete", {
          groupId: group.groupId,
        })
      );
      continue;
    }
  }

  return results;
}
