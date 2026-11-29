import crypto from "node:crypto";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { LICENCE_PUBLIC_KEY } from "@/lib/licence/public-key";

/**
 * Licence checks for the offline (sold) edition. Same algorithm as scripts/licence/licence-core.cjs.
 * Only active when the Windows launcher sets LICENCE_MODE=required, so the online website is never
 * affected. The licence key itself lives in LICENCE_FILE (in the customer's data folder).
 */

export type LicencePayload = {
  v: number;
  no: string;
  company: string;
  phone: string;
  email?: string;
  machine: string;
  issued: string;
  expires: string | null;
};

export type LicenceState = "not_required" | "missing" | "invalid" | "expired" | "active";

export type LicenceStatus = {
  required: boolean;
  state: LicenceState;
  reason: string | null;
  payload: LicencePayload | null;
  machineId: string;
  daysLeft: number | null;
};

const PREFIX = "IMLIC-";
const MACHINE_SALT = "invoice-management-offline|machine|v1";

/**
 * The offline package is built with NEXT_PUBLIC_EDITION=offline, which Next.js writes into the compiled
 * code at build time, so the requirement cannot be switched off by changing settings when running it.
 * LICENCE_MODE=required is only for testing a normal build.
 */
export function licenceRequired(): boolean {
  return process.env.NEXT_PUBLIC_EDITION === "offline" || process.env.LICENCE_MODE === "required";
}

function licenceFile(): string | null {
  if (process.env.LICENCE_FILE) return process.env.LICENCE_FILE;
  if (!licenceRequired()) return null;
  return path.join(process.env.LOCALAPPDATA || os.homedir(), "Invoice Management", "data", "licence.key");
}

export function normaliseMachineId(value: string): string {
  return String(value || "").toUpperCase().replace(/[^0-9A-F]/g, "").replace(/(.{4})(?=.)/g, "$1-");
}

let cachedMachineId: string | null = null;

/** Stable ID of this computer (Windows MachineGuid; other systems fall back to host details). */
export function machineId(): string {
  if (cachedMachineId) return cachedMachineId;
  let source = "";
  if (process.platform === "win32") {
    const result = spawnSync("reg", ["query", "HKLM\\SOFTWARE\\Microsoft\\Cryptography", "/v", "MachineGuid"], { encoding: "utf8", windowsHide: true });
    source = /MachineGuid\s+REG_SZ\s+([0-9a-fA-F-]+)/.exec(result.stdout || "")?.[1] || "";
  }
  if (!source) {
    const macs = Object.values(os.networkInterfaces())
      .flat()
      .filter((nic): nic is os.NetworkInterfaceInfo => Boolean(nic && !nic.internal && nic.mac && nic.mac !== "00:00:00:00:00:00"))
      .map((nic) => nic.mac)
      .sort();
    source = `${os.hostname()}|${macs[0] || ""}`;
  }
  const hash = crypto.createHash("sha256").update(`${MACHINE_SALT}|${source.toLowerCase()}`).digest("hex");
  cachedMachineId = normaliseMachineId(hash.slice(0, 16));
  return cachedMachineId;
}

