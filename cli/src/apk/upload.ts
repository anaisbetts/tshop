import { createWriteStream } from "node:fs";
import { mkdtemp, open, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  APK_MULTIPART_CHUNK_BYTES,
  APK_SINGLE_SHOT_MAX_BYTES,
} from "@tshop/shared";
import type { AdminClient, ApkUploadCompletedPart } from "@tshop/shared";

const DEFAULT_DOWNLOAD_MAX_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB

export interface ApkUploadProgress {
  sha256: string;
  bytesUploaded: number;
  totalBytes: number;
  partNumber: number;
  totalParts: number;
  multipart: boolean;
}

export interface UploadApkOptions {
  onProgress?: (progress: ApkUploadProgress) => void;
}

export interface UploadedApkResult {
  sha256: string;
  r2Key: string;
  sizeBytes: number;
  multipart: boolean;
  partsUploaded: number;
  alreadyExisted: boolean;
}

export interface DownloadUrlOptions {
  fetchFn?: (
    input: string | URL | Request,
    init?: RequestInit,
  ) => Promise<Response>;
  maxBytes?: number;
  prefix?: string;
  extension?: string;
  onProgress?: (downloadedBytes: number, totalBytes: number | null) => void;
}

export interface DownloadedTempFile {
  filePath: string;
  sizeBytes: number;
  contentType: string | null;
  cleanup: () => Promise<void>;
}

export async function uploadApkFile(
  client: AdminClient,
  filePath: string,
  sha256: string,
  sizeBytes: number,
  options: UploadApkOptions = {},
): Promise<UploadedApkResult> {
  if (sizeBytes < APK_SINGLE_SHOT_MAX_BYTES) {
    const bytes = new Uint8Array(await readFile(filePath));
    if (bytes.byteLength !== sizeBytes) {
      throw new Error(
        `APK "${filePath}" size changed during upload: expected ${sizeBytes}, read ${bytes.byteLength}.`,
      );
    }
    const response = await client.uploadApkSingle(sha256, bytes);
    options.onProgress?.({
      sha256: response.sha256,
      bytesUploaded: response.sizeBytes,
      totalBytes: response.sizeBytes,
      partNumber: 1,
      totalParts: 1,
      multipart: false,
    });
    return {
      sha256: response.sha256,
      r2Key: response.r2Key,
      sizeBytes: response.sizeBytes,
      multipart: false,
      partsUploaded: response.alreadyExisted ? 0 : 1,
      alreadyExisted: response.alreadyExisted,
    };
  }

  const totalParts = Math.max(
    1,
    Math.ceil(sizeBytes / APK_MULTIPART_CHUNK_BYTES),
  );
  const init = await client.initApkMultipart({ sha256, sizeBytes });
  if (init.alreadyExisted) {
    options.onProgress?.({
      sha256: init.sha256,
      bytesUploaded: sizeBytes,
      totalBytes: sizeBytes,
      partNumber: totalParts,
      totalParts,
      multipart: true,
    });
    return {
      sha256: init.sha256,
      r2Key: init.key,
      sizeBytes,
      multipart: true,
      partsUploaded: 0,
      alreadyExisted: true,
    };
  }

  const completedParts: Array<ApkUploadCompletedPart> = [];
  const handle = await open(filePath, "r");
  try {
    let offset = 0;
    let partNumber = 1;

    while (offset < sizeBytes) {
      const chunkLength = Math.min(
        APK_MULTIPART_CHUNK_BYTES,
        sizeBytes - offset,
      );
      const buffer = new Uint8Array(chunkLength);
      let bytesReadTotal = 0;
      while (bytesReadTotal < chunkLength) {
        const readResult = await handle.read(
          buffer,
          bytesReadTotal,
          chunkLength - bytesReadTotal,
          offset + bytesReadTotal,
        );
        if (readResult.bytesRead === 0) {
          throw new Error(
            `Unexpected EOF reading APK "${filePath}" at byte ${offset + bytesReadTotal}.`,
          );
        }
        bytesReadTotal += readResult.bytesRead;
      }

      const partResult = await client.uploadApkPart(
        sha256,
        partNumber,
        init.uploadId,
        buffer,
      );
      completedParts.push({
        partNumber: partResult.partNumber,
        etag: partResult.etag,
      });

      offset += chunkLength;
      options.onProgress?.({
        sha256,
        bytesUploaded: offset,
        totalBytes: sizeBytes,
        partNumber,
        totalParts,
        multipart: true,
      });
      partNumber++;
    }
  } finally {
    await handle.close();
  }

  const completed = await client.completeApkMultipart(sha256, {
    uploadId: init.uploadId,
    sizeBytes,
    parts: completedParts,
  });

  return {
    sha256: completed.sha256,
    r2Key: completed.r2Key,
    sizeBytes: completed.sizeBytes,
    multipart: true,
    partsUploaded: completedParts.length,
    alreadyExisted: false,
  };
}

