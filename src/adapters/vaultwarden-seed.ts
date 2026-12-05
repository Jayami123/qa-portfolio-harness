import { PBKDF2_KDF_TYPE, type RegistrationKeys } from "./vaultwarden-crypto.js";

/** A request the adapter sends with node:https and the harness CA (fetch cannot take a CA without a dependency). */
export interface VaultwardenRequest {
  method: "GET" | "POST";
  path: string;
  headers: Record<string, string>;
  body?: string;
}

const JSON_HEADERS = { "content-type": "application/json" };

function asRecord(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${what}: the value is not a JSON object`);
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

export function aliveRequest(): VaultwardenRequest {
  return { method: "GET", path: "/alive", headers: {} };
}

/** Step 1 of registration. Without SMTP the server returns the verification token in the body (a JSON string for Accept JSON). */
export function verificationRequest(email: string): VaultwardenRequest {
  return {
    method: "POST",
    path: "/identity/accounts/register/send-verification-email",
    headers: { ...JSON_HEADERS, accept: "application/json" },
    body: JSON.stringify({ email, name: "QA Vault" }),
  };
}

/** Reads the token from a JSON string or a plain-text body. The value is returned, never logged. */
export function parseVerificationToken(text: string): string {
  const trimmed = text.trim();
  let token = trimmed;
  if (trimmed.startsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      token = typeof parsed === "string" ? parsed : "";
    } catch {
      token = "";
    }
  }
  if (!/^[A-Za-z0-9._-]+$/.test(token)) {
    throw new Error("Vaultwarden verification: the response holds no token");
  }
  return token;
}

/** Step 2: the current shape (masterPasswordAuthentication and masterPasswordUnlock), which the pinned `bw` accepted. */
export function registerFinishRequest(
  email: string,
  verificationToken: string,
  salt: string,
  iterations: number,
  keys: RegistrationKeys,
): VaultwardenRequest {
  const kdf = { kdfType: PBKDF2_KDF_TYPE, iterations };
  return {
    method: "POST",
    path: "/identity/accounts/register/finish",
    headers: JSON_HEADERS,
    body: JSON.stringify({
      email,
      emailVerificationToken: verificationToken,
      userAsymmetricKeys: { publicKey: keys.publicKey, encryptedPrivateKey: keys.encryptedPrivateKey },
      masterPasswordAuthentication: { kdf, salt, masterPasswordAuthenticationHash: keys.authenticationHash },
      masterPasswordUnlock: { kdf, salt, masterKeyWrappedUserKey: keys.wrappedUserKey },
    }),
  };
}

/** The password grant the clients send. The device fields are required by the server. */
export function loginRequest(email: string, authenticationHash: string, deviceIdentifier: string): VaultwardenRequest {
  const form = new URLSearchParams({
    grant_type: "password",
    username: email,
    password: authenticationHash,
    scope: "api offline_access",
    client_id: "cli",
    device_identifier: deviceIdentifier,
    device_name: "qa-harness",
    device_type: "8",
  });
  return {
    method: "POST",
    path: "/identity/connect/token",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: form.toString(),
  };
}

/** The access token of a successful password grant. Throws with the field name only. */
export function parseLoginToken(text: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Vaultwarden login: the response is not JSON");
  }
  return requireString(asRecord(parsed, "Vaultwarden login"), "access_token", "Vaultwarden login");
}

export function profileRequest(accessToken: string): VaultwardenRequest {
  return { method: "GET", path: "/api/accounts/profile", headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" } };
}

/** The profile's email, for the auth probe. */
export function parseProfileEmail(text: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Vaultwarden profile: the response is not JSON");
  }
  return requireString(asRecord(parsed, "Vaultwarden profile"), "email", "Vaultwarden profile");
}

/**
 * The consumer contract: .harness/vaultwarden/seed.json. The only credential is `account.masterPassword` (its key name matches
 * the P3 mask pattern). No derived value, hash, key or token is written.
 */
export interface VaultwardenSeedFile {
  version: 1;
  product: "vaultwarden";
  baseUrl: string;
  publicUrl: string;
  account: {
    email: string;
    masterPassword: string;
    kdf: { type: number; iterations: number };
  };
  tls: {
    caCertPath: string;
    publicHttpsUrl: string;
    httpsPort: number;
  };
}

export function serializeSeed(seed: VaultwardenSeedFile): string {
  return `${JSON.stringify(seed, null, 2)}\n`;
}

function exactKeys(record: Record<string, unknown>, allowed: readonly string[], what: string): void {
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) {
      throw new Error(`${what}: unknown field ${key}`);
    }
  }
}

function requireNumber(record: Record<string, unknown>, field: string, what: string): number {
  const value = record[field];
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new Error(`${what}: missing field ${field}`);
  }
  return value;
}

/** Parses seed.json text. Unknown fields are rejected. Throws with field names only. */
export function parseSeed(text: string): VaultwardenSeedFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Vaultwarden seed: the file is not valid JSON");
  }
  const what = "Vaultwarden seed";
  const record = asRecord(parsed, what);
  exactKeys(record, ["version", "product", "baseUrl", "publicUrl", "account", "tls"], what);
  if (record.version !== 1) {
    throw new Error(`${what}: unsupported version`);
  }
  if (record.product !== "vaultwarden") {
    throw new Error(`${what}: wrong product`);
  }
  const account = asRecord(record.account, `${what} account`);
  exactKeys(account, ["email", "masterPassword", "kdf"], `${what} account`);
  const kdf = asRecord(account.kdf, `${what} account kdf`);
  exactKeys(kdf, ["type", "iterations"], `${what} account kdf`);
  const tls = asRecord(record.tls, `${what} tls`);
  exactKeys(tls, ["caCertPath", "publicHttpsUrl", "httpsPort"], `${what} tls`);
  return {
    version: 1,
    product: "vaultwarden",
    baseUrl: requireString(record, "baseUrl", what),
    publicUrl: requireString(record, "publicUrl", what),
    account: {
      email: requireString(account, "email", `${what} account`),
      masterPassword: requireString(account, "masterPassword", `${what} account`),
      kdf: { type: requireNumber(kdf, "type", `${what} account kdf`), iterations: requireNumber(kdf, "iterations", `${what} account kdf`) },
    },
    tls: {
      caCertPath: requireString(tls, "caCertPath", `${what} tls`),
      publicHttpsUrl: requireString(tls, "publicHttpsUrl", `${what} tls`),
      httpsPort: requireNumber(tls, "httpsPort", `${what} tls`),
    },
  };
}
