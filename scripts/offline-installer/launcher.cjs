"use strict";
/*
 * Invoice Management (offline edition) launcher — compiled into "Invoice Management.exe".
 * 1. Refuses to start if any program file differs from the build (signed integrity manifest).
 * 2. Keeps the customer's data in %LOCALAPPDATA%\Invoice Management\data (survives updates and reinstalls).
 * 3. Creates this installation's own secret keys on first run.
 * 4. Starts the app on a free local port and opens it in the browser (or just opens it if already running).
 * The licence itself is checked inside the app (Activate screen) with the same public key.
 */
const { spawn, spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const core = /*__CORE__*/ null;
const PUBLIC_KEY = /*__PUBLIC_KEY__*/ "";

const appDir = path.dirname(process.execPath);
const dataDir = process.env.INVOICE_DATA_DIR || path.join(process.env.LOCALAPPDATA || os.homedir(), "Invoice Management", "data");
const nodeExe = path.join(appDir, "runtime", "node.exe");
const serverJs = path.join(appDir, "server.js");
const stateFile = path.join(dataDir, "running.json");

function fail(message) {
  console.error("");
  console.error("Invoice Management could not start:");
  console.error("  " + message);
  console.error("");
  spawnSync("powershell.exe", ["-NoProfile", "-Command", `Add-Type -AssemblyName PresentationFramework; [System.Windows.MessageBox]::Show(${JSON.stringify(message)}, 'Invoice Management', 'OK', 'Error') | Out-Null`], { windowsHide: true });
  process.exit(1);
}

function checkIntegrity() {
  const manifestPath = path.join(appDir, "integrity.json");
  if (!fs.existsSync(manifestPath)) fail("Program files are incomplete (integrity.json missing). Please reinstall.");
  let files;
  try {
    files = core.verifyManifest(PUBLIC_KEY, fs.readFileSync(manifestPath, "utf8"));
  } catch {
    fail("Program files have been modified. Please reinstall Invoice Management.");
  }
  for (const [relative, expected] of Object.entries(files)) {
    const full = path.join(appDir, relative);
    if (!fs.existsSync(full) || core.sha256File(full) !== expected) {
      fail(`Program file ${relative} is missing or has been modified. Please reinstall Invoice Management.`);
    }
  }
}

function secrets() {
  const file = path.join(dataDir, "secrets.json");
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8"));
  const created = {
    AUTH_SECRET: crypto.randomBytes(48).toString("base64url"),
    BANK_FIELD_ENCRYPTION_KEY: crypto.randomBytes(32).toString("base64")
  };
  fs.writeFileSync(file, JSON.stringify(created, null, 2), { mode: 0o600 });
  return created;
}

function isOurAppRunning(port) {
  return new Promise((resolve) => {
    const request = http.get({ host: "127.0.0.1", port, path: "/login", timeout: 1500 }, (response) => {
      response.resume();
      resolve(response.statusCode === 200 || response.statusCode === 307);
    });
    request.on("error", () => resolve(false));
    request.on("timeout", () => { request.destroy(); resolve(false); });
  });
}

function portIsFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => server.close(() => resolve(true)));
    server.listen(port, "127.0.0.1");
  });
}

async function waitForApp(port, child) {
  for (let i = 0; i < 120; i += 1) {
    if (child.exitCode !== null) return false;
    if (await isOurAppRunning(port)) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

function openBrowser(url) {
  spawn("cmd.exe", ["/c", "start", "", url], { stdio: "ignore", detached: true, windowsHide: true }).unref();
}

async function main() {
  console.log("Invoice Management (offline edition)");
  console.log("Starting… keep this window open while you use the app.\n");

  // Already running? Just open it.
  if (fs.existsSync(stateFile)) {
    try {
      const { port } = JSON.parse(fs.readFileSync(stateFile, "utf8"));
      if (port && (await isOurAppRunning(port))) {
        openBrowser(`http://127.0.0.1:${port}`);
        console.log(`Already running at http://127.0.0.1:${port}`);
        setTimeout(() => process.exit(0), 1500);
        return;
      }
    } catch { /* stale state file */ }
  }

  if (!fs.existsSync(nodeExe) || !fs.existsSync(serverJs)) fail("Program files are missing. Please reinstall Invoice Management.");
  checkIntegrity();

  fs.mkdirSync(path.join(dataDir, "uploads"), { recursive: true });
  const database = path.join(dataDir, "invoice.db");
  if (!fs.existsSync(database)) fs.copyFileSync(path.join(appDir, "offline-data", "offline-template.db"), database);

  let port = 3000;
  while (port < 3050 && !(await portIsFree(port))) port += 1;
  if (port >= 3050) fail("No free local port between 3000 and 3049.");

  const url = `http://127.0.0.1:${port}`;
  const env = {
    ...process.env,
    ...secrets(),
    NODE_ENV: "production",
    HOSTNAME: "127.0.0.1",
    PORT: String(port),
    DATABASE_URL: "file:" + database.split(path.sep).join("/"),
    UPLOAD_DIR: path.join(dataDir, "uploads"),
    NEXT_PUBLIC_APP_URL: url,
    ALLOWED_ORIGIN: url,
    LICENCE_FILE: path.join(dataDir, "licence.key"),
    LICENCE_MODE: "required",
    NEXT_TELEMETRY_DISABLED: "1"
  };

  const child = spawn(nodeExe, [serverJs], { cwd: appDir, env, stdio: ["ignore", "inherit", "inherit"], windowsHide: false });
  child.on("exit", (code) => {
    try { fs.rmSync(stateFile, { force: true }); } catch { /* ignore */ }
    process.exit(code || 0);
  });
  process.on("SIGINT", () => child.kill());

  if (await waitForApp(port, child)) {
    fs.writeFileSync(stateFile, JSON.stringify({ port, pid: child.pid, startedAt: new Date().toISOString() }));
    console.log(`\nReady: ${url}`);
    console.log(`Your data: ${dataDir}\n`);
    openBrowser(url);
  } else if (child.exitCode === null) {
    console.error("The app is taking longer than usual to start. It will open when ready: " + url);
  }
}

main().catch((error) => fail(error && error.message ? error.message : String(error)));
