"use strict";
/*
 * Invoice Management (offline edition) launcher — compiled into "Invoice Management.exe" as a Windows GUI
 * program, so no console window appears. It:
 * 1. Refuses to start if any program file differs from the build (signed integrity manifest).
 * 2. Keeps the customer's data in %LOCALAPPDATA%\Invoice Management\data (survives updates and reinstalls).
 * 3. Creates this installation's own secret keys on first run.
 * 4. Starts the app hidden on a free local port and opens it in the browser (or just opens it if running).
 *    Messages go to data\logs; problems are shown in a message box.
 * "Invoice Management.exe --stop" (Start menu: Close Invoice Management) stops the running app.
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
const logDir = path.join(dataDir, "logs");
const nodeExe = path.join(appDir, "runtime", "node.exe");
const serverJs = path.join(appDir, "server.js");
const stateFile = path.join(dataDir, "running.json");

/** No console in a GUI program: write to data\logs\launcher.log instead. */
function log(message) {
  try {
    fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(path.join(logDir, "launcher.log"), `${new Date().toISOString()} ${message}\r\n`);
  } catch { /* logging must never stop the app */ }
}

function messageBox(message, icon) {
  const script = `Add-Type -AssemblyName PresentationFramework; [System.Windows.MessageBox]::Show('${String(message).replace(/'/g, "''")}', 'Invoice Management', 'OK', '${icon}') | Out-Null`;
  // Detached: the message stays on screen after this launcher has exited.
  spawn("powershell.exe", ["-NoProfile", "-WindowStyle", "Hidden", "-Command", script], { windowsHide: true, detached: true, stdio: "ignore" }).unref();
}

function fail(message) {
  log(`ERROR ${message}`);
  messageBox(message, "Error");
  setTimeout(() => process.exit(1), 500);
  // Stop here: callers expect fail() not to return.
  throw new StopLauncher();
}

class StopLauncher extends Error {}

/** Keeps the server log from growing forever: one previous copy is kept. */
function rotate(file, maxBytes) {
  try {
    if (fs.existsSync(file) && fs.statSync(file).size > maxBytes) fs.renameSync(file, `${file}.old`);
  } catch { /* ignore */ }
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

/** Chrome or Edge (Edge ships with Windows 10/11), whichever is installed. */
function findAppBrowser() {
  const roots = [process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA].filter(Boolean);
  const candidates = [];
  for (const root of roots) candidates.push(path.join(root, "Google", "Chrome", "Application", "chrome.exe"));
  for (const root of roots) candidates.push(path.join(root, "Microsoft", "Edge", "Application", "msedge.exe"));
  return candidates.find((file) => fs.existsSync(file)) || null;
}

/**
 * Opens the app in its own window like a normal program: no address bar or tabs, and the title bar shows
 * the page name (Dashboard, Invoices ...). Falls back to the default browser.
 */
function openBrowser(baseUrl) {
  const url = `${baseUrl}/dashboard`;
  const browser = findAppBrowser();
  if (browser) {
    spawn(browser, [`--app=${url}`, "--start-maximized"], { stdio: "ignore", detached: true, windowsHide: false }).unref();
    return;
  }
  spawn("cmd.exe", ["/c", "start", "", url], { stdio: "ignore", detached: true, windowsHide: true }).unref();
}

function readState() {
  try {
    return JSON.parse(fs.readFileSync(stateFile, "utf8"));
  } catch {
    return null;
  }
}

const startLock = path.join(dataDir, "starting.lock");

function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Only one launcher starts the server; a lock older than 2 minutes or from a closed launcher is ignored. */
function takeStartLock() {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      fs.writeFileSync(startLock, JSON.stringify({ pid: process.pid, at: Date.now() }), { flag: "wx" });
      return true;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      let holder = null;
      try { holder = JSON.parse(fs.readFileSync(startLock, "utf8")); } catch { /* unreadable: treat as stale */ }
      const stale = !holder || Date.now() - holder.at > 120_000 || !processAlive(holder.pid);
      if (!stale) return false;
      try { fs.rmSync(startLock, { force: true }); } catch { /* ignore */ }
    }
  }
  return false;
}

