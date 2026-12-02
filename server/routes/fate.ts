import { createFateFetchHandler } from "@nkzw/fate/server";
import { defineHandler } from "void";
import { fate } from "../src/fate/server";

const handleFate = createFateFetchHandler(fate);

export const GET = defineHandler((c) => handleFate(c.req.raw, c));
export const POST = defineHandler((c) => handleFate(c.req.raw, c));
