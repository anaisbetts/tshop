import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CommandRunner } from "./args";
import { isUnknownJsonObject } from "./args";
import { normalizeBaseUrl } from "./config";

export const OP_SIGNING_KEY_TAG = "tshop-signing-key";
export const OP_REFERENCE_PREFIX = "op://";

const OP_BASE_TAGS = ["tshop", OP_SIGNING_KEY_TAG];
const PRIVATE_KEY_FIELD_LABELS = new Set([
  "private_key",
  "private key",
  "privatekey",
  "credential",
]);
const KEY_ID_FIELD_LABELS = new Set(["key_id", "key id", "keyid"]);

export interface OpCommandOptions {
  vault?: string;
  account?: string;
}

export interface CreateOpSigningKeyInput extends OpCommandOptions {
  url: string;
  keyId: string;
  privateSeedBase64: string;
  publicKeyBase64: string;
  title?: string;
  extraTags?: ReadonlyArray<string>;
}

export interface CreatedOpSigningKeyItem {
  itemId: string;
  title: string;
  vaultId: string | null;
  vaultName: string | null;
  url: string;
  keyId: string;
  publicKeyBase64: string;
  opReference: string;
}

export interface ResolvedOpSigningKey {
  privateSeedBase64: string;
  keyId?: string;
  source: string;
}

export class OpCliError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "OpCliError";
  }
}

interface OpItemFieldSummary {
  id?: string;
  label?: string;
  value?: string;
  reference?: string;
}

interface OpItemSummary {
  id: string;
  title: string;
  vaultId: string | null;
  vaultName: string | null;
  urls: Array<string>;
  fields: Array<OpItemFieldSummary>;
}

export function isOpReference(value: string): boolean {
  return value.trim().startsWith(OP_REFERENCE_PREFIX);
}

export function defaultOpItemTitleForUrl(normalizedUrl: string): string {
  const host = new URL(normalizedUrl).host;
  return `tShop Signing Key (${host})`;
}

