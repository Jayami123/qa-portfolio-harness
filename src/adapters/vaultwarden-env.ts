import crypto from "node:crypto";
import path from "node:path";
import { harnessComposeFile } from "../internal/compose.js";
import { p4ProductRoot } from "../paths.js";
import { generateNextcloudSecret } from "./nextcloud-env.js";

/** Pinned in docker/vaultwarden.compose.yml and docs/pins/p3.md (index digest, linux/amd64 listed). */
export const VAULTWARDEN_IMAGE =
  "vaultwarden/server:1.37.5@sha256:4fe17f415f90087377d37c755e0ea3cf189dcc6794e49cdd2a9adbb4937d9e1f";
export const VAULTWARDEN_COMPOSE_PROJECT = "qa-harness-vaultwarden";
export const VAULTWARDEN_CONTAINER = "qa-harness-vaultwarden-vaultwarden-1";
export const VAULTWARDEN_VOLUME = "vaultwarden_harness_data";

/** One seeded account. The domain is the sign-up whitelist (SIGNUPS_DOMAINS_WHITELIST in the compose file). */
export const VAULTWARDEN_ACCOUNT_EMAIL = "qa-vault@p3.test";
export const VAULTWARDEN_SIGNUP_DOMAIN = "p3.test";
/** The one device the harness logs in from (the password grant needs a device identifier). A constant, not a secret. */
export const VAULTWARDEN_DEVICE_ID = "7f3c1a52-4b0e-4d6a-9a53-2f0b6f1d8c11";

export interface VaultwardenSecrets {
  /** The master password of the seeded account. 32 base64url characters. */
  masterPassword: string;
}

/** Makes new secrets. The random source is injected in tests. */
export function generateVaultwardenSecrets(random: (n: number) => Buffer = crypto.randomBytes): VaultwardenSecrets {
  return { masterPassword: generateNextcloudSecret(random) };
}

/** Reuses secrets saved by an earlier run, or makes new ones. Invalid or missing text makes new ones. */
export function vaultwardenSecretsFromText(
  text: string | undefined,
  make: () => VaultwardenSecrets = () => generateVaultwardenSecrets(),
): VaultwardenSecrets {
  if (text === undefined) {
    return make();
  }
  try {
    const parsed = JSON.parse(text) as { masterPassword?: unknown };
    if (typeof parsed.masterPassword === "string" && parsed.masterPassword.length >= 16) {
      return { masterPassword: parsed.masterPassword };
    }
  } catch {
    // fall through: a damaged file is replaced
  }
  return make();
}

/** The CA and leaf are the ones the Synapse front uses (ADR 0010), so an emulator trusts one CA. */
export function sharedTlsDir(): string {
  return path.join(p4ProductRoot("synapse"), "tls");
}

export function vaultwardenComposeFiles(): string[] {
  return [harnessComposeFile("vaultwarden.compose.yml")];
}

/** Environment for `docker compose`: the caller's env plus what the compose file substitutes. */
export function vaultwardenComposeEnv(
  base: NodeJS.ProcessEnv,
  opts: { publicUrl: string; httpsPort: number; tlsDir: string },
): NodeJS.ProcessEnv {
  return {
    ...base,
    VAULTWARDEN_PUBLIC_URL: opts.publicUrl,
    VAULTWARDEN_HTTPS_PORT: String(opts.httpsPort),
    VAULTWARDEN_TLS_DIR: opts.tlsDir,
  };
}
