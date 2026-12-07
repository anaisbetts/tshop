import { defineHandler } from "void";
import { handleInstallFailureRequest } from "../../src/routes/analytics";

export const POST = defineHandler((c) => {
  return handleInstallFailureRequest(c.req.raw, c.env, c.executionCtx);
});

export const OPTIONS = defineHandler((c) => {
  return handleInstallFailureRequest(c.req.raw, c.env, c.executionCtx);
});
