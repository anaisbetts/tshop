import { readFile } from "node:fs/promises";
import {
  DEV_KEY_ID,
  DEV_PUBLIC_KEY_BASE64,
  derivePublicKeyBase64,
  generateEd25519KeyPair,
  verifyPointer,
} from "@tshop/shared";
import type { Pointer } from "@tshop/shared";
import {
  CliUsageError,
  isUnknownJsonObject,
  parseCommandArgs,
  parseStringList,
  requirePositional,
} from "../args";
import type { CliContext } from "../args";
import { normalizeBaseUrl } from "../config";
import { getHelpText } from "../help";
import {
  createOpSigningKeyItem,
  findOpSigningKeyForUrl,
  isOpReference,
  readOpSigningKeyByItem,
  readOpSigningKeyByReference,
} from "../op";
import { printResult } from "../output";

export async function handleKeys(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const [subcommand, ...rest] = argv;
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    ctx.output.stdout(getHelpText("publish keys"));
    return;
  }

  switch (subcommand) {
    case "create":
      await handleKeysCreate(ctx, rest);
      return;
    case "generate":
      handleKeysGenerate(ctx, rest);
      return;
    case "pubkey":
      await handleKeysPubkey(ctx, rest);
      return;
    case "verify":
      await handleKeysVerify(ctx, rest);
      return;
    default:
      throw new CliUsageError(
        `Unknown keys subcommand "${subcommand}". Run "tshop publish keys --help" for usage.`,
      );
  }
}

async function handleKeysCreate(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    "key-id": { type: "string" },
    vault: { type: "string" },
    "op-vault": { type: "string" },
    account: { type: "string" },
    "op-account": { type: "string" },
    title: { type: "string" },
    tags: { type: "string[]" },
  });

  const rawUrl =
    parsed.positionals[0]?.trim() ||
    ctx.globalOpts.url?.trim() ||
    ctx.env.TSHOP_URL?.trim();
  if (!rawUrl) {
    throw new CliUsageError(
      "Missing target URL. Provide <url> as a positional argument or pass --url <url>.",
    );
  }

  const normalizedUrl = normalizeBaseUrl(rawUrl);
  const utcDate = ctx.now().toISOString().slice(0, 10);
  const keyId = parsed.strings["key-id"]?.trim() || `tshop-${utcDate}`;
  const vault =
    parsed.strings.vault?.trim() ||
    parsed.strings["op-vault"]?.trim() ||
    ctx.env.TSHOP_OP_VAULT?.trim();
  const account =
    parsed.strings.account?.trim() ||
    parsed.strings["op-account"]?.trim() ||
    ctx.env.TSHOP_OP_ACCOUNT?.trim();
  const extraTags = parseStringList(parsed.multi.tags);

  const pair = generateEd25519KeyPair();
  const created = await createOpSigningKeyItem(
    {
      url: normalizedUrl,
      keyId,
      privateSeedBase64: pair.privateSeedBase64,
      publicKeyBase64: pair.publicKeyBase64,
      title: parsed.strings.title?.trim(),
      vault,
      account,
      extraTags,
    },
    ctx.runCommand,
    ctx.env,
  );

  printResult(ctx.output, created, (res) => {
    const lines = [
      `Saved Ed25519 signing keypair to 1Password.`,
      `URL:         ${res.url}`,
      `Key ID:      ${res.keyId}`,
      `Public key:  ${res.publicKeyBase64}`,
      `Item:        ${res.title}${res.itemId ? ` (${res.itemId})` : ""}`,
    ];
    if (res.vaultName || res.vaultId) {
      lines.push(`Vault:       ${res.vaultName ?? res.vaultId}`);
    }
    lines.push(
      `1Password:   ${res.opReference}`,
      `Publish:     tshop --url ${res.url} publish --op`,
    );
    return lines;
  });
}

function handleKeysGenerate(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): void {
  parseCommandArgs(argv, {});
  const pair = generateEd25519KeyPair();

  printResult(ctx.output, pair, (res) => [
    `Private seed (base64): ${res.privateSeedBase64}`,
    `Public key   (base64): ${res.publicKeyBase64}`,
    "Keep the private seed secret (e.g. in 1Password via `tshop publish keys create <url>`, TSHOP_SIGNING_PRIVATE_KEY, or a 0600 file).",
  ]);
}

