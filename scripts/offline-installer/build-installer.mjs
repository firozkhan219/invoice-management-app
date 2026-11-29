// Builds the offline edition installer for Windows:  node scripts/offline-installer/build-installer.mjs
// Output: dist/offline/Invoice Management Setup.exe  (one file to give to a customer)
//
// Needs the vendor private key (scripts/licence/create-vendor-keys.mjs) to sign the program-file list.
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { cp, copyFile, mkdir, readdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const require = createRequire(import.meta.url);
const core = require("../licence/licence-core.cjs");

const root = process.cwd();
const version = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version;
const outDir = path.join(root, "dist", "offline");
const appDir = path.join(outDir, "app");
const workDir = path.join(os.tmpdir(), "invapp-installer-build");
const prismaCli = path.join(root, "node_modules", "prisma", "build", "index.js");
const nextCli = path.join(root, "node_modules", "next", "dist", "bin", "next");
const postjectCli = path.join(root, "node_modules", "postject", "dist", "cli.js");
const vendorDir = process.env.INVOICE_LICENSING_DIR || path.join(os.homedir(), ".invoice-management-licensing");
const privateKeyPem = readFileSync(path.join(vendorDir, "vendor-private-key.pem"), "utf8");
const publicKey = readFileSync(path.join(root, "scripts", "licence", "public-key.txt"), "utf8").trim();

function step(message) {
  console.log(`\n=== ${message}`);
}

function run(command, args, options = {}) {
  const executable = command === "node" ? process.execPath : command;
  const result = spawnSync(executable, args, {
    cwd: options.cwd || root,
    env: options.env || process.env,
    encoding: options.capture ? "utf8" : undefined,
    stdio: options.capture ? "pipe" : "inherit",
    shell: false,
    maxBuffer: 64 * 1024 * 1024
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    if (options.capture) process.stderr.write(result.stderr || "");
    throw new Error(`${command} ${args.slice(0, 3).join(" ")} failed (exit ${result.status}).`);
  }
  return options.capture ? result.stdout : "";
}

async function walk(dir, base = dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full, base)));
    else out.push(path.relative(base, full));
  }
  return out;
}

// Build-time settings. NEXT_PUBLIC_EDITION=offline is compiled into the code and turns the licence on.
const buildEnv = {
  ...process.env,
  NODE_ENV: "production",
  NEXT_PUBLIC_EDITION: "offline",
  NEXT_TELEMETRY_DISABLED: "1",
  DATABASE_URL: "file:" + path.join(workDir, "build.db").replace(/\\/g, "/"),
  UPLOAD_DIR: path.join(workDir, "uploads"),
  NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3000",
  AUTH_SECRET: "build-time-placeholder-not-used-at-runtime-000000",
  BANK_FIELD_ENCRYPTION_KEY: Buffer.alloc(32).toString("base64")
};

step("Preparing");
await rm(outDir, { recursive: true, force: true });
await rm(workDir, { recursive: true, force: true });
await mkdir(appDir, { recursive: true });
await mkdir(workDir, { recursive: true });

step("Building the offline edition (SQLite, licence required)");
run("node", ["scripts/prepare-offline-schema.mjs"], { env: buildEnv });
run("node", [prismaCli, "generate", "--schema", "prisma/schema.offline.prisma"], { env: buildEnv });
if (process.argv.includes("--skip-build")) {
  console.log("Reusing the existing offline build in .next (--skip-build).");
} else {
  run("node", [nextCli, "build"], { env: buildEnv });
}

step("Assembling program files");
await cp(path.join(root, ".next", "standalone"), appDir, { recursive: true });
await rm(path.join(appDir, ".next", "static"), { recursive: true, force: true });
await cp(path.join(root, ".next", "static"), path.join(appDir, ".next", "static"), { recursive: true });
if (existsSync(path.join(root, "public"))) await cp(path.join(root, "public"), path.join(appDir, "public"), { recursive: true });
// Allow-list: Next.js file tracing copies the whole project (source code, docs, zips, settings files)
// into the standalone folder. Ship only what the app needs to run; delete everything else.
const KEEP = new Set([".next", "node_modules", "public", "server.js", "package.json"]);
for (const entry of await readdir(appDir)) {
  if (!KEEP.has(entry)) await rm(path.join(appDir, entry), { recursive: true, force: true });
}
await rm(path.join(appDir, ".next", "cache"), { recursive: true, force: true });
// Turbopack links hashed module names (.next/node_modules/@prisma/client-<hash>) to absolute paths on
// this PC. Replace every link with a real copy so the program works on the customer's computer.
async function materialiseLinks(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) {
      const target = await realpath(full);
      const insideModules = path.relative(path.join(root, "node_modules"), target);
      const local = insideModules.startsWith("..") ? null : path.join(appDir, "node_modules", insideModules);
      const source = local && existsSync(local) ? local : target;
      await rm(full, { recursive: true, force: true });
      await cp(source, full, { recursive: true, dereference: true });
      console.log(`Copied link ${path.relative(appDir, full)} <- ${path.relative(root, source)}`);
    } else if (entry.isDirectory()) {
      await materialiseLinks(full);
    }
  }
}
await materialiseLinks(appDir);
for (const file of await walk(appDir)) {
  if (/\.(db|db-journal|sqlite)$/i.test(file)) await rm(path.join(appDir, file), { force: true });
}

