import type { JsonObject } from "@tshop/shared";
import { executeSql, nowIso } from "./http";

const INSERT_AUDIT_LOG_SQL = `INSERT INTO audit_log (
  actor,
  action,
  target_type,
  target_id,
  reason,
  diff_json,
  created_at
) VALUES (?, ?, ?, ?, ?, ?, ?)`;

export interface AuditLogInput {
  actor: string;
  action: string;
  targetType: string;
  targetId: string;
  reason?: string | null;
  diff?: JsonObject;
  createdAt?: string;
}

export async function recordAuditLog(
  db: D1Database,
  input: AuditLogInput,
): Promise<void> {
  await executeSql(db, INSERT_AUDIT_LOG_SQL, [
    input.actor,
    input.action,
    input.targetType,
    input.targetId,
    input.reason ?? null,
    JSON.stringify(input.diff ?? {}),
    input.createdAt ?? nowIso(),
  ]);
}
