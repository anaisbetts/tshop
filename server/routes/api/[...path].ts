import { defineHandler } from "void";
import { handleAdminRequest } from "../../src/admin/router";

export const GET = defineHandler((c) => {
  return handleAdminRequest(c.req.raw, c.env, c.executionCtx);
});

export const POST = defineHandler((c) => {
  return handleAdminRequest(c.req.raw, c.env, c.executionCtx);
});

export const PUT = defineHandler((c) => {
  return handleAdminRequest(c.req.raw, c.env, c.executionCtx);
});

export const PATCH = defineHandler((c) => {
  return handleAdminRequest(c.req.raw, c.env, c.executionCtx);
});

export const DELETE = defineHandler((c) => {
  return handleAdminRequest(c.req.raw, c.env, c.executionCtx);
});
