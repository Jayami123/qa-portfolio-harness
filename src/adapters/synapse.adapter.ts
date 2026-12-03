import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import type { SynapseConfig } from "../config.js";
import { composeDown, composeUp, type ComposeOptions } from "../internal/compose.js";
import { run } from "../internal/run.js";
import { HARNESS_DOCKER_DIR } from "../paths.js";
import type { AuthSession, HealthStatus, SeedResult } from "../types.js";
import { pollHealth } from "../wait/health.js";
import { BaseAdapter } from "./base.js";
import { p4WaitBudgetMs } from "./p4-wait.js";
import {
  registerMac,
  renderSynapseOverrides,
  SYNAPSE_COMPOSE_PROJECT,
  SYNAPSE_CONTAINER,
  SYNAPSE_ROLES,
  SYNAPSE_SERVER_NAME,
  SYNAPSE_USERS,
  type SynapseRole,
  type SynapseSecrets,
  synapseComposeEnv,
  synapseComposeFiles,
  synapseComposeProfiles,
  synapseSecretsFromText,
  synapseUserId,
} from "./synapse-env.js";
import {
  devicesRequest,
  type HttpRequestSpec,
  isUserInUse,
  loginRequest,
  logoutRequest,
  nonceRequest,
  parseDevicesTotal,
  parseNonce,
  parseRegistration,
  parseSeed,
  parseWhoamiUserId,
  registerRequest,
  serializeSeed,
  type SynapseSeedFile,
  whoamiRequest,
} from "./synapse-seed.js";
import { ensureTls } from "./synapse-tls.js";
import { renderTlsFrontConfig, renderWellKnownBody } from "./synapse-wellknown.js";

const REQUEST_MS = 15_000;
const HEALTH_POLL_MS = 2000;
const GENERATE_TIMEOUT_MS = 5 * 60 * 1000;

interface HttpResult {
  status: number;
  body: unknown;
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
  return { status: response.status, body };
}

interface HttpsResult {
  status: number;
  text: string;
}

/** One GET over https, trusting only `ca` (never a skipped check). Rejects on a TLS or network error. */
function httpsGet(url: string, ca: string): Promise<HttpsResult> {
  return new Promise((resolve, reject) => {
    const request = https.get(url, { ca, timeout: REQUEST_MS }, (response) => {
      let text = "";
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => {
        text += chunk;
      });
      response.on("end", () => resolve({ status: response.statusCode ?? 0, text }));
    });
    request.on("timeout", () => request.destroy(new Error("request timed out")));
    request.on("error", reject);
  });
}

/**
 * Synapse (Matrix homeserver) for P3 (ADR 0009). Generates the config once into .harness/synapse/data, writes the
 * qa-overrides.yaml on every up, starts the pinned image, then seeds three users through the shared-secret admin API
 * and writes .harness/synapse/seed.json (0600). No value from either file is printed.
 */
export class SynapseAdapter extends BaseAdapter<SynapseConfig> {
  readonly id = "synapse" as const;
  private secrets: SynapseSecrets | undefined;

  constructor(cfg: SynapseConfig) {
    super(cfg);
  }

  private secretsFile(): string {
    return path.join(this.cfg.productRoot, "secrets.json");
  }

  private seedFile(): string {
    return path.join(this.cfg.productRoot, "seed.json");
  }

  private dataDir(): string {
    return path.join(this.cfg.productRoot, "data");
  }

  private secretsFromDisk(): SynapseSecrets {
    const file = this.secretsFile();
    return synapseSecretsFromText(fs.existsSync(file) ? fs.readFileSync(file, "utf8") : undefined);
  }

