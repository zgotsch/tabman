import net from "node:net";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import {
  DaemonCliRequest,
  DaemonCliResponse,
  DaemonCliError,
  FrameParser,
  resolveDaemonAddress,
  writeFrame,
} from "@tabman/shared";

const REQUEST_TIMEOUT_MS = 60000;

const pendingMap = new WeakMap<
  net.Socket,
  Map<string, (response: DaemonCliResponse | DaemonCliError) => void>
>();

const args = process.argv.slice(2);
const command = args[0];

if (!command) {
  printHelp();
  process.exit(1);
}

const options = parseOptions(args.slice(1));

if (command === "install-native-host") {
  if (!options.extensionId) {
    console.error("Missing --extension-id <id>");
    process.exit(1);
  }
  const result = await installNativeHost(options.extensionId);
  printResult(result, options.json);
  process.exit(0);
}

let daemon: net.Socket;
try {
  daemon = await connectToDaemon();
} catch (error) {
  const err = error as NodeJS.ErrnoException;
  if (err.code === "ECONNREFUSED" || err.code === "ENOENT") {
    console.error("TabMan daemon is not running. Start it with: bun run daemon");
    process.exit(1);
  }
  throw error;
}

switch (command) {
  case "ping": {
    const result = await sendCommand(daemon, "ping", {});
    printResult(result, options.json);
    break;
  }
  case "status": {
    const result = await sendCommand(daemon, "status", {});
    printResult(result, options.json);
    break;
  }
  case "dev": {
    if (!options.method) {
      console.error("Missing dev method. Use: tabman dev <method> [--params <json>]");
      process.exit(1);
    }
    const params = options.params ? JSON.parse(options.params) : {};
    const result = await sendCommand(daemon, "dev", {
      method: options.method,
      params
    });
    printResult(result, options.json);
    break;
  }
  case "doctor": {
    const result = await sendCommand(daemon, "status", {});
    printResult(result, options.json);
    break;
  }
  default:
    printHelp();
    process.exit(1);
}

process.exit(0);

type Options = {
  json: boolean;
  method?: string;
  params?: string;
  extensionId?: string;
};

function parseOptions(args: string[]): Options {
  const options: Options = {
    json: false
  };

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--json") {
      options.json = true;
      continue;
    }
    if (arg === "--params") {
      options.params = args[i + 1];
      i += 1;
      continue;
    }
    if (arg === "--extension-id") {
      options.extensionId = args[i + 1];
      i += 1;
      continue;
    }
    if (!arg.startsWith("--") && !options.method && command === "dev") {
      options.method = arg;
    }
  }

  return options;
}

async function connectToDaemon(): Promise<net.Socket> {
  const { host, port } = resolveDaemonAddress();
  const socket = net.createConnection({ host, port });
  const parser = new FrameParser();

  const pending = new Map<string, (response: DaemonCliResponse | DaemonCliError) => void>();
  const connected = new Promise<void>((resolve, reject) => {
    socket.once("connect", () => {
      writeFrame(socket, { type: "hello", role: "cli" });
      resolve();
    });
    socket.once("error", reject);
  });

  socket.on("data", (chunk) => {
    parser.push(chunk, (message) => {
      if (!message || typeof message !== "object") {
        return;
      }
      const envelope = message as { type?: string; id?: string };
      if (envelope.type === "cli.response" && envelope.id) {
        const resolver = pending.get(envelope.id);
        if (resolver) {
          pending.delete(envelope.id);
          resolver(message as DaemonCliResponse | DaemonCliError);
        }
        return;
      }
    });
  });

  pendingMap.set(socket, pending);
  await connected;
  return socket;
}

async function sendCommand(
  socket: net.Socket,
  commandName: DaemonCliRequest["command"],
  params: unknown
) {
  const id = randomUUID();
  const request: DaemonCliRequest = {
    type: "cli.request",
    id,
    command: commandName,
    params
  };

  const pending = pendingMap.get(socket);

  if (!pending) {
    throw new Error("Daemon socket not ready");
  }

  const response = await new Promise<DaemonCliResponse | DaemonCliError>(
    (resolve, reject) => {
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Timeout waiting for daemon response (${REQUEST_TIMEOUT_MS}ms)`));
      }, REQUEST_TIMEOUT_MS);

      pending.set(id, (result) => {
        clearTimeout(timeout);
        resolve(result);
      });

      try {
        writeFrame(socket, request);
      } catch (error) {
        clearTimeout(timeout);
        pending.delete(id);
        reject(error);
      }
    }
  );

  if (response.ok) {
    return response.result;
  }

  const error = new Error(response.error.message);
  (error as Error & { code?: string }).code = response.error.code;
  throw error;
}

function printResult(result: unknown, json: boolean) {
  if (json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  console.log(result);
}


function printHelp() {
  console.log("tabman <command> [options]\n");
  console.log("Commands:");
  console.log("  install-native-host --extension-id <id>");
  console.log("  ping");
  console.log("  status");
  console.log("  doctor");
  console.log("  dev <method> [--params <json>]");
}

async function installNativeHost(extensionId: string) {
  const repoRoot = path.resolve(import.meta.dir, "..", "..", "..");
  const hostPath = path.join(repoRoot, "bin", "tabman-host");
  const manifestDir = path.join(
    os.homedir(),
    "Library",
    "Application Support",
    "Google",
    "Chrome",
    "NativeMessagingHosts"
  );
  const manifestPath = path.join(manifestDir, "com.tabman.host.json");
  const manifest = {
    name: "com.tabman.host",
    description: "TabMan Native Host (dev)",
    path: hostPath,
    type: "stdio",
    allowed_origins: [`chrome-extension://${extensionId}/`]
  };

  fs.mkdirSync(manifestDir, { recursive: true });
  fs.chmodSync(hostPath, 0o755);
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

  return { manifestPath, hostPath };
}
