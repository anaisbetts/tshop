import { defineHandler } from "void";
import { handlePublicAppSuggestion } from "../../src/routes/app-suggestions";

export const POST = defineHandler((c) => {
  return handlePublicAppSuggestion(c.req.raw, c.env);
});

export const OPTIONS = defineHandler((c) => {
  return handlePublicAppSuggestion(c.req.raw, c.env);
});

export const GET = defineHandler((c) => {
  return handlePublicAppSuggestion(c.req.raw, c.env);
});

export const PUT = defineHandler((c) => {
  return handlePublicAppSuggestion(c.req.raw, c.env);
});

export const PATCH = defineHandler((c) => {
  return handlePublicAppSuggestion(c.req.raw, c.env);
});

export const DELETE = defineHandler((c) => {
  return handlePublicAppSuggestion(c.req.raw, c.env);
});
