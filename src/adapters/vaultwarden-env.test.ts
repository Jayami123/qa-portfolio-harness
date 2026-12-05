import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { HARNESS_ROOT } from "../paths.js";
import { SYNAPSE_COMPOSE_PROJECT } from "./synapse-env.js";
import { OPENTODO_COMPOSE_PROJECT } from "./opentodo-env.js";
import {
  generateVaultwardenSecrets,
  sharedTlsDir,
  VAULTWARDEN_ACCOUNT_EMAIL,
  VAULTWARDEN_COMPOSE_PROJECT,
  VAULTWARDEN_IMAGE,
  vaultwardenComposeEnv,
  vaultwardenSecretsFromText,
} from "./vaultwarden-env.js";

const compose = fs.readFileSync(path.join(HARNESS_ROOT, "docker", "vaultwarden.compose.yml"), "utf8");

describe("vaultwarden-env", () => {
  it("the image is pinned by a 64-hex digest and is the only image in the compose file", () => {
    assert.match(VAULTWARDEN_IMAGE, /^vaultwarden\/server:1\.37\.5@sha256:[0-9a-f]{64}$/);
    const images = compose.split(/\r?\n/).flatMap((line) => /^\s*image:\s*(\S+)/.exec(line)?.[1] ?? []);
    assert.deepEqual(images, [VAULTWARDEN_IMAGE]);
    assert.doesNotMatch(compose, /:(latest|stable|main)\b/);
  });

  it("the port mapping is loopback only", () => {
    assert.ok(compose.includes('- "127.0.0.1:${VAULTWARDEN_HTTPS_PORT:-8449}:80"'));
    // Every host:port:port mapping starts with 127.0.0.1.
    const mappings = compose.split(/\r?\n/).filter((line) => /^\s*-\s*"[^"]*:[^":]*:\d+"\s*$/.test(line) && !line.includes("/tls/") && !line.includes(":/data"));
    assert.ok(mappings.length >= 1);
    for (const line of mappings) {
      assert.match(line, /^\s*-\s*"127\.0\.0\.1:/);
    }
  });

  it("TLS is wired with single-file mounts, never the key of the CA, and the healthcheck uses the CA", () => {
    assert.ok(compose.includes(`ROCKET_TLS: '{certs="/tls/leaf.crt",key="/tls/leaf.key"}'`));
    assert.ok(compose.includes("/leaf.crt:/tls/leaf.crt:ro"));
    assert.ok(compose.includes("/leaf.key:/tls/leaf.key:ro"));
    assert.ok(compose.includes("/ca.crt:/tls/ca.crt:ro"));
    const code = compose.split(/\r?\n/).filter((line) => !line.trim().startsWith("#")).join("\n");
    assert.doesNotMatch(code, /ca\.key/);
    assert.ok(code.includes('"--cacert", "/tls/ca.crt"'));
    assert.doesNotMatch(code, /--insecure|\s-k[\s"]/);
  });

  it("DOMAIN comes from the variable; sign-up, admin, icons and push are as decided", () => {
    assert.ok(compose.includes("DOMAIN: ${VAULTWARDEN_PUBLIC_URL:?set by the adapter}"));
    assert.ok(compose.includes('SIGNUPS_ALLOWED: "false"'));
    assert.ok(compose.includes("SIGNUPS_DOMAINS_WHITELIST: p3.test"));
    assert.ok(compose.includes("LOG_LEVEL: info"));
    assert.ok(compose.includes('DISABLE_ICON_DOWNLOAD: "true"'));
    assert.ok(compose.includes('PUSH_ENABLED: "false"'));
    assert.doesNotMatch(compose, /ADMIN_TOKEN|SMTP_|PASSWORD|_SECRET|_KEY\b/);
    assert.ok(compose.includes("vaultwarden_harness_data:/data"));
    assert.ok(compose.includes('restart: "no"'));
  });

  it("the project name is its own", () => {
    assert.equal(VAULTWARDEN_COMPOSE_PROJECT, "qa-harness-vaultwarden");
    assert.ok(compose.includes(`name: ${VAULTWARDEN_COMPOSE_PROJECT}`));
    assert.notEqual(VAULTWARDEN_COMPOSE_PROJECT, SYNAPSE_COMPOSE_PROJECT);
    assert.notEqual(VAULTWARDEN_COMPOSE_PROJECT, OPENTODO_COMPOSE_PROJECT);
  });

  it("the account is on the sign-up whitelist domain", () => {
    assert.equal(VAULTWARDEN_ACCOUNT_EMAIL, "qa-vault@p3.test");
    assert.ok(VAULTWARDEN_ACCOUNT_EMAIL.endsWith("@p3.test"));
  });

  it("generated secret: 32 base64url characters, never starting with a dash, different each time", () => {
    const secrets = generateVaultwardenSecrets();
    assert.match(secrets.masterPassword, /^[A-Za-z0-9_-]{32}$/);
    assert.ok(!secrets.masterPassword.startsWith("-"));
    assert.notEqual(generateVaultwardenSecrets().masterPassword, secrets.masterPassword);
  });

  it("vaultwardenSecretsFromText reuses valid text and replaces missing, damaged or short text", () => {
    const good = generateVaultwardenSecrets();
    assert.deepEqual(vaultwardenSecretsFromText(JSON.stringify(good)), good);
    for (const text of [undefined, "", "not json", "{}", JSON.stringify({ masterPassword: "short" }), JSON.stringify({ masterPassword: 7 })]) {
      const made = vaultwardenSecretsFromText(text, () => ({ masterPassword: "x".repeat(32) }));
      assert.equal(made.masterPassword, "x".repeat(32), `text ${String(text)}`);
    }
  });

  it("the compose environment adds only the three variables the file substitutes", () => {
    const env = vaultwardenComposeEnv({ KEEP: "1" }, { publicUrl: "https://10.0.2.2:8449", httpsPort: 8449, tlsDir: "/x/tls" });
    assert.deepEqual(env, { KEEP: "1", VAULTWARDEN_PUBLIC_URL: "https://10.0.2.2:8449", VAULTWARDEN_HTTPS_PORT: "8449", VAULTWARDEN_TLS_DIR: "/x/tls" });
  });

  it("the CA directory is the Synapse one (one CA for the emulator)", () => {
    assert.equal(sharedTlsDir(), path.join(HARNESS_ROOT, ".harness", "synapse", "tls"));
  });
});
