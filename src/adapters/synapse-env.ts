import crypto from "node:crypto";
import { harnessComposeFile } from "../internal/compose.js";
import { generateNextcloudSecret } from "./nextcloud-env.js";

/** Pinned in docker/synapse.compose.yml and docs/pins/p3.md. Both compose services use this exact string. */
export const SYNAPSE_IMAGE =
  "ghcr.io/element-hq/synapse:v1.166.0@sha256:2cdc84f1de4687af89e4b7b1fe7b5f93e0ee7913243b63f79b05319cb6a8f525";
export const SYNAPSE_COMPOSE_PROJECT = "qa-harness-synapse";
/** Not an env var: it is part of every user id (@qa-alice:p3.test). */
export const SYNAPSE_SERVER_NAME = "p3.test";
export const SYNAPSE_CONTAINER = "qa-harness-synapse-synapse-1";

export type SynapseRole = "admin" | "alice" | "bob";
export const SYNAPSE_ROLES: readonly SynapseRole[] = ["admin", "alice", "bob"];

export const SYNAPSE_USERS: Record<SynapseRole, { localpart: string; admin: boolean }> = {
  admin: { localpart: "qa-admin", admin: true },
  alice: { localpart: "qa-alice", admin: false },
  bob: { localpart: "qa-bob", admin: false },
};

export function synapseUserId(role: SynapseRole): string {
  return `@${SYNAPSE_USERS[role].localpart}:${SYNAPSE_SERVER_NAME}`;
}

export interface SynapseSecrets {
  /** Becomes registration_shared_secret in qa-overrides.yaml. */
  sharedSecret: string;
  users: Record<SynapseRole, { password: string }>;
}

/** Makes new secrets. The random source is injected in tests. Passwords are 32 base64url characters, never start with "-". */
export function generateSynapseSecrets(random: (n: number) => Buffer = crypto.randomBytes): SynapseSecrets {
  return {
    sharedSecret: `${generateNextcloudSecret(random)}${generateNextcloudSecret(random)}`,
    users: {
      admin: { password: generateNextcloudSecret(random) },
      alice: { password: generateNextcloudSecret(random) },
      bob: { password: generateNextcloudSecret(random) },
    },
  };
}

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

/** Reuses secrets saved by an earlier run, or makes new ones. Invalid or missing text makes new ones (a damaged file is replaced). */
export function synapseSecretsFromText(
  text: string | undefined,
  make: () => SynapseSecrets = () => generateSynapseSecrets(),
): SynapseSecrets {
  if (text === undefined) {
    return make();
  }
  try {
    const parsed = JSON.parse(text) as { sharedSecret?: unknown; users?: Record<string, { password?: unknown } | undefined> };
    const users = parsed.users;
    if (
      nonEmpty(parsed.sharedSecret) &&
      users !== undefined &&
      nonEmpty(users.admin?.password) &&
      nonEmpty(users.alice?.password) &&
      nonEmpty(users.bob?.password)
    ) {
      return {
        sharedSecret: parsed.sharedSecret,
        users: {
          admin: { password: users.admin.password },
          alice: { password: users.alice.password },
          bob: { password: users.bob.password },
        },
      };
    }
  } catch {
    // fall through: a damaged file is replaced
  }
  return make();
}

const RATE = "    per_second: 1000\n    burst_count: 10000";
const RATE2 = "      per_second: 1000\n      burst_count: 10000";

/**
 * The second Synapse config file (written on every up, so a changed SYNAPSE_PUBLIC_BASEURL takes effect). It overrides the
 * generated shared secret and public address, closes open registration, turns the rate limits off for tests, and pins the
 * listener to IPv4: the generated listener binds "::", which fails in a container without IPv6 (Errno 97, seen in the probe).
 * `publicBaseUrl` has no trailing slash; the template adds one.
 */
export function renderSynapseOverrides(sharedSecret: string, publicBaseUrl: string): string {
  const base = publicBaseUrl.replace(/\/+$/, "");
  return `# Written by qa-portfolio-harness on every up. Edits are overwritten.
public_baseurl: "${base}/"
registration_shared_secret: "${sharedSecret}"
enable_registration: false
suppress_key_server_warning: true
trusted_key_servers: []
listeners:
  - port: 8008
    bind_addresses: ["0.0.0.0"]
    resources:
      - names: [client, federation]
        compress: false
    tls: false
    type: http
    x_forwarded: true
rc_message:
${RATE}
rc_registration:
${RATE}
rc_login:
  address:
${RATE2}
  account:
${RATE2}
  failed_attempts:
${RATE2}
rc_joins:
  local:
${RATE2}
  remote:
${RATE2}
rc_invites:
  per_room:
${RATE2}
  per_user:
${RATE2}
  per_issuer:
${RATE2}
`;
}

export function synapseComposeFiles(): string[] {
  return [harnessComposeFile("synapse.compose.yml")];
}

/** Compose profiles to enable: `tls` starts the HTTPS front. SYNAPSE_TLS=0 leaves the file's original shape (no profile). */
export function synapseComposeProfiles(tlsEnabled: boolean): string[] {
  return tlsEnabled ? ["tls"] : [];
}

/** The nginx image of the HTTPS front. Pinned in docker/synapse.compose.yml and docs/pins/p3.md. */
export const SYNAPSE_TLS_FRONT_IMAGE =
  "nginx:1.28-alpine@sha256:a8b39bd9cf0f83869a2162827a0caf6137ddf759d50a171451b335cecc87d236";
export const SYNAPSE_TLS_CONTAINER = "qa-harness-synapse-synapse-tls-1";

/** Environment for `docker compose`: the caller's env plus what the compose file substitutes. */
export function synapseComposeEnv(
  base: NodeJS.ProcessEnv,
  opts: { uid: number; gid: number; dataDir: string; httpsPort: number; tlsDir: string },
): NodeJS.ProcessEnv {
  return {
    ...base,
    SYNAPSE_UID: String(opts.uid),
    SYNAPSE_GID: String(opts.gid),
    SYNAPSE_DATA_DIR: opts.dataDir,
    SYNAPSE_HTTPS_PORT: String(opts.httpsPort),
    SYNAPSE_TLS_DIR: opts.tlsDir,
  };
}

/** Synapse's shared-secret registration MAC: hex HMAC-SHA1 over nonce NUL username NUL password NUL admin|notadmin. */
export function registerMac(sharedSecret: string, nonce: string, username: string, password: string, admin: boolean): string {
  return crypto
    .createHmac("sha1", sharedSecret)
    .update([nonce, username, password, admin ? "admin" : "notadmin"].join("\0"), "utf8")
    .digest("hex");
}