step("Blank database and bundled Node.js runtime");
const schemaSql = run("node", [prismaCli, "migrate", "diff", "--from-empty", "--to-schema-datamodel", "prisma/schema.offline.prisma", "--script"], { capture: true, env: buildEnv });
await mkdir(path.join(appDir, "offline-data"), { recursive: true });
const template = new DatabaseSync(path.join(appDir, "offline-data", "offline-template.db"));
template.exec("PRAGMA foreign_keys = OFF;");
template.exec(schemaSql);
template.exec("PRAGMA foreign_keys = ON;");
template.close();
await mkdir(path.join(appDir, "runtime"), { recursive: true });
await copyFile(process.execPath, path.join(appDir, "runtime", "node.exe"));
// Reset Password tool (Start menu shortcut) and the password-hash library it uses (no dependencies).
// It checks the customer's licence key, so the licence core and public key are embedded like in the launcher.
const resetSource = (await readFile(path.join(root, "scripts", "offline-installer", "reset-password.cjs"), "utf8"))
  .replace("/*__CORE__*/ null", () => `(function () { const module = { exports: {} }; const exports = module.exports;\n${readFileSync(path.join(root, "scripts", "licence", "licence-core.cjs"), "utf8")}\nreturn module.exports; })()`)
  .replace('/*__PUBLIC_KEY__*/ ""', () => JSON.stringify(publicKey));
if (resetSource.includes("/*__CORE__*/") || resetSource.includes("/*__PUBLIC_KEY__*/")) throw new Error("reset-password.cjs placeholders were not replaced.");
await writeFile(path.join(appDir, "reset-password.cjs"), resetSource);
await rm(path.join(appDir, "node_modules", "bcryptjs"), { recursive: true, force: true });
await cp(path.join(root, "node_modules", "bcryptjs"), path.join(appDir, "node_modules", "bcryptjs"), { recursive: true, dereference: true });

step("Signing the program-file list (tamper check)");
const protectedFiles = (await walk(appDir)).filter((file) => {
  const posix = file.split(path.sep).join("/");
  return posix === "server.js" || posix === "package.json" || posix === "reset-password.cjs" || posix.startsWith(".next/server/") || posix === ".next/BUILD_ID" || posix === ".next/required-server-files.json";
});
const hashes = {};
for (const file of protectedFiles) hashes[file.split(path.sep).join("/")] = core.sha256File(path.join(appDir, file));
await writeFile(path.join(appDir, "integrity.json"), core.signManifest(privateKeyPem, hashes));
console.log(`Signed ${protectedFiles.length} program files.`);

step("Building Invoice Management.exe (launcher)");
const coreSource = await readFile(path.join(root, "scripts", "licence", "licence-core.cjs"), "utf8");
const launcherSource = (await readFile(path.join(root, "scripts", "offline-installer", "launcher.cjs"), "utf8"))
  .replace("/*__CORE__*/ null", () => `(function () { const module = { exports: {} }; const exports = module.exports;\n${coreSource}\nreturn module.exports; })()`)
  .replace('/*__PUBLIC_KEY__*/ ""', () => JSON.stringify(publicKey));
