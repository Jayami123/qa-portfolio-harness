import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  aliveRequest,
  loginRequest,
  parseLoginToken,
  parseProfileEmail,
  parseSeed,
  parseVerificationToken,
  registerFinishRequest,
  serializeSeed,
  type VaultwardenSeedFile,
  verificationRequest,
} from "./vaultwarden-seed.js";

const SEED: VaultwardenSeedFile = {
  version: 1,
  product: "vaultwarden",
  baseUrl: "https://127.0.0.1:8449",
  publicUrl: "https://10.0.2.2:8449",
  account: { email: "qa-vault@p3.test", masterPassword: "pw-pw-pw-pw-pw-pw-pw-pw-pw-pw-12", kdf: { type: 0, iterations: 600000 } },
  tls: { caCertPath: "/x/.harness/synapse/tls/ca.crt", publicHttpsUrl: "https://10.0.2.2:8449", httpsPort: 8449 },
};

/** The P3 repository's mask pattern (src/fixtures/harness-seed.ts collectSecrets): key names, string leaves of 8+ characters. */
function maskedLeaves(value: unknown, trail: string[] = []): string[] {
  if (typeof value === "string") {
    const key = trail[trail.length - 1] ?? "";
    return /password|token|secret|mac/i.test(key) && value.length >= 8 ? [trail.join(".")] : [];
  }
  if (typeof value === "object" && value !== null) {
    return Object.entries(value).flatMap(([key, child]) => maskedLeaves(child, [...trail, key]));
  }
  return [];
}

describe("vaultwarden-seed", () => {
  it("serialises and parses back to the same value", () => {
    assert.deepEqual(parseSeed(serializeSeed(SEED)), SEED);
    assert.ok(serializeSeed(SEED).endsWith("\n"));
  });

  it("the only string leaf the P3 mask pattern picks up is account.masterPassword", () => {
    assert.deepEqual(maskedLeaves(JSON.parse(serializeSeed(SEED))), ["account.masterPassword"]);
  });

  it("no key name in the seed contains mac by accident, and no derived value has a field", () => {
    const names = JSON.stringify(Object.keys(JSON.parse(serializeSeed(SEED)).account)) + serializeSeed(SEED).match(/"[A-Za-z]+":/g)?.join("");
    assert.doesNotMatch(names ?? "", /mac/i);
    assert.doesNotMatch(serializeSeed(SEED), /hash|userKey|privateKey|accessToken/i);
  });

  it("rejects unknown fields, a wrong version or product, missing fields and bad JSON, naming fields only", () => {
    const base = JSON.parse(serializeSeed(SEED));
    assert.throws(() => parseSeed(JSON.stringify({ ...base, extra: 1 })), /unknown field extra/);
    assert.throws(() => parseSeed(JSON.stringify({ ...base, account: { ...base.account, accessToken: "x" } })), /unknown field accessToken/);
    assert.throws(() => parseSeed(JSON.stringify({ ...base, version: 2 })), /unsupported version/);
    assert.throws(() => parseSeed(JSON.stringify({ ...base, product: "synapse" })), /wrong product/);
    assert.throws(() => parseSeed(JSON.stringify({ ...base, tls: { ...base.tls, httpsPort: "8449" } })), /missing field httpsPort/);
    assert.throws(() => parseSeed("{"), /not valid JSON/);
    for (const text of [JSON.stringify({ ...base, account: { ...base.account, masterPassword: "" } }), "{"]) {
      try {
        parseSeed(text);
        assert.fail("expected a throw");
      } catch (error) {
        assert.ok(!String(error).includes(SEED.account.masterPassword));
      }
    }
  });

  it("the verification request asks for JSON; the token is read from a JSON string or plain text", () => {
    const req = verificationRequest("a@p3.test");
    assert.equal(req.path, "/identity/accounts/register/send-verification-email");
    assert.equal(req.headers.accept, "application/json");
    assert.deepEqual(JSON.parse(req.body ?? "{}").email, "a@p3.test");
    assert.equal(parseVerificationToken('"abc.def.ghi"\n'), "abc.def.ghi");
    assert.equal(parseVerificationToken("abc.def.ghi"), "abc.def.ghi");
    assert.throws(() => parseVerificationToken(""), /no token/);
    assert.throws(() => parseVerificationToken('{"a":1}'), /no token/);
  });

  it("register/finish uses the current shape: equal kdf and salt in both parts, the keys under userAsymmetricKeys", () => {
    const keys = { authenticationHash: "H", wrappedUserKey: "W", publicKey: "P", encryptedPrivateKey: "E" };
    const req = registerFinishRequest("A@p3.test", "tok", "a@p3.test", 600000, keys);
    assert.equal(req.path, "/identity/accounts/register/finish");
    const body = JSON.parse(req.body ?? "{}");
    assert.deepEqual(body.masterPasswordAuthentication.kdf, body.masterPasswordUnlock.kdf);
    assert.deepEqual(body.masterPasswordAuthentication.kdf, { kdfType: 0, iterations: 600000 });
    assert.equal(body.masterPasswordAuthentication.salt, "a@p3.test");
    assert.equal(body.masterPasswordUnlock.salt, "a@p3.test");
    assert.equal(body.masterPasswordAuthentication.masterPasswordAuthenticationHash, "H");
    assert.equal(body.masterPasswordUnlock.masterKeyWrappedUserKey, "W");
    assert.deepEqual(body.userAsymmetricKeys, { publicKey: "P", encryptedPrivateKey: "E" });
    assert.equal(body.email, "A@p3.test");
    assert.equal(body.emailVerificationToken, "tok");
  });

  it("the login is a form post with the device fields the server requires", () => {
    const req = loginRequest("a@p3.test", "HASH", "dev-1");
    assert.equal(req.path, "/identity/connect/token");
    const form = new URLSearchParams(req.body);
    for (const field of ["grant_type", "username", "password", "scope", "client_id", "device_identifier", "device_name", "device_type"]) {
      assert.ok(form.get(field), field);
    }
    assert.equal(form.get("grant_type"), "password");
    assert.equal(parseLoginToken('{"access_token":"t-1"}'), "t-1");
    assert.throws(() => parseLoginToken('{"error":"x"}'), /missing field access_token/);
    assert.throws(() => parseLoginToken("no"), /not JSON/);
    assert.equal(parseProfileEmail('{"email":"a@p3.test"}'), "a@p3.test");
    assert.deepEqual(aliveRequest(), { method: "GET", path: "/alive", headers: {} });
  });
});
