/**
 * Download handler bindings.
 */
export interface DlEnv {
  ANALYTICS_DB: D1Database;
  APKS_BUCKET: R2Bucket;
  ASSETS_BUCKET?: R2Bucket;
}

/**
 * Unified tShop Worker bindings (public storefront, downloads, and Bearer-gated Admin API).
 */
export interface AdminEnv {
  CATALOG_DB: D1Database;
  ANALYTICS_DB: D1Database;
  APKS_BUCKET: R2Bucket;
  ASSETS_BUCKET: R2Bucket;
  EMAIL?: SendEmail;
  SUGGESTION_TO_EMAIL?: string;
  SUGGESTION_FROM_EMAIL?: string;
  CF_ACCESS_TEAM_DOMAIN?: string;
  CF_ACCESS_AUD?: string;
  CI_CLIENT_RELEASE_TOKEN?: string;
  CATALOG_SYNC_TOKEN?: string;
  DEV_AUTH_MODE?: string;
  TSHOP_ENV?: string;
  TSHOP_COMMIT?: string;
  TSHOP_DEPLOYED_AT?: string;
}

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
