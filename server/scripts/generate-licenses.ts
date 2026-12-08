import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { collectLicensesDocument } from "../src/licenses/collector";
import { parseLicensesDocument } from "../src/licenses/types";

const SERVER_ROOT = path.resolve(import.meta.dirname, "..");
const REPO_ROOT = path.resolve(SERVER_ROOT, "..");
const DEFAULT_OUTPUT_PATH = path.join(
  SERVER_ROOT,
  "src/licenses/licenses.generated.json",
);
const LICENSE_CACHE_DIR = path.join(SERVER_ROOT, ".license-cache");

interface GeneratorArgs {
  outputPath: string;
}

async function main(): Promise<void> {
  const { outputPath } = parseArgs(process.argv.slice(2));
  const collected = await collectLicensesDocument({
    repoRoot: REPO_ROOT,
    licenseCacheDir: LICENSE_CACHE_DIR,
  });
  const validated = parseLicensesDocument(collected);
  const serialized = `${JSON.stringify(validated, null, 2)}\n`;

  mkdirSync(path.dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, serialized, "utf8");

  const sizeKiB = (
    new TextEncoder().encode(serialized).byteLength / 1024
  ).toFixed(1);
  const uniqueTexts = Object.keys(validated.licenseTexts).length;
  console.log(
    `Generated OSS licenses at ${path.relative(REPO_ROOT, outputPath)} ` +
      `(client: ${validated.client.packages.length}, server: ${validated.server.packages.length}, ` +
      `unique texts: ${uniqueTexts}, size: ${sizeKiB} KiB)`,
  );
}

function parseArgs(argv: ReadonlyArray<string>): GeneratorArgs {
  let outputPath = DEFAULT_OUTPUT_PATH;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--output") {
      const value = argv[i + 1];
      if (value === undefined || value.length === 0) {
        throw new Error("Missing path after --output");
      }
      outputPath = path.resolve(process.cwd(), value);
      i++;
      continue;
    }
    if (arg?.startsWith("--output=")) {
      const value = arg.slice("--output=".length);
      if (value.length === 0) {
        throw new Error("Missing path after --output=");
      }
      outputPath = path.resolve(process.cwd(), value);
      continue;
    }
    throw new Error(
      `Unknown argument "${arg ?? ""}". Usage: generate-licenses.ts [--output <path>]`,
    );
  }

  return { outputPath };
}

await main();
