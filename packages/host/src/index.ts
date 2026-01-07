import net from "node:net";
import {
  DaemonHostRequest,
  DaemonHostResponse,
  ExtensionRequest,
  ExtensionResponse,
  FrameParser,
  ERROR_CODES,
  resolveDaemonAddress,
  writeFrame
} from "@tabman/shared";

const { host: daemonHost, port: daemonPort } = resolveDaemonAddress();
let daemonSocket: net.Socket | null = null;
let daemonAvailable = false;

const pending = new Map<string, (response: ExtensionResponse) => void>();
const requestMap = new Map<string, string>();

connectToDaemon();

const stdinParser = new FrameParser();
process.stdin.on("data", (chunk) => {
  stdinParser.push(chunk, (message) => {
    handleExtensionMessage(message);
  });
});
process.stdin.resume();

function connectToDaemon() {
  daemonSocket = net.createConnection({ host: daemonHost, port: daemonPort });
  const parser = new FrameParser();

  daemonSocket.on("connect", () => {
    daemonAvailable = true;
    writeFrame(daemonSocket as net.Socket, { type: "hello", role: "host" });
  });

  daemonSocket.on("data", (chunk) => {
    parser.push(chunk, (message) => {
      handleDaemonMessage(message);
    });
  });

  daemonSocket.on("error", (error) => {
    daemonAvailable = false;
    const message = `Daemon connection error: ${String(error)}. Start the daemon with: bun run daemon (listening on ${daemonHost}:${daemonPort}).`;
    console.error(message);
    process.exit(1);
  });

  daemonSocket.on("close", () => {
    daemonAvailable = false;
    console.error(
      `Daemon connection closed. Start the daemon with: bun run daemon (listening on ${daemonHost}:${daemonPort}).`
    );
    process.exit(1);
  });
}

function handleDaemonMessage(message: unknown) {
  if (!message || typeof message !== "object") {
    return;
  }
  const envelope = message as { type?: string };
  if (envelope.type !== "host.request") {
    return;
  }

  const requestEnvelope = message as DaemonHostRequest;
  const request = requestEnvelope.request as ExtensionRequest;
  requestMap.set(request.id, requestEnvelope.id);
  pending.set(request.id, (response) => {
    if (!daemonSocket) {
      return;
    }
    const hostResponse: DaemonHostResponse = {
      type: "host.response",
      id: requestEnvelope.id,
      response
    };
    writeFrame(daemonSocket, hostResponse);
  });

  writeFrame(process.stdout, request);
}

function handleExtensionMessage(message: unknown) {
  if (!message || typeof message !== "object") {
    return;
  }

  const envelope = message as { id?: string; ok?: boolean; method?: string };
  if (envelope.ok !== undefined && envelope.id) {
    const response = message as ExtensionResponse;
    const resolver = pending.get(envelope.id);
    if (resolver) {
      pending.delete(envelope.id);
      requestMap.delete(envelope.id);
      resolver(response);
    }
    return;
  }

  if (envelope.method && envelope.id) {
    if (envelope.method === "host.ping") {
      const response: ExtensionResponse = {
        id: envelope.id,
        ok: true,
        result: { ok: true }
      };
      writeFrame(process.stdout, response);
      return;
    }
    const response: ExtensionResponse = {
      id: envelope.id,
      ok: false,
      error: {
        code: daemonAvailable
          ? ERROR_CODES.INTERNAL
          : ERROR_CODES.DAEMON_UNAVAILABLE,
        message: daemonAvailable
          ? "Host does not accept extension-initiated requests"
          : "Daemon unavailable"
      }
    };
    writeFrame(process.stdout, response);
    if (!daemonAvailable) {
      process.exit(1);
    }
  }
}
