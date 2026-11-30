import type {
  ApkUploadCompleteResponse,
  ApkUploadCompletedPart,
  ApkUploadInitResponse,
  ApkUploadPartResponse,
  ApkUploadSingleResponse,
  JsonValue,
  UploadAssetResponse,
} from "@tshop/shared";
import {
  APK_SINGLE_SHOT_MAX_BYTES,
  isValidAssetUploadKey,
  isValidSha256,
  sha256Hex,
} from "@tshop/shared";
import type { AdminEnv } from "../../types";
import {
  adminError,
  adminJson,
  adminMethodNotAllowed,
  isPlainObject,
  parseJsonObjectBody,
  parsePositiveIntParam,
  readRequiredInt,
  readRequiredString,
} from "../http";
import type { ParseResult } from "../http";

const APK_CONTENT_TYPE = "application/vnd.android.package-archive";
const PUBLIC_ART_PREFIX = "public/art/";
const MAX_MULTIPART_PART_NUMBER = 10_000;

export async function handleUploadApkSingle(
  request: Request,
  env: AdminEnv,
  rawSha256: string,
): Promise<Response> {
  if (request.method !== "PUT") {
    return adminMethodNotAllowed("PUT");
  }

  const sha256 = rawSha256.toLowerCase();
  if (!isValidSha256(sha256)) {
    return adminError("bad_request", `Invalid APK sha256 "${rawSha256}".`, 400);
  }

  const expectedSizeResult = parseOptionalExpectedSize(request);
  if (!expectedSizeResult.ok) {
    return expectedSizeResult.response;
  }
  const expectedSize = expectedSizeResult.value;

  const contentLengthHeader = request.headers.get("Content-Length");
  if (contentLengthHeader !== null) {
    const declaredLength = Number.parseInt(contentLengthHeader, 10);
    if (
      Number.isFinite(declaredLength) &&
      declaredLength > APK_SINGLE_SHOT_MAX_BYTES
    ) {
      return adminError(
        "bad_request",
        `Single-shot APK upload exceeds ${APK_SINGLE_SHOT_MAX_BYTES} bytes; use multipart upload.`,
        400,
      );
    }
  }

  const r2Key = `${sha256}.apk`;
  const existing = await env.APKS_BUCKET.head(r2Key);
  if (
    existing !== null &&
    (expectedSize === null || existing.size === expectedSize)
  ) {
    const payload: ApkUploadSingleResponse = {
      sha256,
      r2Key,
      sizeBytes: existing.size,
      alreadyExisted: true,
    };
    return adminJson(payload, 200);
  }

  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength === 0) {
    return adminError("bad_request", "APK upload body must not be empty.", 400);
  }
  if (bytes.byteLength > APK_SINGLE_SHOT_MAX_BYTES) {
    return adminError(
      "bad_request",
      `Single-shot APK upload exceeds ${APK_SINGLE_SHOT_MAX_BYTES} bytes; use multipart upload.`,
      400,
    );
  }

  if (expectedSize !== null && bytes.byteLength !== expectedSize) {
    return adminError(
      "validation_failed",
      `APK size mismatch: expected ${expectedSize} bytes, received ${bytes.byteLength} bytes.`,
      400,
    );
  }

  const actualSha256 = sha256Hex(bytes);
  if (actualSha256 !== sha256) {
    return adminError(
      "validation_failed",
      `APK SHA-256 mismatch: expected ${sha256}, computed ${actualSha256}.`,
      400,
    );
  }

  await env.APKS_BUCKET.put(r2Key, bytes, {
    httpMetadata: { contentType: APK_CONTENT_TYPE },
    sha256,
  });

  const payload: ApkUploadSingleResponse = {
    sha256,
    r2Key,
    sizeBytes: bytes.byteLength,
    alreadyExisted: false,
  };
  return adminJson(payload, 200);
}

