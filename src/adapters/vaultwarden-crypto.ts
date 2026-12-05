import crypto from "node:crypto";

/**
 * Bitwarden client-side key handling, pure and without I/O. Written from the client source at `bitwarden/clients` tag
 * `cli-v2026.11.1` (master-password.service.ts, legacy-compat-key.service.ts, default-key-generation.service.ts,
 * models/kdf-config.ts) and proven live with `bw` 2026.11.1 (docs/adr/0011-vaultwarden-product.md). Nothing here logs, and no
 * error message holds a password, key or hash.
 */

/** KDF type 0 is PBKDF2-SHA256. */
export const PBKDF2_KDF_TYPE = 0;
/** The client default for new accounts (`PBKDF2KdfConfig.ITERATIONS`, kdf-config.ts line 18). Never lowered here. */
export const DEFAULT_PBKDF2_ITERATIONS = 600_000;
const MASTER_KEY_BYTES = 32;
const USER_KEY_BYTES = 64;

export interface RegistrationKeys {
  /** `masterPasswordAuthenticationHash`: sent to the server, never stored in a file. */
  authenticationHash: string;
  /** `masterKeyWrappedUserKey` (EncString type 2). */
  wrappedUserKey: string;
  /** RSA public key, SPKI DER, base64. */
  publicKey: string;
  /** RSA private key, PKCS8 DER, wrapped with the user key (EncString type 2). */
  encryptedPrivateKey: string;
}

/** The server compares the salt with the trimmed, lower-cased email. */
export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

function hmacSha256(key: Buffer, data: Buffer): Buffer {
  return crypto.createHmac("sha256", key).update(data).digest();
}

/** HKDF-Expand (RFC 5869) with SHA-256 for one block (up to 32 bytes), as `cryptoFunctionService.hkdfExpand`. */
export function hkdfExpandSha256(prk: Buffer, info: string, length: number): Buffer {
  if (length < 1 || length > 32) {
    throw new Error("hkdfExpandSha256: length must be 1 to 32 bytes");
  }
  return hmacSha256(prk, Buffer.concat([Buffer.from(info, "utf8"), Buffer.from([1])])).subarray(0, length);
}

/** PBKDF2-SHA256(password, normalised email, iterations), 32 bytes. */
export function deriveMasterKey(password: string, email: string, iterations: number = DEFAULT_PBKDF2_ITERATIONS): Buffer {
  if (password === "") {
    throw new Error("The master password cannot be empty");
  }
  if (!Number.isInteger(iterations) || iterations < 1) {
    throw new Error("The KDF iteration count must be a positive integer");
  }
  return crypto.pbkdf2Sync(password, normaliseEmail(email), iterations, MASTER_KEY_BYTES, "sha256");
}

/**
 * The hash the server stores and checks: PBKDF2-SHA256 with the master key as the password and the master password as the
 * salt, one iteration, base64 (master-password.service.ts, `SERVER_AUTHENTICATION_HASH_ITERATIONS = 1`).
 */
export function masterPasswordAuthenticationHash(masterKey: Buffer, password: string): string {
  return crypto.pbkdf2Sync(masterKey, password, 1, MASTER_KEY_BYTES, "sha256").toString("base64");
}

/** The master key stretched to 64 bytes: HKDF-Expand with info `enc` then `mac` (key-generation `stretchKey`). */
export function stretchMasterKey(masterKey: Buffer): Buffer {
  if (masterKey.length !== MASTER_KEY_BYTES) {
    throw new Error("stretchMasterKey: the master key must be 32 bytes");
  }
  return Buffer.concat([hkdfExpandSha256(masterKey, "enc", 32), hkdfExpandSha256(masterKey, "mac", 32)]);
}

/** EncString type 2: `2.<iv b64>|<ciphertext b64>|<mac b64>`, AES-256-CBC with HMAC-SHA256 over iv then ciphertext. */
export function encryptEncString(
  plain: Buffer,
  key: Buffer,
  random: (n: number) => Buffer = crypto.randomBytes,
): string {
  if (key.length !== USER_KEY_BYTES) {
    throw new Error("encryptEncString: the key must be 64 bytes");
  }
  const iv = random(16);
  const cipher = crypto.createCipheriv("aes-256-cbc", key.subarray(0, 32), iv);
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  const mac = hmacSha256(key.subarray(32), Buffer.concat([iv, data]));
  return `2.${iv.toString("base64")}|${data.toString("base64")}|${mac.toString("base64")}`;
}

/** Inverse of encryptEncString. Checks the MAC first. The error text names no value. */
export function decryptEncString(text: string, key: Buffer): Buffer {
  const match = /^2\.([A-Za-z0-9+/=]+)\|([A-Za-z0-9+/=]+)\|([A-Za-z0-9+/=]+)$/.exec(text);
  if (!match || key.length !== USER_KEY_BYTES) {
    throw new Error("decryptEncString: not an EncString of type 2, or the key is not 64 bytes");
  }
  const iv = Buffer.from(match[1] ?? "", "base64");
  const data = Buffer.from(match[2] ?? "", "base64");
  const mac = Buffer.from(match[3] ?? "", "base64");
  const expected = hmacSha256(key.subarray(32), Buffer.concat([iv, data]));
  if (mac.length !== expected.length || !crypto.timingSafeEqual(mac, expected)) {
    throw new Error("decryptEncString: the MAC does not match");
  }
  const decipher = crypto.createDecipheriv("aes-256-cbc", key.subarray(0, 32), iv);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

export interface RsaKeyPairDer {
  publicSpki: Buffer;
  privatePkcs8: Buffer;
}

/** RSA 2048: public key SPKI DER, private key PKCS8 DER (legacy-compat-key `makeKeyPair`). */
export function generateRsaKeyPairDer(): RsaKeyPairDer {
  const pair = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  return {
    publicSpki: pair.publicKey.export({ type: "spki", format: "der" }),
    privatePkcs8: pair.privateKey.export({ type: "pkcs8", format: "der" }),
  };
}

export interface MakeKeysDeps {
  random: (n: number) => Buffer;
  rsa: () => RsaKeyPairDer;
}

const realDeps: MakeKeysDeps = { random: crypto.randomBytes, rsa: generateRsaKeyPairDer };

/**
 * Everything register/finish needs, for one password: the authentication hash, the user key wrapped with the stretched master
 * key, and a new RSA key pair (private key wrapped with the user key). The user key is made here and not returned.
 */
export function makeRegistrationKeys(
  password: string,
  email: string,
  iterations: number = DEFAULT_PBKDF2_ITERATIONS,
  deps: MakeKeysDeps = realDeps,
): RegistrationKeys {
  const masterKey = deriveMasterKey(password, email, iterations);
  const userKey = deps.random(USER_KEY_BYTES);
  if (userKey.length !== USER_KEY_BYTES) {
    throw new Error("The random source did not return 64 bytes");
  }
  const pair = deps.rsa();
  return {
    authenticationHash: masterPasswordAuthenticationHash(masterKey, password),
    wrappedUserKey: encryptEncString(userKey, stretchMasterKey(masterKey), deps.random),
    publicKey: pair.publicSpki.toString("base64"),
    encryptedPrivateKey: encryptEncString(pair.privatePkcs8, userKey, deps.random),
  };
}