export async function createOpSigningKeyItem(
  input: CreateOpSigningKeyInput,
  runCommand: CommandRunner,
  env: Record<string, string | undefined>,
): Promise<CreatedOpSigningKeyItem> {
  const normalizedUrl = normalizeBaseUrl(input.url);
  const title = input.title?.trim() || defaultOpItemTitleForUrl(normalizedUrl);
  const tags = Array.from(
    new Set([
      ...OP_BASE_TAGS,
      ...(input.extraTags ?? [])
        .map((tag) => tag.trim())
        .filter((tag) => tag.length > 0),
    ]),
  );

  const templatePayload = {
    title,
    category: "API_CREDENTIAL",
    tags,
    urls: [
      {
        label: "admin",
        primary: true,
        href: normalizedUrl,
      },
    ],
    fields: [
      {
        id: "hostname",
        type: "STRING",
        label: "hostname",
        value: normalizedUrl,
      },
      {
        id: "username",
        type: "STRING",
        label: "key_id",
        value: input.keyId,
      },
      {
        id: "credential",
        type: "CONCEALED",
        label: "private_key",
        value: input.privateSeedBase64,
      },
      {
        id: "public_key",
        type: "STRING",
        label: "public_key",
        value: input.publicKeyBase64,
      },
      {
        id: "notesPlain",
        type: "STRING",
        purpose: "NOTES",
        label: "notesPlain",
        value:
          `tShop Ed25519 catalog signing keypair for ${normalizedUrl}\n` +
          `Key ID: ${input.keyId}\n` +
          `Public key (base64): ${input.publicKeyBase64}`,
      },
    ],
  };

  const tempDir = await mkdtemp(join(tmpdir(), "tshop-op-"));
  const templatePath = join(tempDir, "template.json");

  let stdout: string;
  try {
    await chmod(tempDir, 0o700);
    await writeFile(templatePath, `${JSON.stringify(templatePayload)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    await chmod(templatePath, 0o600);

    const cmd = [
      "op",
      "item",
      "create",
      "--template",
      templatePath,
      "--format",
      "json",
    ];
    appendOpScopeFlags(cmd, input);

    stdout = await runOpCommand(cmd, runCommand, env);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
  const created = parseOpItemJson(stdout, "op item create");

  const privateFieldRef = created.fields.find(
    (field) =>
      field.id === "credential" ||
      (field.label !== undefined &&
        PRIVATE_KEY_FIELD_LABELS.has(field.label.toLowerCase())),
  )?.reference;

  const vaultSegment = created.vaultName ?? created.vaultId ?? input.vault;
  const opReference =
    privateFieldRef ??
    (vaultSegment
      ? `${OP_REFERENCE_PREFIX}${vaultSegment}/${created.title}/private_key`
      : `${OP_REFERENCE_PREFIX}${created.itemIdOrTitle}/private_key`);

  return {
    itemId: created.id,
    title: created.title,
    vaultId: created.vaultId,
    vaultName: created.vaultName,
    url: normalizedUrl,
    keyId: input.keyId,
    publicKeyBase64: input.publicKeyBase64,
    opReference,
  };
}

export async function readOpSigningKeyByReference(
  reference: string,
  options: OpCommandOptions & { needKeyId?: boolean },
  runCommand: CommandRunner,
  env: Record<string, string | undefined>,
): Promise<ResolvedOpSigningKey> {
  const trimmedRef = reference.trim();
  if (!isOpReference(trimmedRef)) {
    throw new OpCliError(
      `Invalid 1Password secret reference "${reference}": expected an "op://vault/item/field" URI.`,
    );
  }

  const cmd = ["op", "read", "--no-newline", trimmedRef];
  if (options.account?.trim()) {
    cmd.push("--account", options.account.trim());
  }

  const privateSeedBase64 = (await runOpCommand(cmd, runCommand, env)).trim();
  if (!privateSeedBase64) {
    throw new OpCliError(
      `1Password secret reference "${trimmedRef}" returned an empty value.`,
    );
  }

  let keyId: string | undefined;
  if (options.needKeyId) {
    const siblingRef = deriveSiblingKeyIdReference(trimmedRef);
    if (siblingRef) {
      const keyIdCmd = ["op", "read", "--no-newline", siblingRef];
      if (options.account?.trim()) {
        keyIdCmd.push("--account", options.account.trim());
      }
      try {
        const value = (await runOpCommand(keyIdCmd, runCommand, env)).trim();
        if (value) {
          keyId = value;
        }
      } catch {
        // Optional sibling key_id field; caller may still require --key-id.
      }
    }
  }

  return {
    privateSeedBase64,
    keyId,
    source: trimmedRef,
  };
}

export async function readOpSigningKeyByItem(
  itemRef: string,
  options: OpCommandOptions,
  runCommand: CommandRunner,
  env: Record<string, string | undefined>,
): Promise<ResolvedOpSigningKey> {
  const trimmedItem = itemRef.trim();
  if (!trimmedItem) {
    throw new OpCliError("1Password item name or ID cannot be empty.");
  }

  const cmd = [
    "op",
    "item",
    "get",
    trimmedItem,
    "--format",
    "json",
    "--reveal",
  ];
  appendOpScopeFlags(cmd, options);

  const stdout = await runOpCommand(cmd, runCommand, env);
  const item = parseOpItemJson(stdout, "op item get");

  const privateSeedBase64 = extractPrivateKeyFromFields(item.fields);
  if (!privateSeedBase64) {
    throw new OpCliError(
      `1Password item "${item.title}" (${item.id}) does not contain a non-empty "private_key" or "credential" field.`,
    );
  }

  const keyId = extractKeyIdFromFields(item.fields);

  return {
    privateSeedBase64,
    keyId,
    source: `1Password item "${item.title}" (${item.id})`,
  };
}

export async function findOpSigningKeyForUrl(
  targetUrl: string,
  options: OpCommandOptions,
  runCommand: CommandRunner,
  env: Record<string, string | undefined>,
): Promise<ResolvedOpSigningKey> {
  const normalizedTarget = normalizeBaseUrl(targetUrl);

  const listCmd = [
    "op",
    "item",
    "list",
    "--tags",
    OP_SIGNING_KEY_TAG,
    "--format",
    "json",
  ];
  appendOpScopeFlags(listCmd, options);

  const stdout = await runOpCommand(listCmd, runCommand, env);
  const items = parseOpItemListJson(stdout, "op item list");

  let matches = matchOpSigningKeyItems(items, normalizedTarget);
  if (matches.length === 0) {
    for (const fallbackTarget of deriveHostFallbackUrls(normalizedTarget)) {
      matches = matchOpSigningKeyItems(items, fallbackTarget);
      if (matches.length > 0) {
        break;
      }
    }
  }

  if (matches.length === 0) {
    throw new OpCliError(
      `No 1Password signing key item tagged "${OP_SIGNING_KEY_TAG}" found for "${normalizedTarget}". ` +
        `Create one with "tshop publish keys create ${normalizedTarget}" or pass --op-item / --op-ref.`,
    );
  }

  if (matches.length > 1) {
    const descriptions = matches
      .map((item) => `"${item.title}" (${item.id})`)
      .join(", ");
    throw new OpCliError(
      `Multiple 1Password signing key items matched "${normalizedTarget}": ${descriptions}. ` +
        "Disambiguate with --op-item <item-id>, --op-vault <vault>, or --op-ref <op://...>.",
    );
  }

  const chosen = matches[0];
  return readOpSigningKeyByItem(
    chosen.id,
    {
      vault: chosen.vaultId ?? options.vault,
      account: options.account,
    },
    runCommand,
    env,
  );
}

async function runOpCommand(
  cmd: ReadonlyArray<string>,
  runCommand: CommandRunner,
  env: Record<string, string | undefined>,
): Promise<string> {
  let result;
  try {
    result = await runCommand(cmd, { env });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new OpCliError(
      `Failed to execute 1Password CLI ("op"): ${message}. Ensure the 1Password CLI is installed and available on PATH.`,
      { cause: error },
    );
  }

  if (result.exitCode !== 0) {
    const detail = (result.stderr || result.stdout).trim();
    const isNotFound =
      result.exitCode === 127 || /not found|ENOENT/i.test(detail);
    if (isNotFound) {
      throw new OpCliError(
        `1Password CLI ("op") was not found. Install it from https://developer.1password.com/docs/cli/ and sign in before retrying.`,
      );
    }
    throw new OpCliError(
      `1Password CLI command failed (exit ${result.exitCode}): ${detail || "unknown error"}`,
    );
  }

  return result.stdout;
}