  private writePrivate(file: string, text: string): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text, { encoding: "utf8", mode: 0o600 });
    fs.chmodSync(file, 0o600);
  }

  private tlsDir(): string {
    return path.join(this.cfg.productRoot, "tls");
  }

  /** `profiles` is the tls profile when the front is on; down always passes it so a front from an earlier up is removed too. */
  private composeOpts(profiles: string[] = synapseComposeProfiles(this.cfg.tlsEnabled)): ComposeOptions {
    return {
      projectName: SYNAPSE_COMPOSE_PROJECT,
      files: synapseComposeFiles(),
      cwd: HARNESS_DOCKER_DIR,
      profiles,
      env: synapseComposeEnv(process.env, {
        uid: process.getuid?.() ?? 1000,
        gid: process.getgid?.() ?? 1000,
        dataDir: this.dataDir(),
        httpsPort: this.cfg.httpsPort,
        tlsDir: this.tlsDir(),
      }),
    };
  }

  async up(): Promise<void> {
    this.secrets = this.secretsFromDisk();
    this.writePrivate(this.secretsFile(), JSON.stringify(this.secrets));
    fs.mkdirSync(this.dataDir(), { recursive: true });
    const opts = this.composeOpts();

    if (!fs.existsSync(path.join(this.dataDir(), "homeserver.yaml"))) {
      await run(
        "docker",
        ["compose", "-p", opts.projectName, ...opts.files.flatMap((f) => ["-f", f]), "--profile", "generate", "run", "--rm", "synapse-generate"],
        { cwd: opts.cwd, env: opts.env, timeoutMs: GENERATE_TIMEOUT_MS },
      );
    }
    // Every up: so a changed SYNAPSE_PUBLIC_BASEURL or a new shared secret takes effect.
    this.writePrivate(
      path.join(this.dataDir(), "qa-overrides.yaml"),
      renderSynapseOverrides(this.secrets.sharedSecret, this.cfg.publicBaseUrl),
    );

    if (this.cfg.tlsEnabled) {
      // The CA is made once and reused; the leaf only when needed. The front's config is written on every up.
      await ensureTls(this.tlsDir());
      this.writePrivate(path.join(this.tlsDir(), "nginx.conf"), renderTlsFrontConfig({ httpsUrl: this.cfg.publicHttpsUrl }));
    }

    await composeUp(opts, { wait: true });
    await this.waitHealthy();
    await this.seed();
    const https = this.cfg.tlsEnabled ? ` and https://127.0.0.1:${this.cfg.httpsPort}` : "";
    console.log(`Synapse is up: ${this.cfg.baseUrl}${https} (seed file: ${this.seedFile()}, values not printed).`);
  }

  async down(): Promise<void> {
    await composeDown(this.composeOpts(["tls"]), ["--remove-orphans"]);
    if (process.env.SYNAPSE_DOWN_VOLUMES === "1") {
      fs.rmSync(this.dataDir(), { recursive: true, force: true });
      fs.rmSync(this.tlsDir(), { recursive: true, force: true });
      fs.rmSync(this.secretsFile(), { force: true });
      fs.rmSync(this.seedFile(), { force: true });
    }
  }

  async health(): Promise<HealthStatus> {
    return pollHealth(`${this.cfg.baseUrl}/health`, { timeoutMs: 0, isOk: (status) => status === 200 });
  }

  async waitHealthy(timeoutMs?: number): Promise<void> {
    const budget = timeoutMs ?? p4WaitBudgetMs();
    const deadline = Date.now() + budget;
    for (const url of [`${this.cfg.baseUrl}/health`, `${this.cfg.baseUrl}/_matrix/client/versions`]) {
      const remaining = Math.max(deadline - Date.now(), 1);
      const result = await pollHealth(url, {
        timeoutMs: remaining,
        intervalMs: HEALTH_POLL_MS,
        isOk: (status) => status === 200,
        container: SYNAPSE_CONTAINER,
      });
      if (!result.ok) {
        throw new Error(
          `Timed out waiting for ${url} to become healthy` +
            (result.statusCode !== undefined ? ` (last HTTP ${result.statusCode})` : "") +
            (result.error ? `: ${result.error}` : ""),
        );
      }
    }
    if (this.cfg.tlsEnabled) {
      await this.waitHttpsHealthy(deadline);
    }
  }

  /** Waits for the front: the well-known has exactly the expected body, and the login flows list m.login.password. Uses the CA only. */
  private async waitHttpsHealthy(deadline: number): Promise<void> {
    const ca = fs.readFileSync(path.join(this.tlsDir(), "ca.crt"), "utf8");
    const origin = `https://127.0.0.1:${this.cfg.httpsPort}`;
    const expectedBody = renderWellKnownBody(this.cfg.publicHttpsUrl);
    let last = "no answer";
    for (;;) {
      try {
        const wellKnown = await httpsGet(`${origin}/.well-known/matrix/client`, ca);
        const login = await httpsGet(`${origin}/_matrix/client/v3/login`, ca);
        if (wellKnown.status === 200 && wellKnown.text === expectedBody && login.status === 200 && login.text.includes("m.login.password")) {
          return;
        }
        last = `well-known HTTP ${wellKnown.status}${wellKnown.text === expectedBody ? "" : " (body differs)"}, login HTTP ${login.status}`;
      } catch (error) {
        last = error instanceof Error ? error.message : String(error);
      }
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for ${origin} (the https front): ${last}`);
      }
      await new Promise((resolve) => setTimeout(resolve, HEALTH_POLL_MS));
    }
  }

  private readSeedIfAny(): SynapseSeedFile | undefined {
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

  private async register(role: SynapseRole, secrets: SynapseSecrets) {
    const user = SYNAPSE_USERS[role];
    const password = secrets.users[role].password;
    const nonce = await send(nonceRequest(this.cfg.baseUrl));
    if (nonce.status !== 200) {
      throw new Error(`Synapse register nonce returned HTTP ${nonce.status}`);
    }
    const mac = registerMac(secrets.sharedSecret, parseNonce(nonce.body), user.localpart, password, user.admin);
    const result = await send(
      registerRequest(this.cfg.baseUrl, { nonce: parseNonce(nonce.body), username: user.localpart, password, admin: user.admin, mac }),
    );
    if (result.status === 200) {
      return parseRegistration(result.body);
    }
    if (isUserInUse(result.status, result.body)) {
      return undefined;
    }
    throw new Error(`Synapse register ${user.localpart} returned HTTP ${result.status}`);
  }

  private async deviceTotal(adminToken: string, userId: string): Promise<number> {
    const result = await send(devicesRequest(this.cfg.baseUrl, adminToken, userId));
    if (result.status !== 200) {
      throw new Error(`Synapse devices of ${userId} returned HTTP ${result.status}`);
    }
    return parseDevicesTotal(result.body);
  }

  /** Registers admin, alice and bob. Plain users are logged out at once so they own zero devices. Idempotent. */
  async seed(): Promise<SeedResult> {
    const secrets = this.secrets ?? this.secretsFromDisk();
    const previous = this.readSeedIfAny();
    const baseUrl = this.cfg.baseUrl;

    const adminReg = await this.register("admin", secrets);
    let adminToken: string;
    let adminDevice: string;
    if (adminReg) {
      adminToken = adminReg.accessToken;
      adminDevice = adminReg.deviceId;
    } else {
      // The admin exists from an earlier run: reuse the stored token if it still works, else log in with the stored password.
      adminToken = previous?.users.admin.accessToken ?? "";
      adminDevice = previous?.users.admin.deviceId ?? "";
      const valid = adminToken !== "" && (await send(whoamiRequest(baseUrl, adminToken))).status === 200;
      if (!valid) {
        const login = await send(loginRequest(baseUrl, SYNAPSE_USERS.admin.localpart, secrets.users.admin.password));
        if (login.status !== 200) {
          throw new Error(
            `Synapse admin exists but login returned HTTP ${login.status}; run SYNAPSE_DOWN_VOLUMES=1 node scripts/down.mjs synapse`,
          );
        }
        const fresh = parseRegistration(login.body);
        adminToken = fresh.accessToken;
        adminDevice = fresh.deviceId;
      }
    }

    for (const role of ["alice", "bob"] as const) {
      const reg = await this.register(role, secrets);
      if (!reg) {
        continue; // exists from an earlier run: do not re-register, do not assert devices
      }
      const out = await send(logoutRequest(baseUrl, reg.accessToken));
      if (out.status !== 200) {
        throw new Error(`Synapse logout of ${SYNAPSE_USERS[role].localpart} returned HTTP ${out.status}`);
      }
      const total = await this.deviceTotal(adminToken, synapseUserId(role));
      if (total !== 0) {
        throw new Error(`Synapse ${SYNAPSE_USERS[role].localpart} has ${total} devices after logout, expected 0`);
      }
    }

    const seed: SynapseSeedFile = {
      version: 1,
      product: "synapse",
      baseUrl,
      publicBaseUrl: this.cfg.publicBaseUrl,
      serverName: SYNAPSE_SERVER_NAME,
      users: {
        admin: {
          userId: synapseUserId("admin"),
          localpart: SYNAPSE_USERS.admin.localpart,
          password: secrets.users.admin.password,
          accessToken: adminToken,
          deviceId: adminDevice,
        },
        alice: { userId: synapseUserId("alice"), localpart: SYNAPSE_USERS.alice.localpart, password: secrets.users.alice.password },
        bob: { userId: synapseUserId("bob"), localpart: SYNAPSE_USERS.bob.localpart, password: secrets.users.bob.password },
      },
      ...(this.cfg.tlsEnabled
        ? {
            tls: {
              caCertPath: path.resolve(this.tlsDir(), "ca.crt"),
              publicHttpsUrl: this.cfg.publicHttpsUrl,
              httpsPort: this.cfg.httpsPort,
              wellKnownHttp: `${this.cfg.publicBaseUrl}/.well-known/matrix/client`,
              wellKnownHttps: `${this.cfg.publicHttpsUrl}/.well-known/matrix/client`,
            },
          }
        : {}),
    };
    this.writePrivate(this.seedFile(), serializeSeed(seed));

    return {
      product: this.id,
      created: adminReg !== undefined,
      users: SYNAPSE_ROLES.map((role) => ({
        email: synapseUserId(role),
        role: SYNAPSE_USERS[role].admin ? "admin" : "user",
        notes: role === "admin" ? "server admin; token and password in seed.json" : "plain user with zero devices; password in seed.json",
      })),
      notes: "Registered through the shared-secret admin API. Values are in .harness/synapse/seed.json (not printed).",
    };
  }

  async authenticate(): Promise<AuthSession> {
    const seed = this.readSeedIfAny();
    if (!seed) {
      throw new Error("Synapse seed file is missing or unreadable; run `node scripts/up.mjs synapse`");
    }
    return {
      product: this.id,
      baseUrl: this.cfg.baseUrl,
      authorizationHeader: `Bearer ${seed.users.admin.accessToken}`,
      raw: { source: "seed-file" },
    };
  }

  async proveAuth(session: AuthSession): Promise<void> {
    const spec = whoamiRequest(this.cfg.baseUrl, session.authorizationHeader.replace(/^Bearer /, ""));
    const result = await send(spec);
    if (result.status !== 200) {
      throw new Error(`Synapse proveAuth whoami returned HTTP ${result.status}`);
    }
    if (parseWhoamiUserId(result.body) !== synapseUserId("admin")) {
      throw new Error(`Synapse proveAuth: expected ${synapseUserId("admin")}, got a different user`);
    }
    console.log("Synapse auth probe: whoami names the seeded admin (HTTP 200)");
  }
}