async function handleKeysPubkey(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    "key-file": { type: "string" },
    key: { type: "string" },
    op: { type: "boolean" },
    "op-ref": { type: "string" },
    "op-item": { type: "string" },
    "op-vault": { type: "string" },
    "op-account": { type: "string" },
  });

  const opVault =
    parsed.strings["op-vault"]?.trim() || ctx.env.TSHOP_OP_VAULT?.trim();
  const opAccount =
    parsed.strings["op-account"]?.trim() || ctx.env.TSHOP_OP_ACCOUNT?.trim();
  const opRef =
    parsed.strings["op-ref"]?.trim() || ctx.env.TSHOP_OP_KEY_REF?.trim();
  const opItem =
    parsed.strings["op-item"]?.trim() || ctx.env.TSHOP_OP_KEY_ITEM?.trim();

  let privateSeed: string | undefined;
  let source: string;
  if (parsed.strings.key?.trim()) {
    const rawKey = parsed.strings.key.trim();
    if (isOpReference(rawKey)) {
      const resolved = await readOpSigningKeyByReference(
        rawKey,
        { account: opAccount },
        ctx.runCommand,
        ctx.env,
      );
      privateSeed = resolved.privateSeedBase64;
      source = resolved.source;
    } else {
      privateSeed = rawKey;
      source = "--key";
    }
  } else if (parsed.strings["key-file"]?.trim()) {
    const keyFile = parsed.strings["key-file"].trim();
    privateSeed = (await readFile(keyFile, "utf8")).trim();
    source = keyFile;
  } else if (opRef) {
    const resolved = await readOpSigningKeyByReference(
      opRef,
      { account: opAccount },
      ctx.runCommand,
      ctx.env,
    );
    privateSeed = resolved.privateSeedBase64;
    source = resolved.source;
  } else if (opItem) {
    const resolved = await readOpSigningKeyByItem(
      opItem,
      { vault: opVault, account: opAccount },
      ctx.runCommand,
      ctx.env,
    );
    privateSeed = resolved.privateSeedBase64;
    source = resolved.source;
  } else if (ctx.env.TSHOP_SIGNING_PRIVATE_KEY?.trim()) {
    const envVal = ctx.env.TSHOP_SIGNING_PRIVATE_KEY.trim();
    if (isOpReference(envVal)) {
      const resolved = await readOpSigningKeyByReference(
        envVal,
        { account: opAccount },
        ctx.runCommand,
        ctx.env,
      );
      privateSeed = resolved.privateSeedBase64;
      source = resolved.source;
    } else {
      privateSeed = envVal;
      source = "TSHOP_SIGNING_PRIVATE_KEY";
    }
  } else if (parsed.booleans.op || parsed.positionals[0]?.trim()) {
    const connection = await ctx.getConnection();
    const targetUrl = parsed.positionals[0]?.trim() || connection.url;
    const resolved = await findOpSigningKeyForUrl(
      targetUrl,
      { vault: opVault, account: opAccount },
      ctx.runCommand,
      ctx.env,
    );
    privateSeed = resolved.privateSeedBase64;
    source = resolved.source;
  } else {
    throw new CliUsageError(
      "Provide a signing private seed via --key-file <path>, --key <base64>, --op / --op-ref / --op-item, or TSHOP_SIGNING_PRIVATE_KEY.",
    );
  }

  const publicKeyBase64 = derivePublicKeyBase64(privateSeed);
  printResult(
    ctx.output,
    { publicKeyBase64, source },
    (res) => res.publicKeyBase64,
  );
}

async function handleKeysVerify(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    pubkey: { type: "string" },
  });
  const target = requirePositional(parsed, 0, "pointer-url");

  const rawJson =
    target.startsWith("http://") || target.startsWith("https://")
      ? await fetchPointerText(ctx.fetchFn, target)
      : await readFile(target, "utf8");

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawJson);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid pointer JSON from "${target}": ${message}`, {
      cause: error,
    });
  }

  if (!isPointer(parsedJson)) {
    throw new Error(
      `Payload from "${target}" does not match the tShop Pointer schema.`,
    );
  }

  const explicitPubkey =
    parsed.strings.pubkey?.trim() || ctx.env.TSHOP_SIGNING_PUBLIC_KEY?.trim();

  let publicKeyBase64: string;
  let usedDevKey = false;
  if (explicitPubkey) {
    publicKeyBase64 = explicitPubkey;
  } else if (parsedJson.keyId === DEV_KEY_ID) {
    publicKeyBase64 = DEV_PUBLIC_KEY_BASE64;
    usedDevKey = true;
  } else {
    throw new CliUsageError(
      `Pointer uses keyId "${parsedJson.keyId}"; provide --pubkey <base64> (or TSHOP_SIGNING_PUBLIC_KEY) to verify.`,
    );
  }

  const valid = verifyPointer(parsedJson, publicKeyBase64);
  const result = {
    valid,
    target,
    keyId: parsedJson.keyId,
    usedDevKey,
    generatedAt: parsedJson.generatedAt,
    catalogUrl: parsedJson.catalogUrl,
    catalogSha256: parsedJson.catalogSha256,
    catalogSize: parsedJson.catalogSize,
    minClientVersionCode: parsedJson.minClientVersionCode,
  };

  printResult(ctx.output, result, (res) => {
    const lines = [
      `Signature:    ${res.valid ? "VALID" : "INVALID"}`,
      `Key ID:       ${res.keyId}${res.usedDevKey ? " (dev key)" : ""}`,
      `Generated at: ${res.generatedAt}`,
      `Catalog URL:  ${res.catalogUrl}`,
      `Catalog SHA:  ${res.catalogSha256} (${res.catalogSize} bytes)`,
    ];
    return lines;
  });

  if (!valid) {
    throw new Error(`Pointer signature verification FAILED for "${target}".`);
  }
}

async function fetchPointerText(
  fetchFn: typeof fetch,
  url: string,
): Promise<string> {
  const response = await fetchFn(url, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error(
      `Failed to fetch pointer from ${url}: HTTP ${response.status} ${response.statusText}`,
    );
  }
  return response.text();
}

function isPointer(value: unknown): value is Pointer {
  if (!isUnknownJsonObject(value)) {
    return false;
  }
  return (
    value.schemaVersion === 1 &&
    typeof value.minClientVersionCode === "number" &&
    typeof value.generatedAt === "string" &&
    typeof value.keyId === "string" &&
    typeof value.catalogUrl === "string" &&
    typeof value.catalogSha256 === "string" &&
    typeof value.catalogSize === "number" &&
    typeof value.statsUrl === "string" &&
    typeof value.signature === "string"
  );
}
