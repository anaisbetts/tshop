import { defineHandler } from "void";
import { handleAdminRequest } from "../../src/admin/router";

export const GET = defineHandler((c) => {
  return handleAdminRequest(c.req.raw, c.env, c.executionCtx);
});