export async function downloadUrlToTempFile(
  rawUrl: string,
  options: DownloadUrlOptions = {},
): Promise<DownloadedTempFile> {
  const parsed = validateHttpUrl(rawUrl);
  const fetchFn = options.fetchFn ?? fetch;
  const maxBytes = options.maxBytes ?? DEFAULT_DOWNLOAD_MAX_BYTES;
  const prefix = options.prefix ?? "tshop-dl-";
  const extension = options.extension ?? ".bin";

  const response = await fetchFn(parsed.toString(), {
    redirect: "follow",
  });
  if (!response.ok) {
    throw new Error(
      `Failed to download ${parsed.toString()}: HTTP ${response.status} ${response.statusText}`,
    );
  }
  if (!response.body) {
    throw new Error(`Response body was empty for ${parsed.toString()}.`);
  }

  const contentLengthHeader = response.headers.get("Content-Length");
  const totalBytes =
    contentLengthHeader && /^\d+$/.test(contentLengthHeader)
      ? Number.parseInt(contentLengthHeader, 10)
      : null;
  if (totalBytes !== null && totalBytes > maxBytes) {
    throw new Error(
      `Download ${parsed.toString()} exceeds maximum allowed size (${totalBytes} > ${maxBytes} bytes).`,
    );
  }

  const tempDir = await mkdtemp(join(tmpdir(), prefix));
  const filePath = join(tempDir, `download${extension}`);
  const cleanup = async (): Promise<void> => {
    await rm(tempDir, { recursive: true, force: true });
  };

  try {
    const reader = response.body.getReader();
    const outStream = createWriteStream(filePath);
    let downloadedBytes = 0;

    try {
      while (true) {
        const chunk: { done: boolean; value?: Uint8Array } =
          await reader.read();
        if (chunk.done || !chunk.value) {
          break;
        }
        downloadedBytes += chunk.value.byteLength;
        if (downloadedBytes > maxBytes) {
          throw new Error(
            `Download ${parsed.toString()} exceeded maximum allowed size (${maxBytes} bytes).`,
          );
        }
        await writeChunk(outStream, chunk.value);
        options.onProgress?.(downloadedBytes, totalBytes);
      }
      await endStream(outStream);
    } catch (error) {
      outStream.destroy();
      throw error;
    }

    if (downloadedBytes === 0) {
      throw new Error(`Downloaded file from ${parsed.toString()} was empty.`);
    }

    return {
      filePath,
      sizeBytes: downloadedBytes,
      contentType: response.headers.get("Content-Type"),
      cleanup,
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

function validateHttpUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch (error) {
    throw new Error(`Invalid download URL "${rawUrl}".`, { cause: error });
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      `Download URL must use http:// or https://, got "${rawUrl}".`,
    );
  }
  return parsed;
}

function writeChunk(
  stream: ReturnType<typeof createWriteStream>,
  chunk: Uint8Array,
): Promise<void> {
  return new Promise((resolve, reject) => {
    stream.write(chunk, (err) => {
      if (err) {
        reject(err);
      } else {
        resolve();
      }
    });
  });
}

function endStream(
  stream: ReturnType<typeof createWriteStream>,
): Promise<void> {
  return new Promise((resolve, reject) => {
    stream.end((err?: Error | null) => {
      if (err) {
        reject(err);
      } else {
        resolve();
      }
    });
  });
}
