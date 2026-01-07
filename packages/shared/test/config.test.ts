import { describe, expect, test } from "bun:test";
import { resolveDaemonAddress } from "../src/config";

function makeEnv(overrides: Record<string, string | undefined>) {
  return { ...process.env, ...overrides } as NodeJS.ProcessEnv;
}

describe("config", () => {
  test("uses env override for daemon host/port", () => {
    const env = makeEnv({
      TABMAN_DAEMON_HOST: "127.0.0.2",
      TABMAN_DAEMON_PORT: "49999"
    });
    expect(resolveDaemonAddress(env)).toEqual({ host: "127.0.0.2", port: 49999 });
  });
});
