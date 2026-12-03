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
  synapseComposeProfiles,
  SYNAPSE_TLS_FRONT_IMAGE,
  synapseSecretsFromText,
  synapseUserId,
} from "./synapse-env.js";

const compose = fs.readFileSync(path.join(HARNESS_ROOT, "docker", "synapse.compose.yml"), "utf8");

function fixedRandom(byte: number): (n: number) => Buffer {
  return (n) => Buffer.alloc(n, byte);
}

describe("synapse-env", () => {
  it("the synapse image is pinned by digest and is the same string on both synapse services; the front is pinned too", () => {
    assert.match(SYNAPSE_IMAGE, /@sha256:[0-9a-f]{64}$/);
    assert.match(SYNAPSE_TLS_FRONT_IMAGE, /@sha256:[0-9a-f]{64}$/);
    const images = compose.split(/\r?\n/).flatMap((line) => /^\s*image:\s*(\S+)/.exec(line)?.[1] ?? []);
    assert.equal(images.length, 3);
    assert.deepEqual(
      images.filter((image) => image === SYNAPSE_IMAGE),
      [SYNAPSE_IMAGE, SYNAPSE_IMAGE],
    );
    assert.deepEqual(
      images.filter((image) => image !== SYNAPSE_IMAGE),
      [SYNAPSE_TLS_FRONT_IMAGE],
    );
  });

  it("the synapse service keeps exactly its old port mapping, and every published port is on loopback", () => {
    const service = /^ {2}synapse:\n([\s\S]*?)(?=^ {2}\S)/m.exec(compose)?.[1] ?? "";
    assert.ok(service.includes('- "127.0.0.1:8008:8008"'));
    const published = [...compose.matchAll(/^\s+- "([^"/]+:\d+)"$/gm)].map((match) => match[1] ?? "");
    assert.equal(published.length, 2);
    for (const mapping of published) {
      assert.match(mapping, /^127\.0\.0\.1:/, `${mapping} is not bound to loopback`);
    }
    assert.ok(published.includes("127.0.0.1:${SYNAPSE_HTTPS_PORT:-8448}:8443"));
  });

  it("the tls front is behind the tls profile and mounts single files, never ca.key or the whole directory", () => {
    const frontWithComments = /^ {2}synapse-tls:\n([\s\S]*?)(?=^ {2}\S)/m.exec(compose)?.[1] ?? "";
    const front = frontWithComments.split(/\r?\n/).filter((line) => !/^\s*#/.test(line)).join("\n");
    assert.match(front, /profiles: \["tls"\]/);
    assert.doesNotMatch(front, /ca\.key/);
    assert.doesNotMatch(front, /SYNAPSE_TLS_DIR[^/]*"?:\/tls/);
    assert.match(front, /service_healthy/);
  });

  it("synapseComposeProfiles enables tls only when tls is on", () => {
    assert.deepEqual(synapseComposeProfiles(true), ["tls"]);
    assert.deepEqual(synapseComposeProfiles(false), []);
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
    const env = synapseComposeEnv({ KEEP: "1" }, { uid: 1001, gid: 1002, dataDir: "/x/data", httpsPort: 8448, tlsDir: "/x/tls" });
    assert.equal(env.SYNAPSE_HTTPS_PORT, "8448");
    assert.equal(env.SYNAPSE_TLS_DIR, "/x/tls");
    assert.equal(env.KEEP, "1");
    assert.equal(env.SYNAPSE_UID, "1001");
    assert.equal(env.SYNAPSE_GID, "1002");
    assert.equal(env.SYNAPSE_DATA_DIR, "/x/data");
  });
});
