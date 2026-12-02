import crypto from "node:crypto";
import { harnessComposeFile } from "../internal/compose.js";
import { generateNextcloudSecret } from "./nextcloud-env.js";

/** Pinned in docker/opentodo.compose.yml and docs/pins/p3.md. Server and Android app versions must match (1.11.0). */
export const OPENTODO_IMAGE =
  "ghcr.io/opentodoapp/opentodo:1.11.0@sha256:d491e2b321242c776b69d32d635938dfeb87eb20bf779d9cf1f2246ebf41a404";
export const OPENTODO_COMPOSE_PROJECT = "qa-harness-opentodo";
export const OPENTODO_SESSION_COOKIE = "opentodo_session";
export const OPENTODO_VERSION_PREFIX = "v1.11.";

export type OpenTodoRole = "owner" | "memberA" | "memberB";
export const OPENTODO_ROLES: readonly OpenTodoRole[] = ["owner", "memberA", "memberB"];

export const OPENTODO_USERS: Record<OpenTodoRole, { email: string; name: string; role: "owner" | "member" }> = {
  owner: { email: "qa-owner@p3.test", name: "QA Owner", role: "owner" },
  memberA: { email: "qa-member-a@p3.test", name: "QA Member A", role: "member" },
  memberB: { email: "qa-member-b@p3.test", name: "QA Member B", role: "member" },
};

export interface OpenTodoSecrets {
  /** The first account must send it; 16+ characters. */
  setupToken: string;
  users: Record<OpenTodoRole, { password: string }>;
}

/** Makes new secrets. The random source is injected in tests. Each value is 32 base64url characters. */
export function generateOpenTodoSecrets(random: (n: number) => Buffer = crypto.randomBytes): OpenTodoSecrets {
  return {
    setupToken: generateNextcloudSecret(random),
    users: {
      owner: { password: generateNextcloudSecret(random) },
      memberA: { password: generateNextcloudSecret(random) },
      memberB: { password: generateNextcloudSecret(random) },
    },
  };
}

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

/** Reuses secrets saved by an earlier run, or makes new ones. Invalid or missing text makes new ones. */
export function opentodoSecretsFromText(
  text: string | undefined,
  make: () => OpenTodoSecrets = () => generateOpenTodoSecrets(),
): OpenTodoSecrets {
  if (text === undefined) {
    return make();
  }
  try {
    const parsed = JSON.parse(text) as { setupToken?: unknown; users?: Record<string, { password?: unknown } | undefined> };
    const users = parsed.users;
    if (
      nonEmpty(parsed.setupToken) &&
      parsed.setupToken.length >= 16 &&
      users !== undefined &&
      nonEmpty(users.owner?.password) &&
      nonEmpty(users.memberA?.password) &&
      nonEmpty(users.memberB?.password)
    ) {
      return {
        setupToken: parsed.setupToken,
        users: {
          owner: { password: users.owner.password },
          memberA: { password: users.memberA.password },
          memberB: { password: users.memberB.password },
        },
      };
    }
  } catch {
    // fall through: a damaged file is replaced
  }
  return make();
}

export function opentodoComposeFiles(): string[] {
  return [harnessComposeFile("opentodo.compose.yml")];
}

/** Environment for `docker compose`: the caller's env plus what the compose file substitutes. */
export function opentodoComposeEnv(base: NodeJS.ProcessEnv, secrets: OpenTodoSecrets, publicUrl: string): NodeJS.ProcessEnv {
  return {
    ...base,
    OPENTODO_PUBLIC_URL: publicUrl,
    OPENTODO_SETUP_TOKEN: secrets.setupToken,
  };
}

/** The invitation secret is the text after the last `/invite/` in the link, for example `oti_AbC123`. */
export function invitationSecretFromLink(link: string): string {
  const marker = "/invite/";
  const at = link.lastIndexOf(marker);
  if (at < 0) {
    throw new Error("OpenTodo invitation link has no /invite/ part");
  }
  const secret = link.slice(at + marker.length).replace(/\/+$/, "").split(/[?#]/)[0] ?? "";
  if (!secret.startsWith("oti_")) {
    throw new Error("OpenTodo invitation link has no /invite/oti_ part");
  }
  return secret;
}
