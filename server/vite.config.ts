import cloudflare from "@cloudflare/oxlint-config/vite-plus";
import { voidReact } from "@void/react/plugin";
import { defineConfig } from "vite-plus";
import { voidPlugin } from "void";

const DEV_HOST = "0.0.0.0";
const DEV_PORT = 8787;
const WRANGLER_PERSIST_DIR = ".wrangler/state";
const isTest = process.env.NODE_ENV === "test" || Boolean(process.env.VITEST);

export default defineConfig({
  fmt: {
    ignorePatterns: [
      "dist/**",
      ".void/**",
      ".wrangler/**",
      ".cloudflare/**",
      ".seed-cache/**",
      ".license-cache/**",
      ".staging-bundle/**",
      ".staging-assets/**",
      ".prod-bundle/**",
      ".prod-assets/**",
      ".void-wrangler.jsonc",
      "bun.lock",
      "src/licenses/licenses.generated.json",
    ],
    printWidth: 80,
    semi: true,
    singleQuote: false,
    sortImports: {
      newlinesBetween: false,
    },
    trailingComma: "all",
  },
  lint: {
    extends: [cloudflare],
    env: cloudflare.env,
    ignorePatterns: [
      ...(cloudflare.ignorePatterns ?? []),
      "**/dist/**",
      "**/.void/**",
      "**/.wrangler/**",
      "**/.cloudflare/**",
      "**/.seed-cache/**",
      "**/.license-cache/**",
      "**/.staging-bundle/**",
      "**/.staging-assets/**",
      "**/.prod-bundle/**",
      "**/.prod-assets/**",
      "src/licenses/licenses.generated.json",
    ],
    options: {
      typeAware: true,
      typeCheck: true,
    },
    overrides: [
      {
        files: ["scripts/**/*.ts"],
        rules: {
          "no-console": "off",
        },
      },
      {
        files: ["test/**/*.ts"],
        rules: {
          "quality/no-chained-type-assertions": "off",
          "typescript/no-unsafe-type-assertion": "off",
        },
      },
    ],
  },
  plugins: isTest
    ? []
    : [
        voidPlugin({
          persistTo: WRANGLER_PERSIST_DIR,
        }),
        voidReact(),
      ],
  server: {
    allowedHosts: true,
    cors: false,
    host: DEV_HOST,
    port: DEV_PORT,
  },
  test: {
    include: ["test/**/*.test.ts"],
  },
});
