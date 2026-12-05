import assert from "node:assert/strict";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { loadProductConfig, resetConfigCache } from "./config.js";
import { HARNESS_ROOT } from "./paths.js";
import { isForkProductId, P3_PRODUCT_IDS } from "./types.js";

const KEYS = ["SYNAPSE_BASE_URL", "SYNAPSE_PUBLIC_BASEURL", "SYNAPSE_HTTPS_PORT", "SYNAPSE_PUBLIC_HTTPS_URL", "SYNAPSE_TLS", "OPENTODO_BASE_URL", "OPENTODO_PUBLIC_URL", "VAULTWARDEN_BASE_URL", "VAULTWARDEN_PUBLIC_URL", "VAULTWARDEN_HTTPS_PORT"];

describe("P3 config (ADR 0009)", () => {
  const saved = new Map<string, string | undefined>();

  beforeEach(() => {
    for (const key of KEYS) {
      saved.set(key, process.env[key]);
      delete process.env[key];
    }
    resetConfigCache();
  });

  afterEach(() => {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    saved.clear();
    resetConfigCache();
  });

  it("the four env vars have the documented defaults", () => {
    const synapse = loadProductConfig("synapse");
    assert.equal(synapse.baseUrl, "http://127.0.0.1:8008");
    assert.equal(synapse.publicBaseUrl, "http://10.0.2.2:8008");
    assert.equal(synapse.httpsPort, 8448);
    assert.equal(synapse.publicHttpsUrl, "https://10.0.2.2:8448");
    assert.equal(synapse.tlsEnabled, true);
    const opentodo = loadProductConfig("opentodo");
    assert.equal(opentodo.baseUrl, "http://127.0.0.1:8082");
    assert.equal(opentodo.publicUrl, "http://10.0.2.2:8082");
  });

  it("product roots are under .harness and dbUrl is a placeholder with no password", () => {
    assert.equal(loadProductConfig("synapse").productRoot, path.join(HARNESS_ROOT, ".harness", "synapse"));
    assert.equal(loadProductConfig("opentodo").productRoot, path.join(HARNESS_ROOT, ".harness", "opentodo"));
    assert.equal(loadProductConfig("synapse").dbUrl, "none:synapse");
    assert.equal(loadProductConfig("opentodo").dbUrl, "none:opentodo");
  });

  it("a trailing slash is removed and an invalid URL is rejected", () => {
    process.env.SYNAPSE_PUBLIC_BASEURL = "http://10.0.2.2:9008/";
    assert.equal(loadProductConfig("synapse").publicBaseUrl, "http://10.0.2.2:9008");
    process.env.OPENTODO_PUBLIC_URL = "not a url";
    resetConfigCache();
    assert.throws(() => loadProductConfig("opentodo"));
  });

  it("the https settings: port range, trailing slash, and SYNAPSE_TLS is off only for exactly 0", () => {
    process.env.SYNAPSE_HTTPS_PORT = "9443";
    process.env.SYNAPSE_PUBLIC_HTTPS_URL = "https://10.0.2.2:9443/";
    process.env.SYNAPSE_TLS = "0";
    resetConfigCache();
    const off = loadProductConfig("synapse");
    assert.equal(off.httpsPort, 9443);
    assert.equal(off.publicHttpsUrl, "https://10.0.2.2:9443");
    assert.equal(off.tlsEnabled, false);
    process.env.SYNAPSE_TLS = "1";
    resetConfigCache();
    assert.equal(loadProductConfig("synapse").tlsEnabled, true);
    process.env.SYNAPSE_HTTPS_PORT = "80";
    resetConfigCache();
    assert.throws(() => loadProductConfig("synapse"));
  });

  it("vaultwarden: defaults, overrides, trailing slash, port range and bad values", () => {
    const defaults = loadProductConfig("vaultwarden");
    assert.equal(defaults.baseUrl, "https://127.0.0.1:8449");
    assert.equal(defaults.publicUrl, "https://10.0.2.2:8449");
    assert.equal(defaults.httpsPort, 8449);
    assert.equal(defaults.productRoot, path.join(HARNESS_ROOT, ".harness", "vaultwarden"));
    assert.equal(defaults.dbUrl, "none:vaultwarden");
    process.env.VAULTWARDEN_BASE_URL = "https://127.0.0.1:9449/";
    process.env.VAULTWARDEN_PUBLIC_URL = "https://10.0.2.2:9449/";
    process.env.VAULTWARDEN_HTTPS_PORT = "9449";
    resetConfigCache();
    const changed = loadProductConfig("vaultwarden");
    assert.equal(changed.baseUrl, "https://127.0.0.1:9449");
    assert.equal(changed.publicUrl, "https://10.0.2.2:9449");
    assert.equal(changed.httpsPort, 9449);
    process.env.VAULTWARDEN_HTTPS_PORT = "80";
    resetConfigCache();
    assert.throws(() => loadProductConfig("vaultwarden"));
    process.env.VAULTWARDEN_HTTPS_PORT = "9449";
    process.env.VAULTWARDEN_PUBLIC_URL = "not a url";
    resetConfigCache();
    assert.throws(() => loadProductConfig("vaultwarden"));
  });

  it("P3 ids are image-only products, not forks", () => {
    assert.deepEqual([...P3_PRODUCT_IDS], ["synapse", "opentodo", "vaultwarden"]);
    assert.equal(isForkProductId("synapse"), false);
    assert.equal(isForkProductId("opentodo"), false);
    assert.equal(isForkProductId("vaultwarden"), false);
    assert.equal(isForkProductId("cal"), true);
  });
});
