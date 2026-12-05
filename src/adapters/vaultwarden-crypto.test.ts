import assert from "node:assert/strict";
import crypto from "node:crypto";
import { describe, it } from "node:test";
import {
  decryptEncString,
  DEFAULT_PBKDF2_ITERATIONS,
  deriveMasterKey,
  encryptEncString,
  generateRsaKeyPairDer,
  hkdfExpandSha256,
  makeRegistrationKeys,
  masterPasswordAuthenticationHash,
  normaliseEmail,
  stretchMasterKey,
} from "./vaultwarden-crypto.js";

// No known-answer values from Bitwarden are cited here, so these tests check the construction against node:crypto and round
// trips. The oracle for the real scheme is the live `bw` proof (scripts/live/vaultwarden-bw-proof.mjs).
const ITER = 1000;

describe("vaultwarden-crypto", () => {
  it("the default iteration count is 600000 (the client default)", () => {
    assert.equal(DEFAULT_PBKDF2_ITERATIONS, 600_000);
  });

  it("the email is trimmed and lower-cased, and the master key does not depend on case or padding", () => {
    assert.equal(normaliseEmail("  QA-Vault@P3.test "), "qa-vault@p3.test");
    assert.deepEqual(deriveMasterKey("pw-value", " QA-Vault@P3.TEST", ITER), deriveMasterKey("pw-value", "qa-vault@p3.test", ITER));
  });

  it("the master key is PBKDF2-SHA256, 32 bytes, with the email as salt", () => {
    const expected = crypto.pbkdf2Sync("pw-value", "a@p3.test", ITER, 32, "sha256");
    assert.deepEqual(deriveMasterKey("pw-value", "A@p3.test", ITER), expected);
    assert.equal(expected.length, 32);
    assert.notDeepEqual(deriveMasterKey("pw-value", "a@p3.test", ITER + 1), expected);
  });

  it("the authentication hash uses the master key as the password and the master password as the salt, one iteration", () => {
    const masterKey = deriveMasterKey("pw-value", "a@p3.test", ITER);
    const expected = crypto.pbkdf2Sync(masterKey, "pw-value", 1, 32, "sha256").toString("base64");
    assert.equal(masterPasswordAuthenticationHash(masterKey, "pw-value"), expected);
    // The reverse argument order (what the build prompt remembered) gives a different value.
    assert.notEqual(crypto.pbkdf2Sync("pw-value", masterKey, 1, 32, "sha256").toString("base64"), expected);
  });

  it("HKDF-Expand of one block matches the RFC 5869 construction and node's hkdf with a zero-length extract skipped", () => {
    const prk = crypto.randomBytes(32);
    const expected = crypto.createHmac("sha256", prk).update(Buffer.concat([Buffer.from("enc"), Buffer.from([1])])).digest();
    assert.deepEqual(hkdfExpandSha256(prk, "enc", 32), expected);
    assert.equal(hkdfExpandSha256(prk, "enc", 16).length, 16);
    assert.throws(() => hkdfExpandSha256(prk, "enc", 33));
  });

  it("the stretched key is enc then mac, 64 bytes", () => {
    const masterKey = crypto.randomBytes(32);
    const stretched = stretchMasterKey(masterKey);
    assert.equal(stretched.length, 64);
    assert.deepEqual(stretched.subarray(0, 32), hkdfExpandSha256(masterKey, "enc", 32));
    assert.deepEqual(stretched.subarray(32), hkdfExpandSha256(masterKey, "mac", 32));
    assert.throws(() => stretchMasterKey(Buffer.alloc(16)));
  });

  it("an EncString is 2.<iv>|<data>|<mac>, three base64 parts, and round trips", () => {
    const key = crypto.randomBytes(64);
    const plain = crypto.randomBytes(70);
    const text = encryptEncString(plain, key);
    assert.match(text, /^2\.[A-Za-z0-9+/=]+\|[A-Za-z0-9+/=]+\|[A-Za-z0-9+/=]+$/);
    const [iv, data, mac] = text.slice(2).split("|").map((part) => Buffer.from(part, "base64"));
    assert.equal(iv?.length, 16);
    assert.equal(mac?.length, 32);
    assert.equal((data?.length ?? 0) % 16, 0);
    assert.deepEqual(decryptEncString(text, key), plain);
  });

  it("a wrong key, a changed byte or another type is refused without naming a value", () => {
    const key = crypto.randomBytes(64);
    const text = encryptEncString(Buffer.from("hello"), key);
    assert.throws(() => decryptEncString(text, crypto.randomBytes(64)), /MAC does not match/);
    const parts = text.slice(2).split("|");
    parts[1] = Buffer.from("tampered-data!!!!").toString("base64");
    assert.throws(() => decryptEncString(`2.${parts.join("|")}`, key), /MAC does not match/);
    assert.throws(() => decryptEncString("0.abc|def", key), /not an EncString of type 2/);
    assert.throws(() => encryptEncString(Buffer.from("x"), Buffer.alloc(32)), /64 bytes/);
    for (const call of [() => decryptEncString(text, crypto.randomBytes(64)), () => decryptEncString("bad", key)]) {
      try {
        call();
      } catch (error) {
        assert.ok(!String(error).includes(text));
      }
    }
  });

  it("makeRegistrationKeys: the user key unwraps with the stretched master key, and the private key pairs with the public key", () => {
    const rsa = generateRsaKeyPairDer();
    const userKey = Buffer.alloc(64, 7);
    const keys = makeRegistrationKeys("pw-value", "A@p3.test", ITER, { random: (n) => (n === 64 ? userKey : crypto.randomBytes(n)), rsa: () => rsa });
    const masterKey = deriveMasterKey("pw-value", "a@p3.test", ITER);
    assert.equal(keys.authenticationHash, masterPasswordAuthenticationHash(masterKey, "pw-value"));
    assert.deepEqual(decryptEncString(keys.wrappedUserKey, stretchMasterKey(masterKey)), userKey);
    assert.equal(keys.publicKey, rsa.publicSpki.toString("base64"));
    assert.deepEqual(decryptEncString(keys.encryptedPrivateKey, userKey), rsa.privatePkcs8);
    const pub = crypto.createPublicKey({ key: Buffer.from(keys.publicKey, "base64"), format: "der", type: "spki" });
    const priv = crypto.createPrivateKey({ key: decryptEncString(keys.encryptedPrivateKey, userKey), format: "der", type: "pkcs8" });
    const sealed = crypto.publicEncrypt({ key: pub, oaepHash: "sha1" }, Buffer.from("probe"));
    assert.equal(crypto.privateDecrypt({ key: priv, oaepHash: "sha1" }, sealed).toString(), "probe");
  });

  it("a real key pair is RSA 2048 in SPKI and PKCS8 DER", () => {
    const pair = generateRsaKeyPairDer();
    const pub = crypto.createPublicKey({ key: pair.publicSpki, format: "der", type: "spki" });
    assert.equal(pub.asymmetricKeyType, "rsa");
    assert.equal(pub.asymmetricKeyDetails?.modulusLength, 2048);
    assert.equal(crypto.createPrivateKey({ key: pair.privatePkcs8, format: "der", type: "pkcs8" }).asymmetricKeyType, "rsa");
  });

  it("an empty password, a bad iteration count and a short random source are refused without echoing the password", () => {
    assert.throws(() => deriveMasterKey("", "a@p3.test", ITER), /cannot be empty/);
    assert.throws(() => deriveMasterKey("pw-value", "a@p3.test", 0), /positive integer/);
    assert.throws(() => makeRegistrationKeys("pw-value", "a@p3.test", ITER, { random: () => Buffer.alloc(8), rsa: generateRsaKeyPairDer }), (error: Error) => {
      assert.ok(!error.message.includes("pw-value"));
      return /64 bytes/.test(error.message);
    });
  });
});
