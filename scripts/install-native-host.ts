import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const args = process.argv.slice(2);
const extensionIdIndex = args.findIndex((arg) => arg === "--extension-id");
const extensionId =
  extensionIdIndex >= 0 ? args[extensionIdIndex + 1] : undefined;

if (!extensionId) {
  console.error("Missing --extension-id <id>");
  process.exit(1);
}

const repoRoot = path.resolve(import.meta.dir, "..");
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

console.error(`Wrote Native Messaging manifest to ${manifestPath}`);
console.error(`Host path: ${hostPath}`);
