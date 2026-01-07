import { test, expect } from "bun:test";
import net from "node:net";
import { spawn } from "bun";
import { FrameParser, writeFrame } from "../../packages/shared/src/framing";

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (typeof address === "object" && address) {
        const port = address.port;
        server.close(() => resolve(port));
        return;
      }
      server.close();
      reject(new Error("Unable to determine free port"));
    });
  });
}

async function startDaemon(port: number) {
  const proc = spawn({
    cmd: ["bun", "packages/daemon/src/index.ts"],
    env: {
      ...process.env,
      TABMAN_DAEMON_HOST: "127.0.0.1",
      TABMAN_DAEMON_PORT: String(port),
      TABMAN_CLAUDE_MOCK: "1"
    },
    stdout: "pipe",
    stderr: "pipe"
  });
  return proc;
}

function startHostStub(port: number) {
  const socket = net.createConnection({ host: "127.0.0.1", port });
  const parser = new FrameParser();

  socket.on("connect", () => {
    writeFrame(socket, { type: "hello", role: "host" });
  });

  socket.on("data", (chunk) => {
    parser.push(chunk, (message) => {
      if (!message || typeof message !== "object") {
        return;
      }
      const envelope = message as { type?: string };
      if (envelope.type !== "host.request") {
        return;
      }
      const requestEnvelope = message as {
        type: "host.request";
        id: string;
        request: { id: string; method: string; params?: unknown };
      };
      const method = requestEnvelope.request.method;
      let result: unknown = { ok: true };
      if (method === "tabs.list" || method === "windows.list" || method === "groups.list") {
        result = [];
      }
      writeFrame(socket, {
        type: "host.response",
        id: requestEnvelope.id,
        response: { id: requestEnvelope.request.id, ok: true, result }
      });
    });
  });

  return socket;
}

async function waitForDaemon(host: string, port: number) {
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    try {
      await new Promise<void>((resolve, reject) => {
        const socket = net.createConnection({ host, port });
        socket.once("connect", () => {
          socket.end();
          resolve();
        });
        socket.once("error", reject);
      });
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error("Daemon did not become ready in time");
}

test(
  "organize --dry-run returns mock plan",
  async () => {
  const port = await getFreePort();
  const daemon = await startDaemon(port);
  await waitForDaemon("127.0.0.1", port);
  const host = startHostStub(port);

  const cli = spawn({
    cmd: [
      "bun",
      "packages/cli/src/index.ts",
      "organize",
      "--dry-run",
      "--json"
    ],
    env: {
      ...process.env,
      TABMAN_DAEMON_HOST: "127.0.0.1",
      TABMAN_DAEMON_PORT: String(port)
    },
    stdout: "pipe",
    stderr: "pipe"
  });

  const stdout = await new Response(cli.stdout).text();
  const stderr = await new Response(cli.stderr).text();

  host.end();
  daemon.kill();

  expect(stderr.trim()).toBe("");
  const output = JSON.parse(stdout);
  expect(output.plan.goal).toBe("Mock plan");
  },
  10000
);
