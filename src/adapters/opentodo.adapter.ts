import fs from "node:fs";
import path from "node:path";
import type { OpenTodoConfig } from "../config.js";
import { composeDown, composeUp, type ComposeOptions } from "../internal/compose.js";
import { run } from "../internal/run.js";
import { HARNESS_DOCKER_DIR } from "../paths.js";
import type { AuthSession, HealthStatus, SeedResult } from "../types.js";
import { pollHealth } from "../wait/health.js";
import { BaseAdapter } from "./base.js";
import { p4WaitBudgetMs } from "./p4-wait.js";
import {
  invitationSecretFromLink,
  OPENTODO_COMPOSE_PROJECT,
  OPENTODO_ROLES,
  OPENTODO_USERS,
  OPENTODO_VERSION_PREFIX,
  type OpenTodoRole,
  type OpenTodoSecrets,
  opentodoComposeEnv,
  opentodoComposeFiles,
  opentodoSecretsFromText,
} from "./opentodo-env.js";
import {
  type HttpRequestSpec,
  invitationRequest,
  isTokenAuth,
  loginRequest,
  logoutRequest,
  meRequest,
  type OpenTodoSeedFile,
  type OpenTodoSeedUser,
  parseInvitationLink,
  parseSeed,
  parseStatus,
  parseTokenSecret,
  parseUserId,
  reauthRequest,
  registerMemberBody,
  registerOwnerBody,
  registerRequest,
  serializeSeed,
  sessionCookieFrom,
  statusRequest,
  tokenRequest,
} from "./opentodo-seed.js";

const REQUEST_MS = 15_000;
const HEALTH_POLL_MS = 2000;
const OPENTODO_CONTAINER = "qa-harness-opentodo-opentodo-1";

interface HttpResult {
  status: number;
  body: unknown;
  cookie: string | undefined;
}

async function send(spec: HttpRequestSpec): Promise<HttpResult> {
  const response = await fetch(spec.url, { ...spec.init, signal: AbortSignal.timeout(REQUEST_MS) });
  const text = await response.text();
  let body: unknown = undefined;
  try {
    body = text === "" ? undefined : JSON.parse(text);
  } catch {
    body = undefined;
  }
  return { status: response.status, body, cookie: sessionCookieFrom(response.headers.getSetCookie()) };
}

function expect(result: HttpResult, status: number, what: string): void {
  if (result.status !== status) {
    throw new Error(`OpenTodo ${what} returned HTTP ${result.status}, expected ${status}`);
  }
}

/**
 * OpenTodo server for P3 (ADR 0009). Starts the pinned image with sign-up closed, then seeds an owner (first account, setup
 * token) and two members (by owner invitation) through the public API, mints one API token per user and writes
 * .harness/opentodo/seed.json (0600). No value from either file is printed.
 */
export class OpenTodoAdapter extends BaseAdapter<OpenTodoConfig> {
  readonly id = "opentodo" as const;
  private secrets: OpenTodoSecrets | undefined;

  constructor(cfg: OpenTodoConfig) {
    super(cfg);
  }

  private secretsFile(): string {
    return path.join(this.cfg.productRoot, "secrets.json");
  }

  private seedFile(): string {
    return path.join(this.cfg.productRoot, "seed.json");
  }

  private secretsFromDisk(): OpenTodoSecrets {
    const file = this.secretsFile();
    return opentodoSecretsFromText(fs.existsSync(file) ? fs.readFileSync(file, "utf8") : undefined);
  }

