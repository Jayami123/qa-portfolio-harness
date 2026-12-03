import { SYNAPSE_ROLES, type SynapseRole } from "./synapse-env.js";

export interface HttpRequestSpec {
  url: string;
  init: RequestInit;
}

const JSON_HEADERS = { "content-type": "application/json" };

function bearer(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}

export function nonceRequest(baseUrl: string): HttpRequestSpec {
  return { url: `${baseUrl}/_synapse/admin/v1/register`, init: { method: "GET" } };
}

export interface RegisterBody {
  nonce: string;
  username: string;
  password: string;
  admin: boolean;
  mac: string;
}

export function registerRequest(baseUrl: string, body: RegisterBody): HttpRequestSpec {
  return {
    url: `${baseUrl}/_synapse/admin/v1/register`,
    init: { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) },
  };
}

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

export function parseNonce(body: unknown): string {
  return requireString(asRecord(body, "Synapse nonce"), "nonce", "Synapse nonce");
}

export interface Registration {
  userId: string;
  accessToken: string;
  deviceId: string;
}

/** Throws with the field name only; the body (which holds a token) is never put in the message. */
export function parseRegistration(body: unknown): Registration {
  const record = asRecord(body, "Synapse registration");
  return {
    userId: requireString(record, "user_id", "Synapse registration"),
    accessToken: requireString(record, "access_token", "Synapse registration"),
    deviceId: requireString(record, "device_id", "Synapse registration"),
  };
}

/** 400 with errcode M_USER_IN_USE: the user exists from an earlier run. */
export function isUserInUse(status: number, body: unknown): boolean {
  if (status !== 400 || typeof body !== "object" || body === null) {
    return false;
  }
  return (body as Record<string, unknown>).errcode === "M_USER_IN_USE";
}

export function devicesRequest(baseUrl: string, adminToken: string, userId: string): HttpRequestSpec {
  return {
    url: `${baseUrl}/_synapse/admin/v2/users/${encodeURIComponent(userId)}/devices`,
    init: { method: "GET", headers: bearer(adminToken) },
  };
}

export function deleteDeviceRequest(baseUrl: string, adminToken: string, userId: string, deviceId: string): HttpRequestSpec {
  return {
    url: `${baseUrl}/_synapse/admin/v2/users/${encodeURIComponent(userId)}/devices/${encodeURIComponent(deviceId)}`,
    init: { method: "DELETE", headers: { ...bearer(adminToken), ...JSON_HEADERS }, body: "{}" },
  };
}

export function parseDevicesTotal(body: unknown): number {
  const total = asRecord(body, "Synapse devices").total;
  if (typeof total !== "number" || !Number.isInteger(total) || total < 0) {
    throw new Error("Synapse devices: missing field total");
  }
  return total;
}

export function logoutRequest(baseUrl: string, accessToken: string): HttpRequestSpec {
  return {
    url: `${baseUrl}/_matrix/client/v3/logout`,
    init: { method: "POST", headers: { ...bearer(accessToken), ...JSON_HEADERS }, body: "{}" },
  };
}

export function whoamiRequest(baseUrl: string, accessToken: string): HttpRequestSpec {
  return { url: `${baseUrl}/_matrix/client/v3/account/whoami`, init: { method: "GET", headers: bearer(accessToken) } };
}

export function parseWhoamiUserId(body: unknown): string {
  return requireString(asRecord(body, "Synapse whoami"), "user_id", "Synapse whoami");
}

export function loginRequest(baseUrl: string, username: string, password: string): HttpRequestSpec {
  return {
    url: `${baseUrl}/_matrix/client/v3/login`,
    init: {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ type: "m.login.password", identifier: { type: "m.id.user", user: username }, password }),
    },
  };
}

/** The consumer contract (Appendix A of the P3 build prompt): .harness/synapse/seed.json. */
export interface SynapseSeedUser {
  userId: string;
  localpart: string;
  password: string;
}

export interface SynapseSeedAdmin extends SynapseSeedUser {
  accessToken: string;
  deviceId: string;
}

/** Additive: present when the HTTPS front is on (SYNAPSE_TLS is not 0). Holds a path and addresses; never a key. */
export interface SynapseSeedTls {
  /** Absolute path of the public CA certificate. P3 installs it on the emulator. */
  caCertPath: string;
  publicHttpsUrl: string;
  httpsPort: number;
  wellKnownHttp: string;
  wellKnownHttps: string;
}

export interface SynapseSeedFile {
  version: 1;
  product: "synapse";
  baseUrl: string;
  publicBaseUrl: string;
  serverName: string;
  users: { admin: SynapseSeedAdmin; alice: SynapseSeedUser; bob: SynapseSeedUser };
  tls?: SynapseSeedTls;
}

export function serializeSeed(seed: SynapseSeedFile): string {
  return `${JSON.stringify(seed, null, 2)}\n`;
}

function seedUser(raw: unknown, role: SynapseRole): SynapseSeedUser {
  const what = `Synapse seed user ${role}`;
  const record = asRecord(raw, what);
  return {
    userId: requireString(record, "userId", what),
    localpart: requireString(record, "localpart", what),
    password: requireString(record, "password", what),
  };
}

/** Parses seed.json text. Throws with field names only. */
export function parseSeed(text: string): SynapseSeedFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Synapse seed: the file is not valid JSON");
  }
  const record = asRecord(parsed, "Synapse seed");
  if (record.version !== 1) {
    throw new Error("Synapse seed: unsupported version");
  }
  if (record.product !== "synapse") {
    throw new Error("Synapse seed: wrong product");
  }
  const users = asRecord(record.users, "Synapse seed users");
  for (const role of SYNAPSE_ROLES) {
    if (users[role] === undefined) {
      throw new Error(`Synapse seed: missing user ${role}`);
    }
  }
  const admin = asRecord(users.admin, "Synapse seed user admin");
  let tls: SynapseSeedTls | undefined;
  if (record.tls !== undefined) {
    const raw = asRecord(record.tls, "Synapse seed tls");
    const httpsPort = raw.httpsPort;
    if (typeof httpsPort !== "number" || !Number.isInteger(httpsPort)) {
      throw new Error("Synapse seed tls: missing field httpsPort");
    }
    tls = {
      caCertPath: requireString(raw, "caCertPath", "Synapse seed tls"),
      publicHttpsUrl: requireString(raw, "publicHttpsUrl", "Synapse seed tls"),
      httpsPort,
      wellKnownHttp: requireString(raw, "wellKnownHttp", "Synapse seed tls"),
      wellKnownHttps: requireString(raw, "wellKnownHttps", "Synapse seed tls"),
    };
  }
  return {
    version: 1,
    product: "synapse",
    baseUrl: requireString(record, "baseUrl", "Synapse seed"),
    publicBaseUrl: requireString(record, "publicBaseUrl", "Synapse seed"),
    serverName: requireString(record, "serverName", "Synapse seed"),
    users: {
      admin: {
        ...seedUser(users.admin, "admin"),
        accessToken: requireString(admin, "accessToken", "Synapse seed user admin"),
        deviceId: requireString(admin, "deviceId", "Synapse seed user admin"),
      },
      alice: seedUser(users.alice, "alice"),
      bob: seedUser(users.bob, "bob"),
    },
    ...(tls ? { tls } : {}),
  };
}
