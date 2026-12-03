import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  buildOpenSslCommands,
  ensureTls,
  leafNeedsRegeneration,
  parseNotAfter,
  parseSanLine,
  renderCaConfig,
  renderLeafConfig,
  renderLeafExtFile,
  SYNAPSE_TLS_SANS,
  type TlsDeps,
} from "./synapse-tls.js";

const NOW = new Date("2026-12-04T00:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const hasOpenSsl = spawnSync("openssl", ["version"]).status === 0;

// openssl 3.0.13 `x509 -noout -ext subjectAltName` output, captured in the session that wrote this file.
const SAN_OUTPUT = `X509v3 Subject Alternative Name: 
    DNS:localhost, IP Address:10.0.2.2, IP Address:127.0.0.1
`;

function tmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "synapse-tls-test-"));
}

describe("synapse-tls: pure parts", () => {
  it("the SANs are localhost, 10.0.2.2 and 127.0.0.1", () => {
    assert.deepEqual([...SYNAPSE_TLS_SANS], ["DNS:localhost", "IP:10.0.2.2", "IP:127.0.0.1"]);
  });

  it("the config files match the documented text and never use -subj", () => {
    assert.match(renderCaConfig(), /basicConstraints = critical,CA:TRUE,pathlen:0/);
    assert.match(renderCaConfig(), /CN = qa-portfolio-harness local CA/);
    assert.match(renderLeafConfig(), /CN = qa-portfolio-harness synapse/);
    assert.match(renderLeafExtFile(), /extendedKeyUsage = serverAuth/);
    assert.match(renderLeafExtFile(), /subjectAltName = DNS:localhost,IP:10\.0\.2\.2,IP:127\.0\.0\.1\n/);
    for (const cmd of Object.values(buildOpenSslCommands())) {
      assert.equal(cmd.command, "openssl");
      assert.ok(Array.isArray(cmd.args));
      assert.ok(!cmd.args.includes("-subj"));
    }
  });

  it("parseSanLine reads openssl output into a sorted list in config spelling", () => {
    assert.deepEqual(parseSanLine(SAN_OUTPUT), ["DNS:localhost", "IP:10.0.2.2", "IP:127.0.0.1"]);
    assert.deepEqual(parseSanLine("DNS:b, DNS:a"), ["DNS:a", "DNS:b"]);
    assert.deepEqual(parseSanLine(""), []);
  });

  it("parseNotAfter reads the -enddate line and rejects anything else", () => {
    assert.equal(parseNotAfter("notAfter=Dec  3 19:00:00 2027 GMT\n").toISOString(), "2027-12-03T19:00:00.000Z");
    assert.equal(parseNotAfter("notAfter=Jan 15 08:05:09 2030 GMT").toISOString(), "2030-01-15T08:05:09.000Z");
    assert.throws(() => parseNotAfter("garbage"));
  });

  it("leafNeedsRegeneration: 29 days left renews, 31 days left does not", () => {
    const sans = [...SYNAPSE_TLS_SANS];
    assert.equal(leafNeedsRegeneration({ notAfter: new Date(NOW.getTime() + 29 * DAY), sans, now: NOW }), true);
    assert.equal(leafNeedsRegeneration({ notAfter: new Date(NOW.getTime() + 31 * DAY), sans, now: NOW }), false);
  });

  it("leafNeedsRegeneration: a different SAN set renews, a different order does not", () => {
    const far = new Date(NOW.getTime() + 300 * DAY);
    assert.equal(leafNeedsRegeneration({ notAfter: far, sans: ["DNS:localhost", "IP:10.0.2.2"], now: NOW }), true);
    assert.equal(leafNeedsRegeneration({ notAfter: far, sans: [...SYNAPSE_TLS_SANS, "DNS:extra"], now: NOW }), true);
    assert.equal(leafNeedsRegeneration({ notAfter: far, sans: [...SYNAPSE_TLS_SANS].reverse(), now: NOW }), false);
  });
});

/** A fake openssl: writes the files the real one would, answers the read commands from `state`. */
function fakeDeps(dir: string, state: { notAfter: string; sans: string; verify: boolean }, calls: string[][]): TlsDeps {
  return {
    now: () => NOW,
    run: async (_command, args, cwd) => {
      assert.equal(cwd, dir);
      calls.push(args);
      const out = (name: string): string => args[args.indexOf(name) + 1] ?? "";
      if (args[0] === "req" && args.includes("-x509")) {
        fs.writeFileSync(path.join(cwd, out("-keyout")), "CA-KEY-TEXT");
        fs.writeFileSync(path.join(cwd, out("-out")), "CA-CERT-TEXT");
      } else if (args[0] === "req") {
        fs.writeFileSync(path.join(cwd, out("-keyout")), "LEAF-KEY-TEXT");
        fs.writeFileSync(path.join(cwd, out("-out")), "CSR");
      } else if (args[0] === "x509" && args.includes("-req")) {
        fs.writeFileSync(path.join(cwd, out("-out")), "LEAF-CERT-TEXT");
        fs.writeFileSync(path.join(cwd, "ca.srl"), "01");
      } else if (args[0] === "verify") {
        if (!state.verify) throw new Error("verify failed");
      } else if (args.includes("-enddate")) {
        return `notAfter=${state.notAfter}\n`;
      } else if (args.includes("subjectAltName")) {
        return state.sans;
      }
      return "";
    },
  };
}

