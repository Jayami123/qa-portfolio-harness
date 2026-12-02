import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { HARNESS_ROOT } from "../paths.js";
import {
  generateSynapseSecrets,
  registerMac,
  renderSynapseOverrides,
  SYNAPSE_IMAGE,
  SYNAPSE_SERVER_NAME,
  synapseComposeEnv,
  synapseSecretsFromText,
  synapseUserId,
} from "./synapse-env.js";

const compose = fs.readFileSync(path.join(HARNESS_ROOT, "docker", "synapse.compose.yml"), "utf8");

function fixedRandom(byte: number): (n: number) => Buffer {
  return (n) => Buffer.alloc(n, byte);
}

describe("synapse-env", () => {
  it("the image is pinned by digest and is the same string on both compose services", () => {
    assert.match(SYNAPSE_IMAGE, /@sha256:[0-9a-f]{64}$/);
    const images = compose.split(/\r?\n/).flatMap((line) => /^\s*image:\s*(\S+)/.exec(line)?.[1] ?? []);
    assert.equal(images.length, 2);
    for (const image of images) {
      assert.equal(image, SYNAPSE_IMAGE);
    }
  });

  it("the compose file publishes on loopback only and holds no password or secret value", () => {
    assert.ok(compose.includes('- "127.0.0.1:8008:8008"'));
    for (const line of compose.split(/\r?\n/)) {
      if (/^\s*#/.test(line)) continue;
      if (/password|secret/i.test(line)) {
        assert.match(line, /\$\{[A-Z_]+:\?set by the adapter\}|SYNAPSE_REPORT_STATS/, `unexpected value on: ${line}`);
      }
    }
  });

  it("registerMac matches the reference vector (Node and Python, 2 Dec 2026)", () => {
    assert.equal(registerMac("secret", "nonce1", "qa-admin", "pw", true), "79edcd3c9a13201758d1e877c509e538c526baf0");
    assert.notEqual(registerMac("secret", "nonce1", "qa-admin", "pw", false), "79edcd3c9a13201758d1e877c509e538c526baf0");
  });

  it("generated passwords are 32 base64url characters, never start with '-', and differ with a real random source", () => {
    const a = generateSynapseSecrets();
    const b = generateSynapseSecrets();
    for (const role of ["admin", "alice", "bob"] as const) {
      assert.match(a.users[role].password, /^[A-Za-z0-9_-]{32}$/);
      assert.ok(!a.users[role].password.startsWith("-"));
      assert.notEqual(a.users[role].password, b.users[role].password);
    }
    assert.ok(a.sharedSecret.length >= 40);
    assert.notEqual(a.sharedSecret, b.sharedSecret);
  });

  it("generated passwords never start with '-' even when the random bytes would make one", () => {
    // 0xfb 0xff... encodes to a base64url string that starts with "-" (62 + ...).
    const secrets = generateSynapseSecrets(fixedRandom(0xfb));
    assert.ok(!secrets.users.admin.password.startsWith("-"));
    assert.deepEqual(generateSynapseSecrets(fixedRandom(7)), generateSynapseSecrets(fixedRandom(7)));
  });

  it("synapseSecretsFromText reuses valid text and replaces damaged or missing text", () => {
    const made = generateSynapseSecrets(fixedRandom(1));
    assert.deepEqual(synapseSecretsFromText(JSON.stringify(made)), made);
    const fresh = generateSynapseSecrets(fixedRandom(2));
    assert.deepEqual(synapseSecretsFromText(undefined, () => fresh), fresh);
    assert.deepEqual(synapseSecretsFromText("{not json", () => fresh), fresh);
    assert.deepEqual(synapseSecretsFromText(JSON.stringify({ sharedSecret: "x" }), () => fresh), fresh);
    assert.deepEqual(synapseSecretsFromText(JSON.stringify({ ...made, users: { ...made.users, bob: { password: "" } } }), () => fresh), fresh);
  });

  it("renderSynapseOverrides carries the secret, the public address, closed registration, an IPv4 listener and every rc_ key", () => {
    const text = renderSynapseOverrides("S3CRET-VALUE", "http://10.0.2.2:8008");
    assert.ok(text.includes('registration_shared_secret: "S3CRET-VALUE"'));
    assert.ok(text.includes('public_baseurl: "http://10.0.2.2:8008/"'));
    assert.ok(text.includes("enable_registration: false"));
    assert.ok(text.includes('bind_addresses: ["0.0.0.0"]'));
    for (const key of ["rc_message", "rc_registration", "rc_login", "rc_joins", "rc_invites", "failed_attempts", "per_issuer"]) {
      assert.ok(text.includes(`${key}:`), key);
    }
    assert.doesNotMatch(text, /password/i);
    // A trailing slash on the env var is not doubled.
    assert.ok(renderSynapseOverrides("s", "http://10.0.2.2:8008/").includes('public_baseurl: "http://10.0.2.2:8008/"'));
  });

  it("user ids carry the fixed server name", () => {
    assert.equal(SYNAPSE_SERVER_NAME, "p3.test");
    assert.equal(synapseUserId("alice"), "@qa-alice:p3.test");
    assert.equal(synapseUserId("admin"), "@qa-admin:p3.test");
  });

  it("synapseComposeEnv adds the three variables the compose file substitutes", () => {
    const env = synapseComposeEnv({ KEEP: "1" }, { uid: 1001, gid: 1002, dataDir: "/x/data" });
    assert.equal(env.KEEP, "1");
    assert.equal(env.SYNAPSE_UID, "1001");
    assert.equal(env.SYNAPSE_GID, "1002");
    assert.equal(env.SYNAPSE_DATA_DIR, "/x/data");
  });
});
