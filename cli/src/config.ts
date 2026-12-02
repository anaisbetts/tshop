import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

export const DEFAULT_LOCAL_ADMIN_URL = "http://127.0.0.1:8787";
export const CREDENTIALS_FILENAME = "credentials.json";

const CONFIG_DIR_MODE = 0o700;
const CREDENTIALS_FILE_MODE = 0o600;
const LOOPBACK_HOSTS = new Set([
  "localhost",
  "admin.localhost",
  "127.0.0.1",
  "::1",
  "[::1]",
]);

export type AuthSource = "job-token" | "token" | "credentials" | "none";

export interface StoredCredentials {
  url: string;
  token: string;
  actor: string;
  expiresAt: string;
}

export interface GlobalCliOptions {
  url?: string;
  token?: string;
  jobToken?: string;
  json: boolean;
}

export interface ResolvedConnection {
  url: string;
  token: string | null;
  authSource: AuthSource;
  storedCredentials: StoredCredentials | null;
}

export function resolveConfigDir(
  env: Record<string, string | undefined>,
  explicitConfigDir?: string,
): string {
  if (explicitConfigDir && explicitConfigDir.trim().length > 0) {
    return explicitConfigDir.trim();
  }
  const tshopConfigDir = env.TSHOP_CONFIG_DIR?.trim();
  if (tshopConfigDir) {
    return tshopConfigDir;
  }
  const xdgConfigHome = env.XDG_CONFIG_HOME?.trim();
  if (xdgConfigHome) {
    return join(xdgConfigHome, "tshop");
  }
  return join(homedir(), ".config", "tshop");
}

export function credentialsFilePath(configDir: string): string {
  return join(configDir, CREDENTIALS_FILENAME);
}

export async function loadCredentials(
  configDir: string,
): Promise<StoredCredentials | null> {
  const filePath = credentialsFilePath(configDir);
  let raw: string;
  try {
    raw = await readFile(filePath, "utf8");
  } catch (error) {
    if (isEnoentError(error)) {
      return null;
    }
    throw error;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid JSON in ${filePath}: ${message}`, {
      cause: error,
    });
  }

  if (!isStoredCredentials(parsed)) {
    throw new Error(
      `Invalid credentials structure in ${filePath}: expected { url, token, actor, expiresAt }.`,
    );
  }

  return {
    url: normalizeBaseUrl(parsed.url),
    token: parsed.token,
    actor: parsed.actor,
    expiresAt: parsed.expiresAt,
  };
}

export async function saveCredentials(
  configDir: string,
  credentials: StoredCredentials,
): Promise<string> {
  await mkdir(configDir, { recursive: true, mode: CONFIG_DIR_MODE });
  await chmod(configDir, CONFIG_DIR_MODE);

  const filePath = credentialsFilePath(configDir);
  const normalized: StoredCredentials = {
    url: normalizeBaseUrl(credentials.url),
    token: credentials.token,
    actor: credentials.actor,
    expiresAt: credentials.expiresAt,
  };

  await writeFile(filePath, `${JSON.stringify(normalized, null, 2)}\n`, {
    encoding: "utf8",
    mode: CREDENTIALS_FILE_MODE,
  });
  await chmod(filePath, CREDENTIALS_FILE_MODE);
  return filePath;
}

export async function deleteCredentials(configDir: string): Promise<boolean> {
  const filePath = credentialsFilePath(configDir);
  try {
    await rm(filePath);
    return true;
  } catch (error) {
    if (isEnoentError(error)) {
      return false;
    }
    throw error;
  }
}

export async function resolveConnection(
  globalOpts: GlobalCliOptions,
  env: Record<string, string | undefined>,
  configDir: string,
): Promise<ResolvedConnection> {
  const storedCredentials = await loadCredentials(configDir);

  const rawUrl =
    globalOpts.url?.trim() ||
    env.TSHOP_URL?.trim() ||
    storedCredentials?.url ||
    DEFAULT_LOCAL_ADMIN_URL;
  const url = normalizeBaseUrl(rawUrl);

  const jobToken = globalOpts.jobToken?.trim() || env.TSHOP_JOB_TOKEN?.trim();
  if (jobToken) {
    return {
      url,
      token: jobToken,
      authSource: "job-token",
      storedCredentials,
    };
  }

  const explicitToken = globalOpts.token?.trim() || env.TSHOP_TOKEN?.trim();
  if (explicitToken) {
    return {
      url,
      token: explicitToken,
      authSource: "token",
      storedCredentials,
    };
  }

  if (storedCredentials?.token) {
    return {
      url,
      token: storedCredentials.token,
      authSource: "credentials",
      storedCredentials,
    };
  }

  return {
    url,
    token: null,
    authSource: "none",
    storedCredentials,
  };
}

export function normalizeBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch (error) {
    throw new Error(`Invalid admin URL "${rawUrl}".`, { cause: error });
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Admin URL must use http:// or https://, got "${rawUrl}".`);
  }
  return trimmed.replace(/\/+$/, "");
}

export function isLoopbackUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  return LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
}

function isStoredCredentials(value: unknown): value is StoredCredentials {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return (
    "url" in value &&
    typeof value.url === "string" &&
    "token" in value &&
    typeof value.token === "string" &&
    "actor" in value &&
    typeof value.actor === "string" &&
    "expiresAt" in value &&
    typeof value.expiresAt === "string"
  );
}

function isEnoentError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  );
}
