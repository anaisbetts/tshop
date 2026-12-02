import type {
  DeleteCategoryResponse,
  GetCategoryResponse,
  ListCategoriesResponse,
  MutateCategoryResponse,
} from "@tshop/shared";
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
  readCategoryId,
  readLocalizedString,
  readOptionalInt,
  readOptionalString,
  toJsonObject,
} from "../http";
import { getCategoryRow, mapCategoryRow } from "../mappers";
import type { CategoryDbRow } from "../mappers";

const DEFAULT_SORT_ORDER_STEP = 10;

const SELECT_CATEGORIES_SQL = `SELECT *
FROM categories
ORDER BY sort_order ASC, id ASC`;

const SELECT_MAX_SORT_ORDER_SQL = `SELECT MAX(sort_order) AS max_sort_order
FROM categories`;

const INSERT_CATEGORY_SQL = `INSERT INTO categories (
  id,
  name_i18n,
  description_i18n,
  sort_order,
  created_at,
  updated_at
) VALUES (?, ?, ?, ?, ?, ?)
RETURNING *`;

const SELECT_APPS_IN_CATEGORY_SQL = `SELECT package_name
FROM apps
WHERE primary_category = ?
ORDER BY package_name ASC`;

interface MaxSortOrderRow {
  max_sort_order: number | null;
}

export async function handleCategoriesCollection(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
): Promise<Response> {
  switch (request.method) {
    case "GET":
      return listCategories(env);
    case "POST":
      return createCategory(request, env, auth);
    default:
      return adminMethodNotAllowed("GET, POST");
  }
}

export async function handleCategoryItem(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
  categoryId: string,
): Promise<Response> {
  switch (request.method) {
    case "GET":
      return getCategory(env, categoryId);
    case "PATCH":
      return updateCategory(request, env, auth, categoryId);
    case "DELETE":
      return deleteCategory(env, auth, categoryId);
    default:
      return adminMethodNotAllowed("GET, PATCH, DELETE");
  }
}

async function listCategories(env: AdminEnv): Promise<Response> {
  const rows = await queryAll<CategoryDbRow>(
    env.CATALOG_DB,
    SELECT_CATEGORIES_SQL,
  );
  const payload: ListCategoriesResponse = {
    categories: rows.map(mapCategoryRow),
  };
  return adminJson(payload, 200);
}

async function getCategory(
  env: AdminEnv,
  categoryId: string,
): Promise<Response> {
  const row = await getCategoryRow(env.CATALOG_DB, categoryId);
  if (row === null) {
    return adminError("not_found", `Category "${categoryId}" not found.`, 404);
  }
  const payload: GetCategoryResponse = { category: mapCategoryRow(row) };
  return adminJson(payload, 200);
}

async function createCategory(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
): Promise<Response> {
  const bodyResult = await parseJsonObjectBody(request);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const body = bodyResult.value;

  const idResult = readCategoryId(body.id, "id");
  if (!idResult.ok) {
    return idResult.response;
  }

  const nameResult = readLocalizedString(body.name, "name");
  if (!nameResult.ok) {
    return nameResult.response;
  }

  const descriptionResult =
    body.description === undefined || body.description === null
      ? { ok: true as const, value: null }
      : readLocalizedString(body.description, "description");
  if (!descriptionResult.ok) {
    return descriptionResult.response;
  }

  const sortOrderResult = readOptionalInt(body, "sortOrder");
  if (!sortOrderResult.ok) {
    return sortOrderResult.response;
  }

  const existing = await getCategoryRow(env.CATALOG_DB, idResult.value);
  if (existing !== null) {
    return adminError(
      "conflict",
      `Category "${idResult.value}" already exists.`,
      409,
    );
  }

  let sortOrder = sortOrderResult.value;
  if (sortOrder === undefined) {
    const maxRow = await queryOne<MaxSortOrderRow>(
      env.CATALOG_DB,
      SELECT_MAX_SORT_ORDER_SQL,
    );
    const currentMax =
      maxRow?.max_sort_order === null || maxRow?.max_sort_order === undefined
        ? 0
        : Number(maxRow.max_sort_order);
    sortOrder = currentMax + DEFAULT_SORT_ORDER_STEP;
  }

  const now = nowIso();
  const inserted = await queryOne<CategoryDbRow>(
    env.CATALOG_DB,
    INSERT_CATEGORY_SQL,
    [
      idResult.value,
      JSON.stringify(nameResult.value),
      descriptionResult.value === null
        ? null
        : JSON.stringify(descriptionResult.value),
      sortOrder,
      now,
      now,
    ],
  );
  if (inserted === null) {
    return adminError("internal_error", "Failed to create category.", 500);
  }

  const category = mapCategoryRow(inserted);
  await recordAuditLog(env.CATALOG_DB, {
    actor: auth.actor,
    action: "category.create",
    targetType: "category",
    targetId: category.id,
    diff: toJsonObject(category),
    createdAt: now,
  });

  const payload: MutateCategoryResponse = { category };
  return adminJson(payload, 201);
}

