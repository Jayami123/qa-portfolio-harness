import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderTlsFrontConfig, renderWellKnownBody } from "./synapse-wellknown.js";

describe("synapse-wellknown", () => {
  it("the body is exactly the m.homeserver shape, on one line", () => {
    assert.equal(renderWellKnownBody("https://10.0.2.2:8448"), '{"m.homeserver":{"base_url":"https://10.0.2.2:8448"}}');
    assert.equal(renderWellKnownBody("https://10.0.2.2:8448/"), '{"m.homeserver":{"base_url":"https://10.0.2.2:8448"}}');
    const parsed = JSON.parse(renderWellKnownBody("https://10.0.2.2:8448")) as Record<string, unknown>;
    assert.deepEqual(Object.keys(parsed), ["m.homeserver"]);
    assert.deepEqual(Object.keys(parsed["m.homeserver"] as object), ["base_url"]);
  });

  it("the front config sets TLS 1.2 and 1.3, answers the well-known itself and proxies the rest", () => {
    const text = renderTlsFrontConfig({ httpsUrl: "https://10.0.2.2:8448" });
    assert.match(text, /ssl_protocols\s+TLSv1\.2 TLSv1\.3;/);
    assert.ok(text.includes(`return 200 '${renderWellKnownBody("https://10.0.2.2:8448")}';`));
    assert.match(text, /Access-Control-Allow-Origin \* always;/);
    assert.match(text, /location = \/\.well-known\/matrix\/client \{/);
    assert.match(text, /location \/ \{\s+proxy_pass http:\/\/synapse:8008;/);
    assert.match(text, /X-Forwarded-Proto https;/);
  });

  it("the well-known path is never proxied (no proxy_pass inside its location)", () => {
    const text = renderTlsFrontConfig({ httpsUrl: "https://10.0.2.2:8448" });
    const block = /location = \/\.well-known\/matrix\/client \{([\s\S]*?)\n  \}/.exec(text)?.[1] ?? "";
    assert.notEqual(block, "");
    assert.doesNotMatch(block, /proxy_pass/);
  });

  it("the base url is rendered from the argument, not typed", () => {
    const text = renderTlsFrontConfig({ httpsUrl: "https://10.0.2.2:9443" });
    assert.ok(text.includes("https://10.0.2.2:9443"));
    assert.ok(!text.includes("8448"));
  });
});
