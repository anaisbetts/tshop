import { resolve } from "node:path";
import { defineConfig } from "vite-plus";

const uiRoot = resolve(import.meta.dirname, "src/admin/ui");
const outDir = resolve(import.meta.dirname, "dist-admin");
const designDir = resolve(import.meta.dirname, "../design");

export default defineConfig({
  root: uiRoot,
  base: "/",
  resolve: {
    dedupe: ["react", "react-dom"],
  },
  server: {
    fs: {
      allow: [uiRoot, designDir, resolve(import.meta.dirname, "..")],
    },
  },
  build: {
    outDir,
    emptyOutDir: true,
    sourcemap: false,
    rolldownOptions: {
      onwarn(warning, defaultHandler) {
        if (warning.code === "MODULE_LEVEL_DIRECTIVE") {
          return;
        }
        defaultHandler(warning);
      },
    },
  },
});