async function updateCategory(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
  categoryId: string,
): Promise<Response> {
  const existing = await getCategoryRow(env.CATALOG_DB, categoryId);
  if (existing === null) {
    return adminError("not_found", `Category "${categoryId}" not found.`, 404);
  }

  const bodyResult = await parseJsonObjectBody(request);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const body = bodyResult.value;

  const reasonResult = readOptionalString(body, "reason");
  if (!reasonResult.ok) {
    return reasonResult.response;
  }
  const trimmedReason =
    reasonResult.value !== undefined && reasonResult.value.trim().length > 0
      ? reasonResult.value.trim()
      : null;

  const assignments: Array<string> = [];
  const params: Array<unknown> = [];

  if (body.name !== undefined) {
    const parsed = readLocalizedString(body.name, "name");
    if (!parsed.ok) {
      return parsed.response;
    }
    assignments.push("name_i18n = ?");
    params.push(JSON.stringify(parsed.value));
  }

  if (body.description !== undefined) {
    if (body.description === null) {
      assignments.push("description_i18n = NULL");
    } else {
      const parsed = readLocalizedString(body.description, "description");
      if (!parsed.ok) {
        return parsed.response;
      }
      assignments.push("description_i18n = ?");
      params.push(JSON.stringify(parsed.value));
    }
  }

  if (body.sortOrder !== undefined) {
    const parsed = readOptionalInt(body, "sortOrder");
    if (!parsed.ok) {
      return parsed.response;
    }
    assignments.push("sort_order = ?");
    params.push(parsed.value);
  }

  if (assignments.length === 0) {
    return adminError(
      "bad_request",
      "At least one updatable field must be provided.",
      400,
    );
  }

  const now = nowIso();
  assignments.push("updated_at = ?");
  params.push(now, categoryId);

  const sql = `UPDATE categories SET ${assignments.join(", ")} WHERE id = ? RETURNING *`;
  const updated = await queryOne<CategoryDbRow>(env.CATALOG_DB, sql, params);
  if (updated === null) {
    return adminError("not_found", `Category "${categoryId}" not found.`, 404);
  }

  const before = mapCategoryRow(existing);
  const after = mapCategoryRow(updated);
  await recordAuditLog(env.CATALOG_DB, {
    actor: auth.actor,
    action: "category.update",
    targetType: "category",
    targetId: categoryId,
    reason: trimmedReason,
    diff: {
      before: toJsonObject(before),
      after: toJsonObject(after),
    },
    createdAt: now,
  });

  const payload: MutateCategoryResponse = { category: after };
  return adminJson(payload, 200);
}

async function deleteCategory(
  env: AdminEnv,
  auth: AuthContext,
  categoryId: string,
): Promise<Response> {
  const existing = await getCategoryRow(env.CATALOG_DB, categoryId);
  if (existing === null) {
    return adminError("not_found", `Category "${categoryId}" not found.`, 404);
  }

  const referencingRows = await queryAll<{ package_name: string }>(
    env.CATALOG_DB,
    SELECT_APPS_IN_CATEGORY_SQL,
    [categoryId],
  );
  if (referencingRows.length > 0) {
    const referencingApps = referencingRows.map((row) => row.package_name);
    return adminError(
      "conflict",
      `Category "${categoryId}" is still used by: ${referencingApps.join(", ")}.`,
      409,
      { referencingApps },
    );
  }

  await executeSql(env.CATALOG_DB, "DELETE FROM categories WHERE id = ?", [
    categoryId,
  ]);

  await recordAuditLog(env.CATALOG_DB, {
    actor: auth.actor,
    action: "category.delete",
    targetType: "category",
    targetId: categoryId,
    diff: { deletedCategory: toJsonObject(mapCategoryRow(existing)) },
  });

  const payload: DeleteCategoryResponse = { deleted: true, id: categoryId };
  return adminJson(payload, 200);
}