export async function handleUploadApkInit(
  request: Request,
  env: AdminEnv,
): Promise<Response> {
  if (request.method !== "POST") {
    return adminMethodNotAllowed("POST");
  }

  const bodyResult = await parseJsonObjectBody(request);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }

  const shaResult = readRequiredString(bodyResult.value, "sha256");
  if (!shaResult.ok) {
    return shaResult.response;
  }
  const sha256 = shaResult.value.toLowerCase();
  if (!isValidSha256(sha256)) {
    return adminError(
      "validation_failed",
      `Invalid APK sha256 "${shaResult.value}".`,
      400,
    );
  }

  const sizeResult = readRequiredInt(bodyResult.value, "sizeBytes", 1);
  if (!sizeResult.ok) {
    return sizeResult.response;
  }

  const key = `${sha256}.apk`;
  const existing = await env.APKS_BUCKET.head(key);
  if (existing !== null && existing.size === sizeResult.value) {
    const payload: ApkUploadInitResponse = {
      uploadId: "",
      key,
      sha256,
      alreadyExisted: true,
    };
    return adminJson(payload, 200);
  }

  const upload = await env.APKS_BUCKET.createMultipartUpload(key, {
    httpMetadata: { contentType: APK_CONTENT_TYPE },
  });

  const payload: ApkUploadInitResponse = {
    uploadId: upload.uploadId,
    key: upload.key,
    sha256,
    alreadyExisted: false,
  };
  return adminJson(payload, 200);
}

export async function handleUploadApkPart(
  request: Request,
  env: AdminEnv,
  rawSha256: string,
  partNumber: number,
): Promise<Response> {
  if (request.method !== "PUT") {
    return adminMethodNotAllowed("PUT");
  }

  const sha256 = rawSha256.toLowerCase();
  if (!isValidSha256(sha256)) {
    return adminError("bad_request", `Invalid APK sha256 "${rawSha256}".`, 400);
  }

  if (partNumber < 1 || partNumber > MAX_MULTIPART_PART_NUMBER) {
    return adminError(
      "bad_request",
      `Part number must be between 1 and ${MAX_MULTIPART_PART_NUMBER}.`,
      400,
    );
  }

  const url = new URL(request.url);
  const uploadId = url.searchParams.get("uploadId")?.trim() ?? "";
  if (uploadId.length === 0) {
    return adminError(
      "bad_request",
      'Query parameter "uploadId" is required.',
      400,
    );
  }

  const body = await request.arrayBuffer();
  if (body.byteLength === 0) {
    return adminError(
      "bad_request",
      "Multipart chunk body must not be empty.",
      400,
    );
  }

  const key = `${sha256}.apk`;
  const upload = env.APKS_BUCKET.resumeMultipartUpload(key, uploadId);
  const uploadedPart = await upload.uploadPart(partNumber, body);

  const payload: ApkUploadPartResponse = {
    partNumber: uploadedPart.partNumber,
    etag: uploadedPart.etag,
    sizeBytes: body.byteLength,
  };
  return adminJson(payload, 200);
}

export async function handleUploadApkComplete(
  request: Request,
  env: AdminEnv,
  rawSha256: string,
): Promise<Response> {
  if (request.method !== "POST") {
    return adminMethodNotAllowed("POST");
  }

  const sha256 = rawSha256.toLowerCase();
  if (!isValidSha256(sha256)) {
    return adminError("bad_request", `Invalid APK sha256 "${rawSha256}".`, 400);
  }

  const bodyResult = await parseJsonObjectBody(request);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }

  const uploadIdResult = readRequiredString(bodyResult.value, "uploadId");
  if (!uploadIdResult.ok) {
    return uploadIdResult.response;
  }

  const sizeResult = readRequiredInt(bodyResult.value, "sizeBytes", 1);
  if (!sizeResult.ok) {
    return sizeResult.response;
  }

  const partsResult = parseCompletedParts(bodyResult.value.parts);
  if (!partsResult.ok) {
    return partsResult.response;
  }

  const key = `${sha256}.apk`;
  const upload = env.APKS_BUCKET.resumeMultipartUpload(
    key,
    uploadIdResult.value,
  );
  await upload.complete(partsResult.value);

  const head = await env.APKS_BUCKET.head(key);
  if (head === null || head.size !== sizeResult.value) {
    if (head !== null) {
      await env.APKS_BUCKET.delete(key);
    }
    return adminError(
      "validation_failed",
      `Completed APK size mismatch: expected ${sizeResult.value} bytes, found ${head === null ? "missing" : `${head.size} bytes`}.`,
      400,
    );
  }

  const payload: ApkUploadCompleteResponse = {
    sha256,
    r2Key: key,
    sizeBytes: head.size,
  };
  return adminJson(payload, 200);
}

