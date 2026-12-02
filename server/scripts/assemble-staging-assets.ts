import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const SERVER_ROOT = path.resolve(import.meta.dirname, "..");
const CLOUDFLARE_OUTPUT_DIR = path.join(SERVER_ROOT, ".cloudflare/output");
const VOID_WORKER_DIR = path.join(CLOUDFLARE_OUTPUT_DIR, "v1/workers/default");
const VOID_BUNDLE_DIR = path.join(VOID_WORKER_DIR, "bundle");
const VOID_ASSETS_DIR = path.join(VOID_WORKER_DIR, "assets");
const FLUTTER_WEB_DIR = path.resolve(SERVER_ROOT, "../client/build/web");
const STAGING_BUNDLE_DIR = path.join(SERVER_ROOT, ".staging-bundle");
const STAGING_ASSETS_DIR = path.join(SERVER_ROOT, ".staging-assets");
const STAGING_DEMO_DIR = path.join(STAGING_ASSETS_DIR, "demo");

const requireDemo = process.argv.includes("--require-demo");

if (!existsSync(VOID_BUNDLE_DIR) || !existsSync(VOID_ASSETS_DIR)) {
  throw new Error(
    `Void build output not found under ${VOID_WORKER_DIR}. Run "bun run build" first.`,
  );
}

rmSync(STAGING_BUNDLE_DIR, { force: true, recursive: true });
mkdirSync(STAGING_BUNDLE_DIR, { recursive: true });
cpSync(VOID_BUNDLE_DIR, STAGING_BUNDLE_DIR, { recursive: true });

rmSync(STAGING_ASSETS_DIR, { force: true, recursive: true });
mkdirSync(STAGING_ASSETS_DIR, { recursive: true });
cpSync(VOID_ASSETS_DIR, STAGING_ASSETS_DIR, { recursive: true });

if (existsSync(FLUTTER_WEB_DIR)) {
  cpSync(FLUTTER_WEB_DIR, STAGING_DEMO_DIR, { recursive: true });
  console.log(
    `Assembled staging bundle + assets (Void + Flutter web demo) in ${STAGING_BUNDLE_DIR} and ${STAGING_ASSETS_DIR}`,
  );
} else if (requireDemo) {
  throw new Error(
    `Flutter web demo build not found at ${FLUTTER_WEB_DIR} (required by --require-demo).`,
  );
} else {
  console.log(
    `Assembled staging bundle + assets (Void only; ${FLUTTER_WEB_DIR} not found) in ${STAGING_BUNDLE_DIR} and ${STAGING_ASSETS_DIR}`,
  );
}

// Wrangler 4.169+ refuses to run `wrangler deploy` when `.cloudflare/output` is
// present (it assumes `cf deploy` should be used instead). Now that we've
// staged both the worker bundle and static assets, remove `.cloudflare/output`.
rmSync(CLOUDFLARE_OUTPUT_DIR, { force: true, recursive: true });
