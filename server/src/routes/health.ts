import { jsonResponse, methodNotAllowedResponse } from "../http";
import type { AdminEnv } from "../types";

const DEFAULT_ENV = "dev";
const DEFAULT_COMMIT = "local";
const DEV_SERVICE_NAME = "tshop-dev-server";
const STAGING_SERVICE_NAME = "tshop-staging";
const PROD_SERVICE_NAME = "tshop-prod";

export type HealthEnvBindings = Pick<
  AdminEnv,
  "TSHOP_ENV" | "TSHOP_COMMIT" | "TSHOP_DEPLOYED_AT"
>;

export interface HealthResponseBody {
  ok: true;
  service: string;
  env: string;
  commit: string;
  deployedAt: string | null;
}

export function handleHealthRequest(
  request: Request,
  env?: HealthEnvBindings,
): Response {
  const payload = buildHealthPayload(env);
  if (request.method === "HEAD") {
    const response = jsonResponse(payload, 200, {
      "Cache-Control": "no-store",
    });
    return new Response(null, { status: 200, headers: response.headers });
  }
  if (request.method !== "GET") {
    return methodNotAllowedResponse();
  }
  return jsonResponse(payload, 200, {
    "Cache-Control": "no-store",
  });
}

export function buildHealthPayload(
  env?: HealthEnvBindings,
): HealthResponseBody {
  const runtimeEnv = normalizeBinding(env?.TSHOP_ENV) ?? DEFAULT_ENV;
  const commit = normalizeBinding(env?.TSHOP_COMMIT) ?? DEFAULT_COMMIT;
  const deployedAt = normalizeBinding(env?.TSHOP_DEPLOYED_AT) ?? null;

  return {
    ok: true,
    service: resolveServiceName(runtimeEnv),
    env: runtimeEnv,
    commit,
    deployedAt,
  };
}

function resolveServiceName(runtimeEnv: string): string {
  switch (runtimeEnv.toLowerCase()) {
    case "production":
    case "prod":
      return PROD_SERVICE_NAME;
    case "staging":
      return STAGING_SERVICE_NAME;
    default:
      return DEV_SERVICE_NAME;
  }
}

function normalizeBinding(value: string | undefined): string | null {
  if (value === undefined) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}
