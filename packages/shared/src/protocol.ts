export type ExtensionRequest = {
  id: string;
  method: string;
  params?: unknown;
};

export type ExtensionResponse =
  | { id: string; ok: true; result: unknown }
  | {
      id: string;
      ok: false;
      error: { code: string; message: string; details?: unknown };
    };

export type Plan = {
  goal: string;
  rationale: string;
  groups: Array<{
    action: "create" | "update" | "delete";
    groupId?: number;
    windowId?: number;
    title?: string;
    color?: string;
    collapsed?: boolean;
  }>;
  tabMoves: Array<{
    tabId: number;
    toWindowId?: number;
    toIndex?: number;
  }>;
  tabGroupMoves: Array<{
    tabId: number;
    groupId: number;
  }>;
  tabClosures: Array<{
    tabId: number;
    reason?: string;
    requiresConfirmation: boolean;
  }>;
};

export type DaemonHello = {
  type: "hello";
  role: "host" | "cli";
};

export type DaemonHostRequest = {
  type: "host.request";
  id: string;
  request: ExtensionRequest;
};

export type DaemonHostResponse = {
  type: "host.response";
  id: string;
  response: ExtensionResponse;
};

export type DaemonCliRequest = {
  type: "cli.request";
  id: string;
  command:
    | "ping"
    | "status"
    | "list"
    | "organize"
    | "cleanup"
    | "chat"
    | "dev";
  params?: unknown;
};

export type DaemonCliResponse = {
  type: "cli.response";
  id: string;
  ok: true;
  result: unknown;
};

export type DaemonCliEvent = {
  type: "cli.event";
  id: string;
  event: {
    type: "tool_call" | "tool_result";
    name: string;
    payload: unknown;
  };
};

export type DaemonCliError = {
  type: "cli.response";
  id: string;
  ok: false;
  error: { code: string; message: string; details?: unknown };
};

export type DaemonInbound = DaemonHello | DaemonCliRequest | DaemonHostResponse;
export type DaemonOutbound =
  | DaemonHostRequest
  | DaemonCliEvent
  | DaemonCliResponse
  | DaemonCliError;

export const ERROR_CODES = {
  INVALID_PARAMS: "INVALID_PARAMS",
  NOT_FOUND: "NOT_FOUND",
  CHROME_ERROR: "CHROME_ERROR",
  RATE_LIMITED: "RATE_LIMITED",
  INTERNAL: "INTERNAL",
  DAEMON_UNAVAILABLE: "DAEMON_UNAVAILABLE",
  CLAUDE_UNAVAILABLE: "CLAUDE_UNAVAILABLE",
  HOST_UNAVAILABLE: "HOST_UNAVAILABLE"
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];
