import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { randomUUID } from "node:crypto";
import {
  DaemonCliRequest,
  DaemonCliResponse,
  DaemonCliError,
  FrameParser,
  Plan,
  resolveDaemonAddress,
  writeFrame
} from "@tabman/shared";

const DEFAULT_ORGANIZE_PROMPT =
  "Organize my tabs by purpose and group related tabs together. Minimize tab moves unless they improve grouping.";
const DEFAULT_CLEANUP_PROMPT =
  "Organize by purpose, deduplicate exact-URL duplicates (skip pinned/active), and ungroup unmatched tabs.";
const REQUEST_TIMEOUT_MS = 60000;
const CHAT_LOG_PATH = path.join(os.homedir(), ".tabman", "chat.log");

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
  case "list": {
    const result = await sendCommand(daemon, "list", {
      windowId: options.windowId
    });
    printResult(result, options.json);
    break;
  }
  case "organize":
  case "cleanup": {
    const prompt = options.prompt ||
      (command === "cleanup" ? DEFAULT_CLEANUP_PROMPT : DEFAULT_ORGANIZE_PROMPT);

    const planResult = await sendCommand(daemon, command, { prompt });
    const plan = planResult.plan as Plan;

    if (options.dryRun) {
      printResult({ plan }, options.json);
      break;
    }

    const confirmed = options.yes || (await confirmPlan(plan));
    if (!confirmed) {
      console.error("Aborted.");
      break;
    }

    const executed = await sendCommand(daemon, command, {
      plan,
      execute: true
    });
    printResult(executed, options.json);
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
  case "chat": {
    await runChat(daemon, options);
    break;
  }
  default:
    printHelp();
    process.exit(1);
}

process.exit(0);

async function runChat(daemonSocket: net.Socket, opts: Options) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });
  rl.on("SIGINT", () => {
    rl.close();
    process.exit(0);
  });

  const history: Array<{ role: "user" | "assistant"; content: string }> = [];

  const ask = async () => {
    const line = await new Promise<string>((resolve) => {
      rl.question("tabman> ", resolve);
    });
    const trimmed = line.trim();
    if (!trimmed) {
      return ask();
    }
    if (trimmed.toLowerCase() === "/exit") {
      rl.close();
      return;
    }

    history.push({ role: "user", content: trimmed });
    const result = await sendCommand(daemonSocket, "chat", {
      prompt: trimmed,
      history
    });
    const response = result.response as { responseText: string; toolTrace?: string[] };
    if (response?.toolTrace && response.toolTrace.length > 0) {
      console.log(response.toolTrace.join("\n"));
    }
    if (response?.responseText) {
      console.log(response.responseText);
      history.push({ role: "assistant", content: response.responseText });
    }
    return ask();
  };

  await ask();
}

type Options = {
  json: boolean;
  windowId?: number;
  prompt?: string;
  dryRun: boolean;
  yes: boolean;
  method?: string;
  params?: string;
  extensionId?: string;
};

function parseOptions(args: string[]): Options {
  const options: Options = {
    json: false,
    dryRun: false,
    yes: false,
  };

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--json") {
      options.json = true;
      continue;
    }
    if (arg === "--window") {
      options.windowId = Number(args[i + 1]);
      i += 1;
      continue;
    }
    if (arg === "--prompt") {
      options.prompt = args[i + 1];
      i += 1;
      continue;
    }
    if (arg === "--dry-run") {
      options.dryRun = true;
      continue;
    }
    if (arg === "--yes") {
      options.yes = true;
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
      if (envelope.type === "cli.event" && envelope.id) {
        printEvent(message as { event: { type: string; name: string; payload: unknown } });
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

function printEvent(message: { event: { type: string; name: string; payload: unknown } }) {
  const { type, name, payload } = message.event;
  const label = type === "tool_call" ? "tool>" : "result>";
  const payloadText = trimText(JSON.stringify(payload), 200);
  const text = `${label} ${name} ${payloadText}`;
  console.log(colorGray(text));
  appendChatLog(text);
}

function trimText(value: string, max: number) {
  if (value.length <= max) {
    return value;
  }
  return value.slice(0, max - 1) + "…";
}

function colorGray(value: string) {
  return `\u001b[90m${value}\u001b[0m`;
}

function appendChatLog(line: string) {
  try {
    fs.mkdirSync(path.dirname(CHAT_LOG_PATH), { recursive: true });
    fs.appendFileSync(CHAT_LOG_PATH, `${line}\n`);
  } catch {
    // ignore logging failures
  }
}

async function confirmPlan(plan: Plan, rl?: readline.Interface): Promise<boolean> {
  console.log(JSON.stringify(plan, null, 2));
  const ownsRl = !rl;
  const activeRl = rl ?? readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });
  const answer = await new Promise<string>((resolve) => {
    activeRl.question("Execute this plan? (y/N) ", resolve);
  });
  if (ownsRl) {
    activeRl.close();
  }
  return answer.trim().toLowerCase() === "y";
}

function printHelp() {
  console.log("tabman <command> [options]\n");
  console.log("Commands:");
  console.log("  install-native-host --extension-id <id>");
  console.log("  ping");
  console.log("  status");
  console.log("  list [--window <id>] [--json]");
  console.log("  organize [--prompt <text>] [--dry-run] [--yes]");
  console.log("  cleanup [--dry-run] [--yes]");
  console.log("  chat");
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
