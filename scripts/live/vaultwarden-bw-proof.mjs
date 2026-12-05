// Proves the seeded Vaultwarden account with the official Bitwarden CLI (ADR 0011): bw logs in, unlocks, syncs, creates a
// secure note and reads it back, then logs out. Host side only. It needs `npm run up -- vaultwarden` first.
//
//   node scripts/live/vaultwarden-bw-proof.mjs
//
// The CLI is run through npx at an exact version and is never a dependency of this repository (licence: GPL-3.0 by default
// at tag cli-v2026.11.1, see docs/plans/2026-12-06-harness-vaultwarden.md). The master password is read from the seed file and
// handed to bw through an environment variable (never argv). Only statuses, exit codes and lengths are printed.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { HARNESS_ROOT } from "../lib.mjs";

const BW_PACKAGE = "@bitwarden/cli@2026.11.1";
const NOTE_NAME = "harness-proof-note";
const TIMEOUT_MS = 180_000;

const seedFile = path.join(HARNESS_ROOT, ".harness", "vaultwarden", "seed.json");
let seed;
try {
  seed = JSON.parse(readFileSync(seedFile, "utf8"));
} catch {
  console.error("bw proof: .harness/vaultwarden/seed.json is missing or unreadable; run `npm run up -- vaultwarden`");
  process.exit(2);
}
const { baseUrl } = seed;
const { email, masterPassword } = seed.account ?? {};
const caCertPath = seed.tls?.caCertPath;
if (!baseUrl || !email || !masterPassword || !caCertPath) {
  console.error("bw proof: the seed file lacks baseUrl, account or tls.caCertPath");
  process.exit(2);
}

const appData = mkdtempSync(path.join(tmpdir(), "vw-bw-"));
const env = { ...process.env, NODE_EXTRA_CA_CERTS: caCertPath, BITWARDENCLI_APPDATA_DIR: appData, BW_PROOF_PASSWORD: masterPassword, BW_NOINTERACTION: "true" };
delete env.BW_SESSION;
// bw's HTTP client sends loopback traffic to a configured proxy and fails with ECONNRESET; the server is on 127.0.0.1.
for (const key of Object.keys(env)) {
  if (/^(https?|all|no)_proxy$/i.test(key)) delete env[key];
}

let failed = false;
function bw(label, args, extraEnv = {}) {
  const result = spawnSync("npx", ["--yes", "--package", BW_PACKAGE, "--", "bw", ...args], {
    env: { ...env, ...extraEnv },
    encoding: "utf8",
    timeout: TIMEOUT_MS,
    shell: process.platform === "win32",
  });
  const ok = result.status === 0;
  if (!ok) failed = true;
  // stderr is printed with the password removed (bw does not echo it, this is belt and braces); stdout is never printed.
  const message = ok ? "" : ` ${String(result.stderr ?? "").replaceAll(masterPassword, "[redacted]").trim().split("\n")[0]?.slice(0, 160)}`;
  console.log(`bw ${label}: exit ${result.status} (stdout ${String(result.stdout ?? "").length} chars)${message}`);
  return result;
}

const version = spawnSync("npx", ["--yes", "--package", BW_PACKAGE, "--", "bw", "--version"], { env, encoding: "utf8", timeout: TIMEOUT_MS, shell: process.platform === "win32" });
console.log(`bw version: ${String(version.stdout ?? "").trim() || "unknown"} (pinned ${BW_PACKAGE})`);

try {
  bw("config server", ["config", "server", baseUrl]);
  const login = bw("login", ["login", email, "--passwordenv", "BW_PROOF_PASSWORD", "--raw"]);
  const unlock = bw("unlock", ["unlock", "--passwordenv", "BW_PROOF_PASSWORD", "--raw"], { BW_SESSION: String(login.stdout ?? "").trim() });
  const session = { BW_SESSION: String(unlock.stdout ?? "").trim() };
  bw("sync", ["sync"], session);
  const note = { organizationId: null, collectionIds: null, folderId: null, type: 2, name: NOTE_NAME, notes: "p3 harness proof", favorite: false, fields: [], secureNote: { type: 0 }, reprompt: 0 };
  const created = bw("create item", ["create", "item", Buffer.from(JSON.stringify(note)).toString("base64")], session);
  let id;
  try {
    id = JSON.parse(String(created.stdout)).id;
  } catch {
    failed = true;
  }
  if (id) {
    const got = bw("get item", ["get", "item", id], session);
    let name;
    try {
      name = JSON.parse(String(got.stdout)).name;
    } catch {
      name = undefined;
    }
    const same = name === NOTE_NAME;
    if (!same) failed = true;
    console.log(`bw item name round trip: ${same ? "same" : "different"}`);
    bw("delete item", ["delete", "item", id, "--permanent"], session);
  } else {
    console.log("bw get item: skipped (no item id)");
  }
  bw("logout", ["logout"], session);
} finally {
  rmSync(appData, { recursive: true, force: true });
}

console.log(failed ? "bw proof: FAILED" : "bw proof: ok (login, unlock, sync, create, get, delete, logout)");
process.exit(failed ? 1 : 0);
