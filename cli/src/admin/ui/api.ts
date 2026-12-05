import { AdminClient } from "@tshop/shared";
import type {
  AdminAppAsset,
  AssetKind,
  JsonObject,
  Localized,
} from "@tshop/shared";
import type {
  PublishPreflightResult,
  PublishTarget,
} from "../../commands/publish";
import type { LocalSessionInfo } from "../server";
import type { AdminTaskEvent, AdminTaskSummary } from "../tasks";

const LOCAL_TOKEN_META = 'meta[name="tshop-local-token"]';
const LOCAL_TOKEN_HEADER = "X-Tshop-Local-Token";

export interface LocalAssetProcessResponse {
  asset: AdminAppAsset;
  processed: {
    sourceWidth: number;
    sourceHeight: number;
    sourceFormat: string;
    width: number;
    height: number;
    rawR2Key: string;
    webpR2Key: string;
    thumbR2Key: string | null;
  };
}

export interface LocalApkInspectResponse {
  sizeBytes: number;
  sha256: string;
  packageName: string | null;
  versionCode: number | null;
  versionName: string;
  minSdk: number | null;
  targetSdk: number | null;
  abis: Array<string>;
  permissions: Array<string>;
  manifest: {
    debuggable: boolean;
    testOnly: boolean;
    usesCleartextTraffic: boolean;
    hasAccessibilityService: boolean;
    hasDeviceAdmin: boolean;
    hasVpnService: boolean;
  };
  signature: {
    verified: boolean;
    schemes: { v1: boolean; v2: boolean; v3: boolean; v3_1: boolean };
    certFingerprints: Array<string>;
  };
  signingBlock: {
    unknownBlockIds: Array<number>;
    flaggedBlockDescriptions: Array<string>;
  };
  elfAlignment: {
    status: string;
    totalSoFiles: number;
    aligned16KbFiles: number;
    unalignedFiles: Array<string>;
  };
  buildToolsMajor: number;
  validation: {
    outcome: string;
    hardFailures: Array<string>;
    quarantineReasons: Array<string>;
    untrustedCertFingerprints: Array<string>;
    gates: Array<{
      gate: number;
      name: string;
      status: string;
      message: string;
    }>;
  } | null;
}

export interface StartedTaskResponse {
  taskId: string;
  task: AdminTaskSummary;
}

export interface LocalLoginResponse {
  loginUrl: string;
  state: string;
}

export interface LocalLogoutResponse {
  ok: boolean;
  remoteRevoked: boolean;
  removedLocal: boolean;
}

type ResponseGuard<T> = (value: unknown) => value is T;

let cachedLocalToken: string | null = null;

export function getLocalSessionToken(): string {
  if (cachedLocalToken) {
    return cachedLocalToken;
  }
  const meta = document.querySelector<HTMLMetaElement>(LOCAL_TOKEN_META);
  const content = meta?.content?.trim();
  if (content) {
    cachedLocalToken = content;
    return content;
  }
  return "";
}

export function setLocalSessionToken(token: string): void {
  cachedLocalToken = token;
}

export function getAdminClient(): AdminClient {
  const token = getLocalSessionToken();
  return new AdminClient({
    baseUrl: `${window.location.origin}/local-api/proxy`,
    extraHeaders: token ? { [LOCAL_TOKEN_HEADER]: token } : undefined,
    credentials: "same-origin",
  });
}

export function localArtUrl(filename: string): string {
  return `/local-api/art/${encodeURIComponent(filename)}`;
}

export async function fetchLocalSession(
  refreshTools = false,
): Promise<LocalSessionInfo> {
  const query = refreshTools ? "?refresh=1" : "";
  const data = await localJsonFetch(
    `/local-api/session${query}`,
    { method: "GET" },
    isLocalSessionInfo,
  );
  if (data.localSessionToken) {
    setLocalSessionToken(data.localSessionToken);
  }
  return data;
}

export async function startLocalLogin(): Promise<LocalLoginResponse> {
  return localJsonFetch(
    "/local-api/auth/login",
    { method: "POST" },
    isLocalLoginResponse,
  );
}

export async function logoutLocal(): Promise<LocalLogoutResponse> {
  return localJsonFetch(
    "/local-api/auth/logout",
    { method: "POST" },
    isLocalLogoutResponse,
  );
}

