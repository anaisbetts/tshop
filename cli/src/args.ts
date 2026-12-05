import { readFile } from "node:fs/promises";
import { normalizeLocalizedString } from "@tshop/shared";
import type {
  AdminClient,
  JsonObject,
  JsonValue,
  Localized,
} from "@tshop/shared";
import type { GlobalCliOptions, ResolvedConnection } from "./config";
import type { OutputWriter } from "./output";

const GLOBAL_VALUE_FLAGS = new Set(["--url", "--token", "--job-token"]);
const GLOBAL_BOOL_FLAGS = new Set(["--json"]);

export type FlagType = "string" | "string[]" | "boolean";

export interface FlagDefinition {
  type: FlagType;
  alias?: string;
}

export type FlagSchema = Record<string, FlagDefinition>;

export interface ParsedArgs {
  positionals: Array<string>;
  strings: Record<string, string | undefined>;
  multi: Record<string, Array<string>>;
  booleans: Record<string, boolean>;
}

export interface CommandRunOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  inheritStdio?: boolean;
}

export interface CommandRunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export type CommandRunner = (
  cmd: ReadonlyArray<string>,
  options?: CommandRunOptions,
) => Promise<CommandRunResult>;

export interface LoopbackCallbackResult {
  code?: string;
  state?: string;
  error?: string;
}

export interface LoopbackServerHandle {
  port: number;
  waitForCallback: (timeoutMs: number) => Promise<LoopbackCallbackResult>;
  stop: () => void;
}

export type LoopbackServerFactory = (
  expectedState: string,
) => Promise<LoopbackServerHandle> | LoopbackServerHandle;

export interface CliDeps {
  fetch?: typeof fetch;
  env?: Record<string, string | undefined>;
  configDir?: string;
  cwd?: string;
  stdout?: (line: string) => void;
  stderr?: (line: string) => void;
  readStdin?: () => Promise<string>;
  promptLine?: (promptText: string) => Promise<string>;
  openBrowser?: (url: string) => Promise<void> | void;
  runCommand?: CommandRunner;
  now?: () => Date;
  serveLoopback?: LoopbackServerFactory;
}

export interface CliContext {
  globalOpts: GlobalCliOptions;
  output: OutputWriter;
  env: Record<string, string | undefined>;
  configDir: string;
  cwd: string;
  fetchFn: typeof fetch;
  readStdin: () => Promise<string>;
  promptLine: (promptText: string) => Promise<string>;
  openBrowser: (url: string) => Promise<void> | void;
  runCommand: CommandRunner;
  now: () => Date;
  serveLoopback?: LoopbackServerFactory;
  getConnection: () => Promise<ResolvedConnection>;
  getClient: (override?: {
    url?: string;
    token?: string | null;
  }) => Promise<AdminClient>;
}

export interface ExtractedGlobalOptions {
  globalOpts: GlobalCliOptions;
  rest: Array<string>;
}

export class CliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliUsageError";
  }
}

export function extractGlobalOptions(
  argv: ReadonlyArray<string>,
): ExtractedGlobalOptions {
  const globalOpts: GlobalCliOptions = { json: false };
  const rest: Array<string> = [];
  let passthrough = false;

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (passthrough) {
      rest.push(token);
      continue;
    }
    if (token === "--") {
      passthrough = true;
      rest.push(token);
      continue;
    }

    const eqIndex = token.indexOf("=");
    const flagName = eqIndex >= 0 ? token.slice(0, eqIndex) : token;
    const inlineValue = eqIndex >= 0 ? token.slice(eqIndex + 1) : undefined;

    if (GLOBAL_BOOL_FLAGS.has(flagName)) {
      if (inlineValue !== undefined) {
        globalOpts.json = parseBooleanText(inlineValue, flagName);
      } else {
        globalOpts.json = true;
      }
      continue;
    }

    if (GLOBAL_VALUE_FLAGS.has(flagName)) {
      let value = inlineValue;
      if (value === undefined) {
        const next = argv[i + 1];
        if (next === undefined) {
          throw new CliUsageError(`Missing value for ${flagName}.`);
        }
        value = next;
        i++;
      }
      if (flagName === "--url") {
        globalOpts.url = value;
      } else if (flagName === "--token") {
        globalOpts.token = value;
      } else if (flagName === "--job-token") {
        globalOpts.jobToken = value;
      }
      continue;
    }

    rest.push(token);
  }

  return { globalOpts, rest };
}

