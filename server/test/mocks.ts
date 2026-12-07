import { createHash, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SQLInputValue } from "node:sqlite";
import type { Env } from "../src/types";

const ANALYTICS_MIGRATIONS_DIR = resolve(
  import.meta.dirname,
  "../migrations/analytics",
);
const CATALOG_MIGRATIONS_DIR = resolve(
  import.meta.dirname,
  "../migrations/catalog",
);
const SINGLE_RANGE_PATTERN = /^bytes=(\d*)-(\d*)$/;

export interface CompletionRow {
  sha256: string;
  utc_day: string;
  intent: string;
  n: number;
}

export interface InstallFailureRow {
  package_name: string;
  sha256: string;
  utc_day: string;
  intent: string;
  reason: string;
  android_release: string;
  sdk_int: number;
  build_info: string;
  n: number;
}

interface StoredR2Entry {
  body: Uint8Array;
  etag: string;
  httpEtag: string;
  httpMetadata: R2HTTPMetadata;
  uploaded: Date;
}

interface PendingMultipartUpload {
  key: string;
  uploadId: string;
  httpMetadata: R2HTTPMetadata;
  parts: Map<number, { etag: string; bytes: Uint8Array }>;
  aborted: boolean;
}

export interface TestHarness {
  env: Env;
  ctx: MockExecutionContext;
  apksBucket: MockR2Bucket;
  assetsBucket: MockR2Bucket;
  analyticsDb: MockD1Database;
  catalogDb: MockD1Database;
}

interface GlobalWithFixedLengthStream {
  FixedLengthStream?: typeof PolyfillFixedLengthStream;
}

export function createTestHarness(
  envOverrides: Partial<Env> = {},
): TestHarness {
  installFixedLengthStreamPolyfill();

  const apksBucket = new MockR2Bucket();
  const assetsBucket = new MockR2Bucket();
  const analyticsDb = new MockD1Database(
    loadMigrationsSql(ANALYTICS_MIGRATIONS_DIR),
  );
  const catalogDb = new MockD1Database(
    loadMigrationsSql(CATALOG_MIGRATIONS_DIR),
  );
  const ctx = new MockExecutionContext();

  const env: Env = {
    CATALOG_DB: asD1Database(catalogDb),
    ANALYTICS_DB: asD1Database(analyticsDb),
    APKS_BUCKET: asR2Bucket(apksBucket),
    ASSETS_BUCKET: asR2Bucket(assetsBucket),
    ...envOverrides,
  };

  return { env, ctx, apksBucket, assetsBucket, analyticsDb, catalogDb };
}

export class MockR2Bucket {
  private readonly store = new Map<string, StoredR2Entry>();
  private readonly multipartUploads = new Map<string, PendingMultipartUpload>();

  seed(
    key: string,
    body: Uint8Array | string,
    etag?: string,
    httpMetadata: R2HTTPMetadata = {},
    uploaded: Date = new Date("2026-04-01T00:00:00Z"),
  ): StoredR2Entry {
    const bytes =
      typeof body === "string" ? new TextEncoder().encode(body) : body;
    const rawEtag = etag ?? computeEtag(bytes);
    const entry: StoredR2Entry = {
      body: bytes,
      etag: rawEtag,
      httpEtag: `"${rawEtag}"`,
      httpMetadata,
      uploaded,
    };
    this.store.set(key, entry);
    return entry;
  }

  keys(): Array<string> {
    return [...this.store.keys()].sort();
  }

  getRaw(key: string): Uint8Array | undefined {
    return this.store.get(key)?.body;
  }

  async head(key: string): Promise<R2Object | null> {
    const entry = this.store.get(key);
    if (!entry) {
      return null;
    }
    return buildR2Object(key, entry, undefined);
  }

  async get(key: string, options?: R2GetOptions): Promise<R2ObjectBody | null> {
    const entry = this.store.get(key);
    if (!entry) {
      return null;
    }

    const range = extractRange(options?.range, entry.body.byteLength);
    const slice = sliceForRange(entry.body, range);
    return buildR2ObjectBody(key, entry, range, slice);
  }

