// Checks the P3 seed files written by `up` (ADR 0009): .harness/synapse/seed.json and .harness/opentodo/seed.json.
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
};

const problems = [];
const isText = (value) => typeof value === "string" && value !== "";

for (const [product, spec] of Object.entries(SPEC)) {
  const file = path.join(HARNESS_ROOT, ".harness", product, "seed.json");
  if (!existsSync(file)) {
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
