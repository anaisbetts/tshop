#!/usr/bin/env bun
import { createInterface } from "node:readline/promises";
import {
  AdminApiError,
  AdminClient,
  PublishInvariantError,
} from "@tshop/shared";
import type {
  AdminErrorCode,
  InvariantViolation,
  JsonObject,
} from "@tshop/shared";
import { AndroidBuildToolsError } from "./apk/tools";
import { CliUsageError, extractGlobalOptions } from "./args";
import type {
  CliContext,
  CliDeps,
  CommandRunOptions,
  CommandRunResult,
} from "./args";
import { handleAdmin } from "./commands/admin";
import { handleApps } from "./commands/apps";
import { handleAssets } from "./commands/assets";
import { handleLogin, handleLogout, handleWhoami } from "./commands/auth";
import { handleCrashes } from "./commands/crashes";
import { handleGc, handleStore } from "./commands/ops";
import { handlePublish } from "./commands/publish";
import { handleReleases, prepareClientApkForUpload } from "./commands/releases";
import { resolveConfigDir, resolveConnection } from "./config";
import {
  CLI_VERSION,
  getTopLevelHelp,
  hasHelpFlag,
  resolveHelpForArgs,
} from "./help";
import { OpCliError } from "./op";

export { CLI_VERSION };

interface CliErrorPayload {
  error:
    | AdminErrorCode
    | "http_error"
    | "invariant_failed"
    | "build_tools_error"
    | "op_error"
    | "usage_error"
    | "cli_error";
  message: string;
  status?: number;
  details?: JsonObject;
  violations?: ReadonlyArray<InvariantViolation>;
}

export async function runCli(
  argv: ReadonlyArray<string>,
  deps: CliDeps = {},
): Promise<number> {
  const env = deps.env ?? process.env;
  const stdout = deps.stdout ?? ((line: string) => console.log(line));
  const stderr = deps.stderr ?? ((line: string) => console.error(line));
  const fetchFn = deps.fetch ?? fetch;
  const cwd = deps.cwd ?? process.cwd();
  const configDir = resolveConfigDir(env, deps.configDir);
  const runCommand = deps.runCommand ?? defaultRunCommand;
  const openBrowser =
    deps.openBrowser ?? ((url: string) => defaultOpenBrowser(url, runCommand));
  const readStdin = deps.readStdin ?? defaultReadStdin;
  const promptLine = deps.promptLine ?? defaultPromptLine;
  const now = deps.now ?? (() => new Date());

  let jsonOutput = false;

  try {
    const { globalOpts, rest } = extractGlobalOptions(argv);
    jsonOutput = globalOpts.json;

    const [command, ...commandArgs] = rest;

    if (!command || command === "--help" || command === "-h") {
      stdout(getTopLevelHelp());
      return 0;
    }

    if (command === "help") {
      stdout(resolveHelpForArgs(commandArgs));
      return 0;
    }

    if (hasHelpFlag(rest)) {
      stdout(resolveHelpForArgs(rest));
      return 0;
    }

    if (command === "--version" || command === "-v") {
      if (jsonOutput) {
        stdout(JSON.stringify({ version: CLI_VERSION }));
      } else {
        stdout(`tshop ${CLI_VERSION}`);
      }
      return 0;
    }

    const ctx: CliContext = {
      globalOpts,
      output: { stdout, stderr, json: globalOpts.json },
      env,
      configDir,
      cwd,
      fetchFn,
      readStdin,
      promptLine,
      openBrowser,
      runCommand,
      now,
      serveLoopback: deps.serveLoopback,
      getConnection: () => resolveConnection(globalOpts, env, configDir),
      getClient: async (override) => {
        const connection = await resolveConnection(globalOpts, env, configDir);
        const baseUrl = override?.url ?? connection.url;
        const token =
          override && "token" in override ? override.token : connection.token;
        return new AdminClient({ baseUrl, token, fetchFn });
      },
    };

    switch (command) {
      case "admin":
        await handleAdmin(ctx, commandArgs);
        return 0;
      case "login":
        await handleLogin(ctx, commandArgs);
        return 0;
      case "logout":
        await handleLogout(ctx, commandArgs);
        return 0;
      case "whoami":
        await handleWhoami(ctx, commandArgs);
        return 0;
      case "apps":
        await handleApps(ctx, commandArgs, {
          assets: handleAssets,
          releases: handleReleases,
        });
        return 0;
      case "publish":
        await handlePublish(ctx, commandArgs);
        return 0;
      case "crashes":
        await handleCrashes(ctx, commandArgs);
        return 0;
      case "gc":
        await handleGc(ctx, commandArgs);
        return 0;
      case "store":
        await handleStore(ctx, commandArgs, prepareClientApkForUpload);
        return 0;
      default:
        throw new CliUsageError(
          `Unknown command "${command}". Run "tshop --help" for usage.`,
        );
    }
  } catch (error) {
    return reportCliError(error, jsonOutput, stderr);
  }
}

