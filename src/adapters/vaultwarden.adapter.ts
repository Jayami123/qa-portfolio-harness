import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import type { VaultwardenConfig } from "../config.js";
import { composeDown, composeUp, type ComposeOptions } from "../internal/compose.js";
import { run } from "../internal/run.js";
import { HARNESS_DOCKER_DIR } from "../paths.js";
import type { AuthSession, HealthStatus, SeedResult } from "../types.js";
import { BaseAdapter } from "./base.js";
import { p4WaitBudgetMs } from "./p4-wait.js";
import { ensureTls } from "./synapse-tls.js";
import {
  DEFAULT_PBKDF2_ITERATIONS,
  deriveMasterKey,
  makeRegistrationKeys,
  masterPasswordAuthenticationHash,
  normaliseEmail,
  PBKDF2_KDF_TYPE,
} from "./vaultwarden-crypto.js";
import {
  sharedTlsDir,
  VAULTWARDEN_ACCOUNT_EMAIL,
  VAULTWARDEN_COMPOSE_PROJECT,
  VAULTWARDEN_CONTAINER,
  VAULTWARDEN_DEVICE_ID,
  type VaultwardenSecrets,
  vaultwardenComposeEnv,
  vaultwardenComposeFiles,
  vaultwardenSecretsFromText,
} from "./vaultwarden-env.js";
import {
  aliveRequest,
  loginRequest,
  parseLoginToken,
  parseProfileEmail,
  parseSeed,
  parseVerificationToken,
  profileRequest,
  registerFinishRequest,
  serializeSeed,
  type VaultwardenRequest,
  type VaultwardenSeedFile,
  verificationRequest,
} from "./vaultwarden-seed.js";

const REQUEST_MS = 15_000;
const HEALTH_POLL_MS = 2000;

interface HttpsResult {
  status: number;
  text: string;
}

/** One request over https, trusting only `ca` (never a skipped check). Rejects on a TLS or network error. */
function httpsSend(baseUrl: string, spec: VaultwardenRequest, ca: string): Promise<HttpsResult> {
  return new Promise((resolve, reject) => {
    const request = https.request(
      `${baseUrl}${spec.path}`,
      { method: spec.method, ca, timeout: REQUEST_MS, headers: spec.headers },
      (response) => {
        let text = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => {
          text += chunk;
        });
        response.on("end", () => resolve({ status: response.statusCode ?? 0, text }));
      },
    );
    request.on("timeout", () => request.destroy(new Error("request timed out")));
    request.on("error", reject);
    request.end(spec.body);
  });
}

/**
 * Vaultwarden (Bitwarden-compatible server) for P3 (ADR 0011). Serves https itself with the harness CA, creates one account
 * through the public registration API and writes .harness/vaultwarden/seed.json (0600). No value from either file is printed.
 */
export class VaultwardenAdapter extends BaseAdapter<VaultwardenConfig> {
  readonly id = "vaultwarden" as const;
  private secrets: VaultwardenSecrets | undefined;

  constructor(cfg: VaultwardenConfig) {
    super(cfg);
  }

  private secretsFile(): string {
    return path.join(this.cfg.productRoot, "secrets.json");
  }

  private seedFile(): string {
    return path.join(this.cfg.productRoot, "seed.json");
  }

  private secretsFromDisk(): VaultwardenSecrets {
    const file = this.secretsFile();
    return vaultwardenSecretsFromText(fs.existsSync(file) ? fs.readFileSync(file, "utf8") : undefined);
  }

