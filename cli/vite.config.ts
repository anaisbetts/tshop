import cloudflare from "@cloudflare/oxlint-config/vite-plus";
import { defineConfig } from "vite-plus";

export default defineConfig({
  fmt: {
    ignorePatterns: ["dist/**", "dist-admin/**"],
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
      "**/dist-admin/**",
    ],
    options: {
      typeAware: true,
      typeCheck: true,
    },
    overrides: [
      {
        files: ["src/**/*.ts", "src/**/*.tsx"],
        rules: {
          "no-console": "off",
        },
      },
      {
        files: ["test/**/*.ts"],
        rules: {
          "no-console": "off",
          "quality/no-chained-type-assertions": "off",
          "typescript/no-unsafe-type-assertion": "off",
        },
      },
    ],
  },
  test: {
    include: ["test/**/*.test.ts"],
  },
});
