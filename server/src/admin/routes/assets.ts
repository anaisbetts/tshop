import type {
  AssetKind,
  CreateAssetResponse,
  DeleteAssetResponse,
  ListAssetsResponse,
} from "@tshop/shared";
import {
  isValidArtFilename,
  isValidAssetUploadKey,
  isValidSha256,
} from "@tshop/shared";
import { applyCorsHeaders } from "../../http";
import type { AdminEnv } from "../../types";
import { recordAuditLog } from "../audit";
import type { AuthContext } from "../auth";
import {
  adminError,
  adminJson,
  adminMethodNotAllowed,
  executeSql,
  nowIso,
  parseJsonObjectBody,
  queryAll,
  queryOne,
  readOptionalNullableString,
  readRequiredInt,
  readRequiredString,
} from "../http";
import type { ParseResult } from "../http";
import { getAppRow, mapAppAssetRow } from "../mappers";
import type { AppAssetDbRow } from "../mappers";

const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";

const SELECT_ASSETS_FOR_APP_SQL = `SELECT *
FROM app_assets
WHERE package_name = ?
ORDER BY kind ASC, sort_order ASC, id ASC`;

const SELECT_ASSET_BY_ID_SQL = `SELECT *
FROM app_assets
WHERE id = ?
  AND package_name = ?
LIMIT 1`;

const SELECT_MAX_SORT_ORDER_SQL = `SELECT MAX(sort_order) AS max_sort_order
FROM app_assets
WHERE package_name = ?
  AND kind = ?`;

const DELETE_SINGLETON_ASSET_SQL = `DELETE FROM app_assets
WHERE package_name = ?
  AND kind = ?`;

const INSERT_ASSET_SQL = `INSERT INTO app_assets (
  package_name,
  kind,
  sort_order,
  raw_r2_key,
  webp_sha256,
  thumb_webp_sha256,
  width,
  height,
  source_url,
  rights_basis,
  created_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
RETURNING *`;

const DELETE_ASSET_SQL = `DELETE FROM app_assets
WHERE id = ?
  AND package_name = ?`;

export async function handleStreamAdminArt(
  request: Request,
  env: AdminEnv,
  filename: string,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return adminMethodNotAllowed("GET, HEAD");
  }

  if (!isValidArtFilename(filename)) {
    return adminError(
      "bad_request",
      `Invalid art filename "${filename}".`,
      400,
    );
  }

  const key = `public/art/${filename}`;
  if (request.method === "HEAD") {
    const head = await env.ASSETS_BUCKET.head(key);
    if (head === null) {
      return adminError("not_found", `Art file "${filename}" not found.`, 404);
    }
    const headers = buildArtHeaders(head, filename);
    return new Response(null, { status: 200, headers });
  }

  const object = await env.ASSETS_BUCKET.get(key);
  if (object === null) {
    return adminError("not_found", `Art file "${filename}" not found.`, 404);
  }

  const headers = buildArtHeaders(object, filename);
  return new Response(object.body, { status: 200, headers });
}

export async function handleAppAssetsCollection(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
  packageName: string,
): Promise<Response> {
  switch (request.method) {
    case "GET":
      return listAssets(env, packageName);
    case "POST":
      return createAsset(request, env, auth, packageName);
    default:
      return adminMethodNotAllowed("GET, POST");
  }
}

export async function handleDeleteAppAsset(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
  packageName: string,
  assetId: number,
): Promise<Response> {
  if (request.method !== "DELETE") {
    return adminMethodNotAllowed("DELETE");
  }

  const appRow = await getAppRow(env.CATALOG_DB, packageName);
  if (appRow === null) {
    return adminError("not_found", `App "${packageName}" not found.`, 404);
  }

  const existing = await queryOne<AppAssetDbRow>(
    env.CATALOG_DB,
    SELECT_ASSET_BY_ID_SQL,
    [assetId, packageName],
  );
  if (existing === null) {
    return adminError(
      "not_found",
      `Asset ${assetId} not found for "${packageName}".`,
      404,
    );
  }

  await executeSql(env.CATALOG_DB, DELETE_ASSET_SQL, [assetId, packageName]);
  await recordAuditLog(env.CATALOG_DB, {
    actor: auth.actor,
    action: "asset.delete",
    targetType: "app_asset",
    targetId: String(assetId),
    diff: {
      packageName,
      kind: existing.kind,
      webpSha256: existing.webp_sha256,
    },
  });

  const payload: DeleteAssetResponse = { deleted: true, assetId };
  return adminJson(payload, 200);
}

async function listAssets(
  env: AdminEnv,
  packageName: string,
): Promise<Response> {
  const appRow = await getAppRow(env.CATALOG_DB, packageName);
  if (appRow === null) {
    return adminError("not_found", `App "${packageName}" not found.`, 404);
  }

  const rows = await queryAll<AppAssetDbRow>(
    env.CATALOG_DB,
    SELECT_ASSETS_FOR_APP_SQL,
    [packageName],
  );
  const payload: ListAssetsResponse = { assets: rows.map(mapAppAssetRow) };
  return adminJson(payload, 200);
}

