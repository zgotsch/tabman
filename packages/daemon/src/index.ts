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
  ERROR_CODES,
  resolveDaemonAddress,
  writeFrame,
} from "@tabman/shared";
import { startMcpServer } from "./mcp";

const { host, port } = resolveDaemonAddress();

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
