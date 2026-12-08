import { defineHandler } from "void";
import { jsonResponse } from "../../src/http";
import { handleStatsJsonRequest } from "../../src/stats-cache";

const STATS_JSON_FILE = "stats.json";
const STATS_HTML_FILE = "index.html";

export const GET = defineHandler((c) => {
  const file = c.req.param("file");
  if (file === STATS_JSON_FILE) {
    return handleStatsJsonRequest(c.req.raw, c.env, c.executionCtx);
  }
  if (file === STATS_HTML_FILE) {
    return c.redirect("/stats", 302);
  }
  return jsonResponse({ error: "not_found" }, 404);
});

export const OPTIONS = defineHandler((c) => {
  const file = c.req.param("file");
  if (file === STATS_JSON_FILE) {
    return handleStatsJsonRequest(c.req.raw, c.env, c.executionCtx);
  }
  return jsonResponse({ error: "not_found" }, 404);
});
