import fs from "node:fs";
import path from "node:path";
import { runCapture } from "../internal/run.js";

/** The names and addresses the leaf certificate is valid for. 10.0.2.2 is the Android emulator's alias for the host. */
export const SYNAPSE_TLS_SANS: readonly string[] = ["DNS:localhost", "IP:10.0.2.2", "IP:127.0.0.1"];

export const SYNAPSE_CA_COMMON_NAME = "qa-portfolio-harness local CA";
export const SYNAPSE_LEAF_COMMON_NAME = "qa-portfolio-harness synapse";
export const CA_VALID_DAYS = 3650;
export const LEAF_VALID_DAYS = 365;
/** A leaf with fewer days left than this is made again on the next up. */
export const LEAF_RENEW_BEFORE_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/** openssl config files, not `-subj`: Git Bash on Windows rewrites a leading-slash argument into a path. */
export function renderCaConfig(): string {
  return `[req]
distinguished_name = dn
x509_extensions = v3_ca
prompt = no
[dn]
CN = ${SYNAPSE_CA_COMMON_NAME}
[v3_ca]
basicConstraints = critical,CA:TRUE,pathlen:0
keyUsage = critical,keyCertSign,cRLSign
subjectKeyIdentifier = hash
`;
}

export function renderLeafConfig(): string {
  return `[req]
distinguished_name = dn
prompt = no
[dn]
CN = ${SYNAPSE_LEAF_COMMON_NAME}
`;
}

export function renderLeafExtFile(sans: readonly string[] = SYNAPSE_TLS_SANS): string {
  return `basicConstraints = CA:FALSE
keyUsage = critical,digitalSignature,keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = ${sans.join(",")}
`;
}

export interface OpenSslCommand {
  command: "openssl";
  args: string[];
}

/** Argument arrays, never shell strings. Every one runs with the tls directory as its working directory. */
export function buildOpenSslCommands(): Record<
  "createCa" | "createLeafRequest" | "signLeaf" | "verifyLeaf" | "readSans" | "readLeafEnd",
  OpenSslCommand
> {
  const openssl = (...args: string[]): OpenSslCommand => ({ command: "openssl", args });
  return {
    createCa: openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "ca.key", "-out", "ca.crt", "-days", String(CA_VALID_DAYS), "-config", "ca.cnf"),
    createLeafRequest: openssl("req", "-new", "-newkey", "rsa:2048", "-nodes", "-keyout", "leaf.key", "-out", "leaf.csr", "-config", "leaf.cnf"),
    signLeaf: openssl("x509", "-req", "-in", "leaf.csr", "-CA", "ca.crt", "-CAkey", "ca.key", "-CAcreateserial", "-out", "leaf.crt", "-days", String(LEAF_VALID_DAYS), "-extfile", "leaf.ext"),
    verifyLeaf: openssl("verify", "-CAfile", "ca.crt", "leaf.crt"),
    readSans: openssl("x509", "-in", "leaf.crt", "-noout", "-ext", "subjectAltName"),
    readLeafEnd: openssl("x509", "-in", "leaf.crt", "-noout", "-enddate"),
  };
}

/**
 * Reads `openssl x509 -noout -ext subjectAltName` output into a sorted list in the config-file spelling
 * (`DNS:x`, `IP:y`). openssl prints "IP Address:" where the config file says "IP:".
 */
