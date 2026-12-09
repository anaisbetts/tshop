export {};

declare global {
  interface VoidGeneratedEnvBindings {
    EMAIL?: SendEmail;
    SUGGESTION_TO_EMAIL?: string;
    SUGGESTION_FROM_EMAIL?: string;
    CF_ACCESS_TEAM_DOMAIN?: string;
    CF_ACCESS_AUD?: string;
    CI_CLIENT_RELEASE_TOKEN?: string;
    CATALOG_SYNC_TOKEN?: string;
    DEV_AUTH_MODE?: string;
    TSHOP_ADMIN_HOSTS?: string;
    TSHOP_ADMIN_ORIGIN?: string;
    TSHOP_ENV?: string;
    TSHOP_COMMIT?: string;
    TSHOP_DEPLOYED_AT?: string;
  }
}
