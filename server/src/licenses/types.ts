import type { JsonObject } from "@tshop/shared/types";

const LICENSES_SCHEMA_VERSION = 1;

const VALID_SCOPES = new Set<string>(["client", "server"]);
const VALID_ECOSYSTEMS = new Set<string>(["npm", "pub", "flutter-sdk", "font"]);
const VALID_RELATIONS = new Set<string>([
  "direct",
  "transitive",
  "asset",
  "sdk",
]);

export type LicenseScope = "client" | "server";

export type LicenseEcosystem = "npm" | "pub" | "flutter-sdk" | "font";

export type DependencyRelation = "direct" | "transitive" | "asset" | "sdk";

export type LicenseTextMap = Record<string, string>;

export interface LicensePackageEntry {
  name: string;
  version: string;
  license: string;
  ecosystem: LicenseEcosystem;
  relation: DependencyRelation;
  description: string | null;
  url: string | null;
  licenseTextId: string | null;
}

export interface LicenseSection {
  scope: LicenseScope;
  packages: ReadonlyArray<LicensePackageEntry>;
}

export interface ProjectLicenseInfo {
  name: string;
  version: string;
  license: string;
  repositoryUrl: string;
  licenseTextId: string;
}

export interface LicensesDocument {
  schemaVersion: 1;
  project: ProjectLicenseInfo;
  client: LicenseSection;
  server: LicenseSection;
  licenseTexts: LicenseTextMap;
}

export function parseLicensesDocument(raw: unknown): LicensesDocument {
  if (!isJsonObject(raw)) {
    throw new Error("Licenses document must be a JSON object.");
  }
  if (raw.schemaVersion !== LICENSES_SCHEMA_VERSION) {
    throw new Error(
      `Unsupported licenses schemaVersion: ${String(raw.schemaVersion)}`,
    );
  }

  const licenseTexts = parseLicenseTexts(raw.licenseTexts);
  const project = parseProjectInfo(raw.project, licenseTexts);
  const client = parseSection(raw.client, "client", licenseTexts);
  const server = parseSection(raw.server, "server", licenseTexts);

  return {
    schemaVersion: LICENSES_SCHEMA_VERSION,
    project,
    client,
    server,
    licenseTexts,
  };
}

function parseProjectInfo(
  raw: unknown,
  licenseTexts: LicenseTextMap,
): ProjectLicenseInfo {
  if (!isJsonObject(raw)) {
    throw new Error("Licenses document project metadata must be an object.");
  }
  const name = readRequiredString(raw, "name", "project");
  const version = readRequiredString(raw, "version", "project");
  const license = readRequiredString(raw, "license", "project");
  const repositoryUrl = readRequiredString(raw, "repositoryUrl", "project");
  const licenseTextId = readRequiredString(raw, "licenseTextId", "project");

  if (!(licenseTextId in licenseTexts)) {
    throw new Error(
      `Project references missing licenseTextId "${licenseTextId}".`,
    );
  }

  return {
    name,
    version,
    license,
    repositoryUrl,
    licenseTextId,
  };
}

function parseSection(
  raw: unknown,
  expectedScope: LicenseScope,
  licenseTexts: LicenseTextMap,
): LicenseSection {
  if (!isJsonObject(raw)) {
    throw new Error(`Licenses section "${expectedScope}" must be an object.`);
  }
  const scope = readScope(raw.scope);
  if (scope !== expectedScope) {
    throw new Error(
      `Licenses section scope mismatch: expected "${expectedScope}", got "${scope}".`,
    );
  }
  if (!Array.isArray(raw.packages)) {
    throw new Error(
      `Licenses section "${expectedScope}" packages must be an array.`,
    );
  }

  const packages = raw.packages.map((entry, index) =>
    parsePackageEntry(
      entry,
      `${expectedScope}.packages[${index}]`,
      licenseTexts,
    ),
  );

  return {
    scope,
    packages,
  };
}

function parsePackageEntry(
  raw: unknown,
  context: string,
  licenseTexts: LicenseTextMap,
): LicensePackageEntry {
  if (!isJsonObject(raw)) {
    throw new Error(`${context} must be an object.`);
  }
  const name = readRequiredString(raw, "name", context);
  const version = readRequiredString(raw, "version", context);
  const license = readRequiredString(raw, "license", context);
  const ecosystem = readEcosystem(raw.ecosystem, context);
  const relation = readRelation(raw.relation, context);
  const description = readNullableString(raw, "description", context);
  const url = readNullableString(raw, "url", context);
  const licenseTextId = readNullableString(raw, "licenseTextId", context);

  if (licenseTextId !== null && !(licenseTextId in licenseTexts)) {
    throw new Error(
      `${context} references missing licenseTextId "${licenseTextId}".`,
    );
  }

  return {
    name,
    version,
    license,
    ecosystem,
    relation,
    description,
    url,
    licenseTextId,
  };
}

function parseLicenseTexts(raw: unknown): LicenseTextMap {
  if (!isJsonObject(raw)) {
    throw new Error("Licenses document licenseTexts must be an object.");
  }
  const entries: Array<[string, string]> = [];
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== "string") {
      throw new Error(`licenseTexts["${key}"] must be a string.`);
    }
    entries.push([key, value]);
  }
  return Object.fromEntries(entries);
}

function readScope(raw: unknown): LicenseScope {
  if (typeof raw !== "string" || !VALID_SCOPES.has(raw)) {
    throw new Error(`Invalid license scope: ${String(raw)}`);
  }
  switch (raw) {
    case "client":
    case "server":
      return raw;
    default:
      throw new Error(`Invalid license scope: ${raw}`);
  }
}

function readEcosystem(raw: unknown, context: string): LicenseEcosystem {
  if (typeof raw !== "string" || !VALID_ECOSYSTEMS.has(raw)) {
    throw new Error(`Invalid ecosystem in ${context}: ${String(raw)}`);
  }
  switch (raw) {
    case "npm":
    case "pub":
    case "flutter-sdk":
    case "font":
      return raw;
    default:
      throw new Error(`Invalid ecosystem in ${context}: ${raw}`);
  }
}

function readRelation(raw: unknown, context: string): DependencyRelation {
  if (typeof raw !== "string" || !VALID_RELATIONS.has(raw)) {
    throw new Error(`Invalid relation in ${context}: ${String(raw)}`);
  }
  switch (raw) {
    case "direct":
    case "transitive":
    case "asset":
    case "sdk":
      return raw;
    default:
      throw new Error(`Invalid relation in ${context}: ${raw}`);
  }
}

function readRequiredString(
  obj: JsonObject,
  key: string,
  context: string,
): string {
  const value = obj[key];
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${context}.${key} must be a non-empty string.`);
  }
  return value;
}

function readNullableString(
  obj: JsonObject,
  key: string,
  context: string,
): string | null {
  const value = obj[key];
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== "string") {
    throw new Error(`${context}.${key} must be a string or null.`);
  }
  return value;
}

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
