import { sha256Hex } from "@tshop/shared";
import type { AssetKind } from "@tshop/shared";

export const ICON_MAX_PX = 512;
export const FEATURE_MAX_WIDTH = 1600;
export const SCREENSHOT_MAX_WIDTH = 1920;
export const SCREENSHOT_THUMB_WIDTH = 480;
export const WEBP_QUALITY = 85;

export interface ProcessedArtwork {
  kind: AssetKind;
  rawBytes: Uint8Array;
  rawSha256: string;
  rawR2Key: string;
  rawContentType: string;
  webpBytes: Uint8Array;
  webpSha256: string;
  webpR2Key: string;
  thumbBytes: Uint8Array | null;
  thumbWebpSha256: string | null;
  thumbR2Key: string | null;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  sourceFormat: string;
}

interface NormalizedImageFormat {
  extension: string;
  contentType: string;
}

export async function processArtwork(
  rawBytes: Uint8Array,
  kind: AssetKind,
): Promise<ProcessedArtwork> {
  if (rawBytes.byteLength === 0) {
    throw new Error("Artwork file is empty (0 bytes).");
  }

  const sourceImage = new Bun.Image(rawBytes);
  const sourceMeta = await sourceImage.metadata();
  if (sourceMeta.width <= 0 || sourceMeta.height <= 0) {
    throw new Error(
      `Invalid artwork dimensions (${sourceMeta.width}x${sourceMeta.height}).`,
    );
  }

  const rawSha256 = sha256Hex(rawBytes);
  const { extension, contentType } = normalizeImageFormat(sourceMeta.format);
  const rawR2Key = `raw/${rawSha256}.${extension}`;

  let webpBytes: Uint8Array;
  let thumbBytes: Uint8Array | null = null;

  switch (kind) {
    case "icon": {
      const pipeline =
        sourceMeta.width > ICON_MAX_PX || sourceMeta.height > ICON_MAX_PX
          ? new Bun.Image(rawBytes).resize(ICON_MAX_PX, ICON_MAX_PX, {
              fit: "inside",
            })
          : new Bun.Image(rawBytes);
      webpBytes = await pipeline.webp({ quality: WEBP_QUALITY }).bytes();
      break;
    }
    case "feature": {
      const pipeline =
        sourceMeta.width > FEATURE_MAX_WIDTH
          ? new Bun.Image(rawBytes).resize(
              FEATURE_MAX_WIDTH,
              proportionalHeight(
                sourceMeta.width,
                sourceMeta.height,
                FEATURE_MAX_WIDTH,
              ),
            )
          : new Bun.Image(rawBytes);
      webpBytes = await pipeline.webp({ quality: WEBP_QUALITY }).bytes();
      break;
    }
    case "screenshot": {
      const fullPipeline =
        sourceMeta.width > SCREENSHOT_MAX_WIDTH
          ? new Bun.Image(rawBytes).resize(
              SCREENSHOT_MAX_WIDTH,
              proportionalHeight(
                sourceMeta.width,
                sourceMeta.height,
                SCREENSHOT_MAX_WIDTH,
              ),
            )
          : new Bun.Image(rawBytes);
      webpBytes = await fullPipeline.webp({ quality: WEBP_QUALITY }).bytes();

      const fullMeta = await new Bun.Image(webpBytes).metadata();
      const thumbPipeline =
        fullMeta.width > SCREENSHOT_THUMB_WIDTH
          ? new Bun.Image(webpBytes).resize(
              SCREENSHOT_THUMB_WIDTH,
              proportionalHeight(
                fullMeta.width,
                fullMeta.height,
                SCREENSHOT_THUMB_WIDTH,
              ),
            )
          : new Bun.Image(webpBytes);
      thumbBytes = await thumbPipeline.webp({ quality: WEBP_QUALITY }).bytes();
      break;
    }
    default:
      assertNever(kind);
  }

  const outputMeta = await new Bun.Image(webpBytes).metadata();
  const webpSha256 = sha256Hex(webpBytes);
  const webpR2Key = `public/art/${webpSha256}.webp`;

  const thumbWebpSha256 = thumbBytes ? sha256Hex(thumbBytes) : null;
  const thumbR2Key = thumbWebpSha256
    ? `public/art/${thumbWebpSha256}.webp`
    : null;

  return {
    kind,
    rawBytes,
    rawSha256,
    rawR2Key,
    rawContentType: contentType,
    webpBytes,
    webpSha256,
    webpR2Key,
    thumbBytes,
    thumbWebpSha256,
    thumbR2Key,
    width: outputMeta.width,
    height: outputMeta.height,
    sourceWidth: sourceMeta.width,
    sourceHeight: sourceMeta.height,
    sourceFormat: sourceMeta.format,
  };
}

function proportionalHeight(
  width: number,
  height: number,
  targetWidth: number,
): number {
  return Math.max(1, Math.round((height * targetWidth) / width));
}

function normalizeImageFormat(format: string): NormalizedImageFormat {
  const lower = format.trim().toLowerCase();
  if (lower === "jpeg" || lower === "jpg") {
    return { extension: "jpg", contentType: "image/jpeg" };
  }
  if (lower === "png") {
    return { extension: "png", contentType: "image/png" };
  }
  if (lower === "webp") {
    return { extension: "webp", contentType: "image/webp" };
  }
  if (lower === "gif") {
    return { extension: "gif", contentType: "image/gif" };
  }
  if (lower === "avif") {
    return { extension: "avif", contentType: "image/avif" };
  }
  return { extension: "bin", contentType: "application/octet-stream" };
}

function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${String(value)}`);
}
