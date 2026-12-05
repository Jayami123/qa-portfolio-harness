import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { OPENTODO_IMAGE } from "./opentodo-env.js";
import { SYNAPSE_IMAGE, SYNAPSE_TLS_FRONT_IMAGE } from "./synapse-env.js";
import { VAULTWARDEN_IMAGE } from "./vaultwarden-env.js";

// Runs from the repo root (npm test), so paths are relative to the working directory.
const PINS = path.resolve("docs", "pins", "p3.md");
const COMPOSE_FILES = ["docker/synapse.compose.yml", "docker/opentodo.compose.yml", "docker/vaultwarden.compose.yml"];

function read(file: string): string {
  return fs.readFileSync(path.resolve(file), "utf8");
}

function imageRefs(text: string): string[] {
  return text.split(/\r?\n/).flatMap((line) => /^\s*image:\s*(\S+)/.exec(line)?.[1] ?? []);
}

describe("P3 pins (docs/pins/p3.md is the source of truth)", () => {
  it("every P3 compose image is pinned by a 64-hex digest", () => {
    let count = 0;
    for (const file of COMPOSE_FILES) {
      for (const ref of imageRefs(read(file))) {
        count += 1;
        assert.match(ref, /@sha256:[0-9a-f]{64}$/, `${file}: ${ref} is not pinned by digest`);
      }
    }
    assert.ok(count >= 5, `expected at least 5 image references, found ${count}`);
  });

  it("every digest in those files appears in docs/pins/p3.md", () => {
    const pins = fs.readFileSync(PINS, "utf8");
    for (const file of COMPOSE_FILES) {
      for (const ref of imageRefs(read(file))) {
        const digest = /sha256:[0-9a-f]{64}/.exec(ref)?.[0];
        assert.ok(digest, `${file}: ${ref} has no digest`);
        assert.ok(pins.includes(digest), `${file}: digest of ${ref} is not recorded in docs/pins/p3.md`);
      }
    }
  });

  it("the TypeScript pin constants match the compose files", () => {
    const compose = COMPOSE_FILES.map((f) => read(f)).join("\n");
    for (const pin of [SYNAPSE_IMAGE, SYNAPSE_TLS_FRONT_IMAGE, OPENTODO_IMAGE, VAULTWARDEN_IMAGE]) {
      assert.ok(compose.includes(pin), `pin constant ${pin} is not in the compose files`);
    }
  });

  it("no P3 compose file uses a moving tag", () => {
    for (const file of COMPOSE_FILES) {
      for (const ref of imageRefs(read(file))) {
        assert.doesNotMatch(ref, /:(latest|stable|main)[@:]/, `${file}: ${ref} uses a moving tag`);
      }
    }
  });
});