  private writePrivate(file: string, text: string): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text, { encoding: "utf8", mode: 0o600 });
    fs.chmodSync(file, 0o600);
  }

  private composeOpts(): ComposeOptions {
    return {
      projectName: OPENTODO_COMPOSE_PROJECT,
      files: opentodoComposeFiles(),
      cwd: HARNESS_DOCKER_DIR,
      env: opentodoComposeEnv(process.env, this.secrets ?? this.secretsFromDisk(), this.cfg.publicUrl),
    };
  }

  async up(): Promise<void> {
    this.secrets = this.secretsFromDisk();
    this.writePrivate(this.secretsFile(), JSON.stringify(this.secrets));
    await composeUp(this.composeOpts(), { wait: true });
    await this.waitHealthy();
    await this.seed();
    console.log(`OpenTodo is up: ${this.cfg.baseUrl} (seed file: ${this.seedFile()}, values not printed).`);
  }

  async down(): Promise<void> {
    const opts = this.composeOpts();
    if (process.env.OPENTODO_DOWN_VOLUMES === "1") {
      await run("docker", ["compose", "-p", opts.projectName, ...opts.files.flatMap((f) => ["-f", f]), "down", "-v", "--remove-orphans"], {
        cwd: opts.cwd,
        env: opts.env,
      });
      fs.rmSync(this.secretsFile(), { force: true });
      fs.rmSync(this.seedFile(), { force: true });
      return;
    }
    await composeDown(opts, ["--remove-orphans"]);
  }

  async health(): Promise<HealthStatus> {
    return pollHealth(`${this.cfg.baseUrl}/healthz`, { timeoutMs: 0, isOk: (status) => status === 200 });
  }

  /** /healthz 200, then /api/v1/auth/status 200 with a v1.11.x version (the server must match the pinned app). */
  async waitHealthy(timeoutMs?: number): Promise<void> {
    const deadline = Date.now() + (timeoutMs ?? p4WaitBudgetMs());
    const url = `${this.cfg.baseUrl}/healthz`;
    const result = await pollHealth(url, {
      timeoutMs: timeoutMs ?? p4WaitBudgetMs(),
      intervalMs: HEALTH_POLL_MS,
      isOk: (status) => status === 200,
      container: OPENTODO_CONTAINER,
    });
    if (!result.ok) {
      throw new Error(
        `Timed out waiting for ${url} to become healthy` +
          (result.statusCode !== undefined ? ` (last HTTP ${result.statusCode})` : "") +
          (result.error ? `: ${result.error}` : ""),
      );
    }
    let last = "no response";
    while (Date.now() < deadline) {
      try {
        const status = await send(statusRequest(this.cfg.baseUrl));
        if (status.status === 200) {
          const parsed = parseStatus(status.body);
          if (!parsed.version.startsWith(OPENTODO_VERSION_PREFIX)) {
            throw new Error(`OpenTodo reports version ${parsed.version}, expected ${OPENTODO_VERSION_PREFIX}x`);
          }
          return;
        }
        last = `HTTP ${status.status}`;
      } catch (error) {
        if (error instanceof Error && error.message.startsWith("OpenTodo reports version")) {
          throw error;
        }
        last = "request failed";
      }
      await new Promise((resolve) => setTimeout(resolve, HEALTH_POLL_MS));
    }
    throw new Error(`Timed out waiting for ${this.cfg.baseUrl}/api/v1/auth/status (last: ${last})`);
  }

  private readSeedIfAny(): OpenTodoSeedFile | undefined {
    const file = this.seedFile();
    if (!fs.existsSync(file)) {
      return undefined;
    }
    try {
      return parseSeed(fs.readFileSync(file, "utf8"));
    } catch {
      return undefined;
    }
  }

  /** Mints one API token with the user's own session cookie, then logs that cookie out. */
  private async mintTokenAndLogout(role: OpenTodoRole, cookie: string): Promise<string> {
    const baseUrl = this.cfg.baseUrl;
    const token = await send(tokenRequest(baseUrl, `p3-harness-${role}`, cookie));
    expect(token, 201, `token for ${role}`);
    const secret = parseTokenSecret(token.body);
    expect(await send(logoutRequest(baseUrl, cookie)), 204, `logout of ${role}`);
    return secret;
  }

  async seed(): Promise<SeedResult> {
    const secrets = this.secrets ?? this.secretsFromDisk();
    const baseUrl = this.cfg.baseUrl;
    const statusResult = await send(statusRequest(baseUrl));
    expect(statusResult, 200, "auth status");
    const status = parseStatus(statusResult.body);

    const users = {} as Record<OpenTodoRole, OpenTodoSeedUser>;
    let created = false;

    if (status.setupRequired) {
      created = true;
      const owner = OPENTODO_USERS.owner;
      const ownerReg = await send(
        registerRequest(baseUrl, registerOwnerBody(owner.email, owner.name, secrets.users.owner.password, secrets.setupToken)),
      );
      expect(ownerReg, 201, "owner registration");
      const ownerCookie = ownerReg.cookie;
      if (!ownerCookie) {
        throw new Error("OpenTodo owner registration set no session cookie");
      }
      expect(await send(reauthRequest(baseUrl, secrets.users.owner.password, ownerCookie)), 200, "owner reauth");
      const memberRoles = ["memberA", "memberB"] as const;
      const memberIds = {} as Record<"memberA" | "memberB", { userId: string; cookie: string }>;
      for (const role of memberRoles) {
        const member = OPENTODO_USERS[role];
        const invite = await send(invitationRequest(baseUrl, member.email, ownerCookie));
        expect(invite, 201, `invitation for ${role}`);
        const secret = invitationSecretFromLink(parseInvitationLink(invite.body));
        const reg = await send(
          registerRequest(baseUrl, registerMemberBody(member.email, member.name, secrets.users[role].password, secret)),
        );
        expect(reg, 201, `registration of ${role}`);
        if (!reg.cookie) {
          throw new Error(`OpenTodo registration of ${role} set no session cookie`);
        }
        memberIds[role] = { userId: parseUserId(reg.body), cookie: reg.cookie };
      }
      for (const role of memberRoles) {
        const token = await this.mintTokenAndLogout(role, memberIds[role].cookie);
        users[role] = this.seedUser(role, memberIds[role].userId, secrets.users[role].password, token);
      }
      // The owner's cookie is logged out last, after both invitations exist.
      const ownerToken = await this.mintTokenAndLogout("owner", ownerCookie);
      users.owner = this.seedUser("owner", parseUserId(ownerReg.body), secrets.users.owner.password, ownerToken);
    } else {
      const previous = this.readSeedIfAny();
      if (!previous) {
        throw new Error(
          "OpenTodo already has an owner but no seed file; run OPENTODO_DOWN_VOLUMES=1 node scripts/down.mjs opentodo",
        );
      }
      for (const role of OPENTODO_ROLES) {
        const stored = previous.users[role];
        const me = await send(meRequest(baseUrl, stored.apiToken));
        if (me.status === 200) {
          users[role] = stored;
          continue;
        }
        const login = await send(loginRequest(baseUrl, stored.email, stored.password));
        expect(login, 200, `login of ${role}`);
        if (!login.cookie) {
          throw new Error(`OpenTodo login of ${role} set no session cookie`);
        }
        const token = await this.mintTokenAndLogout(role, login.cookie);
        users[role] = { ...stored, apiToken: token };
      }
    }

    const seed: OpenTodoSeedFile = {
      version: 1,
      product: "opentodo",
      baseUrl,
      publicUrl: this.cfg.publicUrl,
      users,
    };
    this.writePrivate(this.seedFile(), serializeSeed(seed));

    return {
      product: this.id,
      created,
      users: OPENTODO_ROLES.map((role) => ({
        email: OPENTODO_USERS[role].email,
        role: OPENTODO_USERS[role].role,
        notes: "password and API token in seed.json",
      })),
      notes: "Owner created with the setup token; members by owner invitation. Values are in .harness/opentodo/seed.json (not printed).",
    };
  }

  private seedUser(role: OpenTodoRole, userId: string, password: string, apiToken: string): OpenTodoSeedUser {
    const user = OPENTODO_USERS[role];
    return { email: user.email, name: user.name, role: user.role, userId, password, apiToken };
  }

  async authenticate(): Promise<AuthSession> {
    const seed = this.readSeedIfAny();
    if (!seed) {
      throw new Error("OpenTodo seed file is missing or unreadable; run `node scripts/up.mjs opentodo`");
    }
    return {
      product: this.id,
      baseUrl: this.cfg.baseUrl,
      authorizationHeader: `Bearer ${seed.users.owner.apiToken}`,
      raw: { source: "seed-file" },
    };
  }

  async proveAuth(session: AuthSession): Promise<void> {
    const result = await send(meRequest(this.cfg.baseUrl, session.authorizationHeader.replace(/^Bearer /, "")));
    if (result.status !== 200) {
      throw new Error(`OpenTodo proveAuth GET /api/v1/me returned HTTP ${result.status}`);
    }
    if (!isTokenAuth(result.body)) {
      throw new Error("OpenTodo proveAuth: /api/v1/me did not report token authentication");
    }
    console.log("OpenTodo auth probe: /api/v1/me answered through the owner token (HTTP 200)");
  }
}
