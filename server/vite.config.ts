import cloudflare from "@cloudflare/oxlint-config/vite-plus";
import { voidReact } from "@void/react/plugin";
import { fate } from "react-fate/vite";
import { defineConfig } from "vite-plus";
import { voidPlugin } from "void";

const DEV_HOST = "0.0.0.0";
const DEV_PORT = 8787;
const WRANGLER_PERSIST_DIR = ".wrangler/state";
const isTest = process.env.NODE_ENV === "test" || Boolean(process.env.VITEST);

export default defineConfig({
  environments: {
    void_worker: {
      optimizeDeps: {
        exclude: ["void-fate"],
      },
    },
  },
  fmt: {
    ignorePatterns: [
      "dist/**",
      ".fate/**",
      ".void/**",
      ".wrangler/**",
      ".cloudflare/**",
      ".seed-cache/**",
      ".staging-bundle/**",
      ".staging-assets/**",
      ".void-wrangler.jsonc",
      "bun.lock",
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
      "**/.fate/**",
      "**/.void/**",
      "**/.wrangler/**",
      "**/.cloudflare/**",
      "**/.seed-cache/**",
      "**/.staging-bundle/**",
      "**/.staging-assets/**",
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
        fate({
          module: "./src/fate/server.ts",
          transport: "void",
        }),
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
  ssr: {
    noExternal: ["void-fate"],
  },
  test: {
    include: ["test/**/*.test.ts"],
  },
});
