import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { normaliseMachineId, verifyLicenceKey } from "@/lib/licence/licence";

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