  async put(
    key: string,
    value:
      | ReadableStream
      | ArrayBuffer
      | ArrayBufferView
      | string
      | null
      | Blob,
    options?: R2PutOptions,
  ): Promise<R2Object> {
    const bytes = await toUint8Array(value);
    const httpMetadata = normalizeHttpMetadata(options?.httpMetadata);
    const entry = this.seed(key, bytes, undefined, httpMetadata);
    return buildR2Object(key, entry, undefined);
  }

  async delete(keys: string | Array<string>): Promise<void> {
    const list = Array.isArray(keys) ? keys : [keys];
    for (const key of list) {
      this.store.delete(key);
    }
  }

  async list(options: R2ListOptions = {}): Promise<R2Objects> {
    const prefix = options.prefix ?? "";
    const limit = options.limit ?? 1000;
    const startIndex = options.cursor ? Number.parseInt(options.cursor, 10) : 0;

    const matchingKeys = [...this.store.keys()]
      .filter((key) => key.startsWith(prefix))
      .sort();

    const pageKeys = matchingKeys.slice(startIndex, startIndex + limit);
    const truncated = startIndex + limit < matchingKeys.length;
    const objects: Array<R2Object> = [];
    for (const key of pageKeys) {
      const entry = this.store.get(key);
      if (entry) {
        objects.push(buildR2Object(key, entry, undefined));
      }
    }

    if (truncated) {
      return {
        objects,
        truncated: true,
        cursor: String(startIndex + limit),
        delimitedPrefixes: [],
      };
    }

    return {
      objects,
      truncated: false,
      delimitedPrefixes: [],
    };
  }

  async createMultipartUpload(
    key: string,
    options?: R2MultipartOptions,
  ): Promise<R2MultipartUpload> {
    const uploadId = `mp_${randomUUID()}`;
    const state: PendingMultipartUpload = {
      key,
      uploadId,
      httpMetadata: normalizeHttpMetadata(options?.httpMetadata),
      parts: new Map(),
      aborted: false,
    };
    this.multipartUploads.set(uploadId, state);
    return this.createMultipartHandle(key, uploadId);
  }

  resumeMultipartUpload(key: string, uploadId: string): R2MultipartUpload {
    return this.createMultipartHandle(key, uploadId);
  }

  private createMultipartHandle(
    key: string,
    uploadId: string,
  ): R2MultipartUpload {
    const bucket = this;
    return {
      key,
      uploadId,
      async uploadPart(
        partNumber: number,
        value: ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob,
      ): Promise<R2UploadedPart> {
        const state = bucket.multipartUploads.get(uploadId);
        if (!state || state.aborted || state.key !== key) {
          throw new Error(
            `Multipart upload ${uploadId} for ${key} does not exist.`,
          );
        }
        const bytes = await toUint8Array(value);
        const etag = computeEtag(bytes);
        state.parts.set(partNumber, { etag, bytes });
        return { partNumber, etag };
      },
      async abort(): Promise<void> {
        const state = bucket.multipartUploads.get(uploadId);
        if (state) {
          state.aborted = true;
          bucket.multipartUploads.delete(uploadId);
        }
      },
      async complete(uploadedParts: Array<R2UploadedPart>): Promise<R2Object> {
        const state = bucket.multipartUploads.get(uploadId);
        if (!state || state.aborted || state.key !== key) {
          throw new Error(
            `Multipart upload ${uploadId} for ${key} does not exist.`,
          );
        }
        const sortedParts = [...uploadedParts].sort(
          (a, b) => a.partNumber - b.partNumber,
        );
        const chunks: Array<Uint8Array> = [];
        let totalLength = 0;
        for (const partRef of sortedParts) {
          const stored = state.parts.get(partRef.partNumber);
          if (!stored || stored.etag !== partRef.etag) {
            throw new Error(
              `Invalid part ${partRef.partNumber} for multipart upload ${uploadId}.`,
            );
          }
          chunks.push(stored.bytes);
          totalLength += stored.bytes.byteLength;
        }

        const combined = new Uint8Array(totalLength);
        let offset = 0;
        for (const chunk of chunks) {
          combined.set(chunk, offset);
          offset += chunk.byteLength;
        }

        bucket.multipartUploads.delete(uploadId);
        const entry = bucket.seed(key, combined, undefined, state.httpMetadata);
        return buildR2Object(key, entry, undefined);
      },
    };
  }
}

