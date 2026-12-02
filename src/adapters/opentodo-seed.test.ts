import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  invitationBody,
  isTokenAuth,
  logoutRequest,
  meRequest,
  type OpenTodoSeedFile,
  parseInvitationLink,
  parseSeed,
  parseStatus,
  parseTokenSecret,
  parseUserId,
  registerMemberBody,
  registerOwnerBody,
  serializeSeed,
  sessionCookieFrom,
  tokenRequest,
} from "./opentodo-seed.js";

const user = (email: string, role: "owner" | "member") => ({
  email,
  name: "N",
  role,
  userId: "id-1",
  password: "pw",
  apiToken: "ot_x",
});

const SEED: OpenTodoSeedFile = {
  version: 1,
  product: "opentodo",
  baseUrl: "http://127.0.0.1:8082",
  publicUrl: "http://10.0.2.2:8082",
  users: {
    owner: user("qa-owner@p3.test", "owner"),
    memberA: user("qa-member-a@p3.test", "member"),
    memberB: user("qa-member-b@p3.test", "member"),
  },
};

describe("opentodo-seed", () => {
  it("parseStatus reads setupRequired and version", () => {
    assert.deepEqual(parseStatus({ setupRequired: true, version: "v1.11.0", extra: 1 }), { setupRequired: true, version: "v1.11.0" });
    assert.throws(() => parseStatus({ version: "v1.11.0" }), /setupRequired/);
    assert.throws(() => parseStatus({ setupRequired: false }), /version/);
  });

  it("parseTokenSecret rejects a body without secret, by field name only", () => {
    assert.equal(parseTokenSecret({ secret: "ot_abc", token: {} }), "ot_abc");
    assert.throws(
      () => parseTokenSecret({ token: { id: "SECRET-ID" } }),
      (error: Error) => error.message.includes("secret") && !error.message.includes("SECRET-ID"),
    );
  });

  it("parseInvitationLink and parseUserId", () => {
    assert.equal(parseInvitationLink({ invitation: {}, link: "http://h/invite/oti_1" }), "http://h/invite/oti_1");
    assert.throws(() => parseInvitationLink({ invitation: {} }), /link/);
    assert.equal(parseUserId({ user: { id: "u-1", role: "owner" } }), "u-1");
    assert.throws(() => parseUserId({ user: {} }), /id/);
  });

  it("isTokenAuth is true only for auth.method token", () => {
    assert.equal(isTokenAuth({ auth: { method: "token" } }), true);
    assert.equal(isTokenAuth({ auth: { method: "session" } }), false);
    assert.equal(isTokenAuth({}), false);
  });

  it("sessionCookieFrom takes the opentodo_session pair from a getSetCookie()-style list", () => {
    assert.equal(
      sessionCookieFrom(["other=1; Path=/", "opentodo_session=abc.def; Path=/; HttpOnly; SameSite=Lax"]),
      "opentodo_session=abc.def",
    );
    assert.equal(sessionCookieFrom(["other=1; Path=/"]), undefined);
    assert.equal(sessionCookieFrom(["opentodo_session=; Path=/; Max-Age=0"]), undefined);
    assert.equal(sessionCookieFrom([]), undefined);
  });

  it("request builders never send an Origin header and keep the token out of the URL", () => {
    for (const spec of [tokenRequest("http://h", "n", "opentodo_session=c"), logoutRequest("http://h", "opentodo_session=c")]) {
      const headers = new Headers(spec.init.headers);
      assert.equal(headers.has("origin"), false);
      assert.equal(headers.get("cookie"), "opentodo_session=c");
    }
    const me = meRequest("http://h", "ot_SECRET");
    assert.ok(!me.url.includes("ot_SECRET"));
    assert.equal(new Headers(me.init.headers).get("authorization"), "Bearer ot_SECRET");
  });

  it("body builders", () => {
    assert.deepEqual(registerOwnerBody("e", "n", "p", "t"), { email: "e", name: "n", password: "p", setupToken: "t" });
    assert.deepEqual(registerMemberBody("e", "n", "p", "oti_1"), { email: "e", name: "n", password: "p", invitation: "oti_1" });
    assert.deepEqual(invitationBody("e"), { email: "e", expiresInHours: 24 });
  });

  it("parseSeed(serializeSeed(x)) round-trips and a bad seed is rejected by name", () => {
    assert.deepEqual(parseSeed(serializeSeed(SEED)), SEED);
    const noMember = { ...SEED, users: { owner: SEED.users.owner, memberA: SEED.users.memberA } };
    assert.throws(() => parseSeed(JSON.stringify(noMember)), /missing user memberB/);
    const noToken = { ...SEED, users: { ...SEED.users, owner: { ...SEED.users.owner, apiToken: "" } } };
    assert.throws(() => parseSeed(JSON.stringify(noToken)), /apiToken/);
    const badRole = { ...SEED, users: { ...SEED.users, owner: { ...SEED.users.owner, role: "root" } } };
    assert.throws(() => parseSeed(JSON.stringify(badRole)), /role/);
  });
});
