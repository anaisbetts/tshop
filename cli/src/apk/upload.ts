import { open, readFile } from "node:fs/promises";
import {
  APK_MULTIPART_CHUNK_BYTES,
  APK_SINGLE_SHOT_MAX_BYTES,
} from "@tshop/shared";
import type { ApkUploadCompletedPart } from "@tshop/shared";
import type { AdminClient } from "@tshop/shared";

export interface UploadedApkResult {
  sha256: string;
  r2Key: string;
  sizeBytes: number;
  multipart: boolean;
  partsUploaded: number;
  alreadyExisted: boolean;
}

export async function uploadApkFile(
  client: AdminClient,
  filePath: string,
  sha256: string,
  sizeBytes: number,
): Promise<UploadedApkResult> {
  if (sizeBytes < APK_SINGLE_SHOT_MAX_BYTES) {
    const bytes = new Uint8Array(await readFile(filePath));
    if (bytes.byteLength !== sizeBytes) {
      throw new Error(
        `APK "${filePath}" size changed during upload: expected ${sizeBytes}, read ${bytes.byteLength}.`,
      );
    }
    const response = await client.uploadApkSingle(sha256, bytes);
    return {
      sha256: response.sha256,
      r2Key: response.r2Key,
      sizeBytes: response.sizeBytes,
      multipart: false,
      partsUploaded: response.alreadyExisted ? 0 : 1,
      alreadyExisted: response.alreadyExisted,
    };
  }

  const init = await client.initApkMultipart({ sha256, sizeBytes });
  if (init.alreadyExisted) {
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