export class MockD1Database {
  private readonly db: DatabaseSync;

  constructor(schemaSql?: string) {
    this.db = new DatabaseSync(":memory:");
    if (schemaSql) {
      this.db.exec(schemaSql);
    }
  }

  prepare(query: string): MockD1PreparedStatement {
    return new MockD1PreparedStatement(this.db, query);
  }

  exec(sql: string): void {
    this.db.exec(sql);
  }

  async batch<T = Record<string, SQLInputValue>>(
    statements: ReadonlyArray<MockD1PreparedStatement>,
  ): Promise<Array<D1Result<T>>> {
    this.db.exec("BEGIN");
    try {
      const results: Array<D1Result<T>> = [];
      for (const statement of statements) {
        results.push(await statement.all<T>());
      }
      this.db.exec("COMMIT");
      return results;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  queryRows<T = Record<string, SQLInputValue>>(
    sql: string,
    params: ReadonlyArray<SQLInputValue> = [],
  ): Array<T> {
    const stmt = this.db.prepare(sql);
    return stmt.all(...params).map((row) => ({ ...row }) as T);
  }

  queryCompletions(): Array<CompletionRow> {
    const rows = this.db
      .prepare(
        "SELECT sha256, utc_day, intent, n FROM completions ORDER BY sha256, utc_day, intent",
      )
      .all();
    return rows.map((row) => ({
      sha256: String(row.sha256),
      utc_day: String(row.utc_day),
      intent: String(row.intent),
      n: Number(row.n),
    }));
  }

  queryInstallFailures(): Array<InstallFailureRow> {
    const rows = this.db
      .prepare(
        "SELECT package_name, sha256, utc_day, intent, reason, android_release, sdk_int, build_info, n FROM install_failures ORDER BY utc_day, package_name, reason, sdk_int, build_info",
      )
      .all();
    return rows.map((row) => ({
      package_name: String(row.package_name),
      sha256: String(row.sha256),
      utc_day: String(row.utc_day),
      intent: String(row.intent),
      reason: String(row.reason),
      android_release: String(row.android_release),
      sdk_int: Number(row.sdk_int),
      build_info: String(row.build_info),
      n: Number(row.n),
    }));
  }
}

export class MockExecutionContext {
  private readonly pending: Array<Promise<unknown>> = [];

  waitUntil(promise: Promise<unknown>): void {
    this.pending.push(promise);
  }

  passThroughOnException(): void {}

  asExecutionContext(): ExecutionContext {
    return this as unknown as ExecutionContext;
  }

  async flush(): Promise<void> {
    await Promise.all(this.pending);
    this.pending.length = 0;
  }
}

class MockD1PreparedStatement {
  private params: Array<SQLInputValue> = [];

  constructor(
    private readonly db: DatabaseSync,
    private readonly sql: string,
  ) {}

  bind(...values: Array<SQLInputValue>): this {
    this.params = values;
    return this;
  }

  async run(): Promise<D1Result> {
    const stmt = this.db.prepare(this.sql);
    stmt.run(...this.params);
    return {
      success: true,
      results: [],
      meta: {
        duration: 0,
        size_after: 0,
        rows_read: 0,
        rows_written: 1,
        last_row_id: 0,
        changed_db: true,
        changes: 1,
      },
    };
  }

  async all<T = Record<string, SQLInputValue>>(): Promise<D1Result<T>> {
    const stmt = this.db.prepare(this.sql);
    const results = stmt.all(...this.params).map((row) => ({ ...row }) as T);
    return {
      success: true,
      results,
      meta: {
        duration: 0,
        size_after: 0,
        rows_read: results.length,
        rows_written: 0,
        last_row_id: 0,
        changed_db: false,
        changes: 0,
      },
    };
  }
}

class PolyfillFixedLengthStream extends TransformStream<
  Uint8Array,
  Uint8Array
> {
  constructor(expectedLength: number) {
    let bytesWritten = 0;
    super({
      transform(chunk, controller) {
        bytesWritten += chunk.byteLength;
        if (bytesWritten > expectedLength) {
          controller.error(
            new TypeError(
              `Attempt to write too many bytes through a FixedLengthStream: expected ${expectedLength}, got ${bytesWritten}`,
            ),
          );
          return;
        }
        controller.enqueue(chunk);
      },
      flush(controller) {
        if (bytesWritten !== expectedLength) {
          controller.error(
            new TypeError(
              `Premature end of FixedLengthStream: expected ${expectedLength}, got ${bytesWritten}`,
            ),
          );
        }
      },
    });
  }
}

function installFixedLengthStreamPolyfill(): void {
  const globalObj = globalThis as unknown as GlobalWithFixedLengthStream;
  if (globalObj.FixedLengthStream === undefined) {
    Object.defineProperty(globalThis, "FixedLengthStream", {
      value: PolyfillFixedLengthStream,
      configurable: true,
      writable: true,
    });
  }
}

function asD1Database(db: MockD1Database): D1Database {
  return db as unknown as D1Database;
}

function asR2Bucket(bucket: MockR2Bucket): R2Bucket {
  return bucket;
}

function normalizeHttpMetadata(
  meta: R2HTTPMetadata | Headers | undefined,
): R2HTTPMetadata {
  if (!meta) {
    return {};
  }
  if (isHeadersObject(meta)) {
    return {
      contentType: meta.get("Content-Type") ?? undefined,
      cacheControl: meta.get("Cache-Control") ?? undefined,
    };
  }
  return meta;
}

function isHeadersObject(value: R2HTTPMetadata | Headers): value is Headers {
  return "get" in value && typeof value.get === "function";
}

function isReadableStreamValue(
  value: ReadableStream | ArrayBuffer | Blob,
): value is ReadableStream {
  return "getReader" in value && typeof value.getReader === "function";
}

function isBlobValue(value: ArrayBuffer | Blob): value is Blob {
  return "arrayBuffer" in value && typeof value.arrayBuffer === "function";
}

async function toUint8Array(
  value: ReadableStream | ArrayBuffer | ArrayBufferView | string | null | Blob,
): Promise<Uint8Array> {
  if (value === null) {
    return new Uint8Array(0);
  }
  if (typeof value === "string") {
    return new TextEncoder().encode(value);
  }
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(
      value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength),
    );
  }
  if (isReadableStreamValue(value)) {
    const reader = (value as ReadableStream<Uint8Array>).getReader();
    const chunks: Array<Uint8Array> = [];
    let total = 0;
    while (true) {
      const { done, value: chunk } = await reader.read();
      if (done) {
        break;
      }
      chunks.push(chunk);
      total += chunk.byteLength;
    }
    const combined = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return combined;
  }
  if (isBlobValue(value)) {
    return new Uint8Array(await value.arrayBuffer());
  }
  return new Uint8Array(value.slice(0));
}