async function createAsset(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
  packageName: string,
): Promise<Response> {
  const appRow = await getAppRow(env.CATALOG_DB, packageName);
  if (appRow === null) {
    return adminError("not_found", `App "${packageName}" not found.`, 404);
  }

  const bodyResult = await parseJsonObjectBody(request);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const body = bodyResult.value;

  const kindResult = parseAssetKind(body.kind);
  if (!kindResult.ok) {
    return kindResult.response;
  }

  const rawR2KeyResult = readRequiredString(body, "rawR2Key");
  if (!rawR2KeyResult.ok) {
    return rawR2KeyResult.response;
  }
  if (!isValidAssetUploadKey(rawR2KeyResult.value)) {
    return adminError(
      "validation_failed",
      `Invalid rawR2Key "${rawR2KeyResult.value}".`,
      400,
    );
  }

  const webpShaResult = readRequiredString(body, "webpSha256");
  if (!webpShaResult.ok) {
    return webpShaResult.response;
  }
  const webpSha256 = webpShaResult.value.toLowerCase();
  if (!isValidSha256(webpSha256) && !isValidArtFilename(webpSha256)) {
    return adminError(
      "validation_failed",
      `Invalid webpSha256 "${webpShaResult.value}".`,
      400,
    );
  }

  const thumbResult = readOptionalNullableString(body, "thumbWebpSha256");
  if (!thumbResult.ok) {
    return thumbResult.response;
  }
  let thumbWebpSha256: string | null = null;
  if (thumbResult.value !== undefined && thumbResult.value !== null) {
    const normalizedThumb = thumbResult.value.trim().toLowerCase();
    if (
      normalizedThumb.length > 0 &&
      !isValidSha256(normalizedThumb) &&
      !isValidArtFilename(normalizedThumb)
    ) {
      return adminError(
        "validation_failed",
        `Invalid thumbWebpSha256 "${thumbResult.value}".`,
        400,
      );
    }
    thumbWebpSha256 = normalizedThumb.length > 0 ? normalizedThumb : null;
  }

  const widthResult = readRequiredInt(body, "width", 1);
  if (!widthResult.ok) {
    return widthResult.response;
  }

  const heightResult = readRequiredInt(body, "height", 1);
  if (!heightResult.ok) {
    return heightResult.response;
  }

  const sourceUrlResult = readRequiredString(body, "sourceUrl");
  if (!sourceUrlResult.ok) {
    return sourceUrlResult.response;
  }

  const rightsBasisResult = readRequiredString(body, "rightsBasis");
  if (!rightsBasisResult.ok) {
    return rightsBasisResult.response;
  }

  let sortOrder: number;
  if (body.sortOrder !== undefined) {
    const sortOrderResult = readRequiredInt(body, "sortOrder", 0);
    if (!sortOrderResult.ok) {
      return sortOrderResult.response;
    }
    sortOrder = sortOrderResult.value;
  } else if (kindResult.value === "screenshot") {
    const maxRow = await queryOne<{ max_sort_order: number | null }>(
      env.CATALOG_DB,
      SELECT_MAX_SORT_ORDER_SQL,
      [packageName, kindResult.value],
    );
    sortOrder =
      maxRow?.max_sort_order === null || maxRow?.max_sort_order === undefined
        ? 0
        : Number(maxRow.max_sort_order) + 1;
  } else {
    sortOrder = 0;
  }

  if (kindResult.value === "icon" || kindResult.value === "feature") {
    await executeSql(env.CATALOG_DB, DELETE_SINGLETON_ASSET_SQL, [
      packageName,
      kindResult.value,
    ]);
  }

  const now = nowIso();
  const inserted = await queryOne<AppAssetDbRow>(
    env.CATALOG_DB,
    INSERT_ASSET_SQL,
    [
      packageName,
      kindResult.value,
      sortOrder,
      rawR2KeyResult.value,
      webpSha256,
      thumbWebpSha256,
      widthResult.value,
      heightResult.value,
      sourceUrlResult.value,
      rightsBasisResult.value,
      now,
    ],
  );
  if (inserted === null) {
    return adminError("internal_error", "Failed to create app asset.", 500);
  }

  const asset = mapAppAssetRow(inserted);
  await recordAuditLog(env.CATALOG_DB, {
    actor: auth.actor,
    action: "asset.add",
    targetType: "app_asset",
    targetId: String(asset.id),
    diff: {
      packageName,
      kind: asset.kind,
      sortOrder: asset.sortOrder,
      webpSha256: asset.webpSha256,
      thumbWebpSha256: asset.thumbWebpSha256,
    },
    createdAt: now,
  });

  const payload: CreateAssetResponse = { asset };
  return adminJson(payload, 201);
}

function buildArtHeaders(object: R2Object, filename: string): Headers {
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("Content-Type", artContentType(filename));
  headers.set("Cache-Control", IMMUTABLE_CACHE_CONTROL);
  headers.set("ETag", object.httpEtag);
  headers.set("Content-Length", String(object.size));
  applyCorsHeaders(headers);
  return headers;
}

function artContentType(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".webp")) {
    return "image/webp";
  }
  if (lower.endsWith(".png")) {
    return "image/png";
  }
  return "image/jpeg";
}

function parseAssetKind(value: unknown): ParseResult<AssetKind> {
  switch (value) {
    case "icon":
    case "feature":
    case "screenshot":
      return { ok: true, value };
    default:
      return {
        ok: false,
        response: adminError(
          "bad_request",
          'Field "kind" must be one of: icon, feature, screenshot.',
          400,
        ),
      };
  }
}
