import type {
  AddCertResponse,
  ListCertsResponse,
  RevokeCertResponse,
} from "@tshop/shared";
import { isValidSha256 } from "@tshop/shared";
import type { AdminEnv } from "../../types";
import { recordAuditLog } from "../audit";
import type { AuthContext } from "../auth";
import {
  adminError,
  adminJson,
  adminMethodNotAllowed,
  nowIso,
  parseJsonObjectBody,
  queryAll,
  queryOne,
  readRequiredReason,
  readRequiredString,
} from "../http";
import { getAppRow, mapAppCertRow } from "../mappers";
import type { AppCertDbRow } from "../mappers";

const SELECT_CERTS_FOR_APP_SQL = `SELECT *
FROM app_certs
WHERE package_name = ?
ORDER BY id ASC`;

const SELECT_ACTIVE_CERT_BY_FINGERPRINT_SQL = `SELECT *
FROM app_certs
WHERE package_name = ?
  AND sha256_fingerprint = ?
  AND active = 1
LIMIT 1`;

const SELECT_CERT_BY_ID_SQL = `SELECT *
FROM app_certs
WHERE id = ?
  AND package_name = ?
LIMIT 1`;

const INSERT_CERT_SQL = `INSERT INTO app_certs (
  package_name,
  sha256_fingerprint,
  label,
  active,
  added_reason,
  added_by,
  created_at,
  revoked_at,
  revoked_reason
) VALUES (?, ?, ?, 1, ?, ?, ?, NULL, NULL)
RETURNING *`;

const REVOKE_CERT_SQL = `UPDATE app_certs
SET active = 0, revoked_at = ?, revoked_reason = ?
WHERE id = ?
  AND package_name = ?
RETURNING *`;

export async function handleAppCertsCollection(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
  packageName: string,
): Promise<Response> {
  switch (request.method) {
    case "GET":
      return listCerts(env, packageName);
    case "POST":
      return addCert(request, env, auth, packageName);
    default:
      return adminMethodNotAllowed("GET, POST");
  }
}

export async function handleRevokeAppCert(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
  packageName: string,
  certId: number,
): Promise<Response> {
  if (request.method !== "POST") {
    return adminMethodNotAllowed("POST");
  }

  const appRow = await getAppRow(env.CATALOG_DB, packageName);
  if (appRow === null) {
    return adminError("not_found", `App "${packageName}" not found.`, 404);
  }

  const bodyResult = await parseJsonObjectBody(request);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }

  const reasonResult = readRequiredReason(bodyResult.value);
  if (!reasonResult.ok) {
    return reasonResult.response;
  }

  const existing = await queryOne<AppCertDbRow>(
    env.CATALOG_DB,
    SELECT_CERT_BY_ID_SQL,
    [certId, packageName],
  );
  if (existing === null) {
    return adminError(
      "not_found",
      `Signing cert ${certId} not found for "${packageName}".`,
      404,
    );
  }

  if (Number(existing.active) === 0) {
    return adminError(
      "conflict",
      `Signing cert ${certId} is already revoked.`,
      409,
    );
  }

  const now = nowIso();
  const updated = await queryOne<AppCertDbRow>(
    env.CATALOG_DB,
    REVOKE_CERT_SQL,
    [now, reasonResult.value, certId, packageName],
  );
  if (updated === null) {
    return adminError("internal_error", "Failed to revoke signing cert.", 500);
  }

  const cert = mapAppCertRow(updated);
  await recordAuditLog(env.CATALOG_DB, {
    actor: auth.actor,
    action: "cert.revoke",
    targetType: "app_cert",
    targetId: String(cert.id),
    reason: reasonResult.value,
    diff: {
      packageName,
      sha256Fingerprint: cert.sha256Fingerprint,
      label: cert.label,
    },
    createdAt: now,
  });

  const payload: RevokeCertResponse = { cert };
  return adminJson(payload, 200);
}

export async function insertActiveCert(
  db: D1Database,
  input: {
    packageName: string;
    sha256Fingerprint: string;
    label: string;
    reason: string;
    actor: string;
    createdAt: string;
  },
): Promise<AppCertDbRow | null> {
  return queryOne<AppCertDbRow>(db, INSERT_CERT_SQL, [
    input.packageName,
    input.sha256Fingerprint,
    input.label,
    input.reason,
    input.actor,
    input.createdAt,
  ]);
}

export async function findActiveCertByFingerprint(
  db: D1Database,
  packageName: string,
  sha256Fingerprint: string,
): Promise<AppCertDbRow | null> {
  return queryOne<AppCertDbRow>(db, SELECT_ACTIVE_CERT_BY_FINGERPRINT_SQL, [
    packageName,
    sha256Fingerprint,
  ]);
}

async function listCerts(
  env: AdminEnv,
  packageName: string,
): Promise<Response> {
  const appRow = await getAppRow(env.CATALOG_DB, packageName);
  if (appRow === null) {
    return adminError("not_found", `App "${packageName}" not found.`, 404);
  }

  const rows = await queryAll<AppCertDbRow>(
    env.CATALOG_DB,
    SELECT_CERTS_FOR_APP_SQL,
    [packageName],
  );
  const payload: ListCertsResponse = { certs: rows.map(mapAppCertRow) };
  return adminJson(payload, 200);
}

async function addCert(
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

  const fpResult = readRequiredString(bodyResult.value, "sha256Fingerprint");
  if (!fpResult.ok) {
    return fpResult.response;
  }
  const normalizedFingerprint = fpResult.value.toLowerCase();
  if (!isValidSha256(normalizedFingerprint)) {
    return adminError(
      "validation_failed",
      `Invalid sha256Fingerprint "${fpResult.value}". Expected 64 lowercase hex characters.`,
      400,
    );
  }

  const labelResult = readRequiredString(bodyResult.value, "label");
  if (!labelResult.ok) {
    return labelResult.response;
  }

  const reasonResult = readRequiredReason(bodyResult.value);
  if (!reasonResult.ok) {
    return reasonResult.response;
  }

  const duplicate = await findActiveCertByFingerprint(
    env.CATALOG_DB,
    packageName,
    normalizedFingerprint,
  );
  if (duplicate !== null) {
    return adminError(
      "conflict",
      `Active signing cert ${normalizedFingerprint} already exists for "${packageName}".`,
      409,
    );
  }

  const now = nowIso();
  const inserted = await insertActiveCert(env.CATALOG_DB, {
    packageName,
    sha256Fingerprint: normalizedFingerprint,
    label: labelResult.value,
    reason: reasonResult.value,
    actor: auth.actor,
    createdAt: now,
  });
  if (inserted === null) {
    return adminError("internal_error", "Failed to add signing cert.", 500);
  }

  const cert = mapAppCertRow(inserted);
  await recordAuditLog(env.CATALOG_DB, {
    actor: auth.actor,
    action: "cert.add",
    targetType: "app_cert",
    targetId: String(cert.id),
    reason: reasonResult.value,
    diff: {
      packageName,
      sha256Fingerprint: cert.sha256Fingerprint,
      label: cert.label,
    },
    createdAt: now,
  });

  const payload: AddCertResponse = { cert };
  return adminJson(payload, 201);
}