  private writePrivate(file: string, text: string): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text, { encoding: "utf8", mode: 0o600 });
    fs.chmodSync(file, 0o600);
  }

  private composeOpts(): ComposeOptions {
    return {
      projectName: VAULTWARDEN_COMPOSE_PROJECT,
      files: vaultwardenComposeFiles(),
      cwd: HARNESS_DOCKER_DIR,
      env: vaultwardenComposeEnv(process.env, {
        publicUrl: this.cfg.publicUrl,
        httpsPort: this.cfg.httpsPort,
        tlsDir: sharedTlsDir(),
      }),
    };
  }

  async up(): Promise<void> {
    this.secrets = this.secretsFromDisk();
    this.writePrivate(this.secretsFile(), JSON.stringify(this.secrets));
    // The CA is the Synapse one (ADR 0010): made once and reused, the leaf only when needed.
    await ensureTls(sharedTlsDir());
    await composeUp(this.composeOpts(), { wait: true });
    await this.waitHealthy();
    await this.seed();
    console.log(`Vaultwarden is up: ${this.cfg.baseUrl} (seed file: ${this.seedFile()}, values not printed).`);
  }

  async down(): Promise<void> {
    const opts = this.composeOpts();
    if (process.env.VAULTWARDEN_DOWN_VOLUMES === "1") {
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

  /** One https check with the harness CA. Never a skipped verification. */
  async health(): Promise<HealthStatus> {
    const url = `${this.cfg.baseUrl}/alive`;
    try {
      const ca = fs.readFileSync(path.join(sharedTlsDir(), "ca.crt"), "utf8");
      const result = await httpsSend(this.cfg.baseUrl, aliveRequest(), ca);
      return { ok: result.status === 200, url, statusCode: result.status, checkedAt: new Date().toISOString() };
    } catch (error) {
      return { ok: false, url, error: error instanceof Error ? error.message : String(error), checkedAt: new Date().toISOString() };
    }
  }

  /** Waits for GET /alive over https, trusting only the harness CA. The name of the container is in the failure text. */
  async waitHealthy(timeoutMs?: number): Promise<void> {
    const deadline = Date.now() + (timeoutMs ?? p4WaitBudgetMs());
    const url = `${this.cfg.baseUrl}/alive`;
    let last = "no answer";
    for (;;) {
      const status = await this.health();
      if (status.ok) {
        return;
      }
      last = status.statusCode !== undefined ? `HTTP ${status.statusCode}` : (status.error ?? "no answer");
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for ${url} (${VAULTWARDEN_CONTAINER}): ${last}`);
      }
      await new Promise((resolve) => setTimeout(resolve, HEALTH_POLL_MS));
    }
  }

  private caText(): string {
    return fs.readFileSync(path.join(sharedTlsDir(), "ca.crt"), "utf8");
  }

  private send(spec: VaultwardenRequest): Promise<HttpsResult> {
    return httpsSend(this.cfg.baseUrl, spec, this.caText());
  }

  private readSeedIfAny(): VaultwardenSeedFile | undefined {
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

  /** The password grant. Returns the access token, or undefined when the server refuses the credentials (HTTP 400). */
  private async login(email: string, password: string, iterations: number): Promise<string | undefined> {
    const hash = masterPasswordAuthenticationHash(deriveMasterKey(password, email, iterations), password);
    const result = await this.send(loginRequest(normaliseEmail(email), hash, VAULTWARDEN_DEVICE_ID));
    if (result.status === 200) {
      return parseLoginToken(result.text);
    }
    if (result.status === 400) {
      return undefined;
    }
    throw new Error(`Vaultwarden login returned HTTP ${result.status} (${this.cfg.baseUrl})`);
  }

  /** The account is created through the public registration API; the client crypto is vaultwarden-crypto.ts. */
  private async register(email: string, password: string): Promise<void> {
    const normal = normaliseEmail(email);
    const verification = await this.send(verificationRequest(email));
    if (verification.status !== 200) {
      throw new Error(`Vaultwarden send-verification-email returned HTTP ${verification.status} (${this.cfg.baseUrl})`);
    }
    const token = parseVerificationToken(verification.text);
    const keys = makeRegistrationKeys(password, email, DEFAULT_PBKDF2_ITERATIONS);
    const finish = await this.send(registerFinishRequest(email, token, normal, DEFAULT_PBKDF2_ITERATIONS, keys));
    if (finish.status !== 200) {
      throw new Error(`Vaultwarden register/finish returned HTTP ${finish.status} (${this.cfg.baseUrl})`);
    }
  }

  /**
   * One account. If the stored password already logs in, nothing is registered (a second up changes nothing). Otherwise the
   * account is registered, and a login with the same password proves the keys. Idempotent.
   */
  async seed(): Promise<SeedResult> {
    const secrets = this.secrets ?? this.secretsFromDisk();
    const email = VAULTWARDEN_ACCOUNT_EMAIL;
    let created = false;
    let token = await this.login(email, secrets.masterPassword, DEFAULT_PBKDF2_ITERATIONS);
    if (token === undefined) {
      try {
        await this.register(email, secrets.masterPassword);
      } catch (error) {
        throw new Error(
          `${error instanceof Error ? error.message : "registration failed"}; if the account exists with another password, ` +
            "run VAULTWARDEN_DOWN_VOLUMES=1 node scripts/down.mjs vaultwarden",
        );
      }
      created = true;
      token = await this.login(email, secrets.masterPassword, DEFAULT_PBKDF2_ITERATIONS);
      if (token === undefined) {
        throw new Error(`Vaultwarden registered ${email} but the password login was refused (${this.cfg.baseUrl})`);
      }
    }
    const seed: VaultwardenSeedFile = {
      version: 1,
      product: "vaultwarden",
      baseUrl: this.cfg.baseUrl,
      publicUrl: this.cfg.publicUrl,
      account: {
        email,
        masterPassword: secrets.masterPassword,
        kdf: { type: PBKDF2_KDF_TYPE, iterations: DEFAULT_PBKDF2_ITERATIONS },
      },
      tls: {
        caCertPath: path.resolve(sharedTlsDir(), "ca.crt"),
        publicHttpsUrl: this.cfg.publicUrl,
        httpsPort: this.cfg.httpsPort,
      },
    };
    this.writePrivate(this.seedFile(), serializeSeed(seed));
    return {
      product: this.id,
      created,
      users: [{ email, role: "user", notes: "master password in seed.json; no vault items" }],
      notes: "Registered through the public registration API. Values are in .harness/vaultwarden/seed.json (not printed).",
    };
  }

  /** A real password login on /identity/connect/token with the stored password. The token is not printed. */
  async authenticate(): Promise<AuthSession> {
    const seed = this.readSeedIfAny();
    if (!seed) {
      throw new Error("Vaultwarden seed file is missing or unreadable; run `node scripts/up.mjs vaultwarden`");
    }
    const token = await this.login(seed.account.email, seed.account.masterPassword, seed.account.kdf.iterations);
    if (token === undefined) {
      throw new Error(`Vaultwarden refused the seeded login (${this.cfg.baseUrl})`);
    }
    return {
      product: this.id,
      baseUrl: this.cfg.baseUrl,
      authorizationHeader: `Bearer ${token}`,
      raw: { source: "password-login" },
    };
  }

  async proveAuth(session: AuthSession): Promise<void> {
    const result = await this.send(profileRequest(session.authorizationHeader.replace(/^Bearer /, "")));
    if (result.status !== 200) {
      throw new Error(`Vaultwarden proveAuth GET /api/accounts/profile returned HTTP ${result.status}`);
    }
    if (normaliseEmail(parseProfileEmail(result.text)) !== VAULTWARDEN_ACCOUNT_EMAIL) {
      throw new Error("Vaultwarden proveAuth: the profile is not the seeded account");
    }
    console.log("Vaultwarden auth probe: /api/accounts/profile names the seeded account (HTTP 200)");
  }
}
