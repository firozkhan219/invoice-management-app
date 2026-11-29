// Vendor tool: makes a licence key for one customer computer.
//   node scripts/licence/issue-licence.mjs --company "Name" --phone "98..." --machine ABCD-1234-EF56-7890 [--expires 2027-12-31] [--email a@b.c]
// With no arguments it asks the questions one by one (used by "Licence Generator.cmd").
// Keys are signed with your private key (made once by create-vendor-keys.mjs). Every licence issued is
// recorded in issued-licences.csv next to the private key, and saved as a text file you can send.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const core = require("./licence-core.cjs");

const vendorDir = process.env.INVOICE_LICENSING_DIR || path.join(os.homedir(), ".invoice-management-licensing");
const privatePath = path.join(vendorDir, "vendor-private-key.pem");
if (!existsSync(privatePath)) {
  console.error(`No private key at ${privatePath}. Run: node scripts/licence/create-vendor-keys.mjs`);
  process.exit(1);
}

function arg(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index > -1 ? process.argv[index + 1] : undefined;
}

let details = { company: arg("company"), phone: arg("phone"), machine: arg("machine"), expires: arg("expires"), email: arg("email") };
if (!details.company || !details.phone || !details.machine) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  console.log("\nInvoice Management — Licence Generator\n");
  details.company = (await rl.question("Customer company name (exactly as on their invoices): ")).trim();
  details.phone = (await rl.question("Customer phone number: ")).trim();
  details.email = (await rl.question("Customer email (optional): ")).trim() || undefined;
  details.machine = (await rl.question("Machine ID shown on their Activate screen: ")).trim();
  const until = (await rl.question("End date YYYY-MM-DD (leave blank for lifetime): ")).trim();
  details.expires = until || undefined;
  rl.close();
}

let result;
try {
  result = core.issueLicence(readFileSync(privatePath, "utf8"), details);
} catch (error) {
  console.error(`\nCould not make the licence: ${error.message}`);
  process.exit(1);
}

// Self-check with the public key the app uses, so a key is never handed out that the app would reject.
const publicKey = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "public-key.txt"), "utf8").trim();
const check = core.verifyLicence(publicKey, result.key, result.payload.machine);
if (!check.valid) {
  console.error(`\nSelf-check failed (${check.reason}). Your private key does not match the app's public key.`);
  process.exit(1);
}

const keysDir = path.join(vendorDir, "issued");
mkdirSync(keysDir, { recursive: true });
const safeName = result.payload.company.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").slice(0, 40) || "customer";
const keyFile = path.join(keysDir, `${result.payload.no}-${safeName}.txt`);
writeFileSync(keyFile, [
  `Invoice Management licence`,
  `Licensed to: ${result.payload.company}`,
  `Phone: ${result.payload.phone}`,
  result.payload.email ? `Email: ${result.payload.email}` : "",
  `Machine ID: ${result.payload.machine}`,
  `Valid until: ${result.payload.expires ?? "Lifetime"}`,
  `Licence no.: ${result.payload.no}`,
  ``,
  `Licence key (paste into the Activate screen):`,
  result.key,
  ``
].filter((line) => line !== null).join("\r\n"));

const register = path.join(vendorDir, "issued-licences.csv");
if (!existsSync(register)) appendFileSync(register, "licence_no,issued,company,phone,email,machine_id,valid_until\r\n");
const csv = (value) => `"${String(value ?? "").replace(/"/g, '""')}"`;
appendFileSync(register, [result.payload.no, result.payload.issued, result.payload.company, result.payload.phone, result.payload.email, result.payload.machine, result.payload.expires ?? "Lifetime"].map(csv).join(",") + "\r\n");

console.log(`\nLicence made for ${result.payload.company} (${result.payload.expires ? `until ${result.payload.expires}` : "lifetime"}).`);
console.log(`Licence no. ${result.payload.no}\n`);
console.log(result.key);
console.log(`\nSaved: ${keyFile}`);
console.log(`Recorded in: ${register}\n`);