export async function handleUploadAsset(
  request: Request,
  env: AdminEnv,
): Promise<Response> {
  if (request.method !== "PUT") {
    return adminMethodNotAllowed("PUT");
  }

  const url = new URL(request.url);
  const key = url.searchParams.get("key")?.trim() ?? "";
  if (!isValidAssetUploadKey(key)) {
    return adminError(
      "bad_request",
      `Invalid asset upload key "${key}". Must be public/art/<sha256>.(webp|png|jpg|jpeg) or raw/<path>.`,
      400,
    );
  }

  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength === 0) {
    return adminError(
      "bad_request",
      "Asset upload body must not be empty.",
      400,
    );
  }

  const sha256 = sha256Hex(bytes);
  if (key.startsWith(PUBLIC_ART_PREFIX)) {
    const expectedSha = key.slice(
      PUBLIC_ART_PREFIX.length,
      PUBLIC_ART_PREFIX.length + 64,
    );
    if (expectedSha !== sha256) {
      return adminError(
        "validation_failed",
        `Public art key SHA-256 (${expectedSha}) does not match uploaded content SHA-256 (${sha256}).`,
        400,
      );
    }
  }

  const contentType = resolveAssetContentType(
    request.headers.get("Content-Type"),
    key,
  );
  const httpMetadata: R2HTTPMetadata = { contentType };
  if (key.startsWith(PUBLIC_ART_PREFIX)) {
    httpMetadata.cacheControl = "public, max-age=31536000, immutable";
  }
  await env.ASSETS_BUCKET.put(key, bytes, { httpMetadata });

  const payload: UploadAssetResponse = {
    key,
    sha256,
    sizeBytes: bytes.byteLength,
    contentType,
  };
  return adminJson(payload, 200);
}

function parseOptionalExpectedSize(
  request: Request,
): ParseResult<number | null> {
  const url = new URL(request.url);
  const raw =
    request.headers.get("X-Expected-Size") ??
    url.searchParams.get("sizeBytes") ??
    null;
  if (raw === null || raw.trim().length === 0) {
    return { ok: true, value: null };
  }
  const parsed = parsePositiveIntParam(raw.trim());
  if (parsed === null) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        `Invalid expected size "${raw}".`,
        400,
      ),
    };
  }
  return { ok: true, value: parsed };
}

function parseCompletedParts(
  value: JsonValue | undefined,
): ParseResult<Array<ApkUploadCompletedPart>> {
  if (!Array.isArray(value) || value.length === 0) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        'Field "parts" must be a non-empty array of { partNumber, etag }.',
        400,
      ),
    };
  }

  const parts: Array<ApkUploadCompletedPart> = [];
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    if (!isPlainObject(item)) {
      return {
        ok: false,
        response: adminError(
          "bad_request",
          `Part at index ${i} must be an object.`,
          400,
        ),
      };
    }

    const partNumberResult = readRequiredInt(item, "partNumber", 1);
    if (!partNumberResult.ok) {
      return partNumberResult;
    }

    const etagResult = readRequiredString(item, "etag");
    if (!etagResult.ok) {
      return etagResult;
    }

    parts.push({
      partNumber: partNumberResult.value,
      etag: etagResult.value,
    });
  }

  return { ok: true, value: parts };
}

function resolveAssetContentType(
  headerValue: string | null,
  key: string,
): string {
  const trimmed = headerValue?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (
    trimmed.length > 0 &&
    trimmed !== "application/octet-stream" &&
    trimmed !== "binary/octet-stream"
  ) {
    return trimmed;
  }

  const lowerKey = key.toLowerCase();
  if (lowerKey.endsWith(".webp")) {
    return "image/webp";
  }
  if (lowerKey.endsWith(".png")) {
    return "image/png";
  }
  if (lowerKey.endsWith(".jpg") || lowerKey.endsWith(".jpeg")) {
    return "image/jpeg";
  }
  return "application/octet-stream";
}
