// Collects the offline edition into a separate release folder (default: D:\offline inv26).
//   node scripts/offline-installer/build-release.mjs ["D:\\offline inv26"]
// Run build-installer.mjs first. Makes:
//   For customers\Invoice Management Setup.exe  + install guide
//   For you (seller)\Licence Generator.exe       + seller guide  (reads your private key from your user folder)
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
require("../licence/licence-core.cjs"); // fail early if the core is broken

const root = process.cwd();
const releaseDir = process.argv[2] || "D:\\offline inv26";
const setupExe = path.join(root, "dist", "offline", "Invoice Management Setup.exe");
const version = JSON.parse(await readFile(path.join(root, "package.json"), "utf8")).version;
const workDir = path.join(os.tmpdir(), "invapp-generator-build");
const postjectCli = path.join(root, "node_modules", "postject", "dist", "cli.js");
const vendorDir = path.join(os.homedir(), ".invoice-management-licensing");

if (!existsSync(setupExe)) {
  console.error("Run node scripts/offline-installer/build-installer.mjs first.");
  process.exit(1);
}

function run(command, args) {
  const result = spawnSync(command === "node" ? process.execPath : command, args, { cwd: root, stdio: "inherit", shell: false });
  if (result.status !== 0) throw new Error(`${command} failed`);
}

const customersDir = path.join(releaseDir, "Offline Setup", "For customers");
const sellerDir = path.join(releaseDir, "Offline Setup", "For you (seller)");
const onlineDir = path.join(releaseDir, "Online Setup");
// Files are replaced in place (not by deleting the folders) so an open Explorer window doesn't block the build.
await mkdir(customersDir, { recursive: true });
await mkdir(sellerDir, { recursive: true });
await mkdir(onlineDir, { recursive: true });
await copyFile(setupExe, path.join(customersDir, "Invoice Management Setup.exe"));

