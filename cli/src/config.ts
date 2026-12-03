import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { normalizeAdminBaseUrl } from "@tshop/shared";

export const DEFAULT_LOCAL_ADMIN_URL = "http://127.0.0.1:8787";
export const CREDENTIALS_FILENAME = "credentials.json";

const CREDENTIALS_STORE_VERSION = 2;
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

export interface CredentialsStore {
  version: 2;
  defaultUrl: string | null;
  origins: Record<string, StoredCredentials>;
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

export async function loadCredentialsStore(
  configDir: string,
): Promise<CredentialsStore | null> {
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

  // Transparently migrate legacy v1 single-entry credentials format.
  if (isStoredCredentials(parsed)) {
    const normalizedUrl = normalizeBaseUrl(parsed.url);
    return {
      version: CREDENTIALS_STORE_VERSION,
      defaultUrl: normalizedUrl,
      origins: {
        [normalizedUrl]: {
          url: normalizedUrl,
          token: parsed.token,
          actor: parsed.actor,
          expiresAt: parsed.expiresAt,
        },
      },
    };
  }

  if (!isCredentialsStoreV2(parsed)) {
    throw new Error(
      `Invalid credentials structure in ${filePath}: expected per-origin store or { url, token, actor, expiresAt }.`,
    );
  }

  const origins: Record<string, StoredCredentials> = {};
  for (const [key, entry] of Object.entries(parsed.origins)) {
    const normalizedUrl = normalizeBaseUrl(entry.url || key);
    origins[normalizedUrl] = {
      url: normalizedUrl,
      token: entry.token,
      actor: entry.actor,
      expiresAt: entry.expiresAt,
    };
  }

  const normalizedDefault =
    parsed.defaultUrl !== null ? normalizeBaseUrl(parsed.defaultUrl) : null;
  return {
    version: CREDENTIALS_STORE_VERSION,
    defaultUrl:
      normalizedDefault !== null && normalizedDefault in origins
        ? normalizedDefault
        : (Object.keys(origins)[0] ?? null),
    origins,
  };
}

export async function loadCredentials(
  configDir: string,
  targetUrl?: string,
): Promise<StoredCredentials | null> {
  const store = await loadCredentialsStore(configDir);
  if (store === null) {
    return null;
  }

  if (targetUrl !== undefined) {
    const normalizedTarget = normalizeBaseUrl(targetUrl);
    return store.origins[normalizedTarget] ?? null;
  }

  if (store.defaultUrl !== null) {
    return store.origins[store.defaultUrl] ?? null;
  }
  const firstKey = Object.keys(store.origins)[0];
  return firstKey ? (store.origins[firstKey] ?? null) : null;
}

export async function saveCredentials(
  configDir: string,
  credentials: StoredCredentials,
): Promise<string> {
  await mkdir(configDir, { recursive: true, mode: CONFIG_DIR_MODE });
  await chmod(configDir, CONFIG_DIR_MODE);

  const normalizedUrl = normalizeBaseUrl(credentials.url);
  const existing = await loadCredentialsStore(configDir);
  const origins: Record<string, StoredCredentials> = existing
    ? { ...existing.origins }
    : {};
  origins[normalizedUrl] = {
    url: normalizedUrl,
    token: credentials.token,
    actor: credentials.actor,
    expiresAt: credentials.expiresAt,
  };

  const nextStore: CredentialsStore = {
    version: CREDENTIALS_STORE_VERSION,
    defaultUrl: normalizedUrl,
    origins,
  };

  const filePath = credentialsFilePath(configDir);
  await writeFile(filePath, `${JSON.stringify(nextStore, null, 2)}\n`, {
    encoding: "utf8",
    mode: CREDENTIALS_FILE_MODE,
  });
  await chmod(filePath, CREDENTIALS_FILE_MODE);
  return filePath;
}

export async function deleteCredentials(
  configDir: string,
  targetUrl?: string,
): Promise<boolean> {
  const filePath = credentialsFilePath(configDir);
  if (targetUrl === undefined) {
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

  const existing = await loadCredentialsStore(configDir);
  if (existing === null) {
    return false;
  }

  const normalizedTarget = normalizeBaseUrl(targetUrl);
  if (!(normalizedTarget in existing.origins)) {
    return false;
  }

  const remaining: Record<string, StoredCredentials> = {};
  for (const [key, entry] of Object.entries(existing.origins)) {
    if (key !== normalizedTarget) {
      remaining[key] = entry;
    }
  }

  const remainingKeys = Object.keys(remaining);
  if (remainingKeys.length === 0) {
    try {
      await rm(filePath);
    } catch (error) {
      if (!isEnoentError(error)) {
        throw error;
      }
    }
    return true;
  }

  const nextStore: CredentialsStore = {
    version: CREDENTIALS_STORE_VERSION,
    defaultUrl:
      existing.defaultUrl !== null && existing.defaultUrl in remaining
        ? existing.defaultUrl
        : (remainingKeys[0] ?? null),
    origins: remaining,
  };
  await writeFile(filePath, `${JSON.stringify(nextStore, null, 2)}\n`, {
    encoding: "utf8",
    mode: CREDENTIALS_FILE_MODE,
  });
  await chmod(filePath, CREDENTIALS_FILE_MODE);
  return true;
}

export async function resolveConnection(
  globalOpts: GlobalCliOptions,
  env: Record<string, string | undefined>,
  configDir: string,
): Promise<ResolvedConnection> {
  const store = await loadCredentialsStore(configDir);
  const explicitRawUrl = globalOpts.url?.trim() || env.TSHOP_URL?.trim();

  const url = normalizeBaseUrl(
    explicitRawUrl || store?.defaultUrl || DEFAULT_LOCAL_ADMIN_URL,
  );
  const storedCredentials = store?.origins[url] ?? null;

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
  return normalizeAdminBaseUrl(rawUrl);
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

function isCredentialsStoreV2(value: unknown): value is CredentialsStore {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  if (!("version" in value) || value.version !== CREDENTIALS_STORE_VERSION) {
    return false;
  }
  if (
    !("defaultUrl" in value) ||
    (value.defaultUrl !== null && typeof value.defaultUrl !== "string")
  ) {
    return false;
  }
  if (
    !("origins" in value) ||
    typeof value.origins !== "object" ||
    value.origins === null ||
    Array.isArray(value.origins)
  ) {
    return false;
  }
  return Object.values(value.origins).every((entry) =>
    isStoredCredentials(entry),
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