const launcherJs = path.join(workDir, "launcher.cjs");
const blob = path.join(workDir, "launcher.blob");
await writeFile(launcherJs, launcherSource);
await writeFile(path.join(workDir, "sea.json"), JSON.stringify({ main: launcherJs, output: blob, disableExperimentalSEAWarning: true, useSnapshot: false, useCodeCache: true }));
run("node", ["--experimental-sea-config", path.join(workDir, "sea.json")]);
const launcherExe = path.join(appDir, "Invoice Management.exe");
await copyFile(process.execPath, launcherExe);
run("node", [postjectCli, launcherExe, "NODE_SEA_BLOB", blob, "--sentinel-fuse", "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2", "--overwrite"]);
// Mark the launcher as a Windows GUI program (PE subsystem 2) so no black console window opens.
// The server it starts runs hidden; messages go to data\logs.
{
  const exe = await readFile(launcherExe);
  const peOffset = exe.readUInt32LE(0x3c);
  if (exe.toString("latin1", peOffset, peOffset + 4) !== "PE\0\0") throw new Error("Launcher is not a Windows program.");
  const subsystemOffset = peOffset + 24 + 68; // optional header + Subsystem field (same place for PE32 and PE32+)
  if (exe.readUInt16LE(subsystemOffset) !== 3) throw new Error("Unexpected launcher subsystem.");
  exe.writeUInt16LE(2, subsystemOffset);
  await writeFile(launcherExe, exe);
  console.log("Launcher set to run without a console window.");
}

step("Safety scan (no live passwords or private keys in the package)");
const forbidden = [/mysql:\/\/[^"'\s]*:[^"'\s]*@/i, /BEGIN PRIVATE KEY/, /decorati_inv/i];
for (const file of await walk(appDir)) {
  if (!/\.(js|json|cjs|mjs|txt|md|env|html)$/i.test(file)) continue;
  const full = path.join(appDir, file);
  if ((await stat(full)).size > 20 * 1024 * 1024) continue;
  const text = await readFile(full, "utf8");
  const hit = forbidden.find((pattern) => pattern.test(text));
  if (hit) throw new Error(`Refusing to package: ${file} contains a secret (${hit}).`);
}
console.log("Clean.");

step("Packing installer");
const installCmd = await readFile(path.join(root, "scripts", "offline-installer", "install.cmd"), "utf8");
const uninstallCmd = await readFile(path.join(root, "scripts", "offline-installer", "uninstall.cmd"), "utf8");
await writeFile(path.join(appDir, "uninstall.cmd"), uninstallCmd.replace(/\r?\n/g, "\r\n"));
await writeFile(path.join(appDir, "version.txt"), `${version}\r\n`);
const staging = path.join(workDir, "setup");
await mkdir(staging, { recursive: true });
run(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe"), ["-a", "-c", "-f", path.join(staging, "app.zip"), "-C", appDir, "."]);
await writeFile(path.join(staging, "install.cmd"), installCmd.replace(/__VERSION__/g, version).replace(/\r?\n/g, "\r\n"));

const setupExe = path.join(workDir, "setup.exe");
const sed = `[Version]
Class=IEXPRESS
SEDVersion=3
[Options]
PackagePurpose=InstallApp
ShowInstallProgramWindow=1
HideExtractAnimation=0
UseLongFileName=1
InsideCompressed=0
CAB_FixedSize=0
CAB_ResvCodeSigning=0
RebootMode=N
InstallPrompt=%InstallPrompt%
DisplayLicense=%DisplayLicense%
FinishMessage=%FinishMessage%
TargetName=%TargetName%
FriendlyName=%FriendlyName%
AppLaunched=%AppLaunched%
PostInstallCmd=%PostInstallCmd%
AdminQuietInstCmd=%AdminQuietInstCmd%
UserQuietInstCmd=%UserQuietInstCmd%
SourceFiles=SourceFiles
[Strings]
InstallPrompt=Install Invoice Management ${version} on this computer?
DisplayLicense=
FinishMessage=
TargetName=${setupExe}
FriendlyName=Invoice Management ${version} Setup
AppLaunched=cmd.exe /c .\\install.cmd
PostInstallCmd=<None>
AdminQuietInstCmd=cmd.exe /c .\\install.cmd
UserQuietInstCmd=cmd.exe /c .\\install.cmd
FILE0="app.zip"
FILE1="install.cmd"
[SourceFiles]
SourceFiles0=${staging}\\
[SourceFiles0]
%FILE0%=
%FILE1%=
`;
const sedPath = path.join(workDir, "setup.sed");
await writeFile(sedPath, sed);
run("iexpress.exe", ["/N", "/Q", sedPath]);
if (!existsSync(setupExe)) throw new Error("IExpress did not produce the installer.");
const finalExe = path.join(outDir, "Invoice Management Setup.exe");
await copyFile(setupExe, finalExe);
const size = (await stat(finalExe)).size;
console.log(`\nDone: ${path.relative(root, finalExe)} (${(size / 1024 / 1024).toFixed(1)} MB)`);