function reportCliError(
  error: unknown,
  jsonOutput: boolean,
  stderr: (line: string) => void,
): number {
  const exitCode = error instanceof CliUsageError ? 2 : 1;

  if (jsonOutput) {
    const payload = buildErrorPayload(error);
    stderr(JSON.stringify(payload, null, 2));
    return exitCode;
  }

  if (error instanceof AdminApiError) {
    stderr(`Error (${error.status} ${error.code}): ${error.message}`);
  } else if (error instanceof PublishInvariantError) {
    stderr(error.message);
  } else if (error instanceof AndroidBuildToolsError) {
    stderr(`Build-tools error: ${error.message}`);
  } else if (error instanceof OpCliError) {
    stderr(`1Password error: ${error.message}`);
  } else if (error instanceof Error) {
    stderr(`Error: ${error.message}`);
  } else {
    stderr(`Error: ${String(error)}`);
  }
  return exitCode;
}

function buildErrorPayload(error: unknown): CliErrorPayload {
  if (error instanceof AdminApiError) {
    const payload: CliErrorPayload = {
      error: error.code,
      status: error.status,
      message: error.message,
    };
    if (error.details) {
      payload.details = error.details;
    }
    return payload;
  }
  if (error instanceof PublishInvariantError) {
    return {
      error: "invariant_failed",
      message: error.message,
      violations: error.violations,
    };
  }
  if (error instanceof AndroidBuildToolsError) {
    return {
      error: "build_tools_error",
      message: error.message,
    };
  }
  if (error instanceof OpCliError) {
    return {
      error: "op_error",
      message: error.message,
    };
  }
  if (error instanceof CliUsageError) {
    return {
      error: "usage_error",
      message: error.message,
    };
  }
  return {
    error: "cli_error",
    message: error instanceof Error ? error.message : String(error),
  };
}

async function defaultRunCommand(
  cmd: ReadonlyArray<string>,
  options: CommandRunOptions = {},
): Promise<CommandRunResult> {
  const child = Bun.spawn([...cmd], {
    cwd: options.cwd,
    env: options.env,
    stdin: options.inheritStdio ? "inherit" : "ignore",
    stdout: options.inheritStdio ? "inherit" : "pipe",
    stderr: options.inheritStdio ? "inherit" : "pipe",
  });

  if (options.inheritStdio) {
    const exitCode = await child.exited;
    return { exitCode, stdout: "", stderr: "" };
  }

  const [stdoutText, stderrText, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);

  return {
    exitCode,
    stdout: stdoutText,
    stderr: stderrText,
  };
}

async function defaultOpenBrowser(
  url: string,
  runCommand: (
    cmd: ReadonlyArray<string>,
    options?: CommandRunOptions,
  ) => Promise<CommandRunResult>,
): Promise<void> {
  if (process.platform === "darwin") {
    await runCommand(["open", url]);
    return;
  }
  if (process.platform === "win32") {
    await runCommand(["cmd", "/c", "start", "", url]);
    return;
  }
  await runCommand(["xdg-open", url]);
}

function defaultReadStdin(): Promise<string> {
  return Bun.stdin.text();
}

async function defaultPromptLine(promptText: string): Promise<string> {
  const rl = createInterface({
    input: process.stdin,
    output: process.stderr,
    terminal: Boolean(process.stdin.isTTY),
  });
  try {
    return await rl.question(promptText);
  } catch {
    return "";
  } finally {
    rl.close();
  }
}

if (import.meta.main) {
  const exitCode = await runCli(process.argv.slice(2));
  process.exit(exitCode);
}