// "Get Machine ID.exe": tiny Windows program (built with the C# compiler included in Windows) so a
// customer can send their Machine ID before installing. Checked against the licence core's machineId().
const csc = path.join(process.env.SystemRoot || "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
const machineIdExe = path.join(customersDir, "Get Machine ID.exe");
run(csc, ["/nologo", "/target:winexe", "/optimize+", `/out:${machineIdExe}`, "/r:System.Windows.Forms.dll", "/r:System.Drawing.dll", path.join(root, "scripts", "offline-installer", "get-machine-id.cs")]);
const printed = spawnSync(machineIdExe, ["--print"], { encoding: "utf8" }).stdout.trim();
const expectedId = require("../licence/licence-core.cjs").machineId();
if (printed !== expectedId) throw new Error(`Get Machine ID.exe gave ${printed || "nothing"}, expected ${expectedId}.`);
console.log(`Get Machine ID.exe OK (${printed} on this PC).`);

// Licence Generator as a single EXE: the shared core + public key + the generator, no Node needed.
await rm(workDir, { recursive: true, force: true });
await mkdir(workDir, { recursive: true });
const coreSource = await readFile(path.join(root, "scripts", "licence", "licence-core.cjs"), "utf8");
const publicKey = (await readFile(path.join(root, "scripts", "licence", "public-key.txt"), "utf8")).trim();
const generator = `"use strict";
const core = (function () { const module = { exports: {} }; const exports = module.exports;
${coreSource}
return module.exports; })();
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline");
const PUBLIC_KEY = ${JSON.stringify(publicKey)};
const vendorDir = process.env.INVOICE_LICENSING_DIR || path.join(os.homedir(), ".invoice-management-licensing");
const privatePath = path.join(vendorDir, "vendor-private-key.pem");
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = (q) => new Promise((resolve) => rl.question(q, (a) => resolve(a.trim())));
function pause(code) { rl.question("\\nPress Enter to close...", () => { rl.close(); process.exit(code); }); }
(async () => {
  console.log("\\n  Invoice Management ${version} - Licence Generator\\n");
  if (!fs.existsSync(privatePath)) { console.log("  Your private signing key was not found at:\\n  " + privatePath + "\\n  Copy your backed-up vendor-private-key.pem there."); return pause(1); }
  const details = {};
  details.company = await ask("  Customer company name (exactly as on their invoices): ");
  details.phone = await ask("  Customer phone number: ");
  details.email = (await ask("  Customer email (optional): ")) || undefined;
  details.machine = await ask("  Machine ID from their Activate screen: ");
  details.expires = (await ask("  End date YYYY-MM-DD (blank = lifetime): ")) || undefined;
  let result;
  try { result = core.issueLicence(fs.readFileSync(privatePath, "utf8"), details); }
  catch (e) { console.log("\\n  Could not make the licence: " + e.message); return pause(1); }
  const check = core.verifyLicence(PUBLIC_KEY, result.key, result.payload.machine);
  if (!check.valid) { console.log("\\n  Self-check failed: " + check.reason + "\\n  This private key does not belong to this version of the app."); return pause(1); }
  const p = result.payload;
  const issuedDir = path.join(vendorDir, "issued");
  fs.mkdirSync(issuedDir, { recursive: true });
  const safe = p.company.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").slice(0, 40) || "customer";
  const keyFile = path.join(issuedDir, p.no + "-" + safe + ".txt");
  fs.writeFileSync(keyFile, ["Invoice Management licence", "Licensed to: " + p.company, "Phone: " + p.phone, p.email ? "Email: " + p.email : "", "Machine ID: " + p.machine, "Valid until: " + (p.expires || "Lifetime"), "Licence no.: " + p.no, "", "Licence key (paste into the Activate screen):", result.key, ""].join("\\r\\n"));
  const register = path.join(vendorDir, "issued-licences.csv");
  if (!fs.existsSync(register)) fs.appendFileSync(register, "licence_no,issued,company,phone,email,machine_id,valid_until\\r\\n");
  const csv = (v) => '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"';
  fs.appendFileSync(register, [p.no, p.issued, p.company, p.phone, p.email, p.machine, p.expires || "Lifetime"].map(csv).join(",") + "\\r\\n");
  console.log("\\n  Licence made for " + p.company + " (" + (p.expires ? "until " + p.expires : "lifetime") + ")");
  console.log("  Licence no. " + p.no + "\\n\\n" + result.key);
  console.log("\\n  Saved: " + keyFile + "\\n  Recorded in: " + register);
  console.log("  (Open the saved file to copy the key for the customer.)");
  pause(0);
})();
`;
const generatorJs = path.join(workDir, "generator.cjs");
const blob = path.join(workDir, "generator.blob");
await writeFile(generatorJs, generator);
await writeFile(path.join(workDir, "sea.json"), JSON.stringify({ main: generatorJs, output: blob, disableExperimentalSEAWarning: true, useSnapshot: false, useCodeCache: true }));
run("node", ["--experimental-sea-config", path.join(workDir, "sea.json")]);
const generatorExe = path.join(sellerDir, "Licence Generator.exe");
let generatorFree = true;
try {
  await rm(generatorExe, { force: true });
} catch (error) {
  if (error.code !== "EBUSY" && error.code !== "EPERM") throw error;
  generatorFree = false;
  console.warn("Licence Generator.exe is open, so the existing copy was kept. Close it and run this again to update it.");
}
if (generatorFree) {
  await copyFile(process.execPath, generatorExe);
  run("node", [postjectCli, generatorExe, "NODE_SEA_BLOB", blob, "--sentinel-fuse", "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2", "--overwrite"]);
}

await writeFile(path.join(customersDir, "How to install.txt"), [
  `Invoice Management ${version} - offline edition`,
  ``,
  `1. Double-click "Invoice Management Setup.exe" and choose Yes.`,
  `   No administrator rights or internet connection are needed.`,
  `2. Invoice Management opens in your web browser. Next time, use the`,
  `   "Invoice Management" icon on the desktop or in the Start menu.`,
  `3. The first screen shows your Machine ID (or double-click "Get Machine ID.exe"`,
  `   to see it without installing). Send it to your supplier with`,
  `   your company name and phone number. Paste the licence key you receive`,
  `   together with the email and password you want to sign in with, and click`,
  `   "Activate and sign in". (The first account is the owner.)`,
  `4. Add your company under My Company using exactly the licensed company name.`,
  ``,
  `Your data is stored on this computer in:`,
  `   %LOCALAPPDATA%\\Invoice Management\\data`,
  `Back up that folder regularly (copy it to a USB drive or cloud folder).`,
  ``,
  `Forgot your password? Start menu > "Reset Invoice Management Password",`,
  `enter your licence key, choose the account and type a new password.`,
  ``,
  `Invoice Management runs quietly in the background (no extra window). To stop`,
  `it completely: Start menu > "Close Invoice Management".`,
  ``,
  `Updating: run the new Setup.exe; your data is kept.`,
  `Uninstall: Windows Settings > Apps > Invoice Management. Your data is kept`,
  `unless you choose to delete it.`,
  ``
].join("\r\n"));

await writeFile(path.join(sellerDir, "How to issue licences.txt"), [
  `Invoice Management ${version} - issuing licences (seller only)`,
  ``,
  `KEEP PRIVATE: your signing key is on this computer at`,
  `   ${path.join(vendorDir, "vendor-private-key.pem")}`,
  `Back it up (USB drive / password manager) and never send it to anyone.`,
  `Anyone with that file can make licences. If it is lost, keys you make later`,
  `will not work in copies you have already sold.`,
  ``,
  `To make a licence:`,
  `1. The customer installs the app and sends you the Machine ID from the`,
  `   Activate screen, with their company name and phone number.`,
  `2. Double-click "Licence Generator.exe" and answer the questions.`,
  `   Leave the end date blank for lifetime, or enter e.g. 2027-12-31.`,
  `3. Send the customer the key from the saved file. Every licence is listed in`,
  `   ${path.join(vendorDir, "issued-licences.csv")}`,
  ``,
  `Rules the app enforces:`,
  `- The key works only on the computer with that Machine ID (new PC = new key;`,
  `  reinstalling Windows also changes the Machine ID).`,
  `- The company name on invoices must match the licensed company name.`,
  `- After the end date the app becomes read-only until a new key is entered.`,
  `- Changing any letter of a key makes it invalid; keys can only be made with`,
  `  your private key.`,
  ``
].join("\r\n"));

// Online Setup: the committed code only (git archive: no .env files, passwords, data or local files).
const onlineZip = path.join(onlineDir, `invoice-management-online-${version}.zip`);
await rm(onlineZip, { force: true });
run("git", ["archive", "--format=zip", "-o", onlineZip, "HEAD"]);
await writeFile(path.join(onlineDir, "How to deploy online.txt"), [
  `Invoice Management ${version} - online edition (web server, MySQL)`,
  ``,
  `This is the multi-user website version (for example app.decorativehandicraft.com).`,
  `It does NOT use licence keys. The zip holds the program code only - no passwords.`,
  ``,
  `Server needs: Node.js 22 or newer, a MySQL database, HTTPS.`,
  ``,
  `1. Upload and unzip ${path.basename(onlineZip)} into a private folder on the server`,
  `   (not inside public_html).`,
  `2. Create a .env file there (copy .env.example) and fill in:`,
  `     DATABASE_URL=mysql://USER:PASSWORD@HOST:3306/DATABASE`,
  `     AUTH_SECRET=<long random text>`,
  `     BANK_FIELD_ENCRYPTION_KEY=<32-byte base64 key; keep the same one forever>`,
  `     UPLOAD_DIR=/home/<user>/invoice-uploads`,
  `     NEXT_PUBLIC_APP_URL=https://your-domain`,
  `     ALLOWED_ORIGIN=https://your-domain`,
  `     NODE_ENV=production`,
  `3. In the server terminal, inside that folder:`,
  `     npm ci`,
  `     npx prisma generate`,
  `     npx prisma migrate deploy`,
  `     npm run build:next`,
  `     node scripts/prepare-standalone-assets.mjs`,
  `4. Start it as a Node.js app with startup file .next/standalone/server.js`,
  `   (cPanel: Setup Node.js App), open the site and create the first account (owner).`,
  ``,
  `Updating an existing site: back up the database first, replace the code,`,
  `repeat step 3 and restart the app. docs/hostingraja-deployment-guide.md inside`,
  `the zip has the HostingRaja specifics (CPU limit, taskset).`,
  ``
].join("\r\n"));

await writeFile(path.join(releaseDir, "READ ME FIRST.txt"), [
  `Invoice Management ${version}`,
  ``,
  `Offline Setup > For customers     Give "Invoice Management Setup.exe" (and its guide) to buyers.`,
  `                                  Runs on one Windows PC without internet; needs a licence key.`,
  `Offline Setup > For you (seller)  Licence Generator for making licence keys. Do NOT give to customers.`,
  `Online Setup                      The website version for a web server (MySQL); no licence keys.`,
  ``
].join("\r\n"));

console.log(`\nRelease folder ready: ${releaseDir}`);