export function parseSanLine(output: string): string[] {
  const sans: string[] = [];
  for (const line of output.split(/\r?\n/)) {
    if (/Subject Alternative Name/i.test(line) || line.trim() === "") {
      continue;
    }
    for (const part of line.split(",")) {
      const entry = part.trim().replace(/^IP Address:/, "IP:");
      if (/^(DNS|IP|email|URI):/.test(entry)) {
        sans.push(entry);
      }
    }
  }
  return sans.sort();
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** `notAfter=Dec  3 19:00:00 2027 GMT` (openssl -enddate) to a Date. Throws on any other shape. */
export function parseNotAfter(output: string): Date {
  const match = /notAfter=\s*([A-Z][a-z]{2})\s+(\d{1,2})\s+(\d{2}):(\d{2}):(\d{2})\s+(\d{4})\s+GMT/.exec(output);
  const month = match ? MONTHS.indexOf(match[1] ?? "") : -1;
  if (!match || month < 0) {
    throw new Error("openssl -enddate: unexpected output");
  }
  return new Date(Date.UTC(Number(match[6]), month, Number(match[2]), Number(match[3]), Number(match[4]), Number(match[5])));
}

/** True when under LEAF_RENEW_BEFORE_DAYS remain, or the certificate's SAN set is not the wanted one (order is ignored). */
export function leafNeedsRegeneration(opts: {
  notAfter: Date;
  sans: readonly string[];
  now: Date;
  wantedSans?: readonly string[];
}): boolean {
  const wanted = [...(opts.wantedSans ?? SYNAPSE_TLS_SANS)].sort();
  const have = [...opts.sans].sort();
  if (wanted.length !== have.length || wanted.some((san, index) => san !== have[index])) {
    return true;
  }
  return opts.notAfter.getTime() - opts.now.getTime() < LEAF_RENEW_BEFORE_DAYS * DAY_MS;
}

export interface TlsDeps {
  /** Runs one command in `cwd` and returns its stdout. Rejects on a non-zero exit. */
  run: (command: string, args: string[], cwd: string) => Promise<string>;
  now: () => Date;
}

export const realTlsDeps: TlsDeps = {
  run: async (command, args, cwd) => (await runCapture(command, args, { cwd })).stdout,
  now: () => new Date(),
};

export interface TlsFiles {
  caCertPath: string;
  leafCertPath: string;
  leafKeyPath: string;
  createdCa: boolean;
  regeneratedLeaf: boolean;
}

function missingOpenSsl(error: unknown): Error {
  const code = (error as { code?: string } | undefined)?.code;
  if (code === "ENOENT") {
    return new Error("openssl was not found on PATH; the Synapse HTTPS front needs it to make a local CA (or set SYNAPSE_TLS=0)");
  }
  return error instanceof Error ? error : new Error(String(error));
}

/**
 * Makes the local CA once and the leaf when needed. The CA is reused for as long as ca.crt and ca.key both exist, so a second
 * `up` does not change it. The leaf is made again when it is missing, does not verify against the CA, expires in under 30 days,
 * or has other SANs. Key files are chmod 0600 where the filesystem supports it. No key text is read, returned or logged.
 */
export async function ensureTls(dir: string, deps: TlsDeps = realTlsDeps): Promise<TlsFiles> {
  fs.mkdirSync(dir, { recursive: true });
  const file = (name: string): string => path.join(dir, name);
  const commands = buildOpenSslCommands();
  const exec = async (cmd: OpenSslCommand): Promise<string> => {
    try {
      return await deps.run(cmd.command, cmd.args, dir);
    } catch (error) {
      throw missingOpenSsl(error);
    }
  };

  const hadCa = fs.existsSync(file("ca.crt")) && fs.existsSync(file("ca.key"));
  fs.writeFileSync(file("ca.cnf"), renderCaConfig(), "utf8");
  fs.writeFileSync(file("leaf.cnf"), renderLeafConfig(), "utf8");
  fs.writeFileSync(file("leaf.ext"), renderLeafExtFile(), "utf8");

  if (!hadCa) {
    await exec(commands.createCa);
    fs.chmodSync(file("ca.key"), 0o600);
  }

  let regenerate = !hadCa || !fs.existsSync(file("leaf.crt")) || !fs.existsSync(file("leaf.key"));
  if (!regenerate) {
    try {
      await exec(commands.verifyLeaf);
      const notAfter = parseNotAfter(await exec(commands.readLeafEnd));
      const sans = parseSanLine(await exec(commands.readSans));
      regenerate = leafNeedsRegeneration({ notAfter, sans, now: deps.now() });
    } catch {
      regenerate = true; // does not verify against this CA, or is unreadable: make it again
    }
  }
  if (regenerate) {
    await exec(commands.createLeafRequest);
    await exec(commands.signLeaf);
    fs.chmodSync(file("leaf.key"), 0o600);
    fs.rmSync(file("leaf.csr"), { force: true });
    fs.rmSync(file("ca.srl"), { force: true });
  }

  return {
    caCertPath: file("ca.crt"),
    leafCertPath: file("leaf.crt"),
    leafKeyPath: file("leaf.key"),
    createdCa: !hadCa,
    regeneratedLeaf: regenerate,
  };
}