function buildR2Object(
  key: string,
  entry: StoredR2Entry,
  range: R2Range | undefined,
): R2Object {
  const object: Partial<R2Object> = {
    key,
    version: "1",
    size: entry.body.byteLength,
    etag: entry.etag,
    httpEtag: entry.httpEtag,
    checksums: { toJSON: () => ({}) },
    uploaded: entry.uploaded,
    httpMetadata: entry.httpMetadata,
    customMetadata: {},
    range,
    storageClass: "Standard",
    writeHttpMetadata(headers: Headers): void {
      if (entry.httpMetadata.contentType) {
        headers.set("Content-Type", entry.httpMetadata.contentType);
      }
      if (entry.httpMetadata.cacheControl) {
        headers.set("Cache-Control", entry.httpMetadata.cacheControl);
      }
    },
  };
  return object as R2Object;
}

function buildR2ObjectBody(
  key: string,
  entry: StoredR2Entry,
  range: R2Range | undefined,
  slice: Uint8Array,
): R2ObjectBody {
  const base = buildR2Object(key, entry, range);
  const bodyObj: Partial<R2ObjectBody> = {
    key: base.key,
    version: base.version,
    size: base.size,
    etag: base.etag,
    httpEtag: base.httpEtag,
    checksums: base.checksums,
    uploaded: base.uploaded,
    httpMetadata: base.httpMetadata,
    customMetadata: base.customMetadata,
    range: base.range,
    storageClass: base.storageClass,
    writeHttpMetadata: (headers: Headers) => base.writeHttpMetadata(headers),
    body: createByteStream(slice),
    bodyUsed: false,
    async arrayBuffer(): Promise<ArrayBuffer> {
      const copy = new Uint8Array(slice.byteLength);
      copy.set(slice);
      return copy.buffer;
    },
    async bytes(): Promise<Uint8Array> {
      return slice;
    },
    async text(): Promise<string> {
      return new TextDecoder().decode(slice);
    },
    async json<T>(): Promise<T> {
      return JSON.parse(new TextDecoder().decode(slice)) as T;
    },
    async blob(): Promise<Blob> {
      return new Blob([new Uint8Array(slice)]);
    },
  };
  return bodyObj as R2ObjectBody;
}

