export const INSTALL_FAILURE_REASONS = [
  "other_source",
  "conflict",
  "version_downgrade",
  "user_cancelled",
  "permission_required",
  "incompatible",
  "storage",
  "invalid_apk",
  "blocked",
  "timeout",
  "verification_failed",
  "download_failed",
  "installer_error",
  "unknown",
] as const;

/** `en` is required; other keys are BCP-47 tags. */
export type Localized<T = string> = { en: T } & Record<string, T>;

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | Array<JsonValue> | JsonObject;

export interface JsonObject {
  [key: string]: JsonValue;
}

/** Slug identifier for a store category (e.g. "emulators", "pc-emulation"). */
export type CategoryId = string;

export type RehostMode = "rehost" | "landing";

export type DownloadIntent = "install" | "update" | "unknown";

export type InstallFailureReason = (typeof INSTALL_FAILURE_REASONS)[number];

export interface InstallFailureReport {
  packageName: string;
  sha256?: string;
  intent?: DownloadIntent;
  reason: InstallFailureReason;
  androidRelease?: string;
  sdkInt?: number;
  buildInfo?: string;
}

export type AppStatus = "draft" | "published" | "delisted";

export type ReleaseState =
  | "candidate"
  | "approved"
  | "quarantined"
  | "superseded"
  | "rejected"
  | "rolled_back";

export type SourceType =
  | "github_release"
  | "json_feed"
  | "html_links"
  | "direct_url"
  | "custom"
  | "none";

export type AssetKind = "icon" | "feature" | "screenshot";

export type AlertSeverity = "critical" | "warning" | "info";

export type AlertStatus = "open" | "acknowledged" | "resolved";

export type JobKind =
  | "ingest"
  | "watch_batch"
  | "validate_app"
  | "process_art"
  | "repair_adapter"
  | "publish";

export type JobStatus =
  | "pending"
  | "running"
  | "succeeded"
  | "failed"
  | "cancelled";

export interface Pointer {
  schemaVersion: 1;
  minClientVersionCode: number;
  generatedAt: string;
  keyId: string;
  catalogUrl: string;
  catalogSha256: string;
  catalogSize: number;
  statsUrl: string;
  signature: string;
}

export interface Catalog {
  schemaVersion: 1;
  /** ISO-8601 UTC. Shown as the catalog date in Settings and About. */
  generatedAt: string;
  /** Normally `https://dl.tshop.../apk`; flipped to `https://cdn.tshop...` by the degrade lever. */
  apkBaseUrl: string;
  /** Current tShop build, for self-update. Null when no client release is published yet. */
  client: ClientRelease | null;
  /** Labels for every tag used by any entry. */
  capabilityTags: Array<CapabilityTag>;
  /** Browse frames in curator sort order; empty categories are omitted. */
  categories: Array<CategoryFrame>;
  /** Every published entry, in global popularity order (rank 1 first). */
  entries: Array<Entry>;
}

export interface CapabilityTag {
  tag: string;
  label: Localized;
}

export interface CategoryFrame {
  id: CategoryId;
  name: Localized;
  /** Package names in frame order: global order filtered to this category, then editorial pins applied. */
  entries: Array<string>;
}

export interface Entry {
  packageName: string;
  slug: string;
  /** 1-based position in the global popularity order. */
  rank: number;
  name: Localized;
  publisher: string;
  category: CategoryId;
  /** Hidden alias keywords matched by on-device search (e.g. console names like "gamecube", "wii", or fork names). */
  searchTags: Array<string>;
  summary: Localized;
  /** Paragraphs. */
  description: Localized<Array<string>>;
  compatNotes: Localized<Array<string>> | null;
  /** Detail's Upstream page action. */
  homepageUrl: string;
  rehostMode: RehostMode;
  /** Set if and only if `rehostMode === 'landing'`. */
  landing: LandingInfo | null;
  /** Active publisher cert SHA-256 fingerprints; empty for landing entries. */
  allowedSigningCerts: Array<string>;
  /** Tags from `capabilityTags`. */
  capabilities: Array<string>;
  /** Composited live by the client; never pre-baked. */
  tile: Tile;
  /** Null makes Detail fall back to the tile backdrop wash. */
  featureUrl: string | null;
  screenshots: Array<Screenshot>;
  /** Latest approved release. Null only for landing entries with no known release. */
  release: Release | null;
  /** Up to the last 5 approved releases, newest first; `changelogs[0]` is `release`. */
  changelogs: Array<Changelog>;
}

export interface LandingInfo {
  reason: Localized;
  url: string;
}

export interface Tile {
  iconUrl: string;
  backdropColors: [string] | [string, string];
  backdropAngle: number;
  iconScale: number;
}

export interface Screenshot {
  thumbUrl: string;
  fullUrl: string;
  width: number;
  height: number;
}

export interface Release {
  /** Null only for metadata-only Landing Page releases. */
  versionCode: number | null;
  versionName: string;
  releasedAt: string;
  variantsAreUserChoice: boolean;
  /** Empty for landing entries. */
  variants: Array<Variant>;
}

export interface Variant {
  sha256: string;
  sizeBytes: number;
  abis: Array<string>;
  minSdk: number;
  targetSdk: number;
  /** Present when `variantsAreUserChoice`; shown in the variant dialog. */
  label: Localized | null;
  note: Localized | null;
  /** Used instead of the tShop URL when Privacy Mode is on. */
  upstreamUrl: string;
}

export interface Changelog {
  versionCode: number | null;
  versionName: string;
  releasedAt: string;
  /** Bullets. */
  notes: Localized<Array<string>>;
}

export interface ClientRelease {
  versionCode: number;
  versionName: string;
  releasedAt: string;
  notes: Localized<Array<string>>;
  sha256: string;
  sizeBytes: number;
  minSdk: number;
  upstreamUrl: string;
}
