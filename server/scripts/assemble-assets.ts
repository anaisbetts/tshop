import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const SERVER_ROOT = path.resolve(import.meta.dirname, "..");
const CLOUDFLARE_OUTPUT_DIR = path.join(SERVER_ROOT, ".cloudflare/output");
const VOID_WORKER_DIR = path.join(CLOUDFLARE_OUTPUT_DIR, "v1/workers/default");
const VOID_BUNDLE_DIR = path.join(VOID_WORKER_DIR, "bundle");
const VOID_ASSETS_DIR = path.join(VOID_WORKER_DIR, "assets");
const FLUTTER_WEB_DIR = path.resolve(SERVER_ROOT, "../client/build/web");

type DeployTarget = "staging" | "prod";

interface AssembleArgs {
  target: DeployTarget;
  requireDemo: boolean;
}

function main(): void {
  const { target, requireDemo } = parseArgs(process.argv.slice(2));
  const bundleDir = path.join(SERVER_ROOT, `.${target}-bundle`);
  const assetsDir = path.join(SERVER_ROOT, `.${target}-assets`);
  const demoDir = path.join(assetsDir, "demo");

  if (!existsSync(VOID_BUNDLE_DIR) || !existsSync(VOID_ASSETS_DIR)) {
    throw new Error(
      `Void build output not found under ${VOID_WORKER_DIR}. Run "bun run build" first.`,
    );
  }

  rmSync(bundleDir, { force: true, recursive: true });
  mkdirSync(bundleDir, { recursive: true });
  cpSync(VOID_BUNDLE_DIR, bundleDir, { recursive: true });

  rmSync(assetsDir, { force: true, recursive: true });
  mkdirSync(assetsDir, { recursive: true });
  cpSync(VOID_ASSETS_DIR, assetsDir, { recursive: true });

  if (existsSync(FLUTTER_WEB_DIR)) {
    cpSync(FLUTTER_WEB_DIR, demoDir, { recursive: true });
    console.log(
      `Assembled ${target} bundle + assets (Void + Flutter web demo) in ${bundleDir} and ${assetsDir}`,
    );
  } else if (requireDemo) {
    throw new Error(
      `Flutter web demo build not found at ${FLUTTER_WEB_DIR} (required by --require-demo).`,
    );
  } else {
    console.log(
      `Assembled ${target} bundle + assets (Void only; ${FLUTTER_WEB_DIR} not found) in ${bundleDir} and ${assetsDir}`,
    );
  }

  // Wrangler 4.169+ refuses to run `wrangler deploy` when `.cloudflare/output` is
  // present (it assumes `cf deploy` should be used instead). Now that we've
  // staged both the worker bundle and static assets, remove `.cloudflare/output`.
  rmSync(CLOUDFLARE_OUTPUT_DIR, { force: true, recursive: true });
}

function parseArgs(argv: ReadonlyArray<string>): AssembleArgs {
  let target: DeployTarget = "staging";
  let requireDemo = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--require-demo") {
      requireDemo = true;
      continue;
    }
    if (arg === "--target") {
      const value = argv[i + 1];
      target = parseTarget(value);
      i++;
      continue;
    }
    if (arg.startsWith("--target=")) {
      target = parseTarget(arg.slice("--target=".length));
      continue;
    }
    throw new Error(
      `Unknown argument "${arg}". Usage: assemble-assets.ts [--target staging|prod] [--require-demo]`,
    );
  }

  return { target, requireDemo };
}

function parseTarget(raw: string | undefined): DeployTarget {
  switch (raw) {
    case "staging":
    case "prod":
      return raw;
    default:
      throw new Error(
        `Invalid --target "${raw ?? ""}". Expected "staging" or "prod".`,
      );
  }
}

main();
