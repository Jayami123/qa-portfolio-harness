// Checks the P3 seed files written by `up` (ADR 0009): .harness/synapse/seed.json and .harness/opentodo/seed.json, and
// .harness/vaultwarden/seed.json when it exists (optional: Vaultwarden is not started by every job).
// Verifies the version, the product, the user keys and that every required field is a non-empty string. Prints field
// names only, never a value. Exits 1 on any problem.
//
//   node scripts/p3-seed-check.mjs
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { HARNESS_ROOT } from "./lib.mjs";

const SPEC = {
  synapse: {
    top: ["baseUrl", "publicBaseUrl", "serverName"],
    // Required unless SYNAPSE_TLS=0. publicHttpsUrl, wellKnownHttp and wellKnownHttps are text; httpsPort is a number.
    tls: ["caCertPath", "publicHttpsUrl", "wellKnownHttp", "wellKnownHttps"],
    users: {
      admin: ["userId", "localpart", "password", "accessToken", "deviceId"],
      alice: ["userId", "localpart", "password"],
      bob: ["userId", "localpart", "password"],
    },
  },
  opentodo: {
    top: ["baseUrl", "publicUrl"],
    users: {
      owner: ["email", "name", "role", "userId", "password", "apiToken"],
      memberA: ["email", "name", "role", "userId", "password", "apiToken"],
      memberB: ["email", "name", "role", "userId", "password", "apiToken"],
    },
  },
  vaultwarden: {
    optional: true,
    top: ["baseUrl", "publicUrl"],
    // Always present. The only credential is account.masterPassword; no derived value is written.
    tls: ["caCertPath", "publicHttpsUrl"],
    alwaysTls: true,
    account: ["email", "masterPassword"],
    users: {},
  },
};

const problems = [];
const isText = (value) => typeof value === "string" && value !== "";

for (const [product, spec] of Object.entries(SPEC)) {
  const file = path.join(HARNESS_ROOT, ".harness", product, "seed.json");
  if (!existsSync(file)) {
    if (spec.optional) {
      console.log(`${product}: seed.json not present, skipped`);
      continue;
    }
    problems.push(`${product}: seed.json is missing`);
    continue;
  }
  let seed;
  try {
    seed = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    problems.push(`${product}: seed.json is not valid JSON`);
    continue;
  }
  if (seed.version !== 1) problems.push(`${product}: version is not 1`);
  if (seed.product !== product) problems.push(`${product}: product field is wrong`);
  for (const field of spec.top) {
    if (!isText(seed[field])) problems.push(`${product}: field ${field} is missing or empty`);
  }
  const fields = [...spec.top];
  if (spec.tls && (spec.alwaysTls || process.env.SYNAPSE_TLS !== "0")) {
    const tls = seed.tls;
    if (typeof tls !== "object" || tls === null) {
      problems.push(`${product}: tls object is missing (set SYNAPSE_TLS=0 if the front is off)`);
    } else {
      for (const field of spec.tls) {
        if (!isText(tls[field])) problems.push(`${product}: tls field ${field} is missing or empty`);
      }
      if (!Number.isInteger(tls.httpsPort)) problems.push(`${product}: tls field httpsPort is not an integer`);
      if (isText(tls.caCertPath) && !existsSync(tls.caCertPath)) problems.push(`${product}: tls.caCertPath does not exist`);
      fields.push(...spec.tls.map((field) => `tls.${field}`), "tls.httpsPort");
    }
  }
  if (spec.account) {
    const account = seed.account;
    if (typeof account !== "object" || account === null) {
      problems.push(`${product}: account object is missing`);
    } else {
      for (const field of spec.account) {
        if (!isText(account[field])) problems.push(`${product}: account field ${field} is missing or empty`);
      }
      const kdf = account.kdf;
      if (typeof kdf !== "object" || kdf === null || !Number.isInteger(kdf.type) || !Number.isInteger(kdf.iterations)) {
        problems.push(`${product}: account.kdf is missing type or iterations`);
      }
      fields.push(...spec.account.map((field) => `account.${field}`), "account.kdf.type", "account.kdf.iterations");
    }
  }
  for (const [user, required] of Object.entries(spec.users)) {
    const entry = seed.users?.[user];
    if (typeof entry !== "object" || entry === null) {
      problems.push(`${product}: user ${user} is missing`);
      continue;
    }
    for (const field of required) {
      if (!isText(entry[field])) problems.push(`${product}: user ${user} field ${field} is missing or empty`);
    }
    fields.push(...required.map((field) => `${user}.${field}`));
  }
  console.log(`${product} seed.json fields: ${fields.join(", ")}`);
}

if (problems.length > 0) {
  for (const problem of problems) console.error(`seed check: ${problem}`);
  process.exit(1);
}
console.log("seed check: ok (values not printed)");