function extractRange(
  rangeOption: R2Range | Headers | undefined,
  size: number,
): R2Range | undefined {
  if (!rangeOption) {
    return undefined;
  }
  if (!isHeaders(rangeOption)) {
    return rangeOption;
  }
  const header = rangeOption.get("Range");
  if (!header) {
    return undefined;
  }
  const match = SINGLE_RANGE_PATTERN.exec(header.trim());
  if (!match) {
    return undefined;
  }
  const startStr = match[1];
  const endStr = match[2];
  if (startStr === "" && endStr !== "") {
    return { suffix: Number(endStr) };
  }
  const start = Number(startStr);
  if (endStr === "") {
    return { offset: start, length: Math.max(0, size - start) };
  }
  const end = Math.min(Number(endStr), size - 1);
  return { offset: start, length: Math.max(0, end - start + 1) };
}

function isHeaders(value: R2Range | Headers): value is Headers {
  return "get" in value && typeof value.get === "function";
}

function sliceForRange(
  body: Uint8Array,
  range: R2Range | undefined,
): Uint8Array {
  if (!range) {
    return body;
  }
  if (isSuffixRange(range)) {
    const length = Math.min(range.suffix, body.byteLength);
    return body.subarray(body.byteLength - length);
  }
  const start = range.offset ?? 0;
  const remaining = Math.max(0, body.byteLength - start);
  const length =
    range.length === undefined ? remaining : Math.min(range.length, remaining);
  return body.subarray(start, start + length);
}

function isSuffixRange(range: R2Range): range is { suffix: number } {
  return "suffix" in range && typeof range.suffix === "number";
}

function createByteStream(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      if (bytes.byteLength > 0) {
        controller.enqueue(bytes);
      }
      controller.close();
    },
  });
}

function loadMigrationsSql(dir: string): string {
  const files = readdirSync(dir)
    .filter((name) => name.endsWith(".sql"))
    .sort();
  return files.map((name) => readFileSync(join(dir, name), "utf8")).join("\n");
}

function computeEtag(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex").slice(0, 32);
}