function appendOpScopeFlags(
  cmd: Array<string>,
  options: OpCommandOptions,
): void {
  if (options.vault?.trim()) {
    cmd.push("--vault", options.vault.trim());
  }
  if (options.account?.trim()) {
    cmd.push("--account", options.account.trim());
  }
}

function parseOpItemJson(
  raw: string,
  label: string,
): OpItemSummary & { itemIdOrTitle: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new OpCliError(`Invalid JSON output from ${label}: ${message}`, {
      cause: error,
    });
  }
  return parseOpItemSummary(parsed);
}

function parseOpItemListJson(
  raw: string,
  label: string,
): Array<OpItemSummary & { itemIdOrTitle: string }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new OpCliError(`Invalid JSON output from ${label}: ${message}`, {
      cause: error,
    });
  }
  if (!Array.isArray(parsed)) {
    throw new OpCliError(
      `Unexpected JSON output from ${label}: expected array.`,
    );
  }
  return parsed.map(parseOpItemSummary);
}

function parseOpItemSummary(
  raw: unknown,
): OpItemSummary & { itemIdOrTitle: string } {
  if (!isUnknownJsonObject(raw)) {
    throw new OpCliError(
      "Unexpected non-object item returned by 1Password CLI.",
    );
  }

  const id = typeof raw.id === "string" ? raw.id : "";
  const title = typeof raw.title === "string" ? raw.title : "";

  let vaultId: string | null = null;
  let vaultName: string | null = null;
  if (isUnknownJsonObject(raw.vault)) {
    vaultId = typeof raw.vault.id === "string" ? raw.vault.id : null;
    vaultName = typeof raw.vault.name === "string" ? raw.vault.name : null;
  }

  const urls: Array<string> = [];
  if (Array.isArray(raw.urls)) {
    for (const entry of raw.urls) {
      if (isUnknownJsonObject(entry) && typeof entry.href === "string") {
        urls.push(entry.href);
      }
    }
  }

  const fields: Array<OpItemFieldSummary> = [];
  if (Array.isArray(raw.fields)) {
    for (const entry of raw.fields) {
      if (!isUnknownJsonObject(entry)) {
        continue;
      }
      fields.push({
        id: typeof entry.id === "string" ? entry.id : undefined,
        label: typeof entry.label === "string" ? entry.label : undefined,
        value: typeof entry.value === "string" ? entry.value : undefined,
        reference:
          typeof entry.reference === "string" ? entry.reference : undefined,
      });
    }
  }

  return {
    id,
    title,
    itemIdOrTitle: id || title,
    vaultId,
    vaultName,
    urls,
    fields,
  };
}