async function openIfRunning() {
  const state = readState();
  if (state && state.port && (await isOurAppRunning(state.port))) {
    openBrowser(`http://127.0.0.1:${state.port}`);
    log(`Already running at http://127.0.0.1:${state.port}`);
    setTimeout(() => process.exit(0), 1000);
    return true;
  }
  return false;
}

/** Start menu "Close Invoice Management": stops the hidden app server. */
function stop() {
  const state = readState();
  if (state && state.pid) {
    spawnSync("taskkill.exe", ["/PID", String(state.pid), "/T", "/F"], { windowsHide: true });
    log(`Stopped (pid ${state.pid}).`);
  }
  // Also stop any copy started from this program folder that the state file does not know about.
  const script = `$t='${appDir.replace(/'/g, "''")}'; Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($t + '\\runtime') } | Stop-Process -Force -ErrorAction SilentlyContinue`;
  spawnSync("powershell.exe", ["-NoProfile", "-WindowStyle", "Hidden", "-Command", script], { windowsHide: true });
  try { fs.rmSync(stateFile, { force: true }); fs.rmSync(startLock, { force: true }); } catch { /* ignore */ }
  messageBox("Invoice Management has been closed.", "Information");
  setTimeout(() => process.exit(0), 500);
}

async function main() {
  if (process.argv.includes("--stop")) return stop();

  // Already running? Just open it.
  if (await openIfRunning()) return;

  // Another click while the app is still starting: wait for that start instead of starting a second copy.
  fs.mkdirSync(dataDir, { recursive: true });
  if (!takeStartLock()) {
    log("Already starting; waiting for it.");
    for (let i = 0; i < 180; i += 1) {
      await new Promise((r) => setTimeout(r, 500));
      if (await openIfRunning()) return;
      if (!fs.existsSync(startLock)) break;
    }
    if (await openIfRunning()) return;
    fail("Invoice Management is still starting. Please wait a moment and open it again.");
  }
  process.on("exit", () => { try { fs.rmSync(startLock, { force: true }); } catch { /* ignore */ } });

  if (!fs.existsSync(nodeExe) || !fs.existsSync(serverJs)) fail("Program files are missing. Please reinstall Invoice Management.");
  checkIntegrity();

  fs.mkdirSync(path.join(dataDir, "uploads"), { recursive: true });
  fs.mkdirSync(logDir, { recursive: true });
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

  const serverLog = path.join(logDir, "server.log");
  rotate(serverLog, 5 * 1024 * 1024);
  const output = fs.openSync(serverLog, "a");
  // Hidden and detached: the server keeps running after this launcher exits.
  const child = spawn(nodeExe, [serverJs], { cwd: appDir, env, detached: true, windowsHide: true, stdio: ["ignore", output, output] });
  log(`Starting server (pid ${child.pid}) at ${url}`);

  if (await waitForApp(port, child)) {
    fs.writeFileSync(stateFile, JSON.stringify({ port, pid: child.pid, startedAt: new Date().toISOString() }));
    log(`Ready: ${url}`);
    child.unref();
    try { fs.rmSync(startLock, { force: true }); } catch { /* ignore */ }
    openBrowser(url);
    setTimeout(() => process.exit(0), 1000);
  } else if (child.exitCode !== null) {
    fail(`Invoice Management stopped while starting. Details are in:\n${serverLog}`);
  } else {
    child.unref();
    fail(`Invoice Management is taking longer than usual to start. Try opening ${url} in your browser in a minute.`);
  }
}

main().catch((error) => {
  if (error instanceof StopLauncher) return;
  try { fail(error && error.message ? error.message : String(error)); } catch { /* already reported */ }
});
