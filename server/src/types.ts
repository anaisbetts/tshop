/**
 * Public download Worker bindings.
 * Enforces Trust Boundary #1: strictly ZERO `CATALOG_DB` binding.
 */
export interface DlEnv {
  ANALYTICS_DB: D1Database;
  APKS_BUCKET: R2Bucket;
  ASSETS_BUCKET?: R2Bucket;
}

/**
 * Admin & orchestrator Worker bindings.
 */
export interface AdminEnv {
  CATALOG_DB: D1Database;
  ANALYTICS_DB: D1Database;
  APKS_BUCKET: R2Bucket;
  ASSETS_BUCKET: R2Bucket;
  CF_ACCESS_TEAM_DOMAIN?: string;
  CF_ACCESS_AUD?: string;
  CI_CLIENT_RELEASE_TOKEN?: string;
  DEV_AUTH_MODE?: string;
  TSHOP_ADMIN_HOSTS?: string;
  TSHOP_ADMIN_ORIGIN?: string;
}

/**
 * Combined local development Worker bindings.
 */
export type Env = AdminEnv;

/**
 * Minimal binding set required by static asset routes.
 */
export interface StaticAssetsEnv {
  ASSETS_BUCKET: R2Bucket;
}

/**
 * Minimal ExecutionContext subset compatible with both Cloudflare Workers and Void handlers.
 */
export interface WaitUntilContext {
  waitUntil(promise: Promise<unknown>): void;
}
