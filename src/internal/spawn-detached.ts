import { execSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { platform } from "node:os";

export function resolveYarn(): string {
  if (platform() !== "win32") {
    return "yarn";
  }
  const sibling = path.join(path.dirname(process.execPath), "yarn.cmd");
  if (fs.existsSync(sibling)) {
    return sibling;
  }
  return "yarn.cmd";
}

/** npm on Windows is a `.cmd` shim; resolveSpawnTarget runs its JS entry with node (no shell). */
export function resolveNpm(): string {
  return platform() === "win32" ? "npm.cmd" : "npm";
}

/** pnpm on Windows is a `.cmd` shim. The DTC starter pins pnpm via packageManager. */
export function resolvePnpm(): string {
  return platform() === "win32" ? "pnpm.cmd" : "pnpm";
}

/** What to spawn: the command, its arguments, and whether a shell is still needed. */
export interface SpawnTarget {
  command: string;
  args: string[];
  shell: boolean;
}

/** Injected for tests; defaults read the real machine. */
export interface SpawnTargetDeps {
  platform: NodeJS.Platform;
  pathEnv: string;
  existsSync: (file: string) => boolean;
  readFileSync: (file: string) => string;
}

const defaultSpawnTargetDeps = (): SpawnTargetDeps => ({
  platform: platform(),
  pathEnv: process.env.PATH ?? process.env.Path ?? "",
  existsSync: (file) => fs.existsSync(file),
  readFileSync: (file) => fs.readFileSync(file, "utf8"),
});

// Node's own npm.cmd names its entry in NPM_CLI_JS (it also sets NPM_PREFIX_JS first, which is not the entry).
const NPM_CLI_JS_ENTRY = /SET "NPM_CLI_JS=%~dp0\\([^"%\r\n]+?\.(?:cjs|mjs|js))"/i;
// cmd-shim (npm -g, corepack) and Yarn's own yarn.cmd end with the line that runs the entry: "%dp0%\...\x.js" %* (or %~dp0\).
const SHIM_EXEC_ENTRY = /"%~?dp0%?\\([^"%\r\n]+?\.(?:cjs|mjs|js))"\s+%\*/i;

/**
 * Node DEP0190: never pass an argument array together with shell:true. On Windows a `.cmd`/`.bat` shim cannot run
 * without a shell, so run the node script the shim would run, with the same node the shim would pick (node.exe next to
 * the shim, else `node` from PATH). Any other command (docker, git, openssl, node.exe) runs directly: libuv finds `.exe`
 * on PATH. When a shim cannot be read, keep the old shell form so the command still runs.
 * For Node's npm.cmd the bundled npm-cli.js is used; an npm installed globally over it (NPM_PREFIX_NPM_CLI_JS) is not followed.
 */
export function resolveSpawnTarget(
  command: string,
  args: string[],
  deps: SpawnTargetDeps = defaultSpawnTargetDeps(),
): SpawnTarget {
  if (deps.platform !== "win32" || !/\.(cmd|bat)$/i.test(command)) {
    return { command, args, shell: false };
  }
  const win = path.win32;
  const shim = win.isAbsolute(command)
    ? (deps.existsSync(command) ? command : undefined)
    : deps.pathEnv
        .split(";")
        .filter((dir) => dir.length > 0)
        .map((dir) => win.join(dir, command))
        .find((file) => deps.existsSync(file));
  if (shim === undefined) {
    return { command, args, shell: true };
  }
  let text: string;
  try {
    text = deps.readFileSync(shim);
  } catch {
    return { command, args, shell: true };
  }
  const match = NPM_CLI_JS_ENTRY.exec(text) ?? SHIM_EXEC_ENTRY.exec(text);
  if (match?.[1] === undefined) {
    return { command, args, shell: true };
  }
  const dir = win.dirname(shim);
  const entry = win.join(dir, match[1]);
  if (!deps.existsSync(entry)) {
    return { command, args, shell: true };
  }
  const localNode = win.join(dir, "node.exe");
  const node = deps.existsSync(localNode) ? localNode : "node";
  return { command: node, args: [entry, ...args], shell: false };
}

/** Keep the returned process referenced so Windows does not GC/kill it mid-smoke. */
export function spawnLogged(
  command: string,
  args: string[],
  options: { cwd: string; logFile: string; env?: NodeJS.ProcessEnv; detached?: boolean; shell?: boolean },
): ReturnType<typeof spawn> {
  fs.mkdirSync(path.dirname(options.logFile), { recursive: true });
  fs.appendFileSync(
    options.logFile,
    `\n--- spawn ${new Date().toISOString()} ${command} ${args.join(" ")} ---\n`,
  );
  const out = fs.openSync(options.logFile, "a");
  const err = fs.openSync(options.logFile, "a");
  const detached = options.detached === true;
  // shell:true is honoured as asked. Otherwise a Windows `.cmd` shim runs as node + its JS entry (no shell, DEP0190), so
  // the recorded pid is a node process, an ancestor of the listener; node.exe callers pass shell:false and are unchanged.
  const target =
    options.shell === true ? { command, args, shell: true } : resolveSpawnTarget(command, args);
  return spawn(target.command, target.args, {
    cwd: options.cwd,
    env: { ...process.env, ...options.env },
    shell: target.shell,
    stdio: ["ignore", out, err],
    windowsHide: true,
    ...(detached ? { detached: true } : {}),
  });
}

export function spawnDetached(
  command: string,
  args: string[],
  options: { cwd: string; logFile: string },
): number {
  fs.mkdirSync(path.dirname(options.logFile), { recursive: true });
  fs.appendFileSync(
    options.logFile,
    `\n--- spawn ${new Date().toISOString()} ${command} ${args.join(" ")} ---\n`,
  );

  if (platform() === "win32") {
    const launcher = path.join(path.dirname(options.logFile), "start-web.cmd");
    const yarnDir = path.dirname(command);
    const quotedArgs = args.map((arg) => `"${arg}"`).join(" ");
    const script = [
      "@echo off",
      `set "PATH=${yarnDir};%PATH%"`,
      `cd /d "${options.cwd}"`,
      `echo launch %DATE% %TIME%>> "${options.logFile}"`,
      `call "${command}" ${quotedArgs} >> "${options.logFile}" 2>&1`,
      `echo exit %ERRORLEVEL% %DATE% %TIME%>> "${options.logFile}"`,
    ].join("\r\n");
    fs.writeFileSync(launcher, script, "utf8");
    const child = spawn(process.env.ComSpec ?? "cmd.exe", ["/c", launcher], {
      cwd: options.cwd,
      env: process.env,
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    child.unref();
    if (child.pid === undefined) {
      throw new Error(`Failed to spawn ${command} ${args.join(" ")}`);
    }
    return child.pid;
  }

  const out = fs.openSync(options.logFile, "a");
  const err = fs.openSync(options.logFile, "a");
  const child = spawn(command, args, {
    cwd: options.cwd,
    env: process.env,
    detached: true,
    stdio: ["ignore", out, err],
  });
  child.unref();
  if (child.pid === undefined) {
    throw new Error(`Failed to spawn ${command} ${args.join(" ")}`);
  }
  return child.pid;
}

export function isPidRunning(pid: number): boolean {
  if (!Number.isFinite(pid) || pid <= 0) {
    return false;
  }
  if (platform() === "win32") {
    try {
      const out = execSync(`tasklist /FI "PID eq ${pid}" /NH`, {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
      return out.includes(String(pid)) && !/no tasks/i.test(out);
    } catch {
      return false;
    }
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
