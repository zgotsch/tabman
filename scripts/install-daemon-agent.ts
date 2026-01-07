import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const LABEL = "com.tabman.daemon";
const homeDir = os.homedir();
const repoRoot = path.resolve(import.meta.dir, "..");
const daemonEntry = path.join(repoRoot, "packages", "daemon", "src", "index.ts");
const bunPath = process.execPath;
const binDir = path.join(repoRoot, "bin");
const wrapperPath = path.join(binDir, "tabman-daemon");

const launchAgentsDir = path.join(homeDir, "Library", "LaunchAgents");
const logsDir = path.join(homeDir, ".tabman", "logs");
const plistPath = path.join(launchAgentsDir, `${LABEL}.plist`);

const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
  <dict>
    <key>Label</key>
    <string>${LABEL}</string>
    <key>ProgramArguments</key>
    <array>
      <string>${wrapperPath}</string>
    </array>
    <key>WorkingDirectory</key>
    <string>${repoRoot}</string>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>StandardOutPath</key>
    <string>${path.join(logsDir, "daemon.out.log")}</string>
    <key>StandardErrorPath</key>
    <string>${path.join(logsDir, "daemon.err.log")}</string>
  </dict>
</plist>
`;

fs.mkdirSync(launchAgentsDir, { recursive: true });
fs.mkdirSync(logsDir, { recursive: true });
fs.mkdirSync(binDir, { recursive: true });
fs.writeFileSync(
  wrapperPath,
  `#!/bin/sh\nexec "${bunPath}" "${daemonEntry}"\n`
);
fs.chmodSync(wrapperPath, 0o755);
fs.writeFileSync(plistPath, plist);

const uid = typeof process.getuid === "function" ? process.getuid() : null;
if (uid === null) {
  console.log(`Wrote ${plistPath}`);
  console.log("Run launchctl manually to load the agent.");
  process.exit(0);
}

const domain = `gui/${uid}`;
const serviceTarget = `${domain}/${LABEL}`;

runLaunchctl(["bootout", serviceTarget], true);
runLaunchctl(["bootstrap", domain, plistPath]);
runLaunchctl(["enable", serviceTarget], true);
runLaunchctl(["kickstart", "-k", serviceTarget], true);

console.log(`LaunchAgent installed: ${plistPath}`);
console.log("Daemon should now auto-start and restart on crash.");

function runLaunchctl(args: string[], allowFailure = false) {
  const result = spawnSync("launchctl", args, { stdio: "inherit" });
  if (result.status !== 0 && !allowFailure) {
    process.exit(result.status ?? 1);
  }
}
