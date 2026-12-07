import { defineHandler } from "void";
import { handlePublicCrashReport } from "../../src/routes/crash-reports";

export const POST = defineHandler((c) => {
  return handlePublicCrashReport(c.req.raw, c.env);
});

export const GET = defineHandler((c) => {
  return handlePublicCrashReport(c.req.raw, c.env);
});

export const PUT = defineHandler((c) => {
  return handlePublicCrashReport(c.req.raw, c.env);
});

export const PATCH = defineHandler((c) => {
  return handlePublicCrashReport(c.req.raw, c.env);
});

export const DELETE = defineHandler((c) => {
  return handlePublicCrashReport(c.req.raw, c.env);
});
