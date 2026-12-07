import { isValidCategoryId, isValidSha256 } from "./admin-api";
import type {
  PublishCapabilityTagRow,
  PublishCategoryRow,
  PublishHistoryRecord,
  VerifyApkResult,
} from "./admin-api";
import type { Catalog, CategoryId, Entry, JsonObject } from "./types";

const MAX_ALLOWED_ENTRY_DROP_RATIO = 0.1;
const MIN_ABSOLUTE_ENTRY_DROP_TO_BLOCK = 2;
const ART_URL_PREFIX = "/art/";

export type InvariantId =
  | "catalog_schema"
  | "apk_existence"
  | "entry_count_drop"
  | "monotonic_generated_at"
  | "capability_tags"
  | "entry_completeness";

export interface InvariantViolation {
  invariant: InvariantId;
  message: string;
  packageName?: string;
  details?: JsonObject;
}

export interface PublishInvariantsInput {
  catalog: Catalog;
  minClientVersionCode: number;
  categoryDefinitions: ReadonlyArray<PublishCategoryRow>;
  capabilityTagDefinitions: ReadonlyArray<PublishCapabilityTagRow>;
  verifiedApks: ReadonlyArray<VerifyApkResult>;
  previousPublish: PublishHistoryRecord | null;
  allowEntryDrop?: boolean;
}

export interface PublishInvariantsResult {
  ok: boolean;
  violations: Array<InvariantViolation>;
}

export class PublishInvariantError extends Error {
  readonly violations: ReadonlyArray<InvariantViolation>;

  constructor(violations: ReadonlyArray<InvariantViolation>) {
    const summary = violations
      .map((v) => `[${v.invariant}] ${v.message}`)
      .join("\n");
    super(
      `Publish blocked by ${violations.length} invariant violation(s):\n${summary}`,
    );
    this.name = "PublishInvariantError";
    this.violations = violations;
  }
}

export function checkPublishInvariants(
  input: PublishInvariantsInput,
): PublishInvariantsResult {
  const violations: Array<InvariantViolation> = [];

  checkCatalogSchema(input.catalog, input.categoryDefinitions, violations);
  checkApkExistence(input.catalog, input.verifiedApks, violations);
  checkEntryCountDrop(
    input.catalog,
    input.previousPublish,
    input.allowEntryDrop ?? false,
    violations,
  );
  checkMonotonicGeneratedAt(input.catalog, input.previousPublish, violations);
  checkCapabilityTags(
    input.catalog,
    input.capabilityTagDefinitions,
    input.minClientVersionCode,
    violations,
  );
  checkEntryCompleteness(input.catalog, violations);

  return {
    ok: violations.length === 0,
    violations,
  };
}

export function assertPublishInvariants(input: PublishInvariantsInput): void {
  const result = checkPublishInvariants(input);
  if (!result.ok) {
    throw new PublishInvariantError(result.violations);
  }
}

