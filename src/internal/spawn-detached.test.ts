import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveSpawnTarget, type SpawnTargetDeps } from "./spawn-detached.js";

const PATH_ENV = "C:\\Tools;C:\\Program Files\\nodejs";
const NPM_ENTRY = "C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js";
const NODE_EXE = "C:\\Program Files\\nodejs\\node.exe";

function winDeps(files: Map<string, string>, pathEnv = PATH_ENV): SpawnTargetDeps {
  return {
    platform: "win32",
    pathEnv,
    existsSync: (file) => files.has(file),
    readFileSync: (file) => {
      const text = files.get(file);
      if (text === undefined) throw new Error("ENOENT");
      return text;
    },
  };
}

// Node's own npm.cmd: the JS entry is set through NPM_CLI_JS.
const NPM_CMD_TEXT = [
  'SET "NODE_EXE=%~dp0\\node.exe"',
  'IF NOT EXIST "%NODE_EXE%" (',
  '  SET "NODE_EXE=node"',
  ")",
  "",
  'SET "NPM_PREFIX_JS=%~dp0\\node_modules\\npm\\bin\\npm-prefix.js"',
  'SET "NPM_CLI_JS=%~dp0\\node_modules\\npm\\bin\\npm-cli.js"',
  'FOR /F "delims=" %%F IN (\'CALL "%NODE_EXE%" "%NPM_PREFIX_JS%"\') DO (',
  '  SET "NPM_PREFIX_NPM_CLI_JS=%%F\\node_modules\\npm\\bin\\npm-cli.js"',
  ")",
  'IF EXIST "%NPM_PREFIX_NPM_CLI_JS%" (',
  '  SET "NPM_CLI_JS=%NPM_PREFIX_NPM_CLI_JS%"',
  ")",
  "",
  '"%NODE_EXE%" "%NPM_CLI_JS%" %*',
].join("\r\n");

// cmd-shim style pnpm.cmd: the JS entry is written as "%dp0%\...".
const PNPM_CMD_TEXT = '@ECHO off\r\n"%_prog%"  "%dp0%\\node_modules\\pnpm\\bin\\pnpm.cjs" %*\r\n';

const YARN_CMD_TEXT = '@ECHO off\r\n"%_prog%"  "%dp0%\\node_modules\\yarn\\bin\\yarn.js" %*\r\n';

