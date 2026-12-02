import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const SERVER_ROOT = path.resolve(import.meta.dirname, "..");
const VOID_ASSETS_DIR = path.join(
  SERVER_ROOT,
  ".cloudflare/output/v1/workers/default/assets",
);
const FLUTTER_WEB_DIR = path.resolve(SERVER_ROOT, "../client/build/web");
const STAGING_ASSETS_DIR = path.join(SERVER_ROOT, ".staging-assets");
const STAGING_DEMO_DIR = path.join(STAGING_ASSETS_DIR, "demo");

const requireDemo = process.argv.includes("--require-demo");

if (!existsSync(VOID_ASSETS_DIR)) {
  throw new Error(
    `Void build assets not found at ${VOID_ASSETS_DIR}. Run "bun run build" first.`,
  );
}

rmSync(STAGING_ASSETS_DIR, { force: true, recursive: true });
mkdirSync(STAGING_ASSETS_DIR, { recursive: true });
cpSync(VOID_ASSETS_DIR, STAGING_ASSETS_DIR, { recursive: true });

if (existsSync(FLUTTER_WEB_DIR)) {
  cpSync(FLUTTER_WEB_DIR, STAGING_DEMO_DIR, { recursive: true });
  console.log(
    `Assembled staging assets (Void + Flutter web demo) in ${STAGING_ASSETS_DIR}`,
  );
} else if (requireDemo) {
  throw new Error(
    `Flutter web demo build not found at ${FLUTTER_WEB_DIR} (required by --require-demo).`,
  );
} else {
  console.log(
    `Assembled staging assets (Void only; ${FLUTTER_WEB_DIR} not found) in ${STAGING_ASSETS_DIR}`,
  );
}
