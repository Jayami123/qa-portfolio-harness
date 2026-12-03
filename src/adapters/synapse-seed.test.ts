import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  devicesRequest,
  isUserInUse,
  loginRequest,
  logoutRequest,
  nonceRequest,
  parseDevicesTotal,
  parseNonce,
  parseRegistration,
  parseSeed,
  registerRequest,
  serializeSeed,
  type SynapseSeedFile,
  whoamiRequest,
} from "./synapse-seed.js";

const SEED: SynapseSeedFile = {
  version: 1,
  product: "synapse",
  baseUrl: "http://127.0.0.1:8008",
  publicBaseUrl: "http://10.0.2.2:8008",
  serverName: "p3.test",
  users: {
    admin: { userId: "@qa-admin:p3.test", localpart: "qa-admin", password: "pw-a", accessToken: "tok", deviceId: "DEV" },
    alice: { userId: "@qa-alice:p3.test", localpart: "qa-alice", password: "pw-b" },
    bob: { userId: "@qa-bob:p3.test", localpart: "qa-bob", password: "pw-c" },
  },
};

describe("synapse-seed", () => {
  it("isUserInUse is true only for 400 with errcode M_USER_IN_USE", () => {
    assert.equal(isUserInUse(400, { errcode: "M_USER_IN_USE" }), true);
    assert.equal(isUserInUse(400, { errcode: "M_FORBIDDEN" }), false);
    assert.equal(isUserInUse(403, { errcode: "M_USER_IN_USE" }), false);
    assert.equal(isUserInUse(400, undefined), false);
    assert.equal(isUserInUse(400, "M_USER_IN_USE"), false);
  });

  it("parseRegistration reads the three fields", () => {
    assert.deepEqual(parseRegistration({ user_id: "@u:p3.test", access_token: "t", device_id: "d", home_server: "p3.test" }), {
      userId: "@u:p3.test",
      accessToken: "t",
      deviceId: "d",
    });
  });

  it("parseRegistration names the missing field and never echoes the body", () => {
    assert.throws(
      () => parseRegistration({ user_id: "@u:p3.test", device_id: "SECRET-DEVICE-VALUE" }),
      (error: Error) => error.message.includes("access_token") && !error.message.includes("SECRET-DEVICE-VALUE"),
    );
    assert.throws(() => parseRegistration("nope"), /not a JSON object/);
  });

  it("parseNonce and parseDevicesTotal", () => {
    assert.equal(parseNonce({ nonce: "abc" }), "abc");
    assert.throws(() => parseNonce({}), /nonce/);
    assert.equal(parseDevicesTotal({ devices: [], total: 0 }), 0);
    assert.equal(parseDevicesTotal({ total: 3 }), 3);
    assert.throws(() => parseDevicesTotal({ devices: [] }), /total/);
  });

  it("request builders target the documented endpoints without putting a token in the URL", () => {
    const base = "http://127.0.0.1:8008";
    assert.equal(nonceRequest(base).url, `${base}/_synapse/admin/v1/register`);
    assert.equal(registerRequest(base, { nonce: "n", username: "u", password: "p", admin: false, mac: "m" }).init.method, "POST");
    const devices = devicesRequest(base, "ADMINTOKEN", "@qa-alice:p3.test");
    assert.equal(devices.url, `${base}/_synapse/admin/v2/users/%40qa-alice%3Ap3.test/devices`);
    assert.ok(!devices.url.includes("ADMINTOKEN"));
    assert.equal(logoutRequest(base, "t").url, `${base}/_matrix/client/v3/logout`);
    assert.equal(whoamiRequest(base, "t").url, `${base}/_matrix/client/v3/account/whoami`);
    const login = loginRequest(base, "qa-alice", "pw");
    assert.equal(login.url, `${base}/_matrix/client/v3/login`);
    assert.equal(JSON.parse(String(login.init.body)).identifier.user, "qa-alice");
  });

  it("parseSeed(serializeSeed(x)) round-trips", () => {
    assert.deepEqual(parseSeed(serializeSeed(SEED)), SEED);
  });

  it("a seed with a missing user or admin token is rejected by name", () => {
    const noBob = { ...SEED, users: { admin: SEED.users.admin, alice: SEED.users.alice } };
    assert.throws(() => parseSeed(JSON.stringify(noBob)), /missing user bob/);
    const noToken = { ...SEED, users: { ...SEED.users, admin: { ...SEED.users.admin, accessToken: "" } } };
    assert.throws(() => parseSeed(JSON.stringify(noToken)), /accessToken/);
    assert.throws(() => parseSeed("{"), /not valid JSON/);
    assert.throws(() => parseSeed(JSON.stringify({ ...SEED, version: 2 })), /version/);
  });

  it("the tls object round-trips and an older seed file without it still parses", () => {
    const tls = {
      caCertPath: "/x/.harness/synapse/tls/ca.crt",
      publicHttpsUrl: "https://10.0.2.2:8448",
      httpsPort: 8448,
      wellKnownHttp: "http://10.0.2.2:8008/.well-known/matrix/client",
      wellKnownHttps: "https://10.0.2.2:8448/.well-known/matrix/client",
    };
    const withTls = parseSeed(serializeSeed({ ...SEED, tls }));
    assert.deepEqual(withTls.tls, tls);
    assert.equal(withTls.version, 1);
    const without = parseSeed(serializeSeed(SEED));
    assert.equal(without.tls, undefined);
    assert.equal("tls" in without, false);
  });

  it("a malformed tls object is rejected by field name, and the serialised seed holds no key text", () => {
    const text = serializeSeed({ ...SEED, tls: { caCertPath: "", publicHttpsUrl: "u", httpsPort: 1, wellKnownHttp: "a", wellKnownHttps: "b" } });
    assert.throws(() => parseSeed(text), /caCertPath/);
    assert.doesNotMatch(serializeSeed({ ...SEED }), /PRIVATE KEY/);
  });
});
