import { OPENTODO_ROLES, OPENTODO_SESSION_COOKIE, type OpenTodoRole } from "./opentodo-env.js";

export interface HttpRequestSpec {
  url: string;
  init: RequestInit;
}

// Never an Origin header: OpenTodo checks it on cookie-authenticated writes, and the probe showed none is needed.
const JSON_HEADERS = { "content-type": "application/json" };

function asRecord(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${what}: the response body is not a JSON object`);
  }
  return value as Record<string, unknown>;
}

function requireString(body: Record<string, unknown>, field: string, what: string): string {
  const value = body[field];
  if (typeof value !== "string" || value === "") {
    throw new Error(`${what}: missing field ${field}`);
  }
  return value;
}

function post(baseUrl: string, path: string, body: unknown, cookie?: string): HttpRequestSpec {
  return {
    url: `${baseUrl}${path}`,
    init: {
      method: "POST",
      headers: { ...JSON_HEADERS, ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
  };
}

export function statusRequest(baseUrl: string): HttpRequestSpec {
  return { url: `${baseUrl}/api/v1/auth/status`, init: { method: "GET" } };
}

export interface OpenTodoStatus {
  setupRequired: boolean;
  version: string;
}

export function parseStatus(body: unknown): OpenTodoStatus {
  const record = asRecord(body, "OpenTodo status");
  if (typeof record.setupRequired !== "boolean") {
    throw new Error("OpenTodo status: missing field setupRequired");
  }
  return { setupRequired: record.setupRequired, version: requireString(record, "version", "OpenTodo status") };
}

export function registerOwnerBody(email: string, name: string, password: string, setupToken: string) {
  return { email, name, password, setupToken };
}

export function registerMemberBody(email: string, name: string, password: string, invitation: string) {
  return { email, name, password, invitation };
}

export function reauthBody(password: string) {
  return { password };
}

export function invitationBody(email: string, expiresInHours = 24) {
  return { email, expiresInHours };
}

export function tokenBody(name: string) {
  return { name };
}

export function registerRequest(baseUrl: string, body: unknown): HttpRequestSpec {
  return post(baseUrl, "/api/v1/auth/register", body);
}

export function loginRequest(baseUrl: string, email: string, password: string): HttpRequestSpec {
  return post(baseUrl, "/api/v1/auth/login", { email, password });
}

export function reauthRequest(baseUrl: string, password: string, cookie: string): HttpRequestSpec {
  return post(baseUrl, "/api/v1/auth/reauth", reauthBody(password), cookie);
}

export function invitationRequest(baseUrl: string, email: string, cookie: string): HttpRequestSpec {
  return post(baseUrl, "/api/v1/invitations", invitationBody(email), cookie);
}

export function tokenRequest(baseUrl: string, name: string, cookie: string): HttpRequestSpec {
  return post(baseUrl, "/api/v1/tokens", tokenBody(name), cookie);
}

export function logoutRequest(baseUrl: string, cookie: string): HttpRequestSpec {
  return post(baseUrl, "/api/v1/auth/logout", undefined, cookie);
}

export function meRequest(baseUrl: string, apiToken: string): HttpRequestSpec {
  return { url: `${baseUrl}/api/v1/me`, init: { method: "GET", headers: { authorization: `Bearer ${apiToken}` } } };
}

export function parseInvitationLink(body: unknown): string {
  return requireString(asRecord(body, "OpenTodo invitation"), "link", "OpenTodo invitation");
}

export function parseTokenSecret(body: unknown): string {
  return requireString(asRecord(body, "OpenTodo token"), "secret", "OpenTodo token");
}

/** The user id of a register, login or me response: `user.id`. */
export function parseUserId(body: unknown): string {
  const user = asRecord(asRecord(body, "OpenTodo user").user, "OpenTodo user");
  return requireString(user, "id", "OpenTodo user");
}

export function parseUserRole(body: unknown): string {
  const user = asRecord(asRecord(body, "OpenTodo user").user, "OpenTodo user");
  return requireString(user, "role", "OpenTodo user");
}

/** True when GET /api/v1/me answered through an API token (`auth.method === "token"`). */
export function isTokenAuth(body: unknown): boolean {
  const auth = asRecord(body, "OpenTodo me").auth;
  return typeof auth === "object" && auth !== null && (auth as Record<string, unknown>).method === "token";
}

/** Takes the `opentodo_session=<value>` pair from a getSetCookie()-style list, or undefined when there is none. */
export function sessionCookieFrom(setCookies: readonly string[]): string | undefined {
  for (const header of setCookies) {
    const pair = header.split(";")[0]?.trim() ?? "";
    if (pair.startsWith(`${OPENTODO_SESSION_COOKIE}=`) && pair.length > OPENTODO_SESSION_COOKIE.length + 1) {
      return pair;
    }
  }
  return undefined;
}

/** The consumer contract (Appendix A of the P3 build prompt): .harness/opentodo/seed.json. */
export interface OpenTodoSeedUser {
  email: string;
  name: string;
  role: "owner" | "member";
  userId: string;
  password: string;
  apiToken: string;
}

export interface OpenTodoSeedFile {
  version: 1;
  product: "opentodo";
  baseUrl: string;
  publicUrl: string;
  users: Record<OpenTodoRole, OpenTodoSeedUser>;
}

export function serializeSeed(seed: OpenTodoSeedFile): string {
  return `${JSON.stringify(seed, null, 2)}\n`;
}

/** Parses seed.json text. Throws with field names only. */
export function parseSeed(text: string): OpenTodoSeedFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("OpenTodo seed: the file is not valid JSON");
  }
  const record = asRecord(parsed, "OpenTodo seed");
  if (record.version !== 1) {
    throw new Error("OpenTodo seed: unsupported version");
  }
  if (record.product !== "opentodo") {
    throw new Error("OpenTodo seed: wrong product");
  }
  const users = asRecord(record.users, "OpenTodo seed users");
  const out = {} as Record<OpenTodoRole, OpenTodoSeedUser>;
  for (const role of OPENTODO_ROLES) {
    if (users[role] === undefined) {
      throw new Error(`OpenTodo seed: missing user ${role}`);
    }
    const what = `OpenTodo seed user ${role}`;
    const user = asRecord(users[role], what);
    const userRole = requireString(user, "role", what);
    if (userRole !== "owner" && userRole !== "member") {
      throw new Error(`${what}: invalid field role`);
    }
    out[role] = {
      email: requireString(user, "email", what),
      name: requireString(user, "name", what),
      role: userRole,
      userId: requireString(user, "userId", what),
      password: requireString(user, "password", what),
      apiToken: requireString(user, "apiToken", what),
    };
  }
  return {
    version: 1,
    product: "opentodo",
    baseUrl: requireString(record, "baseUrl", "OpenTodo seed"),
    publicUrl: requireString(record, "publicUrl", "OpenTodo seed"),
    users: out,
  };
}
