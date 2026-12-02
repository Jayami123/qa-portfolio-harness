import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { HARNESS_ROOT } from "../paths.js";
import {
  generateOpenTodoSecrets,
  invitationSecretFromLink,
  OPENTODO_IMAGE,
  opentodoComposeEnv,
  opentodoSecretsFromText,
} from "./opentodo-env.js";

const compose = fs.readFileSync(path.join(HARNESS_ROOT, "docker", "opentodo.compose.yml"), "utf8");

describe("opentodo-env", () => {
  it("the image is pinned by digest and is the string in the compose file", () => {
    assert.match(OPENTODO_IMAGE, /^ghcr\.io\/opentodoapp\/opentodo:1\.11\.0@sha256:[0-9a-f]{64}$/);
    const images = compose.split(/\r?\n/).flatMap((line) => /^\s*image:\s*(\S+)/.exec(line)?.[1] ?? []);
    assert.deepEqual(images, [OPENTODO_IMAGE]);
  });

  it("the compose file maps loopback 8082 to 8080, closes sign-up and takes its base URL from OPENTODO_PUBLIC_URL", () => {
    assert.ok(compose.includes('- "127.0.0.1:8082:8080"'));
    assert.ok(compose.includes('OPENTODO_ALLOW_SIGNUP: "false"'));
    assert.ok(compose.includes("OPENTODO_BASE_URL: ${OPENTODO_PUBLIC_URL:?set by the adapter}"));
    assert.ok(compose.includes("OPENTODO_SETUP_TOKEN: ${OPENTODO_SETUP_TOKEN:?set by the adapter}"));
  });

  it("generated secrets: setup token of 16+ characters, passwords of 32 base64url characters", () => {
    const secrets = generateOpenTodoSecrets();
    assert.ok(secrets.setupToken.length >= 16);
    for (const role of ["owner", "memberA", "memberB"] as const) {
      assert.match(secrets.users[role].password, /^[A-Za-z0-9_-]{32}$/);
      assert.ok(!secrets.users[role].password.startsWith("-"));
    }
    assert.notEqual(generateOpenTodoSecrets().users.owner.password, secrets.users.owner.password);
  });

  it("opentodoSecretsFromText reuses valid text, replaces damaged text and a too-short setup token", () => {
    const made = generateOpenTodoSecrets();
    assert.deepEqual(opentodoSecretsFromText(JSON.stringify(made)), made);
    const fresh = generateOpenTodoSecrets(() => Buffer.alloc(24, 9));
    assert.deepEqual(opentodoSecretsFromText(undefined, () => fresh), fresh);
    assert.deepEqual(opentodoSecretsFromText("nope", () => fresh), fresh);
    assert.deepEqual(opentodoSecretsFromText(JSON.stringify({ ...made, setupToken: "short" }), () => fresh), fresh);
  });

  it("opentodoComposeEnv sets the two substituted variables", () => {
    const secrets = generateOpenTodoSecrets();
    const env = opentodoComposeEnv({ KEEP: "1" }, secrets, "http://10.0.2.2:8082");
    assert.equal(env.KEEP, "1");
    assert.equal(env.OPENTODO_PUBLIC_URL, "http://10.0.2.2:8082");
    assert.equal(env.OPENTODO_SETUP_TOKEN, secrets.setupToken);
  });

  it("invitationSecretFromLink returns the text after /invite/", () => {
    assert.equal(invitationSecretFromLink("http://10.0.2.2:8082/invite/oti_AbC123"), "oti_AbC123");
    assert.equal(invitationSecretFromLink("http://10.0.2.2:8082/invite/oti_AbC123/"), "oti_AbC123");
    assert.throws(() => invitationSecretFromLink("http://10.0.2.2:8082/other/oti_AbC123"), /\/invite\//);
    assert.throws(() => invitationSecretFromLink("http://10.0.2.2:8082/invite/xyz"), /oti_/);
  });
});
