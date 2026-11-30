#!/usr/bin/env bun
import { DEV_KEY_ID } from "@tshop/shared";

const CLI_VERSION = "0.1.0";

function main(): void {
  const args = new Set(process.argv.slice(2));
  if (args.has("--version") || args.has("-v")) {
    console.log(`tshop ${CLI_VERSION} (dev key: ${DEV_KEY_ID})`);
    return;
  }
  console.log(`tshop ${CLI_VERSION}`);
  console.log("Usage: tshop <command> [options]");
}

main();