export async function processAppAssetFile(
  packageName: string,
  input: {
    kind: AssetKind;
    file: File;
    sourceUrl: string;
    rightsBasis: string;
    sortOrder?: number;
  },
): Promise<LocalAssetProcessResponse> {
  const form = new FormData();
  form.set("kind", input.kind);
  form.set("file", input.file);
  form.set("sourceUrl", input.sourceUrl);
  form.set("rightsBasis", input.rightsBasis);
  if (input.sortOrder !== undefined) {
    form.set("sortOrder", String(input.sortOrder));
  }
  return localMultipartFetch(
    `/local-api/apps/${encodeURIComponent(packageName)}/assets/process`,
    form,
    isLocalAssetProcessResponse,
  );
}

export async function processAppAssetUrl(
  packageName: string,
  input: {
    kind: AssetKind;
    sourceImageUrl: string;
    sourceUrl?: string;
    rightsBasis: string;
    sortOrder?: number;
  },
): Promise<LocalAssetProcessResponse> {
  return localJsonFetch(
    `/local-api/apps/${encodeURIComponent(packageName)}/assets/process`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
    isLocalAssetProcessResponse,
  );
}

export async function inspectApkFileLocal(
  file: File,
  packageName?: string,
): Promise<LocalApkInspectResponse> {
  const form = new FormData();
  form.set("file", file);
  if (packageName) {
    form.set("packageName", packageName);
  }
  return localMultipartFetch(
    "/local-api/apk/inspect",
    form,
    isLocalApkInspectResponse,
  );
}

export async function inspectApkUrlLocal(
  apkUrl: string,
  packageName?: string,
): Promise<LocalApkInspectResponse> {
  return localJsonFetch(
    "/local-api/apk/inspect",
    {
      method: "POST",
      body: JSON.stringify({ apkUrl, packageName }),
    },
    isLocalApkInspectResponse,
  );
}

export async function startRehostReleaseTask(
  packageName: string,
  payload: FormData | JsonObject,
): Promise<StartedTaskResponse> {
  const url = `/local-api/apps/${encodeURIComponent(packageName)}/releases/rehost`;
  if (isFormDataValue(payload)) {
    return localMultipartFetch(url, payload, isStartedTaskResponse);
  }
  return localJsonFetch(
    url,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    isStartedTaskResponse,
  );
}

export async function startClientReleaseTask(
  payload: FormData | JsonObject,
): Promise<StartedTaskResponse> {
  const url = "/local-api/client-releases/add";
  if (isFormDataValue(payload)) {
    return localMultipartFetch(url, payload, isStartedTaskResponse);
  }
  return localJsonFetch(
    url,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    isStartedTaskResponse,
  );
}

export async function fetchPublishPreflight(
  allowEntryDrop = false,
): Promise<PublishPreflightResult> {
  const query = allowEntryDrop ? "?allowEntryDrop=1" : "";
  return localJsonFetch(
    `/local-api/publish/preflight${query}`,
    { method: "GET" },
    isPublishPreflightResult,
  );
}

export async function startPublishRunTask(input: {
  target?: PublishTarget;
  pagesProject?: string;
  backup?: boolean;
  allowEntryDrop?: boolean;
  allowDevKey?: boolean;
}): Promise<StartedTaskResponse> {
  return localJsonFetch(
    "/local-api/publish/run",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
    isStartedTaskResponse,
  );
}

export function subscribeTaskEvents(
  taskId: string,
  handlers: {
    onEvent: (event: AdminTaskEvent) => void;
    onConnectionError?: () => void;
  },
): () => void {
  const source = new EventSource(
    `/local-api/tasks/${encodeURIComponent(taskId)}/events`,
  );

  const handlePayload = (rawData: string): void => {
    try {
      const parsed: unknown = JSON.parse(rawData);
      if (!isAdminTaskEvent(parsed)) {
        return;
      }
      handlers.onEvent(parsed);
      if (parsed.type === "done" || parsed.type === "error") {
        source.close();
      }
    } catch {
      // Ignore malformed SSE payloads.
    }
  };

  const handleEvent = (event: Event): void => {
    if ("data" in event && typeof event.data === "string") {
      handlePayload(event.data);
    }
  };

  source.addEventListener("status", handleEvent);
  source.addEventListener("progress", handleEvent);
  source.addEventListener("done", handleEvent);
  source.addEventListener("error", (event) => {
    if ("data" in event && typeof event.data === "string") {
      handlePayload(event.data);
      return;
    }
    if (source.readyState === EventSource.CLOSED) {
      return;
    }
    handlers.onConnectionError?.();
  });

  return () => {
    source.close();
  };
}

