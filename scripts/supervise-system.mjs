import { execFile, spawn } from "node:child_process";
import { appendFileSync, closeSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import { createConnection } from "node:net";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const host = "127.0.0.1";
const port = 3000;
const baseUrl = `http://${host}:${port}`;
const logDir = join(root, ".logs");
const logFile = join(logDir, "system-supervisor.log");
const next = join(root, "node_modules", "next", "dist", "bin", "next");
const taskkill = join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe");

mkdirSync(logDir, { recursive: true });

function log(message) {
  appendFileSync(logFile, `[${new Date().toISOString()}] ${message}\n`);
}

function portIsBusy() {
  return new Promise((resolve) => {
    const socket = createConnection({ host, port });
    const finish = (busy) => {
      socket.destroy();
      resolve(busy);
    };
    socket.once("connect", () => finish(true));
    socket.once("error", (error) => finish(error.code !== "ECONNREFUSED"));
    socket.setTimeout(1_000, () => finish(true));
  });
}

async function check(path, timeout) {
  try {
    const response = await fetch(baseUrl + path, { signal: AbortSignal.timeout(timeout) });
    await response.arrayBuffer();
    return response.ok;
  } catch {
    return false;
  }
}

function startServer() {
  const output = openSync(join(logDir, "supervised-next.log"), "w");
  try {
    const child = spawn(process.execPath, [next, "dev", "-H", host, "-p", String(port)], {
      cwd: root,
      env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
      stdio: ["ignore", output, output],
      windowsHide: true
    });
    let ended = false;
    const exited = new Promise((resolve) => {
      const finish = (message) => {
        ended = true;
        log(message);
        resolve();
      };
      child.once("error", (error) => finish(`Server launch failed: ${error.message}`));
      child.once("exit", (code, signal) => finish(`Server exited: ${code ?? signal}`));
    });
    log(`Started server process ${child.pid}`);
    return { child, exited, hasEnded: () => ended };
  } finally {
    closeSync(output);
  }
}

async function stopServer(server) {
  if (server.hasEnded() || !server.child.pid) return;
  // Next.js runs its listener in a child of the dev launcher.
  await new Promise((resolve) => execFile(taskkill, ["/PID", String(server.child.pid), "/T", "/F"], {
    windowsHide: true,
    timeout: 10_000
  }, (error) => {
    if (error && !server.hasEnded()) log(`Could not stop server process: ${error.message}`);
    resolve();
  }));
}

let stopping = false;
let server;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  if (server) await stopServer(server);
}
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());

log("Supervisor started");
while (!stopping) {
  if (await portIsBusy()) {
    log("Port 3000 already in use; leaving the existing process alone");
    await wait(30_000);
    continue;
  }
  if (stopping) break;

  server = startServer();
  const startupDeadline = Date.now() + 120_000;
  let ready = false;
  let failures = 0;
  let nextReminderCheck = Date.now();
  while (!stopping && !server.hasEnded()) {
    if (await check("/", 8_000)) {
      if (server.hasEnded() || stopping) break;
      if (!ready) log("Homepage is ready");
      ready = true;
      failures = 0;
      // Keep the same periodic reminder pass used by the previous scheduled task.
      if (Date.now() >= nextReminderCheck) {
        nextReminderCheck = Date.now() + 300_000;
        void check("/api/bootstrap", 60_000).then((ok) => log(ok ? "Application check passed" : "Application check timed out or failed"));
      }
    } else if (ready ? ++failures >= 3 : Date.now() >= startupDeadline) {
      log("Homepage is not responding; restarting the supervised server");
      await stopServer(server);
      break;
    }
    await Promise.race([server.exited, wait(ready ? 15_000 : 2_000)]);
  }
  if (stopping) break;
  await wait(5_000);
}