function extractPrivateKeyFromFields(
  fields: ReadonlyArray<OpItemFieldSummary>,
): string | undefined {
  for (const field of fields) {
    const label = field.label?.trim().toLowerCase();
    if (label && PRIVATE_KEY_FIELD_LABELS.has(label) && field.value?.trim()) {
      return field.value.trim();
    }
  }
  for (const field of fields) {
    if (field.id === "credential" && field.value?.trim()) {
      return field.value.trim();
    }
  }
  return undefined;
}

function extractKeyIdFromFields(
  fields: ReadonlyArray<OpItemFieldSummary>,
): string | undefined {
  for (const field of fields) {
    const label = field.label?.trim().toLowerCase();
    if (label && KEY_ID_FIELD_LABELS.has(label) && field.value?.trim()) {
      return field.value.trim();
    }
  }
  for (const field of fields) {
    if (field.id === "username" && field.value?.trim()) {
      return field.value.trim();
    }
  }
  return undefined;
}

function deriveSiblingKeyIdReference(reference: string): string | null {
  if (!reference.startsWith(OP_REFERENCE_PREFIX)) {
    return null;
  }
  const withoutQuery = reference.split("?")[0];
  const rest = withoutQuery.slice(OP_REFERENCE_PREFIX.length);
  const parts = rest.split("/");
  if (parts.length < 3) {
    return null;
  }
  return `${OP_REFERENCE_PREFIX}${parts[0]}/${parts[1]}/key_id`;
}

function matchOpSigningKeyItems(
  items: ReadonlyArray<OpItemSummary>,
  normalizedTarget: string,
): Array<OpItemSummary> {
  const targetHost = new URL(normalizedTarget).host.toLowerCase();
  const expectedTitle =
    defaultOpItemTitleForUrl(normalizedTarget).toLowerCase();

  const exactUrlMatches = items.filter((item) =>
    item.urls.some((href) => safeNormalizeUrl(href) === normalizedTarget),
  );
  if (exactUrlMatches.length > 0) {
    return exactUrlMatches;
  }

  const titleMatches = items.filter(
    (item) => item.title.trim().toLowerCase() === expectedTitle,
  );
  if (titleMatches.length > 0) {
    return titleMatches;
  }

  return items.filter((item) =>
    item.urls.some((href) => safeExtractHost(href) === targetHost),
  );
}

function deriveHostFallbackUrls(normalizedTarget: string): Array<string> {
  try {
    const parsed = new URL(normalizedTarget);
    const lowerHostname = parsed.hostname.toLowerCase();
    const fallbacks: Array<string> = [];
    if (lowerHostname.startsWith("admin.") && lowerHostname.length > 6) {
      const stripped = new URL(normalizedTarget);
      stripped.hostname = lowerHostname.slice("admin.".length);
      fallbacks.push(normalizeBaseUrl(stripped.toString()));
    } else if (
      lowerHostname !== "localhost" &&
      !lowerHostname.startsWith("127.") &&
      lowerHostname !== "::1"
    ) {
      const legacyAdmin = new URL(normalizedTarget);
      legacyAdmin.hostname = `admin.${lowerHostname}`;
      fallbacks.push(normalizeBaseUrl(legacyAdmin.toString()));
    }
    return fallbacks;
  } catch {
    return [];
  }
}

function safeNormalizeUrl(raw: string): string | null {
  try {
    return normalizeBaseUrl(raw);
  } catch {
    return null;
  }
}

function safeExtractHost(raw: string): string | null {
  try {
    return new URL(raw).host.toLowerCase();
  } catch {
    return null;
  }
}