/** Preserves any existing non-English locale keys when updating English text. */
export function mergeEnglishText(
  existing: Localized | null | undefined,
  nextEn: string,
): Localized {
  return { ...(existing ?? {}), en: nextEn };
}

/** Preserves any existing non-English locale keys when updating English string lists. */
export function mergeEnglishList(
  existing: Localized<Array<string>> | null | undefined,
  nextEn: Array<string>,
): Localized<Array<string>> {
  return { ...(existing ?? {}), en: nextEn };
}

export function formatBytesUi(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) {
    return "—";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

async function localJsonFetch<T>(
  url: string,
  init: RequestInit,
  guard: ResponseGuard<T>,
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (init.body !== undefined) {
    headers.set("Content-Type", "application/json");
  }
  const token = getLocalSessionToken();
  if (token) {
    headers.set(LOCAL_TOKEN_HEADER, token);
  }
  const response = await fetch(url, {
    ...init,
    headers,
    credentials: "same-origin",
  });
  return parseLocalResponse(response, guard);
}

async function localMultipartFetch<T>(
  url: string,
  form: FormData,
  guard: ResponseGuard<T>,
): Promise<T> {
  const headers = new Headers();
  headers.set("Accept", "application/json");
  const token = getLocalSessionToken();
  if (token) {
    headers.set(LOCAL_TOKEN_HEADER, token);
  }
  const response = await fetch(url, {
    method: "POST",
    headers,
    body: form,
    credentials: "same-origin",
  });
  return parseLocalResponse(response, guard);
}

async function parseLocalResponse<T>(
  response: Response,
  guard: ResponseGuard<T>,
): Promise<T> {
  const text = await response.text();
  if (!response.ok) {
    let message = text || `HTTP ${response.status}`;
    if (text.length > 0) {
      try {
        const parsedErr: unknown = JSON.parse(text);
        if (isPlainRecord(parsedErr) && typeof parsedErr.message === "string") {
          message = parsedErr.message;
        }
      } catch {
        // Use raw text fallback.
      }
    }
    throw new Error(message);
  }
  const parsed: unknown = text.length > 0 ? JSON.parse(text) : null;
  if (!guard(parsed)) {
    throw new Error("Unexpected response payload from local Admin BFF.");
  }
  return parsed;
}

function isPlainRecord(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFormDataValue(value: FormData | JsonObject): value is FormData {
  return (
    typeof value === "object" &&
    value !== null &&
    "append" in value &&
    typeof value.append === "function"
  );
}

function isAdminTaskEvent(value: unknown): value is AdminTaskEvent {
  return (
    isPlainRecord(value) &&
    typeof value.seq === "number" &&
    typeof value.type === "string" &&
    typeof value.step === "string" &&
    typeof value.message === "string" &&
    typeof value.ts === "string"
  );
}

function isLocalSessionInfo(value: unknown): value is LocalSessionInfo {
  return (
    isPlainRecord(value) &&
    typeof value.targetUrl === "string" &&
    typeof value.environment === "string" &&
    typeof value.authenticated === "boolean" &&
    typeof value.localSessionToken === "string"
  );
}

function isLocalLoginResponse(value: unknown): value is LocalLoginResponse {
  return (
    isPlainRecord(value) &&
    typeof value.loginUrl === "string" &&
    typeof value.state === "string"
  );
}

function isLocalLogoutResponse(value: unknown): value is LocalLogoutResponse {
  return isPlainRecord(value) && typeof value.ok === "boolean";
}

function isLocalAssetProcessResponse(
  value: unknown,
): value is LocalAssetProcessResponse {
  return (
    isPlainRecord(value) &&
    isPlainRecord(value.asset) &&
    isPlainRecord(value.processed)
  );
}

function isLocalApkInspectResponse(
  value: unknown,
): value is LocalApkInspectResponse {
  return (
    isPlainRecord(value) &&
    typeof value.sha256 === "string" &&
    typeof value.sizeBytes === "number"
  );
}

function isStartedTaskResponse(value: unknown): value is StartedTaskResponse {
  return (
    isPlainRecord(value) &&
    typeof value.taskId === "string" &&
    isPlainRecord(value.task)
  );
}

function isPublishPreflightResult(
  value: unknown,
): value is PublishPreflightResult {
  return (
    isPlainRecord(value) &&
    typeof value.ok === "boolean" &&
    Array.isArray(value.invariants) &&
    Array.isArray(value.shelves)
  );
}