export function parseCommandArgs(
  argv: ReadonlyArray<string>,
  schema: FlagSchema,
): ParsedArgs {
  const aliasMap = new Map<string, string>();
  const strings: Record<string, string | undefined> = {};
  const multi: Record<string, Array<string>> = {};
  const booleans: Record<string, boolean> = {};

  for (const [name, def] of Object.entries(schema)) {
    if (def.type === "string[]") {
      multi[name] = [];
    } else if (def.type === "boolean") {
      booleans[name] = false;
    }
    if (def.alias) {
      aliasMap.set(def.alias, name);
    }
  }

  const positionals: Array<string> = [];
  let onlyPositionals = false;

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (onlyPositionals) {
      positionals.push(token);
      continue;
    }
    if (token === "--") {
      onlyPositionals = true;
      continue;
    }
    if (!token.startsWith("-") || token === "-") {
      positionals.push(token);
      continue;
    }

    const eqIndex = token.indexOf("=");
    const rawFlag = eqIndex >= 0 ? token.slice(0, eqIndex) : token;
    const inlineValue = eqIndex >= 0 ? token.slice(eqIndex + 1) : undefined;

    const canonicalName = resolveFlagName(rawFlag, schema, aliasMap);
    if (canonicalName === null) {
      throw new CliUsageError(`Unknown flag "${rawFlag}".`);
    }

    const def = schema[canonicalName];
    switch (def.type) {
      case "boolean": {
        booleans[canonicalName] =
          inlineValue === undefined
            ? true
            : parseBooleanText(inlineValue, rawFlag);
        break;
      }
      case "string": {
        let value = inlineValue;
        if (value === undefined) {
          const next = argv[i + 1];
          if (next === undefined) {
            throw new CliUsageError(`Missing value for ${rawFlag}.`);
          }
          value = next;
          i++;
        }
        strings[canonicalName] = value;
        break;
      }
      case "string[]": {
        let value = inlineValue;
        if (value === undefined) {
          const next = argv[i + 1];
          if (next === undefined) {
            throw new CliUsageError(`Missing value for ${rawFlag}.`);
          }
          value = next;
          i++;
        }
        multi[canonicalName].push(value);
        break;
      }
      default:
        assertNever(def.type);
    }
  }

  return { positionals, strings, multi, booleans };
}

export function requirePositional(
  parsed: ParsedArgs,
  index: number,
  label: string,
): string {
  const value = parsed.positionals[index]?.trim();
  if (!value) {
    throw new CliUsageError(`Missing required argument <${label}>.`);
  }
  return value;
}

export function requireStringFlag(
  parsed: ParsedArgs,
  name: string,
  flagLabel?: string,
): string {
  const value = parsed.strings[name]?.trim();
  if (!value) {
    throw new CliUsageError(
      `Missing required flag ${flagLabel ?? `--${name}`}.`,
    );
  }
  return value;
}

export function parseIntegerValue(raw: string, label: string): number {
  if (!/^-?\d+$/.test(raw.trim())) {
    throw new CliUsageError(`Invalid integer for ${label}: "${raw}".`);
  }
  const value = Number.parseInt(raw.trim(), 10);
  if (!Number.isSafeInteger(value)) {
    throw new CliUsageError(`Out-of-range integer for ${label}: "${raw}".`);
  }
  return value;
}

export function parsePositiveIntegerValue(raw: string, label: string): number {
  const value = parseIntegerValue(raw, label);
  if (value <= 0) {
    throw new CliUsageError(`${label} must be a positive integer, got ${raw}.`);
  }
  return value;
}

export function parseNumberValue(raw: string, label: string): number {
  const value = Number(raw.trim());
  if (!Number.isFinite(value)) {
    throw new CliUsageError(`Invalid number for ${label}: "${raw}".`);
  }
  return value;
}

export function parseLocalizedInput(
  raw: string,
  label: string,
): Localized<string> {
  const trimmed = raw.trim();
  if (trimmed.startsWith("{")) {
    const parsed = parseJsonObjectText(trimmed, label);
    return coerceLocalizedObject(parsed, label);
  }
  return normalizeLocalizedString(trimmed);
}

export function parseLocalizedArrayInput(
  values: ReadonlyArray<string>,
  label: string,
): Localized<Array<string>> {
  if (values.length === 1) {
    const trimmed = values[0].trim();
    if (trimmed.startsWith("{")) {
      const parsed = parseJsonObjectText(trimmed, label);
      return coerceLocalizedArrayObject(parsed, label);
    }
    if (trimmed.startsWith("[")) {
      const parsed = parseJsonText(trimmed, label);
      if (
        !Array.isArray(parsed) ||
        !parsed.every((item) => typeof item === "string")
      ) {
        throw new CliUsageError(`${label} JSON array must contain strings.`);
      }
      return { en: parsed };
    }
  }

  const lines: Array<string> = [];
  for (const value of values) {
    const parts = value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    lines.push(...parts);
  }
  return { en: lines };
}

