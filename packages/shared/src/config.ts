import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type TabmanConfig = {
  daemonSocketPath?: string;
  daemonHost?: string;
  daemonPort?: number;
  claudeApiKey?: string;
  mcpHost?: string;
  mcpPort?: number;
};

export const DEFAULT_CONFIG_PATH = path.join(
  os.homedir(),
  ".tabman",
  "config.json"
);

export const DEFAULT_SOCKET_PATH = path.join(
  os.homedir(),
  ".tabman",
  "daemon.sock"
);

export const DEFAULT_DAEMON_HOST = "127.0.0.1";
export const DEFAULT_DAEMON_PORT = 45871;
export const DEFAULT_MCP_HOST = "127.0.0.1";
export const DEFAULT_MCP_PORT = 45900;

export function loadConfig(): TabmanConfig {
  try {
    const raw = fs.readFileSync(DEFAULT_CONFIG_PATH, "utf8");
    return JSON.parse(raw) as TabmanConfig;
  } catch {
    return {};
  }
}

export function resolveDaemonSocketPath(env = process.env): string {
  if (env.TABMAN_DAEMON_SOCKET) {
    return env.TABMAN_DAEMON_SOCKET;
  }
  const config = loadConfig();
  return config.daemonSocketPath || DEFAULT_SOCKET_PATH;
}

export function resolveDaemonAddress(env = process.env): {
  host: string;
  port: number;
} {
  const config = loadConfig();
  const host = env.TABMAN_DAEMON_HOST || config.daemonHost || DEFAULT_DAEMON_HOST;
  const portValue = env.TABMAN_DAEMON_PORT || config.daemonPort;
  const port =
    typeof portValue === "string"
      ? Number(portValue)
      : typeof portValue === "number"
      ? portValue
      : DEFAULT_DAEMON_PORT;
  return { host, port };
}

export function resolveClaudeApiKey(env = process.env): string | undefined {
  if (env.CLAUDE_API_KEY) {
    return env.CLAUDE_API_KEY;
  }
  if (env.ANTHROPIC_API_KEY) {
    return env.ANTHROPIC_API_KEY;
  }
  const config = loadConfig();
  return config.claudeApiKey;
}

export function resolveMcpAddress(env = process.env): {
  host: string;
  port: number;
} {
  const config = loadConfig();
  const host = env.TABMAN_MCP_HOST || config.mcpHost || DEFAULT_MCP_HOST;
  const portValue = env.TABMAN_MCP_PORT || config.mcpPort;
  const port =
    typeof portValue === "string"
      ? Number(portValue)
      : typeof portValue === "number"
      ? portValue
      : DEFAULT_MCP_PORT;
  return { host, port };
}