describe("resolveSpawnTarget", () => {
  it("returns the command unchanged with shell false off Windows", () => {
    const linuxDeps: SpawnTargetDeps = {
      platform: "linux",
      pathEnv: "",
      existsSync: () => false,
      readFileSync: () => "",
    };
    assert.deepEqual(resolveSpawnTarget("npm", ["ci"], linuxDeps), {
      command: "npm",
      args: ["ci"],
      shell: false,
    });
  });

  it("runs bare docker and a full node.exe path directly with shell false on Windows", () => {
    const files = new Map<string, string>();
    assert.deepEqual(resolveSpawnTarget("docker", ["ps", "-a"], winDeps(files)), {
      command: "docker",
      args: ["ps", "-a"],
      shell: false,
    });
    assert.deepEqual(resolveSpawnTarget(NODE_EXE, ["-v"], winDeps(files)), {
      command: NODE_EXE,
      args: ["-v"],
      shell: false,
    });
  });

  it("runs npm.cmd found on PATH as node plus Node's npm-cli.js entry", () => {
    const files = new Map<string, string>([
      ["C:\\Program Files\\nodejs\\npm.cmd", NPM_CMD_TEXT],
      [NPM_ENTRY, "// npm"],
      [NODE_EXE, "binary"],
    ]);
    assert.deepEqual(resolveSpawnTarget("npm.cmd", ["run", "start"], winDeps(files)), {
      command: NODE_EXE,
      args: [NPM_ENTRY, "run", "start"],
      shell: false,
    });
  });

  it("falls back to node from PATH when no node.exe sits next to a cmd-shim pnpm", () => {
    const pnpmEntry = "C:\\Tools\\node_modules\\pnpm\\bin\\pnpm.cjs";
    const files = new Map<string, string>([
      ["C:\\Tools\\pnpm.cmd", PNPM_CMD_TEXT],
      [pnpmEntry, "// pnpm"],
    ]);
    assert.deepEqual(resolveSpawnTarget("pnpm.cmd", ["--version"], winDeps(files)), {
      command: "node",
      args: [pnpmEntry, "--version"],
      shell: false,
    });
  });

  it("runs an absolute yarn.cmd as the node.exe next to it plus yarn.js", () => {
    const yarnCmd = "C:\\Program Files\\nodejs\\yarn.cmd";
    const yarnEntry = "C:\\Program Files\\nodejs\\node_modules\\yarn\\bin\\yarn.js";
    const files = new Map<string, string>([
      [yarnCmd, YARN_CMD_TEXT],
      [yarnEntry, "// yarn"],
      [NODE_EXE, "binary"],
    ]);
    assert.deepEqual(resolveSpawnTarget(yarnCmd, ["install"], winDeps(files)), {
      command: NODE_EXE,
      args: [yarnEntry, "install"],
      shell: false,
    });
  });

  it("passes arguments with spaces, &, %, ^ and quotes through unchanged as separate items", () => {
    const files = new Map<string, string>([
      ["C:\\Program Files\\nodejs\\npm.cmd", NPM_CMD_TEXT],
      [NPM_ENTRY, "// npm"],
      [NODE_EXE, "binary"],
    ]);
    const args = ["a b", "x&y", "50%", "c^d", 'q"r'];
    const target = resolveSpawnTarget("npm.cmd", args, winDeps(files));
    assert.equal(target.shell, false);
    assert.deepEqual(target.args, [NPM_ENTRY, ...args]);
  });

  it("keeps the shell form when the shim is not on PATH", () => {
    const files = new Map<string, string>();
    assert.deepEqual(resolveSpawnTarget("missing.cmd", ["a"], winDeps(files)), {
      command: "missing.cmd",
      args: ["a"],
      shell: true,
    });
  });

  it("keeps the shell form when the shim text names no JS entry", () => {
    const files = new Map<string, string>([["C:\\Tools\\weird.cmd", "@echo off\r\necho hi\r\n"]]);
    assert.deepEqual(resolveSpawnTarget("weird.cmd", ["a"], winDeps(files)), {
      command: "weird.cmd",
      args: ["a"],
      shell: true,
    });
  });

  it("keeps the shell form when the JS entry file is missing", () => {
    const files = new Map<string, string>([["C:\\Tools\\pnpm.cmd", PNPM_CMD_TEXT]]);
    assert.deepEqual(resolveSpawnTarget("pnpm.cmd", ["--version"], winDeps(files)), {
      command: "pnpm.cmd",
      args: ["--version"],
      shell: true,
    });
  });

  it("treats an upper-case extension as a shim", () => {
    const pnpmEntry = "C:\\Tools\\node_modules\\pnpm\\bin\\pnpm.cjs";
    const files = new Map<string, string>([
      ["C:\\Tools\\PNPM.CMD", PNPM_CMD_TEXT],
      [pnpmEntry, "// pnpm"],
    ]);
    assert.deepEqual(resolveSpawnTarget("PNPM.CMD", ["--version"], winDeps(files)), {
      command: "node",
      args: [pnpmEntry, "--version"],
      shell: false,
    });
  });

  it("does not take npm-prefix.js from Node's npm.cmd", () => {
    const prefixEntry = "C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-prefix.js";
    const files = new Map<string, string>([
      ["C:\\Program Files\\nodejs\\npm.cmd", NPM_CMD_TEXT],
      [prefixEntry, "// npm-prefix"],
      [NPM_ENTRY, "// npm"],
      [NODE_EXE, "binary"],
    ]);
    const target = resolveSpawnTarget("npm.cmd", ["run", "start"], winDeps(files));
    assert.deepEqual(target, {
      command: NODE_EXE,
      args: [NPM_ENTRY, "run", "start"],
      shell: false,
    });
  });

  it("reads the entry from an older cmd-shim that uses %~dp0", () => {
    const shimText =
      '@IF EXIST "%~dp0\\node.exe" (\r\n' +
      '  "%~dp0\\node.exe"  "%~dp0\\node_modules\\pnpm\\bin\\pnpm.cjs" %*\r\n' +
      ") ELSE (\r\n" +
      '  node  "%~dp0\\node_modules\\pnpm\\bin\\pnpm.cjs" %*\r\n' +
      ")\r\n";
    const pnpmEntry = "C:\\Tools\\node_modules\\pnpm\\bin\\pnpm.cjs";
    const files = new Map<string, string>([
      ["C:\\Tools\\pnpm.cmd", shimText],
      [pnpmEntry, "// pnpm"],
    ]);
    assert.deepEqual(resolveSpawnTarget("C:\\Tools\\pnpm.cmd", ["--version"], winDeps(files)), {
      command: "node",
      args: [pnpmEntry, "--version"],
      shell: false,
    });
  });

  it("reads Yarn's own yarn.cmd", () => {
    const yarnCmd = "C:\\Yarn\\bin\\yarn.cmd";
    const yarnEntry = "C:\\Yarn\\bin\\yarn.js";
    const files = new Map<string, string>([
      [yarnCmd, '@echo off\r\nnode "%~dp0\\yarn.js" %*\r\n'],
      [yarnEntry, "// yarn"],
    ]);
    assert.deepEqual(resolveSpawnTarget(yarnCmd, ["install"], winDeps(files)), {
      command: "node",
      args: [yarnEntry, "install"],
      shell: false,
    });
  });
});