export function verifyLicenceKey(
  key: string,
  forMachine: string,
  now = new Date(),
  publicKeyBase64: string = LICENCE_PUBLIC_KEY
): { valid: boolean; expired?: boolean; reason?: string; payload?: LicencePayload; daysLeft?: number | null } {
  const text = String(key || "").replace(/\s+/g, "");
  if (!text.startsWith(PREFIX)) return { valid: false, reason: "This is not an Invoice Management licence key." };
  const [bodyPart, signaturePart] = text.slice(PREFIX.length).split(".");
  if (!bodyPart || !signaturePart) return { valid: false, reason: "The licence key is incomplete. Copy the whole key." };

  const body = Buffer.from(bodyPart, "base64url");
  const signature = Buffer.from(signaturePart, "base64url");
  let genuine = false;
  try {
    const publicKey = crypto.createPublicKey({ key: Buffer.from(publicKeyBase64, "base64"), format: "der", type: "spki" });
    genuine = crypto.verify(null, body, publicKey, signature);
  } catch {
    genuine = false;
  }
  if (!genuine) return { valid: false, reason: "The licence key is not genuine or has been changed." };

  let payload: LicencePayload;
  try {
    payload = JSON.parse(body.toString("utf8")) as LicencePayload;
  } catch {
    return { valid: false, reason: "The licence key is damaged." };
  }
  if (payload.v !== 1) return { valid: false, reason: "This licence is for a different version.", payload };
  if (normaliseMachineId(payload.machine) !== normaliseMachineId(forMachine)) {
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

// Cached for a minute, but re-read at once when the licence file changes (the API route that saves a key
// and the pages that show it can each hold their own copy of this module).
let cache: { status: LicenceStatus; at: number; fileStamp: string } | null = null;

function licenceFileStamp(file: string | null): string {
  if (!file || !existsSync(file)) return "none";
  const info = statSync(file);
  return `${info.mtimeMs}:${info.size}`;
}

export function getLicenceStatus(): LicenceStatus {
  if (!licenceRequired()) {
    return { required: false, state: "not_required", reason: null, payload: null, machineId: "", daysLeft: null };
  }
  const id = machineId();
  const file = licenceFile();
  const fileStamp = licenceFileStamp(file);
  if (cache && cache.fileStamp === fileStamp && Date.now() - cache.at < 60_000) return cache.status;

  let status: LicenceStatus;
  if (!file || !existsSync(file)) {
    status = { required: true, state: "missing", reason: "This copy is not activated yet.", payload: null, machineId: id, daysLeft: null };
  } else {
    const result = verifyLicenceKey(readFileSync(file, "utf8"), id);
    status = {
      required: true,
      state: result.valid ? "active" : result.expired ? "expired" : "invalid",
      reason: result.valid ? null : result.reason ?? "The licence is not valid.",
      payload: result.payload ?? null,
      machineId: id,
      daysLeft: result.daysLeft ?? null
    };
  }
  cache = { status, at: Date.now(), fileStamp };
  return status;
}

/** Offline edition with no working licence yet: the Activate screen must come first. */
export function needsActivation(): boolean {
  const status = getLicenceStatus();
  return status.required && (status.state === "missing" || status.state === "invalid");
}

/** Saves a key after checking it; throws with a readable reason when it does not fit this computer. */
export function activateLicence(key: string): LicencePayload {
  if (!licenceRequired()) throw new Error("This edition does not use licence keys.");
  const file = licenceFile();
  if (!file) throw new Error("The licence file location is not set.");
  const result = verifyLicenceKey(key, machineId());
  if (!result.valid || !result.payload) throw new Error(result.reason ?? "The licence is not valid.");
  writeFileSync(file, key.replace(/\s+/g, ""), "utf8");
  cache = null;
  return result.payload;
}

/**
 * Forgotten password (offline edition): proves the person is the licence holder. The key must be genuine
 * and made for this computer (an expired licence still counts), and be the key this copy was activated
 * with when one is saved. Returns a readable reason when it is not accepted, or null when it is.
 */
export function licenceKeyRejectionForReset(
  key: string,
  options: { forMachine?: string; publicKeyBase64?: string; now?: Date } = {}
): string | null {
  if (!licenceRequired()) return "Password reset with a licence key is only available in the offline edition.";
  const entered = String(key || "").replace(/\s+/g, "");
  if (!entered) return "Enter your licence key.";
  const result = verifyLicenceKey(entered, options.forMachine ?? machineId(), options.now ?? new Date(), options.publicKeyBase64 ?? LICENCE_PUBLIC_KEY);
  if (!result.valid && !result.expired) return result.reason ?? "That licence key is not valid.";
  const file = licenceFile();
  const activated = file && existsSync(file) ? readFileSync(file, "utf8").replace(/\s+/g, "") : "";
  if (activated && activated !== entered) return "That is not the licence key this copy was activated with.";
  return null;
}

export class LicenceError extends Error {}

/** Blocks saving changes unless the licence is active (an expired licence leaves the app read-only). */
export function assertLicenceAllowsChanges() {
  const status = getLicenceStatus();
  if (!status.required || status.state === "active") return;
  throw new LicenceError(
    status.state === "expired"
      ? `${status.reason} The app is read-only until the licence is renewed. Open Licence to enter a new key.`
      : "This copy is not activated. Open Licence to enter your licence key."
  );
}

const nameKey = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

/** The business name on invoices must be the licensed company (stops one licence serving many firms). */
export function assertLicensedCompanyName(legalName: string) {
  const status = getLicenceStatus();
  if (!status.required || !status.payload) return;
  if (nameKey(legalName) !== nameKey(status.payload.company)) {
    throw new LicenceError(`This copy is licensed to "${status.payload.company}". The company name must match the licence.`);
  }
}
