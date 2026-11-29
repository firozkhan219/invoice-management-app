"use strict";
/**
 * Licence keys for the offline (sold) edition.
 *
 * A licence is "IMLIC-<payload>.<signature>": the payload is base64url JSON with the licensee's
 * company name, phone, the Machine ID it is locked to, and an optional end date; the signature is
 * Ed25519 over the payload, made with the vendor's PRIVATE key (kept only on the vendor's computer).
 * The app ships only the PUBLIC key, so it can check a licence but can never create one.
 *
 * Plain CommonJS on purpose: used by the Licence Generator, the Windows launcher (embedded in its
 * single-file EXE) and the tests. src/lib/licence/licence.ts is the same algorithm for the app.
 */
const crypto = require("node:crypto");
const os = require("node:os");
const { spawnSync } = require("node:child_process");

const PREFIX = "IMLIC-";
const MACHINE_SALT = "invoice-management-offline|machine|v1";

function b64url(buffer) {
  return Buffer.from(buffer).toString("base64url");
}

/** Ed25519 key pair; the private key PEM must stay with the vendor. */
function generateKeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  return {
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }),
    publicKeyBase64: publicKey.export({ type: "spki", format: "der" }).toString("base64")
  };
}

function publicKeyFromBase64(publicKeyBase64) {
  return crypto.createPublicKey({ key: Buffer.from(publicKeyBase64, "base64"), format: "der", type: "spki" });
}

function normaliseMachineId(value) {
  return String(value || "").toUpperCase().replace(/[^0-9A-F]/g, "").replace(/(.{4})(?=.)/g, "$1-");
}

/** Creates a signed licence key (vendor side). */
function issueLicence(privateKeyPem, details) {
  const company = String(details.company || "").trim();
  const phone = String(details.phone || "").trim();
  const machine = normaliseMachineId(details.machine);
  if (company.length < 2) throw new Error("Company name is required.");
  if (phone.replace(/\D/g, "").length < 6) throw new Error("A phone number with at least 6 digits is required.");
  if (machine.replace(/-/g, "").length !== 16) throw new Error("Machine ID must be 16 characters, like ABCD-1234-EF56-7890.");
  let expires = null;
  if (details.expires) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(details.expires) || Number.isNaN(Date.parse(details.expires))) {
      throw new Error("End date must look like 2027-12-31.");
    }
    expires = details.expires;
  }
  const payload = {
    v: 1,
    no: details.licenceNo || `L-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
    company,
    phone,
    email: details.email ? String(details.email).trim() : undefined,
    machine,
    issued: new Date().toISOString().slice(0, 10),
    expires
  };
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  const signature = crypto.sign(null, body, crypto.createPrivateKey(privateKeyPem));
  return { key: `${PREFIX}${b64url(body)}.${b64url(signature)}`, payload };
}

/**
 * Checks a licence key against the public key, this computer's Machine ID and today's date.
 * Returns { valid, reason, payload, expired, daysLeft }.
 */
function verifyLicence(publicKeyBase64, key, machineId, now = new Date()) {
  const text = String(key || "").replace(/\s+/g, "");
  if (!text.startsWith(PREFIX)) return { valid: false, reason: "This is not an Invoice Management licence key." };
  const [bodyPart, signaturePart] = text.slice(PREFIX.length).split(".");
  if (!bodyPart || !signaturePart) return { valid: false, reason: "The licence key is incomplete. Copy the whole key." };

  let body;
  let signature;
  try {
    body = Buffer.from(bodyPart, "base64url");
    signature = Buffer.from(signaturePart, "base64url");
  } catch {
    return { valid: false, reason: "The licence key is damaged." };
  }
  let ok = false;
  try {
    ok = crypto.verify(null, body, publicKeyFromBase64(publicKeyBase64), signature);
  } catch {
    ok = false;
  }
  if (!ok) return { valid: false, reason: "The licence key is not genuine or has been changed." };

  let payload;
  try {
    payload = JSON.parse(body.toString("utf8"));
  } catch {
    return { valid: false, reason: "The licence key is damaged." };
  }
  if (payload.v !== 1) return { valid: false, reason: "This licence is for a different version.", payload };
  if (normaliseMachineId(payload.machine) !== normaliseMachineId(machineId)) {
    return { valid: false, reason: "This licence is for a different computer.", payload };
  }
  if (payload.expires) {
    const end = new Date(`${payload.expires}T23:59:59`);
    const daysLeft = Math.ceil((end.getTime() - now.getTime()) / 86_400_000);
    if (now.getTime() > end.getTime()) return { valid: false, expired: true, reason: `The licence ended on ${payload.expires}.`, payload, daysLeft };
    return { valid: true, payload, daysLeft };
  }
  return { valid: true, payload, daysLeft: null };
}

/** Stable ID of this computer (Windows MachineGuid; other systems fall back to host details). */
function machineId() {
  let source = "";
  if (process.platform === "win32") {
    const result = spawnSync("reg", ["query", "HKLM\\SOFTWARE\\Microsoft\\Cryptography", "/v", "MachineGuid"], { encoding: "utf8", windowsHide: true });
    source = /MachineGuid\s+REG_SZ\s+([0-9a-fA-F-]+)/.exec(result.stdout || "")?.[1] || "";
  }
  if (!source) {
    const macs = Object.values(os.networkInterfaces()).flat().filter((nic) => nic && !nic.internal && nic.mac && nic.mac !== "00:00:00:00:00:00").map((nic) => nic.mac).sort();
    source = `${os.hostname()}|${macs[0] || ""}`;
  }
  const hash = crypto.createHash("sha256").update(`${MACHINE_SALT}|${source.toLowerCase()}`).digest("hex");
  return normaliseMachineId(hash.slice(0, 16));
}

/* ---------- Program-file integrity (tamper check) ---------- */

/** Signs a list of file hashes so the launcher can detect changed program files. */
function signManifest(privateKeyPem, files) {
  const body = Buffer.from(JSON.stringify({ v: 1, files }), "utf8");
  const signature = crypto.sign(null, body, crypto.createPrivateKey(privateKeyPem));
  return JSON.stringify({ body: b64url(body), signature: b64url(signature) });
}

function verifyManifest(publicKeyBase64, manifestText) {
  const manifest = JSON.parse(manifestText);
  const body = Buffer.from(manifest.body, "base64url");
  const ok = crypto.verify(null, body, publicKeyFromBase64(publicKeyBase64), Buffer.from(manifest.signature, "base64url"));
  if (!ok) throw new Error("Program manifest signature is invalid.");
  return JSON.parse(body.toString("utf8")).files;
}

function sha256File(path) {
  return crypto.createHash("sha256").update(require("node:fs").readFileSync(path)).digest("hex");
}

module.exports = {
  PREFIX,
  generateKeyPair,
  issueLicence,
  verifyLicence,
  machineId,
  normaliseMachineId,
  signManifest,
  verifyManifest,
  sha256File
};