export function coerceLocalizedValue(
  raw: JsonValue | undefined,
  label: string,
): Localized<string> {
  if (typeof raw === "string") {
    return { en: raw };
  }
  if (isJsonObject(raw)) {
    return coerceLocalizedObject(raw, label);
  }
  throw new CliUsageError(
    `${label} must be a string or localized object { en: string }.`,
  );
}

export function coerceLocalizedArrayValue(
  raw: JsonValue | undefined,
  label: string,
): Localized<Array<string>> {
  if (typeof raw === "string") {
    return { en: [raw] };
  }
  if (Array.isArray(raw) && raw.every((item) => typeof item === "string")) {
    return { en: raw };
  }
  if (isJsonObject(raw)) {
    return coerceLocalizedArrayObject(raw, label);
  }
  throw new CliUsageError(
    `${label} must be a string, string[], or localized object { en: string[] }.`,
  );
}

export function parseStringList(values: ReadonlyArray<string>): Array<string> {
  const result: Array<string> = [];
  for (const value of values) {
    for (const part of value.split(",")) {
      const trimmed = part.trim();
      if (trimmed.length > 0) {
        result.push(trimmed);
      }
    }
  }
  return result;
}

export async function readJsonFileOrStdin(
  filePath: string,
  readStdin: () => Promise<string>,
): Promise<JsonValue> {
  const raw =
    filePath === "-" ? await readStdin() : await readFile(filePath, "utf8");
  return parseJsonText(raw, filePath === "-" ? "stdin" : filePath);
}

export function parseJsonObjectText(raw: string, label: string): JsonObject {
  const parsed = parseJsonText(raw, label);
  if (!isJsonObject(parsed)) {
    throw new CliUsageError(`${label} must be a JSON object.`);
  }
  return parsed;
}

export function isJsonObject(
  value: JsonValue | undefined,
): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isUnknownJsonObject(value: unknown): value is JsonObject {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  for (const item of Object.values(value)) {
    if (!isJsonValue(item)) {
      return false;
    }
  }
  return true;
}

export function isJsonValue(value: unknown): value is JsonValue {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return true;
  }
  if (Array.isArray(value)) {
    return value.every(isJsonValue);
  }
  if (typeof value === "object") {
    return Object.values(value).every(isJsonValue);
  }
  return false;
}

function resolveFlagName(
  rawFlag: string,
  schema: FlagSchema,
  aliasMap: ReadonlyMap<string, string>,
): string | null {
  if (rawFlag.startsWith("--")) {
    const name = rawFlag.slice(2);
    return name in schema ? name : null;
  }
  if (rawFlag.startsWith("-")) {
    const alias = rawFlag.slice(1);
    return aliasMap.get(alias) ?? null;
  }
  return null;
}

function parseBooleanText(value: string, flag: string): boolean {
  const normalized = value.trim().toLowerCase();
  if (normalized === "true" || normalized === "1") {
    return true;
  }
  if (normalized === "false" || normalized === "0") {
    return false;
  }
  throw new CliUsageError(`Invalid boolean value for ${flag}: "${value}".`);
}

function parseJsonText(raw: string, label: string): JsonValue {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new CliUsageError(`Invalid JSON in ${label}: ${message}`);
  }
  if (!isJsonValue(parsed)) {
    throw new CliUsageError(`${label} does not contain valid JSON.`);
  }
  return parsed;
}

function coerceLocalizedObject(
  record: JsonObject,
  label: string,
): Localized<string> {
  if (typeof record.en !== "string") {
    throw new CliUsageError(`${label} must include string key "en".`);
  }
  const result: Localized<string> = { en: record.en };
  for (const [key, value] of Object.entries(record)) {
    if (typeof value !== "string") {
      throw new CliUsageError(`${label}.${key} must be a string.`);
    }
    result[key] = value;
  }
  return result;
}

function coerceLocalizedArrayObject(
  record: JsonObject,
  label: string,
): Localized<Array<string>> {
  const enValue = coerceStringOrArray(record.en, `${label}.en`);
  const result: Localized<Array<string>> = { en: enValue };
  for (const [key, value] of Object.entries(record)) {
    result[key] = coerceStringOrArray(value, `${label}.${key}`);
  }
  return result;
}

function coerceStringOrArray(
  value: JsonValue | undefined,
  label: string,
): Array<string> {
  if (typeof value === "string") {
    return [value];
  }
  if (Array.isArray(value) && value.every((item) => typeof item === "string")) {
    return value;
  }
  throw new CliUsageError(`${label} must be a string or string[].`);
}

function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${String(value)}`);
}
