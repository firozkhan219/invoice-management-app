import { createRequire } from "node:module";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { licenceKeyRejectionForReset, normaliseMachineId, verifyLicenceKey } from "@/lib/licence/licence";

const require = createRequire(import.meta.url);
const core = require("../scripts/licence/licence-core.cjs");

const vendor = core.generateKeyPair();
const machine = "4ADF-7E0B-BCCF-FF58";
const issue = (extra: Record<string, string | undefined> = {}) =>
  core.issueLicence(vendor.privateKeyPem, { company: "Traditional Things Corporation", phone: "0591-2316014", machine, ...extra });

describe("licence keys", () => {
  it("a key made by the generator is accepted by the app (lifetime)", () => {
    const { key } = issue();
    const result = verifyLicenceKey(key, machine, new Date(), vendor.publicKeyBase64);
    expect(result.valid).toBe(true);
    expect(result.payload?.company).toBe("Traditional Things Corporation");
    expect(result.payload?.expires).toBeNull();
    expect(core.verifyLicence(vendor.publicKeyBase64, key, machine).valid).toBe(true);
  });

  it("rejects a key for another computer", () => {
    const { key } = issue();
    const result = verifyLicenceKey(key, "0000-1111-2222-3333", new Date(), vendor.publicKeyBase64);
    expect(result.valid).toBe(false);
    expect(result.reason).toMatch(/different computer/);
  });

  it("rejects a key whose details were edited (signature no longer matches)", () => {
    const { key } = issue({ expires: "2026-12-31" });
    const [body, signature] = key.slice("IMLIC-".length).split(".");
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    payload.expires = null; // try to turn a yearly licence into lifetime
    payload.company = "Somebody Else Ltd";
    const forged = `IMLIC-${Buffer.from(JSON.stringify(payload)).toString("base64url")}.${signature}`;
    expect(verifyLicenceKey(forged, machine, new Date(), vendor.publicKeyBase64).reason).toMatch(/not genuine/);
  });

  it("rejects a key signed by anyone else's private key", () => {
    const other = core.generateKeyPair();
    const { key } = core.issueLicence(other.privateKeyPem, { company: "Pirate Ltd", phone: "1234567890", machine });
    expect(verifyLicenceKey(key, machine, new Date(), vendor.publicKeyBase64).valid).toBe(false);
  });

  it("works until the end date, then reports expired", () => {
    const { key } = issue({ expires: "2027-01-31" });
    const before = verifyLicenceKey(key, machine, new Date("2027-01-20T10:00:00"), vendor.publicKeyBase64);
    expect(before.valid).toBe(true);
    expect(before.daysLeft).toBe(12);
    const after = verifyLicenceKey(key, machine, new Date("2027-02-01T10:00:00"), vendor.publicKeyBase64);
    expect(after.valid).toBe(false);
    expect(after.expired).toBe(true);
  });

  it("ignores spaces and line breaks pasted into the key, and rejects junk", () => {
    const { key } = issue();
    const wrapped = key.replace(/(.{40})/g, "$1\n ");
    expect(verifyLicenceKey(wrapped, machine, new Date(), vendor.publicKeyBase64).valid).toBe(true);
    expect(verifyLicenceKey("hello", machine, new Date(), vendor.publicKeyBase64).valid).toBe(false);
    expect(verifyLicenceKey("IMLIC-abc", machine, new Date(), vendor.publicKeyBase64).reason).toMatch(/incomplete/);
  });

  it("refuses to issue without company, phone or a proper Machine ID", () => {
    expect(() => core.issueLicence(vendor.privateKeyPem, { company: "", phone: "9876543210", machine })).toThrow(/Company/);
    expect(() => core.issueLicence(vendor.privateKeyPem, { company: "A Co", phone: "12", machine })).toThrow(/phone/);
    expect(() => core.issueLicence(vendor.privateKeyPem, { company: "A Co", phone: "9876543210", machine: "ABC" })).toThrow(/Machine ID/);
    expect(() => issue({ expires: "31-12-2027" })).toThrow(/End date/);
  });

  it("formats Machine IDs the same way everywhere", () => {
    expect(normaliseMachineId("4adf7e0bbccfff58")).toBe(machine);
    expect(core.normaliseMachineId(" 4adf-7e0b bccf ff58 ")).toBe(machine);
  });

  it("signs and checks the program-file manifest", () => {
    const manifest = core.signManifest(vendor.privateKeyPem, { "server.js": "abc123" });
    expect(core.verifyManifest(vendor.publicKeyBase64, manifest)).toEqual({ "server.js": "abc123" });
    const tampered = JSON.parse(manifest);
    tampered.body = Buffer.from(JSON.stringify({ v: 1, files: { "server.js": "evil" } })).toString("base64url");
    expect(() => core.verifyManifest(vendor.publicKeyBase64, JSON.stringify(tampered))).toThrow(/invalid/);
  });
});

describe("forgotten password: licence key check (offline edition)", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "licence-reset-"));
  const licenceFile = path.join(dir, "licence.key");
  const check = (key: string, now = new Date()) =>
    licenceKeyRejectionForReset(key, { forMachine: machine, publicKeyBase64: vendor.publicKeyBase64, now });

  function offline(activatedKey: string | null) {
    vi.stubEnv("LICENCE_MODE", "required");
    vi.stubEnv("LICENCE_FILE", licenceFile);
    rmSync(licenceFile, { force: true });
    if (activatedKey) writeFileSync(licenceFile, activatedKey);
  }

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(licenceFile, { force: true });
  });

  it("accepts the key this copy was activated with, even with spaces or line breaks", () => {
    const { key } = issue();
    offline(key);
    expect(check(`  ${key.slice(0, 40)}\n${key.slice(40)}  `)).toBeNull();
  });

  it("refuses a genuine key that is not the activated one", () => {
    offline(issue().key);
    expect(check(issue({ company: "Another Company" }).key)).toMatch(/not the licence key this copy was activated with/);
  });

  it("refuses junk, a key for another computer, and an empty key", () => {
    offline(issue().key);
    expect(check("IMLIC-junk")).toMatch(/incomplete|not genuine|damaged/);
    const other = core.issueLicence(vendor.privateKeyPem, { company: "Traditional Things Corporation", phone: "0591-2316014", machine: "0000-1111-2222-3333" }).key;
    expect(check(other)).toMatch(/different computer/);
    expect(check("   ")).toMatch(/Enter your licence key/);
  });

  it("still accepts the activated key after the licence has expired", () => {
    const { key } = issue({ expires: "2026-12-31" });
    offline(key);
    expect(check(key, new Date("2027-03-01T10:00:00"))).toBeNull();
  });

  it("accepts a genuine key for this computer when no licence was activated yet", () => {
    offline(null);
    expect(check(issue().key)).toBeNull();
  });

  it("is switched off in the online edition", () => {
    vi.stubEnv("LICENCE_MODE", "");
    vi.stubEnv("NEXT_PUBLIC_EDITION", "");
    expect(check(issue().key)).toMatch(/only available in the offline edition/);
  });
});
