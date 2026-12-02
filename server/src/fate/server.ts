import type { SourceRegistry } from "@nkzw/fate/server";
import { createFateServer } from "@nkzw/fate/server";
import type { CloudContext } from "void";

export interface FateContext {
  adapterContext?: CloudContext;
  request: Request;
}

const sourceRegistry: SourceRegistry<FateContext> = new Map();

const sources = {
  getSource: () => {
    throw new Error("No fate sources registered yet.");
  },
  registry: sourceRegistry,
};

export const Root = {};

export const fate = createFateServer<
  FateContext,
  typeof Root,
  Record<never, never>,
  Record<never, never>,
  Record<never, never>,
  CloudContext
>({
  context: ({ adapterContext, request }) => ({
    adapterContext,
    request,
  }),
  roots: Root,
  sources,
});
