import { readFile } from "node:fs/promises";
import type {
  AssetKind,
  AssetMetadataUpdateInput,
  ReorderAppAssetsRequest,
} from "@tshop/shared";
import {
  CliUsageError,
  parseCommandArgs,
  parseIntegerValue,
  parsePositiveIntegerValue,
  requirePositional,
  requireStringFlag,
} from "../args";
import type { CliContext } from "../args";
import { processArtwork } from "../art/process";
import { getHelpText } from "../help";
import { formatTable, printResult } from "../output";

export async function handleAssets(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const [subcommand, ...rest] = argv;
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    ctx.output.stdout(getHelpText("apps assets"));
    return;
  }

  switch (subcommand) {
    case "list":
      await handleAssetsList(ctx, rest);
      return;
    case "add":
      await handleAssetsAdd(ctx, rest);
      return;
    case "reorder":
      await handleAssetsReorder(ctx, rest);
      return;
    case "remove":
      await handleAssetsRemove(ctx, rest);
      return;
    default:
      throw new CliUsageError(
        `Unknown assets subcommand "${subcommand}". Run "tshop apps assets --help" for usage.`,
      );
  }
}

async function handleAssetsList(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {});
  const packageName = requirePositional(parsed, 0, "package");
  const client = await ctx.getClient();
  const response = await client.listAssets(packageName);

  printResult(ctx.output, response, (res) => {
    if (res.assets.length === 0) {
      return `No assets registered for ${packageName}.`;
    }
    return formatTable(
      ["ID", "KIND", "ORDER", "DIMS", "WEBP SHA256", "THUMB SHA256"],
      res.assets.map((asset) => [
        String(asset.id),
        asset.kind,
        String(asset.sortOrder),
        `${asset.width}x${asset.height}`,
        asset.webpSha256.slice(0, 12),
        asset.thumbWebpSha256 ? asset.thumbWebpSha256.slice(0, 12) : "-",
      ]),
    );
  });
}

async function handleAssetsAdd(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    kind: { type: "string" },
    file: { type: "string", alias: "f" },
    "source-url": { type: "string" },
    rights: { type: "string" },
    order: { type: "string" },
  });

  const packageName = requirePositional(parsed, 0, "package");
  const kind = parseAssetKind(requireStringFlag(parsed, "kind"));
  const filePath = requireStringFlag(parsed, "file", "--file");
  const sourceUrl = requireStringFlag(parsed, "source-url");
  const rightsBasis = requireStringFlag(parsed, "rights");
  const sortOrder = parsed.strings.order
    ? parseIntegerValue(parsed.strings.order, "--order")
    : undefined;

  const rawBytes = new Uint8Array(await readFile(filePath));
  const processed = await processArtwork(rawBytes, kind);

  const client = await ctx.getClient();
  await client.uploadAssetBytes(
    processed.rawR2Key,
    processed.rawBytes,
    processed.rawContentType,
  );
  await client.uploadAssetBytes(
    processed.webpR2Key,
    processed.webpBytes,
    "image/webp",
  );
  if (processed.thumbBytes && processed.thumbR2Key) {
    await client.uploadAssetBytes(
      processed.thumbR2Key,
      processed.thumbBytes,
      "image/webp",
    );
  }

  const response = await client.createAsset(packageName, {
    kind,
    sortOrder,
    rawR2Key: processed.rawR2Key,
    webpSha256: processed.webpSha256,
    thumbWebpSha256: processed.thumbWebpSha256,
    width: processed.width,
    height: processed.height,
    sourceUrl,
    rightsBasis,
  });

  printResult(
    ctx.output,
    {
      asset: response.asset,
      processed: {
        sourceWidth: processed.sourceWidth,
        sourceHeight: processed.sourceHeight,
        sourceFormat: processed.sourceFormat,
        width: processed.width,
        height: processed.height,
        rawR2Key: processed.rawR2Key,
        webpR2Key: processed.webpR2Key,
        thumbR2Key: processed.thumbR2Key,
      },
    },
    (res) =>
      `Added ${res.asset.kind} asset #${res.asset.id} for ${packageName} (${res.asset.width}x${res.asset.height}, webp ${res.asset.webpSha256.slice(0, 12)}${res.asset.thumbWebpSha256 ? `, thumb ${res.asset.thumbWebpSha256.slice(0, 12)}` : ""}).`,
  );
}

async function handleAssetsReorder(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    "asset-id": { type: "string" },
    "source-url": { type: "string" },
    rights: { type: "string" },
  });
  const packageName = requirePositional(parsed, 0, "package");
  const screenshotIds = parsed.positionals
    .slice(1)
    .map((raw, idx) => parsePositiveIntegerValue(raw, `asset-id[${idx}]`));

  const metadataAssetId = parsed.strings["asset-id"]
    ? parsePositiveIntegerValue(parsed.strings["asset-id"], "--asset-id")
    : undefined;
  const sourceUrl = parsed.strings["source-url"];
  const rightsBasis = parsed.strings.rights;

  const updates: Array<AssetMetadataUpdateInput> | undefined =
    metadataAssetId !== undefined ? [{ assetId: metadataAssetId }] : undefined;
  if (updates !== undefined) {
    if (sourceUrl !== undefined) {
      updates[0].sourceUrl = sourceUrl;
    }
    if (rightsBasis !== undefined) {
      updates[0].rightsBasis = rightsBasis;
    }
  }

  if (
    screenshotIds.length === 0 &&
    (updates === undefined ||
      (sourceUrl === undefined && rightsBasis === undefined))
  ) {
    throw new CliUsageError(
      "Provide ordered screenshot <asset-id...> arguments and/or --asset-id with --source-url/--rights.",
    );
  }

  const request: ReorderAppAssetsRequest = {};
  if (screenshotIds.length > 0) {
    request.assetIds = screenshotIds;
  }
  if (updates !== undefined) {
    request.updates = updates;
  }

  const client = await ctx.getClient();
  const response = await client.reorderAssets(packageName, request);

  printResult(ctx.output, response, (res) => {
    const shots = res.assets.filter((asset) => asset.kind === "screenshot");
    return `Updated assets for ${packageName} (${shots.length} screenshot(s) ordered).`;
  });
}

async function handleAssetsRemove(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {});
  const packageName = requirePositional(parsed, 0, "package");
  const assetId = parsePositiveIntegerValue(
    requirePositional(parsed, 1, "asset-id"),
    "asset-id",
  );

  const client = await ctx.getClient();
  const response = await client.deleteAsset(packageName, assetId);

  printResult(
    ctx.output,
    response,
    (res) => `Removed asset #${res.assetId} from ${packageName}.`,
  );
}

function parseAssetKind(value: string): AssetKind {
  switch (value) {
    case "icon":
    case "feature":
    case "screenshot":
      return value;
    default:
      throw new CliUsageError(
        `Invalid asset kind "${value}". Expected icon, feature, or screenshot.`,
      );
  }
}
