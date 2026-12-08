import { defineHandler } from "void";
import { handleHealthRequest } from "../src/routes/health";

export const GET = defineHandler((c) => {
  return handleHealthRequest(c.req.raw, c.env);
});
