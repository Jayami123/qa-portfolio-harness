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
  sharedTlsDir,
  VAULTWARDEN_COMPOSE_PROJECT,
  VAULTWARDEN_CONTAINER,
  type VaultwardenSecrets,
  vaultwardenComposeEnv,
  vaultwardenComposeFiles,
  vaultwardenSecretsFromText,
} from "./vaultwarden-env.js";

const REQUEST_MS = 15_000;
const HEALTH_POLL_MS = 2000;

/** One GET over https, trusting only `ca` (never a skipped check). Rejects on a TLS or network error. */
function httpsGet(url: string, ca: string): Promise<{ status: number; text: string }> {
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
      const result = await httpsGet(url, ca);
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

  async seed(): Promise<SeedResult> {
    return { product: this.id, created: false, users: [], notes: "Skeleton: no account is created yet." };
  }

  async authenticate(): Promise<AuthSession> {
    throw new Error("Vaultwarden authenticate is not implemented yet");
  }
}