describe("synapse-tls: ensureTls with a fake openssl", () => {
  const good = { notAfter: "Dec  3 19:00:00 2027 GMT", sans: SAN_OUTPUT, verify: true };

  it("makes the CA and the leaf the first time, and neither the second time", async () => {
    const dir = tmpDir();
    const calls: string[][] = [];
    const first = await ensureTls(dir, fakeDeps(dir, good, calls));
    assert.equal(first.createdCa, true);
    assert.equal(first.regeneratedLeaf, true);
    assert.equal(first.caCertPath, path.join(dir, "ca.crt"));
    assert.ok(!fs.existsSync(path.join(dir, "leaf.csr")));
    assert.ok(!fs.existsSync(path.join(dir, "ca.srl")));
    const caCalls = calls.filter((c) => c.includes("-x509")).length;
    assert.equal(caCalls, 1);
    const second = await ensureTls(dir, fakeDeps(dir, good, calls));
    assert.equal(second.createdCa, false);
    assert.equal(second.regeneratedLeaf, false);
    assert.equal(calls.filter((c) => c.includes("-x509")).length, 1);
    assert.equal(fs.readFileSync(path.join(dir, "ca.crt"), "utf8"), "CA-CERT-TEXT");
  });

  it("regenerates the leaf when it is near expiry, has other SANs or does not verify, and keeps the CA", async () => {
    for (const state of [
      { ...good, notAfter: "Dec 20 00:00:00 2026 GMT" },
      { ...good, sans: "X509v3 Subject Alternative Name: \n    DNS:localhost\n" },
      { ...good, verify: false },
    ]) {
      const dir = tmpDir();
      await ensureTls(dir, fakeDeps(dir, good, []));
      const result = await ensureTls(dir, fakeDeps(dir, state, []));
      assert.equal(result.createdCa, false);
      assert.equal(result.regeneratedLeaf, true);
      assert.equal(fs.readFileSync(path.join(dir, "ca.crt"), "utf8"), "CA-CERT-TEXT");
    }
  });

  it("returns paths only: no key text in the result, and key files are 0600 where the filesystem has modes", async () => {
    const dir = tmpDir();
    const result = await ensureTls(dir, fakeDeps(dir, good, []));
    assert.doesNotMatch(JSON.stringify(result), /KEY-TEXT|PRIVATE KEY/);
    if (process.platform !== "win32") {
      assert.equal(fs.statSync(path.join(dir, "ca.key")).mode & 0o777, 0o600);
      assert.equal(fs.statSync(path.join(dir, "leaf.key")).mode & 0o777, 0o600);
    }
  });

  it("names the openssl command when it is not on PATH", async () => {
    const dir = tmpDir();
    const deps: TlsDeps = {
      now: () => NOW,
      run: async () => {
        throw Object.assign(new Error("spawn openssl ENOENT"), { code: "ENOENT" });
      },
    };
    await assert.rejects(ensureTls(dir, deps), /openssl was not found on PATH/);
  });
});

describe("synapse-tls: the real openssl", { skip: hasOpenSsl ? false : "openssl is not on PATH" }, () => {
  it("makes a CA and a leaf that verify, with the three SANs, and a second call changes nothing", async () => {
    const dir = tmpDir();
    const first = await ensureTls(dir);
    assert.equal(first.createdCa, true);
    const verify = spawnSync("openssl", ["verify", "-CAfile", "ca.crt", "leaf.crt"], { cwd: dir, encoding: "utf8" });
    assert.equal(verify.status, 0, verify.stderr);
    const sans = spawnSync("openssl", ["x509", "-in", "leaf.crt", "-noout", "-ext", "subjectAltName"], { cwd: dir, encoding: "utf8" });
    assert.deepEqual(parseSanLine(sans.stdout), ["DNS:localhost", "IP:10.0.2.2", "IP:127.0.0.1"]);
    const ca = spawnSync("openssl", ["x509", "-in", "ca.crt", "-noout", "-ext", "basicConstraints"], { cwd: dir, encoding: "utf8" });
    assert.match(ca.stdout, /CA:TRUE, pathlen:0/);
    const before = fs.readFileSync(path.join(dir, "ca.crt"), "utf8");
    const second = await ensureTls(dir);
    assert.equal(second.createdCa, false);
    assert.equal(second.regeneratedLeaf, false);
    assert.equal(fs.readFileSync(path.join(dir, "ca.crt"), "utf8"), before);
  });
});