function checkCatalogSchema(
  catalog: Catalog,
  categoryDefinitions: ReadonlyArray<PublishCategoryRow>,
  violations: Array<InvariantViolation>,
): void {
  const categoryOrderRank = new Map<CategoryId, number>();
  const sortedCategoryDefs = [...categoryDefinitions].sort((a, b) => {
    if (a.sort_order !== b.sort_order) {
      return a.sort_order - b.sort_order;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  for (let index = 0; index < sortedCategoryDefs.length; index++) {
    categoryOrderRank.set(sortedCategoryDefs[index].id, index);
  }
  if (catalog.schemaVersion !== 1) {
    violations.push({
      invariant: "catalog_schema",
      message: `Expected schemaVersion 1, got ${String(catalog.schemaVersion)}.`,
    });
  }

  if (
    typeof catalog.generatedAt !== "string" ||
    Number.isNaN(Date.parse(catalog.generatedAt))
  ) {
    violations.push({
      invariant: "catalog_schema",
      message: `Invalid generatedAt timestamp "${String(catalog.generatedAt)}".`,
    });
  }

  if (
    typeof catalog.apkBaseUrl !== "string" ||
    catalog.apkBaseUrl.trim().length === 0
  ) {
    violations.push({
      invariant: "catalog_schema",
      message: "Catalog apkBaseUrl must be a non-empty string.",
    });
  }

  const seenPackages = new Map<string, Entry>();
  const seenSlugs = new Set<string>();

  for (let index = 0; index < catalog.entries.length; index++) {
    const entry = catalog.entries[index];
    const expectedRank = index + 1;

    if (entry.rank !== expectedRank) {
      violations.push({
        invariant: "catalog_schema",
        packageName: entry.packageName,
        message: `Entry "${entry.packageName}" has rank ${entry.rank}, expected ${expectedRank}.`,
      });
    }

    if (seenPackages.has(entry.packageName)) {
      violations.push({
        invariant: "catalog_schema",
        packageName: entry.packageName,
        message: `Duplicate packageName "${entry.packageName}" in catalog entries.`,
      });
    } else {
      seenPackages.set(entry.packageName, entry);
    }

    if (seenSlugs.has(entry.slug)) {
      violations.push({
        invariant: "catalog_schema",
        packageName: entry.packageName,
        message: `Duplicate slug "${entry.slug}" in catalog entries.`,
      });
    } else {
      seenSlugs.add(entry.slug);
    }

    if (
      !isValidCategoryId(entry.category) ||
      !categoryOrderRank.has(entry.category)
    ) {
      violations.push({
        invariant: "catalog_schema",
        packageName: entry.packageName,
        message: `Entry "${entry.packageName}" has unknown or invalid category "${String(entry.category)}".`,
      });
    }

    if (entry.name.en.trim().length === 0) {
      violations.push({
        invariant: "catalog_schema",
        packageName: entry.packageName,
        message: `Entry "${entry.packageName}" has empty name.en.`,
      });
    }

    if (entry.summary.en.trim().length === 0) {
      violations.push({
        invariant: "catalog_schema",
        packageName: entry.packageName,
        message: `Entry "${entry.packageName}" has empty summary.en.`,
      });
    }

    if (
      !Array.isArray(entry.description.en) ||
      entry.description.en.length === 0
    ) {
      violations.push({
        invariant: "catalog_schema",
        packageName: entry.packageName,
        message: `Entry "${entry.packageName}" must have at least one description.en paragraph.`,
      });
    }

    if (entry.homepageUrl.trim().length === 0) {
      violations.push({
        invariant: "catalog_schema",
        packageName: entry.packageName,
        message: `Entry "${entry.packageName}" has empty homepageUrl.`,
      });
    }

    if (
      entry.tile.iconUrl.trim().length === 0 ||
      !entry.tile.iconUrl.startsWith(ART_URL_PREFIX)
    ) {
      violations.push({
        invariant: "catalog_schema",
        packageName: entry.packageName,
        message: `Entry "${entry.packageName}" has invalid tile.iconUrl "${entry.tile.iconUrl}".`,
      });
    }

    if (
      entry.tile.backdropColors.length < 1 ||
      entry.tile.backdropColors.length > 2
    ) {
      violations.push({
        invariant: "catalog_schema",
        packageName: entry.packageName,
        message: `Entry "${entry.packageName}" must have 1 or 2 tile.backdropColors.`,
      });
    }

    if (
      !Number.isFinite(entry.tile.backdropAngle) ||
      !Number.isFinite(entry.tile.iconScale) ||
      entry.tile.iconScale <= 0
    ) {
      violations.push({
        invariant: "catalog_schema",
        packageName: entry.packageName,
        message: `Entry "${entry.packageName}" has invalid tile.backdropAngle or tile.iconScale.`,
      });
    }
  }

  const seenCategoryIds = new Set<CategoryId>();
  const framedPackages = new Set<string>();
  let previousOrderRank = -1;

  for (const frame of catalog.categories) {
    const orderRank = categoryOrderRank.get(frame.id);
    if (!isValidCategoryId(frame.id) || orderRank === undefined) {
      violations.push({
        invariant: "catalog_schema",
        message: `Category frame has unknown or invalid id "${String(frame.id)}".`,
      });
      continue;
    }

    if (orderRank < previousOrderRank) {
      violations.push({
        invariant: "catalog_schema",
        message: `Category frame "${frame.id}" is out of sort_order sequence.`,
      });
    }
    previousOrderRank = orderRank;

    if (frame.name.en.trim().length === 0) {
      violations.push({
        invariant: "catalog_schema",
        message: `Category frame "${frame.id}" has empty name.en.`,
      });
    }

    if (seenCategoryIds.has(frame.id)) {
      violations.push({
        invariant: "catalog_schema",
        message: `Duplicate category frame "${frame.id}".`,
      });
    } else {
      seenCategoryIds.add(frame.id);
    }

    if (frame.entries.length === 0) {
      violations.push({
        invariant: "catalog_schema",
        message: `Category frame "${frame.id}" must not be empty.`,
      });
    }

    for (const pkg of frame.entries) {
      const entry = seenPackages.get(pkg);
      if (!entry) {
        violations.push({
          invariant: "catalog_schema",
          packageName: pkg,
          message: `Category frame "${frame.id}" references unknown package "${pkg}".`,
        });
        continue;
      }
      if (entry.category !== frame.id) {
        violations.push({
          invariant: "catalog_schema",
          packageName: pkg,
          message: `Category frame "${frame.id}" references "${pkg}" whose category is "${entry.category}".`,
        });
      }
      framedPackages.add(pkg);
    }
  }

  for (const entry of catalog.entries) {
    if (!framedPackages.has(entry.packageName)) {
      violations.push({
        invariant: "catalog_schema",
        packageName: entry.packageName,
        message: `Published entry "${entry.packageName}" is missing from its "${entry.category}" category frame.`,
      });
    }
  }

  if (catalog.client !== null) {
    if (catalog.client.versionCode < 1) {
      violations.push({
        invariant: "catalog_schema",
        message: `Client release versionCode must be >= 1, got ${catalog.client.versionCode}.`,
      });
    }
    if (!isValidSha256(catalog.client.sha256)) {
      violations.push({
        invariant: "catalog_schema",
        message: `Client release has invalid sha256 "${catalog.client.sha256}".`,
      });
    }
    if (catalog.client.sizeBytes <= 0) {
      violations.push({
        invariant: "catalog_schema",
        message: `Client release sizeBytes must be > 0, got ${catalog.client.sizeBytes}.`,
      });
    }
    if (!isValidUpstreamUrl(catalog.client.upstreamUrl)) {
      violations.push({
        invariant: "catalog_schema",
        message: `Client release upstreamUrl "${catalog.client.upstreamUrl}" must be a valid http(s) URL.`,
      });
    }
  }
}

function checkApkExistence(
  catalog: Catalog,
  verifiedApks: ReadonlyArray<VerifyApkResult>,
  violations: Array<InvariantViolation>,
): void {
  const verifiedBySha = new Map<string, VerifyApkResult>();
  for (const result of verifiedApks) {
    verifiedBySha.set(result.sha256, result);
  }

  for (const entry of catalog.entries) {
    if (entry.rehostMode !== "rehost" || entry.release === null) {
      continue;
    }
    for (const variant of entry.release.variants) {
      verifyReferencedApk(
        variant.sha256,
        variant.sizeBytes,
        entry.packageName,
        verifiedBySha,
        violations,
      );
    }
  }

  if (catalog.client !== null) {
    verifyReferencedApk(
      catalog.client.sha256,
      catalog.client.sizeBytes,
      "client_release",
      verifiedBySha,
      violations,
    );
  }
}

function verifyReferencedApk(
  sha256: string,
  expectedSizeBytes: number,
  ownerLabel: string,
  verifiedBySha: ReadonlyMap<string, VerifyApkResult>,
  violations: Array<InvariantViolation>,
): void {
  const verified = verifiedBySha.get(sha256);
  if (!verified || !verified.exists) {
    violations.push({
      invariant: "apk_existence",
      packageName: ownerLabel === "client_release" ? undefined : ownerLabel,
      message: `Referenced APK ${sha256}.apk for "${ownerLabel}" does not exist in tshop-apks R2.`,
      details: { sha256, expectedSizeBytes },
    });
    return;
  }

  if (!verified.sizeMatches || verified.sizeBytes !== expectedSizeBytes) {
    violations.push({
      invariant: "apk_existence",
      packageName: ownerLabel === "client_release" ? undefined : ownerLabel,
      message: `Referenced APK ${sha256}.apk for "${ownerLabel}" size mismatch: expected ${expectedSizeBytes} bytes, found ${String(verified.sizeBytes)}.`,
      details: {
        sha256,
        expectedSizeBytes,
        actualSizeBytes: verified.sizeBytes,
      },
    });
  }
}

function checkEntryCountDrop(
  catalog: Catalog,
  previousPublish: PublishHistoryRecord | null,
  allowEntryDrop: boolean,
  violations: Array<InvariantViolation>,
): void {
  if (previousPublish === null || allowEntryDrop) {
    return;
  }

  const previousCount = previousPublish.entryCount;
  const currentCount = catalog.entries.length;
  const drop = previousCount - currentCount;

  if (
    previousCount > 0 &&
    drop >= MIN_ABSOLUTE_ENTRY_DROP_TO_BLOCK &&
    drop / previousCount > MAX_ALLOWED_ENTRY_DROP_RATIO
  ) {
    violations.push({
      invariant: "entry_count_drop",
      message: `Published entry count dropped from ${previousCount} to ${currentCount} (-${drop}, -${((drop / previousCount) * 100).toFixed(1)}%). Pass --allow-entry-drop to override.`,
      details: { previousCount, currentCount, drop },
    });
  }
}

function checkMonotonicGeneratedAt(
  catalog: Catalog,
  previousPublish: PublishHistoryRecord | null,
  violations: Array<InvariantViolation>,
): void {
  if (previousPublish === null) {
    return;
  }

  const previousMs = Date.parse(previousPublish.generatedAt);
  const currentMs = Date.parse(catalog.generatedAt);
  if (
    Number.isNaN(previousMs) ||
    Number.isNaN(currentMs) ||
    currentMs <= previousMs
  ) {
    violations.push({
      invariant: "monotonic_generated_at",
      message: `Catalog generatedAt (${catalog.generatedAt}) must be strictly greater than previous publish (${previousPublish.generatedAt}).`,
      details: {
        generatedAt: catalog.generatedAt,
        previousGeneratedAt: previousPublish.generatedAt,
      },
    });
  }
}

function checkCapabilityTags(
  catalog: Catalog,
  definitions: ReadonlyArray<PublishCapabilityTagRow>,
  minClientVersionCode: number,
  violations: Array<InvariantViolation>,
): void {
  const defByTag = new Map<string, PublishCapabilityTagRow>();
  for (const def of definitions) {
    defByTag.set(def.tag, def);
  }

  const shippedTags = new Set(catalog.capabilityTags.map((item) => item.tag));

  for (const entry of catalog.entries) {
    for (const tag of entry.capabilities) {
      const def = defByTag.get(tag);
      if (!def) {
        violations.push({
          invariant: "capability_tags",
          packageName: entry.packageName,
          message: `Entry "${entry.packageName}" uses unknown capability tag "${tag}".`,
          details: { tag },
        });
        continue;
      }

      if (def.min_client_version_code > minClientVersionCode) {
        violations.push({
          invariant: "capability_tags",
          packageName: entry.packageName,
          message: `Capability tag "${tag}" used by "${entry.packageName}" requires client versionCode >= ${def.min_client_version_code}, but minClientVersionCode is ${minClientVersionCode}.`,
          details: {
            tag,
            tagMinClientVersionCode: def.min_client_version_code,
            minClientVersionCode,
          },
        });
      }

      if (!shippedTags.has(tag)) {
        violations.push({
          invariant: "capability_tags",
          packageName: entry.packageName,
          message: `Capability tag "${tag}" used by "${entry.packageName}" is missing from catalog.capabilityTags.`,
          details: { tag },
        });
      }
    }
  }
}

function checkEntryCompleteness(
  catalog: Catalog,
  violations: Array<InvariantViolation>,
): void {
  for (const entry of catalog.entries) {
    switch (entry.rehostMode) {
      case "landing": {
        if (entry.landing === null) {
          violations.push({
            invariant: "entry_completeness",
            packageName: entry.packageName,
            message: `Landing entry "${entry.packageName}" is missing landing metadata.`,
          });
          break;
        }
        if (entry.landing.url.trim().length === 0) {
          violations.push({
            invariant: "entry_completeness",
            packageName: entry.packageName,
            message: `Landing entry "${entry.packageName}" is missing landing.url.`,
          });
        }
        if (entry.landing.reason.en.trim().length === 0) {
          violations.push({
            invariant: "entry_completeness",
            packageName: entry.packageName,
            message: `Landing entry "${entry.packageName}" is missing landing.reason.en.`,
          });
        }
        break;
      }
      case "rehost": {
        if (entry.landing !== null) {
          violations.push({
            invariant: "entry_completeness",
            packageName: entry.packageName,
            message: `Rehost entry "${entry.packageName}" must not include landing metadata.`,
          });
        }
        if (entry.release === null || entry.release.variants.length === 0) {
          violations.push({
            invariant: "entry_completeness",
            packageName: entry.packageName,
            message: `Rehost entry "${entry.packageName}" must have an approved release with at least 1 variant.`,
          });
        } else {
          for (const variant of entry.release.variants) {
            if (!isValidSha256(variant.sha256)) {
              violations.push({
                invariant: "entry_completeness",
                packageName: entry.packageName,
                message: `Rehost entry "${entry.packageName}" has variant with invalid sha256 "${variant.sha256}".`,
              });
            }
            if (variant.sizeBytes <= 0) {
              violations.push({
                invariant: "entry_completeness",
                packageName: entry.packageName,
                message: `Rehost entry "${entry.packageName}" has variant with non-positive sizeBytes.`,
              });
            }
            if (!isValidUpstreamUrl(variant.upstreamUrl)) {
              violations.push({
                invariant: "entry_completeness",
                packageName: entry.packageName,
                message: `Rehost entry "${entry.packageName}" has variant with invalid upstreamUrl "${variant.upstreamUrl}".`,
              });
            }
          }
        }
        if (entry.allowedSigningCerts.length === 0) {
          violations.push({
            invariant: "entry_completeness",
            packageName: entry.packageName,
            message: `Rehost entry "${entry.packageName}" must have at least 1 active signing certificate.`,
          });
        } else {
          for (const cert of entry.allowedSigningCerts) {
            if (!isValidSha256(cert)) {
              violations.push({
                invariant: "entry_completeness",
                packageName: entry.packageName,
                message: `Rehost entry "${entry.packageName}" has invalid signing cert fingerprint "${cert}".`,
              });
            }
          }
        }
        if (entry.tile.iconUrl.trim().length === 0) {
          violations.push({
            invariant: "entry_completeness",
            packageName: entry.packageName,
            message: `Rehost entry "${entry.packageName}" is missing an icon asset.`,
          });
        }
        break;
      }
      default:
        assertNever(entry.rehostMode);
    }
  }
}

function isValidUpstreamUrl(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return (
      (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      parsed.hostname.length > 0
    );
  } catch {
    return false;
  }
}

function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${String(value)}`);
}
